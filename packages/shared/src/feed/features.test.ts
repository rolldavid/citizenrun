import { describe, expect, it } from 'vitest';
import { FX1, fxCandidate, fxId } from './__fixtures__/feed-fixtures.ts';
import type { FeedCandidate } from './candidate.ts';
import { FEED_CONSTANTS } from './constants.ts';
import { FEED_FEATURE_NAMES, feedFeatureVector } from './features.ts';
import { greedyOrder } from './greedy.ts';
import { deadlineItemKey, officeItemKey, postItemKey, SUGGESTIONS_ITEM_KEY } from './item-key.ts';
import type { PacedItem } from './pace.ts';
import { feedTerms } from './terms.ts';
import type { FeedUser } from './terms.ts';

const R = FEED_CONSTANTS.relationship;

const user: FeedUser = {
  issues: [
    { issueId: 'schools', starred: true },
    { issueId: 'climate', starred: false },
    { issueId: 'transit', starred: false },
  ],
  personalize: true,
  affinities: new Map([
    ['issue:schools', 0.2],
    ['office_type:school-board', -0.1],
    ['card_type:post', 0.05],
  ]),
  hasDistricts: false,
};

function paced(c: FeedCandidate, extra: Partial<PacedItem> = {}): PacedItem {
  return {
    ...c,
    terms: feedTerms(c, user),
    d: 0.5,
    score: 1,
    greedyRank: 4,
    explore: false,
    pinned: false,
    position: 2,
    ...extra,
  };
}

const post = fxCandidate({
  key: postItemKey(fxId(1)),
  cardType: 'post',
  source: 'issue_posts',
  r: R.district,
  issueIds: ['schools'],
  itemIssue: 'schools',
  officeTypeId: 'school-board',
  officeLevel: 'local',
  ageHours: 5,
  daysSinceChange: 3,
  rankedLikes: 10,
  rankedComments: 2,
  rankedReposts: 1,
  mediaCount: 2,
  isVideo: true,
  authorFollowed: false,
  postId: fxId(1),
});

const card = fxCandidate({
  key: officeItemKey(fxId(2)),
  cardType: 'run_against',
  source: 'office_cards',
  r: R.district,
  issueIds: ['climate'],
  itemIssue: 'climate',
  officeTypeId: 'city-council',
  officeLevel: 'county',
  officeIds: [fxId(2)],
  officeId: fxId(2),
  impact: 40,
  ease: 55,
  opportunity: 48,
  daysToDeadline: 12,
  ageHours: 9,
  daysSinceChange: 7,
  rankedLikes: 3,
  mediaCount: 1,
  isVideo: false,
});

const module = fxCandidate({
  key: SUGGESTIONS_ITEM_KEY,
  cardType: 'suggested_follows',
  source: 'suggestions',
  r: R.nation,
  daysSinceChange: 0,
  targets: [{ type: 'user', id: fxId(3), reason: 'co_follow' }],
});

describe('feedFeatureVector', () => {
  it('uses exactly the reviewed feature names', () => {
    expect(FEED_FEATURE_NAMES).toEqual([
      'term_r',
      'term_i',
      'term_o',
      'term_u',
      'term_f',
      'term_e',
      'term_d',
      'base_score',
      'affinity_issue',
      'affinity_office_type',
      'affinity_card_type',
      'greedy_rank',
      'position',
      'explore',
      'card_type',
      'reason',
      'office_level',
      'item_issue',
      'issue_starred',
      'opportunity',
      'impact',
      'ease',
      'days_to_deadline',
      'age_hours',
      'days_since_change',
      'ranked_likes',
      'ranked_comments',
      'ranked_reposts',
      'media_count',
      'is_video',
      'author_followed',
      'user_issue_count',
      'user_starred_count',
      'user_has_districts',
      'platform',
    ]);
    expect(FEED_FEATURE_NAMES).toHaveLength(35);
  });

  it('holds numbers only, in the reviewed order', () => {
    const names: readonly string[] = FEED_FEATURE_NAMES;
    greedyOrder(FX1.candidates, FX1.user).forEach((ranked, position) => {
      const item: PacedItem = { ...ranked, explore: false, pinned: false, position };
      const vector = feedFeatureVector(item, FX1.user, 'ios');
      const keys = Object.keys(vector);
      expect(keys.length).toBeGreaterThan(0);
      for (const [key, value] of Object.entries(vector)) {
        expect(names, key).toContain(key);
        expect(typeof value, key).toBe('number');
        expect(Number.isFinite(value), key).toBe(true);
      }
      expect(keys).toEqual(names.filter((name) => keys.includes(name)));
      expect(vector.position).toBe(position);
      expect(vector.greedy_rank).toBe(ranked.greedyRank);
      expect(vector.term_d).toBe(ranked.d);
      expect(vector.base_score).toBe(ranked.terms.base);
    });
  });

  it('writes the full vector of a post', () => {
    const item = paced(post);
    const terms = feedTerms(post, user);
    expect(feedFeatureVector(item, user, 'android')).toEqual({
      term_r: terms.r,
      term_i: terms.i,
      term_o: 0,
      term_u: 0,
      term_f: terms.f,
      term_e: terms.e,
      term_d: 0.5,
      base_score: terms.base,
      affinity_issue: 0.2,
      affinity_office_type: -0.1,
      affinity_card_type: 0.05,
      greedy_rank: 4,
      position: 2,
      explore: 0,
      card_type: 0,
      reason: 1,
      office_level: 0,
      item_issue: 10,
      issue_starred: 1,
      age_hours: 5,
      ranked_likes: 10,
      ranked_comments: 2,
      ranked_reposts: 1,
      media_count: 2,
      is_video: 1,
      author_followed: 0,
      user_issue_count: 3,
      user_starred_count: 1,
      user_has_districts: 0,
      platform: 1,
    });
  });

  it('leaves unknown values out', () => {
    const unknown = paced({
      ...card,
      opportunity: null,
      impact: null,
      ease: null,
      daysToDeadline: null,
    });
    const vector = feedFeatureVector(unknown, user, 'web');
    for (const name of ['opportunity', 'impact', 'ease', 'days_to_deadline']) {
      expect(vector, name).not.toHaveProperty(name);
    }
    const moduleVector = feedFeatureVector(
      paced(module, { terms: null, greedyRank: null }),
      user,
      'web',
    );
    for (const name of [
      'term_r',
      'term_i',
      'term_o',
      'term_u',
      'term_f',
      'term_e',
      'term_d',
      'base_score',
      'greedy_rank',
      'office_level',
      'item_issue',
      'issue_starred',
    ]) {
      expect(moduleVector, name).not.toHaveProperty(name);
    }
    expect(moduleVector.position).toBe(2);
    const noAge = feedFeatureVector(
      paced({ ...post, ageHours: null, isVideo: null, mediaCount: null }),
      user,
      'web',
    );
    expect(noAge).not.toHaveProperty('age_hours');
    expect(noAge).not.toHaveProperty('is_video');
    expect(noAge).not.toHaveProperty('media_count');
  });

  it('gives posts and cards their own features', () => {
    const postVector = feedFeatureVector(paced(post), user, 'web');
    expect(postVector).toHaveProperty('age_hours');
    expect(postVector).toHaveProperty('author_followed');
    expect(postVector).not.toHaveProperty('days_since_change');
    const cardVector = feedFeatureVector(paced(card), user, 'web');
    expect(cardVector.days_since_change).toBe(7);
    for (const name of [
      'age_hours',
      'ranked_likes',
      'ranked_comments',
      'ranked_reposts',
      'media_count',
      'is_video',
      'author_followed',
    ]) {
      expect(cardVector, name).not.toHaveProperty(name);
    }
    expect(cardVector.opportunity).toBe(48);
    expect(cardVector.impact).toBe(40);
    expect(cardVector.ease).toBe(55);
    expect(cardVector.days_to_deadline).toBe(12);
    expect(cardVector.office_level).toBe(1);
  });

  it('writes the codes', () => {
    const deadline = fxCandidate({
      key: deadlineItemKey(fxId(30)),
      cardType: 'deadline',
      source: 'deadline_cards',
      r: R.district,
      officeIds: [fxId(4)],
      officeId: fxId(4),
      electionId: fxId(30),
      trigger: 'closing',
    });
    expect(feedFeatureVector(paced(deadline), user, 'web').card_type).toBe(5);
    expect(feedFeatureVector(paced(deadline), user, 'web').reason).toBe(4);
    expect(feedFeatureVector(paced(card, { explore: true }), user, 'web').reason).toBe(6);
    expect(feedFeatureVector(paced(card, { explore: true }), user, 'web').explore).toBe(1);
    expect(feedFeatureVector(paced(card), user, 'web').platform).toBe(2);
    expect(feedFeatureVector(paced(card), user, 'ios').platform).toBe(0);
    expect(feedFeatureVector(paced(post), user, 'web').item_issue).toBe(10);
  });

  it('marks whether the item issue is starred', () => {
    expect(feedFeatureVector(paced(post), user, 'web').issue_starred).toBe(1);
    expect(feedFeatureVector(paced(card), user, 'web').issue_starred).toBe(0);
    const unknownIssue = feedFeatureVector(
      paced({ ...card, itemIssue: 'not-an-issue' }),
      user,
      'web',
    );
    expect(unknownIssue).not.toHaveProperty('item_issue');
    expect(unknownIssue.issue_starred).toBe(0);
  });

  it('leaves affinities out when personalisation is off', () => {
    const off: FeedUser = { ...user, personalize: false };
    const vector = feedFeatureVector(paced(post), off, 'web');
    expect(vector).not.toHaveProperty('affinity_issue');
    expect(vector).not.toHaveProperty('affinity_office_type');
    expect(vector).not.toHaveProperty('affinity_card_type');
  });

  it('writes 0 for an affinity the user does not hold', () => {
    const vector = feedFeatureVector(paced({ ...card, officeTypeId: null }), user, 'web');
    expect(vector.affinity_issue).toBe(0);
    expect(vector.affinity_office_type).toBe(0);
    expect(vector.affinity_card_type).toBe(0);
  });

  it('writes the user features', () => {
    const vector = feedFeatureVector(paced(card), user, 'web');
    expect(vector.user_issue_count).toBe(3);
    expect(vector.user_starred_count).toBe(1);
    expect(vector.user_has_districts).toBe(0);
    const located = feedFeatureVector(paced(card), { ...user, hasDistricts: true }, 'web');
    expect(located.user_has_districts).toBe(1);
  });

  it('refuses a value that is not finite', () => {
    expect(() => feedFeatureVector(paced({ ...card, impact: Number.NaN }), user, 'web')).toThrow(
      RangeError,
    );
  });
});
