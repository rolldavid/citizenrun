import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { compileGbdt, type CompiledGbdt } from '../gbdt.ts';
import {
  applyAffinityEvents as rootApplyAffinityEvents,
  buildFeed as rootBuildFeed,
  isHoldout as rootIsHoldout,
  paceFeed as rootPaceFeed,
  rankerScore as rootRankerScore,
  shouldLogFeatures as rootShouldLogFeatures,
} from '../index.ts';
import type { GbdtModelFile, GbdtNode } from '../model-file.ts';
import { FeedSnapshotItemSchema, type FeedSnapshotItem } from '../schemas/feed.ts';
import { FX1, FX2, FX3, fxCandidate, fxId } from './__fixtures__/feed-fixtures.ts';
import { buildFeed, type FeedBuildInput } from './build.ts';
import type { FeedCandidate } from './candidate.ts';
import { FEED_CONSTANTS } from './constants.ts';
import type { DropContext } from './drop.ts';
import { FEED_FEATURE_NAMES } from './features.ts';
import { greedyOrder } from './greedy.ts';
import {
  CONFIRM_DISTRICTS_ITEM_KEY,
  officeItemKey,
  postItemKey,
  SET_LOCATION_ITEM_KEY,
  SUGGESTIONS_ITEM_KEY,
} from './item-key.ts';
import { paceFeed } from './pace.ts';
import { FEED_RANKER_INPUTS, type FeedRanker } from './ranker.ts';
import type { FeedUser } from './terms.ts';

const R = FEED_CONSTANTS.relationship;
const TABLE_TOLERANCE = 5e-5; // the fixture tables round to four decimals

const noDrop: DropContext = {
  hiddenKeys: new Set(),
  recentlySeenKeys: new Set(),
  servedKeys: new Set(),
};

/** A rules-arm build of `candidates` for `user` with the defaults of the fixtures. */
function build(
  candidates: readonly FeedCandidate[],
  user: FeedUser,
  overrides: Partial<FeedBuildInput> = {},
): FeedSnapshotItem[] {
  return buildFeed({
    candidates,
    drop: noDrop,
    user,
    arm: 'rules',
    ranker: null,
    logFeatures: false,
    platform: 'web',
    rng: () => 0.5,
    ...overrides,
  });
}

function keysOf(items: readonly FeedSnapshotItem[]): string[] {
  return items.map((item) => item.key);
}

function itemAt(items: readonly FeedSnapshotItem[], index: number): FeedSnapshotItem {
  const item = items[index];
  if (item === undefined) {
    throw new Error(`no item at index ${String(index)}`);
  }
  return item;
}

function itemWithKey(items: readonly FeedSnapshotItem[], key: string): FeedSnapshotItem {
  const item = items.find((candidate) => candidate.key === key);
  if (item === undefined) {
    throw new Error(`${key} was not placed`);
  }
  return item;
}

/** The `pinned` of a stored deadline item. */
function pinnedOf(item: FeedSnapshotItem): boolean {
  if (item.type !== 'deadline') {
    throw new Error(`${item.key} is not a deadline`);
  }
  return item.ref.pinned;
}

/** A regression model over the ranker's inputs with the one tree `tree`. */
function model(name: string, tree: GbdtNode): CompiledGbdt {
  const file: GbdtModelFile = {
    format: 'gbdt-v1',
    name,
    version: '20270101-0000000',
    lightgbm_version: '4.7.0',
    objective: 'regression',
    sigmoid: null,
    quantile_alpha: null,
    num_tree_per_iteration: 1,
    average_output: false,
    feature_names: [...FEED_RANKER_INPUTS],
    categories: {},
    trees: [tree],
  };
  return compileGbdt(file);
}

/** The ranker of 'the model arm': engage splits on term_r at 0.5; deep and hide are one leaf 0. */
function termRRanker(): FeedRanker {
  return {
    engage: model('feed_engage', {
      split_feature: FEED_RANKER_INPUTS.indexOf('term_r'),
      decision_type: '<=',
      threshold: 0.5,
      default_left: false,
      missing_type: 'None',
      left_child: { leaf_value: 0.9 },
      right_child: { leaf_value: 0.1 },
    }),
    deep: model('feed_deep', { leaf_value: 0 }),
    hide: model('feed_hide', { leaf_value: 0 }),
  };
}

const FX1_ORDER = [
  'deadline:F1',
  'office:B',
  'post:P1',
  'candidacy:G1',
  'office:A',
  'post:P2',
  'office:D',
  'spotlight:schools',
  'office:E',
  'office:J',
];

const FX2_ORDER = [
  'post:F2',
  'post:F1',
  'post:F3',
  'deadline:X1',
  'deadline:Y1',
  'post:F4',
  'office:Q',
  'deadline:Z1',
  'post:N1',
];

/** The g column of FX-2's table. */
const FX2_G: Readonly<Record<string, number>> = {
  'post:F1': 4.9919,
  'post:F2': 6.5831,
  'post:F3': 4.0234,
  'post:F4': 1.6431,
  'deadline:X1': 3.8044,
  'deadline:Y1': 4.6296,
  'deadline:Z1': 5.3548,
  'office:Q': 5.4997,
  'post:N1': 1.0209,
};

describe('buildFeed', () => {
  it('the root entry exports the feed pipeline', () => {
    for (const fn of [
      rootBuildFeed,
      rootPaceFeed,
      rootIsHoldout,
      rootShouldLogFeatures,
      rootApplyAffinityEvents,
      rootRankerScore,
    ]) {
      expect(typeof fn).toBe('function');
    }
    expect(rootBuildFeed).toBe(buildFeed);
  });

  it('FX-1: a new user with a location and no follows', () => {
    const items = build(FX1.candidates, FX1.user);
    expect(keysOf(items)).toEqual(FX1_ORDER.map((name) => FX1.key(name)));
    expect(items).toHaveLength(10);
    const spotlight = itemAt(items, 7);
    expect(spotlight.key).toBe(FX1.key('spotlight:schools'));
    if (spotlight.type !== 'issue_spotlight') {
      throw new Error('index 7 is not a spotlight');
    }
    expect(spotlight.ref.office_ids).toEqual([fxId(3), fxId(14), fxId(15)]);
    expect(items.map((item) => item.reason)).toEqual([
      'deadline',
      'district',
      'district',
      'district',
      'district',
      'issue',
      'state',
      'issue',
      'issue',
      'state',
    ]);
    expect(itemAt(items, 0).reason_ref).toEqual({ type: 'office', id: fxId(6) });
    expect(keysOf(items)).not.toContain(FX1.key('office:C'));
    expect(keysOf(items)).not.toContain(SUGGESTIONS_ITEM_KEY);
    expect(items.every((item) => !item.explore)).toBe(true);
    expect(items.every((item) => item.features === null)).toBe(true);
  });

  it('FX-2: follows, pins and affinities', () => {
    const items = build(FX2.candidates, FX2.user);
    expect(keysOf(items)).toEqual(FX2_ORDER.map((name) => FX2.key(name)));
    expect(items).toHaveLength(9);
    expect(pinnedOf(itemWithKey(items, FX2.key('deadline:X1')))).toBe(true);
    expect(pinnedOf(itemWithKey(items, FX2.key('deadline:Y1')))).toBe(true);
    expect(pinnedOf(itemWithKey(items, FX2.key('deadline:Z1')))).toBe(false);
    expect(keysOf(items)).not.toContain(FX2.key('office:X'));
    for (const name of FX2_ORDER) {
      const expected = FX2_G[name] ?? Number.NaN;
      const score = itemWithKey(items, FX2.key(name)).score;
      expect(Math.abs(score - expected), `${name}: ${String(score)}`).toBeLessThanOrEqual(
        TABLE_TOLERANCE,
      );
    }
  });

  it('FX-3: no location, a notice, exploration', () => {
    const values = [...FX3.rngValues];
    let calls = 0;
    const rng = (): number => {
      const value = values[calls];
      calls += 1;
      if (value === undefined) {
        throw new Error('rng called more often than the fixture allows');
      }
      return value;
    };
    const out = paceFeed(greedyOrder(FX3.candidates, FX3.user), [], null, FX3.notice, rng, {
      ...FEED_CONSTANTS,
      ...FX3.constants,
    });
    const names = [
      'set_location',
      'office:S0',
      'post:T1',
      'post:T2',
      'office:S1',
      'office:S2',
      'office:S3',
      'office:S4',
      'office:S5',
      'office:S6',
      'office:S7',
    ];
    expect(out.map((item) => item.key)).toEqual(names.map((name) => FX3.key(name)));
    expect(out.filter((item) => item.explore).map((item) => item.key)).toEqual([
      FX3.key('post:T2'),
    ]);
    expect(calls).toBe(1);
  });

  it('stored as the schema says', () => {
    const schema = z.array(FeedSnapshotItemSchema);
    expect(schema.safeParse(build(FX1.candidates, FX1.user)).success).toBe(true);
    expect(schema.safeParse(build(FX2.candidates, FX2.user)).success).toBe(true);
    expect(schema.safeParse(build(FX1.candidates, FX1.user, { logFeatures: true })).success).toBe(
      true,
    );
  });

  it('features when logged', () => {
    const names: readonly string[] = FEED_FEATURE_NAMES;
    const logged = build(FX1.candidates, FX1.user, { logFeatures: true });
    expect(keysOf(logged)).toEqual(FX1_ORDER.map((name) => FX1.key(name)));
    logged.forEach((item, index) => {
      const features = item.features;
      expect(features, item.key).not.toBeNull();
      for (const key of Object.keys(features ?? {})) {
        expect(names).toContain(key);
      }
      expect(features?.position).toBe(index);
    });
    expect(build(FX1.candidates, FX1.user).every((item) => item.features === null)).toBe(true);
  });

  describe('the model arm', () => {
    const user: FeedUser = {
      issues: [{ issueId: 'schools', starred: true }],
      personalize: true,
      affinities: new Map(),
      hasDistricts: true,
    };
    const cards = Array.from({ length: 3 }, (_, k) =>
      fxCandidate({
        key: officeItemKey(fxId(100 + k)),
        cardType: 'run_against',
        source: 'office_cards',
        r: R.district,
        issueIds: ['schools'],
        itemIssue: 'schools',
        officeIds: [fxId(100 + k)],
        officeId: fxId(100 + k),
        opportunity: 90,
        daysToDeadline: 5,
        daysSinceChange: 0,
      }),
    );
    const posts = Array.from({ length: 3 }, (_, k) =>
      fxCandidate({
        key: postItemKey(fxId(200 + k)),
        cardType: 'post',
        source: 'issue_posts',
        r: R.nation,
        ageHours: 1,
        postId: fxId(200 + k),
      }),
    );
    const candidates = [...cards, ...posts];

    it('orders by the ranker and keeps pacing', () => {
      const items = build(candidates, user, { arm: 'model', ranker: termRRanker() });
      const postKeys = posts.map((c) => c.key).sort();
      const cardKeys = cards.map((c) => c.key).sort();
      expect(keysOf(items)).toEqual([...postKeys, ...cardKeys]);
      expect(items.slice(0, 3).map((item) => item.score)).toEqual([0.9, 0.9, 0.9]);
      expect(items.slice(3).map((item) => item.score)).toEqual([0.1, 0.1, 0.1]);

      const logged = build(candidates, user, {
        arm: 'model',
        ranker: termRRanker(),
        logFeatures: true,
      });
      expect(keysOf(logged)).toEqual(keysOf(items));
      expect(logged.map((item) => item.features?.term_d)).toEqual([0, 0, 0, 0, 0, 0]);
      expect(logged.map((item) => item.features?.greedy_rank)).toEqual([0, 1, 2, 3, 4, 5]);

      const rules = build(candidates, user);
      expect(itemAt(rules, 0).type).toBe('run_against');
    });

    it('the model arm needs a ranker', () => {
      expect(() => build(candidates, user, { arm: 'model', ranker: null })).toThrow(RangeError);
    });
  });

  it('drops and collapses first', () => {
    const original = fxId(25);
    const repost = (id: number, ageHours: number): FeedCandidate =>
      fxCandidate({
        key: postItemKey(original),
        cardType: 'repost',
        source: 'follow_posts',
        r: R.nation,
        ageHours,
        postId: original,
        repostIds: [fxId(id)],
        authorFollowed: false,
      });
    const items = build([...FX1.candidates, repost(26, 3), repost(27, 5)], FX1.user, {
      drop: { ...noDrop, hiddenKeys: new Set([FX1.key('office:B')]) },
    });
    const keys = keysOf(items);
    expect(keys).not.toContain(FX1.key('office:B'));
    expect(new Set(keys).size).toBe(keys.length);
    const reposts = items.filter((item) => item.key === postItemKey(original));
    expect(reposts).toHaveLength(1);
    const [merged] = reposts;
    if (merged?.type !== 'repost') {
      throw new Error('the reposts were not stored as one repost item');
    }
    expect(merged.ref.repost_ids).toEqual([fxId(27), fxId(26)]);
  });

  it('one module and one notice at most', () => {
    const notice = (key: string, cardType: 'set_location' | 'confirm_districts'): FeedCandidate =>
      fxCandidate({ key, cardType, source: 'notice', r: R.nation });
    const twoNotices = [
      ...FX1.candidates,
      notice(SET_LOCATION_ITEM_KEY, 'set_location'),
      notice(CONFIRM_DISTRICTS_ITEM_KEY, 'confirm_districts'),
    ];
    expect(() => build(twoNotices, FX1.user)).toThrow(RangeError);
    const oneNotice = [...FX1.candidates, notice(SET_LOCATION_ITEM_KEY, 'set_location')];
    expect(keysOf(build(oneNotice, FX1.user))[0]).toBe(SET_LOCATION_ITEM_KEY);
  });
});
