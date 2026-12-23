// Hawaii Campaign Spending Commission open-data adapter (`hi-csc`).
//
// Reads official Socrata datasets on `hicscdata.hawaii.gov` through the public resource API in
// 50,000-row pages:
//   - Contributions received by Hawaii candidates (`jexd-xbcg`), including monetary and non-monetary
//     (in-kind) contributions across legislative, statewide, and county candidate committees.
//   - Expenditures made by Hawaii candidates (`3maa-4fgr`), with the Commission's expenditure
//     categories and vendor entity classes.
//
// Individual names, ZIP codes, employers, and occupations are requested only in server-side
// grouped queries for the contributor classifier and distinct-contributor counter, hashed and
// classified inside the parser, and immediately dropped. Street addresses, cities, states, and
// geocoded locations are never requested. Every response is streamed and parsed in memory without
// touching disk or the bucket.
import type { Readable } from 'node:stream';
import { looksLikePersonName, looksPersonal } from '@citizenrun/shared';
import type { SpendingPurpose } from '@citizenrun/shared/funding';
import { loadSources } from '../../lib/data-files.ts';
import type { StreamResult } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import { AmountFormatError, parseCents } from '../../money/amounts.ts';
import {
  CategoryCentsTally,
  IndividualSums,
  NO_CATEGORY,
  organisationProposal,
  textColumnReadable,
  unclassifiedStateClassifier,
} from '../../money/state/rows-individuals.ts';
import type { IndividualPart } from '../../money/state/rows-individuals.ts';
import { STATE_MONEY_FIRST_YEAR } from '../../money/state/scope.ts';
import type {
  AdapterReport,
  Chamber,
  ContributorCategory,
  StateAdapterEntry,
  StateAdapterProfile,
  StateClassifier,
  StateContributionRow,
  StateExpenditureRow,
  StateFiler,
  StateMoneyAdapter,
  StateWindow,
} from '../../money/state/types.ts';

export const HI_CF_DATASET_ID = 'hi-csc-cf';
export const HI_EXPENDITURES_DATASET_ID = 'hi-csc-expenditures';
export const SOURCE_IDS = [HI_CF_DATASET_ID, HI_EXPENDITURES_DATASET_ID] as const;

export const HI_CF_ID = 'jexd-xbcg';
export const HI_EXPENDITURES_ID = '3maa-4fgr';

/** The Socrata datasets this adapter reads on hicscdata.hawaii.gov. */
export type HiDatasetId = typeof HI_CF_ID | typeof HI_EXPENDITURES_ID;

export const HI_CSC_CONTRIBUTIONS = `https://hicscdata.hawaii.gov/resource/${HI_CF_ID}.json`;
export const HI_CSC_EXPENDITURES = `https://hicscdata.hawaii.gov/resource/${HI_EXPENDITURES_ID}.json`;
export const HI_CSC_METADATA = (datasetId: HiDatasetId): string =>
  `https://hicscdata.hawaii.gov/api/views/${datasetId}.json`;

/** SoQL `$limit` per page. */
export const SOCRATA_PAGE_ROWS = 50_000;
/** Registration numbers per `$where ... in(...)` batch. */
export const FILER_ID_CHUNK = 50;
export const HI_RESPONSE_MAX_BYTES = 64 * 1024 * 1024;

/** Candidate committee registration numbers in Hawaii CSC datasets (e.g. `CC10452`). */
const REG_NO = /^CC[0-9]{1,8}$/u;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/u;
const DISTRICT_NUMBER = /^[0-9]{1,2}$/u;

const HONOLULU_ROMAN: Readonly<Record<string, string>> = {
  '1': 'I',
  '2': 'II',
  '3': 'III',
  '4': 'IV',
  '5': 'V',
  '6': 'VI',
  '7': 'VII',
  '8': 'VIII',
  '9': 'IX',
};

// ---------------------------------------------------------------------------------------------
// Columns requested in SoQL queries. Personal addresses, cities, states, and locations are never
// requested.

/** Filer discovery query (one grouped row per candidate committee and office). */
export const FILER_SELECT = [
  'reg_no',
  'candidate_name',
  'office',
  'district',
  'county',
  'count(*) AS row_count',
] as const;
const FILER_GROUP = 'reg_no,candidate_name,office,district,county';

/** Named organisation and party contribution query. */
export const ORG_SELECT = [
  ':id',
  'reg_no',
  'date',
  'amount',
  'contributor_type',
  'contributor_name',
  'non_monetary_yes_or_no',
] as const;

/** Server-side grouped query for individuals and candidate self-funding. */
export const SUM_GROUP = ['reg_no', 'contributor_type', 'contributor_name', 'zip_code'] as const;
const SUM_AGGREGATES = [
  'sum(amount) AS amount_sum',
  'count(*) AS row_count',
  'max(date) AS last_date',
] as const;
export const SUM_SELECT = [...SUM_GROUP, ...SUM_AGGREGATES] as const;

/** Optional classifier text columns, read only when present in metadata and recorded fields. */
export const HI_TEXT_COLUMNS = {
  employer: 'employer',
  occupation: 'occupation',
} as const;

export type HiTextColumns = {
  readonly employer: string | null;
  readonly occupation: string | null;
};

const NO_TEXT_COLUMNS: HiTextColumns = { employer: null, occupation: null };

export function sumGroupColumns(text: HiTextColumns): string[] {
  return [
    ...SUM_GROUP,
    ...(text.employer === null ? [] : [text.employer]),
    ...(text.occupation === null ? [] : [text.occupation]),
  ];
}

export function sumSelect(text: HiTextColumns): string[] {
  return [...sumGroupColumns(text), ...SUM_AGGREGATES];
}

/**
 * Expenditure query. `purpose_of_expenditure` is passed only to the run's purpose lookup;
 * `vendor_name` and `zip_code` are passed only to the run's payee classifier and distinct-payee
 * counter. Street addresses, city, state, and `location_1` are never requested.
 */
export const EXPENDITURE_SELECT = [
  ':id',
  'reg_no',
  'date',
  'amount',
  'expenditure_category',
  'purpose_of_expenditure',
  'vendor_type',
  'vendor_name',
  'zip_code',
] as const;

/** Metadata columns required in each dataset before any query is sent. */
export const HI_REQUIRED_COLUMNS: Readonly<Record<HiDatasetId, readonly string[]>> = {
  [HI_CF_ID]: [
    'reg_no',
    'candidate_name',
    'office',
    'district',
    'county',
    'date',
    'amount',
    'contributor_type',
    'contributor_name',
    'zip_code',
    'non_monetary_yes_or_no',
  ],
  [HI_EXPENDITURES_ID]: [
    'reg_no',
    'date',
    'amount',
    'expenditure_category',
    'purpose_of_expenditure',
    'vendor_type',
    'vendor_name',
    'zip_code',
  ],
};

// ---------------------------------------------------------------------------------------------
// Offices, contributor classes, spending purposes, and payee entity classes

const CHAMBERS: Readonly<Record<string, Chamber>> = {
  HOUSE: 'house',
  SENATE: 'senate',
};

const STATEWIDE_OFFICES: Readonly<Record<string, string>> = {
  GOVERNOR: 'governor',
  'LT. GOVERNOR': 'statewide-executive-other',
  OHA: 'statewide-executive-other',
};

const COUNTY_JURISDICTIONS: Readonly<Record<string, string>> = {
  HONOLULU: 'Urban Honolulu CDP',
  HAWAII: 'Hawaii County',
  MAUI: 'Maui County',
  KAUAI: 'Kauai County',
};

const NAMED_CONTRIBUTOR_TYPES = [
  'Other Entity',
  'Noncandidate Committee',
  'Political Party',
] as const;

const INDIVIDUAL_CONTRIBUTOR_TYPES = ['Individual', 'Immediate Family', 'Candidate'] as const;

/** Contributor types representing transfers between candidate committees, dropped from receipts. */
const TRANSFER_CONTRIBUTOR_TYPES: ReadonlySet<string> = new Set(['Candidate Committee']);

const CLASSES: Readonly<Record<string, ContributorCategory>> = {
  Individual: 'individual',
  'Immediate Family': 'individual',
  Candidate: 'self',
  'Other Entity': 'organisation',
  'Noncandidate Committee': 'organisation',
  'Political Party': 'party_caucus',
};

/**
 * Normalised vendor entity tokens for Hawaii expenditure rows. The spending pipeline restricts
 * payee entity codes to ASCII tokens without spaces, so filed vendor types are mapped to clean
 * upper-case tokens.
 */
export const HI_VENDOR_TYPE_CODES: Readonly<Record<string, string>> = {
  'Other Entity': 'OTHER_ENTITY',
  'Noncandidate Committee': 'NONCANDIDATE_COMMITTEE',
  'Political Party': 'POLITICAL_PARTY',
  Individual: 'INDIVIDUAL',
  'Immediate Family': 'IMMEDIATE_FAMILY',
  Candidate: 'CANDIDATE',
};

export const HI_PAYEE_ENTITY_CLASSES: Readonly<Record<string, 'organisation' | 'individual'>> = {
  OTHER_ENTITY: 'organisation',
  NONCANDIDATE_COMMITTEE: 'organisation',
  POLITICAL_PARTY: 'organisation',
  INDIVIDUAL: 'individual',
  IMMEDIATE_FAMILY: 'individual',
  CANDIDATE: 'individual',
};

/**
 * Hawaii Campaign Spending Commission expenditure categories mapped to spending purposes.
 * Categories that span multiple purposes or fit none are listed as `not_categorised` so the
 * reviewed purpose lookup can still place rows by purpose text.
 */
export const HI_PURPOSE_CLASSES: Readonly<Record<string, SpendingPurpose>> = {
  'Advertising, Media & Collateral Materials': 'advertising',
  'Bank Charges, Merchant Fees & Adjustments': 'administrative',
  'Campaign Headquarters': 'administrative',
  'Candidate Fundraiser Tickets': 'fundraising',
  'Conference Fees': 'events',
  'Contract, Employee & Professional Services': 'administrative',
  'Contribution to Political Party': 'contributions',
  Donations: 'donations',
  'Durable Assets (Supplies/Equipment)': 'administrative',
  'Employee Services': 'administrative',
  'Employee/Volunteer Gifts': 'administrative',
  'Events & Activities': 'events',
  'Filing Fee, Escheat, Fine': 'administrative',
  'Food & Beverages': 'events',
  'Hawaii Election Campaign Fund': 'not_categorised',
  Insurance: 'administrative',
  'Membership & Subscription Fees': 'administrative',
  'Office Supplies': 'administrative',
  Other: 'not_categorised',
  'Postage/Mailing': 'not_categorised',
  'Printing, Postage, Mailing & Freight': 'materials',
  Refund: 'refunds',
  'Surveys, Polls, Research & Voter Lists': 'polling',
  'Taxes & Insurance': 'administrative',
  'Travel & Lodging': 'travel',
  Utilities: 'administrative',
  'Vehicle, Gas & Parking': 'travel',
  'Vital Household Dependent Care': 'not_categorised',
};

// ---------------------------------------------------------------------------------------------
// Errors

/** A required dataset column is missing from live Socrata metadata or recorded source fields. */
export class HiCscFieldsChanged extends Error {
  override readonly name = 'HiCscFieldsChanged';
  readonly reason = 'dataset_fields_changed';
  readonly datasetId: HiDatasetId;
  readonly column: string;

  constructor(datasetId: HiDatasetId, column: string) {
    super(`dataset_fields_changed: ${datasetId} lacks ${column}`);
    this.datasetId = datasetId;
    this.column = column;
  }
}

export class HiCscError extends Error {
  override readonly name = 'HiCscError';
  readonly reason:
    | 'window_rule_unsupported'
    | 'request_failed'
    | 'response_too_large'
    | 'invalid_json'
    | 'amount_format';

  constructor(reason: HiCscError['reason'], detail?: string) {
    super(detail === undefined ? reason : `${reason}: ${detail}`);
    this.reason = reason;
  }
}

// ---------------------------------------------------------------------------------------------
// Office mapping and profile

function cleanOfficeDistrict(office: string, district: string | null): string | null {
  if (district === null) return null;
  const trimmed = district.trim();
  if (trimmed === '') return null;
  if (office === 'HONOLULU COUNCIL') {
    return HONOLULU_ROMAN[trimmed] ?? null;
  }
  if (office === 'HAWAII COUNCIL') {
    return DISTRICT_NUMBER.test(trimmed) ? String(Number(trimmed)) : null;
  }
  return null;
}

/**
 * Resolves a Hawaii local office from the Commission's `office`, `county`, and `district` columns.
 * Returns null for legislative, statewide, or unrecognized offices, and for countywide offices
 * (`Mayor`, `Prosecuting Attorney`) filed without a county.
 */
export function hiLocalOfficeOf(
  officeText: string | null,
  jurisdictionText: string | null,
  districtText: string | null = null,
): { officeTypeId: string; jurisdictionName: string; district: string | null } | null {
  if (officeText === null) return null;
  const office = officeText.trim().toUpperCase();
  const countyKey = jurisdictionText?.trim().toUpperCase() ?? '';
  const countyJurisdiction =
    countyKey !== '' && Object.hasOwn(COUNTY_JURISDICTIONS, countyKey)
      ? (COUNTY_JURISDICTIONS[countyKey] ?? null)
      : null;

  switch (office) {
    case 'HONOLULU COUNCIL':
      return {
        officeTypeId: 'city-council',
        jurisdictionName: 'Urban Honolulu CDP',
        district: cleanOfficeDistrict(office, districtText),
      };
    case 'HAWAII COUNCIL':
      return {
        officeTypeId: 'county-commission',
        jurisdictionName: 'Hawaii County',
        district: cleanOfficeDistrict(office, districtText),
      };
    case 'MAUI COUNCIL':
      return {
        officeTypeId: 'county-commission',
        jurisdictionName: 'Maui County',
        district: null,
      };
    case 'KAUAI COUNCIL':
      return {
        officeTypeId: 'county-commission',
        jurisdictionName: 'Kauai County',
        district: null,
      };
    case 'MAYOR':
      if (countyJurisdiction === null) return null;
      return {
        officeTypeId: countyKey === 'HONOLULU' ? 'mayor' : 'county-executive',
        jurisdictionName: countyJurisdiction,
        district: null,
      };
    case 'PROSECUTING ATTORNEY':
      if (countyJurisdiction === null) return null;
      return {
        officeTypeId: 'district-attorney',
        jurisdictionName: countyJurisdiction,
        district: null,
      };
    default:
      return null;
  }
}

export const hiCscProfile: StateAdapterProfile = {
  classes: CLASSES,
  tiers: ['chamber_district_family', 'chamber_full_name', 'office_full_name', 'full_name'],
  chamberOf(officeText) {
    if (officeText === null) return null;
    const key = officeText.trim().toUpperCase();
    return Object.hasOwn(CHAMBERS, key) ? (CHAMBERS[key] ?? null) : null;
  },
  statewideOfficeOf(officeText) {
    if (officeText === null) return null;
    const key = officeText.trim().toUpperCase();
    return Object.hasOwn(STATEWIDE_OFFICES, key) ? (STATEWIDE_OFFICES[key] ?? null) : null;
  },
  localOfficeOf(officeText, jurisdictionText) {
    return hiLocalOfficeOf(officeText, jurisdictionText);
  },
  termYears: null,
  duplicateRule: 'none',
  reportUrl: () => null,
  nameFormat: 'last_first',
  stateNameTokens: ['HAWAII', 'HI'],
  datasets: SOURCE_IDS,
  purposeClasses: HI_PURPOSE_CLASSES,
  payeeEntityClasses: HI_PAYEE_ENTITY_CLASSES,
};

// ---------------------------------------------------------------------------------------------
// Value helpers

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function oneSpace(value: string): string {
  return value.replace(/\s+/gu, ' ').trim();
}

function text(row: Record<string, unknown>, key: string): string | null {
  const value = row[key];
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/** First ten characters of a Socrata floating timestamp when they form a valid calendar date. */
export function dateOf(value: string | null): string | null {
  if (value === null) return null;
  const head = value.slice(0, 10);
  const match = ISO_DATE.exec(head);
  if (match === null) return null;
  const year = Number.parseInt(match[1] ?? '', 10);
  const month = Number.parseInt(match[2] ?? '', 10);
  const day = Number.parseInt(match[3] ?? '', 10);
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return month >= 1 && month <= 12 && day >= 1 && day <= days ? head : null;
}

/** Parses a decimal string with at most two fractional digits (after trimming trailing zeros). */
export function cleanAmount(value: string | null): number | null {
  if (value === null) return null;
  const match = /^([+-]?\d+)(?:\.(\d*))?$/u.exec(value.trim());
  if (match === null) return null;
  const fraction = (match[2] ?? '').replace(/0+$/u, '');
  if (fraction.length > 2) return null;
  try {
    return parseCents(fraction === '' ? (match[1] ?? '') : `${match[1] ?? ''}.${fraction}`);
  } catch (error) {
    if (error instanceof AmountFormatError) return null;
    throw error;
  }
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function bump(counts: Record<string, number>, reason: string, by = 1): void {
  counts[reason] = (counts[reason] ?? 0) + by;
}

function rowCount(row: Record<string, unknown>): number {
  const count = text(row, 'row_count');
  return count !== null && /^[0-9]{1,12}$/u.test(count) ? Number(count) : 0;
}

/** Strips Hawaii CSC's trailing asterisk marker from candidate names and normalises spacing. */
export function cleanCandidateName(name: string): string {
  return oneSpace(name.replace(/\*+$/gu, '')).replace(/\s+,/gu, ',');
}

/**
 * Caps a window's end date at `today` so no future dates are queried. Returns null when the window
 * starts after `today`.
 */
export function windowDates(
  window: StateWindow,
  today: string,
): { from: string; to: string } | null {
  const to = window.to < today ? window.to : today;
  return window.from > to ? null : { from: window.from, to };
}

function sqlString(value: string): string {
  return `'${value.replace(/'/gu, "''")}'`;
}

function regNoList(filerIds: readonly string[]): string {
  return filerIds.map(sqlString).join(',');
}

// ---------------------------------------------------------------------------------------------
// Metadata field checks

export type HiRecordedFields = {
  readonly [HI_CF_ID]?: readonly string[] | null;
  readonly [HI_EXPENDITURES_ID]?: readonly string[] | null;
};

/** Parses Socrata `/api/views/<id>.json` metadata to its column field names. */
export function metadataColumnNames(json: unknown): ReadonlySet<string> | null {
  const record = asRecord(json);
  const columns = record?.['columns'];
  if (!Array.isArray(columns)) return null;
  const names = new Set<string>();
  for (const col of columns) {
    const entry = asRecord(col);
    const fieldName = entry === null ? null : text(entry, 'fieldName');
    if (fieldName !== null) names.add(fieldName);
  }
  return names;
}

/** Verifies every required column is present in both live metadata and recorded source fields. */
export function assertDatasetFields(
  datasetId: HiDatasetId,
  liveColumns: ReadonlySet<string>,
  recordedFields: readonly string[] | null | undefined,
): void {
  const recorded =
    recordedFields === null || recordedFields === undefined ? null : new Set(recordedFields);
  for (const column of HI_REQUIRED_COLUMNS[datasetId]) {
    if (!liveColumns.has(column)) {
      throw new HiCscFieldsChanged(datasetId, column);
    }
    if (recorded !== null && !recorded.has(column)) {
      throw new HiCscFieldsChanged(datasetId, column);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Pure row parsers

function filerDistrictOf(officeText: string, districtText: string | null): string | null {
  const office = officeText.trim().toUpperCase();
  if (office === 'HOUSE' || office === 'SENATE') {
    if (districtText !== null && DISTRICT_NUMBER.test(districtText)) {
      return String(Number(districtText));
    }
    return null;
  }
  return cleanOfficeDistrict(office, districtText);
}

/**
 * Parses grouped filer rows from `jexd-xbcg` into `StateFiler` records.
 * Each candidate committee (`reg_no`) persists across election periods, so `electionYear` is
 * always `null`. When a committee appears with multiple spellings across rows, the spelling with
 * the most rows wins (ties broken by byte order).
 */
export function parseFilerRows(rows: readonly unknown[]): {
  filers: StateFiler[];
  dropped: Record<string, number>;
} {
  type Seen = {
    readonly names: Map<string, number>;
    readonly offices: Map<string, number>;
    readonly districts: Map<string, number>;
    readonly counties: Map<string, number>;
  };
  const dropped: Record<string, number> = {};
  const byReg = new Map<string, Seen>();

  for (const raw of rows) {
    const row = asRecord(raw);
    const regNo = row === null ? null : text(row, 'reg_no');
    const rawName = row === null ? null : text(row, 'candidate_name');
    const office = row === null ? null : text(row, 'office');
    if (
      row === null ||
      regNo === null ||
      !REG_NO.test(regNo) ||
      rawName === null ||
      office === null
    ) {
      bump(dropped, 'filer_invalid');
      continue;
    }
    const county = text(row, 'county');
    const district = text(row, 'district');
    const covered =
      hiCscProfile.chamberOf(office) !== null ||
      hiCscProfile.statewideOfficeOf?.(office) !== null ||
      hiLocalOfficeOf(office, county, district) !== null;
    if (!covered) {
      bump(dropped, 'office_not_covered');
      continue;
    }
    const candidateName = cleanCandidateName(rawName);
    if (candidateName === '') {
      bump(dropped, 'filer_invalid');
      continue;
    }
    const weight = Math.max(rowCount(row), 1);
    let seen = byReg.get(regNo);
    if (seen === undefined) {
      seen = {
        names: new Map(),
        offices: new Map(),
        districts: new Map(),
        counties: new Map(),
      };
      byReg.set(regNo, seen);
    }
    seen.names.set(candidateName, (seen.names.get(candidateName) ?? 0) + weight);
    seen.offices.set(office, (seen.offices.get(office) ?? 0) + weight);
    const parsedDistrict = filerDistrictOf(office, district);
    if (parsedDistrict !== null) {
      seen.districts.set(parsedDistrict, (seen.districts.get(parsedDistrict) ?? 0) + weight);
    }
    if (county !== null) {
      seen.counties.set(county, (seen.counties.get(county) ?? 0) + weight);
    }
  }

  const most = (counts: ReadonlyMap<string, number>): string | null => {
    let chosen: { value: string; count: number } | null = null;
    for (const [value, count] of [...counts].sort(([a], [b]) => byteOrder(a, b))) {
      if (chosen === null || count > chosen.count) {
        chosen = { value, count };
      }
    }
    return chosen?.value ?? null;
  };

  const filers: StateFiler[] = [];
  for (const regNo of [...byReg.keys()].sort(byteOrder)) {
    const seen = byReg.get(regNo);
    if (seen === undefined) continue;
    const candidateName = most(seen.names);
    const officeText = most(seen.offices);
    if (candidateName === null || officeText === null) continue;
    const county = most(seen.counties);
    const local = hiLocalOfficeOf(officeText, county, most(seen.districts));
    filers.push({
      filerId: regNo,
      officeText,
      district: most(seen.districts),
      candidateName,
      electionYear: null,
      ...(local === null ? {} : { jurisdictionText: county ?? local.jurisdictionName }),
    });
  }
  return { filers, dropped };
}

export type HiReader = {
  readonly classifier: StateClassifier;
  readonly text: HiTextColumns;
};

function defaultReader(): HiReader {
  return { classifier: unclassifiedStateClassifier(), text: NO_TEXT_COLUMNS };
}

export type HiNamedParseResult = {
  readonly rows: StateContributionRow[];
  readonly dropped: Record<string, number>;
  readonly duplicatesRemoved: number;
  readonly withheld: Set<string>;
};

/**
 * Parses named non-individual contribution rows (`Other Entity`, `Noncandidate Committee`,
 * `Political Party`).
 *
 * - Both monetary (`N`) and non-monetary/in-kind (`Y`) contributions are included.
 * - Transfers between candidate committees, refunds (negative amounts), and zero amounts are dropped.
 * - Names containing personal contact info (`looksPersonal`) or shaped like a person's name
 *   (`looksLikePersonName`, which checks `ORGANISATION_WORDS`) have `organisationName` withheld
 *   (`null`) and are never sent to the classifier.
 * - Repeated transaction IDs (`:id`) keep the latest filing by transaction ID.
 */
export function parseNamedRows(
  rows: readonly unknown[],
  reader: HiReader = defaultReader(),
  byTransactionId: Map<string, StateContributionRow> = new Map(),
): HiNamedParseResult {
  const dropped: Record<string, number> = {};
  const withheld = new Set<string>();
  const keyless: StateContributionRow[] = [];
  let duplicatesRemoved = 0;

  for (const raw of rows) {
    const row = asRecord(raw);
    const filerId = row === null ? null : text(row, 'reg_no');
    if (row === null || filerId === null || !REG_NO.test(filerId)) {
      bump(dropped, 'row_invalid');
      continue;
    }
    const contributorType = text(row, 'contributor_type') ?? '';
    if (TRANSFER_CONTRIBUTOR_TYPES.has(contributorType)) {
      bump(dropped, 'transfer');
      withheld.add(filerId);
      continue;
    }
    const cents = cleanAmount(text(row, 'amount'));
    if (cents === null) {
      bump(dropped, 'row_invalid');
      withheld.add(filerId);
      continue;
    }
    if (cents < 0) {
      bump(dropped, 'refund');
      continue;
    }
    if (cents === 0) {
      bump(dropped, 'zero_amount');
      continue;
    }
    const date = dateOf(text(row, 'date'));
    if (date === null) {
      bump(dropped, 'row_invalid');
      withheld.add(filerId);
      continue;
    }
    if (!Object.hasOwn(CLASSES, contributorType)) {
      bump(dropped, 'class_unknown');
      withheld.add(filerId);
      continue;
    }
    const filed = text(row, 'contributor_name');
    const named = filed !== null && !looksPersonal(filed) && !looksLikePersonName(filed);
    if (filed !== null && !named) {
      bump(dropped, 'organisation_name_withheld');
    }
    const organisationName = named ? oneSpace(filed) : null;
    const record: StateContributionRow = {
      filerId,
      reportId: date.slice(0, 4),
      date,
      amountCents: cents,
      contributorClass: contributorType,
      organisationName,
      industryKey: organisationProposal(reader.classifier, organisationName, cents),
      contributorsCapped: null,
    };
    const txId = text(row, ':id');
    if (txId === null) {
      keyless.push(record);
    } else {
      if (byTransactionId.has(txId)) {
        duplicatesRemoved += 1;
      }
      byTransactionId.delete(txId);
      byTransactionId.set(txId, record);
    }
  }

  return {
    rows: [...byTransactionId.values(), ...keyless],
    dropped,
    duplicatesRemoved,
    withheld,
  };
}

export type HiSumParseResult = {
  readonly parts: IndividualPart[];
  readonly dropped: Record<string, number>;
  readonly withheld: Set<string>;
};

/**
 * Parses server-side grouped rows for `Individual`, `Immediate Family`, and `Candidate` receipts.
 * Each contributor's name and ZIP code are hashed in memory to count distinct contributors and
 * immediately dropped; employer and occupation are passed to the classifier only for non-self
 * individual classes and immediately dropped.
 */
export function parseSumRows(
  rows: readonly unknown[],
  reader: HiReader = defaultReader(),
): HiSumParseResult {
  const parts: IndividualPart[] = [];
  const dropped: Record<string, number> = {};
  const withheld = new Set<string>();

  for (const raw of rows) {
    const row = asRecord(raw);
    const filerId = row === null ? null : text(row, 'reg_no');
    const count = row === null ? 1 : Math.max(rowCount(row), 1);
    if (row === null || filerId === null || !REG_NO.test(filerId)) {
      bump(dropped, 'row_invalid', count);
      continue;
    }
    const contributorType = text(row, 'contributor_type') ?? '';
    if (TRANSFER_CONTRIBUTOR_TYPES.has(contributorType)) {
      bump(dropped, 'transfer', count);
      withheld.add(filerId);
      continue;
    }
    const cents = cleanAmount(text(row, 'amount_sum'));
    if (cents === null) {
      bump(dropped, 'row_invalid', count);
      withheld.add(filerId);
      continue;
    }
    if (cents < 0) {
      bump(dropped, 'refund', count);
      continue;
    }
    if (cents === 0) {
      bump(dropped, 'zero_amount', count);
      continue;
    }
    const date = dateOf(text(row, 'last_date'));
    if (date === null || !Object.hasOwn(CLASSES, contributorType)) {
      bump(dropped, 'row_invalid', count);
      withheld.add(filerId);
      continue;
    }
    const isIndividual = CLASSES[contributorType] === 'individual';
    const name = text(row, 'contributor_name');
    const zip = text(row, 'zip_code');
    const contributor = name === null ? null : reader.classifier.hash(name, zip);
    const employer =
      isIndividual && reader.text.employer !== null ? text(row, reader.text.employer) : null;
    const occupation =
      isIndividual && reader.text.occupation !== null ? text(row, reader.text.occupation) : null;
    const category = isIndividual
      ? reader.classifier.classify({ kind: 'individual', employer, occupation }, contributor, cents)
      : NO_CATEGORY;

    parts.push({
      filerId,
      contributorClass: contributorType,
      reportId: date.slice(0, 4),
      date,
      amountCents: cents,
      category,
      classified: isIndividual,
      contributor,
      counted: true,
    });
  }

  return { parts, dropped, withheld };
}

export type HiExpenditureParseResult = {
  readonly expenditures: StateExpenditureRow[];
  readonly dropped: Record<string, number>;
  readonly duplicatesRemoved: number;
};

/**
 * Parses one page of Hawaii expenditure rows (`3maa-4fgr`).
 *
 * - Negative adjustments are kept with their signed `amountCents` so the spending aggregator
 *   withholds any filer whose purpose group nets below zero rather than clamping.
 * - Unreadable dates or amounts are yielded as `''` / `NaN` so the spending aggregator withholds
 *   any second source for that filer.
 * - Repeated transaction IDs (`:id`) keep the latest filing by transaction ID.
 */
export function parseExpenditureRows(
  rows: readonly unknown[],
  byTransactionId: Map<string, StateExpenditureRow> = new Map(),
): HiExpenditureParseResult {
  const dropped: Record<string, number> = {};
  const keyless: StateExpenditureRow[] = [];
  let duplicatesRemoved = 0;

  for (const raw of rows) {
    const row = asRecord(raw);
    const filerId = row === null ? null : text(row, 'reg_no');
    if (row === null || filerId === null || !REG_NO.test(filerId)) {
      bump(dropped, 'row_invalid');
      continue;
    }
    const amountCents = cleanAmount(text(row, 'amount'));
    const date = dateOf(text(row, 'date'));
    if (amountCents === null || date === null) {
      bump(dropped, 'expenditure_unreadable');
    }
    const vendorType = text(row, 'vendor_type');
    const payeeEntityCode =
      vendorType !== null && Object.hasOwn(HI_VENDOR_TYPE_CODES, vendorType)
        ? (HI_VENDOR_TYPE_CODES[vendorType] ?? null)
        : null;
    const entry: StateExpenditureRow = {
      filerId,
      reportId: date === null ? '' : date.slice(0, 4),
      date: date ?? '',
      amountCents: amountCents ?? Number.NaN,
      purposeCode: text(row, 'expenditure_category'),
      purposeText: text(row, 'purpose_of_expenditure'),
      payeeName: text(row, 'vendor_name'),
      payeeEntityCode,
      payeeZip: text(row, 'zip_code'),
    };
    const txId = text(row, ':id');
    if (txId === null) {
      keyless.push(entry);
    } else {
      if (byTransactionId.has(txId)) {
        duplicatesRemoved += 1;
      }
      byTransactionId.delete(txId);
      byTransactionId.set(txId, entry);
    }
  }

  return {
    expenditures: [...byTransactionId.values(), ...keyless],
    dropped,
    duplicatesRemoved,
  };
}

// ---------------------------------------------------------------------------------------------
// Streaming Socrata client

function headerDate(value: string | null): string | null {
  if (value === null) return null;
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : at.toISOString().slice(0, 10);
}

async function readCapped(body: Readable): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of body) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    bytes += buffer.length;
    if (bytes > HI_RESPONSE_MAX_BYTES) {
      body.destroy();
      return null;
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

function refused(result: Exclude<StreamResult, { kind: 'streamed' }>): HiCscError {
  const why =
    result.kind === 'disallowed'
      ? result.reason
      : result.kind === 'error'
        ? result.reason
        : result.kind;
  return new HiCscError(
    result.kind === 'error' && result.reason === 'too_large'
      ? 'response_too_large'
      : 'request_failed',
    why,
  );
}

async function streamJson(
  ctx: RunContext,
  url: string,
): Promise<{ json: unknown; lastModified: string | null }> {
  const got: { json: unknown; lastModified: string | null; tooLarge: boolean; bad: boolean } = {
    json: undefined,
    lastModified: null,
    tooLarge: false,
    bad: false,
  };
  const result = await ctx.fetcher.stream({ url, class: 'api' }, async (body, meta) => {
    got.lastModified = meta.lastModified;
    const bytes = await readCapped(body);
    if (bytes === null) {
      got.tooLarge = true;
      return 'abort';
    }
    try {
      got.json = JSON.parse(bytes.toString('utf8')) as unknown;
    } catch {
      got.bad = true;
      return 'abort';
    }
    return 'done';
  });
  if (result.kind !== 'streamed') throw refused(result);
  if (got.tooLarge) throw new HiCscError('response_too_large', url);
  if (got.bad) throw new HiCscError('invalid_json', url);
  return { json: got.json, lastModified: got.lastModified };
}

function buildUrl(base: string, params: Readonly<Record<string, string>>): string {
  const url = new URL(base);
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  return url.href;
}

// ---------------------------------------------------------------------------------------------
// Adapter factory

export type HiCscOptions = {
  readonly classifier?: StateClassifier;
  readonly recordedFields?: HiRecordedFields;
  readonly pageRows?: number;
};

export type HiCscAdapter = StateMoneyAdapter & { report(): AdapterReport };

export function createHiCscAdapter(options: HiCscOptions = {}): HiCscAdapter {
  const classifier = options.classifier ?? unclassifiedStateClassifier();
  const pageRows = options.pageRows ?? SOCRATA_PAGE_ROWS;
  const tally = new CategoryCentsTally();
  const dropped: Record<string, number> = {};
  const editions: Partial<Record<string, string>> = {};

  let today: string | null = null;
  let rowsRead = 0;
  let requests = 0;
  let duplicatesRemoved = 0;
  let recordedCache: HiRecordedFields | null = options.recordedFields ?? null;
  let cfChecked = false;
  let expChecked = false;
  let textColumns: HiTextColumns = NO_TEXT_COLUMNS;

  const addDropped = (counts: Readonly<Record<string, number>>): void => {
    for (const [reason, count] of Object.entries(counts)) {
      dropped[reason] = (dropped[reason] ?? 0) + count;
    }
  };

  const loadRecorded = async (): Promise<HiRecordedFields> => {
    if (recordedCache !== null) return recordedCache;
    const sources = await loadSources();
    const cf = sources.find((s) => s.id === HI_CF_DATASET_ID)?.fields ?? null;
    const exp = sources.find((s) => s.id === HI_EXPENDITURES_DATASET_ID)?.fields ?? null;
    recordedCache = { [HI_CF_ID]: cf, [HI_EXPENDITURES_ID]: exp };
    return recordedCache;
  };

  const ensureDatasetFields = async (ctx: RunContext, datasetId: HiDatasetId): Promise<void> => {
    today = ctx.today;
    if (datasetId === HI_CF_ID && cfChecked) return;
    if (datasetId === HI_EXPENDITURES_ID && expChecked) return;
    const recorded = await loadRecorded();
    requests += 1;
    const meta = await streamJson(ctx, HI_CSC_METADATA(datasetId));
    const liveColumns = metadataColumnNames(meta.json);
    if (liveColumns === null) {
      throw new HiCscError('invalid_json', HI_CSC_METADATA(datasetId));
    }
    const recordedList = recorded[datasetId] ?? null;
    assertDatasetFields(datasetId, liveColumns, recordedList);
    if (datasetId === HI_CF_ID) {
      textColumns = {
        employer: textColumnReadable(HI_TEXT_COLUMNS.employer, liveColumns, recordedList)
          ? HI_TEXT_COLUMNS.employer
          : null,
        occupation: textColumnReadable(HI_TEXT_COLUMNS.occupation, liveColumns, recordedList)
          ? HI_TEXT_COLUMNS.occupation
          : null,
      };
      cfChecked = true;
    } else {
      expChecked = true;
    }
  };

  async function* pages(
    ctx: RunContext,
    base: string,
    params: Readonly<Record<string, string>>,
    datasetKey: string,
  ): AsyncGenerator<unknown[]> {
    today = ctx.today;
    for (let offset = 0; ; offset += pageRows) {
      const url = buildUrl(base, {
        ...params,
        $limit: String(pageRows),
        $offset: String(offset),
      });
      requests += 1;
      const { json, lastModified } = await streamJson(ctx, url);
      if (!Array.isArray(json)) {
        throw new HiCscError('invalid_json', url);
      }
      const modDate = headerDate(lastModified);
      if (
        modDate !== null &&
        (editions[datasetKey] === undefined || modDate > editions[datasetKey])
      ) {
        editions[datasetKey] = modDate;
      }
      rowsRead += json.length;
      if (json.length > 0) {
        yield json;
      }
      if (json.length < pageRows) {
        break;
      }
    }
  }

  const assertTwoYearDated = (window: StateWindow): void => {
    if (window.rule !== 'two_year_dated') {
      throw new HiCscError('window_rule_unsupported');
    }
  };

  const adapter: HiCscAdapter = {
    id: 'hi-csc',
    state: 'HI',

    async *filers(ctx) {
      await ensureDatasetFields(ctx, HI_CF_ID);
      const from = `${String(STATE_MONEY_FIRST_YEAR)}-01-01T00:00:00.000`;
      const to = `${ctx.today}T23:59:59.999`;
      const rows: unknown[] = [];
      for await (const page of pages(
        ctx,
        HI_CSC_CONTRIBUTIONS,
        {
          $select: FILER_SELECT.join(','),
          $where: `date >= '${from}' AND date <= '${to}'`,
          $group: FILER_GROUP,
          $order: 'reg_no,candidate_name',
        },
        HI_CF_DATASET_ID,
      )) {
        for (const row of page) rows.push(row);
      }
      const parsed = parseFilerRows(rows);
      addDropped(parsed.dropped);
      ctx.log.info('hi_csc.filers', {
        filers: parsed.filers.length,
        dropped: parsed.dropped,
      });
      yield* parsed.filers;
    },

    async *contributions(ctx, window) {
      assertTwoYearDated(window);
      await ensureDatasetFields(ctx, HI_CF_ID);
      const range = windowDates(window, ctx.today);
      if (range === null || window.filerIds.length === 0) return;

      const from = `${range.from}T00:00:00.000`;
      const to = `${range.to}T23:59:59.999`;
      const namedTypes = NAMED_CONTRIBUTOR_TYPES.map(sqlString).join(',');
      const individualTypes = INDIVIDUAL_CONTRIBUTOR_TYPES.map(sqlString).join(',');
      const reader: HiReader = { classifier, text: textColumns };

      for (let at = 0; at < window.filerIds.length; at += FILER_ID_CHUNK) {
        const ids = regNoList(window.filerIds.slice(at, at + FILER_ID_CHUNK));
        const byTx = new Map<string, StateContributionRow>();
        const keylessNamed: StateContributionRow[] = [];

        for await (const page of pages(
          ctx,
          HI_CSC_CONTRIBUTIONS,
          {
            $select: ORG_SELECT.join(','),
            $where: `reg_no in(${ids}) AND date >= '${from}' AND date <= '${to}' AND contributor_type in(${namedTypes})`,
            $order: ':id',
          },
          HI_CF_DATASET_ID,
        )) {
          const beforeSize = byTx.size;
          const parsed = parseNamedRows(page, reader, byTx);
          addDropped(parsed.dropped);
          duplicatesRemoved += parsed.duplicatesRemoved;
          // Keep rows that lacked `:id` separately; keyed rows stay in `byTx` across pages.
          if (parsed.rows.length > byTx.size && byTx.size >= beforeSize) {
            for (const row of parsed.rows.slice(byTx.size)) keylessNamed.push(row);
          }
        }

        const sums = new IndividualSums(tally);
        const group = sumGroupColumns(textColumns);
        for await (const page of pages(
          ctx,
          HI_CSC_CONTRIBUTIONS,
          {
            $select: sumSelect(textColumns).join(','),
            $where: `reg_no in(${ids}) AND date >= '${from}' AND date <= '${to}' AND contributor_type in(${individualTypes})`,
            $group: group.join(','),
            $order: group.join(','),
          },
          HI_CF_DATASET_ID,
        )) {
          const parsed = parseSumRows(page, reader);
          addDropped(parsed.dropped);
          for (const part of parsed.parts) sums.add(part);
        }

        yield* byTx.values();
        yield* keylessNamed;
        yield* sums.rows();
      }
    },

    async *expenditures(ctx, window) {
      assertTwoYearDated(window);
      await ensureDatasetFields(ctx, HI_EXPENDITURES_ID);
      const range = windowDates(window, ctx.today);
      if (range === null || window.filerIds.length === 0) return;

      const from = `${range.from}T00:00:00.000`;
      const to = `${range.to}T23:59:59.999`;

      for (let at = 0; at < window.filerIds.length; at += FILER_ID_CHUNK) {
        const ids = regNoList(window.filerIds.slice(at, at + FILER_ID_CHUNK));
        const byTx = new Map<string, StateExpenditureRow>();
        const keylessExp: StateExpenditureRow[] = [];

        for await (const page of pages(
          ctx,
          HI_CSC_EXPENDITURES,
          {
            $select: EXPENDITURE_SELECT.join(','),
            $where: `reg_no in(${ids}) AND date >= '${from}' AND date <= '${to}'`,
            $order: ':id',
          },
          HI_EXPENDITURES_DATASET_ID,
        )) {
          const parsed = parseExpenditureRows(page, byTx);
          addDropped(parsed.dropped);
          duplicatesRemoved += parsed.duplicatesRemoved;
          if (parsed.expenditures.length > byTx.size) {
            for (const row of parsed.expenditures.slice(byTx.size)) keylessExp.push(row);
          }
        }

        yield* byTx.values();
        yield* keylessExp;
      }
    },

    report() {
      const datasets: Record<
        string,
        { edition: string; downloaded_on: string; source_url: string }
      > = {};
      if (today !== null) {
        for (const [dataset, url] of [
          [HI_CF_DATASET_ID, HI_CSC_CONTRIBUTIONS],
          [HI_EXPENDITURES_DATASET_ID, HI_CSC_EXPENDITURES],
        ] as const) {
          const edition = editions[dataset];
          if (edition === undefined && dataset !== HI_CF_DATASET_ID) {
            continue;
          }
          datasets[dataset] = { edition: edition ?? today, downloaded_on: today, source_url: url };
        }
      }
      return {
        datasets,
        rowsRead,
        requests,
        duplicatesRemoved,
        rowsDropped: Object.entries(dropped)
          .sort(([a], [b]) => byteOrder(a, b))
          .map(([reason, count]) => ({ reason, count })),
        categoryCents: tally.snapshot(),
      };
    },
  };

  return adapter;
}

export const hiCscEntry: StateAdapterEntry = {
  id: 'hi-csc',
  state: 'HI',
  profile: hiCscProfile,
  create: (classifier) => createHiCscAdapter({ classifier }),
};
