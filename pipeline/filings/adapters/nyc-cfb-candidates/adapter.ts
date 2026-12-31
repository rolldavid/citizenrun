// New York City Campaign Finance Board (NYC CFB) public candidate registrations adapter
// (`nyc-cfb-candidates`, repaired under CR-50):
// - Reads the Board's public cycle-labels index and literal-cycle candidate register APIs
//   (`cycle-labels`, `candidate-list?cycle=<cycle>`) in memory (`transientStream: true`), keeping
//   literal cycle codes (`2025`, `2025A`, `2025B`, `2026`, `2026A`, `2029`) while excluding
//   transition/inaugural cycles (`2025T`, `2026T`).
// - Retains annual `EC<yyyy>_FinancialAnalysis.csv` discovery for corroboration and legacy replay.
// - Never silently overwrites a prior snapshot with a zero-row discovery.
// - Resolves NYC City Council districts 1-51 by exact whole-number match (District 1 never matches
//   District 11) and resolves Borough Presidents through the controlled code table
//   (M=New York, K=Kings, S=Richmond, X=Bronx, Q=Queens) scoped strictly to NYC offices.
// - Preserves finance termination status (`terminated`, `terminationDate`) separately from ballot
//   qualification so a closed finance committee never removes a candidate from a ballot track.
import { createHash } from 'node:crypto';
import { parse as parseCsv } from 'csv-parse/sync';
import { novemberElectionDay } from '@citizenrun/rules';
import { looksPersonal, normaliseOfficeText } from '@citizenrun/shared';
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import type { Fetcher, StreamMeta, StreamResult } from '../../../lib/fetch/types.ts';
import {
  NYC_JURISDICTION_NAME,
  NYC_LIBRARY_PAGE,
  nycDistrict,
  nycOfficeType,
} from '../../../sources/states/ny-nyccfb.ts';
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

export const NYC_CFB_SOURCE_ID = 'nyc-cfb-candidates';
export const NYC_CFB_STATE = 'NY';

export const NYC_CFB_CANDIDATES_PAGE = 'https://www.nyccfb.info/follow-the-money/candidates/';
export const NYC_CFB_CYCLE_LABELS_URL = 'https://www.nyccfb.info/reports/api/reports/cycle-labels';
export const NYC_CFB_CANDIDATE_LIST_URL =
  'https://www.nyccfb.info/reports/api/reports/candidate-list';

/** Known NYC special election calendar dates keyed by literal CFB cycle string (never assumed November). */
export const NYC_SPECIAL_ELECTION_DATES: Readonly<Record<string, string>> = Object.freeze({
  '2025A': '2025-03-25',
  '2025B': '2025-04-29',
  '2026A': '2026-04-28',
});

/** Non-public / contact / donor columns stripped in memory and never stored. */
export const NYC_CFB_FORBIDDEN_COLUMNS: readonly string[] = [
  'STRNO',
  'STRNAME',
  'APARTMENT',
  'CITY',
  'STATE',
  'ZIP',
  'PHONE',
  'EMAIL',
  'TREASURER_NAME',
  'TREASURER_ADDRESS',
  'INTERMNAME',
  'INTSTRNO',
  'INTSTRNM',
];

const MAX_BYTES = 32_000_000;
const YEAR_RE = /^\d{4}$/u;
const LITERAL_CYCLE_RE = /^(\d{4})([A-Z]?)$/u;
const TRANSITION_CYCLE_RE = /^\d{4}T$/iu;
const ID_SUFFIX_RE = /\s*\(ID:[^)]*\)\s*$/u;
const SUMMARY_LINK_RE =
  /href\s*=\s*(?:"([^"]*\/datalibrary\/ec(\d{4})_financialanalysis\.csv)"|'([^']*\/datalibrary\/ec(\d{4})_financialanalysis\.csv)')/giu;

const OFFICE_LABELS: Readonly<Record<string, string>> = {
  '1': 'Mayor',
  '11': 'Mayor',
  MAYOR: 'Mayor',
  '2': 'Public Advocate',
  '22': 'Public Advocate',
  'PUBLIC ADVOCATE': 'Public Advocate',
  '3': 'Comptroller',
  '33': 'Comptroller',
  COMPTROLLER: 'Comptroller',
  '4': 'Borough President',
  '44': 'Borough President',
  'BOROUGH PRESIDENT': 'Borough President',
  '5': 'City Council',
  '55': 'City Council',
  'CITY COUNCIL': 'City Council',
};

/**
 * Controlled dated NYC CFB borough code table (CR-50):
 * Official NY inventory office titles use county names (`New York`, `Kings`, `Richmond`, `Bronx`,
 * `Queens`); display borough aliases (`Manhattan`, `Brooklyn`, `Staten Island`) are also accepted
 * strictly for NYC Borough President titles.
 */
export const NYC_BOROUGH_COUNTY_TABLE: Readonly<
  Record<
    string,
    { readonly county: string; readonly display: string; readonly aliases: readonly string[] }
  >
> = Object.freeze({
  M: { county: 'New York', display: 'Manhattan', aliases: ['new york', 'manhattan'] },
  K: { county: 'Kings', display: 'Brooklyn', aliases: ['kings', 'brooklyn'] },
  Q: { county: 'Queens', display: 'Queens', aliases: ['queens'] },
  X: { county: 'Bronx', display: 'Bronx', aliases: ['bronx'] },
  S: { county: 'Richmond', display: 'Staten Island', aliases: ['richmond', 'staten island'] },
});

const BOROUGH_TEXT_TO_CODE: Readonly<Record<string, string>> = Object.freeze({
  M: 'M',
  MANHATTAN: 'M',
  'NEW YORK': 'M',
  'NEW YORK COUNTY': 'M',
  K: 'K',
  BROOKLYN: 'K',
  KINGS: 'K',
  'KINGS COUNTY': 'K',
  Q: 'Q',
  QUEENS: 'Q',
  'QUEENS COUNTY': 'Q',
  X: 'X',
  BRONX: 'X',
  'THE BRONX': 'X',
  'BRONX COUNTY': 'X',
  S: 'S',
  'STATEN ISLAND': 'S',
  RICHMOND: 'S',
  'RICHMOND COUNTY': 'S',
});

const NYC_BOROUGH_JURISDICTION_TOKENS: ReadonlySet<string> = new Set([
  'new york city',
  'new york',
  'new york county',
  'kings county',
  'queens county',
  'bronx county',
  'richmond county',
  'manhattan',
  'brooklyn',
  'queens',
  'bronx',
  'staten island',
]);

const NYC_BOROUGH_COUNTY_FIPS_KEYS: ReadonlySet<string> = new Set([
  'census:194805',
  'tiger:place:3651000',
  'tiger:county:36061',
  'tiger:county:36047',
  'tiger:county:36081',
  'tiger:county:36005',
  'tiger:county:36085',
]);

/** One contact-free NYC CFB candidate registration record stored in the sanitized snapshot. */
export type NycCfbCandidateRecord = {
  readonly candId: string;
  readonly candidateName: string;
  readonly officeCode: string;
  readonly officeLabel: string;
  readonly district: string | null;
  readonly electionYear: number;
  /** Literal cycle string including special suffixes (`2025A`, `2025B`, `2026A`, `2029`). */
  readonly literalCycle?: string;
  /** Separate campaign-finance termination flag; never removes a candidate from a ballot track. */
  readonly terminated?: boolean;
  readonly terminationDate?: string | null;
  /** Finance participation class (never a party affiliation). */
  readonly participationClass?: string | null;
  readonly receivedDate?: string | null;
  readonly effectiveDate?: string | null;
};

type SanitizedSnapshot = {
  readonly version: 1 | 2;
  readonly cycles?: readonly string[];
  readonly records: readonly NycCfbCandidateRecord[];
};

function clean(value: string | undefined): string {
  return (value ?? '').replace(/\s+/gu, ' ').trim();
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function normaliseHeader(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '_')
    .replace(/^_|_$/gu, '');
}

function pickCell(row: Readonly<Record<string, string>>, keys: readonly string[]): string {
  for (const key of keys) {
    const val = row[key];
    if (val !== undefined && val.trim() !== '') {
      return clean(val);
    }
  }
  return '';
}

function officeCodeFromRaw(rawOffice: string): string {
  const upper = clean(rawOffice).toUpperCase();
  if (upper === 'MAYOR') return '1';
  if (upper === 'PUBLIC ADVOCATE') return '2';
  if (upper === 'COMPTROLLER' || upper === 'CITY COMPTROLLER') return '3';
  if (upper === 'BOROUGH PRESIDENT') return '4';
  if (upper === 'CITY COUNCIL' || upper === 'MEMBER OF THE CITY COUNCIL') return '5';
  return upper;
}

/** Parses an exact integer NYC Council district number (1..51), stripping leading zeroes. */
export function parseExactNycCouncilDistrict(raw: string | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  const unwrapped = clean(raw.replace(/^\((.*)\)$/u, '$1')).replace(/^district\s+/iu, '');
  if (!/^\d{1,2}$/u.test(unwrapped)) return null;
  const n = Number(unwrapped);
  return Number.isInteger(n) && n >= 1 && n <= 51 ? n : null;
}

/** Normalizes a borough code or borough/county name to `M | K | Q | X | S`, or null. */
export function normalizeNycBoroughCode(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const cleaned = clean(raw.replace(/^\((.*)\)$/u, '$1')).toUpperCase();
  return BOROUGH_TEXT_TO_CODE[cleaned] ?? null;
}

/**
 * Resolves an NYC CFB candidate record to a single `ParseContext` office slug, or null.
 *
 * CR-50 fixes:
 * - City Council districts match exact whole numbers (`1..51`), never substrings (`1` never matches `11`).
 * - Borough Presidents resolve via `NYC_BOROUGH_COUNTY_TABLE` (`M->New York`, `K->Kings`,
 *   `S->Richmond`, `X->Bronx`, `Q->Queens`) and strictly require an explicit Borough President
 *   office under NYC/NYC-borough jurisdiction, never widening to unrelated statewide county executives.
 */
export function resolveNycCfbOffice(
  record: Pick<NycCfbCandidateRecord, 'officeCode' | 'officeLabel' | 'district'>,
  parse: ParseContext,
): string | null {
  const officeTypeId = nycOfficeType(record.officeCode);
  if (officeTypeId === null) return null;

  const active = parse.offices.filter((o) => !o.placeholder);
  const nycCityJurKeys = new Set<string>(['census:194805', 'tiger:place:3651000']);
  const nycAllJurKeys = new Set<string>(NYC_BOROUGH_COUNTY_FIPS_KEYS);

  for (const j of parse.jurisdictions) {
    const norm = normaliseOfficeText(j.name);
    if (norm === normaliseOfficeText(NYC_JURISDICTION_NAME) || norm === 'new york city') {
      nycCityJurKeys.add(j.key);
      nycAllJurKeys.add(j.key);
    } else if (norm === 'new york' && j.kind === 'city') {
      nycCityJurKeys.add(j.key);
      nycAllJurKeys.add(j.key);
    } else if (NYC_BOROUGH_JURISDICTION_TOKENS.has(norm)) {
      nycAllJurKeys.add(j.key);
    }
  }

  const councilNum =
    record.officeLabel === 'City Council' ? parseExactNycCouncilDistrict(record.district) : null;
  if (record.officeLabel === 'City Council' && councilNum === null) return null;

  const boroughCode =
    record.officeLabel === 'Borough President' ? normalizeNycBoroughCode(record.district) : null;
  if (record.officeLabel === 'Borough President' && boroughCode === null) return null;

  const candidates = active.filter((o) => {
    if (o.officeTypeId !== officeTypeId) return false;
    const normTitle = normaliseOfficeText(o.title);

    if (record.officeLabel === 'Borough President') {
      if (!normTitle.includes('borough president')) return false;
      if (parse.jurisdictions.length > 0 && !nycAllJurKeys.has(o.jurisdictionKey)) {
        // Reject upstate county executives outside NYC/NYC boroughs.
        return false;
      }
      const entry = boroughCode !== null ? NYC_BOROUGH_COUNTY_TABLE[boroughCode] : undefined;
      if (entry === undefined) return false;
      return entry.aliases.some(
        (alias) =>
          normTitle.startsWith(`${alias} `) ||
          normTitle.includes(` ${alias} `) ||
          normTitle.includes(`${alias} borough president`),
      );
    }

    // All non-borough NYC offices (Mayor, Public Advocate, Comptroller, City Council) MUST belong to NYC.
    if (!nycCityJurKeys.has(o.jurisdictionKey)) {
      return false;
    }

    if (record.officeLabel === 'Mayor') {
      return normTitle.includes('mayor');
    }
    if (record.officeLabel === 'Public Advocate') {
      return normTitle.includes('public advocate');
    }
    if (record.officeLabel === 'Comptroller') {
      return normTitle.includes('comptroller');
    }
    if (record.officeLabel === 'City Council' && councilNum !== null) {
      const exactDistrictRe = new RegExp(
        `(?:\\bdistrict\\s+0*${String(councilNum)}\\b|\\s0*${String(councilNum)}$)`,
        'u',
      );
      return exactDistrictRe.test(normTitle);
    }
    return false;
  });

  return candidates.length === 1 ? (candidates[0]?.slug ?? null) : null;
}

/**
 * Parses the NYC CFB `cycle-labels` API payload, preserving literal election cycle strings
 * (`2025`, `2025A`, `2025B`, `2026`, `2026A`, `2029`) while excluding transition/inaugural
 * cycles (`2025T`, `2026T`).
 */
export function parseNycCfbCycleLabels(jsonText: string, minYear: number): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText) as unknown;
  } catch {
    throw new FilingFormatError('NYC CFB cycle-labels response is not valid JSON');
  }
  let items: unknown[];
  if (Array.isArray(parsed)) {
    items = parsed;
  } else if (typeof parsed === 'object' && parsed !== null) {
    const obj = parsed as { cycles?: unknown[]; data?: unknown[]; items?: unknown[] };
    if (Array.isArray(obj.cycles)) {
      items = obj.cycles;
    } else if (Array.isArray(obj.data)) {
      items = obj.data;
    } else if (Array.isArray(obj.items)) {
      items = obj.items;
    } else {
      // Live NYC CFB `cycle-labels` endpoint returns a JSON map: `{ "2026": "...", "2029": "..." }`.
      items = Object.keys(obj);
    }
  } else {
    items = [];
  }

  const cycles = new Set<string>();
  for (const item of items) {
    let raw = '';
    if (typeof item === 'string') {
      raw = clean(item);
    } else if (typeof item === 'object' && item !== null) {
      const obj = item as Record<string, unknown>;
      const val = obj['cycle'] ?? obj['ec'] ?? obj['label'] ?? obj['value'];
      raw = typeof val === 'string' || typeof val === 'number' ? clean(String(val)) : '';
    }
    if (raw === '' || TRANSITION_CYCLE_RE.test(raw)) continue;
    const match = LITERAL_CYCLE_RE.exec(raw.toUpperCase());
    if (match?.[1] === undefined) continue;
    const year = Number(match[1]);
    if (year < minYear) continue;
    cycles.add(`${match[1]}${match[2] ?? ''}`);
  }

  return [...cycles].sort(byteOrder);
}

/**
 * Extracts contact-free candidate registrations from NYC CFB's `candidate-list?cycle=<cycle>`
 * JSON API response. Preserves literal cycle codes, termination status, participation class, and
 * office changes independently (keyed by literalCycle + candId + officeCode + district).
 */
export function extractNycCfbCandidatesFromApi(
  jsonText: string,
  literalCycle: string,
): NycCfbCandidateRecord[] {
  const cycleMatch = LITERAL_CYCLE_RE.exec(clean(literalCycle).toUpperCase());
  if (cycleMatch?.[1] === undefined || TRANSITION_CYCLE_RE.test(literalCycle)) {
    return [];
  }
  const normalizedCycle = `${cycleMatch[1]}${cycleMatch[2] ?? ''}`;
  const electionYear = Number(cycleMatch[1]);

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText) as unknown;
  } catch {
    throw new FilingFormatError('NYC CFB candidate-list response is not valid JSON');
  }
  const items: unknown[] = Array.isArray(parsed)
    ? parsed
    : typeof parsed === 'object' && parsed !== null
      ? ((parsed as { candidates?: unknown[]; data?: unknown[]; items?: unknown[] }).candidates ??
        (parsed as { data?: unknown[] }).data ??
        (parsed as { items?: unknown[] }).items ??
        [])
      : [];

  const byKey = new Map<string, NycCfbCandidateRecord>();
  for (const item of items) {
    if (typeof item !== 'object' || item === null) continue;
    const rec = item as Record<string, unknown>;
    const str = (keys: readonly string[]): string => {
      for (const k of keys) {
        const v = rec[k];
        if (typeof v === 'string' && v.trim() !== '') return clean(v);
        if (typeof v === 'number' && Number.isFinite(v)) return String(v);
      }
      return '';
    };

    const rawOffice = str([
      'office_cd',
      'office',
      'officeCode',
      'officeCd',
      'office_name',
      'officeName',
      'officeSought',
      'office_sought',
    ]);
    const officeCode = officeCodeFromRaw(rawOffice);
    if (nycOfficeType(officeCode) === null) continue;
    const officeLabel = OFFICE_LABELS[officeCode] ?? OFFICE_LABELS[rawOffice.toUpperCase()] ?? '';
    if (officeLabel === '') continue;

    const rawName = str(['candName', 'candidateName', 'name', 'cand_name']).replace(
      ID_SUFFIX_RE,
      '',
    );
    const candidateName = clean(rawName);
    if (candidateName === '' || looksPersonal(candidateName)) continue;

    const candId =
      str(['candId', 'candidateId', 'cand_id', 'id']) ||
      `NYC-${normalizedCycle}-${candidateName.toLowerCase()}`;
    const rawDistrict =
      officeLabel === 'City Council'
        ? str(['district_cd', 'boroDist', 'boro_dist', 'district', 'boroughDistrict'])
        : officeLabel === 'Borough President'
          ? str(['boro_cd', 'boro_name', 'boroDist', 'boro_dist', 'borough', 'boroughDistrict'])
          : str(['boroDist', 'boro_dist', 'district', 'borough', 'boroughDistrict']);
    const district =
      officeLabel === 'City Council'
        ? (() => {
            const n = parseExactNycCouncilDistrict(rawDistrict);
            return n === null ? null : String(n);
          })()
        : officeLabel === 'Borough President'
          ? normalizeNycBoroughCode(rawDistrict)
          : null;

    const rawTermDate = str(['terminationDate', 'termDate', 'terminatedDate', 'termination_date']);
    const rawStatus = str(['status', 'registrationStatus', 'candStatus']).toLowerCase();
    const terminated =
      rec['terminated'] === true || rawTermDate !== '' || /\bterminated\b/iu.test(rawStatus);
    const participationClass =
      str([
        'class_name',
        'classification',
        'participationClass',
        'candidate_classification_cd',
        'class',
      ]) || null;
    const receivedDate = str(['receivedDate', 'dateFiled', 'registrationDate']) || null;
    const effectiveDate = str(['effectiveDate']) || null;

    const key = `${normalizedCycle}|${candId}|${officeCode}|${district ?? ''}`;
    if (!byKey.has(key)) {
      byKey.set(key, {
        candId,
        candidateName,
        officeCode,
        officeLabel,
        district,
        electionYear,
        literalCycle: normalizedCycle,
        terminated,
        terminationDate: rawTermDate === '' ? null : rawTermDate,
        participationClass,
        receivedDate,
        effectiveDate,
      });
    }
  }

  return [...byKey.values()].sort(
    (a, b) =>
      byteOrder(
        a.literalCycle ?? String(a.electionYear),
        b.literalCycle ?? String(b.electionYear),
      ) ||
      byteOrder(a.candId, b.candId) ||
      byteOrder(a.officeCode, b.officeCode) ||
      byteOrder(a.district ?? '', b.district ?? '') ||
      byteOrder(a.candidateName, b.candidateName),
  );
}

/** Discovers upcoming `EC<yyyy>_FinancialAnalysis.csv` URLs on the NYC CFB data library page. */
export function discoverNycCfbCsvUrls(html: string, minYear: number): string[] {
  const byYear = new Map<number, string>();
  for (const match of html.matchAll(SUMMARY_LINK_RE)) {
    const rawHref = (match[1] ?? match[3] ?? '').trim();
    const yearStr = match[2] ?? match[4] ?? '';
    if (!YEAR_RE.test(yearStr)) continue;
    const year = Number(yearStr);
    if (year < minYear) continue;
    try {
      const url = new URL(rawHref, NYC_LIBRARY_PAGE);
      if (url.hostname.toLowerCase() !== 'www.nyccfb.info') continue;
      url.protocol = 'https:';
      url.search = '';
      url.hash = '';
      if (!byYear.has(year)) {
        byYear.set(year, url.href);
      }
    } catch {
      continue;
    }
  }
  return [...byYear.entries()].sort(([a], [b]) => a - b).map(([, href]) => href);
}

/**
 * Extracts contact-free candidate records from an NYC CFB FinancialAnalysis or Candidate CSV
 * strictly in memory, ignoring all address/phone/email/donor/intermediary columns.
 */
export function extractNycCfbCandidatesFromCsv(
  csvText: string,
  minYear: number,
): NycCfbCandidateRecord[] {
  const trimmed = csvText.trim();
  if (trimmed === '') {
    throw new FilingFormatError('empty NYC CFB CSV body');
  }
  if (trimmed.startsWith('<')) {
    throw new FilingFormatError('expected NYC CFB CSV, received HTML');
  }
  let records: Record<string, string>[];
  try {
    records = parseCsv<Record<string, string>>(csvText, {
      columns: (header: string[]) => header.map(normaliseHeader),
      skip_empty_lines: true,
      relax_column_count: true,
      bom: true,
    });
  } catch {
    throw new FilingFormatError('NYC CFB response is not valid CSV');
  }

  const byKey = new Map<string, NycCfbCandidateRecord>();
  for (const raw of records) {
    const cycleRaw = pickCell(raw, ['el_cycle', 'election', 'election_cycle', 'election_year']);
    if (TRANSITION_CYCLE_RE.test(cycleRaw)) continue;
    const cycleMatch = LITERAL_CYCLE_RE.exec(cycleRaw.toUpperCase());
    if (cycleMatch?.[1] === undefined) continue;
    const electionYear = Number(cycleMatch[1]);
    if (electionYear < minYear) continue;
    const literalCycle = `${cycleMatch[1]}${cycleMatch[2] ?? ''}`;

    const rawOffice = pickCell(raw, ['office', 'officecd', 'office_sought']);
    const officeCode = officeCodeFromRaw(rawOffice);
    if (nycOfficeType(officeCode) === null) continue;
    const officeLabel = OFFICE_LABELS[officeCode] ?? OFFICE_LABELS[rawOffice.toUpperCase()] ?? '';
    if (officeLabel === '') continue;

    const rawName = pickCell(raw, ['cand_name', 'candidate_name', 'recipname', 'name']).replace(
      ID_SUFFIX_RE,
      '',
    );
    const candidateName = clean(rawName);
    if (candidateName === '' || looksPersonal(candidateName)) continue;

    const candId =
      pickCell(raw, ['cand_id', 'recipid', 'candidate_id', 'id']) ||
      `NYC-${literalCycle}-${candidateName.toLowerCase()}`;
    const boroDist = pickCell(raw, ['boro_dist', 'district', 'borough_district']);
    const district =
      boroDist === ''
        ? null
        : officeLabel === 'City Council'
          ? (() => {
              const n = parseExactNycCouncilDistrict(boroDist);
              return n === null ? null : String(n);
            })()
          : officeLabel === 'Borough President'
            ? normalizeNycBoroughCode(boroDist)
            : nycDistrict(officeCode, boroDist);

    const key = `${literalCycle}|${candId}|${officeCode}|${district ?? ''}`;
    if (!byKey.has(key)) {
      byKey.set(key, {
        candId,
        candidateName,
        officeCode,
        officeLabel,
        district,
        electionYear,
        literalCycle,
        terminated: false,
        terminationDate: null,
      });
    }
  }

  return [...byKey.values()].sort(
    (a, b) =>
      a.electionYear - b.electionYear ||
      byteOrder(a.literalCycle ?? '', b.literalCycle ?? '') ||
      byteOrder(a.candId, b.candId) ||
      byteOrder(a.candidateName, b.candidateName),
  );
}

function electionDateForCycle(rec: NycCfbCandidateRecord): {
  readonly electionDate: string;
  readonly electionKind: ElectionKind;
} {
  const cycle = rec.literalCycle?.toUpperCase() ?? String(rec.electionYear);
  const special = NYC_SPECIAL_ELECTION_DATES[cycle];
  if (special !== undefined) {
    return { electionDate: special, electionKind: 'special' };
  }
  return {
    electionDate: novemberElectionDay(rec.electionYear),
    electionKind: 'general',
  };
}

/** Parses sanitized NYC CFB candidate records into allow-listed `ParsedFiling` rows. */
export function parseNycCfbRecords(
  records: readonly NycCfbCandidateRecord[],
  parse: ParseContext,
): ParseResult {
  const filings = new Map<string, ParsedFiling>();
  const statusLabels = new Set<string>(['committee_registered']);
  let errors = 0;
  let withheld = 0;

  for (const rec of records) {
    const { electionDate, electionKind } = electionDateForCycle(rec);
    if (electionDate < parse.today) {
      withheld += 1;
      continue;
    }

    const nameFormat: 'last_first' | 'first_last' = rec.candidateName.includes(',')
      ? 'last_first'
      : 'first_last';
    const boroEntry =
      rec.officeLabel === 'Borough President' && rec.district !== null
        ? NYC_BOROUGH_COUNTY_TABLE[rec.district]
        : undefined;
    const districtLabel =
      rec.officeLabel === 'City Council' && rec.district !== null
        ? `District ${rec.district}`
        : rec.officeLabel === 'Borough President' && rec.district !== null
          ? (boroEntry?.county ?? rec.district)
          : null;
    const officeText = [rec.officeLabel, districtLabel]
      .filter((part): part is string => part !== null)
      .join(' - ');

    // A finance committee termination is tracked separately; it never drops a registration lead
    // or removes a candidate from ballot access.
    const row: AllowedFilingRow = {
      name: rec.candidateName,
      ...nameParts(rec.candidateName, nameFormat),
      office_text: officeText,
      district_text: rec.district,
      jurisdiction_text: NYC_JURISDICTION_NAME,
      party: null,
      filed_on: rec.receivedDate ?? null,
      status: 'committee_registered',
      election_date: electionDate,
      source_url:
        rec.literalCycle !== undefined
          ? `${NYC_CFB_CANDIDATE_LIST_URL}?cycle=${encodeURIComponent(rec.literalCycle)}`
          : NYC_CFB_CANDIDATES_PAGE,
    };

    if (Object.values(row).some((v) => typeof v === 'string' && looksPersonal(v))) {
      errors += 1;
      continue;
    }

    const officeHint = resolveNycCfbOffice(rec, parse);
    const key = filingKey({
      state: NYC_CFB_STATE,
      source: NYC_CFB_SOURCE_ID,
      electionDate: row.election_date,
      officeText: row.office_text,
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
    partyLabels: [],
    statusLabels: [...statusLabels].sort(byteOrder),
    withheld,
    ...(filings.size === 0 && errors === 0 && withheld === 0 ? { listedEmpty: true } : {}),
  };
}

/** Parses the sanitized v1/v2 JSON snapshot written by `fetchNycCfbCandidates`. */
export function parseNycCfbCandidates(raw: Uint8Array, parse: ParseContext): ParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8').decode(raw));
  } catch {
    throw new FilingFormatError('NYC CFB candidate snapshot is not valid JSON');
  }
  const version = (parsed as { version?: unknown } | null)?.version;
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    (version !== 1 && version !== 2) ||
    !Array.isArray((parsed as { records?: unknown }).records)
  ) {
    throw new FilingFormatError('NYC CFB candidate snapshot does not match version 1/2 schema');
  }
  return parseNycCfbRecords((parsed as SanitizedSnapshot).records, parse);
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

async function readTransientText(fetcher: Fetcher, url: string): Promise<string> {
  const chunks: Uint8Array[] = [];
  let responseMeta: StreamMeta | null = null;
  const result = await fetcher.stream(
    {
      url,
      class: 'adapter',
      state: NYC_CFB_STATE,
      purpose: `stream:${NYC_CFB_SOURCE_ID}`,
      maxBytes: MAX_BYTES,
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
  if (result.kind !== 'streamed') {
    throw streamError(result);
  }
  if (result.aborted || (responseMeta as StreamMeta | null)?.status !== 200) {
    throw new FilingFetchError('fetch_failed');
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Fetches NYC CFB candidate registrations from the live public cycle-labels + literal-cycle
 * candidate-list APIs (falling back to the annual Data Library FinancialAnalysis CSV when the
 * cycle API is unavailable in offline/legacy fixtures).
 *
 * CR-50 guard: NEVER writes a silent zero-row snapshot when expected registers return empty;
 * raises `FilingFetchError` so the previous good snapshot remains intact without refreshing proof.
 */
export async function fetchNycCfbCandidates(
  ctx: AdapterContext,
  fetcher: Fetcher,
): Promise<RawSnapshot | null> {
  const minYear = Number(ctx.parse.today.slice(0, 4));
  const allRecords: NycCfbCandidateRecord[] = [];
  const fetchedParts: string[] = [];
  let discoveredCycles: string[] = [];
  let primaryUrl = NYC_CFB_CYCLE_LABELS_URL;

  let cycleApiLoaded = false;
  try {
    const cycleLabelsJson = await readTransientText(fetcher, NYC_CFB_CYCLE_LABELS_URL);
    discoveredCycles = parseNycCfbCycleLabels(cycleLabelsJson, minYear);
    cycleApiLoaded = true;
    fetchedParts.push(NYC_CFB_CYCLE_LABELS_URL);
    for (const cycle of discoveredCycles) {
      const listUrl = `${NYC_CFB_CANDIDATE_LIST_URL}?cycle=${encodeURIComponent(cycle)}`;
      const listJson = await readTransientText(fetcher, listUrl);
      fetchedParts.push(listUrl);
      allRecords.push(...extractNycCfbCandidatesFromApi(listJson, cycle));
    }
  } catch (err) {
    if (
      err instanceof FilingFetchError &&
      (err.reason === 'disallowed' || err.reason === 'challenge')
    ) {
      throw err;
    }
    if (err instanceof FilingFormatError) {
      throw err;
    }
    // Cycle-labels API unavailable (e.g., legacy Data Library CSV fixture): fall through.
  }

  if (!cycleApiLoaded || allRecords.length === 0) {
    try {
      const libraryHtml = await readTransientText(fetcher, NYC_LIBRARY_PAGE);
      const csvUrls = discoverNycCfbCsvUrls(libraryHtml, minYear);
      if (csvUrls.length > 0) {
        primaryUrl = NYC_LIBRARY_PAGE;
        for (const csvUrl of csvUrls) {
          const csvText = await readTransientText(fetcher, csvUrl);
          fetchedParts.push(csvUrl);
          allRecords.push(...extractNycCfbCandidatesFromCsv(csvText, minYear));
        }
      }
    } catch (err) {
      if (
        err instanceof FilingFetchError &&
        (err.reason === 'disallowed' || err.reason === 'challenge')
      ) {
        throw err;
      }
      if (err instanceof FilingFormatError) {
        throw err;
      }
      if (!cycleApiLoaded) {
        throw err;
      }
    }
  }

  const deduped = new Map<string, NycCfbCandidateRecord>();
  for (const rec of allRecords) {
    const cycle = rec.literalCycle ?? String(rec.electionYear);
    const key = `${cycle}|${rec.candId}|${rec.officeCode}|${rec.district ?? ''}`;
    if (!deduped.has(key)) deduped.set(key, rec);
  }
  const records = [...deduped.values()].sort(
    (a, b) =>
      a.electionYear - b.electionYear ||
      byteOrder(a.literalCycle ?? '', b.literalCycle ?? '') ||
      byteOrder(a.candId, b.candId) ||
      byteOrder(a.candidateName, b.candidateName),
  );

  // CR-50: Never write an empty zero-row snapshot on missing/empty discovery.
  if (records.length === 0) {
    throw new FilingFetchError(
      'fetch_failed',
      `NYC CFB discovery returned zero eligible candidate registrations for minYear=${String(minYear)}`,
    );
  }

  const payload: SanitizedSnapshot = {
    version: 2,
    ...(discoveredCycles.length > 0 ? { cycles: discoveredCycles } : {}),
    records,
  };
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  const sha256 = createHash('sha256').update(body).digest('hex');

  if (ctx.previous !== null && ctx.previous.sha256 === sha256) {
    return null;
  }

  return putRawSnapshot(ctx.run.bucket, {
    state: NYC_CFB_STATE,
    source: NYC_CFB_SOURCE_ID,
    now: ctx.run.now,
    ext: 'txt',
    body,
    url: primaryUrl,
    status: 200,
    ...(fetchedParts.length > 0 ? { parts: fetchedParts } : {}),
  });
}

export function createNycCfbCandidates(deps: { readonly fetcher: Fetcher | null }): FilingAdapter {
  return {
    id: NYC_CFB_SOURCE_ID,
    state: NYC_CFB_STATE,
    class: 'single_file',
    conditional: false,
    coversLocalOffices: true,
    fetch: (ctx) => fetchNycCfbCandidates(ctx, deps.fetcher ?? ctx.run.fetcher),
    parse: parseNycCfbCandidates,
  };
}

export const nycCfbCandidates: FilingAdapter = createNycCfbCandidates({ fetcher: null });
