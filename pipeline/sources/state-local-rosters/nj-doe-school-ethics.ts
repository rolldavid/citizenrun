// New Jersey School Ethics Commission public filing directory reader.
//
// Reads public county district lists and per-district school official filing
// lists from the New Jersey Department of Education School Ethics service:
// - Public portal: https://homeroom6.doe.nj.gov/secpublic/secpublic
// - County districts: https://homeroom4.doe.nj.gov/schoolethics/county/<cc>/districts
// - District filings: https://homeroom4.doe.nj.gov/schoolethics/filings?districtCode=<dddd>
//
// Streams all JSON responses strictly in memory (`transientStream: true`) so no
// raw filing payloads are persisted. Never opens individual disclosure statement
// documents. Retains only the newest filing year per district and rows whose
// position is strictly "Board Member", while skipping charter schools,
// vocational/special-services commissions, and mayoral-appointed Type I boards,
// and holding any board whose distinct member count exceeds the statutory cap
// of nine elected members (N.J.S.A. 18A:12-11).
import { nameKey } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  isTermEndBeyondReaderFloor,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['nj-doe-school-ethics'] as const;

export const NJ_SCHOOL_ETHICS_PORTAL_URL = 'https://homeroom6.doe.nj.gov/secpublic/secpublic';
export const NJ_SCHOOL_ETHICS_API_BASE = 'https://homeroom4.doe.nj.gov/schoolethics';

/** Maximum statutory size of an elected New Jersey school board (N.J.S.A. 18A:12-11). */
export const NJ_MAX_ELECTED_SCHOOL_BOARD_SIZE = 9;

export const NJ_DOE_SCHOOL_ETHICS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'NJ',
  name: 'New Jersey School Ethics Commission Public Filing Directory',
  publisher: 'New Jersey Department of Education',
  url: NJ_SCHOOL_ETHICS_PORTAL_URL,
  hosts: ['homeroom6.doe.nj.gov', 'homeroom4.doe.nj.gov'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.nj.gov/nj/legal.html',
    sentence:
      'State of New Jersey legal notice places no restriction on reading or reusing public agency directories; only public School Ethics filing listings are read and individual disclosure statements are never opened.',
    readOn: '2026-12-24',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'selection', 'asOf'],
  notes:
    'Streams county district catalogs and per-district School Ethics filings strictly in memory for elected New Jersey boards of education, keeping only the latest filing year and exact Board Member positions while skipping charters, vocational/special-services bodies, appointed boards, and oversized boards.',
};

/** New Jersey DOE odd county codes (`01` through `41`) mapped to county names. */
export const NJ_DOE_COUNTY_CODES: Readonly<Record<string, string>> = Object.freeze({
  '01': 'Atlantic',
  '03': 'Bergen',
  '05': 'Burlington',
  '07': 'Camden',
  '09': 'Cape May',
  '11': 'Cumberland',
  '13': 'Essex',
  '15': 'Gloucester',
  '17': 'Hudson',
  '19': 'Hunterdon',
  '21': 'Mercer',
  '23': 'Middlesex',
  '25': 'Monmouth',
  '27': 'Morris',
  '29': 'Ocean',
  '31': 'Passaic',
  '33': 'Salem',
  '35': 'Somerset',
  '37': 'Sussex',
  '39': 'Union',
  '41': 'Warren',
});

/** Type I municipal school districts with mayoral-appointed boards excluded from elected rosters. */
const APPOINTED_TYPE_I_DISTRICTS: ReadonlySet<string> = new Set([
  'atlantic city',
  'east orange',
  'garfield',
  'garfield city',
  'harrison',
  'harrison town',
  'new brunswick',
  'new brunswick city',
  'orange',
  'city of orange',
  'orange township',
  'plainfield',
  'plainfield city',
  'trenton',
  'trenton city',
  'union city',
  'west new york',
  'west new york town',
]);

const NON_ELECTED_DISTRICT_RE =
  /\b(?:charter|renaissance|vocational|vo-?tech|technical\s+schools?|special\s+services|educational\s+services|education\s+services|jointure|commission|county\s+college|academy\s+charter)\b/iu;

const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|resigned|deceased|former)\b/iu;

const MAX_BYTES = 4_000_000;
const IsoDateSchema = z.iso.date();

export type NjSchoolDistrictEntry = {
  readonly countyCode: string;
  readonly county: string;
  readonly districtCode: string;
  readonly districtName: string;
  readonly districtType: string | null;
};

export type NjSchoolFilingRecord = {
  readonly filingYear: number;
  readonly position: string;
  readonly fullName: string;
  readonly termEnd?: string | null;
};

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function firstString(rec: Record<string, unknown>, keys: readonly string[]): string | null {
  for (const key of keys) {
    const val = rec[key];
    if (typeof val === 'string') {
      const cleaned = words(val);
      if (cleaned !== '') return cleaned;
    } else if (typeof val === 'number' && Number.isFinite(val)) {
      return String(val);
    }
  }
  return null;
}

function firstInt(rec: Record<string, unknown>, keys: readonly string[]): number | null {
  for (const key of keys) {
    const val = rec[key];
    if (typeof val === 'number' && Number.isInteger(val)) return val;
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (/^\d{4}$/u.test(trimmed)) return Number(trimmed);
    }
  }
  return null;
}

function unwrapArray(payload: unknown): readonly unknown[] | null {
  if (Array.isArray(payload)) return payload as readonly unknown[];
  const rec = asRecord(payload);
  if (rec === null) return null;
  for (const key of ['data', 'items', 'results', 'districts', 'filings', 'records', 'rows']) {
    const candidate = rec[key];
    if (Array.isArray(candidate)) return candidate as readonly unknown[];
  }
  return null;
}

function normalizeDistrictKey(name: string): string {
  return words(name)
    .toLowerCase()
    .replace(/\b(?:public\s+)?school\s+district\b/gu, '')
    .replace(/\bboard\s+of\s+education\b/gu, '')
    .replace(/\bpublic\s+schools?\b/gu, '')
    .replace(/\bschools?\b/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

/** Returns true when a NJ DOE district is a charter, vocational, special services, or appointed Type I board. */
export function isExcludedNjSchoolDistrict(
  districtName: string,
  districtType: string | null = null,
): boolean {
  const combined = `${districtName} ${districtType ?? ''}`;
  if (NON_ELECTED_DISTRICT_RE.test(combined)) return true;
  if (
    districtType !== null &&
    /\b(?:appointed|type\s*i(?:\b|$)|charter|vocational)\b/iu.test(districtType)
  ) {
    return true;
  }
  return APPOINTED_TYPE_I_DISTRICTS.has(normalizeDistrictKey(districtName));
}

function formatDistrictName(raw: string): string {
  const cleaned = words(raw)
    .replace(/\s+Board\s+of\s+Education$/iu, '')
    .trim();
  if (/\b(?:School\s+District|Public\s+Schools|Regional|Consolidated|Schools)$/iu.test(cleaned)) {
    return cleaned;
  }
  return `${cleaned} School District`;
}

/** Parses the JSON response of `/schoolethics/county/<cc>/districts`. */
export function parseNjCountyDistrictsJson(
  payload: unknown,
  countyCode: string,
): readonly NjSchoolDistrictEntry[] | null {
  const county = NJ_DOE_COUNTY_CODES[countyCode];
  if (county === undefined) return null;
  const list = unwrapArray(payload);
  if (list === null) return null;

  const seen = new Set<string>();
  const out: NjSchoolDistrictEntry[] = [];
  for (const item of list) {
    const rec = asRecord(item);
    if (rec === null) continue;
    const rawCode = firstString(rec, [
      'districtCode',
      'DistrictCode',
      'district_code',
      'code',
      'Code',
      'id',
      'Id',
    ]);
    const rawName = firstString(rec, [
      'districtName',
      'DistrictName',
      'district_name',
      'name',
      'Name',
      'description',
      'Description',
    ]);
    if (rawCode === null || rawName === null) continue;
    const code = rawCode.padStart(4, '0');
    if (!/^\d{4}$/u.test(code) || seen.has(code)) continue;
    seen.add(code);
    const districtType = firstString(rec, [
      'districtType',
      'DistrictType',
      'district_type',
      'type',
      'Type',
      'category',
      'Category',
    ]);
    out.push({
      countyCode,
      county,
      districtCode: code,
      districtName: rawName,
      districtType,
    });
  }
  return out;
}

function buildFilerName(rec: Record<string, unknown>): string | null {
  const direct = firstString(rec, [
    'fullName',
    'FullName',
    'full_name',
    'officialName',
    'OfficialName',
    'filerName',
    'FilerName',
    'name',
    'Name',
  ]);
  if (direct !== null) {
    const commaMatch = /^([^,]+),\s*([^,]+)$/u.exec(direct);
    if (commaMatch !== null && !/^(?:Jr\.?|Sr\.?|II|III|IV|V|VI)$/iu.test(commaMatch[2] ?? '')) {
      return words(`${commaMatch[2] ?? ''} ${commaMatch[1] ?? ''}`);
    }
    return direct;
  }
  const first = firstString(rec, ['firstName', 'FirstName', 'first_name']);
  const middle = firstString(rec, ['middleName', 'MiddleName', 'middle_name', 'middleInitial']);
  const last = firstString(rec, ['lastName', 'LastName', 'last_name']);
  const suffix = firstString(rec, ['suffix', 'Suffix']);
  if (first === null || last === null) return null;
  return words([first, middle, last, suffix].filter((p): p is string => p !== null).join(' '));
}

const MONTH_NAMES: Readonly<Record<string, number>> = Object.freeze({
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
});

function lastDayOfMonth(year: number, month: number): string {
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

/**
 * Normalizes a reported NJ school board term end into a full ISO date (`YYYY-MM-DD`).
 * Bare years default to December 31 and month-year values resolve to the last day of that month.
 */
export function normalizeNjTermEnd(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const cleaned = words(raw);
  if (cleaned === '') return null;
  if (IsoDateSchema.safeParse(cleaned).success) return cleaned;
  const isoPrefix = /^(\d{4}-\d{2}-\d{2})T/u.exec(cleaned);
  if (isoPrefix?.[1] && IsoDateSchema.safeParse(isoPrefix[1]).success) return isoPrefix[1];
  const slash = /^(\d{1,2})\/(\d{1,2})\/(20\d{2})$/u.exec(cleaned);
  if (slash?.[1] && slash[2] && slash[3]) {
    const candidate = `${slash[3]}-${slash[1].padStart(2, '0')}-${slash[2].padStart(2, '0')}`;
    return IsoDateSchema.safeParse(candidate).data ?? null;
  }
  const ym = /^(20\d{2})-(\d{2})$/u.exec(cleaned);
  if (ym?.[1] && ym[2]) {
    const month = Number(ym[2]);
    if (month >= 1 && month <= 12) return lastDayOfMonth(Number(ym[1]), month);
    return null;
  }
  const slashYm = /^(\d{1,2})\/(20\d{2})$/u.exec(cleaned);
  if (slashYm?.[1] && slashYm[2]) {
    const month = Number(slashYm[1]);
    if (month >= 1 && month <= 12) return lastDayOfMonth(Number(slashYm[2]), month);
    return null;
  }
  const monthWord = /^([A-Za-z]+)\.?\s+(20\d{2})$/u.exec(cleaned);
  if (monthWord?.[1] && monthWord[2]) {
    const month = MONTH_NAMES[monthWord[1].toLowerCase()];
    if (month !== undefined) return lastDayOfMonth(Number(monthWord[2]), month);
    return null;
  }
  if (/^20\d{2}$/u.test(cleaned)) return `${cleaned}-12-31`;
  return null;
}

/** Minimum fraction of the prior year's board size required before advancing to a newer filing year. */
const MIN_NEW_YEAR_COMPLETENESS_RATIO = 0.75;

/**
 * Selects the filing year to read for a district. Advances to a newer year only once its distinct
 * valid Board Member count is comparably complete to the immediately preceding year (at least 75%),
 * preventing a handful of early new-year filings from truncating a sitting board.
 */
export function selectNjFilingYear(
  filings: readonly NjSchoolFilingRecord[],
  readYear: number,
): number {
  const membersByYear = new Map<number, Set<string>>();
  let highestAnyYear = 0;
  for (const filing of filings) {
    if (filing.filingYear < 2000 || filing.filingYear > readYear + 1) continue;
    if (filing.filingYear > highestAnyYear) highestAnyYear = filing.filingYear;
    if (words(filing.position).toLowerCase() !== 'board member') continue;
    if (BLOCKED_NAME_RE.test(filing.fullName)) continue;
    const holder = holderName(filing.fullName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(filing.fullName, holder)
    ) {
      continue;
    }
    const personId = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
    const set = membersByYear.get(filing.filingYear) ?? new Set<string>();
    set.add(personId);
    membersByYear.set(filing.filingYear, set);
  }
  const years = [...membersByYear.keys()].sort((a, b) => b - a);
  const newest = years[0];
  if (newest === undefined) return highestAnyYear;
  const prior = newest - 1;
  const priorSet = membersByYear.get(prior);
  if (priorSet !== undefined && prior >= readYear - 1) {
    const newestCount = membersByYear.get(newest)?.size ?? 0;
    const required = Math.ceil(priorSet.size * MIN_NEW_YEAR_COMPLETENESS_RATIO);
    if (newestCount < required) {
      return prior;
    }
  }
  return newest;
}

/** Parses raw filing JSON records from `/schoolethics/filings?districtCode=<dddd>` strictly in memory. */
export function parseNjDistrictFilingsJson(
  payload: unknown,
): readonly NjSchoolFilingRecord[] | null {
  const list = unwrapArray(payload);
  if (list === null) return null;

  const records: NjSchoolFilingRecord[] = [];
  for (const item of list) {
    const rec = asRecord(item);
    if (rec === null) continue;
    const filingYear = firstInt(rec, [
      'filingYear',
      'FilingYear',
      'filing_year',
      'year',
      'Year',
      'disclosureYear',
      'DisclosureYear',
    ]);
    const position = firstString(rec, [
      'position',
      'Position',
      'title',
      'Title',
      'role',
      'Role',
      'office',
      'Office',
    ]);
    const fullName = buildFilerName(rec);
    if (filingYear === null || position === null || fullName === null) continue;
    const rawTermEnd = firstString(rec, [
      'termEnd',
      'TermEnd',
      'term_end',
      'termEndDate',
      'TermEndDate',
      'term_end_date',
      'termExpiration',
      'TermExpiration',
      'term_expiration',
      'termExpires',
      'TermExpires',
      'term_expires',
      'expirationDate',
      'ExpirationDate',
      'endDate',
      'EndDate',
      'termEndYear',
      'TermEndYear',
    ]);
    const termEnd = normalizeNjTermEnd(rawTermEnd);
    records.push({
      filingYear,
      position,
      fullName,
      ...(termEnd !== null ? { termEnd } : {}),
    });
  }
  return records;
}

/**
 * Converts one district's parsed School Ethics filings into sitting `DirectoryRow` records.
 * Retains the newest comparably complete filing year (no older than `readOn` year minus 1) and
 * exact `"Board Member"` positions, skips members whose reported term ended before `readOn`,
 * deduplicates by normalized person name, and holds the entire board if distinct members exceed
 * `NJ_MAX_ELECTED_SCHOOL_BOARD_SIZE` (9).
 */
export function parseNjDistrictBoardRows(
  district: NjSchoolDistrictEntry,
  filings: readonly NjSchoolFilingRecord[],
  opts: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return { rows: [], unread: [] };
  if (isExcludedNjSchoolDistrict(district.districtName, district.districtType)) {
    return { rows: [], unread: [] };
  }
  if (filings.length === 0) {
    return {
      rows: [],
      unread: [`NJ ${district.districtCode} ${district.districtName}: empty filings response`],
    };
  }

  const readYear = Number(opts.readOn.slice(0, 4));
  const newestYear = selectNjFilingYear(filings, readYear);
  if (newestYear === 0 || newestYear < readYear - 1) {
    return {
      rows: [],
      unread: [
        `NJ ${district.districtCode} ${district.districtName}: stale filing year ${String(newestYear)}`,
      ],
    };
  }

  const unitName = formatDistrictName(district.districtName);
  const asOf = `${String(newestYear)}-04-30`;
  const byPerson = new Map<string, { readonly row: DirectoryRow; readonly name: string }>();
  const unread: string[] = [];

  for (const filing of filings) {
    if (filing.filingYear !== newestYear) continue;
    if (words(filing.position).toLowerCase() !== 'board member') continue;

    if (BLOCKED_NAME_RE.test(filing.fullName)) {
      unread.push(`NJ ${district.districtCode} ${unitName}: skipped placeholder entry`);
      continue;
    }

    const holder = holderName(filing.fullName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(filing.fullName, holder)
    ) {
      unread.push(`NJ ${district.districtCode} ${unitName}: unparsed board member name`);
      continue;
    }

    const termEnd = normalizeNjTermEnd(filing.termEnd);
    if (isTermEndBeyondReaderFloor(termEnd, opts.readOn)) {
      unread.push(`NJ ${district.districtCode} ${unitName}: skipped ended term (${termEnd ?? ''})`);
      continue;
    }

    const personId = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
    if (byPerson.has(personId)) continue;

    const quoteParts = [
      `${unitName} (${district.county} County)`,
      'Board Member',
      holder.full,
      String(newestYear),
      ...(termEnd !== null ? [`Term ends ${termEnd}`] : []),
    ];

    byPerson.set(personId, {
      name: holder.full,
      row: directoryRow({
        directory: NJ_DOE_SCHOOL_ETHICS.key,
        unit: {
          state: 'NJ',
          name: unitName,
          kind: 'school_district',
          county: district.county,
        },
        officeTitle: 'Board of Education Member',
        bodyName: 'Board of Education',
        holder,
        termEnd,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: words(quoteParts.join(' | ')),
        readOn: opts.readOn,
        asOf,
      }),
    });
  }

  if (byPerson.size === 0) {
    return {
      rows: [],
      unread: [...unread, `NJ ${district.districtCode} ${unitName}: no current board members`],
    };
  }

  if (byPerson.size > NJ_MAX_ELECTED_SCHOOL_BOARD_SIZE) {
    return {
      rows: [],
      unread: [
        ...unread,
        `NJ ${district.districtCode} ${unitName}: held oversized board (${String(byPerson.size)} > ${String(NJ_MAX_ELECTED_SCHOOL_BOARD_SIZE)})`,
      ],
    };
  }

  const rows = [...byPerson.values()]
    .sort((a, b) => byteOrder(a.name, b.name))
    .map((entry) => entry.row);
  return { rows, unread };
}

type StreamJsonOutcome =
  | { readonly kind: 'ok'; readonly url: string; readonly payload: unknown }
  | { readonly kind: 'refused'; readonly url: string; readonly status: number | null }
  | { readonly kind: 'deferred' }
  | { readonly kind: 'fetch_error'; readonly url: string }
  | { readonly kind: 'format'; readonly url: string };

async function streamJson(ctx: RunContext, url: string): Promise<StreamJsonOutcome> {
  const chunks: Uint8Array[] = [];
  const res = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'NJ',
      maxBytes: MAX_BYTES,
      transientStream: true,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (res.kind !== 'streamed') {
    const failed = failureOf(url, res);
    return failed;
  }
  if (res.aborted || res.status !== 200) {
    return { kind: 'fetch_error', url };
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (text === '') return { kind: 'ok', url: res.finalUrl, payload: [] };
  try {
    return { kind: 'ok', url: res.finalUrl, payload: JSON.parse(text) as unknown };
  } catch {
    return { kind: 'format', url: res.finalUrl };
  }
}

export type NjSchoolEthicsOptions = {
  /** Optional subset of odd county codes (`01`..`41`) for targeted runs or tests. */
  readonly countyCodes?: readonly string[];
};

/**
 * Streams New Jersey School Ethics county district catalogs and per-district filings in memory.
 * Stops immediately on host challenge/refusal or daily quota deferral.
 */
export async function readNjDoeSchoolEthics(
  ctx: RunContext,
  options: NjSchoolEthicsOptions = {},
): Promise<DirectoryRead> {
  const directory = NJ_DOE_SCHOOL_ETHICS.key;
  const countyCodes = options.countyCodes ?? Object.keys(NJ_DOE_COUNTY_CODES).sort(byteOrder);

  const rawRows: DirectoryRow[] = [];
  const unreadLines: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;

  for (const countyCode of countyCodes) {
    const countyUrl = `${NJ_SCHOOL_ETHICS_API_BASE}/county/${countyCode}/districts`;
    const countyRes = await streamJson(ctx, countyUrl);
    if (countyRes.kind === 'refused') {
      if (documents === 0) return readFailure(directory, countyRes);
      refused.push(countyUrl);
      break;
    }
    if (countyRes.kind === 'deferred') {
      return documents === 0
        ? { kind: 'deferred', directory }
        : {
            kind: 'ok',
            directory,
            rows: cleanRows(rawRows).rows,
            counts: countsOf(
              cleanRows(rawRows).rows,
              documents,
              cleanRows(rawRows).droppedContact,
              unreadLines.length,
            ),
            refused,
            failed,
            unreadLines,
          };
    }
    if (countyRes.kind === 'fetch_error' || countyRes.kind === 'format') {
      failed.push(countyUrl);
      continue;
    }
    documents += 1;

    const districts = parseNjCountyDistrictsJson(countyRes.payload, countyCode);
    if (districts === null) {
      failed.push(countyUrl);
      continue;
    }

    let hitStop = false;
    for (const district of districts) {
      if (isExcludedNjSchoolDistrict(district.districtName, district.districtType)) continue;
      const filingsUrl = `${NJ_SCHOOL_ETHICS_API_BASE}/filings?districtCode=${district.districtCode}`;
      const filingRes = await streamJson(ctx, filingsUrl);
      if (filingRes.kind === 'refused') {
        refused.push(filingsUrl);
        hitStop = true;
        break;
      }
      if (filingRes.kind === 'deferred') {
        hitStop = true;
        break;
      }
      if (filingRes.kind === 'fetch_error' || filingRes.kind === 'format') {
        failed.push(filingsUrl);
        continue;
      }
      documents += 1;

      const parsedFilings = parseNjDistrictFilingsJson(filingRes.payload);
      if (parsedFilings === null) {
        failed.push(filingsUrl);
        continue;
      }
      const board = parseNjDistrictBoardRows(district, parsedFilings, {
        sourceUrl: filingsUrl,
        readOn: ctx.today,
      });
      rawRows.push(...board.rows);
      unreadLines.push(...board.unread);
    }
    if (hitStop) break;
  }

  if (documents === 0 && failed.length > 0) {
    return { kind: 'fetch_error', directory, url: failed[0] ?? NJ_SCHOOL_ETHICS_PORTAL_URL };
  }
  const cleaned = cleanRows(rawRows);
  if (cleaned.rows.length === 0) {
    return refused.length > 0
      ? { kind: 'refused', directory, url: refused[0] ?? NJ_SCHOOL_ETHICS_PORTAL_URL, status: 403 }
      : { kind: 'format', directory, url: NJ_SCHOOL_ETHICS_PORTAL_URL };
  }

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}
