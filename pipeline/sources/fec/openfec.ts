// OpenFEC's filing list, used only when FEC_API_KEY is set (12b 1.8; OI-datagov-key). The key goes
// in the X-Api-Key header and never in a URL (12b 1.7 rule 7); a 429 stops every later OpenFEC
// call of the run. Only the seven fields of OpenFecFiling are kept.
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
