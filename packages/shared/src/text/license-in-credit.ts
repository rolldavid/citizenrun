const OUR_OWN_ID = /^LicenseRef-/i;
const PUBLIC_DOMAIN_ID = /^LicenseRef-PD(?:-|$)/i;
const PUBLIC_DOMAIN_SAID = /\bpublic domain\b/i;

/**
 * What a photo's credit says of its licence after the author. A licence with a public id is said by
 * it. An id that starts with LicenseRef is a mark of the data and is never shown: for a photo in the
 * public domain the words say so, once, and any other is left to the credit itself.
 */
export function licenseInCredit(
  credit: string,
  license: string | null,
): { kind: 'none' } | { kind: 'publicDomain' } | { kind: 'id'; id: string } {
  if (license === null) return { kind: 'none' };
  if (!OUR_OWN_ID.test(license)) return { kind: 'id', id: license };
  return PUBLIC_DOMAIN_ID.test(license) && !PUBLIC_DOMAIN_SAID.test(credit)
    ? { kind: 'publicDomain' }
    : { kind: 'none' };
}
