import { describe, expect, it } from 'vitest';
import { SUGGESTION_REASONS } from '../schemas/feed.ts';
import type { SuggestionReason } from '../schemas/feed.ts';
import { fxCandidate, fxId } from './__fixtures__/feed-fixtures.ts';
import type { FeedCandidate } from './candidate.ts';
import { FEED_CONSTANTS } from './constants.ts';
import {
  CONFIRM_DISTRICTS_ITEM_KEY,
  deadlineItemKey,
  officeItemKey,
  paidItemKey,
  postItemKey,
  SET_LOCATION_ITEM_KEY,
  spotlightItemKey,
  SUGGESTIONS_ITEM_KEY,
} from './item-key.ts';
import type { PacedItem } from './pace.ts';
import { feedReason, feedReasonRef } from './reasons.ts';
import type { FeedTerms } from './terms.ts';

const R = FEED_CONSTANTS.relationship;

function terms(i: number): FeedTerms {
  return {
    r: 0,
    i,
    o: 0,
    u: 0,
    f: 0,
    e: 0,
    base: 0,
    affinityIssue: 0,
    affinityOfficeType: 0,
    affinityCardType: 0,
    multiplier: 1,
  };
}

function paced(c: FeedCandidate, extra: Partial<PacedItem> = {}): PacedItem {
  return {
    ...c,
    terms: terms(0),
    d: 0,
    score: 0,
    greedyRank: 0,
    explore: false,
    pinned: false,
    position: 0,
    ...extra,
  };
}

function runAgainst(overrides: Partial<FeedCandidate> = {}): FeedCandidate {
  return fxCandidate({
    key: officeItemKey(fxId(1)),
    cardType: 'run_against',
    source: 'office_cards',
    r: R.district,
    officeIds: [fxId(1)],
    officeId: fxId(1),
    ...overrides,
  });
}

const deadline = fxCandidate({
  key: deadlineItemKey(fxId(20)),
  cardType: 'deadline',
  source: 'deadline_cards',
  r: R.followedOffice,
  officeIds: [fxId(2)],
  officeId: fxId(2),
  electionId: fxId(20),
  trigger: 'closing',
  reasonRefs: { follow: { type: 'office', id: fxId(2) }, district: null, state: null },
});

function paid(scope: 'districts' | 'state' | 'nation'): FeedCandidate {
  return fxCandidate({
    key: paidItemKey(scope),
    cardType: 'paid_offices',
    source: 'rule_cards',
    r: R.nation,
    officeIds: [fxId(3), fxId(4), fxId(5)],
    scope,
  });
}

const story = fxCandidate({
  key: 'story:school-board:2026',
  cardType: 'nationwide_story',
  source: 'rule_cards',
  r: R.nation,
  officeTypeId: 'school-board',
  electionYear: 2026,
});

function suggestions(reason: SuggestionReason | null, withTarget = true): FeedCandidate {
  return fxCandidate({
    key: SUGGESTIONS_ITEM_KEY,
    cardType: 'suggested_follows',
    source: 'suggestions',
    r: R.nation,
    targets: withTarget ? [{ type: 'user', id: fxId(6), reason }] : [],
  });
}

const setLocation = fxCandidate({
  key: SET_LOCATION_ITEM_KEY,
  cardType: 'set_location',
  source: 'notice',
  r: R.nation,
});
const confirmDistricts = fxCandidate({
  key: CONFIRM_DISTRICTS_ITEM_KEY,
  cardType: 'confirm_districts',
  source: 'notice',
  r: R.nation,
});

describe('feedReason', () => {
  it('gives explore before every other rule', () => {
    expect(feedReason(paced(deadline, { explore: true }))).toBe('explore');
    expect(feedReason(paced(runAgainst({ r: R.followedAccount }), { explore: true }))).toBe(
      'explore',
    );
  });

  it('gives a deadline card deadline', () => {
    expect(feedReason(paced(deadline))).toBe('deadline');
  });

  it('gives a spotlight issue', () => {
    const spotlight = fxCandidate({
      key: spotlightItemKey('schools'),
      cardType: 'issue_spotlight',
      source: 'spotlights',
      r: R.district,
      itemIssue: 'schools',
    });
    expect(feedReason(paced(spotlight, { terms: terms(0) }))).toBe('issue');
  });

  it('gives paid offices their scope', () => {
    expect(feedReason(paced(paid('districts')))).toBe('district');
    expect(feedReason(paced(paid('state')))).toBe('state');
    expect(feedReason(paced(paid('nation')))).toBe('popular');
  });

  it('gives a story issue only with an issue match', () => {
    expect(feedReason(paced(story, { terms: terms(0.25) }))).toBe('issue');
    expect(feedReason(paced(story, { terms: terms(0) }))).toBe('popular');
    expect(feedReason(paced(story, { terms: null }))).toBe('popular');
  });

  it('gives suggested follows the first target reason', () => {
    const expected: Record<SuggestionReason, string> = {
      co_follow: 'follow',
      declared_in_district: 'district',
      posts_in_district: 'district',
      candidate_in_district: 'district',
      candidate_on_issue: 'issue',
      similar_office: 'popular',
    };
    for (const reason of SUGGESTION_REASONS) {
      expect(feedReason(paced(suggestions(reason), { terms: null })), reason).toBe(
        expected[reason],
      );
    }
    expect(feedReason(paced(suggestions(null), { terms: null }))).toBe('popular');
    expect(feedReason(paced(suggestions(null, false), { terms: null }))).toBe('popular');
  });

  it('reads only the first target', () => {
    const module = fxCandidate({
      key: SUGGESTIONS_ITEM_KEY,
      cardType: 'suggested_follows',
      source: 'suggestions',
      r: R.nation,
      targets: [
        { type: 'office', id: fxId(7), reason: 'similar_office' },
        { type: 'user', id: fxId(8), reason: 'co_follow' },
      ],
    });
    expect(feedReason(paced(module, { terms: null }))).toBe('popular');
  });

  it('gives both notices district', () => {
    expect(feedReason(paced(setLocation, { terms: null }))).toBe('district');
    expect(feedReason(paced(confirmDistricts, { terms: null }))).toBe('district');
  });

  it('gives the relationship reason', () => {
    expect(feedReason(paced(runAgainst({ r: R.followedAccount })))).toBe('follow');
    expect(feedReason(paced(runAgainst({ r: R.followedOffice })))).toBe('follow');
    expect(feedReason(paced(runAgainst({ r: R.district })))).toBe('district');
    expect(feedReason(paced(runAgainst({ r: R.state })))).toBe('state');
  });

  it('gives issue or popular for a nationwide item', () => {
    expect(feedReason(paced(runAgainst({ r: R.nation }), { terms: terms(0.5) }))).toBe('issue');
    expect(feedReason(paced(runAgainst({ r: R.nation }), { terms: terms(0) }))).toBe('popular');
  });
});

describe('feedReasonRef', () => {
  const withRefs = runAgainst({
    reasonRefs: {
      follow: { type: 'person', id: fxId(9) },
      district: fxId(10),
      state: 'ZZ',
    },
    issueIds: ['schools', 'climate'],
    itemIssue: 'transit',
  });

  it('gives the module and notices none', () => {
    const module = paced(suggestions('co_follow'), { terms: null });
    expect(feedReasonRef(module, feedReason(module))).toBeNull();
    expect(feedReasonRef(paced(setLocation, { terms: null }), 'district')).toBeNull();
    expect(feedReasonRef(paced(confirmDistricts, { terms: null }), 'district')).toBeNull();
  });

  it('gives explore and popular none', () => {
    expect(feedReasonRef(paced(withRefs, { explore: true }), 'explore')).toBeNull();
    expect(feedReasonRef(paced(withRefs), 'popular')).toBeNull();
  });

  it('gives a deadline its office', () => {
    expect(feedReasonRef(paced(deadline), 'deadline')).toEqual({ type: 'office', id: fxId(2) });
    expect(feedReasonRef(paced({ ...deadline, officeId: null }), 'deadline')).toBeNull();
  });

  it('gives follow the followed subject', () => {
    expect(feedReasonRef(paced(withRefs), 'follow')).toEqual({ type: 'person', id: fxId(9) });
    expect(feedReasonRef(paced(runAgainst()), 'follow')).toBeNull();
  });

  it('gives district and state their refs', () => {
    expect(feedReasonRef(paced(withRefs), 'district')).toEqual({ type: 'district', id: fxId(10) });
    expect(feedReasonRef(paced(runAgainst()), 'district')).toBeNull();
    expect(feedReasonRef(paced(withRefs), 'state')).toEqual({ type: 'state', id: 'ZZ' });
    expect(feedReasonRef(paced(runAgainst()), 'state')).toBeNull();
  });

  it('gives issue the item issue, else the smallest issue id', () => {
    expect(feedReasonRef(paced(withRefs), 'issue')).toEqual({ type: 'issue', id: 'transit' });
    expect(feedReasonRef(paced({ ...withRefs, itemIssue: null }), 'issue')).toEqual({
      type: 'issue',
      id: 'climate',
    });
    expect(
      feedReasonRef(paced({ ...withRefs, itemIssue: null, issueIds: [] }), 'issue'),
    ).toBeNull();
  });

  it('stores what the reason names for a placed post', () => {
    const post = fxCandidate({
      key: postItemKey(fxId(11)),
      cardType: 'post',
      source: 'follow_posts',
      r: R.followedAccount,
      postId: fxId(11),
      reasonRefs: { follow: { type: 'user', id: fxId(12) }, district: null, state: null },
    });
    const item = paced(post);
    expect(feedReasonRef(item, feedReason(item))).toEqual({ type: 'user', id: fxId(12) });
  });
});
