import type { FeedCandidate } from './candidate.ts';
import { placementOf } from './card-kinds.ts';
import { feedTerms, repetitionPenalty } from './terms.ts';
import type { FeedTerms, FeedUser } from './terms.ts';

// L-feed-greedy: the base without D, then a greedy order subtracting D against the chosen order.

/** A candidate with its terms, its D at placement, its score and its 0-based rank. */
export type RankedCandidate = FeedCandidate & {
  terms: FeedTerms;
  d: number;
  score: number;
  greedyRank: number;
};

type Scored = { candidate: FeedCandidate; terms: FeedTerms };

/** True when a goes before b at an equal score: the larger base, then the smaller key in UTF-16 order. */
function winsTie(a: Scored, b: Scored): boolean {
  if (a.terms.base !== b.terms.base) {
    return a.terms.base > b.terms.base;
  }
  return a.candidate.key < b.candidate.key;
}

/** Greedy order of the post and card candidates (carousels, modules and notices are ordered by pacing). */
export function greedyOrder(
  candidates: readonly FeedCandidate[],
  user: FeedUser,
): RankedCandidate[] {
  const pool: Scored[] = [];
  for (const candidate of candidates) {
    const placement = placementOf(candidate.cardType);
    if (placement === 'post' || placement === 'card') {
      pool.push({ candidate, terms: feedTerms(candidate, user) });
    }
  }
  const order: RankedCandidate[] = [];
  while (pool.length > 0) {
    let best: { index: number; entry: Scored; d: number; g: number } | null = null;
    for (const [index, entry] of pool.entries()) {
      const d = repetitionPenalty(entry.candidate, order);
      const g = (entry.terms.base - d) * entry.terms.multiplier;
      if (best === null || g > best.g || (g === best.g && winsTie(entry, best.entry))) {
        best = { index, entry, d, g };
      }
    }
    if (best === null) {
      break;
    }
    pool.splice(best.index, 1);
    order.push({
      ...best.entry.candidate,
      terms: best.entry.terms,
      d: best.d,
      score: best.g,
      greedyRank: order.length,
    });
  }
  return order;
}

/** The carousel queue of L-feed-pace: base × multiplier, highest first, ties by key; d 0; greedyRank the queue index. */
export function orderCarousels(
  carousels: readonly FeedCandidate[],
  user: FeedUser,
): RankedCandidate[] {
  const scored = carousels
    .filter((candidate) => placementOf(candidate.cardType) === 'carousel')
    .map((candidate) => {
      const terms = feedTerms(candidate, user);
      return { candidate, terms, score: terms.base * terms.multiplier };
    });
  scored.sort((a, b) => {
    if (a.score !== b.score) {
      return b.score - a.score;
    }
    if (a.candidate.key === b.candidate.key) {
      return 0;
    }
    return a.candidate.key < b.candidate.key ? -1 : 1;
  });
  return scored.map((entry, index) => ({
    ...entry.candidate,
    terms: entry.terms,
    d: 0,
    score: entry.score,
    greedyRank: index,
  }));
}
