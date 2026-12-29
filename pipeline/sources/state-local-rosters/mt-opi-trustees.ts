// Montana Office of Public Instruction (OPI) School System Trustees directory reader.
//
// Reads the statewide Montana school trustee export from OPI Central Directory:
// `https://apps.opi.mt.gov/opireportingcenter/frmCentralDirectory.aspx?ProcName=procContactsDirectorySchoolSystemTrustees&ScreenTitle=Trustees&SelectCounty=1&SelectSystem=1&PublicOnly=1`
//
// Executes the two-step ASP.NET WebForms postback (`btnShowReport`, then `btnExcel`)
// strictly in memory (`transientStream: true`) and parses the resulting BIFF8 `.xls`
// workbook (including LABEL 0x204 cell records) via `readBiffWorkbook`.
//
// Strict privacy & quality guards:
// - Discards `Email`, `Phone`, `Clerk Name`, `Clerk Email`, and `Clerk Phone` columns
//   immediately at parse time; contact details never enter rows, quotes, or logs.
// - Rejects rows with missing, expired (`termEnd < readOn`), or impossible term years
//   (such as clerical typos like 1525 or 2528).
// - Deduplicates repeated trustees serving joint elementary/high school boards within
//   the same school system and holds any system exceeding the statutory maximum of
//   nine distinct trustees.
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { readBiffWorkbook, type BiffCell } from '../state-results/al.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  isTermEndBeyondReaderFloor,
  officialUrl,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['mt-opi-trustees'] as const;

export const MT_OPI_TRUSTEES_URL =
  'https://apps.opi.mt.gov/opireportingcenter/frmCentralDirectory.aspx?ProcName=procContactsDirectorySchoolSystemTrustees&ScreenTitle=Trustees&SelectCounty=1&SelectSystem=1&PublicOnly=1';

/** Statutory upper bound on active distinct school trustees per Montana school system. */
export const MT_MAX_TRUSTEES_PER_SYSTEM = 9;

export const MT_OPI_TRUSTEES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MT',
  name: 'Montana Office of Public Instruction School System Trustees Directory',
  publisher: 'Montana Office of Public Instruction',
  url: MT_OPI_TRUSTEES_URL,
  hosts: ['apps.opi.mt.gov'],
  form: 'xls',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://mt.gov/discover/disclaimer.mcpx',
    sentence:
      'Montana state portal disclaimer places no restriction on reading or reusing public directory lists; streams the BIFF8 XLS trustee export strictly in memory and discards all email, phone, and clerk contact columns at parse time.',
    readOn: '2026-12-24',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'termStart', 'termEnd', 'selection', 'unitSite'],
  notes:
    'Streams the Montana OPI Central Directory two-step WebForms Excel export strictly in memory, parses BIFF8 LABEL cells, discards all emails, phones, and clerk contact fields, drops expired or impossible term dates, deduplicates joint elementary/high school trustees, and holds oversized boards.',
};

const MAX_BYTES = 16_000_000;
const MIN_VALID_YEAR = 1990;
const MAX_VALID_YEAR = 2045;
const IsoDateSchema = z.iso.date();

const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|resigned|deceased|former)\b/iu;

const BLOCKED_SITE_HOSTS: ReadonlySet<string> = new Set([
  'opi.mt.gov',
  'apps.opi.mt.gov',
  'mt.gov',
  'facebook.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
]);

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Extracts all ASP.NET hidden fields (including split `__VIEWSTATE*` fields) from an HTML form. */
export function extractOpiHiddenFields(html: string): Record<string, string> {
  const $ = load(html);
  const fields: Record<string, string> = {};
  for (const el of $('input[type="hidden"][name]').toArray()) {
    const name = $(el).attr('name');
    if (name) fields[name] = $(el).attr('value') ?? '';
  }
  return fields;
}

function cellText(cell: BiffCell | undefined): string {
  if (cell === null || cell === undefined) return '';
  if (typeof cell === 'number') return Number.isFinite(cell) ? String(cell) : '';
  return words(cell);
}

/** Parses an ISO date, US `M/D/YYYY` date, or Excel 1900 serial date, rejecting impossible years. */
export function parseOpiDate(cell: BiffCell | undefined): string | null {
  if (cell === null || cell === undefined) return null;

  if (typeof cell === 'number' && Number.isFinite(cell) && cell >= 30_000 && cell <= 70_000) {
    // Excel 1900 serial date (adjusted for Excel's 1900 leap-year bug).
    const utcMs = Date.UTC(1899, 11, 30) + Math.floor(cell) * 86_400_000;
    const d = new Date(utcMs);
    const year = d.getUTCFullYear();
    if (year < MIN_VALID_YEAR || year > MAX_VALID_YEAR) return null;
    const iso = d.toISOString().slice(0, 10);
    return IsoDateSchema.safeParse(iso).success ? iso : null;
  }

  const raw = cellText(cell);
  if (raw === '') return null;

  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/u.exec(raw);
  if (isoMatch !== null) {
    const year = Number(isoMatch[1]);
    if (year < MIN_VALID_YEAR || year > MAX_VALID_YEAR) return null;
    const iso = `${isoMatch[1] ?? ''}-${isoMatch[2] ?? ''}-${isoMatch[3] ?? ''}`;
    return IsoDateSchema.safeParse(iso).success ? iso : null;
  }

  const usMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(raw);
  if (usMatch !== null) {
    const month = Number(usMatch[1]);
    const day = Number(usMatch[2]);
    const year = Number(usMatch[3]);
    if (year < MIN_VALID_YEAR || year > MAX_VALID_YEAR) return null;
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const iso = `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const check = new Date(`${iso}T00:00:00Z`);
    if (
      Number.isNaN(check.getTime()) ||
      check.getUTCFullYear() !== year ||
      check.getUTCMonth() + 1 !== month ||
      check.getUTCDate() !== day
    ) {
      return null;
    }
    return iso;
  }

  return null;
}

/** Normalizes a Montana OPI school system name by stripping trailing level markers like Elem / K-12. */
export function normalizeMtSchoolSystemName(raw: string): string {
  const cleaned = words(raw)
    .replace(/\s+(?:K-12|K\s*-\s*12)(?:\s+Schools?)?$/iu, '')
    .replace(/\s+(?:Elem(?:entary)?|H\s*S|High\s+School)(?:\s+District)?$/iu, '')
    .replace(/\s+Public\s+Schools?$/iu, '')
    .replace(/\s+School\s+System$/iu, '')
    .trim();
  return cleaned === '' ? words(raw) : cleaned;
}

function safeDistrictSite(raw: string): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const host = new URL(url).hostname.toLowerCase();
  for (const blocked of BLOCKED_SITE_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return null;
  }
  return `${new URL(url).origin}/`;
}

function normalizeTrusteeName(raw: string): string {
  const cleaned = words(raw).replace(
    /^(?:Chair(?:man|woman|person)?|Trustee|Mr\.?|Ms\.?|Mrs\.?|Dr\.?)\s+/iu,
    '',
  );
  const comma = /^([^,]+),\s*([^,]+)$/u.exec(cleaned);
  if (comma !== null && !/^(?:Jr\.?|Sr\.?|II|III|IV|V|VI)$/iu.test(comma[2] ?? '')) {
    return words(`${comma[2] ?? ''} ${comma[1] ?? ''}`);
  }
  return cleaned;
}

/**
 * Parses rows from the Montana OPI School System Trustees workbook into `DirectoryRow` records.
 * Reads ONLY `School System Name`, `Website`, `Trustee Name`, `Term Start`, and `Term End`;
 * strictly ignores `Email`, `Phone`, `Clerk Name`, `Clerk Email`, and `Clerk Phone`.
 */
export function parseMtOpiTrusteeRows(
  sheetRows: readonly (readonly BiffCell[])[],
  opts: { readonly sourceUrl: string; readonly readOn: string },
): DirectoryRead {
  const directory = MT_OPI_TRUSTEES.key;
  if (!IsoDateSchema.safeParse(opts.readOn).success) {
    return { kind: 'format', directory, url: opts.sourceUrl };
  }

  let headerIdx = -1;
  let systemCol = -1;
  let websiteCol = -1;
  let trusteeCol = -1;
  let termStartCol = -1;
  let termEndCol = -1;

  for (let i = 0; i < Math.min(sheetRows.length, 15); i += 1) {
    const candidate = (sheetRows[i] ?? []).map((cell) => cellText(cell).toLowerCase());
    const sys = candidate.findIndex(
      (h) => h.includes('school system') || h === 'system name' || h === 'district',
    );
    const tru = candidate.findIndex((h) => h.includes('trustee name') || h === 'trustee');
    const end = candidate.findIndex((h) => h.includes('term end'));
    if (sys >= 0 && tru >= 0 && end >= 0) {
      headerIdx = i;
      systemCol = sys;
      trusteeCol = tru;
      termEndCol = end;
      termStartCol = candidate.findIndex((h) => h.includes('term start'));
      websiteCol = candidate.findIndex((h) => h === 'website' || h.includes('web site'));
      break;
    }
  }

  if (headerIdx < 0) {
    return { kind: 'format', directory, url: opts.sourceUrl };
  }

  const bySystem = new Map<
    string,
    {
      readonly systemName: string;
      readonly trustees: Map<string, { readonly name: string; readonly row: DirectoryRow }>;
    }
  >();
  const unreadLines: string[] = [];

  for (const row of sheetRows.slice(headerIdx + 1)) {
    const rawSystem = cellText(row[systemCol]);
    const rawTrustee = cellText(row[trusteeCol]);
    if (rawSystem === '' || rawTrustee === '') continue;

    const systemName = normalizeMtSchoolSystemName(rawSystem);
    const termEnd = parseOpiDate(row[termEndCol]);
    const termStart = termStartCol >= 0 ? parseOpiDate(row[termStartCol]) : null;

    // Require a valid term end within the one-year reader floor so stage 9 decides recent holds.
    if (termEnd === null || isTermEndBeyondReaderFloor(termEnd, opts.readOn)) {
      unreadLines.push(`MT ${systemName}: dropped expired or invalid term end`);
      continue;
    }
    if (termStart !== null && termStart > termEnd) {
      unreadLines.push(`MT ${systemName}: dropped inconsistent term dates`);
      continue;
    }

    const cleanedName = normalizeTrusteeName(rawTrustee);
    if (cleanedName === '' || BLOCKED_NAME_RE.test(cleanedName)) {
      unreadLines.push(`MT ${systemName}: skipped placeholder trustee`);
      continue;
    }

    const holder = holderName(cleanedName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(cleanedName, holder)
    ) {
      unreadLines.push(`MT ${systemName}: unparsed trustee name`);
      continue;
    }

    const unitSite = websiteCol >= 0 ? safeDistrictSite(cellText(row[websiteCol])) : null;
    const sysKey = systemName.toLowerCase();
    let bucket = bySystem.get(sysKey);
    if (bucket === undefined) {
      bucket = { systemName, trustees: new Map() };
      bySystem.set(sysKey, bucket);
    }

    const personId = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
    const existing = bucket.trustees.get(personId);
    // Deduplicate trustees serving joint elementary + high school boards, keeping the latest termEnd.
    if (existing !== undefined && (existing.row.termEnd ?? '') >= termEnd) continue;

    bucket.trustees.set(personId, {
      name: holder.full,
      row: directoryRow({
        directory,
        unit: {
          state: 'MT',
          name: systemName,
          kind: 'school_district',
          county: null,
        },
        officeTitle: 'School Trustee',
        bodyName: 'Board of Trustees',
        holder,
        termStart,
        termEnd,
        selection: 'elected',
        unitSite,
        sourceUrl: opts.sourceUrl,
        quote: words(
          `${systemName} | Trustee | ${holder.full} | ${termStart ?? '?'} to ${termEnd}`,
        ),
        readOn: opts.readOn,
      }),
    });
  }

  const rawRows: DirectoryRow[] = [];
  for (const sys of [...bySystem.values()].sort((a, b) => byteOrder(a.systemName, b.systemName))) {
    if (sys.trustees.size > MT_MAX_TRUSTEES_PER_SYSTEM) {
      unreadLines.push(
        `MT ${sys.systemName}: held oversized board (${String(sys.trustees.size)} > ${String(MT_MAX_TRUSTEES_PER_SYSTEM)})`,
      );
      continue;
    }
    const sorted = [...sys.trustees.values()].sort((a, b) => byteOrder(a.name, b.name));
    for (const entry of sorted) rawRows.push(entry.row);
  }

  const cleaned = cleanRows(rawRows);
  if (cleaned.rows.length === 0) {
    return { kind: 'format', directory, url: opts.sourceUrl };
  }

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}

export type MtOpiExpiredTrustee = {
  readonly systemName: string;
  readonly holder: NonNullable<ReturnType<typeof holderName>>;
  readonly termStart: string | null;
  readonly expiredTermEnd: string;
};

/**
 * Extracts Montana OPI trustees whose printed `Term End` fell on or after `minExpiredDate` and
 * strictly before `readOn` (e.g. May 2026 terms not yet updated in the state spreadsheet).
 * Discards all contact/clerk columns immediately; intended strictly for reconciliation against
 * June 2026 or later Montana school audits.
 */
export function parseMtOpiExpiredTrustees(
  sheetRows: readonly (readonly BiffCell[])[],
  opts: { readonly readOn: string; readonly minExpiredDate?: string },
): readonly MtOpiExpiredTrustee[] {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return [];
  const minExpiredDate = opts.minExpiredDate ?? `${String(Number(opts.readOn.slice(0, 4)))}-01-01`;

  let headerIdx = -1;
  let systemCol = -1;
  let trusteeCol = -1;
  let termStartCol = -1;
  let termEndCol = -1;

  for (let i = 0; i < Math.min(sheetRows.length, 15); i += 1) {
    const candidate = (sheetRows[i] ?? []).map((cell) => cellText(cell).toLowerCase());
    const sys = candidate.findIndex(
      (h) => h.includes('school system') || h === 'system name' || h === 'district',
    );
    const tru = candidate.findIndex((h) => h.includes('trustee name') || h === 'trustee');
    const end = candidate.findIndex((h) => h.includes('term end'));
    if (sys >= 0 && tru >= 0 && end >= 0) {
      headerIdx = i;
      systemCol = sys;
      trusteeCol = tru;
      termEndCol = end;
      termStartCol = candidate.findIndex((h) => h.includes('term start'));
      break;
    }
  }
  if (headerIdx < 0) return [];

  const deduped = new Map<string, MtOpiExpiredTrustee>();
  for (const row of sheetRows.slice(headerIdx + 1)) {
    const rawSystem = cellText(row[systemCol]);
    const rawTrustee = cellText(row[trusteeCol]);
    if (rawSystem === '' || rawTrustee === '') continue;

    const termEnd = parseOpiDate(row[termEndCol]);
    if (termEnd === null || termEnd >= opts.readOn || termEnd < minExpiredDate) continue;

    const termStart = termStartCol >= 0 ? parseOpiDate(row[termStartCol]) : null;
    if (termStart !== null && termStart > termEnd) continue;

    const cleanedName = normalizeTrusteeName(rawTrustee);
    if (cleanedName === '' || BLOCKED_NAME_RE.test(cleanedName)) continue;

    const holder = holderName(cleanedName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(cleanedName, holder)
    ) {
      continue;
    }

    const systemName = normalizeMtSchoolSystemName(rawSystem);
    const key = `${systemName.toLowerCase()}|${nameKey(holder.first, holder.last) ?? holder.full.toLowerCase()}`;
    const existing = deduped.get(key);
    if (existing !== undefined && existing.expiredTermEnd >= termEnd) continue;
    deduped.set(key, {
      systemName,
      holder,
      termStart,
      expiredTermEnd: termEnd,
    });
  }

  return [...deduped.values()].sort(
    (a, b) => byteOrder(a.systemName, b.systemName) || byteOrder(a.holder.full, b.holder.full),
  );
}

/** Parses a raw Montana OPI BIFF8 `.xls` binary buffer strictly in memory. */
export function parseMtOpiTrusteeWorkbook(
  xlsBytes: Uint8Array,
  opts: { readonly sourceUrl: string; readonly readOn: string },
): DirectoryRead {
  try {
    const sheets = readBiffWorkbook(xlsBytes);
    const firstSheet = sheets[0];
    if (firstSheet === undefined || firstSheet.rows.length === 0) {
      return { kind: 'format', directory: MT_OPI_TRUSTEES.key, url: opts.sourceUrl };
    }
    return parseMtOpiTrusteeRows(firstSheet.rows, opts);
  } catch {
    return { kind: 'format', directory: MT_OPI_TRUSTEES.key, url: opts.sourceUrl };
  }
}

type StreamBytesOutcome =
  | { readonly kind: 'ok'; readonly url: string; readonly bytes: Uint8Array }
  | { readonly kind: 'refused'; readonly url: string; readonly status: number | null }
  | { readonly kind: 'deferred' }
  | { readonly kind: 'fetch_error'; readonly url: string };

async function streamBytes(
  ctx: RunContext,
  url: string,
  formBody?: string,
): Promise<StreamBytesOutcome> {
  const chunks: Uint8Array[] = [];
  const res = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'MT',
      maxBytes: MAX_BYTES,
      transientStream: true,
      ...(formBody !== undefined
        ? {
            method: 'POST' as const,
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: Buffer.from(formBody, 'utf8'),
          }
        : {}),
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (res.kind !== 'streamed') return failureOf(url, res);
  if (res.aborted || res.status !== 200) return { kind: 'fetch_error', url };
  return { kind: 'ok', url: res.finalUrl, bytes: Buffer.concat(chunks) };
}

function encodeForm(
  hiddenFields: Readonly<Record<string, string>>,
  buttonName: string,
  buttonValue: string,
): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(hiddenFields)) {
    params.set(k, v);
  }
  params.set(buttonName, buttonValue);
  return params.toString();
}

/**
 * Executes the two-step Montana OPI WebForms postback (`btnShowReport`, then `btnExcel`)
 * strictly in memory and parses the BIFF8 `.xls` trustee workbook.
 */
export async function readMtOpiTrustees(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MT_OPI_TRUSTEES.key;

  const landing = await streamBytes(ctx, MT_OPI_TRUSTEES_URL);
  if (landing.kind !== 'ok') return readFailure(directory, landing);

  const initialHidden = extractOpiHiddenFields(Buffer.from(landing.bytes).toString('utf8'));
  if (!initialHidden['__VIEWSTATE']) {
    return { kind: 'format', directory, url: MT_OPI_TRUSTEES_URL };
  }

  const showReportBody = encodeForm(
    initialHidden,
    'ctl00$ContentPlaceHolder1$btnShowReport',
    'Show Report',
  );
  const reportRes = await streamBytes(ctx, MT_OPI_TRUSTEES_URL, showReportBody);
  if (reportRes.kind !== 'ok') return readFailure(directory, reportRes);

  const reportHidden = extractOpiHiddenFields(Buffer.from(reportRes.bytes).toString('utf8'));
  if (!reportHidden['__VIEWSTATE']) {
    return { kind: 'format', directory, url: MT_OPI_TRUSTEES_URL };
  }

  const excelBody = encodeForm(
    reportHidden,
    'ctl00$ContentPlaceHolder1$btnExcel',
    'Create Excel Spreadsheet',
  );
  const xlsRes = await streamBytes(ctx, MT_OPI_TRUSTEES_URL, excelBody);
  if (xlsRes.kind !== 'ok') return readFailure(directory, xlsRes);

  const parsed = parseMtOpiTrusteeWorkbook(xlsRes.bytes, {
    sourceUrl: MT_OPI_TRUSTEES_URL,
    readOn: ctx.today,
  });
  if (parsed.kind !== 'ok') return parsed;

  return {
    ...parsed,
    counts: {
      ...parsed.counts,
      documents: 3,
    },
  };
}
