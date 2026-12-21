import { describe, expect, it } from 'vitest';
import { ISSUE_IDS } from '../design/issues.ts';
import { reasonLabelKey } from '../text/reason-label.ts';
import { FX2, fxCandidate, fxId } from './__fixtures__/feed-fixtures.ts';
import type { FeedCandidate } from './candidate.ts';
import type { CardType } from './card-types.ts';
import { buildFeed } from './build.ts';
import { isGenerated } from './card-kinds.ts';
import { FEED_CONSTANTS } from './constants.ts';
import { greedyOrder, orderCarousels } from './greedy.ts';
import {
  candidacyItemKey,
  deadlineItemKey,
  officeItemKey,
  postItemKey,
  resultItemKey,
  SET_LOCATION_ITEM_KEY,
  spotlightItemKey,
  SUGGESTIONS_ITEM_KEY,
} from './item-key.ts';
import { paceFeed, type PacedItem } from './pace.ts';
import { FEED_REASON_LABEL_KEYS, FEED_REASONS, feedReason, feedReasonRef } from './reasons.ts';
import type { FeedUser } from './terms.ts';

const R = FEED_CONSTANTS.relationship;

const user: FeedUser = {
  issues: [
    { issueId: 'schools', starred: true },
    { issueId: 'transit', starred: false },
    { issueId: 'climate', starred: false },
  ],
  personalize: true,
  affinities: new Map(),
  hasDistricts: true,
};

const zero = (): number => 0;

/** An untagged post with no engagement. */
function post(n: number, overrides: Partial<FeedCandidate> = {}): FeedCandidate {
  return fxCandidate({
    key: postItemKey(fxId(n)),
    cardType: 'post',
    source: 'issue_posts',
    r: R.nation,
    postId: fxId(n),
    rankedLikes: 0,
    rankedComments: 0,
    rankedReposts: 0,
    ...overrides,
  });
}

/** A followed account's post. */
function followPost(n: number, overrides: Partial<FeedCandidate> = {}): FeedCandidate {
  return post(n, {
    source: 'follow_posts',
    r: R.followedAccount,
    fromFollow: true,
    authorFollowed: true,
    ...overrides,
  });
}

/** A single-office card on its own office fxId(n); the key follows the card type. */
function card(
  n: number,
  cardType: CardType,
  overrides: Partial<FeedCandidate> = {},
): FeedCandidate {
  const officeId = overrides.officeId ?? fxId(n);
  const subject = fxId(n + 5000);
  const byType: Partial<Record<CardType, Partial<FeedCandidate>>> = {
    run_against: { key: officeItemKey(officeId), source: 'office_cards' },
    sleeper_win: {
      key: officeItemKey(officeId),
      source: 'office_cards',
      resultId: subject,
      sleeper: 'close',
    },
    deadline: {
      key: deadlineItemKey(subject),
      source: 'deadline_cards',
      electionId: subject,
      trigger: 'closing',
    },
    new_filing: {
      key: candidacyItemKey(subject),
      source: 'new_filing_cards',
      candidacyId: subject,
    },
    results: { key: resultItemKey(subject), source: 'rule_cards', resultId: subject },
  };
  const typed = byType[cardType];
  if (typed === undefined) {
    throw new RangeError(`No single-office card of type ${cardType}.`);
  }
  return fxCandidate({
    key: officeItemKey(officeId),
    cardType,
    source: 'office_cards',
    r: R.district,
    officeIds: [officeId],
    officeId,
    ...typed,
    ...overrides,
  });
}

/** An issue spotlight of `issue` with the member offices given. */
function spotlight(issue: string, officeIds: string[], r: number = R.district): FeedCandidate {
  return fxCandidate({
    key: spotlightItemKey(issue),
    cardType: 'issue_spotlight',
    source: 'spotlights',
    r,
    issueIds: [issue],
    itemIssue: issue,
    officeIds,
    daysSinceChange: 1,
    scope: 'districts',
  });
}

const suggestionsModule = fxCandidate({
  key: SUGGESTIONS_ITEM_KEY,
  cardType: 'suggested_follows',
  source: 'suggestions',
  r: R.nation,
  daysSinceChange: 0,
  targets: [{ type: 'user', id: fxId(9000), reason: 'co_follow' }],
});

/** The 1-based position of the item with `key`; throws when it was not placed. */
function positionOf(out: readonly PacedItem[], key: string): number {
  const index = out.findIndex((item) => item.key === key);
  if (index < 0) {
    throw new Error(`${key} was not placed`);
  }
  return index + 1;
}

/** The index of the last item that satisfies `test`, or -1. */
function lastIndexWhere(out: readonly PacedItem[], test: (item: PacedItem) => boolean): number {
  for (let i = out.length - 1; i >= 0; i -= 1) {
    const item = out[i];
    if (item !== undefined && test(item)) {
      return i;
    }
  }
  return -1;
}

function isPoster(item: FeedCandidate): boolean {
  return item.cardType === 'sleeper_win' || item.cardType === 'results';
}

/** 30 schools cards, 30 cards on the other issues and 20 untagged posts. */
function mixedFixture(): FeedCandidate[] {
  const otherIssues = ISSUE_IDS.filter((id) => id !== 'schools');
  const schools = Array.from({ length: 30 }, (_, k) =>
    card(100 + k, 'run_against', {
      r: R.district,
      issueIds: ['schools'],
      itemIssue: 'schools',
      opportunity: 90 - k,
      daysSinceChange: 1,
    }),
  );
  const others = Array.from({ length: 30 }, (_, k) => {
    const issue = otherIssues[k % otherIssues.length] ?? 'climate';
    return card(200 + k, 'run_against', {
      r: R.state,
      issueIds: [issue],
      itemIssue: issue,
      opportunity: 50,
      daysSinceChange: 3,
    });
  });
  const posts = Array.from({ length: 20 }, (_, k) => post(300 + k, { ageHours: 2 * k }));
  return [...schools, ...others, ...posts];
}

describe('paceFeed', () => {
  it('follows first', () => {
    const follows = Array.from({ length: 5 }, (_, k) => followPost(1 + k, { ageHours: 40 + k }));
    const cards = Array.from({ length: 20 }, (_, k) =>
      card(100 + k, 'run_against', {
        r: R.district,
        issueIds: ['schools'],
        itemIssue: 'schools',
        officeTypeId: `type-${String(k % 5)}`,
        opportunity: 95,
        daysToDeadline: 5,
        daysSinceChange: 0,
      }),
    );
    const greedy = greedyOrder([...follows, ...cards], user);
    expect(greedy.slice(0, 3).every((c) => c.cardType === 'run_against')).toBe(true);
    const out = paceFeed(greedy, [], null, null, zero);
    const followOrder = greedy.filter((c) => c.fromFollow).map((c) => c.key);
    expect(out.slice(0, 3).map((item) => item.key)).toEqual(followOrder.slice(0, 3));
    expect(out.slice(0, 3).every((item) => !item.pinned && !item.explore)).toBe(true);
  });

  it('no more than two cards in a row', () => {
    const out = paceFeed(greedyOrder(mixedFixture(), user), [], null, null, zero);
    const lastPost = lastIndexWhere(out, (item) => item.cardType === 'post');
    expect(lastPost).toBeGreaterThan(20);
    for (let i = 2; i <= lastPost; i += 1) {
      const run = out.slice(i - 2, i + 1);
      expect(
        run.every((item) => isGenerated(item.cardType)),
        `three generated items end at index ${String(i)}`,
      ).toBe(false);
    }
  });

  it('one issue at most three times in six', () => {
    const out = paceFeed(greedyOrder(mixedFixture(), user), [], null, null, zero);
    const lastOther = lastIndexWhere(out, (item) => item.itemIssue !== 'schools');
    expect(out.filter((item) => item.itemIssue === 'schools').length).toBe(30);
    for (let end = 5; end <= lastOther; end += 1) {
      const window = out.slice(end - 5, end + 1);
      expect(
        window.filter((item) => item.itemIssue === 'schools').length,
        `the window ending at index ${String(end)}`,
      ).toBeLessThanOrEqual(3);
    }
  });

  it('carousels and suggestions', () => {
    const out = carouselsAndSuggestions();
    expect(positionOf(out, spotlightItemKey('schools'))).toBe(8);
    expect(positionOf(out, spotlightItemKey('climate'))).toBe(16);
    expect(positionOf(out, spotlightItemKey('transit'))).toBe(24);
    expect(positionOf(out, SUGGESTIONS_ITEM_KEY)).toBe(15);
    const placedModule = out[14];
    expect(placedModule?.terms).toBeNull();
    expect(placedModule?.greedyRank).toBeNull();
    expect(placedModule?.score).toBe(0);
    expect(out[7]?.officeIds).toHaveLength(5);
  });

  it('one office per snapshot', () => {
    const x = fxId(1);
    const y = fxId(2);
    const z = [fxId(3), fxId(4), fxId(5)];
    const runX = card(1, 'run_against', { opportunity: 50, daysSinceChange: 1 });
    const deadlineX = card(11, 'deadline', {
      officeId: x,
      officeIds: [x],
      opportunity: 90,
      daysToDeadline: 5,
      daysSinceChange: 0,
    });
    const filingX = card(12, 'new_filing', {
      officeId: x,
      officeIds: [x],
      opportunity: 40,
      daysSinceChange: 1,
    });
    const resultsX = card(13, 'results', {
      officeId: x,
      officeIds: [x],
      opportunity: 30,
      daysSinceChange: 1,
    });
    const sleeperY = card(2, 'sleeper_win', { opportunity: 60, daysSinceChange: 0 });
    const posts = Array.from({ length: 10 }, (_, k) => post(100 + k, { ageHours: 1 + k }));
    const greedy = greedyOrder([runX, deadlineX, filingX, resultsX, sleeperY, ...posts], user);
    expect(greedy[0]?.key).toBe(deadlineX.key);
    const carousel = orderCarousels([spotlight('schools', [x, y, ...z])], user);
    const out = paceFeed(greedy, carousel, null, null, zero);

    const seen = new Set<string>();
    for (const item of out.filter((placed) => isGenerated(placed.cardType))) {
      for (const id of item.officeIds) {
        expect(seen.has(id), `office ${id} placed twice`).toBe(false);
        seen.add(id);
      }
    }
    const officeKeys = out.map((item) => item.key).filter((key) => key.startsWith('office:'));
    expect(new Set(officeKeys).size).toBe(officeKeys.length);
    const xKeys = [runX.key, deadlineX.key, filingX.key, resultsX.key];
    expect(out.filter((item) => xKeys.includes(item.key)).map((item) => item.key)).toEqual([
      deadlineX.key,
    ]);
    const placedSpotlight = out.find((item) => item.cardType === 'issue_spotlight');
    expect(placedSpotlight?.officeIds).toEqual(z);
  });

  it('posters are spaced', () => {
    const issueFrom = (start: number, k: number): string =>
      ISSUE_IDS[(start + k) % ISSUE_IDS.length] ?? 'schools';
    const sleepers = Array.from({ length: 20 }, (_, k) =>
      card(100 + k, 'sleeper_win', {
        r: R.district,
        opportunity: 90,
        daysSinceChange: 1,
        issueIds: [issueFrom(0, k)],
        itemIssue: issueFrom(0, k),
        officeTypeId: `type-${String(k % 4)}`,
      }),
    );
    const results = Array.from({ length: 20 }, (_, k) =>
      card(200 + k, 'results', {
        r: R.district,
        daysSinceChange: 1,
        issueIds: [issueFrom(5, k)],
        itemIssue: issueFrom(5, k),
        officeTypeId: `type-${String(k % 4)}`,
      }),
    );
    const runs = Array.from({ length: 20 }, (_, k) =>
      card(300 + k, 'run_against', {
        r: R.nation,
        opportunity: 10,
        daysSinceChange: 20,
        issueIds: [issueFrom(9, k)],
        itemIssue: issueFrom(9, k),
        officeTypeId: `type-${String(k % 4)}`,
      }),
    );
    const posts = Array.from({ length: 10 }, (_, k) => post(400 + k, { ageHours: 100 + k }));
    const greedy = greedyOrder([...sleepers, ...results, ...runs, ...posts], user);
    expect(greedy.slice(0, 2).every(isPoster)).toBe(true);
    const out = paceFeed(greedy, [], null, null, zero);
    const lastOther = lastIndexWhere(out, (item) => !isPoster(item));
    expect(lastOther).toBeGreaterThan(4);
    for (let end = 4; end <= lastOther; end += 1) {
      const window = out.slice(end - 4, end + 1);
      expect(
        window.filter(isPoster).length,
        `the window ending at index ${String(end)}`,
      ).toBeLessThanOrEqual(1);
    }
    expect(out.filter(isPoster)).toHaveLength(40);
  });

  it('pinned deadline', () => {
    const runs = Array.from({ length: 10 }, (_, k) =>
      card(100 + k, 'run_against', {
        opportunity: 90,
        daysToDeadline: 5,
        daysSinceChange: 0,
      }),
    );
    const pinned = card(200, 'deadline', {
      r: R.state,
      opportunity: 10,
      daysToDeadline: 6,
      daysSinceChange: 10,
      pin: { relation: 'declared', daysLeft: 6 },
    });
    const posts = Array.from({ length: 5 }, (_, k) => post(300 + k, { ageHours: k }));
    const greedy = greedyOrder([...runs, pinned, ...posts], user);
    const rank = greedy.find((c) => c.key === pinned.key)?.greedyRank ?? -1;
    expect(rank).toBeGreaterThanOrEqual(5);
    const out = paceFeed(greedy, [], null, null, zero);
    expect(positionOf(out, pinned.key)).toBeLessThanOrEqual(5);
    expect(out.find((item) => item.key === pinned.key)?.pinned).toBe(true);
    expect(out.filter((item) => item.pinned)).toHaveLength(1);
  });

  it('the notice waits for a post', () => {
    const follows = Array.from({ length: 3 }, (_, k) => followPost(1 + k, { ageHours: k }));
    const pins = [
      card(10, 'deadline', {
        r: R.followedOffice,
        daysToDeadline: 3,
        daysSinceChange: 1,
        pin: { relation: 'declared', daysLeft: 3 },
      }),
      card(11, 'deadline', {
        r: R.followedOffice,
        daysToDeadline: 4,
        daysSinceChange: 1,
        pin: { relation: 'bookmarked', daysLeft: 4 },
      }),
    ];
    const others = [post(20, { ageHours: 5 }), post(21, { ageHours: 6 })];
    const notice = fxCandidate({
      key: SET_LOCATION_ITEM_KEY,
      cardType: 'set_location',
      source: 'notice',
      r: R.nation,
    });
    const out = paceFeed(
      greedyOrder([...follows, ...pins, ...others], user),
      [],
      null,
      notice,
      zero,
    );
    expect(out.map((item) => item.key)).toEqual([
      ...follows.map((c) => c.key),
      ...pins.map((c) => c.key),
      others[0]?.key,
      SET_LOCATION_ITEM_KEY,
      others[1]?.key,
    ]);
    expect(out.map((item) => item.pinned)).toEqual([
      false,
      false,
      false,
      true,
      true,
      false,
      false,
      false,
    ]);
    expect(out[6]?.terms).toBeNull();
  });

  it('exploration takes one slot in ten', () => {
    const posts = Array.from({ length: 120 }, (_, k) => post(1 + k, { ageHours: k }));
    const greedy = greedyOrder(posts, user);
    const half = paceFeed(greedy, [], null, null, () => 0.5);
    expect(half).toHaveLength(120);
    const explorePositions = half.filter((item) => item.explore).map((item) => item.position + 1);
    expect(explorePositions).toEqual(Array.from({ length: 12 }, (_, k) => 10 * (k + 1)));
    for (const item of half.filter((placed) => placed.explore)) {
      expect(item.greedyRank ?? -1).toBeGreaterThanOrEqual(50);
    }

    const first = paceFeed(greedy, [], null, null, zero);
    first.forEach((item, index) => {
      if (!item.explore) {
        return;
      }
      const rank = item.greedyRank ?? -1;
      const placedBefore = new Set(first.slice(0, index).map((placed) => placed.key));
      const skipped = greedy.filter(
        (c) => c.greedyRank >= 50 && c.greedyRank < rank && !placedBefore.has(c.key),
      );
      expect(skipped, `the explore item at index ${String(index)}`).toEqual([]);
    });
  });

  it('at most 300 items', () => {
    const posts = Array.from({ length: 400 }, (_, k) => post(1 + k, { ageHours: k / 4 }));
    const out = paceFeed(greedyOrder(posts, user), [], null, null, zero);
    expect(out).toHaveLength(300);
    expect(out.map((item) => item.position)).toEqual(Array.from({ length: 300 }, (_, k) => k));
  });

  it('pins beyond two rank normally', () => {
    const out = paceFeed(greedyOrder(FX2.candidates, FX2.user), [], null, null, zero);
    const z1 = out.find((item) => item.key === FX2.key('deadline:Z1'));
    expect(z1).toBeDefined();
    expect(z1?.pinned).toBe(false);
    expect(out.find((item) => item.key === FX2.key('deadline:X1'))?.pinned).toBe(true);
    expect(out.find((item) => item.key === FX2.key('deadline:Y1'))?.pinned).toBe(true);
  });

  it('reasons', () => {
    const fx2 = paceFeed(greedyOrder(FX2.candidates, FX2.user), [], null, null, zero);
    for (const item of [...carouselsAndSuggestions(), ...fx2]) {
      const reason = feedReason(item);
      expect(FEED_REASONS).toContain(reason);
      expect(FEED_REASON_LABEL_KEYS).toContain(
        reasonLabelKey(reason, item.cardType, feedReasonRef(item, reason)),
      );
    }
  });
});

/** The 'carousels and suggestions' snapshot: 60 untagged posts, three spotlights and the module. */
function carouselsAndSuggestions(): PacedItem[] {
  const posts = Array.from({ length: 60 }, (_, k) => post(1 + k, { ageHours: k }));
  const fiveOffices = (start: number): string[] =>
    Array.from({ length: 5 }, (_, k) => fxId(start + k));
  const carousels = orderCarousels(
    [
      spotlight('transit', fiveOffices(200)),
      spotlight('schools', fiveOffices(100)),
      spotlight('climate', fiveOffices(300)),
    ],
    user,
  );
  expect(carousels.map((c) => c.key)).toEqual([
    spotlightItemKey('schools'),
    spotlightItemKey('climate'),
    spotlightItemKey('transit'),
  ]);
  return paceFeed(greedyOrder(posts, user), carousels, suggestionsModule, null, zero);
}

describe('collapse reposts', () => {
  it('three reposts of one post by three reposters are one repost item, newest first', () => {
    const original = fxId(700);
    // Repost ids are version 7: a later id is a newer repost.
    const repost = (n: number, ageHours: number): FeedCandidate =>
      fxCandidate({
        key: postItemKey(original),
        cardType: 'repost',
        source: 'follow_posts',
        r: R.followedAccount,
        ageHours,
        postId: original,
        repostIds: [fxId(n)],
        fromFollow: true,
        authorFollowed: false,
      });
    const items = buildFeed({
      candidates: [repost(701, 5), repost(703, 1), repost(702, 3), post(704)],
      drop: { hiddenKeys: new Set(), recentlySeenKeys: new Set(), servedKeys: new Set() },
      user,
      arm: 'rules',
      ranker: null,
      logFeatures: false,
      platform: 'web',
      rng: () => 0.5,
    });
    const reposts = items.filter((item) => item.key === postItemKey(original));
    expect(reposts).toHaveLength(1);
    const [item] = reposts;
    if (item?.type !== 'repost') {
      throw new Error('the reposts were not one repost item');
    }
    expect(item.ref.post_id).toBe(original);
    expect(item.ref.repost_ids).toEqual([fxId(703), fxId(702), fxId(701)]);
    expect(items).toHaveLength(2);
  });
});
