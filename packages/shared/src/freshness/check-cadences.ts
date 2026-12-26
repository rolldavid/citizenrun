// The rhythms on which a source is checked. The app reads this module: it holds no list of sources.

/** The rhythms a proof may name (PIPE-freshness "Source status"). */
export const CHECK_CADENCES = ['daily', 'weekly', 'monthly', 'yearly'] as const;

export type CheckCadence = (typeof CHECK_CADENCES)[number];

/** The longest age, in hours, of the last check of a source that keeps to each rhythm. */
export const CADENCE_WINDOW_HOURS: Readonly<Record<CheckCadence, number>> = Object.freeze({
  daily: 30,
  weekly: 8 * 24,
  monthly: 32 * 24,
  yearly: 380 * 24,
});
