// Keep keyboard navigation inside the visible controls of an open dialog.
export function containDialogFocus(event, root) {
  if (event.key !== 'Tab' || !root) return;
  const activeDialog = event.target?.closest?.('[role="dialog"][aria-modal="true"]');
  if (activeDialog && activeDialog !== root && !activeDialog.contains(root)) return;
  const focusable = Array.from(root.querySelectorAll(
    'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex="-1"])',
  )).filter(element => element.tabIndex >= 0 && !element.closest('[inert]') && element.getClientRects().length > 0);
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const active = root.ownerDocument.activeElement;
  let target = null;
  if (!first) {
    target = root;
  } else if (!root.contains(active)) {
    target = event.shiftKey ? last : first;
  } else if (!focusable.includes(active)) {
    // The dialog or a scrolling region in it has focus, for example after a
    // click on static content. Native navigation would start from the click
    // point and can leave the dialog, so move to the nearest control instead.
    target = event.shiftKey
      ? focusable.filter(element => follows(element, active)).pop() || last
      : focusable.find(element => follows(active, element)) || first;
  } else if (active === (event.shiftKey ? first : last)) {
    target = event.shiftKey ? last : first;
  }
  if (!target) return;
  event.preventDefault();
  target.focus({ preventScroll: true });
}

// True when `later` comes after `earlier` in document order, including inside it.
function follows(earlier, later) {
  return Boolean(earlier.compareDocumentPosition?.(later) & 4);
}
