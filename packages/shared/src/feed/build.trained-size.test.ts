import { describe, expect, it } from 'vitest';
import { ISSUE_IDS } from '../design/issues.ts';
import { compileGbdt } from '../gbdt.ts';
import { FeedSnapshotItemSchema } from '../schemas/feed.ts';
import type { FeedSnapshotItem } from '../schemas/feed.ts';
import { seededRandom } from '../testing/random.ts';
import { makeSyntheticFeedRanker } from '../testing/synthetic-gbdt.ts';
import { fxCandidate, fxId } from './__fixtures__/feed-fixtures.ts';
import { buildFeed } from './build.ts';
import type { FeedBuildInput } from './build.ts';
import { isGenerated, placementOf } from './card-kinds.ts';
import { FEED_CONSTANTS } from './constants.ts';
import type { DropContext } from './drop.ts';
import { officeItemKey, postItemKey } from './item-key.ts';
import type { FeedRanker } from './ranker.ts';
import type { FeedUser } from './terms.ts';

// L-feed-build's model arm with three models of the size training writes (ML-train-params), over
// the candidates of the exploration case of the arm tests (TEST-arms, TEST-feed-pacing).

const R = FEED_CONSTANTS.relationship;
const SEED = 20261115;

const synthetic = makeSyntheticFeedRanker({
  engage: '20270316-aaaaaaa',
  deep: '20270316-bbbbbbb',
  hide: '20270316-ccccccc',
});
const ranker: FeedRanker = {
  engage: compileGbdt(synthetic.feed_engage.model),
  deep: compileGbdt(synthetic.feed_deep.model),
  hide: compileGbdt(synthetic.feed_hide.model),
};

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

// 200 untagged posts and 150 run_against cards, as the arm tests' exploration case builds them.
const posts = Array.from({ length: 200 }, (_, k) =>
  fxCandidate({
    key: postItemKey(fxId(1 + k)),
    cardType: 'post',
    source: 'issue_posts',
    r: R.nation,
    postId: fxId(1 + k),
    ageHours: k / 2,
    rankedLikes: 0,
    rankedComments: 0,
    rankedReposts: 0,
  }),
);
const cards = Array.from({ length: 150 }, (_, k) => {
  const issue = ISSUE_IDS[k % ISSUE_IDS.length] ?? 'schools';
  return fxCandidate({
    key: officeItemKey(fxId(1000 + k)),
    cardType: 'run_against',
    source: 'office_cards',
    r: R.nation,
    issueIds: [issue],
    itemIssue: issue,
    officeTypeId: `type-${String(k % 7)}`,
    officeIds: [fxId(1000 + k)],
    officeId: fxId(1000 + k),
    opportunity: 10 + ((37 * k) % 81),
    daysSinceChange: k % 30,
  });
});
const candidates = [...posts, ...cards];

const noDrop: DropContext = {
  hiddenKeys: new Set(),
  recentlySeenKeys: new Set(),
  servedKeys: new Set(),
};

function modelBuild(
  rng: () => number,
  overrides: Partial<FeedBuildInput> = {},
): FeedSnapshotItem[] {
  return buildFeed({
    candidates,
    drop: noDrop,
    user,
    arm: 'model',
    ranker,
    logFeatures: true,
    platform: 'ios',
    rng,
    ...overrides,
  });
}

function keysOf(items: readonly FeedSnapshotItem[]): string[] {
  return items.map((item) => item.key);
}

/** The index of the last post of a build, or -1. */
function lastPostIndex(items: readonly FeedSnapshotItem[]): number {
  let last = -1;
  items.forEach((item, index) => {
    if (!isGenerated(item.type)) {
      last = index;
    }
  });
  return last;
}

describe('the model arm with trained-size models', () => {
  it('the model arm builds with three trained-size models', () => {
    const items = modelBuild(seededRandom(SEED));
    expect(items.length).toBeGreaterThan(0);
    expect(FeedSnapshotItemSchema.array().safeParse(items).success).toBe(true);
    const ranked = items.filter((item) => {
      const placement = placementOf(item.type);
      return placement === 'post' || placement === 'card';
    });
    expect(ranked.length).toBeGreaterThan(0);
    for (const item of ranked) {
      expect(Number.isFinite(item.score), item.key).toBe(true);
      expect(item.features, item.key).not.toBeNull();
      expect(typeof item.features, item.key).toBe('object');
    }
  });

  it('the model arm orders by the ranker', () => {
    const model = modelBuild(seededRandom(SEED));
    const rules = modelBuild(seededRandom(SEED), { arm: 'rules', ranker: null });
    expect(keysOf(model)).not.toEqual(keysOf(rules));
  });

  it('the same seed gives the same snapshot', () => {
    expect(modelBuild(seededRandom(SEED))).toEqual(modelBuild(seededRandom(SEED)));
  });

  const builds = [1, 2, 3, 4].map((seed) => ({ seed, items: modelBuild(seededRandom(seed)) }));

  it('one slot in ten still explores (seeds 1 to 4)', () => {
    let slots = 0;
    let explored = 0;
    for (const { items } of builds) {
      const first = items.slice(0, 250);
      expect(first).toHaveLength(250);
      slots += first.length;
      explored += first.filter((item) => item.explore).length;
    }
    expect(slots).toBe(1000);
    expect(explored).toBeGreaterThanOrEqual(85);
    expect(explored).toBeLessThanOrEqual(115);
  });

  it('pacing still applies on the model arm', () => {
    for (const { seed, items } of builds) {
      const label = `seed ${String(seed)}`;
      const officeKeys = keysOf(items).filter((key) => key.startsWith('office:'));
      expect(officeKeys.length, label).toBeGreaterThan(0);
      expect(new Set(officeKeys).size, label).toBe(officeKeys.length);

      const lastPost = lastPostIndex(items);
      expect(lastPost, label).toBeGreaterThan(20);
      for (let i = 2; i <= lastPost; i += 1) {
        const run = items.slice(i - 2, i + 1);
        expect(
          run.every((item) => isGenerated(item.type)),
          `${label}: three cards end at index ${String(i)}`,
        ).toBe(false);
      }

      for (let end = 5; end < items.length; end += 1) {
        const counts = new Map<string, number>();
        for (const item of items.slice(end - 5, end + 1)) {
          if (item.issue_id !== null) {
            counts.set(item.issue_id, (counts.get(item.issue_id) ?? 0) + 1);
          }
        }
        expect(
          Math.max(0, ...counts.values()),
          `${label}: the window ending at index ${String(end)}`,
        ).toBeLessThanOrEqual(3);
      }
    }
  });
});
