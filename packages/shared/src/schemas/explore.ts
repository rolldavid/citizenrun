import { z } from 'zod';
import { LevelSchema } from '../bundle/common.ts';
import { ISSUE_IDS, isIssueId } from '../design/issues.ts';
import { SEARCH_MAX_QUERY_CHARS } from '../search/normalize.ts';
import type { IssueId } from '../design/issues.ts';
import {
  CandidacyViewSchema,
  JurisdictionKindSchema,
  OfficeSortSchema,
  OfficeSummarySchema,
} from './civic.ts';
import type { JurisdictionKind, Level, OfficeSort } from './civic.ts';
import { pageSchema } from './common.ts';
import { ZipCodeSchema } from './geo.ts';
import { PostViewSchema } from './posts.ts';

// The request schemas of the `explore` area. In a query string a list is one comma-separated
// parameter and a boolean is `true` or `false`; unknown parameters are dropped. The JSON body of
// `POST /v1/offices/query` is built from the same element schemas, so both forms admit the same
// values (PB-30).

const BooleanText = z.enum(['true', 'false']);

// The element schemas and bounds of the office list query (E-EXP-01, E-EXP-02).
const OfficeListScopeSchema = z.enum(['mine', 'state', 'nation']);
const StateCodeSchema = z.string().regex(/^[A-Z]{2}$/);
const ListNameSchema = z.string().trim().min(1).max(100);
const OfficeListCursorTextSchema = z.string().max(512);
const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
/** Every issue: a person may like them all, and an app may ask for the offices of what they like. */
const ISSUES_MAX = ISSUE_IDS.length;
const LEVELS_MAX = 5;
const OFFICE_TYPES_MAX = 10;
const JURISDICTION_KINDS_MAX = 8;
const MIN_PAY_MAX_CENTS = 100_000_000;
const MAX_HOURS_MAX = 80;
const DEADLINE_WITHIN_MAX_DAYS = 365;
const VOTE_WITHIN_MAX_DAYS = 365;
const SCORE_MAX = 100;
const OFFICE_LIST_LIMIT_MAX = 50;
const OFFICE_LIST_LIMIT_DEFAULT = 20;

/** One issue id of the reference list. */
const IssueIdSchema = z
  .string()
  .regex(SLUG_PATTERN)
  .refine(isIssueId, {
    params: { code: 'invalid_value' },
    message: 'An issue is not known.',
  });

/** A comma list of 1 to `max` values, each one of `values` (lower snake_case words only). */
function commaListOf(values: readonly string[], max: number) {
  const one = `(${values.join('|')})`;
  return z.string().regex(new RegExp(`^${one}(,${one}){0,${String(max - 1)}}$`));
}

/** The query of `GET /v1/offices` (E-EXP-01): the filters and sorts of the office list. */
export const ListOfficesQuerySchema = z
  .object({
    scope: OfficeListScopeSchema.optional(),
    state: StateCodeSchema.optional(),
    district: z.uuid().optional(),
    includeContained: BooleanText.optional(),
    /** Every office whose district covers some or all of this county, city, township or state (D-1087). */
    place: z.uuid().optional(),
    jurisdiction: z.uuid().optional(),
    issue: z
      .string()
      .regex(
        new RegExp(
          `^[a-z0-9]+(-[a-z0-9]+)*(,[a-z0-9]+(-[a-z0-9]+)*){0,${String(ISSUES_MAX - 1)}}$`,
        ),
      )
      .refine((list) => list.split(',').every(isIssueId), {
        params: { code: 'invalid_value' },
        message: 'An issue is not known.',
      })
      .optional(),
    level: commaListOf(LevelSchema.options, LEVELS_MAX).optional(),
    officeType: z
      .string()
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*(,[a-z0-9]+(-[a-z0-9]+)*){0,9}$/)
      .optional(),
    jurisdictionKind: commaListOf(
      JurisdictionKindSchema.options,
      JURISDICTION_KINDS_MAX,
    ).optional(),
    minPay: z.coerce.number().int().min(0).max(MIN_PAY_MAX_CENTS).optional(),
    fitsDayJob: BooleanText.optional(),
    maxHours: z.coerce.number().int().min(1).max(MAX_HOURS_MAX).optional(),
    deadlineWithin: z.coerce.number().int().min(1).max(DEADLINE_WITHIN_MAX_DAYS).optional(),
    minImpact: z.coerce.number().int().min(0).max(SCORE_MAX).optional(),
    minEase: z.coerce.number().int().min(0).max(SCORE_MAX).optional(),
    /** Only offices whose seat up next a source says is vacant (`OfficeSummary.openSeat` 'vacant'). */
    openSeat: BooleanText.optional(),
    /** Only offices whose next vote (`OfficeSummary.nextVote`) is today or within this many days. */
    voteWithin: z.coerce.number().int().min(1).max(VOTE_WITHIN_MAX_DAYS).optional(),
    q: ListNameSchema.optional(),
    sort: OfficeSortSchema.default('opportunity'),
    cursor: OfficeListCursorTextSchema.optional(),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(OFFICE_LIST_LIMIT_MAX)
      .default(OFFICE_LIST_LIMIT_DEFAULT),
  })
  .meta({ id: 'ListOfficesQuery' });

export type ListOfficesQuery = z.infer<typeof ListOfficesQuerySchema>;

/** The query of `GET /v1/map/places/{districtId}`: the office list's filters, without its area, sort and page. */
export const MapPlaceQuerySchema = ListOfficesQuerySchema.pick({
  issue: true,
  level: true,
  officeType: true,
  jurisdictionKind: true,
  minPay: true,
  fitsDayJob: true,
  maxHours: true,
  deadlineWithin: true,
  minImpact: true,
  minEase: true,
  openSeat: true,
  voteWithin: true,
}).meta({ id: 'MapPlaceQuery' });

export type MapPlaceQuery = z.infer<typeof MapPlaceQuerySchema>;

/** The office list query in its parsed form: lists as arrays, booleans as booleans. */
export type OfficeListQuery = {
  scope?: 'mine' | 'state' | 'nation';
  state?: string;
  district?: string;
  /** Read only with `district`; true unless the query says `false`. */
  includeContained: boolean;
  /** A place whose residents' offices are listed. */
  place?: string;
  jurisdiction?: string;
  issue?: IssueId[];
  level?: Level[];
  officeType?: string[];
  jurisdictionKind?: JurisdictionKind[];
  minPay?: number;
  /** `false` is no filter. */
  fitsDayJob?: boolean;
  maxHours?: number;
  deadlineWithin?: number;
  /** The viewer's Impact at least this (L-office-list step 4). */
  minImpact?: number;
  /** `ease` at least this. */
  minEase?: number;
  /** Only offices whose seat up next is known to be open; `false` is no filter. */
  openSeat?: boolean;
  /** Only offices whose next vote is at most this many days away. */
  voteWithin?: number;
  q?: string;
  sort: OfficeSort;
  cursor?: string;
  limit: number;
};

function splitOf<T extends string>(
  list: string | undefined,
  isMember: (value: string) => value is T,
): T[] | undefined {
  return list === undefined ? undefined : list.split(',').filter(isMember);
}

function isLevel(value: string): value is Level {
  return LevelSchema.safeParse(value).success;
}

function isJurisdictionKind(value: string): value is JurisdictionKind {
  return JurisdictionKindSchema.safeParse(value).success;
}

function isText(value: string): value is string {
  return value.length > 0;
}

/** Splits the comma lists and maps `'true'` and `'false'` of a validated query (pure). */
export function parseOfficeListQuery(raw: ListOfficesQuery): OfficeListQuery {
  const issue = splitOf(raw.issue, isIssueId);
  const level = splitOf(raw.level, isLevel);
  const officeType = splitOf(raw.officeType, isText);
  const jurisdictionKind = splitOf(raw.jurisdictionKind, isJurisdictionKind);
  return {
    ...(raw.scope === undefined ? {} : { scope: raw.scope }),
    ...(raw.state === undefined ? {} : { state: raw.state }),
    ...(raw.district === undefined ? {} : { district: raw.district }),
    includeContained: raw.includeContained !== 'false',
    ...(raw.place === undefined ? {} : { place: raw.place }),
    ...(raw.jurisdiction === undefined ? {} : { jurisdiction: raw.jurisdiction }),
    ...(issue === undefined ? {} : { issue }),
    ...(level === undefined ? {} : { level }),
    ...(officeType === undefined ? {} : { officeType }),
    ...(jurisdictionKind === undefined ? {} : { jurisdictionKind }),
    ...(raw.minPay === undefined ? {} : { minPay: raw.minPay }),
    ...(raw.fitsDayJob === undefined ? {} : { fitsDayJob: raw.fitsDayJob === 'true' }),
    ...(raw.maxHours === undefined ? {} : { maxHours: raw.maxHours }),
    ...(raw.deadlineWithin === undefined ? {} : { deadlineWithin: raw.deadlineWithin }),
    ...(raw.minImpact === undefined ? {} : { minImpact: raw.minImpact }),
    ...(raw.minEase === undefined ? {} : { minEase: raw.minEase }),
    ...(raw.openSeat === undefined ? {} : { openSeat: raw.openSeat === 'true' }),
    ...(raw.voteWithin === undefined ? {} : { voteWithin: raw.voteWithin }),
    ...(raw.q === undefined ? {} : { q: raw.q }),
    sort: raw.sort,
    ...(raw.cursor === undefined ? {} : { cursor: raw.cursor }),
    limit: raw.limit,
  };
}

export const NEAR_RADIUS_KM_DEFAULT = 25; // PB-31
export const NEAR_RADIUS_KM_MIN = 1; // PB-31
export const NEAR_RADIUS_KM_MAX = 200; // PB-31
export const BBOX_MAX_WIDTH_DEG = 12; // PB-31
export const BBOX_MAX_HEIGHT_DEG = 8; // PB-31
export const OFFICE_QUERY_BODY_MAX_BYTES = 4096; // E-EXP-02

/** A point and a radius of `POST /v1/offices/query` (E-EXP-02); it travels only in the body. */
export const NearFilterSchema = z
  .object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    radiusKm: z
      .number()
      .min(NEAR_RADIUS_KM_MIN)
      .max(NEAR_RADIUS_KM_MAX)
      .default(NEAR_RADIUS_KM_DEFAULT),
  })
  .meta({ id: 'NearFilter' });

export type NearFilter = z.infer<typeof NearFilterSchema>;

/**
 * A box of `POST /v1/offices/query` (E-EXP-02). `west > east` is a box across the antimeridian
 * (PB-09). Its size is not a schema rule: a box over 12 by 8 degrees answers 422 `area_too_large`.
 */
export const BboxFilterSchema = z
  .object({
    west: z.number().min(-180).max(180),
    south: z.number().min(-90).max(90),
    east: z.number().min(-180).max(180),
    north: z.number().min(-90).max(90),
  })
  .superRefine((box, ctx) => {
    if (box.south >= box.north) {
      ctx.addIssue({
        code: 'custom',
        path: ['north'],
        params: { code: 'out_of_range' },
        message: 'The north edge must be above the south edge.',
      });
    }
    if (box.west === box.east) {
      ctx.addIssue({
        code: 'custom',
        path: ['east'],
        params: { code: 'out_of_range' },
        message: 'The east edge must differ from the west edge.',
      });
    }
  })
  .meta({ id: 'BboxFilter' });

export type BboxFilter = z.infer<typeof BboxFilterSchema>;

/**
 * The body of `POST /v1/offices/query` (E-EXP-02): every field of the office list query as JSON
 * (lists are arrays, booleans and numbers are themselves), with `near` and `bbox`.
 */
export const QueryOfficesBodySchema = z
  .object({
    scope: OfficeListScopeSchema.optional(),
    state: StateCodeSchema.optional(),
    district: z.uuid().optional(),
    includeContained: z.boolean().default(true),
    jurisdiction: z.uuid().optional(),
    issue: z.array(IssueIdSchema).min(1).max(ISSUES_MAX).optional(),
    level: z.array(LevelSchema).min(1).max(LEVELS_MAX).optional(),
    officeType: z.array(z.string().regex(SLUG_PATTERN)).min(1).max(OFFICE_TYPES_MAX).optional(),
    jurisdictionKind: z.array(JurisdictionKindSchema).min(1).max(JURISDICTION_KINDS_MAX).optional(),
    minPay: z.number().int().min(0).max(MIN_PAY_MAX_CENTS).optional(),
    fitsDayJob: z.boolean().optional(),
    maxHours: z.number().int().min(1).max(MAX_HOURS_MAX).optional(),
    deadlineWithin: z.number().int().min(1).max(DEADLINE_WITHIN_MAX_DAYS).optional(),
    minImpact: z.number().int().min(0).max(SCORE_MAX).optional(),
    minEase: z.number().int().min(0).max(SCORE_MAX).optional(),
    openSeat: z.boolean().optional(),
    voteWithin: z.number().int().min(1).max(VOTE_WITHIN_MAX_DAYS).optional(),
    q: ListNameSchema.optional(),
    sort: OfficeSortSchema.default('opportunity'),
    cursor: OfficeListCursorTextSchema.optional(),
    limit: z.number().int().min(1).max(OFFICE_LIST_LIMIT_MAX).default(OFFICE_LIST_LIMIT_DEFAULT),
    near: NearFilterSchema.optional(),
    bbox: BboxFilterSchema.optional(),
    /** The districts at the centre of this ZIP code stand in for the viewer's own (D-1088). */
    zip: ZipCodeSchema.optional(),
  })
  .meta({ id: 'QueryOfficesBody' });

export type QueryOfficesBody = z.infer<typeof QueryOfficesBodySchema>;

/** A validated body of E-EXP-02 as the office list query, with its `near`, `bbox` and `zip` apart (pure). */
export function officeListQueryOfBody(body: QueryOfficesBody): {
  query: OfficeListQuery;
  near: NearFilter | null;
  bbox: BboxFilter | null;
  zip: string | null;
} {
  const query: OfficeListQuery = {
    ...(body.scope === undefined ? {} : { scope: body.scope }),
    ...(body.state === undefined ? {} : { state: body.state }),
    ...(body.district === undefined ? {} : { district: body.district }),
    includeContained: body.includeContained,
    ...(body.jurisdiction === undefined ? {} : { jurisdiction: body.jurisdiction }),
    ...(body.issue === undefined ? {} : { issue: body.issue.filter(isIssueId) }),
    ...(body.level === undefined ? {} : { level: body.level }),
    ...(body.officeType === undefined ? {} : { officeType: body.officeType }),
    ...(body.jurisdictionKind === undefined ? {} : { jurisdictionKind: body.jurisdictionKind }),
    ...(body.minPay === undefined ? {} : { minPay: body.minPay }),
    ...(body.fitsDayJob === undefined ? {} : { fitsDayJob: body.fitsDayJob }),
    ...(body.maxHours === undefined ? {} : { maxHours: body.maxHours }),
    ...(body.deadlineWithin === undefined ? {} : { deadlineWithin: body.deadlineWithin }),
    ...(body.minImpact === undefined ? {} : { minImpact: body.minImpact }),
    ...(body.minEase === undefined ? {} : { minEase: body.minEase }),
    ...(body.openSeat === undefined ? {} : { openSeat: body.openSeat }),
    ...(body.voteWithin === undefined ? {} : { voteWithin: body.voteWithin }),
    ...(body.q === undefined ? {} : { q: body.q }),
    sort: body.sort,
    ...(body.cursor === undefined ? {} : { cursor: body.cursor }),
    limit: body.limit,
  };
  return { query, near: body.near ?? null, bbox: body.bbox ?? null, zip: body.zip ?? null };
}

export const EXPLORE_QUERY_LIMIT_MAX = 48; // E-EXP-03
export const EXPLORE_QUERY_LIMIT_DEFAULT = 24; // E-EXP-03
const EXPLORE_CURSOR_MAX_CHARS = 1024; // E-EXP-03

/** The query of `GET /v1/explore` (E-EXP-03). `state` is allowed only with `scope=state`. */
export const ListExploreQuerySchema = z
  .object({
    issue: IssueIdSchema.optional(),
    /**
     * `true`: no issue filters the grid, whatever the viewer likes; their likes only order its first
     * offices. Not with `issue`. Left out, the grid holds the viewer's own issues, as older apps expect.
     */
    allIssues: BooleanText.optional(),
    scope: OfficeListScopeSchema.optional(),
    state: StateCodeSchema.optional(),
    cursor: z.string().max(EXPLORE_CURSOR_MAX_CHARS).optional(),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(EXPLORE_QUERY_LIMIT_MAX)
      .default(EXPLORE_QUERY_LIMIT_DEFAULT),
  })
  .meta({ id: 'ListExploreQuery' });

export type ListExploreQuery = z.infer<typeof ListExploreQuerySchema>;

/** The body of `POST /v1/explore/query` (E-EXP-06): the grid from the districts of a ZIP code out. */
export const QueryExploreBodySchema = z
  .object({
    zip: ZipCodeSchema,
    issue: IssueIdSchema.optional(),
    /** `true`: no issue filters the grid, as for `GET /v1/explore`. */
    allIssues: z.boolean().optional(),
    cursor: z.string().max(EXPLORE_CURSOR_MAX_CHARS).optional(),
    limit: z
      .number()
      .int()
      .min(1)
      .max(EXPLORE_QUERY_LIMIT_MAX)
      .default(EXPLORE_QUERY_LIMIT_DEFAULT),
  })
  .meta({ id: 'QueryExploreBody' });

export type QueryExploreBody = z.infer<typeof QueryExploreBodySchema>;

/** The query of `GET /v1/search` (E-EXP-04): 1 to 200 characters before normalising. */
export const SearchQuerySchema = z
  .object({
    q: z.string().min(1).max(SEARCH_MAX_QUERY_CHARS),
    type: z.enum(['all', 'office', 'person', 'user']).default('all'),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .meta({ id: 'SearchQuery' });

export type SearchQuery = z.infer<typeof SearchQuerySchema>;

/**
 * The path of `POST /v1/search/:searchId/click` (E-EXP-05). It carries no pattern: a path that
 * fails the token's form answers 404 like an invalid token, so the service checks it.
 */
export const RecordSearchClickParamsSchema = z
  .object({ searchId: z.string().min(1).max(4096) })
  .meta({ id: 'RecordSearchClickParams' });

export type RecordSearchClickParams = z.infer<typeof RecordSearchClickParamsSchema>;

/** The body of `POST /v1/search/:searchId/click` (E-EXP-05): the office tapped. */
export const RecordSearchClickBodySchema = z
  .object({ officeId: z.uuid() })
  .meta({ id: 'RecordSearchClickBody' });

export type RecordSearchClickBody = z.infer<typeof RecordSearchClickBodySchema>;

// The Explore grid's items. They live here, not in `civic.ts`: the post member embeds PostView, and
// `posts.ts` imports `civic.ts`, so `civic.ts` importing `posts.ts` would be a module cycle.

/**
 * The part of the grid an item stands in: the reader's own districts, the rest of their state, then the
 * rest of the country. Left out by an answer that does not say it.
 */
export const ExplorePhaseSchema = z.enum(['mine', 'state', 'nation']).meta({ id: 'ExplorePhase' });

export type ExplorePhase = z.infer<typeof ExplorePhaseSchema>;

/** A cell of the Explore grid that is an office (ExploreItem). */
export const OfficeExploreItemSchema = z
  .object({
    kind: z.literal('office'),
    office: OfficeSummarySchema,
    phase: ExplorePhaseSchema.optional(),
  })
  .meta({ id: 'OfficeExploreItem' });

export type OfficeExploreItem = z.infer<typeof OfficeExploreItemSchema>;

/** A cell of the Explore grid that is a post (ExploreItem). */
export const PostExploreItemSchema = z
  .object({
    kind: z.literal('post'),
    post: PostViewSchema,
    phase: ExplorePhaseSchema.optional(),
  })
  .meta({ id: 'PostExploreItem' });

export type PostExploreItem = z.infer<typeof PostExploreItemSchema>;

/** A cell of the Explore grid that is a candidate, with the candidacy's office for the cell's drawing (ExploreItem, D-532). */
export const CandidateExploreItemSchema = z
  .object({
    kind: z.literal('candidate'),
    candidacy: CandidacyViewSchema,
    office: OfficeSummarySchema,
    phase: ExplorePhaseSchema.optional(),
  })
  .meta({ id: 'CandidateExploreItem' });

export type CandidateExploreItem = z.infer<typeof CandidateExploreItemSchema>;

/** One cell of the Explore grid (E-EXP-03); a client draws nothing for a kind it does not know. */
export const ExploreItemSchema = z
  .discriminatedUnion('kind', [
    OfficeExploreItemSchema,
    CandidateExploreItemSchema,
    PostExploreItemSchema,
  ])
  .meta({ id: 'ExploreItem' });

export type ExploreItem = z.infer<typeof ExploreItemSchema>;

/**
 * A page of the Explore grid (`Page<ExploreItem>`). Its cursor is as long as the list accepts: a
 * visitor's is the grid's own cursor inside a signed one (D-1088).
 */
export const ExploreItemPageSchema = pageSchema(ExploreItemSchema, 'ExploreItemPage')
  .extend({
    nextCursor: z.string().max(EXPLORE_CURSOR_MAX_CHARS).nullable(),
    /** The page is the same for everyone, given while the reader's own could not be read in time. */
    standIn: z.literal(true).optional(),
    /** The state whose offices the phase `state` holds; null for a grid without that phase. */
    state: z.string().nullable().optional(),
  })
  .meta({ id: 'ExploreItemPage' });

export type ExploreItemPage = z.infer<typeof ExploreItemPageSchema>;

export const LANDING_OFFICES_MAX = 4; // E-EXP-07
export const LANDING_STRIP_MAX = 8; // E-EXP-07

/** One item of the landing page's strip: a public post or a candidate who is running. */
export const LandingStripItemSchema = z
  .discriminatedUnion('kind', [PostExploreItemSchema, CandidateExploreItemSchema])
  .meta({ id: 'LandingStripItem' });

export type LandingStripItem = z.infer<typeof LandingStripItemSchema>;

/** What is open today, so that the landing promises nothing that is closed (D-1187). */
export const LandingOpenSchema = z
  .object({
    /** A person may write to another person. */
    dms: z.boolean(),
    /** Groups can be started, and groups and community discussions joined. */
    rooms: z.boolean(),
    /** Activity tells of filings and conversations. */
    activity: z.boolean(),
  })
  .meta({ id: 'LandingOpen' });

export type LandingOpen = z.infer<typeof LandingOpenSchema>;

/** The answer of `GET /v1/landing` (E-EXP-07, D-1088): real rows only; either list may be empty. */
export const LandingHighlightsSchema = z
  .object({
    offices: z.array(OfficeSummarySchema).max(LANDING_OFFICES_MAX),
    strip: z.array(LandingStripItemSchema).max(LANDING_STRIP_MAX),
    open: LandingOpenSchema,
  })
  .meta({ id: 'LandingHighlights' });

export type LandingHighlights = z.infer<typeof LandingHighlightsSchema>;
