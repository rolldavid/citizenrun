/**
 * The day the newest texts take effect. A document whose front matter says `version: current` has
 * this date; one that stays as it was when others change is given its own date there and below.
 */
export const LEGAL_DATE = '2027-01-02';

/**
 * The current version of each agreement, the date its document took effect (L-age-consent, D-464).
 * A new account agrees to these. A new value alone asks nobody again.
 */
export const LEGAL_VERSIONS = {
  terms: LEGAL_DATE,
  content_policy: LEGAL_DATE,
  privacy_policy: LEGAL_DATE,
} as const;

export type LegalVersions = typeof LEGAL_VERSIONS;

/**
 * The oldest version of each agreement that is still enough (D-1220). An account whose recorded
 * version is older, or that has none, is asked to agree to the current one; nobody else is.
 *
 * A change needs a mark here, its document's new date, when it does something new with data we
 * already hold, or when a law or a store asks for a new agreement. Any other change leaves this as
 * it is. Today nothing is marked: each value is the first version that was ever recorded.
 */
export const LEGAL_VERSIONS_ENOUGH: Readonly<Record<keyof LegalVersions, string>> = {
  terms: '2026-11-25',
  content_policy: '2026-11-25',
  privacy_policy: '2026-11-25',
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Whether an agreement to `version` still stands when `enough` is the oldest version that does.
 * Versions are plain days, written so that their order as text is their order in time. No version,
 * and one that is no day, does not stand.
 */
export function agreementStands(version: string | null | undefined, enough: string): boolean {
  return version !== null && version !== undefined && DAY.test(version) && version >= enough;
}

/**
 * Whether an app may still send `version` as what a person agrees to: one that stands, and none
 * that is newer than the current one. An app that was built before the newest text opens the newest
 * text all the same, because its links lead to the pages of the server.
 */
export function agreementAccepted(kind: keyof LegalVersions, version: string): boolean {
  return agreementStands(version, LEGAL_VERSIONS_ENOUGH[kind]) && version <= LEGAL_VERSIONS[kind];
}
