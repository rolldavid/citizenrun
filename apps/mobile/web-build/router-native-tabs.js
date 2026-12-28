// The router asks of each child of a navigator whether it is a trigger of its native tabs, which the
// app has none of.
export function isNativeTabTrigger() {
  return false;
}
