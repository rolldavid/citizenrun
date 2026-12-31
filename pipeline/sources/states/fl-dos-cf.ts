// Florida Division of Elections campaign finance waiver (`W`) reader (DN-231):
// parses per-person waiver marks under Fla. Stat. § 106.07(7) where a candidate's account or
// filing table prints `W` (Waiver of Report: no funds received, no contributions made, no
// reportable expenditures in the period). Pure parsing in memory; zero PII persisted.
import { IsoDateSchema } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import { validateNoReportMark } from '../../money/state/scope.ts';
import type { HeldNoReportMark, StateNoReportRegisterMark } from '../../money/state/types.ts';

export const FL_DOS_CF_SOURCE_ID = 'fl-dos-cf';
export const FL_DOS_CF_URL = 'https://dos.elections.myflorida.com/cgi-bin/TreSel.exe';
export const FL_DOS_CF_MAX_BYTES = 16 * 1024 * 1024;

export function flDosAccountUrl(accountId: string): string {
  return `https://dos.elections.myflorida.com/cgi-bin/TreFin.exe?account=${encodeURIComponent(accountId)}`;
}

export type FlDosWaiverRow = Readonly<Record<string, string | number | boolean | null | undefined>>;

function str(row: FlDosWaiverRow, ...keys: readonly string[]): string {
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

function parseFlDate(raw: string): string | null {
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

/** True when a Florida Division of Elections report status/type mark denotes a Waiver (`W`). */
export function isFlDosWaiverMark(raw: string): boolean {
  const norm = raw.replace(/\s+/gu, ' ').trim().toUpperCase();
  return norm === 'W' || norm === 'WAIVER' || norm === 'WAIVER OF REPORT';
}

/** Extracts account/report rows from a Florida DOS CF HTML table. */
export function parseFlDosWaiverHtml(html: string): FlDosWaiverRow[] {
  const rows: FlDosWaiverRow[] = [];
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
      const acctMatch = /account=(\d+)/iu.exec(body);
      if (acctMatch?.[1] !== undefined && record['Account'] === undefined) {
        record['Account'] = acctMatch[1];
      }
      rows.push(record);
    }
  }
  return rows;
}

/**
 * Parses Florida Division of Elections campaign finance waiver (`W`) rows (structured rows or HTML
 * table) into per-person `no_report` register marks with source URL and date (DN-231).
 */
export function parseFlDosWaiverMarks(
  input: readonly FlDosWaiverRow[] | string,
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
  readonly nonWaiver: number;
} {
  const rows = typeof input === 'string' ? parseFlDosWaiverHtml(input) : input;
  const marks: StateNoReportRegisterMark[] = [];
  const held: HeldNoReportMark[] = [];
  let nonWaiver = 0;

  for (const row of rows) {
    const status = str(
      row,
      'Report Status',
      'Status',
      'Report Type',
      'Type',
      'Waiver',
      'reportStatus',
      'reportType',
    );
    if (!isFlDosWaiverMark(status)) {
      nonWaiver += 1;
      continue;
    }
    const candidateName = str(
      row,
      'Candidate',
      'Candidate Name',
      'Account Name',
      'candidateName',
      'name',
    );
    if (candidateName === '') continue;

    const accountId =
      str(row, 'Account', 'Account Number', 'Account ID', 'accountId', 'filerId') || null;
    const officeText = str(row, 'Office', 'Office Sought', 'office') || null;
    const district = str(row, 'District', 'County', 'district') || null;
    const markDate =
      parseFlDate(
        str(row, 'Filed Date', 'Date Filed', 'Date', 'Report Date', 'Period End', 'filedDate'),
      ) ?? opts.asOfDate;

    const yearRaw = str(row, 'Election Year', 'Year', 'Cycle', 'electionYear');
    const cycle = /^\d{4}$/u.test(yearRaw)
      ? Number.parseInt(yearRaw, 10)
      : markDate.length >= 4 && /^\d{4}/u.test(markDate)
        ? Number.parseInt(markDate.slice(0, 4), 10)
        : (opts.defaultCycle ?? 0);
    if (cycle < 1976 || cycle > 2100) continue;

    const sourceUrl =
      opts.sourceUrl ?? (accountId !== null ? flDosAccountUrl(accountId) : FL_DOS_CF_URL);

    const mark: StateNoReportRegisterMark = {
      state: 'FL',
      kind: 'fl_dos_waiver',
      filerId: accountId,
      candidateName,
      officeText,
      district,
      cycle,
      reason: 'none_listed',
      thresholdCents: null,
      sourceUrl,
      markDate,
      printedMark: status.trim().toUpperCase() === 'W' ? 'W' : status.trim(),
      precedence: 'person_register',
    };

    const verdict = validateNoReportMark(mark);
    if (verdict.ok) {
      marks.push(verdict.mark);
    } else {
      held.push(verdict.held);
    }
  }
  return { marks, held, nonWaiver };
}

/**
 * Fetches a Florida DOS campaign finance listing/account page via `ctx.fetcher` and parses waiver
 * (`W`) marks in memory without storing raw HTML.
 */
export async function fetchFlDosWaiverMarks(
  ctx: RunContext,
  opts: { readonly electionYear: number; readonly url?: string },
): Promise<{
  readonly marks: StateNoReportRegisterMark[];
  readonly held: HeldNoReportMark[];
  readonly nonWaiver: number;
}> {
  const url = opts.url ?? FL_DOS_CF_URL;
  let body = '';
  const result = await ctx.fetcher.stream({ url, class: 'adapter' }, async (stream) => {
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of stream) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
      bytes += buf.length;
      if (bytes > FL_DOS_CF_MAX_BYTES) {
        stream.destroy();
        return 'abort';
      }
      chunks.push(buf);
    }
    body = Buffer.concat(chunks).toString('utf8');
    return 'done';
  });
  if (result.kind !== 'streamed' || result.status < 200 || result.status > 299) {
    return { marks: [], held: [], nonWaiver: 0 };
  }
  return parseFlDosWaiverMarks(body, {
    asOfDate: ctx.today,
    defaultCycle: opts.electionYear,
  });
}
