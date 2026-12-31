// Montana Commissioner of Political Practices (COPP) CERS candidate threshold affidavit reader
// (DN-231): extracts per-person marks where a candidate stated on the official CERS register that
// they will spend less than $500 (MCA 13-37-226 / Form C-1/C-1-A Box B). Pure parsing of JSON
// search results or HTML tables; zero PII persisted (no addresses, emails, or phone numbers).
import { IsoDateSchema } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import { validateNoReportMark } from '../../money/state/scope.ts';
import type { HeldNoReportMark, StateNoReportRegisterMark } from '../../money/state/types.ts';

export const MT_COPP_SOURCE_ID = 'mt-copp-cf';
export const MT_COPP_SEARCH_URL = 'https://cers-ext.mt.gov/CampaignTracker/public/search';
/** Statutory Montana threshold affidavit ceiling in cents ($500, DN-231). */
export const MT_COPP_THRESHOLD_CENTS = 50_000;
export const MT_COPP_MAX_BYTES = 16 * 1024 * 1024;

export type MtCoppCandidateRow = Readonly<
  Record<string, string | number | boolean | null | undefined>
>;

function str(row: MtCoppCandidateRow, ...keys: readonly string[]): string {
  for (const key of keys) {
    if (Object.hasOwn(row, key)) {
      const value = row[key];
      if (value !== null && value !== undefined) {
        const text = String(value).trim();
        if (text !== '') return text;
      }
    }
  }
  return '';
}

function parseMtDate(raw: string): string | null {
  const trimmed = raw.trim();
  if (IsoDateSchema.safeParse(trimmed.slice(0, 10)).success) {
    const iso = trimmed.slice(0, 10);
    const d = new Date(`${iso}T00:00:00.000Z`);
    if (!Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso) return iso;
  }
  const mdy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/u.exec(trimmed);
  if (mdy !== null) {
    const iso = `${mdy[3] ?? ''}-${(mdy[1] ?? '').padStart(2, '0')}-${(mdy[2] ?? '').padStart(2, '0')}`;
    const d = new Date(`${iso}T00:00:00.000Z`);
    if (!Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso) return iso;
  }
  return null;
}

function stripTags(html: string): string {
  return html
    .replace(/<[^>]+>/gu, ' ')
    .replace(/&nbsp;/giu, ' ')
    .replace(/&amp;/giu, '&')
    .replace(/&lt;/giu, '<')
    .replace(/&gt;/giu, '>')
    .replace(/&quot;/giu, '"')
    .replace(/&#39;/giu, "'")
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * True when a Montana CERS candidate statement/box indicates the candidate certified staying below
 * $500 ("Will spend less than $500", "Under $500", "Less than $500", Box B). Explicitly false for
 * "$500 or more" / "Will spend more than $500" / Box C.
 */
export function isMtUnder500Statement(statement: string): boolean {
  const norm = statement.replace(/\s+/gu, ' ').trim().toUpperCase();
  if (norm === '') return false;
  if (
    /\bMORE\s+THAN\s+\$?500\b/u.test(norm) ||
    /\b\$?500\s+OR\s+MORE\b/u.test(norm) ||
    /\bOVER\s+\$?500\b/u.test(norm) ||
    /\bEXCEED/u.test(norm) ||
    /\bBOX\s*C\b/u.test(norm) ||
    norm === 'C'
  ) {
    return false;
  }
  return (
    /\bLESS\s+THAN\s+\$?500\b/u.test(norm) ||
    /\bUNDER\s+\$?500\b/u.test(norm) ||
    /\bBELOW\s+\$?500\b/u.test(norm) ||
    /\bBOX\s*B\b/u.test(norm) ||
    norm === 'B'
  );
}

/** Extracts candidate rows from a Montana CERS HTML search results table. */
export function parseMtCoppSearchHtml(html: string): MtCoppCandidateRow[] {
  const rows: MtCoppCandidateRow[] = [];
  const trMatches = html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/giu);
  let headers: string[] | null = null;
  for (const tr of trMatches) {
    const body = tr[1] ?? '';
    const thCells = [...body.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/giu)].map((m) =>
      stripTags(m[1] ?? ''),
    );
    if (thCells.length > 0 && headers === null) {
      headers = thCells;
      continue;
    }
    const tdCells = [...body.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/giu)].map((m) =>
      stripTags(m[1] ?? ''),
    );
    if (tdCells.length === 0) continue;
    if (headers !== null && headers.length > 0) {
      const record: Record<string, string> = {};
      headers.forEach((h, i) => {
        if (h !== '') record[h] = tdCells[i] ?? '';
      });
      const hrefMatch = /href=["']([^"']*candidateId=(\d+)[^"']*)["']/iu.exec(body);
      if (hrefMatch?.[2] !== undefined && record['Candidate ID'] === undefined) {
        record['Candidate ID'] = hrefMatch[2];
      }
      rows.push(record);
    }
  }
  return rows;
}

/**
 * Parses Montana COPP CERS candidate rows (structured JSON rows or HTML search table) and emits
 * per-person `no_report` register marks for candidates whose affidavit states they will spend less
 * than $500 (DN-231).
 */
export function parseMtCoppThresholdMarks(
  input: readonly MtCoppCandidateRow[] | string,
  opts: {
    readonly asOfDate: string;
    readonly sourceUrl?: string;
    readonly defaultCycle?: number;
  } = {
    asOfDate: '',
  },
): {
  readonly marks: StateNoReportRegisterMark[];
  readonly held: HeldNoReportMark[];
  readonly notExempt: number;
} {
  const rows = typeof input === 'string' ? parseMtCoppSearchHtml(input) : input;
  const marks: StateNoReportRegisterMark[] = [];
  const held: HeldNoReportMark[] = [];
  let notExempt = 0;

  for (const row of rows) {
    const statement = str(
      row,
      'Reporting Status',
      'Reporting Box',
      'Threshold Statement',
      'Spending Statement',
      'reportingStatus',
      'reportingBox',
      'spendingStatus',
      'status',
    );
    const flag = row['willSpendLessThan500'];
    const isUnder = flag === true || (flag !== false && isMtUnder500Statement(statement));
    if (!isUnder) {
      notExempt += 1;
      continue;
    }

    const fullName = str(row, 'Candidate Name', 'candidateName', 'Name', 'name');
    const first = str(row, 'First Name', 'firstName');
    const last = str(row, 'Last Name', 'lastName');
    const candidateName = (fullName !== '' ? fullName : `${first} ${last}`)
      .replace(/\s+/gu, ' ')
      .trim();
    if (candidateName === '') continue;

    const yearRaw = str(row, 'Election Year', 'electionYear', 'Year', 'Cycle');
    const cycle = /^\d{4}$/u.test(yearRaw)
      ? Number.parseInt(yearRaw, 10)
      : (opts.defaultCycle ?? 0);
    if (cycle < 1976 || cycle > 2100) continue;

    const filerId = str(row, 'Candidate ID', 'candidateId', 'id') || null;
    const officeText = str(row, 'Office Sought', 'Office', 'officeTitle', 'office') || null;
    const district = str(row, 'District', 'County', 'Jurisdiction', 'district') || null;
    const markDate =
      parseMtDate(
        str(row, 'Certification Date', 'Filed Date', 'Date Filed', 'filedDate', 'updatedDate'),
      ) ?? opts.asOfDate;
    const sourceUrl =
      opts.sourceUrl ??
      (filerId !== null && /^\d+$/u.test(filerId)
        ? `https://cers-ext.mt.gov/CampaignTracker/public/viewCandidate/${encodeURIComponent(filerId)}`
        : MT_COPP_SEARCH_URL);

    const mark: StateNoReportRegisterMark = {
      state: 'MT',
      kind: 'mt_copp_under_500',
      filerId,
      candidateName,
      officeText,
      district,
      cycle,
      reason: 'declared_under',
      thresholdCents: MT_COPP_THRESHOLD_CENTS,
      sourceUrl,
      markDate,
      printedMark: statement !== '' ? statement : 'Will spend less than $500',
      precedence: 'person_register',
    };

    const verdict = validateNoReportMark(mark);
    if (verdict.ok) {
      marks.push(verdict.mark);
    } else {
      held.push(verdict.held);
    }
  }
  return { marks, held, notExempt };
}

/**
 * Fetches Montana COPP CERS candidate search results via `ctx.fetcher` and parses per-person
 * under-$500 threshold marks in memory without storing raw HTML.
 */
export async function fetchMtCoppThresholdMarks(
  ctx: RunContext,
  opts: { readonly electionYear: number; readonly url?: string },
): Promise<{
  readonly marks: StateNoReportRegisterMark[];
  readonly held: HeldNoReportMark[];
  readonly notExempt: number;
}> {
  const url = opts.url ?? `${MT_COPP_SEARCH_URL}?electionYear=${String(opts.electionYear)}`;
  let body = '';
  const result = await ctx.fetcher.stream({ url, class: 'adapter' }, async (stream) => {
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of stream) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
      bytes += buf.length;
      if (bytes > MT_COPP_MAX_BYTES) {
        stream.destroy();
        return 'abort';
      }
      chunks.push(buf);
    }
    body = Buffer.concat(chunks).toString('utf8');
    return 'done';
  });
  if (result.kind !== 'streamed' || result.status < 200 || result.status > 299) {
    return { marks: [], held: [], notExempt: 0 };
  }
  const trimmed = body.trimStart();
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const rows = Array.isArray(parsed)
        ? (parsed as MtCoppCandidateRow[])
        : Array.isArray((parsed as Record<string, unknown>)['candidates'])
          ? ((parsed as Record<string, unknown>)['candidates'] as MtCoppCandidateRow[])
          : [];
      return parseMtCoppThresholdMarks(rows, {
        asOfDate: ctx.today,
        defaultCycle: opts.electionYear,
      });
    } catch {
      return { marks: [], held: [], notExempt: 0 };
    }
  }
  return parseMtCoppThresholdMarks(body, {
    asOfDate: ctx.today,
    defaultCycle: opts.electionYear,
  });
}
