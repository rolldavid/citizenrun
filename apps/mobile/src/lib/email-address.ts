// The check zod's `z.email()` makes, without zod: every page of the app loads the files that use it.
const EMAIL_ADDRESS =
  /^(?:[A-Za-z0-9_'+-]+\.)*[A-Za-z0-9_'+-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/;

/** True for one plain address: no name, no list and no header behind it. */
export function isEmailAddress(value: string): boolean {
  return EMAIL_ADDRESS.test(value);
}
