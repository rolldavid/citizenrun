// Washoe County, Nevada candidate filings adapter (`nv-washoe`): discovers the official candidate
// workbook `.xlsx` linked from Washoe County's primary election archive on `washoecounty.gov`,
// reads shared strings and 1900-system Excel serial dates synchronously via `xlsx-sync.ts`,
// strictly allow-lists ONLY public filing columns (dropping phone, email, address, and mailing
// columns before persistence), preserves the `In Primary` tri-state (`YES`, `NO`, `Elected`),
// preserves `filingAuthority` (`County`, `State`, `City of Reno`, `City of Sparks`), and separates
// office-level `Nonpartisan` from candidate-level `No Political Party`.
import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import { IsoDateSchema, looksPersonal, normaliseOfficeText } from '@citizenrun/shared';
import type { AllowedFilingRow, CandidacyStatusFromFiling, ElectionKind } from '@citizenrun/shared';
import type { Fetcher, StreamMeta, StreamResult } from '../../../lib/fetch/types.ts';
import { XlsxFormatError, writeXlsx } from '../../../lib/xlsx.ts';
import { readFirstSheetSync } from '../../../lib/xlsx-sync.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type {
  AdapterContext,
  FilingAdapter,
  ParseContext,
  ParseResult,
  ParsedFiling,
  RawSnapshot,
} from '../../types.ts';

export const NV_WASHOE_SOURCE_ID = 'nv-washoe';
export const NV_WASHOE_STATE = 'NV';
export const NV_WASHOE_ARCHIVE_URL =
  'https://www.washoecounty.gov/voters/information/2026-primary.php';

/** Default Nevada primary election date for the 2026 cycle (second Tuesday in June, NRS 293.175). */
export const NV_WASHOE_DEFAULT_ELECTION_DATE = '2026-06-09';

/** Strictly allow-listed public columns from Washoe County candidate workbooks. */
export const NV_WASHOE_PUBLIC_COLUMNS: readonly string[] = [
  'Office',
  'Position',
  'Filing Authority',
  'Candidate Name',
  'Party',
  'Date Filed',
  'In Primary',
];

/** Non-public contact/address columns that are never read or persisted (D-084). */
export const NV_WASHOE_FORBIDDEN_COLUMNS: readonly string[] = [
  'Phone',
  'Telephone',
  'Cell',
  'Email',
  'E-Mail',
  'Address',
  'Mailing Address',
  'Residence Address',
  'Street Address',
  'City',
  'State',
  'Zip',
  'Zip Code',
  'Website',
  'Fax',
];

const MAX_HTML_BYTES = 2_000_000;
const MAX_XLSX_BYTES = 20_000_000;
const EXCEL_EPOCH_1900_MS = Date.UTC(1899, 11, 30);
const EXCEL_EPOCH_PRE_LEAP_BUG_MS = Date.UTC(1899, 11, 31);
const MS_PER_DAY = 86_400_000;

/** Known Washoe County filing authorities (`County`, `State`, `City of Reno`, `City of Sparks`, or printed string). */
export type WashoeFilingAuthority = string;

export type WashoeInPrimary = 'yes' | 'no' | 'elected';

export type WashoeRowStatus = 'on_ballot' | 'filed' | 'unopposed';

export type WashoeEvidenceStage = 'filing' | 'primary_ballot' | 'unopposed_declaration';

export type WashoeWorkbookRow = {
  readonly electionDate: string;
  readonly filingAuthority: WashoeFilingAuthority;
  readonly office: string;
  readonly position: string | null;
  readonly candidateName: string;
  readonly party: string | null;
  readonly rawParty: string | null;
  readonly officeNonpartisan: boolean;
  readonly filedOn: string | null;
  readonly inPrimary: WashoeInPrimary;
  readonly status: WashoeRowStatus;
  readonly evidenceStage: WashoeEvidenceStage;
  readonly heldForElectionEvidence: boolean;
  readonly sourceUrl: string;
};

export type WashoeWorkbookParseOptions = {
  readonly electionDate?: string;
  readonly sourceUrl?: string;
};

export type WashoeWorkbookParseResult = {
  readonly rows: readonly WashoeWorkbookRow[];
  readonly errors: number;
  readonly skippedDuplicates: number;
  readonly headerRowIndex: number;
  readonly partyLabels: readonly string[];
  readonly statusLabels: readonly string[];
};

function clean(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/gu, ' ').trim();
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function normalizeHeader(value: string | null | undefined): string {
  return clean(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

/**
 * Discovers the Washoe County candidate `.xlsx` workbook link from the primary archive HTML,
 * strictly enforcing `https:` and the `washoecounty.gov` host.
 */
export function discoverWashoeWorkbookUrl(
  html: string,
  baseUrl: string = NV_WASHOE_ARCHIVE_URL,
): string | null {
  const $ = load(html);
  const candidates: { readonly url: string; readonly score: number }[] = [];

  $('a[href]').each((_, element) => {
    const href = clean($(element).attr('href'));
    if (href === '') return;
    let parsed: URL;
    try {
      parsed = new URL(href, baseUrl);
    } catch {
      return;
    }
    if (parsed.protocol !== 'https:') return;
    const host = parsed.hostname.toLowerCase();
    if (host !== 'washoecounty.gov' && host !== 'www.washoecounty.gov') return;
    if (!/\.xlsx$/iu.test(parsed.pathname)) return;

    const text = clean($(element).text()).toLowerCase();
    const pathLower = decodeURIComponent(parsed.pathname).toLowerCase();
    let score = 1;
    if (pathLower.includes('candidate') || text.includes('candidate')) score += 4;
    if (pathLower.includes('washoe')) score += 2;
    if (pathLower.includes('202')) score += 1;
    candidates.push({ url: parsed.toString(), score });
  });

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score || byteOrder(a.url, b.url));
  return candidates[0]?.url ?? null;
}

/**
 * Converts an Excel 1900-date-system serial number (accounting for Excel's 1900 leap-year bug at
 * serial 60) or formatted date string (`YYYY-MM-DD`, `M/D/YYYY`, `M/D/YY`) into `YYYY-MM-DD`.
 */
export function excelSerialToIsoDate(raw: string | null | undefined): string | null {
  const text = clean(raw);
  if (text === '') return null;

  if (/^\d{4}-\d{2}-\d{2}$/u.test(text)) {
    return IsoDateSchema.safeParse(text).success ? text : null;
  }

  const usDate = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?:\s+.*)?$/u.exec(text);
  if (usDate !== null) {
    const month = Number(usDate[1]);
    const day = Number(usDate[2]);
    let year = Number(usDate[3]);
    if (year < 100) year += 2000;
    const check = new Date(Date.UTC(year, month - 1, day));
    if (
      check.getUTCFullYear() === year &&
      check.getUTCMonth() === month - 1 &&
      check.getUTCDate() === day
    ) {
      return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
    return null;
  }

  if (/^\d+(?:\.\d+)?$/u.test(text)) {
    const serial = Math.floor(Number(text));
    // Serial 60 is the non-existent 1900-02-29 in Excel's 1900 date system.
    if (!Number.isFinite(serial) || serial < 1 || serial === 60 || serial > 100_000) {
      return null;
    }
    const baseMs = serial < 60 ? EXCEL_EPOCH_PRE_LEAP_BUG_MS : EXCEL_EPOCH_1900_MS;
    const iso = new Date(baseMs + serial * MS_PER_DAY).toISOString().slice(0, 10);
    return IsoDateSchema.safeParse(iso).success ? iso : null;
  }

  return null;
}

/** Normalizes Washoe County's printed filing authority while keeping statewide & municipal scope intact. */
export function normalizeWashoeAuthority(raw: string | null | undefined): WashoeFilingAuthority {
  const text = clean(raw);
  if (text === '') return 'County';
  const lower = text.toLowerCase();
  if (lower === 'county' || lower === 'washoe' || lower === 'washoe county') return 'County';
  if (
    lower === 'state' ||
    lower === 'state of nevada' ||
    lower === 'nevada' ||
    lower === 'sos' ||
    lower === 'secretary of state'
  ) {
    return 'State';
  }
  if (lower === 'reno' || lower === 'city of reno') return 'City of Reno';
  if (lower === 'sparks' || lower === 'city of sparks') return 'City of Sparks';
  return text;
}

/**
 * Classifies Washoe party strings, strictly separating office-level `Nonpartisan` from
 * candidate-level `No Political Party` registration.
 */
export function classifyWashoeParty(raw: string | null | undefined): {
  readonly party: string | null;
  readonly rawParty: string | null;
  readonly officeNonpartisan: boolean;
} {
  const text = clean(raw);
  if (text === '') {
    return { party: null, rawParty: null, officeNonpartisan: false };
  }
  const lower = text.toLowerCase();
  if (
    lower === 'nonpartisan' ||
    lower === 'non-partisan' ||
    lower === 'nonpartisan office' ||
    lower === 'np'
  ) {
    return { party: 'nonpartisan', rawParty: text, officeNonpartisan: true };
  }
  if (
    lower === 'no political party' ||
    lower === 'npp' ||
    lower === 'no party' ||
    lower === 'non-affiliated' ||
    lower === 'unaffiliated'
  ) {
    return { party: 'independent', rawParty: text, officeNonpartisan: false };
  }
  if (
    lower === 'democratic' ||
    lower === 'democratic party' ||
    lower === 'democrat' ||
    lower === 'dem' ||
    lower === 'd'
  ) {
    return { party: 'democratic', rawParty: text, officeNonpartisan: false };
  }
  if (lower === 'republican' || lower === 'republican party' || lower === 'rep' || lower === 'r') {
    return { party: 'republican', rawParty: text, officeNonpartisan: false };
  }
  if (
    lower === 'libertarian' ||
    lower === 'libertarian party' ||
    lower === 'libertarian party of nevada' ||
    lower === 'lib' ||
    lower === 'l' ||
    lower === 'lpn'
  ) {
    return { party: 'libertarian', rawParty: text, officeNonpartisan: false };
  }
  if (
    lower === 'independent american' ||
    lower === 'independent american party' ||
    lower === 'iap'
  ) {
    return { party: 'other', rawParty: text, officeNonpartisan: false };
  }
  if (lower === 'independent' || lower === 'ind') {
    return { party: 'independent', rawParty: text, officeNonpartisan: false };
  }
  if (lower === 'green' || lower === 'green party' || lower === 'grn') {
    return { party: 'green', rawParty: text, officeNonpartisan: false };
  }
  return { party: 'other', rawParty: text, officeNonpartisan: false };
}

/**
 * Maps Washoe's `In Primary` tri-state strictly:
 * - `YES` -> `on_ballot`
 * - `NO` -> `filed` (`NO` alone conveys no withdrawal)
 * - `Elected` -> `unopposed` (held for election & service evidence, never immediately seated)
 */
export function classifyWashoeInPrimary(raw: string | null | undefined): {
  readonly inPrimary: WashoeInPrimary;
  readonly status: WashoeRowStatus;
  readonly evidenceStage: WashoeEvidenceStage;
  readonly heldForElectionEvidence: boolean;
} | null {
  const lower = clean(raw).toLowerCase();
  if (lower === 'yes' || lower === 'y') {
    return {
      inPrimary: 'yes',
      status: 'on_ballot',
      evidenceStage: 'primary_ballot',
      heldForElectionEvidence: false,
    };
  }
  if (lower === 'no' || lower === 'n') {
    return {
      inPrimary: 'no',
      status: 'filed',
      evidenceStage: 'filing',
      heldForElectionEvidence: false,
    };
  }
  if (lower === 'elected' || lower === 'unopposed' || lower === 'elected unopposed') {
    return {
      inPrimary: 'elected',
      status: 'unopposed',
      evidenceStage: 'unopposed_declaration',
      heldForElectionEvidence: true,
    };
  }
  return null;
}

type ColumnMap = {
  readonly office: number;
  readonly position: number;
  readonly authority: number;
  readonly candidate: number;
  readonly party: number;
  readonly dateFiled: number;
  readonly inPrimary: number;
};

function matchColumnMap(row: readonly (string | null)[]): ColumnMap | null {
  const normalized = row.map(normalizeHeader);
  const findCol = (predicates: readonly ((h: string) => boolean)[]): number => {
    for (const pred of predicates) {
      const idx = normalized.findIndex((h) => h !== '' && pred(h));
      if (idx >= 0) return idx;
    }
    return -1;
  };

  const office = findCol([
    (h) => h === 'office' || h === 'office sought' || h === 'office title' || h === 'contest',
  ]);
  const position = findCol([
    (h) => h === 'position' || h === 'district' || h === 'seat' || h === 'ward' || h === 'dept',
    (h) => h.includes('department') || h.includes('division'),
  ]);
  const authority = findCol([
    (h) =>
      h === 'filing authority' ||
      h === 'filing office' ||
      h === 'authority' ||
      h === 'jurisdiction',
    (h) => h.includes('filing authority') || h.includes('filing jurisdiction'),
  ]);
  const candidate = findCol([
    (h) =>
      h === 'candidate name' ||
      h === 'name on ballot' ||
      h === 'candidate' ||
      h === 'name' ||
      h === 'ballot name',
    (h) => h.includes('candidate') && !h.includes('id') && !h.includes('email'),
  ]);
  const party = findCol([
    (h) =>
      h === 'party' ||
      h === 'party or nonpartisan office' ||
      h === 'political party' ||
      h === 'party affiliation',
    (h) => h.includes('party'),
  ]);
  const dateFiled = findCol([
    (h) =>
      h === 'date filed' ||
      h === 'filed date' ||
      h === 'filing date' ||
      h === 'filed' ||
      h === 'date',
    (h) => h.includes('date') && h.includes('file'),
  ]);
  const inPrimary = findCol([
    (h) => h === 'in primary' || h === 'primary' || h === 'status',
    (h) => h.includes('primary') || h === 'in primary election',
  ]);

  if (office < 0 || candidate < 0) return null;
  return { office, position, authority, candidate, party, dateFiled, inPrimary };
}

function inferElectionDateFromPreamble(
  sheetRows: readonly (readonly (string | null)[])[],
  headerRowIndex: number,
  fallback: string,
): string {
  for (let i = 0; i < headerRowIndex; i += 1) {
    const line = (sheetRows[i] ?? []).map((cell) => clean(cell)).join(' ');
    const yearMatch = /\b(20\d{2})\b/u.exec(line);
    if (yearMatch?.[1] === '2026') return '2026-06-09';
    if (yearMatch?.[1]) {
      const year = Number(yearMatch[1]);
      // Nevada primary is the second Tuesday in June (NRS 293.175).
      const june1 = new Date(Date.UTC(year, 5, 1));
      const firstTue = 1 + ((9 - june1.getUTCDay()) % 7);
      const secondTue = firstTue + 7;
      return `${String(year)}-06-${String(secondTue).padStart(2, '0')}`;
    }
  }
  return fallback;
}

/**
 * Pure: parses Washoe County candidate `.xlsx` bytes via `xlsx-sync.ts`, allowing only public
 * filing columns, reading shared strings and Excel serial dates, and deduplicating by
 * `(election, filingAuthority, office, position, candidate, evidenceStage)`.
 */
export function parseWashoeWorkbookRows(
  xlsxBytes: Uint8Array,
  options: WashoeWorkbookParseOptions = {},
): WashoeWorkbookParseResult {
  let sheetRows: (string | null)[][];
  try {
    sheetRows = readFirstSheetSync(xlsxBytes);
  } catch (error) {
    if (error instanceof XlsxFormatError) {
      throw new FilingFormatError(`Washoe workbook is not a readable xlsx file: ${error.message}`);
    }
    throw error;
  }

  let headerRowIndex = -1;
  let columns: ColumnMap | null = null;
  const maxHeaderScan = Math.min(sheetRows.length, 6);
  for (let i = 0; i < maxHeaderScan; i += 1) {
    const candidateMap = matchColumnMap(sheetRows[i] ?? []);
    if (candidateMap !== null) {
      headerRowIndex = i;
      columns = candidateMap;
      break;
    }
  }

  if (headerRowIndex < 0 || columns === null) {
    throw new FilingFormatError(
      'Washoe workbook is missing required public header columns (Office, Candidate Name)',
    );
  }

  const electionDate =
    options.electionDate ??
    inferElectionDateFromPreamble(sheetRows, headerRowIndex, NV_WASHOE_DEFAULT_ELECTION_DATE);
  const sourceUrl = options.sourceUrl ?? NV_WASHOE_ARCHIVE_URL;

  const deduped = new Map<string, WashoeWorkbookRow>();
  const partyLabels = new Set<string>();
  const statusLabels = new Set<string>();
  let errors = 0;
  let skippedDuplicates = 0;

  for (let i = headerRowIndex + 1; i < sheetRows.length; i += 1) {
    const row = sheetRows[i] ?? [];
    const office = clean(row[columns.office]);
    const candidateName = clean(row[columns.candidate]);
    if (office === '' && candidateName === '') continue;
    if (office === '' || candidateName === '') {
      errors += 1;
      continue;
    }

    const position = columns.position >= 0 ? clean(row[columns.position]) || null : null;
    const filingAuthority =
      columns.authority >= 0 ? normalizeWashoeAuthority(row[columns.authority]) : 'County';
    const rawPartyCell = columns.party >= 0 ? clean(row[columns.party]) : '';
    const rawDateCell = columns.dateFiled >= 0 ? clean(row[columns.dateFiled]) : '';
    const rawInPrimaryCell = columns.inPrimary >= 0 ? clean(row[columns.inPrimary]) : '';

    if (rawPartyCell !== '') partyLabels.add(rawPartyCell);
    if (rawInPrimaryCell !== '') statusLabels.add(rawInPrimaryCell);

    const primaryInfo =
      rawInPrimaryCell === ''
        ? {
            inPrimary: 'no' as const,
            status: 'filed' as const,
            evidenceStage: 'filing' as const,
            heldForElectionEvidence: false,
          }
        : classifyWashoeInPrimary(rawInPrimaryCell);
    if (primaryInfo === null) {
      errors += 1;
      continue;
    }

    const partyInfo = classifyWashoeParty(rawPartyCell);
    const officeNonpartisan = partyInfo.officeNonpartisan || /\bnon-?partisan\b/iu.test(office);
    const filedOn = rawDateCell === '' ? null : excelSerialToIsoDate(rawDateCell);
    if (rawDateCell !== '' && filedOn === null) {
      errors += 1;
      continue;
    }

    const publicFields = [office, position, filingAuthority, candidateName, partyInfo.rawParty];
    if (publicFields.some((val) => val !== null && looksPersonal(val))) {
      errors += 1;
      continue;
    }

    const record: WashoeWorkbookRow = {
      electionDate,
      filingAuthority,
      office,
      position,
      candidateName,
      party: partyInfo.party,
      rawParty: partyInfo.rawParty,
      officeNonpartisan,
      filedOn,
      inPrimary: primaryInfo.inPrimary,
      status: primaryInfo.status,
      evidenceStage: primaryInfo.evidenceStage,
      heldForElectionEvidence: primaryInfo.heldForElectionEvidence,
      sourceUrl,
    };

    const dedupeKey = [
      electionDate,
      filingAuthority.toLowerCase(),
      normaliseOfficeText(office),
      normaliseOfficeText(position ?? ''),
      candidateName.toLowerCase(),
      record.evidenceStage,
    ].join('|');

    const prev = deduped.get(dedupeKey);
    if (prev !== undefined) {
      skippedDuplicates += 1;
      continue;
    }
    deduped.set(dedupeKey, record);
  }

  return {
    rows: [...deduped.values()],
    errors,
    skippedDuplicates,
    headerRowIndex,
    partyLabels: [...partyLabels].sort(byteOrder),
    statusLabels: [...statusLabels].sort(byteOrder),
  };
}

function toFilingStatus(row: WashoeWorkbookRow): CandidacyStatusFromFiling {
  switch (row.status) {
    case 'on_ballot':
      return 'on_ballot';
    case 'filed':
      return 'filed';
    case 'unopposed':
      // Unopposed / "Elected" filings remain `qualified` in filings and are held for election
      // & service evidence rather than promoted directly to seated officeholders.
      return 'qualified';
  }
}

function resolveWashoeOfficeHint(row: WashoeWorkbookRow, parse: ParseContext): string | null {
  const target = normaliseOfficeText(
    row.position !== null ? `${row.office} ${row.position}` : row.office,
  );
  const active = parse.offices.filter((o) => !o.placeholder);
  const authorityNorm = normaliseOfficeText(row.filingAuthority);

  const authorityJurKeys = new Set(
    parse.jurisdictions
      .filter((j) => {
        const jurNorm = normaliseOfficeText(j.name);
        if (row.filingAuthority === 'State') return j.kind === 'state';
        if (row.filingAuthority === 'County') {
          return j.kind === 'county' && jurNorm.includes('washoe');
        }
        return jurNorm === authorityNorm || jurNorm === authorityNorm.replace(/^city of /u, '');
      })
      .map((j) => j.key),
  );

  const scoped =
    authorityJurKeys.size > 0
      ? active.filter((o) => authorityJurKeys.has(o.jurisdictionKey))
      : active;

  const exact = scoped.filter((o) => normaliseOfficeText(o.title) === target);
  if (exact.length === 1) return exact[0]?.slug ?? null;

  const loose = scoped.filter((o) => {
    const titleNorm = normaliseOfficeText(o.title);
    return titleNorm.includes(target) || target.includes(titleNorm);
  });
  return loose.length === 1 ? (loose[0]?.slug ?? null) : null;
}

/** Pure: parses a Washoe County candidate `.xlsx` snapshot into allow-listed `ParsedFiling` rows. */
export function parseNvWashoe(raw: Uint8Array, parse: ParseContext): ParseResult {
  const parsed = parseWashoeWorkbookRows(raw);
  const filings = new Map<string, ParsedFiling>();
  let errors = parsed.errors;

  for (const rec of parsed.rows) {
    const nameFormat: 'last_first' | 'first_last' = rec.candidateName.includes(',')
      ? 'last_first'
      : 'first_last';
    const officeText = rec.position !== null ? `${rec.office} - ${rec.position}` : rec.office;
    const row: AllowedFilingRow = {
      name: rec.candidateName,
      ...nameParts(rec.candidateName, nameFormat),
      office_text: officeText,
      district_text: rec.position,
      jurisdiction_text: rec.filingAuthority,
      party: rec.party,
      filed_on: rec.filedOn,
      status: toFilingStatus(rec),
      election_date: rec.electionDate,
      source_url: rec.sourceUrl,
    };

    if (Object.values(row).some((v) => typeof v === 'string' && looksPersonal(v))) {
      errors += 1;
      continue;
    }

    const electionKind: ElectionKind = 'primary';
    const officeHint = resolveWashoeOfficeHint(rec, parse);
    const key = filingKey({
      state: NV_WASHOE_STATE,
      source: NV_WASHOE_SOURCE_ID,
      electionDate: row.election_date,
      officeText: `${rec.filingAuthority} | ${row.office_text}`,
      rawName: row.name,
    });
    const seen = filings.get(key);
    if (seen === undefined) {
      filings.set(key, { row, electionKind, officeHint, facts: [] });
    } else if (JSON.stringify(seen.row) !== JSON.stringify(row)) {
      errors += 1;
    }
  }

  return {
    rows: [...filings.values()],
    errors,
    partyLabels: parsed.partyLabels,
    statusLabels: parsed.statusLabels,
    ...(filings.size === 0 && parsed.rows.length === 0 && errors === 0
      ? { listedEmpty: true }
      : {}),
  };
}

function streamError(result: Exclude<StreamResult, { kind: 'streamed' }>): FilingFetchError {
  switch (result.kind) {
    case 'disallowed':
      return new FilingFetchError('disallowed');
    case 'challenge':
      return new FilingFetchError('challenge');
    case 'error':
    case 'not_modified':
      return new FilingFetchError('fetch_failed');
  }
}

async function streamBytes(fetcher: Fetcher, url: string, maxBytes: number): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let responseMeta: StreamMeta | null = null;
  const result = await fetcher.stream(
    {
      url,
      class: 'adapter',
      state: NV_WASHOE_STATE,
      purpose: `stream:${NV_WASHOE_SOURCE_ID}`,
      maxBytes,
      transientStream: true,
    },
    async (body, meta) => {
      responseMeta = meta;
      if (meta.status !== 200) return 'abort';
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') throw streamError(result);
  if (result.aborted || (responseMeta as StreamMeta | null)?.status !== 200) {
    throw new FilingFetchError('fetch_failed');
  }
  return new Uint8Array(Buffer.concat(chunks));
}

/**
 * Sanitizes a raw Washoe County workbook in memory so only the allow-listed public columns are
 * written to the persisted `.xlsx` snapshot (Row 3 headers, Rows 4+ data, zero PII columns).
 */
export async function sanitizeWashoeWorkbook(
  rawXlsx: Uint8Array,
  options: WashoeWorkbookParseOptions = {},
): Promise<Uint8Array> {
  const parsed = parseWashoeWorkbookRows(rawXlsx, options);
  const year = parsed.rows[0]?.electionDate.slice(0, 4) ?? '2026';
  const rows: (string | number | null)[][] = [
    [`Washoe County ${year} Primary Candidates (Public Columns Only)`],
    [null],
    [...NV_WASHOE_PUBLIC_COLUMNS],
    ...parsed.rows.map((r) => [
      r.office,
      r.position,
      r.filingAuthority,
      r.candidateName,
      r.rawParty,
      r.filedOn,
      r.inPrimary === 'yes' ? 'YES' : r.inPrimary === 'elected' ? 'Elected' : 'NO',
    ]),
  ];
  return writeXlsx([{ name: 'Candidates', rows }]);
}

/**
 * Fetches Washoe County's primary archive page, discovers the candidate `.xlsx` workbook, strips
 * all contact/address columns in memory, and stores the sanitized workbook snapshot.
 */
export async function fetchNvWashoe(
  ctx: AdapterContext,
  fetcher: Fetcher = ctx.run.fetcher,
): Promise<RawSnapshot | null> {
  const archiveBytes = await streamBytes(fetcher, NV_WASHOE_ARCHIVE_URL, MAX_HTML_BYTES);
  const html = new TextDecoder('utf-8').decode(archiveBytes);
  const workbookUrl = discoverWashoeWorkbookUrl(html, NV_WASHOE_ARCHIVE_URL);
  if (workbookUrl === null) {
    throw new FilingFetchError('fetch_failed', 'Washoe archive page links no candidate workbook');
  }
  const rawWorkbook = await streamBytes(fetcher, workbookUrl, MAX_XLSX_BYTES);
  const sanitized = await sanitizeWashoeWorkbook(rawWorkbook, { sourceUrl: workbookUrl });
  const sha256 = createHash('sha256').update(sanitized).digest('hex');

  if (ctx.previous !== null && ctx.previous.sha256 === sha256) {
    return null;
  }

  return putRawSnapshot(ctx.run.bucket, {
    state: NV_WASHOE_STATE,
    source: NV_WASHOE_SOURCE_ID,
    now: ctx.run.now,
    ext: 'xlsx',
    body: sanitized,
    url: workbookUrl,
    status: 200,
    parts: [NV_WASHOE_ARCHIVE_URL, workbookUrl],
  });
}

export function createNvWashoe(deps: { readonly fetcher: Fetcher | null }): FilingAdapter {
  return {
    id: NV_WASHOE_SOURCE_ID,
    state: NV_WASHOE_STATE,
    class: 'single_file',
    conditional: false,
    coversLocalOffices: true,
    fetch: (ctx) => fetchNvWashoe(ctx, deps.fetcher ?? ctx.run.fetcher),
    parse: parseNvWashoe,
  };
}

export const nvWashoe: FilingAdapter = createNvWashoe({ fetcher: null });
