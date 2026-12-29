import { computed, onScopeDispose, ref, shallowRef } from 'vue';
import { defineStore } from 'pinia';
import { aircraftCommandInput } from '../../aircraft/command-input.js';
import { formatSquawk } from '../../aircraft/transponder.js';
import { hasPersonalVoiceAlias, interpretAircraftVoiceCommand } from '../../voice/command-interpreter.js';

function newId(label, presets, commands) {
  const words = label.toLowerCase().match(/[a-z0-9]+/g) || [];
  const name = words.map((word, i) => i ? word[0].toUpperCase() + word.slice(1) : word).join('');
  const base = 'user.preset.' + (/^[a-z]/.test(name) ? name : 'preset' + name).slice(0, 60);
  let id = base;
  for (let i = 2; commands.has(id) || presets.some(p => p.id === id); i++) id = base + i;
  return id;
}

// A studio session owns a file revision and an offline catalogue together.
// It has no dependency on the current simulator profile or command sender.
export const usePresetStudioStore = defineStore('presetStudio', () => {
  const canEdit = ref(false), profileKey = ref(''), selectedId = ref('');
  const snapshot = shallowRef(null), draft = ref(null);
  const busy = ref(false), saving = ref(false), error = ref(''), saved = ref(false);
  const needsReload = ref(false);
  const presets = computed(() => snapshot.value?.presets ?? []);
  const selected = computed(() => presets.value.find(p => p.id === selectedId.value) || presets.value[0]);
  const commands = computed(() => new Map(snapshot.value?.catalogue.commands.map(c => [c.id, c])));
  let send, pending, suspended, sequence = 0, stepKey = 0;

  function retire() {
    clearTimeout(pending?.timer);
    pending = null;
    busy.value = saving.value = false;
  }
  function clearSession() {
    retire();
    canEdit.value = false;
    send = null;
    snapshot.value = draft.value = null;
    profileKey.value = selectedId.value = '';
    needsReload.value = saved.value = false;
    error.value = '';
  }
  // A transport interruption can retain the editor in memory, but never
  // an outstanding write. Revoking access or disposing the store clears both.
  function disconnect() {
    if (draft.value) {
      suspended = { draft: draft.value, snapshot: snapshot.value, selectedId: selectedId.value, profileKey: profileKey.value };
    }
    clearSession();
  }
  function forgetSession() {
    suspended = null;
    clearSession();
  }
  function connect(scope, sender) {
    if (scope !== 'full-control' || typeof sender !== 'function') return forgetSession();
    if (send === sender) return;
    disconnect();
    send = sender;
    canEdit.value = true;
    if (suspended) {
      profileKey.value = suspended.profileKey;
      selectedId.value = suspended.selectedId;
      snapshot.value = suspended.snapshot;
      draft.value = suspended.draft;
      suspended = null;
      needsReload.value = true;
      checkDraft();
    }
  }
  onScopeDispose(forgetSession);

  function fail(owner) {
    if (pending !== owner) return;
    needsReload.value = saving.value || !!draft.value;
    error.value = saving.value ? 'Save unconfirmed. Reload to check the file before editing again.'
      : 'Could not load presets. Check the connection and reload.';
    retire();
  }
  function request(edit) {
    if (!canEdit.value || pending || !profileKey.value || (edit && (!snapshot.value || needsReload.value))) return false;
    const requestId = 'presets-' + ++sequence;
    const owner = { requestId, edit };
    pending = owner;
    busy.value = true;
    saving.value = !!edit;
    error.value = '';
    owner.timer = setTimeout(() => fail(owner), 8000);
    try {
      const type = edit ? 'savePresetStudio' : 'requestPresetStudio';
      if (!send({ type, profileKey: profileKey.value, requestId,
        ...(edit && { revision: snapshot.value.revision, edit }) })) fail(owner);
    } catch { fail(owner); }
    return true;
  }
  function load(key) {
    if (!canEdit.value || !key || saving.value || draft.value || (pending && key === profileKey.value)) return false;
    retire();
    if (profileKey.value !== key) selectedId.value = '';
    profileKey.value = key;
    snapshot.value = null;
    needsReload.value = saved.value = false;
    return request();
  }
  function checkDraft() {
    return !!draft.value && needsReload.value && request();
  }
  function receive(message) {
    if (!pending || pending.requestId !== message.requestId || profileKey.value !== message.profileKey) return;
    if (message.ok === false && message.error) {
      error.value = message.error;
      retire();
      return;
    }
    if (!message.ok || typeof message.revision !== 'string' || !Array.isArray(message.presets)
      || !Array.isArray(message.catalogue?.commands) || !message.aliases) return fail(pending);
    if (!saving.value && draft.value) {
      // A lost reply can mean the write succeeded. Keep the original baseline
      // until the user discards the draft or we can verify it is still current.
      if (message.revision !== snapshot.value.revision) {
        error.value = 'The aircraft file changed. Your draft is still here. Review it before reloading.';
        retire();
        return;
      }
      needsReload.value = false;
    }
    snapshot.value = message;
    if (saving.value) {
      saved.value = true;
      selectedId.value = pending.edit.preset?.id || '';
      draft.value = null;
    }
    retire();
  }

  function select(id) {
    if (!draft.value && !busy.value && presets.value.some(p => p.id === id)) {
      selectedId.value = id;
      error.value = '';
    }
  }
  function start(mode) {
    if (!snapshot.value || draft.value || busy.value || needsReload.value
      || (mode !== 'update' && presets.value.length >= 16)) return false;
    const source = mode === 'create' ? null : selected.value;
    if (mode !== 'create' && !source) return false;
    error.value = '';
    saved.value = false;
    draft.value = {
      id: mode === 'update' ? source.id : '',
      label: mode === 'duplicate' ? source.label.slice(0, 57) + ' (copy)' : source?.label || '',
      // A copy never takes the original's phrases.
      phrases: mode === 'update' ? source.phrases.join('\n') : '',
      steps: (source?.steps || []).map((step, origin) => ({
        ...step, key: ++stepKey, origin,
        ...(commands.value.get(step.command)?.input.units === 'squawk' && { value: formatSquawk(step.value) }),
      })),
    };
    return true;
  }
  function cancel() {
    if (busy.value) return;
    draft.value = null;
    if (!needsReload.value) error.value = '';
  }
  function add(id) {
    const input = commands.value.get(id)?.input;
    if (!draft.value || busy.value || !input || draft.value.steps.length >= 12) return;
    const value = input.kind === 'boolean' ? true : input.kind === 'enum' ? input.values[0] : '';
    draft.value.steps.push({ key: ++stepKey, command: id, value });
  }
  function move(index, delta) {
    const steps = draft.value?.steps;
    if (busy.value || !steps?.[index] || (delta && !steps[index + delta])) return;
    const [step] = steps.splice(index, 1);
    if (delta) steps.splice(index + delta, 0, step);
  }
  const phrases = computed(() => (draft.value?.phrases || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean));
  const phraseCheck = computed(() => {
    if (!phrases.value.length) return {};
    const aliases = Object.fromEntries(Object.entries(snapshot.value.aliases)
      .filter(([, alias]) => alias.command !== draft.value.id).map(([key, alias]) => [key.toLowerCase(), alias]));
    if (phrases.value.length + Object.keys(aliases).length > 128) return { error: 'This aircraft can have up to 128 phrases.' };
    const seen = new Set(), warnings = [];
    const catalogue = snapshot.value.catalogue;
    // Only the pure text matcher is needed. A blocked or reserved phrase must
    // still resolve to the proposed ID before the editor offers to save it.
    const target = { id: draft.value.id || 'user.preset.draft', input: { kind: 'none' } };
    for (const text of phrases.value) {
      const key = text.toLowerCase();
      if (!/^[a-z0-9]+( [a-z0-9]+)+$/.test(key) || key.length > 80) {
        return { error: 'Use at least two words per phrase, single spaces and up to 80 letters or digits.' };
      }
      if (seen.has(key)) return { error: 'Remove the repeated phrase “' + text + '”.' };
      if (hasPersonalVoiceAlias(key, aliases)) return { error: '“' + text + '” is already assigned for this aircraft.' };
      seen.add(key);
      const match = interpretAircraftVoiceCommand(key, { commands: catalogue.commands, localCommands: [target],
        personalAliases: { [key]: { command: target.id, priority: 2 } } });
      if (match.commandId !== target.id) return { error: '“' + text + '” is reserved or incomplete. Choose another phrase.' };
      const existing = interpretAircraftVoiceCommand(key, catalogue);
      if (existing.ok) warnings.push('“' + text + '” will override ' + existing.label + ' for this aircraft.');
    }
    return { warning: warnings.join(' ') };
  });
  const validation = computed(() => {
    const data = draft.value;
    if (!data) return {};
    const label = data.label.trim();
    if (!label || label.length > 64 || /[\p{C}<>]/u.test(label)) return { error: 'Enter a name of up to 64 characters without < or >.' };
    if (!data.steps.length) return { error: 'Add at least one step.' };
    const steps = [];
    for (const [i, step] of data.steps.entries()) {
      const command = commands.value.get(step.command);
      const input = aircraftCommandInput(command?.input, step.value);
      if (!input) return { error: 'Check the target for step ' + (i + 1) + '.' };
      if (phrases.value.length && !command.id.startsWith('user.') && !command.speech?.patterns?.length) {
        return { error: command.label + ' cannot be used by voice. Remove the phrases or this step.' };
      }
      steps.push({ command: step.command, ...input });
    }
    if (phraseCheck.value.error) return { error: phraseCheck.value.error };
    const id = data.id || newId(label, presets.value, commands.value);
    return { preset: { id, label, steps, phrases: phrases.value } };
  });
  function save() {
    const { preset } = validation.value;
    if (!preset) return false;
    if (!draft.value.id) return request({ type: 'create', preset });
    // Keep identity through moves and value changes, even for identical steps.
    return request({ type: 'update', preset, stepOrigins: draft.value.steps.map(step => step.origin ?? null) });
  }
  function remove(id) {
    return !!id && !draft.value && id === selected.value?.id && request({ type: 'delete', id });
  }
  return { canEdit, profileKey, snapshot, presets, selected, commands, busy, saving, saved, needsReload, error,
    draft, validation, phraseCheck, connect, disconnect, load, checkDraft, receive, select, start, cancel, add, move, save, remove };
});
