// The attestation codes an admin gives when turning a switch or a scope rule on, and which needs which.

export const ATTESTATION_CODES = [
  'owner_reviews',
  'spike22',
  'fairness',
  'queues_reviewed',
  'legal_recheck',
] as const; // CTL-100
export type AttestationCode = (typeof ATTESTATION_CODES)[number];

/** Keyed by `app_flags` key and by scope rule (`lists`, `directions`); CTL-101. */
export const REQUIRED_ATTESTATIONS: Readonly<Record<string, readonly AttestationCode[]>> = {
  funding_on: ['owner_reviews'],
  records_on: [],
  topic_lines_on: ['queues_reviewed'],
  disclosures_on: ['legal_recheck'],
  lists: [],
  directions: ['spike22', 'fairness'],
};

/** The codes needed to turn the flag on; [] for every flag the table does not name. */
export function requiredAttestFor(flagKey: string): readonly AttestationCode[] {
  return Object.hasOwn(REQUIRED_ATTESTATIONS, flagKey)
    ? (REQUIRED_ATTESTATIONS[flagKey] ?? [])
    : [];
}

/** The codes needed to turn a scope's rule on, from the same table. */
export function requiredAttestForScopeRule(
  rule: 'lists' | 'directions',
): readonly AttestationCode[] {
  return requiredAttestFor(rule);
}

const CODES: ReadonlySet<string> = new Set(ATTESTATION_CODES);

export function isAttestationCode(value: string): value is AttestationCode {
  return CODES.has(value);
}
