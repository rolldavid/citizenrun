import { IMPACT_WEIGHT_OTHER, IMPACT_WEIGHT_STARRED } from './impact-constants.ts';
import type { UserIssue } from './impact.ts';

/** An issue with its display order (issues.sort). */
export type IssueRef = { issueId: string; sort: number };

type Candidate = { issueId: string; weight: number; starred: boolean; sort: number };

function better(a: Candidate, b: Candidate): boolean {
  if (a.weight !== b.weight) {
    return a.weight > b.weight;
  }
  if (a.starred !== b.starred) {
    return a.starred;
  }
  return a.sort < b.sort;
}

/** The user's issue with the largest a × R for the office; ties go to a starred issue, then the smaller sort. Null when R is 0 for every issue. RangeError when an issue has no sort. */
export function headlineIssue(
  userIssues: readonly UserIssue[],
  relevance: ReadonlyMap<string, 1 | 2 | 3>,
  issueSort: ReadonlyMap<string, number>,
): string | null {
  let best: Candidate | null = null;
  for (const issue of userIssues) {
    const sort = issueSort.get(issue.issueId);
    if (sort === undefined) {
      throw new RangeError('Every issue passed needs its sort.');
    }
    const r = relevance.get(issue.issueId);
    if (r === undefined) {
      continue;
    }
    const weight = (issue.starred ? IMPACT_WEIGHT_STARRED : IMPACT_WEIGHT_OTHER) * r;
    const candidate: Candidate = { issueId: issue.issueId, weight, starred: issue.starred, sort };
    if (best === null || better(candidate, best)) {
      best = candidate;
    }
  }
  return best === null ? null : best.issueId;
}

/** The office power that ties the office to an issue: the highest relevance, then the smaller power id in byte order. Null when no power of the office serves the issue. */
export function headlinePower(
  issueId: string,
  officePowers: readonly { powerId: string; relevance: 1 | 2 | 3 }[],
  issuePowers: ReadonlyMap<string, readonly string[]>,
): string | null {
  const ofIssue = issuePowers.get(issueId);
  if (ofIssue === undefined) {
    return null;
  }
  let best: { powerId: string; relevance: number } | null = null;
  for (const power of officePowers) {
    if (!ofIssue.includes(power.powerId)) {
      continue;
    }
    if (
      best === null ||
      power.relevance > best.relevance ||
      (power.relevance === best.relevance && power.powerId < best.powerId)
    ) {
      best = power;
    }
  }
  return best === null ? null : best.powerId;
}
