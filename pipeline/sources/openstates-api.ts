// The Open States API v3 `/bills` reader of the daily state path (OI-openstates-key): the bills of
// one session updated since a cursor, with their vote events, sponsorships, abstracts, versions and
// sources, paged through the fetcher. The key travels only in the X-API-KEY header, never in a URL,
// a log or an error; without the key nothing is requested. A 429 stops the
// state's run.
import { z } from 'zod';
import type { RunContext } from '../lib/runner.ts';
import { appendAll } from '../lib/arrays.ts';

export const OPENSTATES_API_HOST = 'v3.openstates.org';
export const OPENSTATES_API_BASE = `https://${OPENSTATES_API_HOST}/`;

/** The variable that holds the key (OI-openstates-key). */
export const OPENSTATES_KEY_VARIABLE = 'OPENSTATES_API_KEY';
/** The header the key travels in. */
export const OPENSTATES_KEY_HEADER = 'X-API-KEY';

/**
 * The account's requests a day (OI-openstates-key). A key registered on the API's site is on its
 * `default` tier, 10 requests a minute and 250 a day (the tiers of the API's own rate limiter,
 * `api/auth.py` of github.com/openstates/api-v3, read 2026-12-16). When the account page shows
 * another tier, its two figures replace these two.
 */
export const OPENSTATES_ACCOUNT_DAILY_LIMIT = 250;

/** The account's requests a minute (OI-openstates-key), as OPENSTATES_ACCOUNT_DAILY_LIMIT. */
export const OPENSTATES_ACCOUNT_MINUTE_LIMIT = 10;

/**
 * Requests a day the daily states job leaves unused: room for a hand run with the key and for a
 * request the API refuses with a 429 after counting it.
 */
export const OPENSTATES_RESERVED_REQUESTS = 50;

/** The most states one day's daily plan can name: the fifty states and the District of Columbia. */
export const OPENSTATES_DAILY_STATES_MAX = 51;

/** The state jobs that read the API at once: the daily states matrix's `max-parallel`. */
export const OPENSTATES_PARALLEL_STATES = 5;

export type DailyBudgetLimits = {
  /** The account's requests a day. */
  readonly daily: number;
  /** The account's requests a minute. */
  readonly minute: number;
  /** Requests a day left unused. */
  readonly reserved: number;
  /** The most states read on one day. */
  readonly states: number;
  /** The state jobs that run at once. */
  readonly parallel: number;
};

/**
 * Requests one state's daily run may send so that the API's limits are never overrun: every state
 * the plan can name, each spending its whole budget, stays under the day's limit less the reserve,
 * and the state jobs running at once, each spending its whole budget, stay under the minute's
 * limit. Never below zero; zero sends nothing.
 */
export function dailyStateBudget(limits: DailyBudgetLimits): number {
  const whole = (value: number): number => (Number.isFinite(value) ? Math.floor(value) : 0);
  const states = whole(limits.states);
  const parallel = whole(limits.parallel);
  if (states < 1 || parallel < 1) {
    return 0;
  }
  const byDay = Math.floor((whole(limits.daily) - Math.max(0, whole(limits.reserved))) / states);
  const byMinute = Math.floor(whole(limits.minute) / parallel);
  return Math.max(0, Math.min(byDay, byMinute));
}

/**
 * Requests to the API in one state's daily run, calibrated to the account's limits
 * (OI-openstates-key): 2 on the `default` tier, 40 bills.
 */
export const OPENSTATES_DAILY_BUDGET = dailyStateBudget({
  daily: OPENSTATES_ACCOUNT_DAILY_LIMIT,
  minute: OPENSTATES_ACCOUNT_MINUTE_LIMIT,
  reserved: OPENSTATES_RESERVED_REQUESTS,
  states: OPENSTATES_DAILY_STATES_MAX,
  parallel: OPENSTATES_PARALLEL_STATES,
});

/** The API's largest page (`BillPagination.max_per_page`). */
export const OPENSTATES_PER_PAGE = 20;

/** The related objects every bill is read with. */
export const OPENSTATES_BILL_INCLUDES = [
  'votes',
  'actions',
  'sponsorships',
  'abstracts',
  'versions',
  'sources',
] as const;

/**
 * `updated_asc`: the bills come oldest change first, so a read stopped part way has read every
 * bill changed before its last one, and the cursor can move to that bill's `updated_at`.
 */
export const OPENSTATES_SORT = 'updated_asc';

const MAX_TEXT = 100_000;
const MAX_ID = 200;

const idText = z.string().min(1).max(MAX_ID);
const anyText = z.string().max(MAX_TEXT);
/** A text the API may send as null or leave out; read as ''. */
const looseText = anyText
  .nullable()
  .optional()
  .transform((value) => value ?? '');

const OrganizationSchema = z.looseObject({
  id: idText,
  name: looseText,
  classification: looseText,
});

const CompactPersonSchema = z.looseObject({
  id: idText,
});

const LinkSchema = z.looseObject({ url: anyText });

const PersonVoteSchema = z.looseObject({
  option: anyText,
  voter_name: looseText,
  voter: CompactPersonSchema.nullable().optional(),
});

const VoteCountSchema = z.looseObject({
  option: anyText,
  value: z.int().min(0),
});

const VoteEventSchema = z.looseObject({
  id: idText,
  motion_text: looseText,
  motion_classification: z.array(anyText).nullable().optional(),
  start_date: looseText,
  result: looseText,
  organization: OrganizationSchema,
  votes: z.array(PersonVoteSchema).nullable().optional(),
  counts: z.array(VoteCountSchema).nullable().optional(),
  sources: z.array(LinkSchema).nullable().optional(),
});

const SponsorshipSchema = z.looseObject({
  name: looseText,
  entity_type: looseText,
  primary: z.boolean(),
  classification: looseText,
  person: CompactPersonSchema.nullable().optional(),
});

const AbstractSchema = z.looseObject({ abstract: anyText, note: looseText });

const VersionSchema = z.looseObject({ note: looseText, date: looseText });

const BillActionSchema = z.looseObject({
  description: looseText,
  date: looseText,
  classification: z.array(anyText).nullable().optional(),
  order: z.int().nullable().optional(),
  organization: OrganizationSchema.nullable().optional(),
});

const BillSchema = z.looseObject({
  id: idText,
  session: idText,
  jurisdiction: z.looseObject({ id: idText }),
  from_organization: OrganizationSchema,
  identifier: looseText,
  title: looseText,
  classification: z.array(anyText).nullable().optional(),
  subject: z.array(anyText).nullable().optional(),
  updated_at: z.string().min(1).max(64),
  votes: z.array(VoteEventSchema).nullable().optional(),
  actions: z.array(BillActionSchema).nullable().optional(),
  sponsorships: z.array(SponsorshipSchema).nullable().optional(),
  abstracts: z.array(AbstractSchema).nullable().optional(),
  versions: z.array(VersionSchema).nullable().optional(),
  sources: z.array(LinkSchema).nullable().optional(),
});

/** One page of `/bills` (`BillList`). */
export const BillListSchema = z.looseObject({
  results: z.array(BillSchema),
  pagination: z.looseObject({
    page: z.int().min(1).optional(),
    max_page: z.int().min(0),
    total_items: z.int().min(0).optional(),
  }),
});

export type ApiBill = z.infer<typeof BillSchema>;
export type ApiVoteEvent = z.infer<typeof VoteEventSchema>;

/** The run's key (OI-openstates-key) from its env; null while it is unset. */
export function openstatesApiKey(env: object): string | null {
  const value: unknown = Reflect.get(env, OPENSTATES_KEY_VARIABLE);
  return typeof value === 'string' && value !== '' ? value : null;
}

/**
 * An instant as the API's `updated_since` reads it (Python's `fromisoformat`): whole seconds with
 * the offset written out. Seconds are dropped, never rounded up, so no change is skipped.
 */
export function updatedSinceParam(instant: string): string {
  const ms = Date.parse(instant);
  if (!Number.isFinite(ms)) {
    throw new RangeError('not an instant');
  }
  return `${new Date(ms).toISOString().slice(0, 19)}+00:00`;
}

export type UpdatedBillsQuery = {
  /** `ocd-jurisdiction/country:us/state:<st>/government`. */
  readonly jurisdiction: string;
  /** The session identifier the API takes. */
  readonly session: string;
  /** ISO instant; null reads the whole session. */
  readonly since: string | null;
};

/** `/bills` for one page of `query`. The key is never part of it. */
export function billsUrl(query: UpdatedBillsQuery, page: number): string {
  const params = new URLSearchParams();
  params.set('jurisdiction', query.jurisdiction);
  params.set('session', query.session);
  if (query.since !== null) {
    params.set('updated_since', updatedSinceParam(query.since));
  }
  for (const include of OPENSTATES_BILL_INCLUDES) {
    params.append('include', include);
  }
  params.set('sort', OPENSTATES_SORT);
  params.set('per_page', String(OPENSTATES_PER_PAGE));
  params.set('page', String(page));
  return `${OPENSTATES_API_BASE}bills?${params.toString()}`;
}

/** Why a read ended before its last page. */
export type UpdatedBillsStop =
  /** The run's request budget was spent. */
  | 'budget'
  /** A 429: no further request for the state in this run. */
  | 'rate_limited'
  /** The crawl policy refused the request, or the host answered with a challenge. */
  | 'refused'
  /** Any other failed request. */
  | 'failed'
  /** A page that is not the documented shape. */
  | 'invalid';

export type UpdatedBillsRead = {
  readonly skipped: null;
  /** The bills read, in the order the pages gave them. */
  readonly bills: readonly ApiBill[];
  /** Requests sent (each page is one). */
  readonly requests: number;
  /** True when the last page was read. */
  readonly complete: boolean;
  readonly stop: UpdatedBillsStop | null;
  /** The HTTP status that stopped the read, when one did. */
  readonly status: number | null;
  /** `updated_at` of the last bill read, or null when none was. */
  readonly lastUpdatedAt: string | null;
};

export type UpdatedBillsResult = { readonly skipped: 'no_key' } | UpdatedBillsRead;

export type UpdatedBillsOptions = UpdatedBillsQuery & {
  /** Requests this read may send; OPENSTATES_DAILY_BUDGET when absent. */
  readonly budget?: number;
};

/**
 * Pages `/bills` for one session of one jurisdiction, oldest change first, until the last page,
 * the budget, a 429 or any other failure. Without OPENSTATES_API_KEY it returns
 * `{ skipped: 'no_key' }` and sends nothing.
 */
export async function readUpdatedBills(
  ctx: RunContext,
  opts: UpdatedBillsOptions,
): Promise<UpdatedBillsResult> {
  const key = openstatesApiKey(ctx.env);
  if (key === null) {
    return { skipped: 'no_key' };
  }
  const budget = Math.max(0, Math.floor(opts.budget ?? OPENSTATES_DAILY_BUDGET));
  const bills: ApiBill[] = [];
  let requests = 0;
  const done = (
    complete: boolean,
    stop: UpdatedBillsStop | null,
    status: number | null,
  ): UpdatedBillsRead => {
    if (stop !== null) {
      ctx.log.warn('records.openstates_api_stopped', { reason: stop, status, requests });
    }
    return {
      skipped: null,
      bills,
      requests,
      complete,
      stop,
      status,
      lastUpdatedAt: bills.at(-1)?.updated_at ?? null,
    };
  };

  for (let page = 1; ; page += 1) {
    if (requests >= budget) {
      return done(false, 'budget', null);
    }
    const url = billsUrl(opts, page);
    if (url.includes(key)) {
      throw new RangeError('an API key travels only in its header');
    }
    requests += 1;
    const result = await ctx.fetcher.fetch({
      url,
      class: 'api',
      headers: { [OPENSTATES_KEY_HEADER]: key },
    });
    if (result.kind !== 'ok') {
      const status = 'status' in result ? result.status : null;
      if (status === 429) {
        return done(false, 'rate_limited', status);
      }
      if (result.kind === 'disallowed' || result.kind === 'challenge') {
        return done(false, 'refused', status);
      }
      return done(false, 'failed', status);
    }
    const bytes = await ctx.bucket.getBytes(result.cacheKey);
    let parsed: z.ZodSafeParseResult<z.infer<typeof BillListSchema>> | null;
    try {
      parsed = BillListSchema.safeParse(
        JSON.parse(Buffer.from(bytes ?? new Uint8Array()).toString('utf8')) as unknown,
      );
    } catch {
      parsed = null;
    }
    if (parsed === null || !parsed.success) {
      return done(false, 'invalid', result.status);
    }
    appendAll(bills, parsed.data.results);
    ctx.log.debug('records.openstates_api_page', {
      page,
      bills: parsed.data.results.length,
      maxPage: parsed.data.pagination.max_page,
    });
    if (page >= parsed.data.pagination.max_page || parsed.data.results.length === 0) {
      return done(true, null, null);
    }
  }
}
