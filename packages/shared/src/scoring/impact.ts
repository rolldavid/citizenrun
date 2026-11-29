import {
  IMPACT_MAX,
  IMPACT_WEIGHT_LOGGED_OUT,
  IMPACT_WEIGHT_OTHER,
  IMPACT_WEIGHT_STARRED,
} from './impact-constants.ts';

/** Impact is a percentage (L-impact). */
const PERCENT = 100;
/** The top of the relevance scale (L-impact). */
const RELEVANCE_MAX = 3;

/** One of the user's issues (user_issues). */
export type UserIssue = { issueId: string; starred: boolean };

/** Impact for one user, 0..100 and unrounded; 0 when no issue matches; null when scale, pivot or term factor is null. A missing relevance is 0. */
export function impact(
  userIssues: readonly UserIssue[],
  relevance: ReadonlyMap<string, 1 | 2 | 3>,
  scale: number | null,
  pivot: number | null,
  termFactor: number | null,
): number | null {
  if (scale === null || pivot === null || termFactor === null) {
    return null;
  }
  let product = 1;
  for (const issue of userIssues) {
    const weight = issue.starred ? IMPACT_WEIGHT_STARRED : IMPACT_WEIGHT_OTHER;
    const r = relevance.get(issue.issueId) ?? 0;
    product *= 1 - (weight * r) / RELEVANCE_MAX;
  }
  return Math.min(IMPACT_MAX, PERCENT * (1 - product) * scale * pivot * termFactor);
}

/** Impact for one issue on a logged-out page, 0..100 and unrounded; 0 when relevance is 0; null when a factor is null. */
export function impactForIssue(
  relevance: 0 | 1 | 2 | 3,
  scale: number | null,
  pivot: number | null,
  termFactor: number | null,
): number | null {
  if (scale === null || pivot === null || termFactor === null) {
    return null;
  }
  return Math.min(
    IMPACT_MAX,
    PERCENT * ((IMPACT_WEIGHT_LOGGED_OUT * relevance) / RELEVANCE_MAX) * scale * pivot * termFactor,
  );
}
