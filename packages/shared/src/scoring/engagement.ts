// The feed's engagement term over the ranked counters (L-engagement-term, D-408).

export const ENGAGEMENT_WEIGHTS = { likes: 1, comments: 2, reposts: 3 } as const; // L-engagement-term
export const ENGAGEMENT_LOG_DIVISOR = 3; // L-engagement-term

export type RankedCounts = {
  rankedLikes: number | null;
  rankedComments: number | null;
  rankedReposts: number | null;
};

/** A ranked counter as a count: null is 0, and a negative or fractional count is refused. */
function countOf(value: number | null): number {
  if (value === null) {
    return 0;
  }
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError('A ranked counter must be a whole number of zero or more.');
  }
  return value;
}

/** min(log10(1 + likes + 2 × comments + 3 × reposts) / 3, 1) over the ranked counters; a null count is 0. */
export function engagementTerm(post: RankedCounts): number {
  const weighted =
    ENGAGEMENT_WEIGHTS.likes * countOf(post.rankedLikes) +
    ENGAGEMENT_WEIGHTS.comments * countOf(post.rankedComments) +
    ENGAGEMENT_WEIGHTS.reposts * countOf(post.rankedReposts);
  return Math.min(Math.log10(1 + weighted) / ENGAGEMENT_LOG_DIVISOR, 1);
}
