import { ISSUES_MAX, ISSUES_MIN, STARRED_MAX } from '@citizenrun/shared';
import type { Issue, Me } from '@citizenrun/shared';

import type { OnboardingIssuesData } from './issues.types';

/** Where the picks are made: the step of sign-up, or Settings, where any number may be liked. */
export type IssuesPlace = 'signUp' | 'settings';

const SIGN_UP_LIMITS: OnboardingIssuesData['limits'] = {
  min: ISSUES_MIN,
  max: ISSUES_MAX,
  maxStarred: STARRED_MAX,
};

function bySort(issues: readonly Issue[]): Issue[] {
  return [...issues].sort((a, b) => a.sort - b.sort);
}

/** The grid in sort order, the saved picks to start from and the limits. */
export function buildIssuesStep(input: {
  issues: readonly Issue[];
  me: Me;
  place: IssuesPlace;
}): Pick<OnboardingIssuesData, 'issues' | 'initial' | 'limits'> {
  const { issues, me, place } = input;
  return {
    issues: bySort(issues),
    initial: me.issues,
    limits:
      place === 'signUp' ? SIGN_UP_LIMITS : { min: 0, max: issues.length, maxStarred: STARRED_MAX },
  };
}

type IssuePick = { issueId: string; starred: boolean };
type IssueChange = { issueId: string; liked: boolean; starred?: boolean };

/**
 * What a person changed among the issues the list holds, each one named: whatever they left alone,
 * and whatever this build does not know, stays as the server has it.
 */
export function issueChanges(
  picked: readonly IssuePick[],
  saved: readonly IssuePick[],
  issues: readonly Issue[],
): IssueChange[] {
  const now = new Map(picked.map((pick) => [pick.issueId, pick.starred]));
  const before = new Map(saved.map((pick) => [pick.issueId, pick.starred]));
  return bySort(issues).flatMap(({ id }): IssueChange[] => {
    const starred = now.get(id);
    if (starred === before.get(id)) return [];
    return starred === undefined
      ? [{ issueId: id, liked: false }]
      : [{ issueId: id, liked: true, starred }];
  });
}

/** The E-ME-09 list in sort order, or null when the picks break 3 to 10 or more than 3 stars. */
export function issuesBody(
  picked: readonly { issueId: string; starred: boolean }[],
  issues: readonly Issue[],
): { issueId: string; starred: boolean }[] | null {
  const seen = new Set<string>();
  const unique: { issueId: string; starred: boolean }[] = [];
  for (const pick of picked) {
    if (seen.has(pick.issueId)) continue;
    seen.add(pick.issueId);
    unique.push({ issueId: pick.issueId, starred: pick.starred });
  }
  const starred = unique.filter((pick) => pick.starred).length;
  if (unique.length < ISSUES_MIN || unique.length > ISSUES_MAX || starred > STARRED_MAX) {
    return null;
  }
  // An id the list does not hold sorts last; E-ME-09 answers unknown_issue for it
  const sortOf = new Map(issues.map((issue) => [issue.id, issue.sort]));
  const rank = (id: string): number => sortOf.get(id) ?? Number.POSITIVE_INFINITY;
  return unique.sort((a, b) => rank(a.issueId) - rank(b.issueId));
}
