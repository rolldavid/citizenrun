// The attestation codes an admin gives when turning a switch on, and which switch needs which.

export const ATTESTATION_CODES = ['owner_reviews'] as const; // CTL-100
export type AttestationCode = (typeof ATTESTATION_CODES)[number];

export const REQUIRED_ATTESTATIONS: Readonly<Record<string, readonly AttestationCode[]>> = {
  funding_on: ['owner_reviews'],
};

/** The codes needed to turn the flag on; [] for every flag the table does not name. */
export function requiredAttestFor(flagKey: string): readonly AttestationCode[] {
  return Object.hasOwn(REQUIRED_ATTESTATIONS, flagKey)
    ? (REQUIRED_ATTESTATIONS[flagKey] ?? [])
    : [];
}

const CODES: ReadonlySet<string> = new Set(ATTESTATION_CODES);

export function isAttestationCode(value: string): value is AttestationCode {
  return CODES.has(value);
}
