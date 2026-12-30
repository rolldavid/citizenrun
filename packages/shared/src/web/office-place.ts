/** The place an office is in, as a hero subtitle and the heads write it: `<jurisdiction>, <state>`. */
export function officePlace(jurisdictionName: string, state: string): string {
  return `${jurisdictionName}, ${state}`;
}
