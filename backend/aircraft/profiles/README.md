# Aircraft profiles

A profile tells FlightFabric how to recognise an aircraft, how to read its
state and which controls it accepts. Each profile belongs to one simulator and
has a key in the form `namespace/simulator/id`, for example
`bundled/msfs/fbw-a32nx` or `bundled/xplane/generic`.

## Where profiles live

Bundled YAML lives in [aircraft-definitions](../aircraft-definitions/).

- [integrations/](../aircraft-definitions/integrations/) holds each aircraft's
  fields, actions and command bindings together with its matching profiles.
- [profiles/](../aircraft-definitions/profiles/) holds standalone profiles
  and shared bases. Filenames start with `msfs-` or `xplane-`.
- [shared-commands.yaml](../aircraft-definitions/shared-commands.yaml) defines
  the common commands and simulator defaults.

The folder determines how FlightFabric reads a file. The profile key inside
the YAML determines its identity. Validation checks for duplicate keys and
compares relative paths with `release-profiles/user.json`.

This folder holds the code that loads and matches profiles, the
[profile schema](aircraft-profile.schema.json) and the
[vendor list for disabling generic fallback](no-generic-fallback-vendors.json).

The base profiles ship with FlightFabric. Old `Profiles/Aircraft/Local/` and
`Profiles/Aircraft/Community/` folders stay untouched. These folders are
unrelated to the MSFS `Community` folder.

## Custom controls and voice

This feature is for builds after 0.15.1. On Windows, open
`%APPDATA%\Flight Fabric` and create the folders you need. Save plain UTF-8
YAML, then quit and reopen FlightFabric. To undo a change, move the file
out of the folder and restart. Updates leave your files alone.

The current development build includes [lighting and display controls](examples/README.md)
for the 787-10, 747-8, 737 MAX 8, A320neo V2 and A330. You can use the
Control library, voice and the base panel files without installing YAML.
The extended panels and the A310-300 and BelugaXL examples still require
a personal file.

### Personal phrases

Save this in `Custom\voice.yaml` to add two phrases wherever the aircraft
already offers the beacon command. This works independently of aircraft files.

```yaml
schemaVersion: 1
aliases:
  "start the beacon": { command: lights.beacon.set, value: true }
  "stop the beacon":  { command: lights.beacon.set, value: false }
```

Use two or more words with letters, digits and single spaces. Give each phrase
one [voice command](../aircraft-definitions/shared-commands.yaml) and a fixed
value within its input range. Omit `value` for commands with no input.
For a spoken number, end the phrase with `{value}` and omit the fixed value.
For example, `"turn heading to {value}": { command: flightGuidance.heading.set }`
accepts “turn heading to two seven zero” wherever that command is available.

You can include “minus” or “negative” just before `{value}`. For example,
`"select rate negative {value}": { command: flightGuidance.verticalSpeed.set }`
turns “select rate negative five hundred” into −500 feet per minute.
For decimal settings, “point” and “decimal” work the same way.
`"target mach point {value}": { command: flightGuidance.mach.set }`
accepts “target Mach point seven eight” for Mach 0.78.

For altitude commands, “flight level” before the number means hundreds of feet.
With `"climb to flight level {value}": { command: flightGuidance.altitude.set }`,
“climb to flight level two hundred” selects 20,000 feet. The built-in
“set altitude 300” selects 30,000 feet. Say “set altitude 300 feet” for 300 feet.

With your aircraft loaded, try a personal phrase in **Settings → Voice → Start
microphone test**. You can compare what FlightFabric heard with the matched
command and target without sending anything to the aircraft.
Personal phrases change what FlightFabric does with the transcript. They
do not train the recognizer.

### Override a voice phrase

FlightFabric tries the words it heard first. If nothing matches, it corrects
common recognition errors while keeping the command wording. Only if that
also fails does it try dropping an optional “to” before a setting.

When several phrases match at the same stage, the highest priority wins.

1. The active aircraft's personal YAML file
2. Global `Custom\voice.yaml` for either simulator
3. Phrases bundled with the aircraft
4. Standard FlightFabric commands

If you define `"panel lights to {value}"`, both “panel lights to fifty” and
“uh panel lights to fifty” use it. “Panel lights fifty” stays separate.

For example, “let’s hit it” normally runs the takeoff lights preset. To turn
on just the landing lights on the FlyByWire A32NX, save this in
`Custom\Aircraft\my-a32nx.yaml`. If you already have a file for this profile,
add the phrase to its `aliases` section.

```yaml
schemaVersion: 1
override: bundled/msfs/fbw-a32nx
aliases:
  "lets hit it": { command: lights.landing.set, value: true }
```

Restart FlightFabric. “Takeoff lights” still runs the preset. Other aircraft
keep their own meaning for “let’s hit it”, including any global alias you set.
To undo the change, remove the entry and restart. Remove an empty `aliases`
section too, or move the file out of the folder if it contained only that alias.

On the desktop, search for a personal phrase to find its control. FlightFabric
skips reassigned phrases when suggesting what to say. Personal phrases stay
on the desktop, so paired devices still show the built-in phrases.

- Match a complete phrase or a trailing numeric pattern. For example,
  `"panel lights {value}": { command: configuration.lighting.all }` changes
  “panel lights fifty” wherever that command is available. “Set panel lights
  fifty” is a separate phrase. A fixed phrase can also override one spoken
  value. Use the words as transcribed, with lowercase or uppercase letters
  and no punctuation. “Fifty” and “50” are different in a fixed phrase.
- A fixed phrase supplies its own setting. For example, on the A32NX,
  `"flaps clean": { command: surfaces.flaps.set, value: "up" }` selects flaps up.
  `"landing lights out": { command: lights.landing.set, value: false }` switches
  the landing lights off. Use the exact wording you intend to say.
- You can define `"panel lights to full": { command: configuration.lighting.all, value: 100 }`
  alongside `"panel lights {value}"`. Invalid numbers still send nothing.
- Different actions at the same winning priority are ambiguous. If the winning command
  is unavailable or its value is invalid, nothing is sent. FlightFabric
  never tries a lower-priority command instead.
- Panel navigation, SimBrief questions and incomplete requests such as
  “set heading” stay reserved. Voice phrases do not change panel buttons,
  command permissions or simulator bindings.

### Personal presets

In desktop builds after 0.16.0, open **Preset Studio** in the sidebar.
You can work with the simulator closed.

1. Choose MSFS 2024 or X-Plane 12 and an aircraft.
2. Choose a preset under **Default presets** and select **Copy & edit**, or
   select **New** to start from scratch. Name the preset and adjust the steps.
   Search or filter by aircraft system to add commands.
   To run it by voice, enter one phrase per line.
3. Select **Preview** to review the steps without sending any commands.
4. Select **Save preset** or **Save copy**. When you're ready to use the changes,
   select **Restart FlightFabric** in the saved message and confirm.

Default presets are ready to use. On aircraft with separate lighting groups,
copy **Night cockpit** to change the brightness for each group. Procedures
such as **Start APU** stay together as one step.

Open **Aircraft controls → Panels** to use **Presets** or **My presets**. Hold a
personal button until it says **Release**, then lift. To keep a favourite
beside other controls, add it to a grid in **Panel Studio**. Move a lighting
slider or enter a value, then select **Apply**. A panel file contains only
the reference to a personal preset. The receiving PC needs its own matching
definition.

An amber triangle marks presets that override a built-in or global voice
command. Select the preset to see which phrase and command are affected.
To restore the original command, change or remove the phrase, save and restart.

Preset Studio saves the preset and its optional voice phrases (`aliases`)
in the aircraft YAML file under `%APPDATA%\Flight Fabric\Custom\Aircraft`.
It leaves `Custom\voice.yaml` untouched. You can also edit the aircraft
file directly, including in 0.16.0. Restart FlightFabric after editing.

For a family such as the PMDG 737, save the preset once. FlightFabric checks
every step against each model. A preset that needs a missing command or
a personal switch stays off that model. A separate aircraft file for a
variant takes priority. No files are merged.

On X-Plane 12 you can combine the commands FlightFabric already supports
for the stock 737-800, stock A330-300, Zibo 737-800X and ToLiss A320 family.
For example, in `xplane-zibo-737-800.yaml`,
use `schemaVersion: 1`, `override: bundled/xplane/zibo-737-800`, `presets`
and optional `aliases`. Custom datarefs, simulator writes and aircraft
matching rules are unavailable in this format.

#### Example for the FlyByWire A32NX

Save this example in `Custom\Aircraft\my-a32nx.yaml` under
`%APPDATA%\Flight Fabric`. If you already have a file for this aircraft,
merge the entries into it. Restart FlightFabric with the FlyByWire A32NX
loaded. On the desktop, “night cockpit” or “going dark” applies three
separate brightness settings. “My departure lights” leaves the strobes
in AUTO. The original takeoff lights preset is unchanged. Try the phrases
in the Settings microphone test first to check the match without running it.

```yaml
schemaVersion: 1
override: bundled/msfs/fbw-a32nx
presets:
  user.preset.nightCockpit:
    label: Night cockpit
    steps:
      - { command: configuration.lighting.cockpit, value: 25 }
      - { command: configuration.lighting.flood, value: 5 }
      - { command: configuration.lighting.displays, value: 45 }
  user.preset.departureLights:
    label: Departure lights
    steps:
      - { command: lights.landing.set, value: true }
      - { command: lights.runwayTurnoff.set, value: true }
      - { command: lights.noseMode.set, value: takeoff }
      - { command: lights.strobeMode.set, value: auto }
aliases:
  "night cockpit": { command: user.preset.nightCockpit }
  "going dark": { command: user.preset.nightCockpit }
  "my departure lights": { command: user.preset.departureLights }
```

Use up to 16 presets per aircraft and 1–12 ordered steps per preset.
Start each ID with `user.preset.` followed by a lowercase letter and
up to 63 more letters or digits. Choose [command IDs](../aircraft-definitions/shared-commands.yaml)
available to the aircraft, including its existing presets and personal
controls. Give each step its fixed setting. Omit `value` for a command
without an input. For example, `configuration.apu.start` requests the
aircraft's normal APU start procedure. It does not wait for APU availability.
Personal presets cannot call each other, add delays or specify simulator writes.

Aliases are optional and belong in that same aircraft file. You can also
[override a phrase](#override-a-voice-phrase) such as “takeoff lights”
by pointing it to `user.preset.departureLights`. In a full local profile,
put both sections under `integration.controlDefaults`. A preset
needs a complete phrase to run by voice. Each step must also be eligible
for voice control. The label alone never triggers it. The desktop and paired browsers approved
for aircraft controls can run personal presets. View-only browsers and the
MSFS toolbar cannot. Personal voice phrases stay on the desktop.

Review the steps before use. An invalid preset is disabled and reported
with the other custom file issues. FlightFabric checks all actions before
starting. If a later action fails, earlier changes stay in place. Progress
counts individual aircraft actions, so one step such as landing lights
can count as two. Check the cockpit before trying again. A retry starts
from the first step. FlightFabric can skip targets it confirms are already
set, but a button press or an increment can run again.

### Change a switch on an existing MSFS aircraft

Save one file per aircraft, for example `Custom\Aircraft\my-a32nx.yaml`.
Hover over the profile name to find the matched key and aircraft title.
All `L:EXAMPLE_...` names below are **fictional**. Substitute a variable
you have verified with the aircraft developer or simulator before testing.

```yaml
schemaVersion: 1
override: bundled/msfs/fbw-a32nx
replace:
  lights.beacon.set:
    lvar: L:EXAMPLE_BEACON
```

This changes the command in the Control library, saved panels and voice.
Personal presets calling this command use the replacement. Other commands,
dedicated aircraft actions and built-in preset steps keep their shipped
behaviour. The override covers every livery matching that key. A forced manual
match alone cannot activate a custom control.

This also works for standalone profiles such as `bundled/msfs/fss-e175`.
Use `replace` and `add` together in the same override to change existing
commands and add personal controls. If a future integration keeps the same
key, the override still targets it. FlightFabric checks it against the new
commands at startup. Personal YAML cannot register a trusted adapter.

If you already use one of the five airliner examples, your base or
extended file still takes precedence for the commands it defines.
You can keep just your own changes in a single override. Unrelated
built-in controls stay available. Moving the file out and restarting
restores the defaults with the same panel keys and command IDs.

### Add an MSFS aircraft

Save this example as `Custom\Aircraft\example-twin.yaml`. Use automatic
matching. Supply the full title for each livery. Matching ignores case and
extra spaces. Keep `id` stable because it identifies your saved panels.

Exact titles work with standard controls and the general aviation, turboprop,
regional jet and wide-body category profiles. For example, list your C172's
title to change only that aircraft. An `override` of `bundled/msfs/ga-base`
would affect other aircraft in that category too. Keep titles in one file
on the same base profile. For a dedicated aircraft, use its `override` key.

### Define a plane with its own characteristics

Save the following as `Custom\Aircraft\example-twin.yaml`. The aircraft,
titles and controls in this example are fictional. The two titles share
one profile, panel layout and set of controls. Replace them with the
complete MSFS titles you see in FlightFabric.

```yaml
schemaVersion: 1
profiles:
  local/msfs/example-twin:
    version: 2
    namespace: local
    simulator: msfs
    id: example-twin
    name: Example Twin
    aircraft:
      category: B
      engines: { count: 2, type: piston }
      flaps:
        notches:
          - { value: 0, label: UP }
          - { value: 15, label: TAKEOFF }
          - { value: 30, label: FULL }
        landingNotches: [30]
    integration:
      matching:
        titleEquals: ["Example Twin Classic", "Example Twin Blue"]
integration:
  id: example-twin
  fields:
    cabin.fanRunning:
      sources:
        - route: { type: lvar, name: "L:EXAMPLE_FAN_POSITION", unit: Number }
          decode: { type: boolean, falseValues: [0], trueValues: [2] }
  controlDefaults:
    schemaVersion: 1
    override: local/msfs/example-twin
    add:
      user.cabinFan.set:
        label: Cabin fan
        input: boolean
        inputEvent: EXAMPLE_CABIN_FAN
        readback: { fieldId: cabin.fanRunning, expectedInput: true, freshness: field, timeoutMs: 2000 }
    aliases:
      "twin fan on":  { command: user.cabinFan.set, value: true }
      "twin fan off": { command: user.cabinFan.set, value: false }
```

Use one `local/msfs/<id>` profile per file. The profile uses the same
version 2 structure as bundled aircraft. List flaps in handle-index order,
starting at index zero. Category, engines and flaps are optional. You can
start with `aircraft: {}` and omit the top-level `integration` until you have
controls to add. Keep the matching section inside the profile.

The fan sends 0 or 1. Its position comes from a separate LVar that reports
0 or 2. With `readback`, FlightFabric requires a fresh reading before sending,
then waits for a newer reading of that field matching the requested state.
An unconfirmed write can still have moved the control. It is never retried.
Choose 100–5000 ms for the timeout. For indication alone, replace the
`readback` line with `readField: cabin.fanRunning`.

Each field uses one numeric LVar. Use a boolean decoder as above, a number
decoder such as `{ type: number, precision: 1 }`, or an enum decoder such as
`{ type: enum, values: { "0": off, "2": auto, "5": high } }`. Map all
positions of the control. Use each field in the same file. A confirmed
control needs a named Input Event or a separate write LVar.

For an existing aircraft, omit `profiles` and `integration.id`. Set
`integration.controlDefaults.override` to its bundled profile key.
You can also put a complete short-form file inside
`integration.controlDefaults`. Personal files cannot register trusted adapters,
select SDK routes, define low-level simulator procedures or replace scoring rules.
The live profile uses the characteristics you supply. Category can affect
live scoring. History keeps the bundled base key, so later rescoring may
differ if you supplied a different category.

### Short form for controls and voice

This alternative works without aircraft characteristics. Install just one
of the Example Twin files.

```yaml
schemaVersion: 1
id: example-twin
name: Example Twin
match:
  msfsTitles: ["Example Twin Classic", "Example Twin Classic Blue"]
add:
  lights.wing.set:
    lvar: L:EXAMPLE_WING_LIGHTS
  user.cabinFan.set:
    label: Cabin fan
    input: boolean
    lvar: L:EXAMPLE_CABIN_FAN
    readLvar: L:EXAMPLE_FAN_POSITION
    values: { off: 0, on: 2 }
aliases:
  "cabin fan on":  { command: user.cabinFan.set, value: true }
  "cabin fan off": { command: user.cabinFan.set, value: false }
```

Open Panel Studio to place the controls. Aircraft-specific phrases belong in
the aircraft file. Your aircraft keeps its detected controls and scoring
profile. Your saved panels remain separate from other aircraft.

### Selectors, dials, buttons and relative turns

This separate example adds controls to an existing MSFS aircraft. Replace
the fictional names with ones you have verified on that aircraft. If you
already have an override for this aircraft, combine the entries in one file.

```yaml
schemaVersion: 1
override: bundled/msfs/fbw-a32nx
add:
  user.vent.set:
    label: Vent
    input: enum
    lvar: L:EXAMPLE_VENT
    values: { off: 0, auto: 3, high: 5 }
  user.flood.set:
    label: Flood
    input: number
    min: 0
    max: 100
    step: 5
    units: percent
    lvar: L:EXAMPLE_FLOOD
  user.call.press:
    label: Call
    input: button
    lvar: L:EXAMPLE_CALL
    value: 1
    release: 0
  user.trim.turn:
    label: Trim
    input: rotary
    decrease: { inputEvent: EXAMPLE_TRIM, value: -1 }
    increase: { inputEvent: EXAMPLE_TRIM, value: 1 }
aliases:
  "vent automatic": { command: user.vent.set, value: auto }
  "set cabin flood {value}": { command: user.flood.set }
  "call cabin": { command: user.call.press }
  "trim down": { command: user.trim.turn, value: decrease }
  "trim up": { command: user.trim.turn, value: increase }
```

- `enum` maps 2–16 named positions to distinct numbers. Use lower-case
  names starting with a letter, followed by letters, digits or hyphens.
- `number` sets an absolute value. Supply `min` and `max` with a whole
  number of steps between them. The default step is 1. Optional `units` are
  `percent`, `degrees`, `feet`, `feet-per-minute`, `knots` or `rpm`.
  Say “set cabin flood twenty five” or enter 25. The dial can also step
  from a fresh reading. Values outside the range or between steps fail.
- `button` sends `value` once (default 1). For a momentary pushbutton,
  specify `release`. FlightFabric sends it once about 150 ms after the
  simulator accepts the press, provided the same aircraft and connection
  remain active. Leave it out for an action that resets itself.
- `rotary` sends one action per increase or decrease, each with the same
  options as a button. The directions can have different targets. Choose
  this for a knob that takes relative steps instead of an absolute target.

For each action, choose `lvar` or `inputEvent`. The latter is the **exact
name** of an MSFS Input Event on the loaded aircraft. FlightFabric checks
that the event exists and accepts one floating-point number before sending.
It cannot tell whether that number operates the intended switch. A successful
send does not confirm that the cockpit moved. Arbitrary simulator key events,
calculator expressions, SDK calls and scripts are unavailable.

### Rules for authors

- The [five built-in lighting sets](examples/README.md)
  accept existing files that use `add` for the original personal commands.
  A replacement keeps the same command ID. Include any extra voice phrases
  you want for the new target. Other lighting controls keep their defaults.
- Use `add` for absent commands and `replace` for existing commands. New
  `user.*` commands need a label and an input type. Shared commands keep
  their original label, input type, limits and phrases. Omit `input` and
  `label` for these. The [JSON schema](user-aircraft-schema.json) describes both file
  formats. FlightFabric also checks command IDs, eligibility and conflicts.
- Eligible shared switch IDs are `lights.beacon.set`, `lights.nav.set`,
  `lights.strobe.set`, `lights.taxi.set`, `lights.landing.set`, `lights.wing.set`,
  `lights.logo.set` and `lights.wheelWell.set`. SDK actions and sequences
  are protected. The first five IDs also accept `standard: true` for the
  built-in MSFS operation.
- The extended examples use `standard: true` for selected targets
  (`flightGuidance.speed.set`, `flightGuidance.heading.set`,
  `flightGuidance.altitude.set` and `flightGuidance.verticalSpeed.set`), standby tuning
  (`radios.com1.setStandby`, `radios.com2.setStandby`,
  `radios.nav1.setStandby` and `radios.nav2.setStandby` in MHz),
  `surfaces.spoilersArmed.set` and `surfaces.autobrake.stepUp` or
  `surfaces.autobrake.stepDown`. For example,
  `radios.com1.setStandby: { standard: true }` tunes the standby receiver.
  The command fixes the event and its parameters. This option cannot
  swap frequencies, engage the autopilot or deploy spoilers. Check the
  aircraft's response before relying on a mapping.
- Other eligible [shared commands](../aircraft-definitions/shared-commands.yaml)
  include `flightGuidance.heading.set`, `flightGuidance.altitude.set`,
  `flightGuidance.speed.set`, `flightGuidance.verticalSpeed.set`,
  `warnings.masterCaution.press` and `warnings.masterWarning.press`,
  plus cabin signs and light mode selectors. Map every position offered
  by the aircraft for a shared selector. For example, a heading replacement
  can use `flightGuidance.heading.set: { inputEvent: EXAMPLE_HEADING, readLvar: L:EXAMPLE_HEADING }`.
- Switches, selectors and absolute dials read their LVar by default. Use
  `readLvar` for a separate indication or to read back an Input Event.
  Use the same encoding for writing and reading. Boolean switches default
  to `values: { off: 0, on: 1 }`. Stale or unrecognised positions show as unknown.
- Limit each file to 64 KiB, 64 controls and 128 phrases. Up to 64 aircraft
  files are read. Use one document, no YAML anchors, imports or code.
  A bad alias entry leaves other phrases and controls available. Check
  desktop diagnostics for the first error in each file, correct it and
  restart. Invalid YAML (including duplicate keys), invalid file structure,
  invalid controls and conflicting aircraft matches still invalidate a file.
- If using AI, give it the schema, an example and the actual variable names
  and values. Check every mapping before use. A valid LVar can affect the
  wrong system. Test one control at a time while parked and verify the result
  in the cockpit.

## File shape

A YAML file has `schemaVersion: 1`, an optional top-level `integration` block
with the aircraft's adapter fields, actions and commands, and a `profiles` map
keyed by full profile key. One file can hold a family base and its variants.
Aircraft without an adapter get a profile-only file such as
`profiles/msfs-fss-e175.yaml`.

```yaml
schemaVersion: 1
profiles:
  bundled/msfs/example-airliner:
    version: 2
    id: example-airliner
    name: Example Airliner
    simulator: msfs
    namespace: bundled
    extends: bundled/msfs/boeing-base
    aircraft:      # how the aircraft behaves
      category: C
      flaps: {}
      landing: {}
      stability: {}
    integration:   # how the simulator exposes it
      matching: {}
      telemetry: {}
      controls: {}
      presentation: {}
    meta: {}
    provenance: {}
```

Put aircraft behaviour under `aircraft`: flap detents, landing configuration,
engine count and type, and stability metadata. Put anything that names a
simulator primitive under `integration`: title or `.acf` matching, LVARs,
datarefs, SDK channels, commands, control actions and UI presentation.

Use the full `namespace/simulator/id` form for `extends`.

## Families and variants

One profile can cover a family, such as `example-airliner-family`, when the
variants share bindings, cockpit signals, controls, flap and gear behaviour and
scoring assumptions. Flight logs keep the exact simulator aircraft name, and
`aircraft_profile_id` records which profile was active.

Split a variant into its own profile only when FlightFabric needs to model a
real difference: other LVAR, SDK, dataref or command names, a different engine
layout, different flap detents or limits, or different stability or fallback
rules. Let the variant inherit what still matches, and keep an alias so older
logs and settings still resolve.

## Stability and debrief scoring

Approach scoring uses shared, versioned rules rather than per-aircraft limits.
Aircraft outside category A use the common `transport-v4` rules. Category A
aircraft use the lighter `ga-profile-v4` rules, where `aircraft.stability`
values can override the common ones. Landing grade overrides in
`aircraft.landing.grades` also apply only to category A.

For transport aircraft, editing `aircraft.stability` doesn't change the score.
Profiles still matter because they decode gear, flap, spoiler and throttle
data. A saved result is explained by its recorded scoring context, not by the
profile active today.

`vref` ranges are metadata. FlightFabric doesn't calculate the pilot's Vref or
Vapp. The transport assessment uses a selected-speed target only when the
autothrottle is active and the source is reliable (see
`backend/stability/approach-assessment.ts`).

## Telemetry

`integration.telemetry.preferred` names the main data source. For MSFS,
`simconnect` keeps the normal SimConnect frame for speed, altitude, attitude,
engines, gear, flaps and general systems. LVARs listed under
`integration.telemetry.lvars` are still read and fill in the specific fields
the profile maps, such as autopilot modes, MCP or FCU windows, spoilers and
lights. Having LVARs isn't a reason to change `preferred`. Pick another source
only when SimConnect is unreliable for that aircraft, and record why in
`provenance.verification`.

## Adapters and panels

Aircraft panels work with stable logical field and action IDs. Raw vendor
names, source choice and write mechanics stay in the backend. A profile gets a
panel in one of two ways.

**Bundled adapter.** The profile names an adapter:

```yaml
integration:
  aircraftSpecific:
    adapter: fbw-a32nx
```

The adapter only activates when both the adapter ID and the full profile key
match a backend registration, so only `bundled/msfs/fbw-a32nx` can use
`fbw-a32nx`. Writes also need the current profile revision. The adapter's
fields, decoders, actions, guards, confirmation rules, transport routes and
command bindings live in the file's top-level `integration` block. The shared
command vocabulary is in `aircraft-definitions/shared-commands.yaml`. Profile
entries must not contain calculator code, routes or guard definitions, and they
can't replace the source that confirms a write. Sources are listed in order of
preference and the first supported one is chosen when the profile loads. There
is no live failover.

**Read-only template.** Without an adapter, a profile can declare bounded read
fields and pick a registered template:

```yaml
integration:
  telemetry:
    aircraftSpecific:
      fields:
        mcp.altitudeFt:
          source: { type: sdk, adapter: clientdata-manifest, path: automation.mcp.altitudeFt }
          decode: { type: number, precision: 0 }
  presentation:
    aircraftSpecific:
      template: example-template
```

Here `source.adapter` names a telemetry source, not a trusted integration.
Templates receive decoded values only, never raw SDK payloads or code from a
profile.

## Flaps

Flap notches turn the flap handle index or a custom flap LVAR into a cockpit
label. X-Plane profiles can give each detent a `handleRatio` so the lever
position snaps to the right stop. Wing deflection is measured separately.

Stability scoring treats flaps as set when extension is above 10 percent or the
notch is above zero, then checks that flap percentage doesn't change after the
stability gate. The value doesn't need to appear in `landingNotches`.

Broad base profiles (`airbus-base`, `boeing-base`, `widebody-base`,
`regional-jet`, `ga-base`, `turboprop-base`) and generic fallbacks must not
define `aircraft.flaps.notches`. Put detents on a specific aircraft or a narrow
family. An empty `notches` array is fine when the handle slots are unverified
but the block carries other data. Profiles with active flap LVARs need a
verified, non-empty table.

## Control actions

The UI sends intents such as `gear down` or `autopilot heading set 240`, and
`integration.controls` turns them into simulator actions. An action can be one
object or an ordered list, so a preferred control can fall back to a safer one:

```yaml
integration:
  controls:
    autopilot:
      selectorActions:
        headingSet:
          - { type: input-event, name: CUSTOM_HEADING_INPUT, verification: untested }
          - { type: key-event, name: HEADING_BUG_SET, verification: verified }
```

- **MSFS types:** `key-event`, `input-event`, `html-event`, `lvar` and
  `simvar`. The SimConnect sidecar runs `key-event`, `lvar` and `simvar`, plus
  `input-event` when it reports Input Event support. `html-event` can't be sent from
  outside the sim.
- **X-Plane types:** `command` and `dataref`, with `backend: xplane`. Commands
  need Web API v2 or newer and only confirm delivery; dataref writes are read
  back. The generic X-Plane profile maps only stock gear, flaps and exterior
  lights.
- **Generic fallback:** without a profile mapping, MSFS allows only gear up,
  down and toggle and flaps up or down one step. `genericFallback: true` allows
  broad simulator controls. `genericFallback: false` blocks even gear and flaps
  unless `standardSurfaceFallback: true` is also set. `standardLightFallback:
  true` adds the standard light controls. For PMDG, profile normalization
  always disables both generic and standard surface fallback. Explicitly
  mapped controls still work.
- **Verification:** every active action needs `verification`. Use `untested`
  when a source exists but nothing has been tried in the sim, `partial` when
  only part of the chain has been checked, and `verified` when the name is in
  `provenance.sources[]` and the write has been tested on the aircraft.

Actions are simulator tokens, not scripts. Names, units and values are bounded,
and unexpected fields or nested payloads are rejected. Adapter routes and
calculator code belong in the adapter, not in `integration.controls`. Reads and
writes are declared separately even when they use the same name, because many
aircraft read state from a different variable than the one they write.

## Matching

Selection fails safe:

1. A manual override wins, even when the aircraft changes.
2. Otherwise FlightFabric matches the simulator's aircraft identity.
3. Conflicting product, AI traffic or passive-aircraft evidence rules a
   candidate out.
4. If the result is still ambiguous, the generic profile for that simulator is
   used.

**MSFS** matches on the aircraft `TITLE`, which is read on every connection.
Paths from `AircraftLoaded` are a hint only, and `aircraft.cfg` fields are used
only when that exact file can be read. MSFS 2024 modular liveries have no
unique title, so an unknown custom title falls back to generic or to the manual
selector. Don't add broad ICAO or folder-name guesses to avoid that.

Both personal and bundled MSFS profiles accept `integration.matching.titleEquals`
for a list of complete titles. Only bundled profiles can use the following
additional rules.

- `titleContains`, `titleRegex`, `titleExcludes`
- `configPathContains`, `configPathRegex`, `configPathExcludes`
- `aircraftCfg` for fields such as `icao_type_designator`, `title` and
  `ui_createdby`, which must identify both the type and the vendor

Exclusions beat every positive rule. The one exception is a bare `Community`
path segment: it neither triggers an exclusion nor counts as evidence, while
more specific exclusions still apply. Child profiles inherit their parent's exclusions unless
they replace the arrays.

**X-Plane** uses `integration.matching.xplane.acfPaths`, `acfFileNames` and
`aliases`. When variants share one `.acf`, `integration.controls.xplaneIdentity`
limits writes to a path pattern plus the live ICAO code. The ToLiss profile
uses this for the A320neo.

## Adding a profile

Add the profile to its family's YAML file, or create a profile-only file in
`aircraft-definitions/profiles/` and add its path to `include.backend` in `release-profiles/user.json`.
See the [MSFS](../aircraft-definitions/profiles/msfs-generic.yaml) and
[X-Plane](../aircraft-definitions/profiles/xplane-generic.yaml) profiles for
working examples. Start with the smallest set of fields your aircraft needs.

```yaml
schemaVersion: 1
profiles:
  bundled/msfs/my-aircraft:
    version: 2
    id: my-aircraft
    name: My Aircraft
    simulator: msfs
    namespace: bundled
    aircraft:
      category: C
    integration:
      matching:
        titleContains: [My Aircraft]
      telemetry:
        preferred: simconnect
    meta:
      status: experimental
      platforms: [msfs2020, msfs2024]
```

## Provenance

Every active custom mapping needs a matching entry in `provenance.sources[]`:
LVARs, SDK channels, adapter selections, X-Plane datarefs and commands, and
custom control action names. Name the exact variables in the source notes. A
wildcard such as `VENDOR787_MCP_*` is fine when the source covers the whole
family. Standard MSFS SimVars are covered by the Microsoft SDK.

A source can set `supportsActiveMappings: true` when:

- `authority` is `simulator-vendor` or `aircraft-vendor`;
- `access` is `public` or `vendor-install`;
- `type` is `official-sdk`, `official-docs` or a vendor-run `forum`;
- its notes name the exact variables or a documented wildcard.

An experimental, partially verified profile can instead point to a checked-in
in-sim test record (`type: manual-testing`, `authority: operator`).

Explain any `preferred` source other than `simconnect`, and any SimVar marked
unreliable or suppressed. A profile with active custom mappings is
`meta.status: production` only when `provenance.verification.status` is
`verified`, and the reverse. Keep a mapping inactive until its evidence is in
place.

## Validation

- `npm run validate:profiles` (add `-- --strict` for strict mode)
- `node scripts/validate-profile-completeness.js`
- `npm run test:aircraft-profile-provenance`
- `npm run build:backend:runtime`
- `npm run test:rust-sidecar` when SDK mappings change
