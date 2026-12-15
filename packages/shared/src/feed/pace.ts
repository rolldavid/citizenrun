import type { FeedCandidate, PinRelation } from './candidate.ts';
import { isGenerated, placementOf } from './card-kinds.ts';
import { FEED_CONSTANTS, type FeedPaceConstants } from './constants.ts';
import type { RankedCandidate } from './greedy.ts';
import type { FeedTerms } from './terms.ts';

// L-feed-pace: one placed item of a snapshot, and the pacing rules as one deterministic algorithm.

/**
 * A placed item. `position` is 0-based; `terms` and `greedyRank` are null for the module and notices;
 * `pinned` is true only for items the pinned-deadline step placed.
 */
export type PacedItem = FeedCandidate & {
  terms: FeedTerms | null;
  d: number;
  score: number;
  greedyRank: number | null;
  explore: boolean;
  pinned: boolean;
  position: number;
};

/** The order pins are taken in: declared, then bookmarked, then followed. */
const PIN_RELATION_ORDER: Readonly<Record<PinRelation, number>> = {
  declared: 0,
  bookmarked: 1,
  followed: 2,
};

/** The two card types drawn with the poster template (D-533). */
function isPoster(c: FeedCandidate): boolean {
  return c.cardType === 'sleeper_win' || c.cardType === 'results';
}

/** A post by placement kind: post, repost and office share. */
function isPost(c: FeedCandidate): boolean {
  return placementOf(c.cardType) === 'post';
}

/** Pins in the order step 2 takes them: relation, then days left, then greedy rank. */
function comparePins(a: RankedCandidate, b: RankedCandidate): number {
  if (a.pin === null || b.pin === null) {
    return 0;
  }
  const relation = PIN_RELATION_ORDER[a.pin.relation] - PIN_RELATION_ORDER[b.pin.relation];
  if (relation !== 0) {
    return relation;
  }
  if (a.pin.daysLeft !== b.pin.daysLeft) {
    return a.pin.daysLeft - b.pin.daysLeft;
  }
  return a.greedyRank - b.greedyRank;
}

/** A candidate with its placement fields, before pacing gives it a position. */
type Placeable = FeedCandidate & {
  terms: FeedTerms | null;
  d: number;
  score: number;
  greedyRank: number | null;
};

/** The final order of a snapshot: at most snapshotMaxItems items (L-feed-pace). */
export function paceFeed(
  greedy: readonly RankedCandidate[],
  carousels: readonly RankedCandidate[],
  module: FeedCandidate | null,
  notice: FeedCandidate | null,
  rng: () => number,
  constants: FeedPaceConstants = FEED_CONSTANTS,
): PacedItem[] {
  const out: PacedItem[] = [];
  const placedKeys = new Set<string>();
  const usedOffices = new Set<string>();
  let postsLeft = greedy.filter(isPost).length;

  const place = (c: Placeable, flags: { explore?: boolean; pinned?: boolean } = {}): void => {
    out.push({
      ...c,
      explore: flags.explore ?? false,
      pinned: flags.pinned ?? false,
      position: out.length,
    });
    placedKeys.add(c.key);
    if (isGenerated(c.cardType)) {
      for (const id of c.officeIds) {
        usedOffices.add(id);
      }
    } else {
      postsLeft -= 1;
    }
  };

  const isPlaced = (c: FeedCandidate): boolean => placedKeys.has(c.key);

  const canPlaceGenerated = (): boolean => {
    if (postsLeft <= 0 || out.length < constants.maxGeneratedInARow) {
      return true;
    }
    return !out.slice(-constants.maxGeneratedInARow).every((item) => isGenerated(item.cardType));
  };

  const officeFree = (c: FeedCandidate): boolean =>
    isPost(c) || !c.officeIds.some((id) => usedOffices.has(id));

  const issueOk = (c: FeedCandidate): boolean => {
    if (c.itemIssue === null) {
      return true;
    }
    const same = out
      .slice(-(constants.issueWindow - 1))
      .filter((item) => item.itemIssue === c.itemIssue).length;
    return same < constants.issueMaxInWindow;
  };

  const posterOk = (c: FeedCandidate): boolean => {
    if (!isPoster(c)) {
      return true;
    }
    const posters = out.slice(-(constants.posterWindow - 1)).filter(isPoster).length;
    return posters < constants.posterMaxInWindow;
  };

  // 1. Follow slots: no other rule is checked for them.
  for (const c of greedy.filter((g) => g.fromFollow && isPost(g)).slice(0, constants.followSlots)) {
    place(c);
  }

  // 2. Pinned deadlines.
  let pinsPlaced = 0;
  for (const c of greedy.filter((g) => g.pin !== null).sort(comparePins)) {
    if (pinsPlaced >= constants.pinnedMax) {
      break;
    }
    if (!isPlaced(c) && officeFree(c)) {
      place(c, { pinned: true });
      pinsPlaced += 1;
    }
  }

  // 3. The counters of the main loop.
  let lastCarouselPos = 0;
  let lastExplorePos = 0;
  let moduleDone = module === null;
  let noticeDone = notice === null;
  const queue = [...carousels];

  // 4. The main loop: n, a, b, c, d in that order; the first that places an item ends the position.
  while (out.length < constants.snapshotMaxItems) {
    const p = out.length + 1;
    const generatedOk = canPlaceGenerated();

    // n. The notice.
    if (!noticeDone && notice !== null && generatedOk) {
      place({ ...notice, terms: null, d: 0, score: 0, greedyRank: null });
      noticeDone = true;
      continue;
    }

    // a. A carousel.
    if (p - lastCarouselPos >= constants.carouselEvery && generatedOk) {
      const index = queue.findIndex(
        (carousel) =>
          carousel.officeIds.filter((id) => !usedOffices.has(id)).length >=
            constants.carouselMinOffices && issueOk(carousel),
      );
      const carousel = queue[index];
      if (carousel !== undefined) {
        const members = carousel.officeIds.filter((id) => !usedOffices.has(id));
        queue.splice(index, 1);
        place({ ...carousel, officeIds: members.slice(0, constants.carouselMaxOffices) });
        lastCarouselPos = p;
        continue;
      }
    }

    // b. The suggested-follows module.
    if (!moduleDone && module !== null && p >= constants.suggestionsAt && generatedOk) {
      place({ ...module, terms: null, d: 0, score: 0, greedyRank: null });
      moduleDone = true;
      continue;
    }

    const fits = (c: RankedCandidate): boolean =>
      !isPlaced(c) && officeFree(c) && (isPost(c) || generatedOk);

    // c. Exploration: the counter restarts whether or not an item is placed.
    if (p - lastExplorePos >= constants.exploreEvery) {
      lastExplorePos = p;
      const eligible = greedy.filter(
        (c) =>
          fits(c) &&
          c.greedyRank >= constants.exploreMinRank &&
          c.pin === null &&
          issueOk(c) &&
          posterOk(c),
      );
      if (eligible.length > 0) {
        const chosen = eligible[Math.floor(rng() * eligible.length)];
        if (chosen !== undefined) {
          place(chosen, { explore: true });
          continue;
        }
      }
    }

    // d. Normal: the issue rule gives way first, then the poster rule.
    const next =
      greedy.find((c) => fits(c) && issueOk(c) && posterOk(c)) ??
      greedy.find((c) => fits(c) && posterOk(c)) ??
      greedy.find(fits);
    if (next === undefined) {
      break;
    }
    place(next);
  }

  return out;
}
