// OpenFEC's filing list, affiliated committee names and leadership PAC sponsors, used only when
// FEC_API_KEY is set (OI-datagov-key). The key goes in the X-Api-Key header and never in a URL; a
// 429 stops every later OpenFEC call of the run. Only the seven fields of OpenFecFiling are kept.
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';

export const SOURCE_IDS = ['fec-api'] as const;

export const OPENFEC_BASE_URL = 'https://api.open.fec.gov/v1/';

export type OpenFecFiling = {
  fileNumber: number;
  formType: string;
  reportType: string | null;
  coverageFrom: string | null;
  coverageThrough: string | null;
  amendmentIndicator: string | null;
  receiptDate: string | null;
};

const nullableText = z.string().max(200).nullable().optional();

const FilingSchema = z.looseObject({
  file_number: z.number().int().positive().nullable().optional(),
  form_type: nullableText,
  report_type: nullableText,
  coverage_start_date: nullableText,
  coverage_end_date: nullableText,
  amendment_indicator: nullableText,
  receipt_date: nullableText,
});

const PageSchema = z.looseObject({
  pagination: z.looseObject({ pages: z.number().int().min(0) }),
  results: z.array(FilingSchema),
});

/** At most this many pages are read for one committee and cycle. */
const MAX_PAGES = 50;

function isoDay(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const day = value.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null;
}

function text(value: string | null | undefined): string | null {
  return value === null || value === undefined || value.trim() === '' ? null : value.trim();
}

/** The filings URL of one page; it never holds the key. */
export function filingsUrl(committeeId: string, cycle: number, page: number): string {
  const query = new URLSearchParams({
    committee_id: committeeId,
    cycle: String(cycle),
    form_type: 'F3X',
    per_page: '100',
    page: String(page),
  });
  return `${OPENFEC_BASE_URL}filings/?${query.toString()}`;
}

/**
 * Every F3X filing of a committee in a cycle, page by page until the response's page count. A 429
 * sets `state.rateLimited` and returns null, and no OpenFEC call is made in the run after it; any
 * other refusal or failure returns null and is logged with its reason only.
 */
export async function listF3xFilings(
  ctx: RunContext,
  apiKey: string,
  committeeId: string,
  cycle: number,
  state: { rateLimited: boolean },
): Promise<OpenFecFiling[] | null> {
  const filings: OpenFecFiling[] = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    if (state.rateLimited) {
      return null;
    }
    const result = await ctx.fetcher.fetch({
      url: filingsUrl(committeeId, cycle, page),
      class: 'api',
      headers: { 'X-Api-Key': apiKey },
    });
    if (result.kind !== 'ok') {
      const status = 'status' in result ? result.status : null;
      if (status === 429) {
        state.rateLimited = true;
      }
      ctx.log.warn('openfec.skipped', {
        kind: result.kind,
        reason: 'reason' in result ? result.reason : null,
        status,
      });
      return null;
    }
    const bytes = await ctx.bucket.getBytes(result.cacheKey);
    let parsed;
    try {
      parsed = PageSchema.safeParse(
        JSON.parse(Buffer.from(bytes ?? new Uint8Array()).toString('utf8')) as unknown,
      );
    } catch {
      parsed = null;
    }
    if (parsed === null || !parsed.success) {
      ctx.log.warn('openfec.skipped', { kind: 'invalid', reason: null, status: result.status });
      return null;
    }
    for (const row of parsed.data.results) {
      if (row.file_number === null || row.file_number === undefined) {
        continue;
      }
      filings.push({
        fileNumber: row.file_number,
        formType: text(row.form_type) ?? '',
        reportType: text(row.report_type),
        coverageFrom: isoDay(row.coverage_start_date),
        coverageThrough: isoDay(row.coverage_end_date),
        amendmentIndicator: text(row.amendment_indicator),
        receiptDate: isoDay(row.receipt_date),
      });
    }
    if (page >= parsed.data.pagination.pages) {
      return filings;
    }
  }
  return filings;
}

/** At most this many committee ids go in one committees call (`per_page` is 100). */
export const AFFILIATED_IDS_PER_CALL = 100;

const CommitteeSchema = z.looseObject({
  committee_id: z.string().max(20).nullable().optional(),
  affiliated_committee_name: nullableText,
});

const CommitteesPageSchema = z.looseObject({ results: z.array(CommitteeSchema) });

/** Each run's OpenFEC state: a 429 sets it, and no OpenFEC call is made in the run after it. */
const runStates = new WeakMap<RunContext, { rateLimited: boolean }>();

/** The rate-limit state of one run, used by every OpenFEC call that is given no state of its own. */
export function openFecRunState(ctx: RunContext): { rateLimited: boolean } {
  let state = runStates.get(ctx);
  if (state === undefined) {
    state = { rateLimited: false };
    runStates.set(ctx, state);
  }
  return state;
}

/** The committees URL of one call; it never holds the key. */
export function committeesUrl(committeeIds: readonly string[]): string {
  const query = new URLSearchParams();
  for (const id of committeeIds) {
    query.append('committee_id', id);
  }
  query.set('per_page', String(AFFILIATED_IDS_PER_CALL));
  return `${OPENFEC_BASE_URL}committees/?${query.toString()}`;
}

/** `NONE` and a blank name are read as null. */
function affiliatedName(value: string | null | undefined): string | null {
  const name = text(value);
  return name === null || name.toUpperCase() === 'NONE' ? null : name;
}

/**
 * OpenFEC's `affiliated_committee_name` of each committee, at most 100 ids a call
 * (PIPE-money-entities). Without `FEC_API_KEY` no request is made (`no_key`); a 429 stops
 * every later OpenFEC call of the run (`rate_limited`). The map holds the ids the API answered; a
 * call that fails otherwise leaves its ids out and is logged with its reason only.
 */
export async function affiliatedCommitteeNames(
  ctx: RunContext,
  committeeIds: readonly string[],
  state: { rateLimited: boolean } = openFecRunState(ctx),
): Promise<Map<string, string | null> | { skipped: 'no_key' | 'rate_limited' }> {
  const apiKey = ctx.env.FEC_API_KEY;
  if (apiKey === null) {
    return { skipped: 'no_key' };
  }
  const ids = [...new Set(committeeIds)].sort();
  const names = new Map<string, string | null>();
  for (let i = 0; i < ids.length; i += AFFILIATED_IDS_PER_CALL) {
    if (state.rateLimited) {
      return { skipped: 'rate_limited' };
    }
    const batch = ids.slice(i, i + AFFILIATED_IDS_PER_CALL);
    const wanted = new Set(batch);
    const result = await ctx.fetcher.fetch({
      url: committeesUrl(batch),
      class: 'api',
      headers: { 'X-Api-Key': apiKey },
    });
    if (result.kind !== 'ok') {
      const status = 'status' in result ? result.status : null;
      if (status === 429) {
        state.rateLimited = true;
        ctx.log.warn('openfec.rate_limited', { ids: batch.length });
        return { skipped: 'rate_limited' };
      }
      ctx.log.warn('openfec.skipped', {
        kind: result.kind,
        reason: 'reason' in result ? result.reason : null,
        status,
      });
      continue;
    }
    const bytes = await ctx.bucket.getBytes(result.cacheKey);
    let parsed;
    try {
      parsed = CommitteesPageSchema.safeParse(
        JSON.parse(Buffer.from(bytes ?? new Uint8Array()).toString('utf8')) as unknown,
      );
    } catch {
      parsed = null;
    }
    if (parsed === null || !parsed.success) {
      ctx.log.warn('openfec.skipped', { kind: 'invalid', reason: null, status: result.status });
      continue;
    }
    for (const row of parsed.data.results) {
      const id = text(row.committee_id);
      if (id !== null && wanted.has(id)) {
        names.set(id, affiliatedName(row.affiliated_committee_name));
      }
    }
  }
  return names;
}

/** The FEC's candidate id pattern; a sponsor id that does not match it is dropped. */
const CANDIDATE_ID = /^[HSP][0-9][A-Z0-9]{2}[0-9]{5}$/;

/** At most this many pages of leadership PACs are read for one cycle (about 10 are expected). */
const MAX_LEADERSHIP_PAGES = 60;

const LeadershipCommitteeSchema = z.looseObject({
  committee_id: z.string().max(20).nullable().optional(),
  sponsor_candidate_ids: z.array(z.string().max(20)).nullable().optional(),
});

const LeadershipPageSchema = z.looseObject({
  pagination: z.looseObject({ pages: z.number().int().min(0) }),
  results: z.array(LeadershipCommitteeSchema),
});

/** The leadership PAC committees URL of one page; it never holds the key. */
export function leadershipCommitteesUrl(cycle: number, page: number): string {
  const query = new URLSearchParams({
    designation: 'D',
    cycle: String(cycle),
    per_page: '100',
    page: String(page),
  });
  return `${OPENFEC_BASE_URL}committees/?${query.toString()}`;
}

/**
 * The sponsor candidate ids OpenFEC gives each leadership PAC of a cycle (PIPE-money-links step
 * 7), page by page until the reply's page count. Without `FEC_API_KEY` no request is made
 * (`no_key`); a 429 stops every later OpenFEC call of the run (`rate_limited`). An id that is not a
 * candidate id is dropped, so a committee may map to an empty list, which is no evidence. Any other
 * failure ends the paging and returns what was read, logged with its reason only.
 */
export async function leadershipSponsors(
  ctx: RunContext,
  cycle: number,
): Promise<Map<string, string[]> | { skipped: 'no_key' | 'rate_limited' }> {
  const apiKey = ctx.env.FEC_API_KEY;
  if (apiKey === null) {
    return { skipped: 'no_key' };
  }
  const state = openFecRunState(ctx);
  const sponsors = new Map<string, string[]>();
  for (let page = 1; page <= MAX_LEADERSHIP_PAGES; page += 1) {
    if (state.rateLimited) {
      return { skipped: 'rate_limited' };
    }
    const result = await ctx.fetcher.fetch({
      url: leadershipCommitteesUrl(cycle, page),
      class: 'api',
      headers: { 'X-Api-Key': apiKey },
    });
    if (result.kind !== 'ok') {
      const status = 'status' in result ? result.status : null;
      if (status === 429) {
        state.rateLimited = true;
        ctx.log.warn('openfec.rate_limited', { cycle, page });
        return { skipped: 'rate_limited' };
      }
      ctx.log.warn('openfec.skipped', {
        kind: result.kind,
        reason: 'reason' in result ? result.reason : null,
        status,
      });
      return sponsors;
    }
    const bytes = await ctx.bucket.getBytes(result.cacheKey);
    let parsed;
    try {
      parsed = LeadershipPageSchema.safeParse(
        JSON.parse(Buffer.from(bytes ?? new Uint8Array()).toString('utf8')) as unknown,
      );
    } catch {
      parsed = null;
    }
    if (parsed === null || !parsed.success) {
      ctx.log.warn('openfec.skipped', { kind: 'invalid', reason: null, status: result.status });
      return sponsors;
    }
    for (const row of parsed.data.results) {
      const id = text(row.committee_id);
      if (id === null) {
        continue;
      }
      const ids = (row.sponsor_candidate_ids ?? [])
        .map((value) => value.trim())
        .filter((value) => CANDIDATE_ID.test(value));
      sponsors.set(id, [...new Set([...(sponsors.get(id) ?? []), ...ids])].sort());
    }
    if (page >= parsed.data.pagination.pages) {
      return sponsors;
    }
  }
  return sponsors;
}
