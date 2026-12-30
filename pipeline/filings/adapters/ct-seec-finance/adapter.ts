// Connecticut State Elections Enforcement Commission (SEEC) eCRIS candidate committee
// registrations adapter (`ct-seec-finance`):
//
// Primary source (CR-57): public eCRIS `SearchingDoc.aspx` registration search (`rblFormType=REG`,
// `lstFYear=<electionYear>`, filing year unconstrained, `lstNoOfRecords` 250/5000, ASP.NET
// `__VIEWSTATE` / `__EVENTVALIDATION` form round-trip). Stops strictly before downloading any
// attachments or PDFs, reads ONLY public 0-based grid columns (`1, 2, 4, 5, 7, 8, 10, 13, 14, 15`),
// runs a scoped Municipality dropdown disambiguation pass whenever municipal rows omit town name,
// validates echoed search criteria / grid headers / row counts / page caps / explicit empty state,
// and refuses to persist a silent empty snapshot on challenge, lost form state, unexpected columns,
// capped result, or missing result page.
//
// Also retains contact-free streaming helpers for eCRIS `CurPreYears` bulk receipt files.
// Status: every emitted candidate registration row is labeled `committee_registered` (registered to
// raise money, not ballot qualification). Exploratory committees are retained as review leads only.
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { load } from 'cheerio';
import { novemberElectionDay } from '@citizenrun/rules';
import { IsoDateSchema, looksPersonal, normaliseOfficeText } from '@citizenrun/shared';
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import type { Fetcher, StreamMeta, StreamResult } from '../../../lib/fetch/types.ts';
import { CT_PROBATE_TITLES } from '../../../sources/state-local-rosters/ct-probate-judges.ts';
import {
  CT_CANDIDATE_COMMITTEE_TYPE,
  CT_DOWNLOADS_HOST,
  CT_DOWNLOADS_PAGE,
  CT_PAGE_MAX_BYTES,
  columnsOf,
  parseCtDate,
  readCtCsv,
  readCtXlsx,
} from '../../../sources/states/ct-seec.ts';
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

export const CT_SEEC_FINANCE_SOURCE_ID = 'ct-seec-finance';
export const CT_SEEC_FINANCE_STATE = 'CT';
export const CT_SEEC_FINANCE_PAGE = CT_DOWNLOADS_PAGE;
export const CT_SEEC_REGISTRATION_SEARCH_URL =
  'https://seec.ct.gov/eCrisReporting/SearchingDoc.aspx';

/** Public candidate-committee columns read in memory from CurPreYears bulk files. */
export const CT_SEEC_FINANCE_COLUMNS = [
  'Committee ID',
  'Committee Type',
  'Candidate First Name',
  'Candidate Last Name',
  'Office Sought',
  'District',
] as const;

/** Contributor/donor columns present in eCRIS files that must never be mapped, logged, or stored. */
export const CT_SEEC_FORBIDDEN_COLUMNS: readonly string[] = [
  'Contributor Name',
  'Contributor First Name',
  'Contributor Last Name',
  'Employer',
  'Occupation',
  'zip',
  'Amount',
];

/**
 * Exact 0-based column indices read from the public eCRIS `SearchingDoc.aspx` registration grid.
 * All other columns (document/PDF links, committee contact details, etc.) are dropped immediately.
 */
export const CT_SEEC_REG_GRID_COLUMNS = Object.freeze({
  form: 1,
  candidate: 2,
  office: 4,
  committeeClass: 5,
  reportType: 7,
  version: 8,
  receivedOn: 10,
  electionYear: 13,
  filedYear: 14,
  district: 15,
} as const);

const MIN_REG_GRID_COLUMNS = 16;

const EXPECTED_HEADER_PATTERNS: Readonly<Record<keyof typeof CT_SEEC_REG_GRID_COLUMNS, RegExp>> = {
  form: /\bform\b/iu,
  candidate: /\b(?:candidate|chairperson|chair|filer)\b/iu,
  office: /\boffice\b/iu,
  committeeClass: /\b(?:committee|type|class)\b/iu,
  reportType: /\b(?:report|document|filing|type)\b/iu,
  version: /\b(?:version|amend|status|state)\b/iu,
  receivedOn: /\b(?:receiv|approv|date)\b/iu,
  electionYear: /\b(?:election|elec).*(?:year|yr)\b/iu,
  filedYear: /\b(?:filed|filing|file).*(?:year|yr)\b/iu,
  district: /\bdistrict\b/iu,
};

/**
 * Verified CT eCRIS municipality dropdown codes mapped to canonical jurisdiction keys (e.g.
 * New Haven `09300` -> `census:161447`). Unlisted municipalities resolve uniquely against
 * `ParseContext.jurisdictions` by normalized town/city name; ambiguous or unmapped towns are held.
 */
export const CT_ECRIS_MUNICIPALITY_JURISDICTIONS: Readonly<
  Record<string, { readonly name: string; readonly jurisdictionKey: string }>
> = Object.freeze({
  '09300': { name: 'New Haven', jurisdictionKey: 'census:161447' },
});

const RECEIPTS_LINK_RE =
  /\/ecrisreporting\/Data\/eCrisDownloads\/exportdatafiles\/Receipts(\d{4})ElectionYearCandidateExploratoryCommittees\.(csv|xlsx)$/iu;
const COMMITTEE_ID_RE = /^\d{1,12}$/u;
const YEAR_RE = /^\d{4}$/u;
const DISTRICT_NUM_RE = /(\d{1,3})/u;
const SPECIAL_OR_NON_NOVEMBER_RE = /\b(?:special|vacancy|may\s+election|spring\s+election)\b/iu;
const EXPLICIT_EMPTY_RE =
  /\b(?:no\s+(?:matching\s+)?(?:records?|documents?|results?)\s+(?:were\s+)?found|0\s+records?\s+(?:found|returned)|no\s+data\s+(?:found|available))\b/iu;
const CHALLENGE_OR_ERROR_RE =
  /\b(?:access\s+denied|verify\s+you\s+are\s+human|cloudflare|imperva|incapsula|captcha|session\s+(?:has\s+)?expired|runtime\s+error|server\s+error\s+in)\b/iu;

const STATEWIDE_OFFICE_TYPES: Readonly<
  Record<string, { readonly officeTypeId: string; readonly titleCue: string }>
> = {
  governor: { officeTypeId: 'governor', titleCue: 'governor' },
  'lieutenant governor': { officeTypeId: 'statewide-executive-other', titleCue: 'lieutenant' },
  'lt governor': { officeTypeId: 'statewide-executive-other', titleCue: 'lieutenant' },
  'secretary of the state': { officeTypeId: 'secretary-of-state', titleCue: 'secretary' },
  'secretary of state': { officeTypeId: 'secretary-of-state', titleCue: 'secretary' },
  'state treasurer': { officeTypeId: 'state-treasurer', titleCue: 'treasurer' },
  treasurer: { officeTypeId: 'state-treasurer', titleCue: 'treasurer' },
  'state comptroller': { officeTypeId: 'state-treasurer', titleCue: 'comptroller' },
  comptroller: { officeTypeId: 'state-treasurer', titleCue: 'comptroller' },
  'attorney general': { officeTypeId: 'attorney-general', titleCue: 'attorney general' },
};

const CT_MUNICIPAL_OFFICE_RE =
  /\b(?:mayor|first\s+selectm[ae]n|selectm[ae]n|board\s+of\s+selectmen|board\s+of\s+alders?|alder(?:man|woman|person)?|city\s+council|town\s+council|common\s+council|council(?:or|lor|member)?|board\s+of\s+education|school\s+board|board\s+of\s+finance|board\s+of\s+assessment|town\s+clerk|city\s+clerk|tax\s+collector|town\s+treasurer|city\s+treasurer|planning\s+and\s+zoning|zoning\s+board|constable|registrar\s+of\s+voters|municipal|borough)\b/iu;

export type CtSeecCommitteeClass = 'Candidate' | 'Exploratory';
export type CtSeecFilingVersion = 'Original' | 'Amendment';

export type CtSeecDownloadLink = {
  readonly year: number;
  readonly format: 'csv' | 'xlsx';
  readonly url: string;
};

/** One contact-free candidate/exploratory committee registration record stored in the sanitized snapshot. */
export type CtSeecCandidateRecord = {
  readonly committeeId: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly candidateName?: string;
  readonly officeSought: string;
  readonly district: string | null;
  readonly electionYear: number;
  readonly filedYear?: number | null;
  readonly form?: string | null;
  readonly committeeClass?: CtSeecCommitteeClass;
  readonly reportType?: string | null;
  readonly version?: CtSeecFilingVersion;
  /** Date SEEC received/approved the registration (distinct from snapshot publication date). */
  readonly receivedOn?: string | null;
  readonly municipalityCode?: string | null;
  readonly municipalityName?: string | null;
  readonly municipalityAmbiguous?: boolean;
  readonly sourceUrl: string;
};

type SanitizedSnapshot = {
  readonly version: 1;
  /** Snapshot publication/fetch date, kept strictly distinct from each row's `receivedOn`. */
  readonly publishedOn?: string;
  readonly explicitEmpty?: boolean;
  readonly records: readonly CtSeecCandidateRecord[];
};

export type CtSeecSearchPageParse = {
  readonly records: readonly CtSeecCandidateRecord[];
  readonly explicitEmpty: boolean;
  readonly reportedTotal: number | null;
  readonly rawRowCount: number;
};

export type CtSeecMunicipalityOption = {
  readonly code: string;
  readonly name: string;
};

function clean(text: string | null | undefined): string {
  return (text ?? '').replace(/\s+/gu, ' ').trim();
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function normaliseTownKey(raw: string): string {
  return normaliseOfficeText(
    clean(raw)
      .replace(/^(?:city|town|borough)\s+of\s+/iu, '')
      .replace(/\s+(?:city|town|borough)$/iu, ''),
  );
}

/** True when `officeSought` is a Connecticut municipal/town/city office (not state, legislative, or probate). */
export function isCtMunicipalOffice(officeSought: string): boolean {
  const norm = normaliseOfficeText(officeSought);
  if (
    norm === 'state senator' ||
    norm === 'state senate' ||
    norm === 'state representative' ||
    norm === 'state house' ||
    norm.includes('probate') ||
    Object.hasOwn(STATEWIDE_OFFICE_TYPES, norm)
  ) {
    return false;
  }
  return CT_MUNICIPAL_OFFICE_RE.test(officeSought);
}

function classifyCommitteeClass(raw: string): CtSeecCommitteeClass | null {
  const norm = normaliseOfficeText(raw);
  if (norm === 'candidate' || norm === 'candidate committee') return 'Candidate';
  if (norm === 'exploratory' || norm === 'exploratory committee') return 'Exploratory';
  // Drop IE / PAC / party / slate / unclassified committees immediately.
  return null;
}

function normaliseVersion(raw: string): CtSeecFilingVersion {
  return /amend/iu.test(raw) ? 'Amendment' : 'Original';
}

function isSpecialOrNonNovemberContest(
  rec: Pick<CtSeecCandidateRecord, 'officeSought' | 'district' | 'reportType'>,
): boolean {
  return (
    SPECIAL_OR_NON_NOVEMBER_RE.test(rec.officeSought) ||
    SPECIAL_OR_NON_NOVEMBER_RE.test(rec.district ?? '') ||
    SPECIAL_OR_NON_NOVEMBER_RE.test(rec.reportType ?? '')
  );
}

/** Resolves a CT probate district identifier (`PD-38`, `38`, `District 38`, `New Haven`, `Tobacco Valley`) to its `PD-XX` code. */
export function resolveCtProbateDistrictCode(rawDistrict: string | null): string | null {
  if (rawDistrict === null) return null;
  const trimmed = clean(rawDistrict);
  if (trimmed === '') return null;
  const pdMatch = /\bPD[-\s]?0*(\d{1,2})\b/iu.exec(trimmed);
  if (pdMatch !== null) {
    const n = Number(pdMatch[1]);
    if (n >= 1 && n <= 54) {
      const code = `PD-${String(n).padStart(2, '0')}`;
      return Object.hasOwn(CT_PROBATE_TITLES, code) ? code : null;
    }
    return null;
  }
  const numMatch = /^(?:probate\s+)?(?:district\s*#?\s*)?0*(\d{1,2})$/iu.exec(trimmed);
  if (numMatch !== null) {
    const n = Number(numMatch[1]);
    if (n >= 1 && n <= 54) {
      const code = `PD-${String(n).padStart(2, '0')}`;
      return Object.hasOwn(CT_PROBATE_TITLES, code) ? code : null;
    }
    return null;
  }
  const norm = normaliseOfficeText(trimmed);
  const matches = Object.entries(CT_PROBATE_TITLES).filter(([, meta]) => {
    const labelNorm = normaliseOfficeText(meta.label);
    const titleNorm = normaliseOfficeText(meta.title);
    return norm === labelNorm || norm === titleNorm || titleNorm.includes(norm);
  });
  return matches.length === 1 ? (matches[0]?.[0] ?? null) : null;
}

/**
 * Resolves a CT municipality (via eCRIS code or disambiguated town name) to a single canonical
 * jurisdiction key (e.g. `09300` -> `census:161447`). Returns null when unmapped or ambiguous.
 */
export function resolveCtMunicipalityJurisdictionKey(
  record: Pick<
    CtSeecCandidateRecord,
    'municipalityCode' | 'municipalityName' | 'municipalityAmbiguous'
  >,
  parse: ParseContext,
): string | null {
  if (record.municipalityAmbiguous === true) return null;
  const code = clean(record.municipalityCode);
  if (code !== '' && Object.hasOwn(CT_ECRIS_MUNICIPALITY_JURISDICTIONS, code)) {
    const mapped = CT_ECRIS_MUNICIPALITY_JURISDICTIONS[code];
    if (mapped !== undefined) {
      return mapped.jurisdictionKey;
    }
  }
  const rawName =
    clean(record.municipalityName) ||
    (code !== '' && Object.hasOwn(CT_ECRIS_MUNICIPALITY_JURISDICTIONS, code)
      ? (CT_ECRIS_MUNICIPALITY_JURISDICTIONS[code]?.name ?? '')
      : '');
  if (rawName === '') return null;
  const target = normaliseTownKey(rawName);
  if (target === '') return null;
  const matches = parse.jurisdictions.filter(
    (j) => j.kind !== 'state' && normaliseTownKey(j.name) === target,
  );
  return matches.length === 1 ? (matches[0]?.key ?? null) : null;
}

function localCtOfficeTypeOf(normOffice: string): string | null {
  if (/\bmayor\b/iu.test(normOffice)) return 'mayor';
  if (/\bfirst\s+selectm[ae]n\b/iu.test(normOffice)) return 'town-executive';
  if (/\bselectm[ae]n|board\s+of\s+selectmen\b/iu.test(normOffice)) return 'township-board';
  if (
    /\b(?:board\s+of\s+alders?|alder|city\s+council|town\s+council|common\s+council|council)\b/iu.test(
      normOffice,
    )
  ) {
    return 'city-council';
  }
  if (/\b(?:board\s+of\s+education|school\s+board)\b/iu.test(normOffice)) return 'school-board';
  return null;
}

/**
 * Resolves a CT SEEC registration record against `ParseContext` offices:
 * - Constitutional statewide executive offices
 * - Numeric legislative districts (`State Senator` 1–36, `State Representative` 1–151)
 * - All 54 Probate Districts via `CT_PROBATE_TITLES` (`PD-01`..`PD-54`)
 * - Disambiguated municipal offices (e.g. New Haven `09300` -> `census:161447`)
 */
export function resolveCtSeecOffice(
  record: Pick<
    CtSeecCandidateRecord,
    'officeSought' | 'district' | 'municipalityCode' | 'municipalityName' | 'municipalityAmbiguous'
  >,
  parse: ParseContext,
): string | null {
  const active = parse.offices.filter((o) => !o.placeholder);
  const normOffice = normaliseOfficeText(record.officeSought);

  // 1. Statewide executive offices.
  if (Object.hasOwn(STATEWIDE_OFFICE_TYPES, normOffice)) {
    const spec = STATEWIDE_OFFICE_TYPES[normOffice];
    if (spec !== undefined) {
      const matches = active.filter(
        (o) =>
          o.jurisdictionKey === 'state:CT' &&
          o.officeTypeId === spec.officeTypeId &&
          normaliseOfficeText(o.title).includes(spec.titleCue),
      );
      if (matches.length === 1) return matches[0]?.slug ?? null;
    }
  }

  // 2. Numeric legislative districts (State Senator / State Representative).
  if (
    normOffice === 'state senator' ||
    normOffice === 'state senate' ||
    normOffice === 'state representative' ||
    normOffice === 'state house'
  ) {
    const isSenate = normOffice.includes('senat');
    const officeTypeId = isSenate ? 'state-senate' : 'state-house';
    const distMatch = DISTRICT_NUM_RE.exec(record.district ?? '');
    if (distMatch === null) return null;
    const distNum = Number(distMatch[1]);
    const maxDist = isSenate ? 36 : 151;
    if (!Number.isInteger(distNum) || distNum < 1 || distNum > maxDist) return null;
    const padded = String(distNum).padStart(3, '0');
    const districtKey = `tiger:${isSenate ? 'sldu' : 'sldl'}:09${padded}`;
    const matches = active.filter(
      (o) =>
        o.officeTypeId === officeTypeId &&
        (o.districtKey === districtKey ||
          new RegExp(`\\bdistrict\\s+0*${String(distNum)}\\b`, 'iu').test(o.title)),
    );
    return matches.length === 1 ? (matches[0]?.slug ?? null) : null;
  }

  // 3. 54 Probate Districts via CT_PROBATE_TITLES.
  if (normOffice.includes('probate')) {
    const code = resolveCtProbateDistrictCode(record.district ?? record.municipalityName ?? null);
    if (code === null) return null;
    const meta = CT_PROBATE_TITLES[code];
    if (meta === undefined) return null;
    const wantedTitle = normaliseOfficeText(meta.title);
    const matches = active.filter(
      (o) => o.officeTypeId === 'trial-judge' && normaliseOfficeText(o.title) === wantedTitle,
    );
    return matches.length === 1 ? (matches[0]?.slug ?? null) : null;
  }

  // 4. Municipal offices (require unambiguous municipality resolution).
  if (isCtMunicipalOffice(record.officeSought)) {
    const jurKey = resolveCtMunicipalityJurisdictionKey(record, parse);
    if (jurKey === null) return null;
    const localType = localCtOfficeTypeOf(normOffice);
    if (localType === null) return null;
    const matches = active.filter(
      (o) => o.jurisdictionKey === jurKey && o.officeTypeId === localType,
    );
    if (matches.length === 1) return matches[0]?.slug ?? null;
    if (matches.length > 1 && record.district !== null && clean(record.district) !== '') {
      const distNorm = normaliseOfficeText(record.district);
      const distNum = DISTRICT_NUM_RE.exec(record.district)?.[1];
      const narrowed = matches.filter((o) => {
        const titleNorm = normaliseOfficeText(o.title);
        if (titleNorm.includes(distNorm)) return true;
        if (distNum !== undefined) {
          return new RegExp(`\\b(?:ward|district)\\s+0*${String(Number(distNum))}\\b`, 'iu').test(
            o.title,
          );
        }
        return false;
      });
      if (narrowed.length === 1) return narrowed[0]?.slug ?? null;
    }
  }

  return null;
}

// ---------------------------------------------------------------------------------------------
// eCRIS SearchingDoc.aspx ASP.NET form round-trip helpers & strict HTML grid parser

function extractAspnetHidden(html: string): Map<string, string> {
  const $ = load(html);
  const hidden = new Map<string, string>();
  $('input[type="hidden"][name]').each((_, el) => {
    const name = $(el).attr('name');
    if (name !== undefined && name !== '') {
      hidden.set(name, $(el).attr('value') ?? '');
    }
  });
  return hidden;
}

function findControlName(html: string, pattern: RegExp): string | null {
  const $ = load(html);
  for (const el of $('input[name], select[name], button[name]').toArray()) {
    const name = $(el).attr('name') ?? '';
    if (name !== '' && pattern.test(name)) {
      return name;
    }
  }
  return null;
}

function extractSelectOptions(
  html: string,
  selectName: string,
): { value: string; label: string }[] {
  const $ = load(html);
  const out: { value: string; label: string }[] = [];
  $(`select[name="${selectName.replaceAll('"', '\\"')}"] option`).each((_, el) => {
    const value = ($(el).attr('value') ?? '').trim();
    const label = clean($(el).text());
    out.push({ value, label });
  });
  return out;
}

function extractReportedTotalCount(text: string): {
  readonly total: number | null;
  readonly cappedHint: boolean;
} {
  const rangeMatch =
    /\b(?:showing|displaying|records?)\s+\d+\s*(?:-|to|–)\s*(\d+)\s+of\s+(\d+)\b/iu.exec(text);
  if (rangeMatch !== null) {
    const shownEnd = Number(rangeMatch[1]);
    const total = Number(rangeMatch[2]);
    return { total, cappedHint: total > shownEnd };
  }
  const totalMatch =
    /\b(?:total\s+(?:records?|results?|documents?)|records?\s+found)\s*[:-]?\s*(\d+)\b/iu.exec(
      text,
    );
  if (totalMatch !== null) {
    return { total: Number(totalMatch[1]), cappedHint: false };
  }
  const pageMatch = /\bpage\s+(\d+)\s+of\s+(\d+)\b/iu.exec(text);
  if (pageMatch !== null && Number(pageMatch[2]) > 1) {
    return { total: null, cappedHint: true };
  }
  return { total: null, cappedHint: false };
}

function parseCandidateNameParts(raw: string): {
  readonly firstName: string;
  readonly lastName: string;
} {
  const cleaned = clean(raw);
  if (cleaned === '') return { firstName: '', lastName: '' };
  if (cleaned.includes(',')) {
    const [last = '', rest = ''] = cleaned.split(',', 2).map((s) => clean(s));
    return { firstName: rest, lastName: last };
  }
  const tokens = cleaned.split(' ');
  if (tokens.length === 1) return { firstName: '', lastName: tokens[0] ?? '' };
  return {
    firstName: tokens.slice(0, -1).join(' '),
    lastName: tokens[tokens.length - 1] ?? '',
  };
}

function buildRegistrationRowKey(rec: CtSeecCandidateRecord): string {
  return [
    rec.form ?? '',
    (rec.candidateName ?? `${rec.firstName} ${rec.lastName}`).toLowerCase(),
    rec.officeSought.toUpperCase(),
    rec.committeeClass ?? 'Candidate',
    rec.reportType ?? '',
    rec.version ?? 'Original',
    rec.receivedOn ?? '',
    String(rec.electionYear),
    String(rec.filedYear ?? ''),
    (rec.district ?? '').toUpperCase(),
  ].join('|');
}

/**
 * Validates and parses a CT eCRIS `SearchingDoc.aspx` registration search HTML response.
 *
 * Enforces:
 * - Rejects challenge/error pages and lost ASP.NET form state (verifies echoed `rblFormType=REG`,
 *   `lstFYear=<electionYear>`, and municipality code when requested).
 * - Validates required 0-based grid column headers (`1, 2, 4, 5, 7, 8, 10, 13, 14, 15`) and drops
 *   all other columns immediately (never reading attachment/PDF links or private contact cells).
 * - Rejects capped result sets (`rawRowCount >= maxRecords`, `reportedTotal > rawRowCount`, or
 *   multi-page pagination controls) and missing receipt/result pages.
 * - Accepts an explicit empty-state banner ONLY when echoed search criteria are valid.
 */
export function parseCtSeecRegistrationSearchHtml(
  html: string,
  options: {
    readonly electionYear: number;
    readonly maxRecords: number;
    readonly municipalityCode?: string | null;
    readonly municipalityName?: string | null;
    readonly sourceUrl?: string;
  },
): CtSeecSearchPageParse {
  const trimmed = html.trim();
  if (trimmed === '' || !trimmed.includes('<')) {
    throw new FilingFormatError(
      'Connecticut eCRIS registration search returned empty or non-HTML body',
    );
  }
  const $ = load(html);
  const bodyText = clean($('body').text() || $.text());
  if (CHALLENGE_OR_ERROR_RE.test(bodyText)) {
    throw new FilingFetchError('challenge', 'Connecticut eCRIS returned challenge or error page');
  }

  // 1. Validate echoed search criteria whenever the search controls are present in the response.
  const formTypeRadios = $('input[type="radio"][name*="rblFormType"]');
  if (formTypeRadios.length > 0) {
    const checkedVal = formTypeRadios
      .filter((_, el) => $(el).is('[checked]'))
      .first()
      .attr('value')
      ?.trim();
    if (checkedVal?.toUpperCase() !== 'REG') {
      throw new FilingFormatError(
        'Connecticut eCRIS registration search lost form state (rblFormType != REG)',
      );
    }
  }
  const yearSelect = $('select[name*="lstFYear"]').first();
  if (yearSelect.length > 0) {
    const selectedYear = yearSelect.find('option[selected]').first().attr('value')?.trim();
    if (selectedYear !== String(options.electionYear)) {
      throw new FilingFormatError(
        `Connecticut eCRIS registration search lost election year state (expected ${String(options.electionYear)}, got ${selectedYear ?? 'none'})`,
      );
    }
  }
  if (options.municipalityCode !== undefined && options.municipalityCode !== null) {
    const muniSelect = $(
      'select[name*="Municipality"], select[name*="lstMuni"], select[name*="ddlTown"]',
    ).first();
    if (muniSelect.length > 0) {
      const selectedMuni = muniSelect.find('option[selected]').first().attr('value')?.trim();
      if (selectedMuni !== options.municipalityCode) {
        throw new FilingFormatError(
          `Connecticut eCRIS municipality disambiguation lost municipality state (${options.municipalityCode})`,
        );
      }
    }
  }

  // 2. Locate the results grid table or explicit empty state.
  let matchedTable: ReturnType<typeof $> | null = null;
  let headerCells: string[] = [];

  for (const tableEl of $('table').toArray()) {
    const rows = $(tableEl).find('tr');
    if (rows.length === 0) continue;
    const firstRow = rows.first();
    const headers = firstRow
      .find('th, td')
      .toArray()
      .map((cell) => clean($(cell).text()));
    const hasGridCue =
      headers.length >= 6 &&
      headers.some((h) => /\bform\b/iu.test(h)) &&
      headers.some((h) => /\b(?:office|candidate|committee|district)\b/iu.test(h));
    if (!hasGridCue) continue;
    headerCells = headers;
    matchedTable = $(tableEl);
    break;
  }

  if (matchedTable === null) {
    if (EXPLICIT_EMPTY_RE.test(bodyText)) {
      return { records: [], explicitEmpty: true, reportedTotal: 0, rawRowCount: 0 };
    }
    throw new FilingFormatError(
      'Connecticut eCRIS registration search missing result grid and explicit empty state',
    );
  }

  // 3. Strictly validate expected 0-based grid headers.
  if (headerCells.length < MIN_REG_GRID_COLUMNS) {
    throw new FilingFormatError(
      `Connecticut eCRIS registration grid has ${String(headerCells.length)} columns; expected at least ${String(MIN_REG_GRID_COLUMNS)}`,
    );
  }
  for (const [key, idx] of Object.entries(CT_SEEC_REG_GRID_COLUMNS) as [
    keyof typeof CT_SEEC_REG_GRID_COLUMNS,
    number,
  ][]) {
    const headerText = headerCells[idx] ?? '';
    if (!EXPECTED_HEADER_PATTERNS[key].test(headerText)) {
      throw new FilingFormatError(
        `Connecticut eCRIS registration grid column ${String(idx)} header "${headerText}" did not match expected ${key}`,
      );
    }
  }

  // 4. Parse ONLY public 0-based columns (`1, 2, 4, 5, 7, 8, 10, 13, 14, 15`); drop all others.
  const dataTrs = matchedTable.find('tr').toArray().slice(1);
  const { total: reportedTotal, cappedHint } = extractReportedTotalCount(bodyText);
  const hasNextPager =
    matchedTable.find('a[href*="Page$2"], a[href*="Page$Next"]').length > 0 ||
    $('a')
      .toArray()
      .some((a) => /^next(?:\s+page)?$/iu.test(clean($(a).text())));

  let rawRowCount = 0;
  const byKey = new Map<string, CtSeecCandidateRecord>();
  const sourceUrl = options.sourceUrl ?? CT_SEEC_REGISTRATION_SEARCH_URL;

  for (const tr of dataTrs) {
    const tds = $(tr).find('td');
    if (tds.length === 0) continue;
    // Skip ASP.NET pager footer rows (single colspan cell).
    if (tds.length < MIN_REG_GRID_COLUMNS) {
      const rowText = clean($(tr).text());
      if (EXPLICIT_EMPTY_RE.test(rowText) && rawRowCount === 0) {
        return { records: [], explicitEmpty: true, reportedTotal: 0, rawRowCount: 0 };
      }
      continue;
    }
    rawRowCount += 1;

    // Extract ONLY allow-listed 0-based column indices.
    const cellAt = (idx: number): string => clean($(tds.eq(idx)).text());
    const form = cellAt(CT_SEEC_REG_GRID_COLUMNS.form);
    const candidateRaw = cellAt(CT_SEEC_REG_GRID_COLUMNS.candidate);
    const officeSought = cellAt(CT_SEEC_REG_GRID_COLUMNS.office);
    const committeeClassRaw = cellAt(CT_SEEC_REG_GRID_COLUMNS.committeeClass);
    const reportType = cellAt(CT_SEEC_REG_GRID_COLUMNS.reportType);
    const versionRaw = cellAt(CT_SEEC_REG_GRID_COLUMNS.version);
    const receivedRaw = cellAt(CT_SEEC_REG_GRID_COLUMNS.receivedOn);
    const electionYearRaw = cellAt(CT_SEEC_REG_GRID_COLUMNS.electionYear);
    const filedYearRaw = cellAt(CT_SEEC_REG_GRID_COLUMNS.filedYear);
    const districtRaw = cellAt(CT_SEEC_REG_GRID_COLUMNS.district);

    const committeeClass = classifyCommitteeClass(committeeClassRaw);
    if (committeeClass === null) continue; // Drop IE, PAC, party, and unclassified rows immediately.
    if (candidateRaw === '' || officeSought === '' || looksPersonal(candidateRaw)) continue;

    const electionYear = YEAR_RE.test(electionYearRaw)
      ? Number(electionYearRaw)
      : options.electionYear;
    const filedYear = YEAR_RE.test(filedYearRaw) ? Number(filedYearRaw) : null;
    const receivedOn = receivedRaw === '' ? null : parseCtDate(receivedRaw);
    const version = normaliseVersion(versionRaw);
    const district =
      districtRaw === '' || /^statewide$|^n\/?a$/iu.test(districtRaw) ? null : districtRaw;

    const { firstName, lastName } = parseCandidateNameParts(candidateRaw);
    const fullName = clean(`${firstName} ${lastName}`) || candidateRaw;
    const syntheticId = `REG-${String(electionYear)}-${createHash('sha256')
      .update(
        `${form}|${fullName}|${officeSought}|${district ?? ''}|${version}|${receivedOn ?? ''}`,
      )
      .digest('hex')
      .slice(0, 12)}`;

    const rec: CtSeecCandidateRecord = {
      committeeId: syntheticId,
      firstName,
      lastName,
      candidateName: fullName,
      officeSought,
      district,
      electionYear,
      filedYear,
      form: form || null,
      committeeClass,
      reportType: reportType || null,
      version,
      receivedOn,
      municipalityCode: options.municipalityCode ?? null,
      municipalityName: options.municipalityName ?? null,
      sourceUrl,
    };

    const rowKey = buildRegistrationRowKey(rec);
    if (!byKey.has(rowKey)) {
      byKey.set(rowKey, rec);
    }
  }

  // 5. Validate row counts & page caps.
  if (rawRowCount === 0) {
    if (reportedTotal !== null && reportedTotal > 0) {
      throw new FilingFormatError(
        `Connecticut eCRIS registration search reported ${String(reportedTotal)} records but parsed 0 grid rows`,
      );
    }
    if (EXPLICIT_EMPTY_RE.test(bodyText)) {
      return { records: [], explicitEmpty: true, reportedTotal: 0, rawRowCount: 0 };
    }
    throw new FilingFormatError(
      'Connecticut eCRIS registration grid rendered 0 rows without explicit empty-state indicator',
    );
  }
  if (
    rawRowCount >= options.maxRecords ||
    cappedHint ||
    hasNextPager ||
    (reportedTotal !== null && reportedTotal > rawRowCount)
  ) {
    throw new FilingFormatError(
      `Connecticut eCRIS registration search hit page cap (rows=${String(rawRowCount)}, maxRecords=${String(options.maxRecords)}, reportedTotal=${String(reportedTotal)})`,
    );
  }

  const sorted = [...byKey.values()].sort(
    (a, b) =>
      a.electionYear - b.electionYear ||
      byteOrder(a.officeSought, b.officeSought) ||
      byteOrder(a.candidateName ?? a.lastName, b.candidateName ?? b.lastName) ||
      byteOrder(a.receivedOn ?? '', b.receivedOn ?? ''),
  );

  return {
    records: sorted,
    explicitEmpty: false,
    reportedTotal,
    rawRowCount,
  };
}

// ---------------------------------------------------------------------------------------------
// Legacy / bulk CurPreYears helpers (kept contact-free and exported)

/**
 * Extracts upcoming election-year candidate/exploratory bulk download links from the eCRIS
 * `CurPreYears` page (`year >= currentYear`), preferring CSV over XLSX for any year.
 */
export function ctSeecUpcomingDownloads(html: string, today: string): CtSeecDownloadLink[] {
  const minYear = Number(today.slice(0, 4));
  const $ = load(html);
  const byYear = new Map<number, CtSeecDownloadLink>();
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href')?.trim();
    if (href === undefined || href === '') return;
    let url: URL;
    try {
      url = new URL(href, CT_SEEC_FINANCE_PAGE);
    } catch {
      return;
    }
    if (url.protocol !== 'https:' || url.hostname.toLowerCase() !== CT_DOWNLOADS_HOST) return;
    const match = RECEIPTS_LINK_RE.exec(url.pathname);
    if (match === null) return;
    const year = Number(match[1]);
    const format = (match[2]?.toLowerCase() ?? 'csv') as 'csv' | 'xlsx';
    if (!Number.isInteger(year) || year < minYear) return;
    const existing = byYear.get(year);
    if (existing === undefined || (existing.format === 'xlsx' && format === 'csv')) {
      byYear.set(year, { year, format, url: url.href });
    }
  });
  return [...byYear.values()].sort((a, b) => a.year - b.year);
}

/**
 * Extracts deduplicated, contact-free candidate committee records from a CT eCRIS CSV or XLSX
 * stream in memory. All contributor columns are discarded immediately and never persisted.
 */
export async function extractCtSeecCandidatesFromStream(
  body: Readable,
  format: 'csv' | 'xlsx',
  fallbackElectionYear: number,
  sourceUrl: string = CT_SEEC_FINANCE_PAGE,
): Promise<readonly CtSeecCandidateRecord[]> {
  const byKey = new Map<string, CtSeecCandidateRecord>();
  const counts = { malformed: 0, csvErrors: 0 };
  let cols: ReturnType<typeof columnsOf> | null = null;

  const onHeader = (header: readonly string[]): string | null => {
    cols = columnsOf(header, CT_SEEC_FINANCE_COLUMNS);
    return cols.missing;
  };

  const onRecord = (record: readonly string[]): void => {
    if (cols === null) return;
    if (clean(record[cols.at('Committee Type')]) !== CT_CANDIDATE_COMMITTEE_TYPE) return;
    const committeeId = clean(record[cols.at('Committee ID')]);
    if (!COMMITTEE_ID_RE.test(committeeId)) return;
    const firstName = clean(record[cols.at('Candidate First Name')]);
    const lastName = clean(record[cols.at('Candidate Last Name')]);
    const officeSought = clean(record[cols.at('Office Sought')]);
    if ((firstName === '' && lastName === '') || officeSought === '') return;

    const rawDistrict = clean(record[cols.at('District')]);
    const distMatch = DISTRICT_NUM_RE.exec(rawDistrict);
    const district =
      rawDistrict === '' || /^statewide$/iu.test(rawDistrict)
        ? null
        : distMatch !== null
          ? `District ${String(Number(distMatch[1]))}`
          : rawDistrict;

    const yearColIdx = cols.at('ElectionYear');
    const yearCell = yearColIdx >= 0 ? clean(record[yearColIdx]) : '';
    const electionYear = YEAR_RE.test(yearCell) ? Number(yearCell) : fallbackElectionYear;

    const dedupeKey = `${committeeId}|${String(electionYear)}`;
    if (!byKey.has(dedupeKey)) {
      byKey.set(dedupeKey, {
        committeeId,
        firstName,
        lastName,
        officeSought,
        district,
        electionYear,
        committeeClass: 'Candidate',
        version: 'Original',
        sourceUrl,
      });
    }
  };

  const missing =
    format === 'csv'
      ? await readCtCsv(body, counts, onHeader, onRecord)
      : await readCtXlsx(body, onHeader, onRecord);

  if (missing !== null) {
    throw new FilingFormatError(`Connecticut eCRIS file missing required column ${missing}`);
  }

  return [...byKey.values()].sort(
    (a, b) =>
      a.electionYear - b.electionYear ||
      a.committeeId.length - b.committeeId.length ||
      byteOrder(a.committeeId, b.committeeId),
  );
}

/** Convenience helper for extracting candidate committee records from bytes in memory. */
export function extractCtSeecCandidates(
  raw: Uint8Array,
  format: 'csv' | 'xlsx',
  fallbackElectionYear: number,
  sourceUrl: string = CT_SEEC_FINANCE_PAGE,
): Promise<readonly CtSeecCandidateRecord[]> {
  return extractCtSeecCandidatesFromStream(
    Readable.from([Buffer.from(raw.buffer, raw.byteOffset, raw.length)]),
    format,
    fallbackElectionYear,
    sourceUrl,
  );
}

// ---------------------------------------------------------------------------------------------
// Snapshot parsing

export type CtSeecFinanceCounts = {
  readonly pastElection: number;
  readonly exploratoryHeld: number;
  readonly postElectionAmendment: number;
  readonly nonNovemberHeld: number;
  readonly unmappedMunicipalityHeld: number;
};

export type CtSeecParseResult = ParseResult & { readonly counts: CtSeecFinanceCounts };

function findContextElection(
  officeHint: string | null,
  electionYear: number,
  special: boolean,
  parse: ParseContext,
): { readonly date: string; readonly kind: ElectionKind } | null {
  if (officeHint === null) return null;
  const yearPrefix = String(electionYear);
  const matching = parse.elections
    .filter(
      (e) =>
        e.officeSlug === officeHint &&
        e.date.startsWith(yearPrefix) &&
        (special ? e.kind === 'special' : e.kind === 'general'),
    )
    .sort((a, b) => byteOrder(a.date, b.date));
  const only = matching[0];
  if (matching.length === 1 && only !== undefined) {
    return { date: only.date, kind: only.kind };
  }
  return null;
}

/** Parses contact-free CT SEEC candidate records into allow-listed `ParsedFiling` rows. */
export function parseCtSeecCandidateRecords(
  records: readonly CtSeecCandidateRecord[],
  parse: ParseContext,
  options?: { readonly explicitEmpty?: boolean },
): CtSeecParseResult {
  const filings = new Map<string, ParsedFiling>();
  const counts = {
    pastElection: 0,
    exploratoryHeld: 0,
    postElectionAmendment: 0,
    nonNovemberHeld: 0,
    unmappedMunicipalityHeld: 0,
  };
  let errors = 0;

  for (const rec of records) {
    const fullName = clean(rec.candidateName ?? `${rec.firstName} ${rec.lastName}`);
    const officeSought = clean(rec.officeSought);
    if (fullName === '' || officeSought === '' || !Number.isInteger(rec.electionYear)) {
      errors += 1;
      continue;
    }

    // Keep Exploratory committees as review leads only — never emit a candidate race filing.
    if (rec.committeeClass === 'Exploratory') {
      counts.exploratoryHeld += 1;
      continue;
    }

    // Municipal registrations with omitted, ambiguous, or unmapped towns are kept held.
    const isMunicipal = isCtMunicipalOffice(officeSought);
    const municipalityName = clean(rec.municipalityName) || null;
    if (isMunicipal) {
      if (rec.municipalityAmbiguous === true) {
        counts.unmappedMunicipalityHeld += 1;
        continue;
      }
      const jurKey = resolveCtMunicipalityJurisdictionKey(rec, parse);
      if (
        (municipalityName === null && jurKey === null) ||
        (parse.jurisdictions.length > 0 && jurKey === null)
      ) {
        counts.unmappedMunicipalityHeld += 1;
        continue;
      }
    }

    const officeHint = resolveCtSeecOffice(rec, parse);
    const specialOrNonNov = isSpecialOrNonNovemberContest(rec);

    // Do NOT force November dates on special/non-November contests; prefer explicit context dates.
    let electionDate: string;
    let electionKind: ElectionKind;
    if (specialOrNonNov) {
      const ctxElection = findContextElection(officeHint, rec.electionYear, true, parse);
      if (ctxElection === null) {
        counts.nonNovemberHeld += 1;
        continue;
      }
      electionDate = ctxElection.date;
      electionKind = ctxElection.kind;
    } else {
      const ctxElection = findContextElection(officeHint, rec.electionYear, false, parse);
      electionDate = ctxElection?.date ?? novemberElectionDay(rec.electionYear);
      electionKind = ctxElection?.kind ?? 'general';
    }

    // Never create a race from a post-election amendment.
    if (
      rec.version === 'Amendment' &&
      ((rec.receivedOn !== null && rec.receivedOn !== undefined && rec.receivedOn > electionDate) ||
        (rec.filedYear !== null && rec.filedYear !== undefined && rec.filedYear > rec.electionYear))
    ) {
      counts.postElectionAmendment += 1;
      continue;
    }

    if (electionDate < parse.today) {
      counts.pastElection += 1;
      continue;
    }

    const rawDistrict =
      rec.district === null || clean(rec.district) === '' ? null : clean(rec.district);
    const probateCode = normaliseOfficeText(officeSought).includes('probate')
      ? resolveCtProbateDistrictCode(rawDistrict)
      : null;
    const district =
      probateCode !== null
        ? probateCode
        : rawDistrict !== null && /^\d{1,3}$/u.test(rawDistrict)
          ? `District ${String(Number(rawDistrict))}`
          : rawDistrict;

    const officeText = [officeSought, district, isMunicipal ? municipalityName : null]
      .filter((part): part is string => part !== null && part !== '')
      .join(', ');

    const filedOn =
      rec.receivedOn !== null &&
      rec.receivedOn !== undefined &&
      IsoDateSchema.safeParse(rec.receivedOn).success
        ? rec.receivedOn
        : null;

    const row: AllowedFilingRow = {
      name: fullName,
      ...nameParts(fullName, 'first_last'),
      office_text: officeText,
      district_text: district,
      jurisdiction_text: isMunicipal ? municipalityName : null,
      party: null,
      filed_on: filedOn,
      status: 'committee_registered',
      election_date: electionDate,
      source_url: rec.sourceUrl,
    };

    if (Object.values(row).some((value) => typeof value === 'string' && looksPersonal(value))) {
      errors += 1;
      continue;
    }

    const key = filingKey({
      state: CT_SEEC_FINANCE_STATE,
      source: CT_SEEC_FINANCE_SOURCE_ID,
      electionDate: row.election_date,
      officeText: row.office_text,
      rawName: row.name,
    });
    const existing = filings.get(key);
    if (existing === undefined) {
      filings.set(key, {
        row,
        electionKind,
        officeHint,
        facts: [],
      });
    } else if (
      JSON.stringify(existing.row) !== JSON.stringify(row) &&
      rec.version !== 'Amendment'
    ) {
      errors += 1;
    }
  }

  const withheld =
    counts.pastElection +
    counts.exploratoryHeld +
    counts.postElectionAmendment +
    counts.nonNovemberHeld +
    counts.unmappedMunicipalityHeld;

  return {
    rows: [...filings.values()],
    errors,
    partyLabels: [],
    statusLabels: filings.size > 0 ? ['committee_registered'] : [],
    counts,
    withheld,
    ...(options?.explicitEmpty === true && records.length === 0 ? { listedEmpty: true } : {}),
  };
}

/** Parses the sanitized JSON snapshot stored by `fetchCtSeecFinance`. */
export function parseCtSeecFinance(raw: Uint8Array, parse: ParseContext): CtSeecParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8').decode(raw));
  } catch {
    throw new FilingFormatError('Connecticut SEEC finance snapshot is not valid JSON');
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    (parsed as { version?: unknown }).version !== 1 ||
    !Array.isArray((parsed as { records?: unknown }).records)
  ) {
    throw new FilingFormatError(
      'Connecticut SEEC finance snapshot does not match version 1 schema',
    );
  }
  const snap = parsed as SanitizedSnapshot;
  return parseCtSeecCandidateRecords(snap.records, parse, {
    ...(snap.explicitEmpty === true ? { explicitEmpty: true } : {}),
  });
}

// ---------------------------------------------------------------------------------------------
// Fetch orchestration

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

async function fetchHtml(
  fetcher: Fetcher,
  req: {
    readonly url: string;
    readonly method: 'GET' | 'POST';
    readonly body?: Uint8Array;
    readonly purpose: string;
  },
): Promise<string> {
  const chunks: Buffer[] = [];
  const result = await fetcher.stream(
    {
      url: req.url,
      class: 'adapter',
      method: req.method,
      ...(req.body !== undefined
        ? {
            body: req.body,
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
          }
        : {}),
      state: CT_SEEC_FINANCE_STATE,
      purpose: req.purpose,
      maxBytes: CT_PAGE_MAX_BYTES,
      transientStream: true,
      anonymousSession: true,
    },
    async (body, meta: StreamMeta) => {
      if (meta.status !== 200) return 'abort';
      for await (const chunk of body as AsyncIterable<Uint8Array>) {
        chunks.push(Buffer.from(chunk));
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') throw streamError(result);
  if (result.aborted || result.status !== 200) throw new FilingFetchError('fetch_failed');
  return Buffer.concat(chunks).toString('utf8');
}

function buildSearchPostBody(input: {
  readonly hidden: ReadonlyMap<string, string>;
  readonly formTypeField: string;
  readonly electionYearField: string;
  readonly electionYear: number;
  readonly filingYearField: string | null;
  readonly filingYearAllValue: string;
  readonly recordsCountField: string;
  readonly maxRecords: number;
  readonly municipalityField: string | null;
  readonly municipalityCode: string | null;
  readonly searchButtonField: string | null;
}): Uint8Array {
  const params = new URLSearchParams();
  for (const [k, v] of input.hidden) {
    params.set(k, v);
  }
  params.set(input.formTypeField, 'REG');
  params.set(input.electionYearField, String(input.electionYear));
  if (input.filingYearField !== null) {
    // Keep filing year unconstrained so early and cross-year registrations are all returned.
    params.set(input.filingYearField, input.filingYearAllValue);
  }
  params.set(input.recordsCountField, String(input.maxRecords));
  if (input.municipalityField !== null && input.municipalityCode !== null) {
    params.set(input.municipalityField, input.municipalityCode);
  }
  if (input.searchButtonField !== null) {
    params.set(input.searchButtonField, 'Search');
  }
  return new TextEncoder().encode(params.toString());
}

/**
 * Queries CT SEEC eCRIS `SearchingDoc.aspx` registrations (`rblFormType=REG`, `lstFYear=<year>`,
 * filing year unconstrained, `lstNoOfRecords` 250/5000) via ASP.NET `__VIEWSTATE` /
 * `__EVENTVALIDATION` form round-trip before downloading any attachments/PDFs.
 *
 * When municipal registration rows omit town name, runs a scoped Municipality dropdown
 * disambiguation pass. Refuses to persist a silent empty snapshot on challenge, lost form state,
 * unexpected columns, capped result, or missing result page.
 */
export async function fetchCtSeecFinance(
  ctx: AdapterContext,
  fetcher: Fetcher,
): Promise<RawSnapshot | null> {
  const landingHtml = await fetchHtml(fetcher, {
    url: CT_SEEC_REGISTRATION_SEARCH_URL,
    method: 'GET',
    purpose: `reg-form:${CT_SEEC_FINANCE_SOURCE_ID}`,
  });

  if (CHALLENGE_OR_ERROR_RE.test(landingHtml)) {
    throw new FilingFetchError('challenge', 'Connecticut eCRIS landing page returned challenge');
  }

  const hidden = extractAspnetHidden(landingHtml);
  if (!hidden.has('__VIEWSTATE')) {
    throw new FilingFormatError(
      'Connecticut eCRIS registration search page missing ASP.NET __VIEWSTATE',
    );
  }

  const formTypeField = findControlName(landingHtml, /(?:^|[$:])rblFormType$/iu);
  const electionYearField = findControlName(landingHtml, /(?:^|[$:])lstFYear$/iu);
  const recordsCountField = findControlName(landingHtml, /(?:^|[$:])lstNoOfRecords$/iu);
  if (formTypeField === null || electionYearField === null || recordsCountField === null) {
    throw new FilingFormatError(
      'Connecticut eCRIS registration search page missing expected form controls (rblFormType/lstFYear/lstNoOfRecords)',
    );
  }

  const filingYearField = findControlName(
    landingHtml,
    /(?:^|[$:])(?:lstYear|lstFilingYear|ddlFiledYear|ddlFilingYear)$/iu,
  );
  const filingYearOptions =
    filingYearField === null ? [] : extractSelectOptions(landingHtml, filingYearField);
  const filingYearAllValue =
    filingYearOptions.find((o) => o.value === '' || o.value === '0' || /^all$/iu.test(o.label))
      ?.value ?? '';

  const municipalityField = findControlName(
    landingHtml,
    /(?:^|[$:])(?:lstMunicipality|ddlMunicipality|lstMuni|ddlTown)$/iu,
  );
  const municipalityOptions: CtSeecMunicipalityOption[] =
    municipalityField === null
      ? []
      : extractSelectOptions(landingHtml, municipalityField)
          .filter((o) => o.value !== '' && o.value !== '0' && !/^all$|^select/iu.test(o.label))
          .map((o) => ({ code: o.value, name: o.label }));

  const searchButtonField = findControlName(landingHtml, /(?:^|[$:])(?:btnSearch|cmdSearch)$/iu);

  const countOptions = extractSelectOptions(landingHtml, recordsCountField)
    .map((o) => Number(o.value))
    .filter((n) => n === 250 || n === 5000);
  const maxRecords = countOptions.includes(5000) ? 5000 : 250;

  const minYear = Number(ctx.parse.today.slice(0, 4));
  const maxTargetYear = minYear + 2;
  const availableYears = extractSelectOptions(landingHtml, electionYearField)
    .map((o) => Number(o.value))
    .filter((y) => Number.isInteger(y) && y >= minYear && y <= maxTargetYear)
    .sort((a, b) => a - b);

  if (availableYears.length === 0) {
    throw new FilingFormatError(
      'Connecticut eCRIS registration search page lists no upcoming election years',
    );
  }

  const merged = new Map<string, CtSeecCandidateRecord>();
  let allExplicitEmpty = true;

  for (const electionYear of availableYears) {
    const postBody = buildSearchPostBody({
      hidden,
      formTypeField,
      electionYearField,
      electionYear,
      filingYearField,
      filingYearAllValue,
      recordsCountField,
      maxRecords,
      municipalityField: null,
      municipalityCode: null,
      searchButtonField,
    });
    const resultHtml = await fetchHtml(fetcher, {
      url: CT_SEEC_REGISTRATION_SEARCH_URL,
      method: 'POST',
      body: postBody,
      purpose: `reg-search:${CT_SEEC_FINANCE_SOURCE_ID}:${String(electionYear)}`,
    });

    const parsedPage = parseCtSeecRegistrationSearchHtml(resultHtml, {
      electionYear,
      maxRecords,
      sourceUrl: CT_SEEC_REGISTRATION_SEARCH_URL,
    });
    if (!parsedPage.explicitEmpty) {
      allExplicitEmpty = false;
    }

    const yearRows = new Map<string, CtSeecCandidateRecord>();
    for (const rec of parsedPage.records) {
      yearRows.set(buildRegistrationRowKey(rec), rec);
    }

    // Scoped Municipality dropdown disambiguation pass when municipal rows omit town name.
    const needsTownDisambiguation = [...yearRows.values()].some(
      (rec) => isCtMunicipalOffice(rec.officeSought) && clean(rec.municipalityName) === '',
    );
    if (needsTownDisambiguation && municipalityField !== null && municipalityOptions.length > 0) {
      const resultHidden = extractAspnetHidden(resultHtml);
      const disambigHidden = resultHidden.has('__VIEWSTATE') ? resultHidden : hidden;
      const matchesByRowKey = new Map<string, CtSeecMunicipalityOption[]>();

      for (const muni of municipalityOptions) {
        const muniBody = buildSearchPostBody({
          hidden: disambigHidden,
          formTypeField,
          electionYearField,
          electionYear,
          filingYearField,
          filingYearAllValue,
          recordsCountField,
          maxRecords,
          municipalityField,
          municipalityCode: muni.code,
          searchButtonField,
        });
        const muniHtml = await fetchHtml(fetcher, {
          url: CT_SEEC_REGISTRATION_SEARCH_URL,
          method: 'POST',
          body: muniBody,
          purpose: `reg-muni:${CT_SEEC_FINANCE_SOURCE_ID}:${String(electionYear)}:${muni.code}`,
        });
        const muniParsed = parseCtSeecRegistrationSearchHtml(muniHtml, {
          electionYear,
          maxRecords,
          municipalityCode: muni.code,
          municipalityName: muni.name,
          sourceUrl: CT_SEEC_REGISTRATION_SEARCH_URL,
        });
        for (const mRec of muniParsed.records) {
          const rowKey = buildRegistrationRowKey(mRec);
          if (!yearRows.has(rowKey)) continue;
          const list = matchesByRowKey.get(rowKey) ?? [];
          if (!list.some((item) => item.code === muni.code)) {
            list.push(muni);
          }
          matchesByRowKey.set(rowKey, list);
        }
      }

      for (const [rowKey, rec] of yearRows) {
        if (!isCtMunicipalOffice(rec.officeSought) || clean(rec.municipalityName) !== '') {
          continue;
        }
        const matched = matchesByRowKey.get(rowKey) ?? [];
        const single = matched[0];
        if (matched.length === 1 && single !== undefined) {
          yearRows.set(rowKey, {
            ...rec,
            municipalityCode: single.code,
            municipalityName: single.name,
            municipalityAmbiguous: false,
          });
        } else if (matched.length > 1) {
          yearRows.set(rowKey, {
            ...rec,
            municipalityCode: null,
            municipalityName: null,
            municipalityAmbiguous: true,
          });
        }
      }
    }

    for (const [rowKey, rec] of yearRows) {
      merged.set(rowKey, rec);
    }
  }

  const records = [...merged.values()].sort(
    (a, b) =>
      a.electionYear - b.electionYear ||
      byteOrder(a.officeSought, b.officeSought) ||
      byteOrder(a.candidateName ?? a.lastName, b.candidateName ?? b.lastName) ||
      byteOrder(a.committeeId, b.committeeId),
  );

  // Refuse to persist a silent empty snapshot when the portal did not return explicit empty state.
  if (records.length === 0 && !allExplicitEmpty) {
    throw new FilingFormatError(
      'Connecticut eCRIS registration search returned 0 usable records without explicit empty state',
    );
  }

  const payload: SanitizedSnapshot = {
    version: 1,
    publishedOn: ctx.parse.today,
    ...(allExplicitEmpty && records.length === 0 ? { explicitEmpty: true } : {}),
    records,
  };
  const bodyBytes = Buffer.from(JSON.stringify(payload), 'utf8');
  const sha256 = createHash('sha256').update(bodyBytes).digest('hex');

  if (ctx.previous !== null && ctx.previous.sha256 === sha256) {
    return null;
  }

  return putRawSnapshot(ctx.run.bucket, {
    state: CT_SEEC_FINANCE_STATE,
    source: CT_SEEC_FINANCE_SOURCE_ID,
    now: ctx.run.now,
    ext: 'txt',
    body: bodyBytes,
    url: CT_SEEC_REGISTRATION_SEARCH_URL,
    status: 200,
    parts: [CT_SEEC_REGISTRATION_SEARCH_URL],
  });
}

export function createCtSeecFinance(deps: { readonly fetcher: Fetcher | null }): FilingAdapter {
  return {
    id: CT_SEEC_FINANCE_SOURCE_ID,
    state: CT_SEEC_FINANCE_STATE,
    class: 'single_file',
    conditional: false,
    coversLocalOffices: true,
    fetch: (ctx) => fetchCtSeecFinance(ctx, deps.fetcher ?? ctx.run.fetcher),
    parse: parseCtSeecFinance,
  };
}

/** Registered Connecticut SEEC eCRIS candidate committee registrations adapter (zero PII retained). */
export const ctSeecFinance: FilingAdapter = createCtSeecFinance({ fetcher: null });
