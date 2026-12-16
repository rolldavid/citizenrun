import { describe, expect, it } from 'vitest';
import { FeedSnapshotItemSchema } from '../schemas/feed.ts';
import { fxCandidate, fxId } from './__fixtures__/feed-fixtures.ts';
import type { FeedCandidate } from './candidate.ts';
import type { CardType } from './card-types.ts';
import { CARD_TYPES } from './card-types.ts';
import { collapseCandidates } from './collapse.ts';
import { FEED_CONSTANTS } from './constants.ts';
import {
  candidacyItemKey,
  CONFIRM_DISTRICTS_ITEM_KEY,
  deadlineItemKey,
  officeItemKey,
  paidItemKey,
  postItemKey,
  resultItemKey,
  SET_LOCATION_ITEM_KEY,
  shareItemKey,
  spotlightItemKey,
  storyItemKey,
  SUGGESTIONS_ITEM_KEY,
} from './item-key.ts';
import type { PacedItem } from './pace.ts';
import { toSnapshotItem } from './snapshot-item.ts';

const R = FEED_CONSTANTS.relationship;

function paced(c: FeedCandidate, extra: Partial<PacedItem> = {}): PacedItem {
  return {
    ...c,
    terms: null,
    d: 0,
    score: 1.5,
    greedyRank: null,
    explore: false,
    pinned: false,
    position: 0,
    ...extra,
  };
}

const THREE_OFFICES = [fxId(11), fxId(12), fxId(13)];

/** One candidate of each card type with every id it needs, and the ref it stores. */
const EXAMPLES: Record<CardType, { candidate: FeedCandidate; ref: unknown }> = {
  post: {
    candidate: fxCandidate({
      key: postItemKey(fxId(1)),
      cardType: 'post',
      source: 'follow_posts',
      r: R.followedAccount,
      postId: fxId(1),
    }),
    ref: { post_id: fxId(1) },
  },
  repost: {
    candidate: fxCandidate({
      key: postItemKey(fxId(2)),
      cardType: 'repost',
      source: 'follow_posts',
      r: R.followedAccount,
      postId: fxId(2),
      repostIds: [fxId(22), fxId(21)],
    }),
    ref: { post_id: fxId(2), repost_ids: [fxId(22), fxId(21)] },
  },
  office_share: {
    candidate: fxCandidate({
      key: shareItemKey(fxId(3)),
      cardType: 'office_share',
      source: 'follow_posts',
      r: R.followedAccount,
      postId: fxId(3),
    }),
    ref: { post_id: fxId(3) },
  },
  run_against: {
    candidate: fxCandidate({
      key: officeItemKey(fxId(4)),
      cardType: 'run_against',
      source: 'office_cards',
      r: R.district,
      officeIds: [fxId(4)],
      officeId: fxId(4),
      personId: fxId(24),
    }),
    ref: { office_id: fxId(4), person_id: fxId(24) },
  },
  sleeper_win: {
    candidate: fxCandidate({
      key: officeItemKey(fxId(5)),
      cardType: 'sleeper_win',
      source: 'office_cards',
      r: R.district,
      officeIds: [fxId(5)],
      officeId: fxId(5),
      resultId: fxId(25),
      sleeper: 'uncontested',
    }),
    ref: { office_id: fxId(5), result_id: fxId(25), sleeper: 'uncontested' },
  },
  issue_spotlight: {
    candidate: fxCandidate({
      key: spotlightItemKey('schools'),
      cardType: 'issue_spotlight',
      source: 'spotlights',
      r: R.state,
      issueIds: ['schools'],
      itemIssue: 'schools',
      officeIds: THREE_OFFICES,
      scope: 'state',
    }),
    ref: { issue_id: 'schools', scope: 'state', office_ids: THREE_OFFICES },
  },
  deadline: {
    candidate: fxCandidate({
      key: deadlineItemKey(fxId(26)),
      cardType: 'deadline',
      source: 'deadline_cards',
      r: R.district,
      officeIds: [fxId(6)],
      officeId: fxId(6),
      electionId: fxId(26),
      trigger: 'opened',
    }),
    ref: { office_id: fxId(6), election_id: fxId(26), trigger: 'opened', pinned: false },
  },
  new_filing: {
    candidate: fxCandidate({
      key: candidacyItemKey(fxId(27)),
      cardType: 'new_filing',
      source: 'new_filing_cards',
      r: R.district,
      officeIds: [fxId(7)],
      officeId: fxId(7),
      candidacyId: fxId(27),
    }),
    ref: { office_id: fxId(7), candidacy_id: fxId(27) },
  },
  paid_offices: {
    candidate: fxCandidate({
      key: paidItemKey('nation'),
      cardType: 'paid_offices',
      source: 'rule_cards',
      r: R.nation,
      officeIds: THREE_OFFICES,
      scope: 'nation',
    }),
    ref: { scope: 'nation', office_ids: THREE_OFFICES },
  },
  results: {
    candidate: fxCandidate({
      key: resultItemKey(fxId(28)),
      cardType: 'results',
      source: 'rule_cards',
      r: R.district,
      officeIds: [fxId(8)],
      officeId: fxId(8),
      resultId: fxId(28),
    }),
    ref: { office_id: fxId(8), result_id: fxId(28) },
  },
  nationwide_story: {
    candidate: fxCandidate({
      key: storyItemKey('school-board', 2026),
      cardType: 'nationwide_story',
      source: 'rule_cards',
      r: R.nation,
      officeTypeId: 'school-board',
      electionYear: 2026,
      states: ['XA', 'XB', 'XC'],
      storyOfficeIds: THREE_OFFICES,
    }),
    ref: {
      office_type_id: 'school-board',
      election_year: 2026,
      states: ['XA', 'XB', 'XC'],
      office_ids: THREE_OFFICES,
    },
  },
  suggested_follows: {
    candidate: fxCandidate({
      key: SUGGESTIONS_ITEM_KEY,
      cardType: 'suggested_follows',
      source: 'suggestions',
      r: R.nation,
      targets: [
        { type: 'user', id: fxId(30), reason: 'co_follow' },
        { type: 'office', id: fxId(31), reason: null },
      ],
    }),
    ref: {
      targets: [
        { type: 'user', id: fxId(30) },
        { type: 'office', id: fxId(31) },
      ],
    },
  },
  set_location: {
    candidate: fxCandidate({
      key: SET_LOCATION_ITEM_KEY,
      cardType: 'set_location',
      source: 'notice',
      r: R.nation,
    }),
    ref: {},
  },
  confirm_districts: {
    candidate: fxCandidate({
      key: CONFIRM_DISTRICTS_ITEM_KEY,
      cardType: 'confirm_districts',
      source: 'notice',
      r: R.nation,
    }),
    ref: {},
  },
};

describe('toSnapshotItem', () => {
  it('writes one item of each of the fourteen types in the stored shape', () => {
    expect(Object.keys(EXAMPLES).sort()).toEqual([...CARD_TYPES].sort());
    for (const type of CARD_TYPES) {
      const { candidate, ref } = EXAMPLES[type];
      const stored = toSnapshotItem(paced(candidate), null);
      const parsed = FeedSnapshotItemSchema.safeParse(stored);
      expect(parsed.success, type).toBe(true);
      expect(stored.type).toBe(type);
      expect(stored.key).toBe(candidate.key);
      expect(stored.ref, type).toEqual(ref);
      expect(stored.score).toBe(1.5);
      expect(stored.features).toBeNull();
    }
  });

  it('writes the top-level keys', () => {
    const candidate = {
      ...EXAMPLES.run_against.candidate,
      itemIssue: 'schools',
      officeTypeId: 'school-board',
      reasonRefs: { follow: null, district: fxId(40), state: null },
    };
    const features = { term_r: 0.7, position: 3 };
    expect(toSnapshotItem(paced(candidate, { explore: false, score: 4.25 }), features)).toEqual({
      key: candidate.key,
      type: 'run_against',
      reason: 'district',
      reason_ref: { type: 'district', id: fxId(40) },
      explore: false,
      issue_id: 'schools',
      office_type_id: 'school-board',
      ref: { office_id: fxId(4), person_id: fxId(24) },
      score: 4.25,
      features,
    });
  });

  it('keeps the issue and office type of a post', () => {
    const stored = toSnapshotItem(
      paced({ ...EXAMPLES.post.candidate, itemIssue: 'climate', officeTypeId: 'city-council' }),
      null,
    );
    expect(stored.issue_id).toBe('climate');
    expect(stored.office_type_id).toBe('city-council');
  });

  it('stores ten repost ids, newest first, for twelve reposts', () => {
    const original = fxId(2);
    const reposts = Array.from({ length: 12 }, (_, k) =>
      fxCandidate({
        key: postItemKey(original),
        cardType: 'repost',
        source: 'follow_posts',
        r: R.followedAccount,
        postId: original,
        repostIds: [fxId(101 + k)],
      }),
    );
    const [collapsed] = collapseCandidates(reposts);
    if (collapsed === undefined) {
      throw new Error('one item expected');
    }
    const stored = toSnapshotItem(paced(collapsed), null);
    expect(FeedSnapshotItemSchema.safeParse(stored).success).toBe(true);
    expect(stored.ref).toEqual({
      post_id: original,
      repost_ids: Array.from({ length: 10 }, (_, k) => fxId(112 - k)),
    });
  });

  it('stores pinned as pacing placed it', () => {
    const withPin = {
      ...EXAMPLES.deadline.candidate,
      pin: { relation: 'declared', daysLeft: 3 } as const,
    };
    expect(toSnapshotItem(paced(withPin, { pinned: true }), null).ref).toMatchObject({
      pinned: true,
    });
    expect(toSnapshotItem(paced(withPin, { pinned: false }), null).ref).toMatchObject({
      pinned: false,
    });
  });

  it('stores person_id null for a run-against with no featured person', () => {
    const stored = toSnapshotItem(
      paced({ ...EXAMPLES.run_against.candidate, personId: null }),
      null,
    );
    expect(stored.ref).toEqual({ office_id: fxId(4), person_id: null });
    expect(FeedSnapshotItemSchema.safeParse(stored).success).toBe(true);
  });

  it('throws for each required id that is null', () => {
    const cases: [CardType, keyof FeedCandidate][] = [
      ['post', 'postId'],
      ['repost', 'postId'],
      ['office_share', 'postId'],
      ['run_against', 'officeId'],
      ['sleeper_win', 'officeId'],
      ['sleeper_win', 'resultId'],
      ['sleeper_win', 'sleeper'],
      ['deadline', 'officeId'],
      ['deadline', 'electionId'],
      ['deadline', 'trigger'],
      ['new_filing', 'officeId'],
      ['new_filing', 'candidacyId'],
      ['results', 'officeId'],
      ['results', 'resultId'],
      ['issue_spotlight', 'itemIssue'],
      ['issue_spotlight', 'scope'],
      ['paid_offices', 'scope'],
      ['nationwide_story', 'officeTypeId'],
      ['nationwide_story', 'electionYear'],
    ];
    for (const [type, field] of cases) {
      const item = paced({ ...EXAMPLES[type].candidate, [field]: null });
      expect(() => toSnapshotItem(item, null), `${type} ${field}`).toThrow(RangeError);
      expect(() => toSnapshotItem(item, null), `${type} ${field}`).toThrow(field);
    }
    const noTargets = paced({ ...EXAMPLES.suggested_follows.candidate, targets: [] });
    expect(() => toSnapshotItem(noTargets, null)).toThrow(RangeError);
    expect(() => toSnapshotItem(noTargets, null)).toThrow('targets');
  });

  it('drops the reason from stored targets', () => {
    const stored = toSnapshotItem(paced(EXAMPLES.suggested_follows.candidate), null);
    expect(stored.ref).toEqual({
      targets: [
        { type: 'user', id: fxId(30) },
        { type: 'office', id: fxId(31) },
      ],
    });
    expect(JSON.stringify(stored.ref)).not.toContain('reason');
    expect(stored.reason_ref).toBeNull();
  });

  it('writes copies of the arrays', () => {
    const officeIds = [...THREE_OFFICES];
    const item = paced({ ...EXAMPLES.paid_offices.candidate, officeIds });
    const stored = toSnapshotItem(item, null);
    officeIds.push(fxId(14));
    expect(stored.ref).toEqual({ scope: 'nation', office_ids: THREE_OFFICES });

    const repostIds = [fxId(22), fxId(21)];
    const repost = toSnapshotItem(paced({ ...EXAMPLES.repost.candidate, repostIds }), null);
    repostIds.pop();
    expect(repost.ref).toEqual({ post_id: fxId(2), repost_ids: [fxId(22), fxId(21)] });

    const states = ['XA', 'XB', 'XC'];
    const storyOfficeIds = [...THREE_OFFICES];
    const story = toSnapshotItem(
      paced({ ...EXAMPLES.nationwide_story.candidate, states, storyOfficeIds }),
      null,
    );
    states.pop();
    storyOfficeIds.pop();
    expect(story.ref).toEqual(EXAMPLES.nationwide_story.ref);
  });

  it('stores explore items with their reason', () => {
    const stored = toSnapshotItem(paced(EXAMPLES.run_against.candidate, { explore: true }), null);
    expect(stored.explore).toBe(true);
    expect(stored.reason).toBe('explore');
    expect(stored.reason_ref).toBeNull();
  });
});
