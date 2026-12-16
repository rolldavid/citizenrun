import { describe, expect, it } from 'vitest';
import { ISSUE_IDS } from '../design/issues.ts';
import { seededRandom } from '../testing/random.ts';
import { fxCandidate, fxId } from './__fixtures__/feed-fixtures.ts';
import { FEED_RANKER_MODELS, feedArm, isHoldout } from './arm.ts';
import { FEED_CONSTANTS } from './constants.ts';
import { greedyOrder } from './greedy.ts';
import { officeItemKey, postItemKey } from './item-key.ts';
import { paceFeed } from './pace.ts';
import type { FeedUser } from './terms.ts';

const R = FEED_CONSTANTS.relationship;

const HOLDOUT_ID = '01960000-0000-7000-8000-000000000008';
const RULES_ID = '01960000-0000-7000-8000-000000000001';
const OTHER_RULES_ID = '0195d2c4-7a1b-7c3e-8f00-1a2b3c4d5e6f';
const ACTIVE = { engage: '20270101-aaaaaaa', deep: '20270102-bbbbbbb', hide: '20270103-ccccccc' };

/** `count` lower-case hex digits drawn from `rng`. */
function hex(rng: () => number, count: number): string {
  let out = '';
  for (let i = 0; i < count; i += 1) {
    out += Math.floor(rng() * 16).toString(16);
  }
  return out;
}

/** A version 7-shaped uuid drawn from `rng`. */
function seededV7Id(rng: () => number): string {
  const variant = (8 + Math.floor(rng() * 4)).toString(16);
  return `${hex(rng, 8)}-${hex(rng, 4)}-7${hex(rng, 3)}-${variant}${hex(rng, 3)}-${hex(rng, 12)}`;
}

describe('feed arms', () => {
  it('one user in ten is held out (seed 20270101)', () => {
    const rng = seededRandom(20270101);
    let held = 0;
    for (let i = 0; i < 10_000; i += 1) {
      const id = seededV7Id(rng);
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      const answer = isHoldout(id);
      expect(isHoldout(id)).toBe(answer);
      if (answer) {
        held += 1;
      }
    }
    expect(held).toBeGreaterThanOrEqual(900);
    expect(held).toBeLessThanOrEqual(1100);
  });

  it('the holdout fixtures', () => {
    expect(isHoldout(HOLDOUT_ID)).toBe(true);
    expect(isHoldout(RULES_ID)).toBe(false);
    expect(isHoldout(OTHER_RULES_ID)).toBe(false);
    expect(isHoldout(OTHER_RULES_ID.toUpperCase())).toBe(false);
    expect(isHoldout(HOLDOUT_ID.toUpperCase())).toBe(true);
  });

  it('holdout stays on rules', () => {
    expect(feedArm(HOLDOUT_ID, true, ACTIVE)).toEqual({ arm: 'rules', modelVersion: null });
  });

  it('personalisation off is rules', () => {
    expect(feedArm(RULES_ID, false, ACTIVE)).toEqual({ arm: 'rules', modelVersion: null });
  });

  it('no active ranker is rules', () => {
    expect(feedArm(RULES_ID, true, null)).toEqual({ arm: 'rules', modelVersion: null });
  });

  it('the model arm records its versions', () => {
    expect(feedArm(RULES_ID, true, ACTIVE)).toEqual({
      arm: 'model',
      modelVersion: '20270101-aaaaaaa+20270102-bbbbbbb+20270103-ccccccc',
    });
  });

  it('the ranker model names', () => {
    expect(FEED_RANKER_MODELS).toEqual(['feed_engage', 'feed_deep', 'feed_hide']);
  });

  it('one slot in ten explores (seeds 1 to 4)', () => {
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
    const greedy = greedyOrder([...posts, ...cards], user);
    let explored = 0;
    let slots = 0;
    for (const seed of [1, 2, 3, 4]) {
      const out = paceFeed(greedy, [], null, null, seededRandom(seed)).slice(0, 250);
      expect(out).toHaveLength(250);
      slots += out.length;
      for (const item of out.filter((placed) => placed.explore)) {
        explored += 1;
        expect(item.greedyRank ?? -1, `seed ${String(seed)}`).toBeGreaterThanOrEqual(50);
      }
    }
    expect(slots).toBe(1000);
    expect(explored).toBeGreaterThanOrEqual(85);
    expect(explored).toBeLessThanOrEqual(115);
  });
});
