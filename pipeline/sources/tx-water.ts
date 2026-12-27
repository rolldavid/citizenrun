// The TCEQ public register confirms the legal class of a water district and provides
// a weekly change signal (`first_name`, `last_name`, `job_title`) hashed immediately in memory
// into `contact_signal_hash` to prioritize which per-district IWUD reports to re-read first.
// Raw contact-person fields are dropped before storage. NEVER seat a person from this register
// alone: rows carry no date and ~12% are outdated. Addresses, phones, and emails are never requested.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { RunContext } from '../lib/runner.ts';

export const TX_WATER_SOURCE = 'tx-tceq-water-districts';
export const TX_WATER_PAGE =
  'https://data.texas.gov/dataset/Texas-Commission-on-Environmental-Quality-Texas-Wa/hr84-s96f';
const endpoint = 'https://data.texas.gov/resource/hr84-s96f.json';
// "distict_name" is the publisher's field name. Inactive and county-less
// records stay in the response as vetoes on ambiguous or stale matches.
// `first_name`, `last_name`, and `job_title` are used solely in memory for
// queue-priority change detection and website namesake checks — never to seat holders.
const projection =
  'county,district_number,distict_name,district_type,activity_status,first_name,last_name,job_title';
const limit = 50_000;
function query(params: Record<string, string>) {
  return endpoint + '?' + new URLSearchParams(params).toString();
}
export const TX_WATER_COUNT = query({ $select: 'count(*) as rows' });
export const TX_WATER_ROWS = query({
  $select: projection,
  $order: 'district_number',
  $limit: String(limit),
});

const rawDistrict = z.strictObject({
  county: z.string().trim().min(1).max(60).optional(),
  district_number: z.string().regex(/^\d{2,12}$/u),
  distict_name: z.string().trim().min(1).max(200),
  district_type: z.string().trim().min(1).max(140),
  activity_status: z.enum(['Active', 'Inactive']),
  first_name: z.string().trim().max(100).optional(),
  last_name: z.string().trim().max(100).optional(),
  job_title: z.string().trim().max(120).optional(),
});
const district = z.strictObject({
  county: z.string().trim().min(1).max(60).optional(),
  district_number: z.string().regex(/^\d{2,12}$/u),
  distict_name: z.string().trim().min(1).max(200),
  district_type: z.string().trim().min(1).max(140),
  activity_status: z.enum(['Active', 'Inactive']),
  contact_signal_hash: z
    .string()
    .regex(/^[0-9a-f]{64}$/u)
    .optional(),
});
const count = z.tuple([z.strictObject({ rows: z.string().regex(/^\d{1,5}$/u) })]);
// A December 2026 snapshot had 3,141 rows and 2,437 active districts. A
// truncated or substantially changed register requires a fresh review.
const RawTexasWaterSchema = z
  .array(rawDistrict)
  .min(2900)
  .max(limit - 1)
  .refine(
    (v) =>
      v.filter((r) => r.activity_status === 'Active').length >= 2200 &&
      v.some((r) => r.activity_status === 'Inactive'),
  );
export const TexasWaterSchema = z
  .array(district)
  .min(2900)
  .max(limit - 1)
  .refine(
    (v) =>
      v.filter((r) => r.activity_status === 'Active').length >= 2200 &&
      v.some((r) => r.activity_status === 'Inactive'),
  );
export type RawTexasWaterRow = z.infer<typeof rawDistrict>;
export type TexasWaterRow = z.infer<typeof district>;

const STAFF_JOB_TITLE_RE =
  /\b(?:general\s+manager|district\s+manager|manager|attorney|counsel|engineer|operator|bookkeeper|administrator|paralegal|consultant|accountant)\b/iu;

function normSignalPart(value: string | undefined): string {
  return (value ?? '').trim().replace(/\s+/gu, ' ').toUpperCase();
}

/** Normalized change-signal key for a register row's listed official (never emitted as a holder). */
export function txWaterPresidentKey(
  row: Pick<RawTexasWaterRow, 'first_name' | 'last_name' | 'job_title'>,
): string {
  return [
    normSignalPart(row.last_name),
    normSignalPart(row.first_name),
    normSignalPart(row.job_title),
  ].join('|');
}

/** SHA-256 hash of the normalized contact-person fields, or undefined when all three are empty. */
export function txWaterContactHash(
  row: Pick<RawTexasWaterRow, 'first_name' | 'last_name' | 'job_title'>,
): string | undefined {
  const key = txWaterPresidentKey(row);
  if (key === '||') return undefined;
  return createHash('sha256').update(key).digest('hex');
}

/**
 * Hashes `first_name`, `last_name`, and `job_title` into `contact_signal_hash` and drops all three
 * raw contact-person fields before writing to storage.
 */
export function stripTxWaterContactFields(
  row: TexasWaterRow & Partial<Pick<RawTexasWaterRow, 'first_name' | 'last_name' | 'job_title'>>,
): TexasWaterRow {
  const hash = row.contact_signal_hash ?? txWaterContactHash(row);
  return {
    ...(row.county !== undefined ? { county: row.county } : {}),
    district_number: row.district_number,
    distict_name: row.distict_name,
    district_type: row.district_type,
    activity_status: row.activity_status,
    ...(hash !== undefined ? { contact_signal_hash: hash } : {}),
  };
}

function contactSignalOf(
  row: Pick<TexasWaterRow, 'contact_signal_hash'> &
    Partial<Pick<RawTexasWaterRow, 'first_name' | 'last_name' | 'job_title'>>,
): string | null {
  return row.contact_signal_hash ?? txWaterContactHash(row) ?? null;
}

/**
 * Compares prior and current TCEQ register snapshots and returns the district numbers whose
 * hashed contact-person signal or `activity_status` changed, so their per-district IWUD reports
 * can be prioritized first in the daily fetch queue. Never seats or emits any officeholder.
 */
export function changedTxWaterDistricts(
  previous:
    | readonly (TexasWaterRow &
        Partial<Pick<RawTexasWaterRow, 'first_name' | 'last_name' | 'job_title'>>)[]
    | null
    | undefined,
  current: readonly (TexasWaterRow &
    Partial<Pick<RawTexasWaterRow, 'first_name' | 'last_name' | 'job_title'>>)[],
): ReadonlySet<string> {
  if (!previous || previous.length === 0) return new Set();
  const prevByDistrict = new Map<
    string,
    { readonly signal: string | null; readonly status: string }
  >();
  for (const row of previous) {
    prevByDistrict.set(row.district_number, {
      signal: contactSignalOf(row),
      status: row.activity_status,
    });
  }
  const changed = new Set<string>();
  for (const row of current) {
    const prior = prevByDistrict.get(row.district_number);
    if (prior === undefined) {
      changed.add(row.district_number);
      continue;
    }
    const nextSignal = contactSignalOf(row);
    // Do not flag a change when the prior snapshot predates the contact-signal hash.
    const signalChanged =
      prior.signal !== null && nextSignal !== null && prior.signal !== nextSignal;
    if (signalChanged || prior.status !== row.activity_status) {
      changed.add(row.district_number);
    }
  }
  return changed;
}

/**
 * Secondary website verification helper: returns true when the register's board president/officer
 * surname appears as a whole word on the candidate board page (excluding rows whose `job_title`
 * indicates a hired manager/consultant). Used only to filter namesake sites, never to seat a person.
 */
export function matchesTxWaterPresident(
  row: Pick<RawTexasWaterRow, 'last_name' | 'job_title'>,
  pageText: string,
): boolean {
  const last = (row.last_name ?? '').trim();
  if (last.length < 2 || !/^[A-Za-z][A-Za-z' -]{1,50}$/u.test(last)) return false;
  if (row.job_title && STAFF_JOB_TITLE_RE.test(row.job_title)) return false;
  const escaped = last.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  return new RegExp(`\\b${escaped}\\b`, 'iu').test(pageText);
}

async function read(ctx: RunContext, url: string): Promise<unknown> {
  const bytes: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'TX',
      class: 'adapter',
      transientStream: true,
      maxBytes: 4_000_000,
      followRedirect: () => false,
    },
    async (body, meta) => {
      if (!/^application\/json(?:;|$)/iu.test(meta.contentType ?? '')) return 'abort';
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        bytes.push(chunk);
      }
      return 'done';
    },
  );
  if (
    result.kind !== 'streamed' ||
    result.status !== 200 ||
    result.aborted ||
    result.finalUrl !== url
  )
    return null;
  return JSON.parse(Buffer.concat(bytes).toString('utf8')) as unknown;
}

export async function loadTexasWater(ctx: RunContext): Promise<TexasWaterRow[] | null> {
  try {
    const check = count.safeParse(await read(ctx, TX_WATER_COUNT));
    if (!check.success) return null;
    const n = Number(check.data[0].rows);
    if (n < 2900 || n >= limit) return null;
    const data = RawTexasWaterSchema.safeParse(await read(ctx, TX_WATER_ROWS));
    return data.success && data.data.length === n
      ? data.data.map((entry) => stripTxWaterContactFields(entry))
      : null;
  } catch {
    // Leave the last check time alone on a bad response.
    return null;
  }
}
