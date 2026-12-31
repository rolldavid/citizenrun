// Clark County, Nevada candidate filings adapter (`nv-clark-candidates`, DN-13):
// performs one GET to `https://elections.clarkcountynv.gov/webvoterlookuptv/CandFile_.aspx` to
// extract ASP.NET hidden form fields (`__VIEWSTATE`, `__VIEWSTATEGENERATOR`, `__EVENTVALIDATION`),
// then one POST per election year with `__EVENTTARGET=ddlYear`, the selected year (e.g. `2026`,
// `2028`), and `"all"` for type, party, day, and office.
//
// Coverage, reconciliation, and privacy rules:
// 1. Covers Congress, Legislature, County Commission (Districts A-G), County row offices, District
//    Court by department, Regents, Clark County School District Board of Trustees, Water/Power
//    districts (Moapa Valley Water, Virgin Valley Water, Overton Power), Constables by township,
//    the 4 Town Advisory Boards (Laughlin, Moapa, Moapa Valley, Searchlight), and Justices of the
//    Peace split by township and department. (Incorporated cities and statewide constitutional
//    offices are NOT in this list.)
// 2. Parses the page's self-check summary header (`Candidates = N, Withdrawals = W, Pending
//    Challenges = P, Successful Challenges = S`) and reconciles parsed candidate and withdrawal
//    counts against the header.
// 3. Strips all contact fields (addresses, phones, emails, websites) immediately in memory before
//    writing the sanitized v1 JSON snapshot (`looksPersonal` guard).
import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import { novemberElectionDay } from '@citizenrun/rules';
import { looksPersonal, normaliseOfficeText } from '@citizenrun/shared';
import type { AllowedFilingRow, CandidacyStatusFromFiling, ElectionKind } from '@citizenrun/shared';
import { PAGE_MAX_BYTES } from '../../../lib/fetch/fetcher.ts';
import { readInMemory } from '../../../lib/fetch/recipes/json-export.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import { filingParty } from '../../status-map.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type {
  AdapterContext,
  FilingAdapter,
  ParseContext,
  ParseResult,
  ParsedFiling,
  RawSnapshot,
} from '../../types.ts';

export const NV_CLARK_CANDIDATES_SOURCE_ID = 'nv-clark-candidates';
export const NV_STATE = 'NV';
export const NV_CLARK_CANDFILE_URL =
  'https://elections.clarkcountynv.gov/webvoterlookuptv/CandFile_.aspx';

/** Scopes explicitly absent from Clark County's `CandFile_.aspx` list. */
export const CLARK_CANDFILE_EXCLUDED_SCOPES: readonly string[] = [
  'municipal_cities',
  'statewide_constitutional',
];

/** The 4 elected Clark County Town Advisory Boards appearing on `CandFile_.aspx`. */
export const CLARK_TOWN_ADVISORY_BOARDS: readonly string[] = [
  'Laughlin',
  'Moapa',
  'Moapa Valley',
  'Searchlight',
];

/** Clark County townships (for Constables by township and Justices of the Peace by township & dept). */
export const CLARK_TOWNSHIPS: readonly string[] = [
  'Boulder',
  'Bunkerville',
  'Goodsprings',
  'Henderson',
  'Las Vegas',
  'Laughlin',
  'Mesquite',
  'Moapa',
  'Moapa Valley',
  'North Las Vegas',
  'Searchlight',
];

export type ClarkContestCategory =
  | 'congress'
  | 'legislature'
  | 'county_commission'
  | 'county_row'
  | 'district_court'
  | 'regents'
  | 'school_board'
  | 'water_power'
  | 'constable'
  | 'town_advisory_board'
  | 'justice_of_the_peace'
  | 'other';

export type ClarkContestClassification = {
  readonly category: ClarkContestCategory;
  readonly normalizedOffice: string;
  readonly district: string | null;
  readonly jurisdiction: string;
  readonly township: string | null;
  readonly department: string | null;
};

export type ClarkSummaryCounts = {
  readonly candidates: number;
  readonly withdrawals: number;
  readonly pendingChallenges: number;
  readonly successfulChallenges: number;
};

export type ClarkSummaryReconciliation = {
  readonly expectedCandidates: number;
  readonly parsedCandidates: number;
  readonly expectedWithdrawals: number;
  readonly parsedWithdrawals: number;
  readonly pendingChallenges: number;
  readonly successfulChallenges: number;
  readonly reconciled: boolean;
};

/** One contact-free candidate row parsed from Clark County `CandFile_.aspx`. */
export type ClarkCandidateRecord = {
  readonly year: number;
  readonly office: string;
  readonly term: string | null;
  readonly ballotName: string;
  readonly party: string | null;
  readonly filedOn: string | null;
  readonly withdrew: boolean;
  readonly classification: ClarkContestClassification;
};

type SanitizedYearPart = {
  readonly year: number;
  readonly summary: ClarkSummaryCounts | null;
  readonly reconciliation: ClarkSummaryReconciliation | null;
  readonly records: readonly ClarkCandidateRecord[];
};

type SanitizedSnapshot = {
  readonly version: 1;
  readonly url: string;
  readonly years: readonly SanitizedYearPart[];
};

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gu;
const PHONE_RE = /(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\d{3})[-.\s]\d{3}[-.\s]\d{4}\b/gu;
const URL_RE = /https?:\/\/\S+|www\.\S+/giu;
const MDY_RE = /\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/u;
const ISO_RE = /\b(20\d{2})-(\d{2})-(\d{2})\b/u;
const YEAR_RE = /^\d{4}$/u;

const SUMMARY_RE =
  /Candidates\s*=\s*(\d+)\s*,\s*Withdrawals\s*=\s*(\d+)\s*,\s*Pending\s+Challenges\s*=\s*(\d+)\s*,\s*Successful\s+Challenges\s*=\s*(\d+)/iu;

function clean(text: string | null | undefined): string {
  return (text ?? '').replace(/\s+/gu, ' ').trim();
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function validIsoDate(year: number, month: number, day: number): string | null {
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) {
    return null;
  }
  return dt.toISOString().slice(0, 10);
}

function parseFiledDate(raw: string): string | null {
  const iso = ISO_RE.exec(raw);
  if (iso !== null) {
    return validIsoDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  }
  const mdy = MDY_RE.exec(raw);
  if (mdy !== null) {
    return validIsoDate(Number(mdy[3]), Number(mdy[1]), Number(mdy[2]));
  }
  return null;
}

/** Strips contact fields (emails, phones, websites, and trailing address clauses) in memory. */
export function stripClarkPersonalData(raw: string): string {
  return clean(raw.replace(EMAIL_RE, '').replace(PHONE_RE, '').replace(URL_RE, ''));
}

/**
 * Extracts the ASP.NET hidden fields (`__VIEWSTATE`, `__VIEWSTATEGENERATOR`, `__EVENTVALIDATION`,
 * etc.) from the initial `GET` of `CandFile_.aspx`.
 */
export function extractClarkAspnetHidden(html: string): Map<string, string> {
  const $ = load(html);
  const fields = new Map<string, string>();
  for (const el of $('input[type="hidden"][name]').toArray()) {
    const name = $(el).attr('name');
    if (name !== undefined && name !== '') {
      fields.set(name, $(el).attr('value') ?? '');
    }
  }
  return fields;
}

function findSelectName(
  html: string,
  preferredSuffixes: readonly string[],
  fallback: string,
): string {
  const $ = load(html);
  const names = $('select[name]')
    .toArray()
    .map((el) => $(el).attr('name') ?? '')
    .filter(Boolean);
  for (const suffix of preferredSuffixes) {
    const lower = suffix.toLowerCase();
    const hit = names.find((name) => {
      const n = name.toLowerCase();
      return n === lower || n.endsWith(`$${lower}`) || n.endsWith(`:${lower}`) || n.includes(lower);
    });
    if (hit !== undefined) return hit;
  }
  return fallback;
}

function allOptionValue(html: string, selectName: string): string {
  const $ = load(html);
  const select = $(`select[name="${selectName.replaceAll('"', '\\"')}"]`);
  if (select.length === 0) return 'all';
  for (const opt of select.find('option').toArray()) {
    const val = ($(opt).attr('value') ?? '').trim();
    const text = clean($(opt).text()).toLowerCase();
    if (val.toLowerCase() === 'all' || text === 'all' || text.startsWith('all ')) {
      return val !== '' ? val : 'all';
    }
  }
  return 'all';
}

/** Extracts election years offered by `ddlYear` within `[minYear, maxYear]`. */
export function extractClarkYears(html: string, minYear: number, maxYear: number): number[] {
  const $ = load(html);
  const yearSelect = findSelectName(html, ['ddlYear'], 'ddlYear');
  const years = new Set<number>();
  for (const opt of $(`select[name="${yearSelect.replaceAll('"', '\\"')}"] option`).toArray()) {
    const raw = ($(opt).attr('value') ?? $(opt).text()).trim();
    if (YEAR_RE.test(raw)) {
      const y = Number(raw);
      if (y >= minYear && y <= maxYear) years.add(y);
    }
  }
  return [...years].sort((a, b) => a - b);
}

/**
 * Builds the `application/x-www-form-urlencoded` POST payload for `CandFile_.aspx`:
 * includes all ASP.NET hidden fields, `__EVENTTARGET=ddlYear`, the chosen year, and `"all"` for
 * type, party, date, and office.
 */
export function buildClarkPostParams(html: string, year: number): URLSearchParams {
  const hidden = extractClarkAspnetHidden(html);
  const yearField = findSelectName(html, ['ddlYear'], 'ddlYear');
  const typeField = findSelectName(html, ['ddlType', 'ddlOfficeType', 'ddlCategory'], 'ddlType');
  const partyField = findSelectName(html, ['ddlParty'], 'ddlParty');
  const dateField = findSelectName(html, ['ddlDate', 'ddlDateFiled', 'ddlDay'], 'ddlDate');
  const officeField = findSelectName(html, ['ddlOffice'], 'ddlOffice');

  const params = new URLSearchParams();
  for (const [k, v] of hidden) {
    params.set(k, v);
  }
  params.set('__EVENTTARGET', yearField);
  params.set('__EVENTARGUMENT', '');
  params.set(yearField, String(year));
  params.set(typeField, allOptionValue(html, typeField));
  params.set(partyField, allOptionValue(html, partyField));
  params.set(dateField, allOptionValue(html, dateField));
  params.set(officeField, allOptionValue(html, officeField));
  return params;
}

/**
 * Parses the self-check summary header printed on `CandFile_.aspx`:
 * `"Candidates = 329, Withdrawals = 6, Pending Challenges = 0, Successful Challenges = 1"`.
 */
export function parseClarkSummaryHeader(htmlOrText: string): ClarkSummaryCounts | null {
  const text = htmlOrText.includes('<')
    ? clean(load(htmlOrText)('body').text())
    : clean(htmlOrText);
  const match = SUMMARY_RE.exec(text);
  if (match === null) return null;
  return {
    candidates: Number(match[1]),
    withdrawals: Number(match[2]),
    pendingChallenges: Number(match[3]),
    successfulChallenges: Number(match[4]),
  };
}

function matchTownship(text: string): string | null {
  // Check longer names first (`Moapa Valley`, `North Las Vegas`, `Las Vegas`) before shorter ones.
  const ordered = [...CLARK_TOWNSHIPS].sort((a, b) => b.length - a.length);
  const lower = text.toLowerCase();
  for (const twp of ordered) {
    if (new RegExp(`\\b${twp.toLowerCase().replace(/\s+/gu, '\\s+')}\\b`, 'u').test(lower)) {
      return twp;
    }
  }
  return null;
}

function matchTownAdvisoryBoard(text: string): string | null {
  const ordered = [...CLARK_TOWN_ADVISORY_BOARDS].sort((a, b) => b.length - a.length);
  const lower = text.toLowerCase();
  for (const town of ordered) {
    if (new RegExp(`\\b${town.toLowerCase().replace(/\s+/gu, '\\s+')}\\b`, 'u').test(lower)) {
      return town;
    }
  }
  return null;
}

/**
 * Classifies any Clark County `CandFile_.aspx` office heading into its exact contest category,
 * splitting Justices of the Peace by township & department, Constables by township, and the 4 Town
 * Advisory Boards (`Laughlin`, `Moapa`, `Moapa Valley`, `Searchlight`).
 */
export function classifyClarkContest(rawOffice: string): ClarkContestClassification {
  const office = clean(rawOffice);
  const upper = office.toUpperCase();

  // 1. Justices of the Peace — split by township AND department!
  if (/\bJUSTICE\s+OF\s+THE\s+PEACE\b/u.test(upper)) {
    const township = matchTownship(office);
    const deptMatch = /\b(?:DEPT\.?|DEPARTMENT)\s*([A-Z0-9]+)\b/iu.exec(office);
    const department = deptMatch?.[1] !== undefined ? `Dept. ${deptMatch[1].toUpperCase()}` : null;
    const districtParts = [township !== null ? `${township} Township` : null, department].filter(
      (part): part is string => part !== null,
    );
    const district = districtParts.length > 0 ? districtParts.join(', ') : null;
    const normalizedOffice =
      district !== null ? `Justice of the Peace, ${district}` : 'Justice of the Peace';
    return {
      category: 'justice_of_the_peace',
      normalizedOffice,
      district,
      jurisdiction: 'Clark County',
      township,
      department,
    };
  }

  // 2. Constables — by township (8+ active Clark County townships).
  if (/\bCONSTABLE\b/u.test(upper)) {
    const township = matchTownship(office);
    const district = township !== null ? `${township} Township` : null;
    const normalizedOffice = district !== null ? `Constable, ${district}` : office;
    return {
      category: 'constable',
      normalizedOffice,
      district,
      jurisdiction: 'Clark County',
      township,
      department: null,
    };
  }

  // 3. Town Advisory Boards — Laughlin, Moapa, Moapa Valley, Searchlight.
  if (/\bTOWN\s+ADVISORY\s+BOARD\b/u.test(upper)) {
    const town = matchTownAdvisoryBoard(office);
    const normalizedOffice = town !== null ? `${town} Town Advisory Board` : office;
    return {
      category: 'town_advisory_board',
      normalizedOffice,
      district: town,
      jurisdiction: town !== null ? `${town} Town` : 'Clark County',
      township: town,
      department: null,
    };
  }

  // 4. Congress
  if (
    /\b(?:U\.?S\.?\s+SENAT|UNITED\s+STATES\s+SENAT|REPRESENTATIVE\s+IN\s+CONGRESS|U\.?S\.?\s+HOUSE|U\.?S\.?\s+REP)\b/u.test(
      upper,
    )
  ) {
    const dist = /\b(?:DIST(?:RICT)?\.?\s*(\d+))\b/iu.exec(office);
    return {
      category: 'congress',
      normalizedOffice: office,
      district: dist?.[1] !== undefined ? `District ${dist[1]}` : null,
      jurisdiction: 'Nevada',
      township: null,
      department: null,
    };
  }

  // 5. Nevada Legislature
  if (/\b(?:STATE\s+SENAT|STATE\s+ASSEMBLY|ASSEMBLY\s+DIST|SENATE\s+DIST)\b/u.test(upper)) {
    const dist = /\b(?:DIST(?:RICT)?\.?\s*(\d+))\b/iu.exec(office);
    return {
      category: 'legislature',
      normalizedOffice: office,
      district: dist?.[1] !== undefined ? `District ${dist[1]}` : null,
      jurisdiction: 'Nevada',
      township: null,
      department: null,
    };
  }

  // 6. County Commission (Districts A-G)
  if (/\bCOUNTY\s+COMMISSION/u.test(upper)) {
    const dist = /\b(?:DIST(?:RICT)?\.?\s*([A-G]))\b/iu.exec(office);
    const district = dist?.[1] !== undefined ? `District ${dist[1].toUpperCase()}` : null;
    return {
      category: 'county_commission',
      normalizedOffice: district !== null ? `Clark County Commissioner, ${district}` : office,
      district,
      jurisdiction: 'Clark County',
      township: null,
      department: null,
    };
  }

  // 7. District Court by Department (including Family Division)
  if (/\bDISTRICT\s+COURT\s+JUDGE\b/u.test(upper)) {
    const isFamily = /\bFAMILY\b/u.test(upper);
    const dept = /\b(?:DEPT\.?|DEPARTMENT)\s*([A-Z0-9]+)\b/iu.exec(office);
    const department = dept?.[1] !== undefined ? `Department ${dept[1].toUpperCase()}` : null;
    const normalizedOffice =
      department !== null
        ? isFamily
          ? `Nevada District Court Judge, Eighth Judicial District, Family Division, ${department}`
          : `Nevada District Court Judge, Eighth Judicial District, ${department}`
        : office;
    return {
      category: 'district_court',
      normalizedOffice,
      district: department,
      jurisdiction: 'Clark County',
      township: null,
      department,
    };
  }

  // 8. Regents & State Board of Education
  if (/\b(?:REGENT|STATE\s+BOARD\s+OF\s+EDUCATION)\b/u.test(upper)) {
    const dist = /\b(?:DIST(?:RICT)?\.?\s*(\d+))\b/iu.exec(office);
    return {
      category: 'regents',
      normalizedOffice: office,
      district: dist?.[1] !== undefined ? `District ${dist[1]}` : null,
      jurisdiction: 'Nevada',
      township: null,
      department: null,
    };
  }

  // 9. Clark County School District Board of Trustees
  if (/\bSCHOOL\s+DISTRICT\b/u.test(upper)) {
    const dist = /\b(?:DIST(?:RICT)?\.?\s*([A-G]))\b/iu.exec(office);
    const district = dist?.[1] !== undefined ? `District ${dist[1].toUpperCase()}` : null;
    return {
      category: 'school_board',
      normalizedOffice:
        district !== null ? `Clark County School District Board of Trustees, ${district}` : office,
      district,
      jurisdiction: 'Clark County School District',
      township: null,
      department: null,
    };
  }

  // 10. Water and Power Districts (Moapa Valley Water, Virgin Valley Water, Overton Power, etc.)
  if (
    /\b(?:WATER\s+DISTRICT|POWER\s+DISTRICT|SANITATION\s+DISTRICT|IRRIGATION\s+DISTRICT|GENERAL\s+IMPROVEMENT)\b/u.test(
      upper,
    )
  ) {
    const seatOrArea =
      /\b((?:SEAT|AREA|DIVISION)\s+[A-Z0-9-]+|DISTRICT\s+(?:NO\.?\s*)?\d+[A-Z]?)\b/iu.exec(office);
    const entityMatch =
      /\b([A-Za-z ]+?(?:Water District|Power District(?:\s+No\.?\s*\d+)?|Sanitation District|General Improvement District))\b/iu.exec(
        office,
      );
    return {
      category: 'water_power',
      normalizedOffice: office,
      district: seatOrArea?.[1] !== undefined ? clean(seatOrArea[1]) : null,
      jurisdiction: entityMatch?.[1] !== undefined ? clean(entityMatch[1]) : 'Clark County',
      township: null,
      department: null,
    };
  }

  // 11. County row offices
  if (
    /\b(?:SHERIFF|PUBLIC\s+ADMINISTRATOR|COUNTY\s+ASSESSOR|ASSESSOR|COUNTY\s+CLERK|COUNTY\s+RECORDER|RECORDER|COUNTY\s+TREASURER|TREASURER|DISTRICT\s+ATTORNEY)\b/u.test(
      upper,
    )
  ) {
    return {
      category: 'county_row',
      normalizedOffice: office,
      district: null,
      jurisdiction: 'Clark County',
      township: null,
      department: null,
    };
  }

  return {
    category: 'other',
    normalizedOffice: office,
    district: null,
    jurisdiction: 'Clark County',
    township: null,
    department: null,
  };
}

/**
 * Parses the POST response HTML of Clark County `CandFile_.aspx` for one election year:
 * extracts office, term, ballot name, party, `filed_on`, and `WITHDREW` status, drops all contact
 * columns immediately, and reconciles counts against the summary header.
 */
export function parseClarkCandFileHtml(
  html: string,
  year: number,
): {
  readonly summary: ClarkSummaryCounts | null;
  readonly reconciliation: ClarkSummaryReconciliation | null;
  readonly records: readonly ClarkCandidateRecord[];
} {
  const $ = load(html);
  const summary = parseClarkSummaryHeader(html);
  const records: ClarkCandidateRecord[] = [];

  for (const table of $('table').toArray()) {
    const trs = $(table).find('tr').toArray();
    let officeIdx = -1;
    let termIdx = -1;
    let nameIdx = -1;
    let partyIdx = -1;
    let filedIdx = -1;
    let statusIdx = -1;
    let currentOffice = '';
    let currentTerm: string | null = null;

    for (const tr of trs) {
      const cells = $(tr)
        .children('th,td')
        .toArray()
        .map((c) => clean($(c).text()));
      if (cells.length === 0) continue;

      if (nameIdx === -1) {
        const lower = cells.map((c) => c.toLowerCase());
        const nIdx = lower.findIndex((c) => /ballot\s*name|candidate|name/u.test(c));
        const oIdx = lower.findIndex((c) => /office|contest/u.test(c));
        const fIdx = lower.findIndex((c) => /date\s*filed|filed/u.test(c));
        if (nIdx !== -1 && (oIdx !== -1 || fIdx !== -1)) {
          nameIdx = nIdx;
          officeIdx = oIdx;
          termIdx = lower.findIndex((c) => /\bterm\b/u.test(c));
          partyIdx = lower.findIndex((c) => /\bparty\b/u.test(c));
          filedIdx = fIdx;
          statusIdx = lower.findIndex((c) => /\bstatus\b|\bwithdr/u.test(c));
        }
        continue;
      }

      // Some layouts print an office sub-header row spanning 1 cell.
      if (cells.length === 1 && (cells[0] ?? '') !== '') {
        currentOffice = cells[0] ?? '';
        currentTerm = null;
        continue;
      }

      const rawOffice = officeIdx >= 0 ? clean(cells[officeIdx]) : currentOffice;
      if (rawOffice !== '') {
        currentOffice = rawOffice;
      }
      const office = currentOffice;
      if (office === '') continue;

      const rawTerm = termIdx >= 0 ? clean(cells[termIdx]) : '';
      if (rawTerm !== '') currentTerm = rawTerm;

      const rawNameCell = clean(cells[nameIdx]);
      if (rawNameCell === '') continue;

      // Detect WITHDREW in the status column OR inline next to the candidate name.
      const rawStatusCell = statusIdx >= 0 ? clean(cells[statusIdx]) : '';
      const rowJoined = `${rawNameCell} ${rawStatusCell}`;
      const withdrew = /\bWITHDR(?:EW|AWN)\b/iu.test(rowJoined);

      const cleanedName = stripClarkPersonalData(
        rawNameCell.replace(/\s*\(?\bWITHDR(?:EW|AWN)\b.*$/iu, ''),
      );
      if (cleanedName === '' || looksPersonal(cleanedName)) continue;

      const rawParty = partyIdx >= 0 ? clean(cells[partyIdx]) : '';
      const rawFiled = filedIdx >= 0 ? clean(cells[filedIdx]) : '';
      const filedOn = rawFiled !== '' ? parseFiledDate(rawFiled) : null;

      records.push({
        year,
        office,
        term: currentTerm,
        ballotName: cleanedName,
        party: rawParty !== '' ? rawParty : null,
        filedOn,
        withdrew,
        classification: classifyClarkContest(office),
      });
    }
  }

  const parsedCandidates = records.length;
  const parsedWithdrawals = records.filter((r) => r.withdrew).length;
  const reconciliation: ClarkSummaryReconciliation | null =
    summary === null
      ? null
      : {
          expectedCandidates: summary.candidates,
          parsedCandidates,
          expectedWithdrawals: summary.withdrawals,
          parsedWithdrawals,
          pendingChallenges: summary.pendingChallenges,
          successfulChallenges: summary.successfulChallenges,
          reconciled:
            summary.candidates === parsedCandidates && summary.withdrawals === parsedWithdrawals,
        };

  return { summary, reconciliation, records };
}

/** Resolves a Clark County candidate record to a single `ParseContext` office slug when unambiguous. */
function resolveClarkOfficeHint(rec: ClarkCandidateRecord, parse: ParseContext): string | null {
  const norm = normaliseOfficeText(rec.classification.normalizedOffice);
  const matches = parse.offices.filter(
    (o) => !o.placeholder && normaliseOfficeText(o.title) === norm,
  );
  return matches.length === 1 ? (matches[0]?.slug ?? null) : null;
}

export type NvClarkParseResult = ParseResult & {
  /** Per-year self-check reconciliations from the page header (`Candidates = N, Withdrawals = W`). */
  readonly summaryChecks: readonly (ClarkSummaryReconciliation & { readonly year: number })[];
  /** Counts of parsed rows by Clark contest category (including constable, town_advisory_board, justice_of_the_peace). */
  readonly categoryCounts: Readonly<Partial<Record<ClarkContestCategory, number>>>;
};

/** Pure: parses the sanitized Clark County v1 JSON snapshot into allow-listed filing rows. */
export function parseNvClarkCandidates(raw: Uint8Array, parse: ParseContext): NvClarkParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8').decode(raw)) as unknown;
  } catch {
    throw new FilingFormatError('Clark County candidate snapshot is not valid JSON');
  }
  if (
    parsed === null ||
    typeof parsed !== 'object' ||
    (parsed as { version?: unknown }).version !== 1 ||
    !Array.isArray((parsed as { years?: unknown }).years)
  ) {
    throw new FilingFormatError('Clark County candidate snapshot does not match version 1 schema');
  }

  const snapshot = parsed as SanitizedSnapshot;
  const rows: ParsedFiling[] = [];
  const partyLabels = new Set<string>();
  const statusLabels = new Set<string>();
  const summaryChecks: (ClarkSummaryReconciliation & { year: number })[] = [];
  const categoryCounts: Partial<Record<ClarkContestCategory, number>> = {};
  const seen = new Map<string, string>();
  let errors = 0;

  for (const yearPart of snapshot.years) {
    if (yearPart.reconciliation !== null) {
      summaryChecks.push({ year: yearPart.year, ...yearPart.reconciliation });
      if (!yearPart.reconciliation.reconciled) {
        errors += 1;
      }
    }

    const electionDate = novemberElectionDay(yearPart.year);
    for (const rec of yearPart.records) {
      if (rec.party !== null && rec.party !== '') {
        partyLabels.add(rec.party);
      }
      const status: CandidacyStatusFromFiling = rec.withdrew ? 'withdrawn' : 'filed';
      statusLabels.add(rec.withdrew ? 'WITHDREW' : 'Filed');

      const nameFormat: 'last_first' | 'first_last' = rec.ballotName.includes(',')
        ? 'last_first'
        : 'first_last';
      const officeWithTerm =
        rec.term !== null && /\b(?:unexpired|2[\s-]?year\s+unexpired|short)\b/iu.test(rec.term)
          ? `${rec.classification.normalizedOffice} (${rec.term})`
          : rec.classification.normalizedOffice;

      const row: AllowedFilingRow = {
        name: rec.ballotName,
        ...nameParts(rec.ballotName, nameFormat),
        office_text: officeWithTerm,
        district_text: rec.classification.district,
        jurisdiction_text: rec.classification.jurisdiction,
        party: rec.party === null ? null : filingParty(rec.party),
        filed_on: rec.filedOn,
        status,
        election_date: electionDate,
        source_url: NV_CLARK_CANDFILE_URL,
      };

      if (Object.values(row).some((v) => typeof v === 'string' && looksPersonal(v))) {
        errors += 1;
        continue;
      }

      const electionKind: ElectionKind = 'general';
      const officeHint = resolveClarkOfficeHint(rec, parse);
      const key = filingKey({
        state: NV_STATE,
        source: NV_CLARK_CANDIDATES_SOURCE_ID,
        electionDate: row.election_date,
        officeText: row.office_text,
        rawName: row.name,
      });
      const plain = JSON.stringify({ row, electionKind, officeHint });
      const before = seen.get(key);
      if (before !== undefined) {
        if (before !== plain) errors += 1;
        continue;
      }
      seen.set(key, plain);
      rows.push({ row, electionKind, officeHint, facts: [] });
      categoryCounts[rec.classification.category] =
        (categoryCounts[rec.classification.category] ?? 0) + 1;
    }
  }

  return {
    rows,
    errors,
    partyLabels: [...partyLabels].sort(byteOrder),
    statusLabels: [...statusLabels].sort(byteOrder),
    summaryChecks,
    categoryCounts,
    ...(rows.length === 0 && errors === 0 ? { listedEmpty: true } : {}),
  };
}

function mapClarkRefusal(
  answer: Exclude<Awaited<ReturnType<typeof readInMemory>>, { readonly kind: 'read' }>,
): FilingFetchError {
  if (answer.kind === 'challenge') return new FilingFetchError('challenge');
  if (answer.kind === 'disallowed') return new FilingFetchError('disallowed');
  if (answer.kind === 'error' && answer.status === 403) return new FilingFetchError('disallowed');
  return new FilingFetchError('fetch_failed');
}

/**
 * Fetches Clark County `CandFile_.aspx` via one GET (to extract ASP.NET hidden state) and one
 * POST per selected election year with `__EVENTTARGET=ddlYear` and `"all"` filters, strips all
 * contact columns immediately, and stores a deterministic v1 JSON snapshot.
 */
export async function fetchNvClarkCandidates(
  ctx: AdapterContext,
  opts: { readonly years?: readonly number[] } = {},
): Promise<RawSnapshot | null> {
  const landing = await readInMemory(
    ctx.run.fetcher,
    {
      url: NV_CLARK_CANDFILE_URL,
      class: 'adapter',
      method: 'GET',
      state: NV_STATE,
      purpose: `snapshot:${NV_CLARK_CANDIDATES_SOURCE_ID}`,
    },
    PAGE_MAX_BYTES,
  );
  if (landing.kind !== 'read') {
    throw mapClarkRefusal(landing);
  }
  const landingHtml = Buffer.from(landing.bytes).toString('utf8');
  const currentYear = ctx.run.now.getUTCFullYear();
  const discoveredYears = extractClarkYears(landingHtml, currentYear, currentYear + 4);
  const years =
    opts.years !== undefined && opts.years.length > 0
      ? [...opts.years].sort((a, b) => a - b)
      : discoveredYears.length > 0
        ? discoveredYears
        : [currentYear, currentYear + 2];

  const yearParts: SanitizedYearPart[] = [];
  for (const year of years) {
    const params = buildClarkPostParams(landingHtml, year);
    const post = await readInMemory(
      ctx.run.fetcher,
      {
        url: NV_CLARK_CANDFILE_URL,
        class: 'adapter',
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new TextEncoder().encode(params.toString()),
        state: NV_STATE,
        purpose: `snapshot:${NV_CLARK_CANDIDATES_SOURCE_ID}`,
      },
      PAGE_MAX_BYTES,
    );
    if (post.kind !== 'read') {
      throw mapClarkRefusal(post);
    }
    const postHtml = Buffer.from(post.bytes).toString('utf8');
    const parsed = parseClarkCandFileHtml(postHtml, year);
    const sortedRecords = [...parsed.records].sort(
      (a, b) =>
        byteOrder(a.classification.normalizedOffice, b.classification.normalizedOffice) ||
        byteOrder(a.ballotName, b.ballotName),
    );
    yearParts.push({
      year,
      summary: parsed.summary,
      reconciliation: parsed.reconciliation,
      records: sortedRecords,
    });
  }

  const payload: SanitizedSnapshot = {
    version: 1,
    url: NV_CLARK_CANDFILE_URL,
    years: yearParts,
  };
  const body = new Uint8Array(Buffer.from(JSON.stringify(payload), 'utf8'));
  const sha256 = createHash('sha256').update(body).digest('hex');

  if (ctx.previous !== null && ctx.previous.sha256 === sha256) {
    return null;
  }

  return putRawSnapshot(ctx.run.bucket, {
    state: NV_STATE,
    source: NV_CLARK_CANDIDATES_SOURCE_ID,
    now: ctx.run.now,
    ext: 'txt',
    body,
    url: NV_CLARK_CANDFILE_URL,
    status: 200,
    parts: [NV_CLARK_CANDFILE_URL],
  });
}

export const nvClarkCandidates: FilingAdapter = {
  id: NV_CLARK_CANDIDATES_SOURCE_ID,
  state: NV_STATE,
  class: 'form_driven',
  conditional: false,
  coversLocalOffices: true,
  fetch: fetchNvClarkCandidates,
  parse: parseNvClarkCandidates,
};
