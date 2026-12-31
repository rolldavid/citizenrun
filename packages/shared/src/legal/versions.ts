/**
 * The day the newest texts take effect. A document whose front matter says `version: current` has
 * this date; one that stays as it was when others change is given its own date there and below.
 */
export const LEGAL_DATE = '2026-12-31';

/**
 * The current version of each agreement, the date its document took effect (L-age-consent, D-464).
 * A new value marks a material change and asks every user to agree again.
 */
export const LEGAL_VERSIONS = {
  terms: LEGAL_DATE,
  content_policy: LEGAL_DATE,
  privacy_policy: LEGAL_DATE,
} as const;

export type LegalVersions = typeof LEGAL_VERSIONS;
