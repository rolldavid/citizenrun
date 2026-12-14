import type { FeedSnapshotItem } from '../schemas/feed.ts';
import type { FeedCandidate } from './candidate.ts';
import { placementOf } from './card-kinds.ts';
import { collapseCandidates } from './collapse.ts';
import { FEED_CONSTANTS } from './constants.ts';
import { dropCandidates, type DropContext } from './drop.ts';
import { feedFeatureVector } from './features.ts';
import { greedyOrder, orderCarousels, type RankedCandidate } from './greedy.ts';
import { paceFeed, type PacedItem } from './pace.ts';
import { rankerScore, type FeedRanker } from './ranker.ts';
import { toSnapshotItem } from './snapshot-item.ts';
import { feedTerms, type FeedUser } from './terms.ts';

// L-feed-build: drop, collapse, the arm's order, pacing and the stored item, in sequence.

/** Everything one snapshot build reads; the ranker is required on the model arm. */
export type FeedBuildInput = {
  candidates: readonly FeedCandidate[];
  drop: DropContext;
  user: FeedUser;
  arm: 'rules' | 'model';
  ranker: FeedRanker | null;
  logFeatures: boolean;
  platform: 'ios' | 'android' | 'web';
  rng: () => number;
};

/** The one candidate of a placement kind that allows at most one; RangeError when there are more. */
function atMostOne(candidates: readonly FeedCandidate[], kind: string): FeedCandidate | null {
  if (candidates.length > 1) {
    throw new RangeError(
      `A snapshot takes at most one ${kind}; ${String(candidates.length)} were given.`,
    );
  }
  return candidates[0] ?? null;
}

/** UTF-16 code-unit order of two keys. */
function compareKeys(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}

/** The model arm's order: the ranker score descending, ties by key; d 0, score the ranker score, greedyRank the index. */
function modelOrder(
  candidates: readonly FeedCandidate[],
  user: FeedUser,
  ranker: FeedRanker,
  platform: 'ios' | 'android' | 'web',
): RankedCandidate[] {
  const scored = candidates.map((c) => {
    const terms = feedTerms(c, user);
    // The placement fields of this provisional item are placeholders: the ranker's inputs leave them out.
    const provisional: PacedItem = {
      ...c,
      terms,
      d: 0,
      score: 0,
      greedyRank: 0,
      explore: false,
      pinned: false,
      position: 0,
    };
    return { c, terms, s: rankerScore(ranker, feedFeatureVector(provisional, user, platform)) };
  });
  scored.sort((a, b) => (a.s !== b.s ? b.s - a.s : compareKeys(a.c.key, b.c.key)));
  return scored.map(({ c, terms, s }, index) => ({
    ...c,
    terms,
    d: 0,
    score: s,
    greedyRank: index,
  }));
}

/** The items of one snapshot, in order, in the stored shape of FeedSnapshotItem; validates nothing. */
export function buildFeed(input: FeedBuildInput): FeedSnapshotItem[] {
  const kept = collapseCandidates(dropCandidates(input.candidates, input.drop));
  const postsAndCards: FeedCandidate[] = [];
  const carousels: FeedCandidate[] = [];
  const modules: FeedCandidate[] = [];
  const notices: FeedCandidate[] = [];
  for (const c of kept) {
    const placement = placementOf(c.cardType);
    if (placement === 'post' || placement === 'card') {
      postsAndCards.push(c);
    } else if (placement === 'carousel') {
      carousels.push(c);
    } else if (placement === 'module') {
      modules.push(c);
    } else {
      notices.push(c);
    }
  }
  const module = atMostOne(modules, 'module');
  const notice = atMostOne(notices, 'notice');

  let greedy: RankedCandidate[];
  if (input.arm === 'rules') {
    greedy = greedyOrder(postsAndCards, input.user);
  } else {
    if (input.ranker === null) {
      throw new RangeError('The model arm needs a ranker.');
    }
    greedy = modelOrder(postsAndCards, input.user, input.ranker, input.platform);
  }
  const queue = orderCarousels(carousels, input.user);

  const paced = paceFeed(greedy, queue, module, notice, input.rng, FEED_CONSTANTS);
  return paced.map((item) =>
    toSnapshotItem(
      item,
      input.logFeatures ? feedFeatureVector(item, input.user, input.platform) : null,
    ),
  );
}
