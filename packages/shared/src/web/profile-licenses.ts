const SHARE_ALIKE = /^CC-BY-SA-/;

/**
 * Whether a photo under `license` is shown only on the person's own page, whole and with its credit
 * and licence, never in a round avatar, a card or a preview (D-1111): the share-alike licences, any
 * version or port of them. False for null.
 */
export function isProfileOnlyLicense(license: string | null): boolean {
  return license !== null && SHARE_ALIKE.test(license);
}
