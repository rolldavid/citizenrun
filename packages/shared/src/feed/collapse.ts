import type { FeedCandidate, FeedSourceId } from './candidate.ts';

// L-feed-collapse: one candidate per key; reposts of one original become one item.

// The source order S1 to S10, for ties on r (L-feed-candidate).
const SOURCE_ORDER = {
  follow_posts: 0,
  tagged_posts: 1,
  issue_posts: 2,
  office_cards: 3,
  deadline_cards: 4,
  new_filing_cards: 5,
  spotlights: 6,
  rule_cards: 7,
  suggestions: 8,
  notice: 9,
} as const satisfies Record<FeedSourceId, number>;

const STORED_REPOST_IDS_MAX = 10; // L-feed-collapse: up to 10 repost ids, newest first

/** The member the fields come from: the highest r, then the earliest source, then the earliest in input order. */
function baseMember(first: FeedCandidate, group: readonly FeedCandidate[]): FeedCandidate {
  let best = first;
  for (const member of group) {
    if (
      member.r > best.r ||
      (member.r === best.r && SOURCE_ORDER[member.source] < SOURCE_ORDER[best.source])
    ) {
      best = member;
    }
  }
  return best;
}

/** One candidate for a group of two or more members sharing a key. */
function merge(first: FeedCandidate, group: readonly FeedCandidate[]): FeedCandidate {
  const base = baseMember(first, group);
  const issueIds: string[] = [];
  let ageHours: number | null = null;
  for (const member of group) {
    for (const id of member.issueIds) {
      if (!issueIds.includes(id)) {
        issueIds.push(id);
      }
    }
    if (member.ageHours !== null && (ageHours === null || member.ageHours < ageHours)) {
      ageHours = member.ageHours;
    }
  }
  const merged: FeedCandidate = {
    ...base,
    r: Math.max(...group.map((member) => member.r)),
    fromFollow: group.some((member) => member.fromFollow),
    authorFollowed: group.some((member) => member.authorFollowed),
    issueIds,
    ageHours,
  };
  if (!group.some((member) => member.cardType === 'repost')) {
    return merged;
  }
  // Every member of a repost group carries the original's id: a repost as repost_of, the original as its id.
  const postId = group.find((member) => member.postId !== null)?.postId ?? null;
  if (group.some((member) => member.cardType === 'post' && member.authorFollowed)) {
    return { ...merged, cardType: 'post', postId, repostIds: [] };
  }
  const repostIds = [...new Set(group.flatMap((member) => member.repostIds))]
    .sort((a, b) => (a > b ? -1 : a < b ? 1 : 0))
    .slice(0, STORED_REPOST_IDS_MAX);
  return { ...merged, cardType: 'repost', postId, repostIds };
}

/** One candidate per key, in the order each key first appears; reposts of one original become one item. */
export function collapseCandidates(candidates: readonly FeedCandidate[]): FeedCandidate[] {
  const groups = new Map<string, FeedCandidate[]>();
  for (const candidate of candidates) {
    const group = groups.get(candidate.key);
    if (group === undefined) {
      groups.set(candidate.key, [candidate]);
    } else {
      group.push(candidate);
    }
  }
  const out: FeedCandidate[] = [];
  for (const group of groups.values()) {
    const [first] = group;
    if (first === undefined) {
      continue;
    }
    out.push(group.length === 1 ? first : merge(first, group));
  }
  return out;
}
