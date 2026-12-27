import { describe, expect, it } from 'vitest';
import { CARD_TYPES } from '../feed/card-types.ts';
import { FEED_BATCH_EVENTS, FEED_EVENTS } from '../feed/events.ts';
import { FEED_REASONS } from '../feed/reasons.ts';
import {
  officeSummaryFixture,
  personSummaryFixture,
  userSummaryFixture,
} from './civic.fixtures.ts';
import {
  CardTypeSchema,
  FeedItemSchema,
  FeedPageSchema,
  FeedSnapshotItemSchema,
  GetFeedQuerySchema,
  HideFeedItemBodySchema,
  ItemKeySchema,
  ListSuggestionsQuerySchema,
  RecordFeedEventsBodySchema,
  SUGGESTION_REASONS,
  SuggestionViewSchema,
} from './feed.ts';

// Fixture version 7 uuids.
const SNAPSHOT = '0195a3b4-7c2d-7e8f-8a9b-000000000001';
const POST = '0195a3b4-7c2d-7e8f-8a9b-000000000002';
const OFFICE_A = '0195a3b4-7c2d-7e8f-8a9b-000000000003';
const OFFICE_B = '0195a3b4-7c2d-7e8f-8a9b-000000000004';
const OFFICE_C = '0195a3b4-7c2d-7e8f-8a9b-000000000005';
const RESULT = '0195a3b4-7c2d-7e8f-8a9b-000000000006';
const ELECTION = '0195a3b4-7c2d-7e8f-8a9b-000000000007';
const CANDIDACY = '0195a3b4-7c2d-7e8f-8a9b-000000000008';
const PERSON = '0195a3b4-7c2d-7e8f-8a9b-000000000009';
const USER = '0195a3b4-7c2d-7e8f-8a9b-00000000000a';
const SESSION = '0195a3b4-7c2d-7e8f-8a9b-00000000000b';

function uuidAt(n: number): string {
  return `0195a3b4-7c2d-7e8f-9a9b-${n.toString(16).padStart(12, '0')}`;
}

const COMMON_KEYS = ['id', 'key', 'position', 'snapshotId', 'reason', 'explore'];

// The variant keys of each FeedItem, in order (FeedItem).
const VARIANT_KEYS: Record<string, string[]> = {
  post: ['post'],
  repost: ['original', 'reposts', 'repostCount'],
  office_share: ['post'],
  share: ['post'],
  run_against: ['office', 'featuredPerson', 'lastResult'],
  sleeper_win: ['office', 'sleeper', 'result'],
  issue_spotlight: ['issueId', 'scope', 'offices'],
  deadline: ['office', 'election', 'trigger', 'pinned'],
  new_filing: ['office', 'candidacy', 'filedCount'],
  paid_offices: ['scope', 'thresholdCents', 'offices'],
  results: ['office', 'result'],
  nationwide_story: ['officeType', 'electionYear', 'states', 'offices', 'seatsUp', 'unfiledSeats'],
  suggested_follows: ['suggestions'],
  set_location: [],
  confirm_districts: [],
};

const COMMON = {
  id: `${SNAPSHOT}:0`,
  key: 'set_location',
  position: 0,
  snapshotId: SNAPSHOT,
  reason: {
    code: 'popular',
    labelKey: 'feed:why.setLocation',
    params: { name: null, office: null, place: null, state: null, issue: null },
  },
  explore: false,
};

const STORED_BASE = {
  reason: 'district',
  reason_ref: { type: 'district', id: 'fixture-district' },
  explore: false,
  issue_id: 'schools',
  office_type_id: 'school-board',
  score: 4.25,
  features: null,
};

// One stored item per card type, each with its ref (FeedSnapshotItem).
const STORED_ITEMS: Record<string, Record<string, unknown>> = {
  post: { key: `post:${POST}`, type: 'post', ref: { post_id: POST } },
  repost: {
    key: `post:${POST}`,
    type: 'repost',
    ref: { post_id: POST, repost_ids: [uuidAt(1), uuidAt(2)] },
  },
  office_share: { key: `share:${POST}`, type: 'office_share', ref: { post_id: POST } },
  run_against: {
    key: `office:${OFFICE_A}`,
    type: 'run_against',
    ref: { office_id: OFFICE_A, person_id: null },
  },
  sleeper_win: {
    key: `office:${OFFICE_A}`,
    type: 'sleeper_win',
    ref: { office_id: OFFICE_A, result_id: RESULT, sleeper: 'close' },
  },
  issue_spotlight: {
    key: 'spotlight:schools',
    type: 'issue_spotlight',
    ref: { issue_id: 'schools', scope: 'districts', office_ids: [OFFICE_A, OFFICE_B, OFFICE_C] },
  },
  deadline: {
    key: `deadline:${ELECTION}`,
    type: 'deadline',
    ref: { office_id: OFFICE_A, election_id: ELECTION, trigger: 'closing', pinned: true },
  },
  new_filing: {
    key: `candidacy:${CANDIDACY}`,
    type: 'new_filing',
    ref: { office_id: OFFICE_A, candidacy_id: CANDIDACY },
  },
  paid_offices: {
    key: 'paid:state',
    type: 'paid_offices',
    ref: { scope: 'state', office_ids: [OFFICE_A, OFFICE_B, OFFICE_C] },
  },
  results: {
    key: `result:${RESULT}`,
    type: 'results',
    ref: { office_id: OFFICE_A, result_id: RESULT },
  },
  nationwide_story: {
    key: 'story:school-board:2027',
    type: 'nationwide_story',
    ref: {
      office_type_id: 'school-board',
      election_year: 2027,
      states: ['CA', 'NC', 'TX'],
      office_ids: [OFFICE_A, OFFICE_B, OFFICE_C],
    },
  },
  suggested_follows: {
    key: 'suggestions',
    type: 'suggested_follows',
    ref: {
      targets: [
        { type: 'user', id: USER },
        { type: 'person', id: PERSON },
      ],
    },
  },
  set_location: { key: 'set_location', type: 'set_location', ref: {} },
  confirm_districts: { key: 'confirm_districts', type: 'confirm_districts', ref: {} },
};

function stored(type: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { ...STORED_BASE, ...STORED_ITEMS[type], ...overrides };
}

function event(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    snapshotId: SNAPSHOT,
    position: 0,
    itemKey: `post:${POST}`,
    event: 'impression',
    ...overrides,
  };
}

function discriminators(options: readonly { shape: { type: { value: unknown } } }[]): unknown[] {
  return options.map((option) => option.shape.type.value);
}

describe('feed shapes', () => {
  it('vocabularies', () => {
    expect(CARD_TYPES).toEqual([
      'post',
      'repost',
      'office_share',
      'run_against',
      'sleeper_win',
      'issue_spotlight',
      'deadline',
      'new_filing',
      'paid_offices',
      'results',
      'nationwide_story',
      'suggested_follows',
      'set_location',
      'confirm_districts',
    ]);
    expect(FEED_REASONS).toEqual([
      'follow',
      'district',
      'state',
      'issue',
      'deadline',
      'popular',
      'explore',
    ]);
    expect(FEED_EVENTS).toEqual([
      'impression',
      'dwell',
      'open',
      'like',
      'comment',
      'repost',
      'share',
      'follow',
      'bookmark',
      'run',
      'hide',
      'help',
    ]);
    expect(FEED_BATCH_EVENTS).toEqual(FEED_EVENTS.filter((name) => name !== 'hide'));
    expect(SUGGESTION_REASONS).toEqual([
      'co_follow',
      'declared_in_district',
      'posts_in_district',
      'candidate_in_district',
      'candidate_on_issue',
      'similar_office',
    ]);
    expect(CardTypeSchema.options).toEqual([...CARD_TYPES]);
  });

  it('FeedItem has a variant for each card type, and the share that is stored as a post', () => {
    const values = discriminators(FeedItemSchema.options);
    expect(values).toHaveLength(15);
    expect(new Set(values)).toEqual(new Set([...CARD_TYPES, 'share']));
    expect(CARD_TYPES).not.toContain('share');
    expect(CARD_TYPES).toHaveLength(14);
  });

  it('each FeedItem variant has the keys of FeedItem', () => {
    for (const option of FeedItemSchema.options) {
      const type = option.shape.type.value;
      expect(Object.keys(option.shape), type).toEqual([
        ...COMMON_KEYS,
        'type',
        ...(VARIANT_KEYS[type] ?? ['missing']),
      ]);
    }
  });

  it('an unknown type is refused', () => {
    expect(FeedItemSchema.safeParse({ ...COMMON, type: 'set_location' }).success).toBe(true);
    expect(FeedItemSchema.safeParse({ ...COMMON, type: 'poll' }).success).toBe(false);
  });

  it('feed items hold their counts', () => {
    const spotlight = {
      ...COMMON,
      key: 'spotlight:schools',
      type: 'issue_spotlight',
      issueId: 'schools',
      scope: 'districts',
      offices: [officeSummaryFixture, officeSummaryFixture, officeSummaryFixture],
    };
    expect(FeedItemSchema.safeParse(spotlight).success).toBe(true);
    expect(
      FeedItemSchema.safeParse({ ...spotlight, offices: [officeSummaryFixture] }).success,
    ).toBe(false);
    expect(FeedItemSchema.safeParse({ ...spotlight, position: 300 }).success).toBe(false);
    expect(FeedItemSchema.safeParse({ ...spotlight, key: 'spotlight:Schools' }).success).toBe(
      false,
    );
    const suggestion = {
      targetType: 'user',
      reason: 'co_follow',
      reasonLabelKey: 'feed:suggestion.coFollow',
      user: userSummaryFixture,
    };
    const module = { ...COMMON, key: 'suggestions', type: 'suggested_follows' };
    expect(FeedItemSchema.safeParse({ ...module, suggestions: [suggestion] }).success).toBe(true);
    expect(FeedItemSchema.safeParse({ ...module, suggestions: [] }).success).toBe(false);
    expect(
      FeedItemSchema.safeParse({ ...module, suggestions: Array(4).fill(suggestion) }).success,
    ).toBe(false);
  });

  it('FeedSnapshotItem parses each stored type', () => {
    expect(Object.keys(STORED_ITEMS).sort()).toEqual([...CARD_TYPES].sort());
    expect(new Set(discriminators(FeedSnapshotItemSchema.options))).toEqual(new Set(CARD_TYPES));
    for (const type of CARD_TYPES) {
      const item = stored(type);
      const result = FeedSnapshotItemSchema.safeParse(item);
      expect(result.success, type).toBe(true);
      expect(result.data, type).toEqual(item);
    }
    const elevenReposts = Array.from({ length: 11 }, (_, i) => uuidAt(i + 1));
    expect(
      FeedSnapshotItemSchema.safeParse(
        stored('repost', { ref: { post_id: POST, repost_ids: elevenReposts } }),
      ).success,
    ).toBe(false);
    expect(
      FeedSnapshotItemSchema.safeParse(stored('post', { ref: { post_id: POST, extra: 1 } }))
        .success,
    ).toBe(false);
    expect(
      FeedSnapshotItemSchema.safeParse(
        stored('deadline', { ref: { office_id: OFFICE_A, result_id: RESULT, sleeper: 'close' } }),
      ).success,
    ).toBe(false);
    expect(
      FeedSnapshotItemSchema.safeParse(stored('post', { features: { term_r: Number.NaN } }))
        .success,
    ).toBe(false);
    expect(
      FeedSnapshotItemSchema.safeParse(stored('post', { score: Number.POSITIVE_INFINITY })).success,
    ).toBe(false);
    expect(
      FeedSnapshotItemSchema.safeParse(stored('post', { features: { term_r: 0.7, explore: 0 } }))
        .success,
    ).toBe(true);
    expect(
      FeedSnapshotItemSchema.safeParse(stored('post', { reason_ref: { type: 'state', id: 'NC' } }))
        .success,
    ).toBe(true);
    expect(FeedSnapshotItemSchema.safeParse(stored('post', { reason_ref: null })).success).toBe(
      true,
    );
    expect(FeedSnapshotItemSchema.safeParse(stored('post', { extra: true })).success).toBe(false);
    expect(
      FeedSnapshotItemSchema.safeParse(
        stored('suggested_follows', {
          ref: { targets: [{ type: 'user', id: USER, reason: 'co_follow' }] },
        }),
      ).success,
    ).toBe(false);
  });

  it('FeedPage keys', () => {
    expect(Object.keys(FeedPageSchema.shape)).toEqual([
      'items',
      'nextCursor',
      'snapshotId',
      'snapshotCreatedAt',
      'endOfFeed',
    ]);
    const page = {
      items: [{ ...COMMON, type: 'set_location' }],
      nextCursor: null,
      snapshotId: SNAPSHOT,
      snapshotCreatedAt: '2027-01-15T10:00:00.000Z',
      endOfFeed: false,
    };
    expect(FeedPageSchema.parse(page)).toEqual(page);
  });

  it('SuggestionView variants', () => {
    const reasons = Object.fromEntries(
      SuggestionViewSchema.options.map((option) => [
        option.shape.targetType.value,
        option.shape.reason.options,
      ]),
    );
    expect(reasons).toEqual({
      user: ['co_follow', 'declared_in_district', 'posts_in_district'],
      person: ['candidate_in_district', 'candidate_on_issue'],
      office: ['similar_office'],
    });
    const user = {
      targetType: 'user',
      reason: 'co_follow',
      reasonLabelKey: 'feed:suggestion.coFollow',
      user: userSummaryFixture,
    };
    expect(SuggestionViewSchema.safeParse(user).success).toBe(true);
    expect(SuggestionViewSchema.safeParse({ ...user, reason: 'similar_office' }).success).toBe(
      false,
    );
    expect(
      SuggestionViewSchema.safeParse({
        targetType: 'person',
        reason: 'candidate_on_issue',
        reasonLabelKey: 'feed:suggestion.candidateOnIssue',
        person: personSummaryFixture,
      }).success,
    ).toBe(true);
    expect(
      SuggestionViewSchema.safeParse({
        targetType: 'office',
        reason: 'similar_office',
        reasonLabelKey: 'feed:suggestion.similarOffice',
        office: officeSummaryFixture,
      }).success,
    ).toBe(true);
  });

  it('event batches', () => {
    const hundred = Array.from({ length: 100 }, (_, i) => event({ position: i }));
    expect(
      RecordFeedEventsBodySchema.safeParse({ sessionId: SESSION, events: hundred }).success,
    ).toBe(true);
    expect(
      RecordFeedEventsBodySchema.safeParse({ sessionId: SESSION, events: [...hundred, event()] })
        .success,
    ).toBe(false);
    expect(RecordFeedEventsBodySchema.safeParse({ sessionId: SESSION, events: [] }).success).toBe(
      false,
    );
    const five = Array.from({ length: 5 }, (_, i) => event({ snapshotId: uuidAt(i + 1) }));
    expect(RecordFeedEventsBodySchema.safeParse({ sessionId: SESSION, events: five }).success).toBe(
      true,
    );
    const six = Array.from({ length: 6 }, (_, i) => event({ snapshotId: uuidAt(i + 1) }));
    const sixResult = RecordFeedEventsBodySchema.safeParse({ sessionId: SESSION, events: six });
    expect(sixResult.success).toBe(false);
    expect(sixResult.error?.issues.map((issue) => issue.path)).toEqual([['events']]);
    const one = (overrides: Record<string, unknown>) =>
      RecordFeedEventsBodySchema.safeParse({ sessionId: SESSION, events: [event(overrides)] });
    const dwellMissing = one({ event: 'dwell' });
    expect(dwellMissing.success).toBe(false);
    expect(dwellMissing.error?.issues.map((issue) => issue.path)).toEqual([['events', 0, 'value']]);
    expect(one({ event: 'dwell', value: null }).success).toBe(false);
    expect(one({ event: 'dwell', value: 4200 }).success).toBe(true);
    expect(one({ event: 'dwell', value: 600_001 }).success).toBe(false);
    expect(one({ event: 'hide' }).success).toBe(false);
    expect(one({ event: 'open', value: 5 }).success).toBe(false);
    expect(one({ event: 'open', value: null }).success).toBe(true);
    expect(one({ event: 'help' }).success).toBe(true);
    expect(one({ position: 300 }).success).toBe(false);
    expect(one({ position: 299 }).success).toBe(true);
    expect(one({ itemKey: 'post:abc' }).success).toBe(false);
    expect(one({ snapshotId: 'snapshot-a' }).success).toBe(false);
    const stripped = RecordFeedEventsBodySchema.parse({
      sessionId: SESSION,
      events: [event({ extra: 1 })],
      unknown: true,
    });
    expect(stripped).toEqual({ sessionId: SESSION, events: [event()] });
  });

  it('hide body', () => {
    const body = { snapshotId: SNAPSHOT, position: 4, itemKey: `post:${POST}` };
    expect(HideFeedItemBodySchema.parse({ ...body, extra: 1 })).toEqual(body);
    expect(HideFeedItemBodySchema.safeParse({ ...body, position: -1 }).success).toBe(false);
    expect(HideFeedItemBodySchema.safeParse({ ...body, position: 300 }).success).toBe(false);
    expect(HideFeedItemBodySchema.safeParse({ ...body, itemKey: 'paid:county' }).success).toBe(
      false,
    );
  });

  it('query defaults', () => {
    expect(GetFeedQuerySchema.parse({})).toEqual({ limit: 12 });
    expect(GetFeedQuerySchema.parse({ limit: '30', refresh: '1' })).toEqual({
      limit: 30,
      refresh: '1',
    });
    expect(GetFeedQuerySchema.safeParse({ limit: '31' }).success).toBe(false);
    expect(GetFeedQuerySchema.safeParse({ limit: '0' }).success).toBe(false);
    expect(GetFeedQuerySchema.safeParse({ refresh: '2' }).success).toBe(false);
    expect(GetFeedQuerySchema.safeParse({ cursor: 'A'.repeat(513) }).success).toBe(false);
    expect(ListSuggestionsQuerySchema.parse({})).toEqual({ limit: 3 });
    expect(ListSuggestionsQuerySchema.safeParse({ limit: '31' }).success).toBe(false);
  });

  it('item keys are bounded', () => {
    expect(ItemKeySchema.safeParse(`office:${OFFICE_A}`).success).toBe(true);
    expect(ItemKeySchema.safeParse(`story:${'a'.repeat(130)}:2027`).success).toBe(false);
  });
});
