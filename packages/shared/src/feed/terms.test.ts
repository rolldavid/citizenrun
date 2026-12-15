import { describe, expect, it } from 'vitest';
import { fxCandidate, fxId } from './__fixtures__/feed-fixtures.ts';
import type { FeedCandidate } from './candidate.ts';
import { FEED_CONSTANTS } from './constants.ts';
import { officeItemKey, postItemKey, SET_LOCATION_ITEM_KEY, spotlightItemKey } from './item-key.ts';
import { feedTerms, repetitionPenalty } from './terms.ts';
import type { FeedUser } from './terms.ts';

const R = FEED_CONSTANTS.relationship;
const TOLERANCE = 1e-9;

function expectNear(actual: number, expected: number): void {
  expect(
    Math.abs(actual - expected),
    `${String(actual)} vs ${String(expected)}`,
  ).toBeLessThanOrEqual(TOLERANCE);
}

function user(overrides: Partial<FeedUser> = {}): FeedUser {
  return {
    issues: [
      { issueId: 'rent-housing', starred: true },
      { issueId: 'utility-bills', starred: false },
      { issueId: 'schools', starred: false },
    ],
    personalize: true,
    affinities: new Map(),
    hasDistricts: true,
    ...overrides,
  };
}

/** The rules-arm score of a candidate placed with no earlier item (D 0). */
function scoreOf(c: FeedCandidate, u: FeedUser): number {
  const terms = feedTerms(c, u);
  return terms.base * terms.multiplier;
}

function post(overrides: Partial<FeedCandidate> = {}): FeedCandidate {
  return fxCandidate({
    key: postItemKey(fxId(1)),
    cardType: 'post',
    source: 'follow_posts',
    r: R.followedAccount,
    postId: fxId(1),
    ageHours: 0,
    ...overrides,
  });
}

function districtCard(overrides: Partial<FeedCandidate> = {}): FeedCandidate {
  return fxCandidate({
    key: officeItemKey(fxId(2)),
    cardType: 'run_against',
    source: 'office_cards',
    r: R.district,
    issueIds: ['rent-housing', 'utility-bills'],
    itemIssue: 'rent-housing',
    officeTypeId: 'city-council',
    officeIds: [fxId(2)],
    officeId: fxId(2),
    opportunity: 48,
    daysToDeadline: 12,
    daysSinceChange: 7,
    ...overrides,
  });
}

class RecordingMap extends Map<string, number> {
  readonly calls: string[] = [];

  override get(key: string): number | undefined {
    this.calls.push(key);
    return super.get(key);
  }
}

describe('feedTerms', () => {
  it("scores a followed account's fresh post", () => {
    const c = post({ rankedLikes: 9, rankedComments: 0, rankedReposts: 0 });
    const terms = feedTerms(c, user());
    expect(terms.i).toBe(0);
    expect(terms.f).toBe(1);
    expectNear(terms.e, 1 / 3);
    expect(terms.multiplier).toBe(1);
    expectNear(scoreOf(c, user()), 4.333333333);
  });

  it('scores an own-district office card with affinity clamped to 0.3', () => {
    const affinities = new Map([
      ['issue:rent-housing', 0.3],
      ['office_type:city-council', 0.1],
      ['card_type:run_against', 0.1],
    ]);
    const terms = feedTerms(districtCard(), user({ affinities }));
    expectNear(terms.r, 0.7);
    expectNear(terms.i, 0.75);
    expectNear(terms.o, 0.48);
    expectNear(terms.u, 0.6);
    expectNear(terms.f, Math.exp(-0.5));
    expect(terms.e).toBe(0);
    expectNear(terms.affinityIssue, 0.3);
    expectNear(terms.affinityOfficeType, 0.1);
    expectNear(terms.affinityCardType, 0.1);
    expectNear(terms.multiplier, 1.3);
    expectNear(terms.base * terms.multiplier, 6.872489858);
  });

  it('clamps a negative affinity', () => {
    const affinities = new Map([
      ['issue:rent-housing', -0.2],
      ['office_type:city-council', -0.1],
      ['card_type:run_against', -0.1],
    ]);
    const terms = feedTerms(districtCard(), user({ affinities }));
    expectNear(terms.multiplier, 0.7);
    expectNear(terms.base * terms.multiplier, 3.700571462);
  });

  it('caps engagement at 1', () => {
    expect(feedTerms(post({ rankedLikes: 2000 }), user()).e).toBe(1);
  });

  it('mixes engagement actions', () => {
    const c = post({ rankedLikes: 4, rankedComments: 3, rankedReposts: 1 });
    expectNear(feedTerms(c, user()).e, 0.382042679);
  });

  it('reads no engagement on a card', () => {
    const c = districtCard({ rankedLikes: 100, rankedComments: 20, rankedReposts: 10 });
    expect(feedTerms(c, user()).e).toBe(0);
  });

  it('gives a day-old post F of exp(-0.5)', () => {
    expectNear(feedTerms(post({ ageHours: 24 }), user()).f, 0.60653066);
  });

  it('gives urgency at its ends', () => {
    const urgency = (days: number | null): number =>
      feedTerms(
        fxCandidate({
          key: 'deadline:00000000-0000-7000-8000-000000000003',
          cardType: 'deadline',
          source: 'deadline_cards',
          r: R.district,
          daysToDeadline: days,
        }),
        user(),
      ).u;
    expect(urgency(30)).toBe(0);
    expect(urgency(0)).toBe(1);
    expect(urgency(31)).toBe(0);
    expect(urgency(-1)).toBe(0);
    expect(urgency(null)).toBe(0);
    expectNear(urgency(12), 0.6);
  });

  it('gives untagged posts no issue match', () => {
    expect(feedTerms(post(), user()).i).toBe(0);
  });

  it('gives I 0 for a user with no issues', () => {
    expect(feedTerms(districtCard(), user({ issues: [] })).i).toBe(0);
  });

  it('reads no affinity when personalisation is off', () => {
    const affinities = new RecordingMap([
      ['issue:rent-housing', 0.3],
      ['card_type:run_against', 0.3],
    ]);
    const terms = feedTerms(districtCard(), user({ personalize: false, affinities }));
    expect(terms.multiplier).toBe(1);
    expect(terms.affinityIssue).toBe(0);
    expect(terms.affinityOfficeType).toBe(0);
    expect(terms.affinityCardType).toBe(0);
    expect(affinities.calls).toEqual([]);
  });

  it('applies O and U only to the five office types', () => {
    const story = fxCandidate({
      key: 'story:school-board:2026',
      cardType: 'nationwide_story',
      source: 'rule_cards',
      r: R.nation,
      opportunity: 90,
      daysToDeadline: 5,
    });
    const terms = feedTerms(story, user());
    expect(terms.o).toBe(0);
    expect(terms.u).toBe(0);
    expect(terms.f).toBe(1);
  });

  it('gives F for each placement', () => {
    const notice = fxCandidate({
      key: SET_LOCATION_ITEM_KEY,
      cardType: 'set_location',
      source: 'notice',
      r: R.nation,
    });
    expect(feedTerms(notice, user()).f).toBe(1);
    const carousel = fxCandidate({
      key: spotlightItemKey('schools'),
      cardType: 'issue_spotlight',
      source: 'spotlights',
      r: R.district,
      daysSinceChange: 14,
    });
    expectNear(feedTerms(carousel, user()).f, Math.exp(-1));
    expect(feedTerms(districtCard({ daysSinceChange: null }), user()).f).toBe(0);
    expect(feedTerms(post({ ageHours: null }), user()).f).toBe(0);
  });

  it('reads the three affinity keys', () => {
    const affinities = new Map([
      ['issue:schools', 0.1],
      ['office_type:school-board', 0.05],
      ['card_type:run_against', 0.1],
    ]);
    const card = districtCard({
      issueIds: ['schools'],
      itemIssue: 'schools',
      officeTypeId: 'school-board',
    });
    expectNear(feedTerms(card, user({ affinities })).multiplier, 1.25);
    expectNear(feedTerms({ ...card, itemIssue: null }, user({ affinities })).multiplier, 1.15);
  });
});

describe('repetitionPenalty', () => {
  const slot = (officeTypeId: string | null, itemIssue: string | null, n: number): FeedCandidate =>
    fxCandidate({
      key: officeItemKey(fxId(n)),
      cardType: 'run_against',
      source: 'office_cards',
      r: R.district,
      officeTypeId,
      itemIssue,
    });

  it('counts type and issue per slot', () => {
    const c = slot('school-board', 'schools', 100);
    const previous = [
      slot('school-board', 'schools', 1),
      slot('school-board', null, 2),
      slot(null, 'schools', 3),
      slot('sheriff', 'climate', 4),
      slot(null, null, 5),
    ];
    expect(repetitionPenalty(c, previous)).toBe(2);
  });

  it('looks at the last ten slots only', () => {
    const c = slot('school-board', 'schools', 100);
    const previous = Array.from({ length: 11 }, (_, k) => slot('school-board', 'schools', k + 1));
    expect(repetitionPenalty(c, previous)).toBe(10);
  });

  it('never matches on null', () => {
    const c = slot(null, null, 100);
    expect(repetitionPenalty(c, [slot(null, null, 1), slot(null, null, 2)])).toBe(0);
  });
});
