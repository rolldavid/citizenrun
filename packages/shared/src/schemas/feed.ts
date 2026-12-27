import { z } from 'zod';
import { CARD_TYPES } from '../feed/card-types.ts';
import { FEED_CONSTANTS } from '../feed/constants.ts';
import { FEED_BATCH_EVENTS, FEED_EVENTS } from '../feed/events.ts';
import { ITEM_KEY_MAX, ITEM_KEY_PATTERN } from '../feed/item-key.ts';
import { FEED_REASONS } from '../feed/reasons.ts';
import { LIMITS } from '../policy/limits.ts';
import {
  CandidacyViewSchema,
  ElectionViewSchema,
  OfficeSummarySchema,
  PersonSummarySchema,
  ResultViewSchema,
} from './civic.ts';
import { pageSchema } from './common.ts';
import { PostViewSchema } from './posts.ts';
import { OfficeTypeSchema } from './reference.ts';
import { UserSummarySchema } from './users.ts';

// The shapes and request schemas of the `feed` area. The vocabularies' types are defined once, in
// `feed/`; this file holds their schemas.

export const FEED_PAGE_LIMIT_MAX = 30; // E-FEED-01
export const FEED_EVENT_SNAPSHOTS_MAX = 5; // E-FEED-02
export const FEED_DWELL_MAX_MS = 600_000; // E-FEED-02
export const SUGGESTIONS_LIMIT_MAX = 30; // E-FEED-04
export const SUGGESTIONS_LIMIT_DEFAULT = 3; // E-FEED-04
const FEED_CURSOR_MAX = 512; // L-cursor
const REPOSTS_SHOWN_MAX = 3; // FeedItem: reposts holds at most 3
const STORED_REPOST_IDS_MAX = 10; // FeedSnapshotItem: up to 10 repost ids
const SUGGESTED_TARGETS_MAX = FEED_CONSTANTS.sources.suggestionsCap;

/** A feed card type (CardType). */
export const CardTypeSchema = z.enum(CARD_TYPES).meta({ id: 'CardType' });

/** A feed reason code (FeedReason). */
export const FeedReasonSchema = z.enum(FEED_REASONS).meta({ id: 'FeedReason' });

/** A feed event name (FeedEventName). */
export const FeedEventNameSchema = z.enum(FEED_EVENTS).meta({ id: 'FeedEventName' });

/** The scope of a carousel: the viewer's districts, their state or the nation. */
export const CarouselScopeSchema = z
  .enum(['districts', 'state', 'nation'])
  .meta({ id: 'CarouselScope' });

export type CarouselScope = z.infer<typeof CarouselScopeSchema>;

/** Why a target is suggested, in the order of `suggestions_reason_check`. */
export const SUGGESTION_REASONS = [
  'co_follow',
  'declared_in_district',
  'posts_in_district',
  'candidate_in_district',
  'candidate_on_issue',
  'similar_office',
] as const;

/** A suggestion reason (SuggestionReason). */
export const SuggestionReasonSchema = z.enum(SUGGESTION_REASONS).meta({ id: 'SuggestionReason' });

export type SuggestionReason = z.infer<typeof SuggestionReasonSchema>;

/** A feed item key (L-item-key). */
export const ItemKeySchema = z.string().max(ITEM_KEY_MAX).regex(ITEM_KEY_PATTERN);

const PositionSchema = z
  .number()
  .int()
  .min(0)
  .max(FEED_CONSTANTS.snapshotMaxItems - 1);
const StateCodeSchema = z.string().regex(/^[A-Z]{2}$/);
const SleeperSchema = z.enum(['uncontested', 'close']);
const DeadlineTriggerSchema = z.enum(['closing', 'opened']);
const CarouselOfficesSchema = z
  .array(OfficeSummarySchema)
  .min(FEED_CONSTANTS.carouselMinOffices)
  .max(FEED_CONSTANTS.carouselMaxOffices);

/** "Why am I seeing this?": the reason code, its label key and the label's interpolation values. */
export const FeedReasonViewSchema = z
  .object({
    code: FeedReasonSchema,
    labelKey: z.string(),
    params: z.object({
      name: z.string().nullable(),
      office: z.string().nullable(),
      place: z.string().nullable(),
      state: z.string().nullable(),
      issue: z.string().nullable(),
    }),
  })
  .meta({ id: 'FeedReasonView' });

export type FeedReasonView = z.infer<typeof FeedReasonViewSchema>;

/** One repost collapsed into a repost item: its id, the reposter, the caption and the time. */
export const RepostEntrySchema = z
  .object({
    id: z.uuid(),
    author: UserSummarySchema,
    note: z.string().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'RepostEntry' });

export type RepostEntry = z.infer<typeof RepostEntrySchema>;

/** A suggested user, person or office, with the reason and its label key. */
export const SuggestionViewSchema = z
  .discriminatedUnion('targetType', [
    z.object({
      targetType: z.literal('user'),
      reason: SuggestionReasonSchema.extract([
        'co_follow',
        'declared_in_district',
        'posts_in_district',
      ]),
      reasonLabelKey: z.string(),
      user: UserSummarySchema,
    }),
    z.object({
      targetType: z.literal('person'),
      reason: SuggestionReasonSchema.extract(['candidate_in_district', 'candidate_on_issue']),
      reasonLabelKey: z.string(),
      person: PersonSummarySchema,
    }),
    z.object({
      targetType: z.literal('office'),
      reason: SuggestionReasonSchema.extract(['similar_office']),
      reasonLabelKey: z.string(),
      office: OfficeSummarySchema,
    }),
  ])
  .meta({ id: 'SuggestionView' });

export type SuggestionView = z.infer<typeof SuggestionViewSchema>;

// FeedItemCommon: the six keys every feed item carries.
const FEED_ITEM_COMMON = {
  id: z.string(),
  key: ItemKeySchema,
  position: PositionSchema,
  snapshotId: z.uuid(),
  reason: FeedReasonViewSchema,
  explore: z.boolean(),
};

/** One item of a feed page, by card type. */
export const FeedItemSchema = z
  .discriminatedUnion('type', [
    z.object({ ...FEED_ITEM_COMMON, type: z.literal('post'), post: PostViewSchema }),
    z.object({
      ...FEED_ITEM_COMMON,
      type: z.literal('repost'),
      original: PostViewSchema,
      reposts: z.array(RepostEntrySchema).max(REPOSTS_SHOWN_MAX),
      repostCount: z.number().int().min(0),
    }),
    z.object({ ...FEED_ITEM_COMMON, type: z.literal('office_share'), post: PostViewSchema }),
    // Any other shared thing (D-1160); a client that does not know it drops the item.
    z.object({ ...FEED_ITEM_COMMON, type: z.literal('share'), post: PostViewSchema }),
    z.object({
      ...FEED_ITEM_COMMON,
      type: z.literal('run_against'),
      office: OfficeSummarySchema,
      featuredPerson: PersonSummarySchema.nullable(),
      lastResult: ResultViewSchema.nullable(),
    }),
    z.object({
      ...FEED_ITEM_COMMON,
      type: z.literal('sleeper_win'),
      office: OfficeSummarySchema,
      sleeper: SleeperSchema,
      result: ResultViewSchema,
    }),
    z.object({
      ...FEED_ITEM_COMMON,
      type: z.literal('issue_spotlight'),
      issueId: z.string(),
      scope: CarouselScopeSchema,
      offices: CarouselOfficesSchema,
    }),
    z.object({
      ...FEED_ITEM_COMMON,
      type: z.literal('deadline'),
      office: OfficeSummarySchema,
      election: ElectionViewSchema,
      trigger: DeadlineTriggerSchema,
      pinned: z.boolean(),
    }),
    z.object({
      ...FEED_ITEM_COMMON,
      type: z.literal('new_filing'),
      office: OfficeSummarySchema,
      candidacy: CandidacyViewSchema,
      filedCount: z.number().int().min(0).nullable(),
    }),
    z.object({
      ...FEED_ITEM_COMMON,
      type: z.literal('paid_offices'),
      scope: CarouselScopeSchema,
      thresholdCents: z.number().int(),
      offices: CarouselOfficesSchema,
    }),
    z.object({
      ...FEED_ITEM_COMMON,
      type: z.literal('results'),
      office: OfficeSummarySchema,
      result: ResultViewSchema,
    }),
    z.object({
      ...FEED_ITEM_COMMON,
      type: z.literal('nationwide_story'),
      officeType: OfficeTypeSchema,
      electionYear: z.number().int(),
      states: z.array(StateCodeSchema).min(FEED_CONSTANTS.sources.storyMinStates),
      offices: z.array(OfficeSummarySchema).min(1).max(FEED_CONSTANTS.carouselMaxOffices),
      seatsUp: z.number().int().min(0).nullable(),
      unfiledSeats: z.number().int().min(0).nullable(),
    }),
    z.object({
      ...FEED_ITEM_COMMON,
      type: z.literal('suggested_follows'),
      suggestions: z.array(SuggestionViewSchema).min(1).max(SUGGESTED_TARGETS_MAX),
    }),
    z.object({ ...FEED_ITEM_COMMON, type: z.literal('set_location') }),
    z.object({ ...FEED_ITEM_COMMON, type: z.literal('confirm_districts') }),
  ])
  .meta({ id: 'FeedItem' });

export type FeedItem = z.infer<typeof FeedItemSchema>;

/** A page of the feed: items from one snapshot, the cursor to the next page and the snapshot's time. */
export const FeedPageSchema = z
  .object({
    items: z.array(FeedItemSchema),
    nextCursor: z.string().nullable(),
    snapshotId: z.uuid(),
    snapshotCreatedAt: z.iso.datetime(),
    endOfFeed: z.boolean(),
  })
  .meta({ id: 'FeedPage' });

export type FeedPage = z.infer<typeof FeedPageSchema>;

// The stored item's ref objects: the ids the item needs and nothing else (FeedSnapshotItem).
const officeIds = (min: number, max: number) => z.array(z.uuid()).min(min).max(max);
const CarouselOfficeIdsSchema = officeIds(
  FEED_CONSTANTS.carouselMinOffices,
  FEED_CONSTANTS.carouselMaxOffices,
);

const PostRefSchema = z.object({ post_id: z.uuid() }).strict();
const RepostRefSchema = z
  .object({ post_id: z.uuid(), repost_ids: z.array(z.uuid()).min(1).max(STORED_REPOST_IDS_MAX) })
  .strict();
const RunAgainstRefSchema = z
  .object({ office_id: z.uuid(), person_id: z.uuid().nullable() })
  .strict();
const SleeperWinRefSchema = z
  .object({ office_id: z.uuid(), result_id: z.uuid(), sleeper: SleeperSchema })
  .strict();
const IssueSpotlightRefSchema = z
  .object({ issue_id: z.string(), scope: CarouselScopeSchema, office_ids: CarouselOfficeIdsSchema })
  .strict();
const DeadlineRefSchema = z
  .object({
    office_id: z.uuid(),
    election_id: z.uuid(),
    trigger: DeadlineTriggerSchema,
    pinned: z.boolean(),
  })
  .strict();
const NewFilingRefSchema = z.object({ office_id: z.uuid(), candidacy_id: z.uuid() }).strict();
const PaidOfficesRefSchema = z
  .object({ scope: CarouselScopeSchema, office_ids: CarouselOfficeIdsSchema })
  .strict();
const ResultsRefSchema = z.object({ office_id: z.uuid(), result_id: z.uuid() }).strict();
const NationwideStoryRefSchema = z
  .object({
    office_type_id: z.string(),
    election_year: z.number().int(),
    states: z.array(StateCodeSchema).min(FEED_CONSTANTS.sources.storyMinStates),
    office_ids: officeIds(1, FEED_CONSTANTS.carouselMaxOffices),
  })
  .strict();
const SuggestedFollowsRefSchema = z
  .object({
    targets: z
      .array(z.object({ type: z.enum(['user', 'person', 'office']), id: z.uuid() }).strict())
      .min(1)
      .max(SUGGESTED_TARGETS_MAX),
  })
  .strict();
const EmptyRefSchema = z.object({}).strict();

/** The ids a stored feed item needs, by card type. */
export const SnapshotRefSchema = z
  .union([
    PostRefSchema,
    RepostRefSchema,
    RunAgainstRefSchema,
    SleeperWinRefSchema,
    IssueSpotlightRefSchema,
    DeadlineRefSchema,
    NewFilingRefSchema,
    PaidOfficesRefSchema,
    ResultsRefSchema,
    NationwideStoryRefSchema,
    SuggestedFollowsRefSchema,
    EmptyRefSchema,
  ])
  .meta({ id: 'SnapshotRef' });

export type SnapshotRef = z.infer<typeof SnapshotRefSchema>;

// The keys every stored item carries besides `type` and `ref`.
const STORED_KEY = { key: ItemKeySchema };
const STORED_REASON = {
  reason: FeedReasonSchema,
  reason_ref: z
    .object({
      type: z.enum(['user', 'person', 'office', 'district', 'state', 'issue']),
      id: z.string().min(1).max(64),
    })
    .strict()
    .nullable(),
  explore: z.boolean(),
  issue_id: z.string().nullable(),
  office_type_id: z.string().nullable(),
};
// z.number() refuses NaN and infinities, which a stored score or feature never holds.
const STORED_SCORE = {
  score: z.number(),
  features: z.record(z.string(), z.number()).nullable(),
};

/** One stored element of `feed_snapshots.items`, with the ref its card type needs (D-424). */
export const FeedSnapshotItemSchema = z
  .discriminatedUnion('type', [
    z
      .object({
        ...STORED_KEY,
        type: z.literal('post'),
        ...STORED_REASON,
        ref: PostRefSchema,
        ...STORED_SCORE,
      })
      .strict(),
    z
      .object({
        ...STORED_KEY,
        type: z.literal('repost'),
        ...STORED_REASON,
        ref: RepostRefSchema,
        ...STORED_SCORE,
      })
      .strict(),
    z
      .object({
        ...STORED_KEY,
        type: z.literal('office_share'),
        ...STORED_REASON,
        ref: PostRefSchema,
        ...STORED_SCORE,
      })
      .strict(),
    z
      .object({
        ...STORED_KEY,
        type: z.literal('run_against'),
        ...STORED_REASON,
        ref: RunAgainstRefSchema,
        ...STORED_SCORE,
      })
      .strict(),
    z
      .object({
        ...STORED_KEY,
        type: z.literal('sleeper_win'),
        ...STORED_REASON,
        ref: SleeperWinRefSchema,
        ...STORED_SCORE,
      })
      .strict(),
    z
      .object({
        ...STORED_KEY,
        type: z.literal('issue_spotlight'),
        ...STORED_REASON,
        ref: IssueSpotlightRefSchema,
        ...STORED_SCORE,
      })
      .strict(),
    z
      .object({
        ...STORED_KEY,
        type: z.literal('deadline'),
        ...STORED_REASON,
        ref: DeadlineRefSchema,
        ...STORED_SCORE,
      })
      .strict(),
    z
      .object({
        ...STORED_KEY,
        type: z.literal('new_filing'),
        ...STORED_REASON,
        ref: NewFilingRefSchema,
        ...STORED_SCORE,
      })
      .strict(),
    z
      .object({
        ...STORED_KEY,
        type: z.literal('paid_offices'),
        ...STORED_REASON,
        ref: PaidOfficesRefSchema,
        ...STORED_SCORE,
      })
      .strict(),
    z
      .object({
        ...STORED_KEY,
        type: z.literal('results'),
        ...STORED_REASON,
        ref: ResultsRefSchema,
        ...STORED_SCORE,
      })
      .strict(),
    z
      .object({
        ...STORED_KEY,
        type: z.literal('nationwide_story'),
        ...STORED_REASON,
        ref: NationwideStoryRefSchema,
        ...STORED_SCORE,
      })
      .strict(),
    z
      .object({
        ...STORED_KEY,
        type: z.literal('suggested_follows'),
        ...STORED_REASON,
        ref: SuggestedFollowsRefSchema,
        ...STORED_SCORE,
      })
      .strict(),
    z
      .object({
        ...STORED_KEY,
        type: z.literal('set_location'),
        ...STORED_REASON,
        ref: EmptyRefSchema,
        ...STORED_SCORE,
      })
      .strict(),
    z
      .object({
        ...STORED_KEY,
        type: z.literal('confirm_districts'),
        ...STORED_REASON,
        ref: EmptyRefSchema,
        ...STORED_SCORE,
      })
      .strict(),
  ])
  .meta({ id: 'FeedSnapshotItem' });

export type FeedSnapshotItem = z.infer<typeof FeedSnapshotItemSchema>;

/** The query of `GET /v1/feed` (E-FEED-01). */
export const GetFeedQuerySchema = z
  .object({
    cursor: z.string().max(FEED_CURSOR_MAX).optional(),
    limit: z.coerce.number().int().min(1).max(FEED_PAGE_LIMIT_MAX).default(FEED_CONSTANTS.pageSize),
    refresh: z.literal('1').optional(),
  })
  .meta({ id: 'GetFeedQuery' });

export type GetFeedQuery = z.infer<typeof GetFeedQuerySchema>;

/** The answer of `GET /v1/feed` (E-FEED-01). */
export const GetFeedResponseSchema = FeedPageSchema;

export type GetFeedResponse = FeedPage;

// The three keys that name one item of one snapshot (E-FEED-02, E-FEED-03).
const FEED_ITEM_REF = {
  snapshotId: z.uuid(),
  position: PositionSchema,
  itemKey: ItemKeySchema,
};

/** One event of a batch: dwell carries its milliseconds in value; every other event sends none. */
export const FeedEventInputSchema = z
  .object({
    ...FEED_ITEM_REF,
    event: z.enum(FEED_BATCH_EVENTS),
    value: z.number().int().min(0).max(FEED_DWELL_MAX_MS).nullable().optional(),
  })
  .superRefine((input, ctx) => {
    const hasValue = input.value !== undefined && input.value !== null;
    if (input.event === 'dwell' && !hasValue) {
      ctx.addIssue({
        code: 'custom',
        path: ['value'],
        params: { code: 'required' },
        message: 'A dwell event carries its milliseconds.',
      });
    } else if (input.event !== 'dwell' && hasValue) {
      ctx.addIssue({
        code: 'custom',
        path: ['value'],
        params: { code: 'not_allowed' },
        message: 'Only a dwell event carries a value.',
      });
    }
  })
  .meta({ id: 'FeedEventInput' });

export type FeedEventInput = z.infer<typeof FeedEventInputSchema>;

/** The body of `POST /v1/feed/events` (E-FEED-02): 1 to 100 events naming at most five snapshots. */
export const RecordFeedEventsBodySchema = z
  .object({
    sessionId: z.uuid(),
    events: z.array(FeedEventInputSchema).min(1).max(LIMITS.feedEventsPerBatch),
  })
  .superRefine((body, ctx) => {
    const snapshots = new Set(body.events.map((event) => event.snapshotId));
    if (snapshots.size > FEED_EVENT_SNAPSHOTS_MAX) {
      ctx.addIssue({
        code: 'custom',
        path: ['events'],
        params: { code: 'too_many' },
        message: 'A batch names at most five snapshots.',
      });
    }
  })
  .meta({ id: 'RecordFeedEventsBody' });

export type RecordFeedEventsBody = z.infer<typeof RecordFeedEventsBodySchema>;

/** The answer of `POST /v1/feed/events` (E-FEED-02): events stored and events dropped. */
export const RecordFeedEventsResponseSchema = z
  .object({ accepted: z.number().int().min(0), dropped: z.number().int().min(0) })
  .meta({ id: 'RecordFeedEventsResponse' });

export type RecordFeedEventsResponse = z.infer<typeof RecordFeedEventsResponseSchema>;

/** The body of `POST /v1/feed/hide` (E-FEED-03): the item, as one event names it. */
export const HideFeedItemBodySchema = z.object(FEED_ITEM_REF).meta({ id: 'HideFeedItemBody' });

export type HideFeedItemBody = z.infer<typeof HideFeedItemBodySchema>;

/** The query of `GET /v1/suggestions` (E-FEED-04). */
export const ListSuggestionsQuerySchema = z
  .object({
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(SUGGESTIONS_LIMIT_MAX)
      .default(SUGGESTIONS_LIMIT_DEFAULT),
  })
  .meta({ id: 'ListSuggestionsQuery' });

export type ListSuggestionsQuery = z.infer<typeof ListSuggestionsQuerySchema>;

/** The answer of `GET /v1/suggestions` (E-FEED-04): a top list, never paged. */
export const ListSuggestionsResponseSchema = pageSchema(SuggestionViewSchema, 'SuggestionViewPage');

export type ListSuggestionsResponse = z.infer<typeof ListSuggestionsResponseSchema>;
