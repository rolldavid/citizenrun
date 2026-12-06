/**
 * True when the person page draws the "I'll help" control for this viewer (D-948: the campaign's own
 * Donate and Volunteer links no longer count). It reads nothing about money or records.
 */
export function showsSolicitingControl(vm: {
  links: { donate: unknown; volunteer: unknown };
  help: unknown;
}): boolean {
  // links.donate and links.volunteer are read only to draw them.
  return vm.help !== null;
}
