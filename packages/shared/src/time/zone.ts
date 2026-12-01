// A zone name is letters, digits and `_ + - /`, 1 to 64 characters, as IANA names are written.
const ZONE_PATTERN = /^[A-Za-z0-9_+\-/]{1,64}$/;

/** True when `zone` is an IANA zone name that Intl.DateTimeFormat accepts; false for any other string. */
export function isValidTimeZone(zone: string): boolean {
  if (!ZONE_PATTERN.test(zone)) {
    return false;
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch (error) {
    if (error instanceof RangeError) {
      return false;
    }
    throw error;
  }
}
