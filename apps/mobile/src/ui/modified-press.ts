/** What a click says of the keys held and the button pressed; a touch says none of it. */
type PressModifiers = {
  metaKey?: unknown;
  ctrlKey?: unknown;
  shiftKey?: unknown;
  altKey?: unknown;
  button?: unknown;
};

/** True when the press belongs to the link itself: a new tab, a new window, a download. */
export function isModifiedPress(event: { nativeEvent?: object } | undefined): boolean {
  const native: PressModifiers | undefined = event?.nativeEvent;
  if (native === undefined) return false;
  return (
    native.metaKey === true ||
    native.ctrlKey === true ||
    native.shiftKey === true ||
    native.altKey === true ||
    (native.button !== undefined && native.button !== 0)
  );
}
