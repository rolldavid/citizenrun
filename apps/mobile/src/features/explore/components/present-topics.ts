import type { Issue, TFunction } from '@citizenrun/shared';

import { issueShortName } from '@/ui/present/issue-short-name';

/** The id of "All issues": no topic of the catalog, and the one with no heart. */
export const ALL_TOPICS_ID = 'all';

/** One topic of the row and of the panel, in the words of its two controls. */
export type Topic = {
  id: string;
  issueId: string | null; // null: all issues
  name: string;
  fullName: string;
  filterLabel: string;
  heart: { liked: boolean; label: string } | null;
};

/** "All issues", then what the person likes, then the rest, each group in the catalog's order and each topic once. */
export function presentTopics(
  issues: readonly Issue[],
  likedIssueIds: readonly string[],
  t: TFunction,
): Topic[] {
  const all = t('explore:topics.all');
  const ordered = [...issues].sort((a, b) => a.sort - b.sort);
  const likes = new Set(likedIssueIds);
  const topicOf = (issue: Issue): Topic => {
    const name = issueShortName(issue.id, t) ?? issue.name;
    const liked = likes.has(issue.id);
    return {
      id: issue.id,
      issueId: issue.id,
      name,
      fullName: issue.name,
      filterLabel: t('explore:topics.filterBy', { issue: name }),
      heart: {
        liked,
        label: liked
          ? t('explore:topics.unlike', { issue: name })
          : t('explore:topics.like', { issue: name }),
      },
    };
  };
  return [
    { id: ALL_TOPICS_ID, issueId: null, name: all, fullName: all, filterLabel: all, heart: null },
    ...ordered.filter((issue) => likes.has(issue.id)).map(topicOf),
    ...ordered.filter((issue) => !likes.has(issue.id)).map(topicOf),
  ];
}
