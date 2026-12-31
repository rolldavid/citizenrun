// Washington Public Disclosure Commission campaign finance (PIPE-money-state-wa): the `wa-pdc` state
// funding adapter. It lists the legislative campaigns of `kv7h-kjye`, reads their organisational
// contributions by name and every individual's money as server-side sums per contributor, and
// reads the independent spending of `67cp-h962` with each sponsor's own position. It reads its
// campaigns' itemised expenditures from `tijg-9zyp` with the PDC's own expenditure codes, and each
// campaign's expenditure total from the campaign summary `3h9x-7bvm` (PIPE-money-state step 4b). An
// individual's name and ZIP code, and the employer and occupation where the dataset's recorded
// fields name them, are requested only for the contributor classifier: hashed and classified inside
// the parser and dropped (12b invariant 6; D-946). An expenditure's recipient name and ZIP code are
// requested only for the run's in-memory count of distinct payees, and its description only for the
// run's purpose lookup. It never requests an address, phone or email, and never stores a response:
// every request is streamed through the fetcher and parsed in memory (INV-75, INV-86).
// It lists the statewide campaigns of `kv7h-kjye` beside the legislative ones, and the local
// candidates' campaigns (city, county, school, port, fire, hospital, utility, park, water and court
// offices) with the jurisdiction each office belongs to, so the WA scope covers its local offices.
import type { Readable } from 'node:stream';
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
  safeOrganisationName,
  textColumnReadable,
  unclassifiedStateClassifier,
} from '../../money/state/rows-individuals.ts';
import type { IndividualPart } from '../../money/state/rows-individuals.ts';
import { validateFiledReports } from '../../money/state/filed-reports.ts';
import { STATE_MONEY_FIRST_YEAR, validateNoReportMark } from '../../money/state/scope.ts';
import type {
  AdapterReport,
  Chamber,
  ContributorCategory,
  HeldFiledReport,
  HeldNoReportMark,
  StateAdapterEntry,
  StateAdapterProfile,
  StateClassifier,
  StateContributionRow,
  StateExpenditureRow,
  StateExpenditureTotal,
  StateFiledReport,
  StateFiler,
  StateMoneyAdapter,
  StateNoReportRegisterMark,
  StateSpendingRow,
  StateWindow,
} from '../../money/state/types.ts';

export const SOURCE_IDS = [
  'wa-pdc-contributions',
  'wa-pdc-ie',
  'wa-pdc-expenditures',
  'wa-pdc-summary',
] as const;

export const WA_PDC_CONTRIBUTIONS = 'https://data.wa.gov/resource/kv7h-kjye.json';
export const WA_PDC_IE = 'https://data.wa.gov/resource/67cp-h962.json';
export const WA_PDC_EXPENDITURES = 'https://data.wa.gov/resource/tijg-9zyp.json';
export const WA_PDC_SUMMARY = 'https://data.wa.gov/resource/3h9x-7bvm.json';
export const WA_PDC_SUMMARY_SOURCE_PAGE = 'https://data.wa.gov/d/3h9x-7bvm';
/** Filed C-4 campaign finance reports dataset on data.wa.gov (DN-232; preferred over 3h9x-7bvm). */
export const WA_PDC_C4_REPORTS = 'https://data.wa.gov/resource/7qr9-q2c9.json';
/** Statutory WA mini-reporting threshold in cents ($7,000, WAC 390-16-105; DN-231). */
export const WA_MINI_REPORTING_THRESHOLD_CENTS = 700_000;

/** Columns selected when reading C-4 filed reports from `7qr9-q2c9` (DN-230, DN-232). */
export const WA_PDC_C4_SELECT = [
  'report_number',
  'amends_report',
  'amended_by_report',
  'origin',
  'committee_id',
  'filer_id',
  'election_year',
  'type',
  'filer_name',
  'office',
  'legislative_district',
  'position',
  'jurisdiction',
  'receipt_date',
  'report_from',
  'report_through',
  'metadata',
] as const;

/** Columns selected when reading `mini reporting` candidate marks from `3h9x-7bvm` (DN-231). */
export const WA_MINI_REPORTING_SELECT = [
  'id',
  'committee_id',
  'filer_id',
  'filer_name',
  'filer_type',
  'office',
  'legislative_district',
  'jurisdiction',
  'election_year',
  'reporting_option',
  'updated_at',
] as const;

/** The PDC datasets this adapter reads on data.wa.gov. */
export type WaDatasetId = 'kv7h-kjye' | '67cp-h962' | 'tijg-9zyp' | '3h9x-7bvm';

export const WA_PDC_METADATA = (datasetId: WaDatasetId): string =>
  `https://data.wa.gov/api/views/${datasetId}.json`;

/** The PDC's page of one campaign finance report. */
export function waPdcReportUrl(reportNumber: string): string {
  return `https://my.pdc.wa.gov/public/registrations/campaign-finance-report/${encodeURIComponent(reportNumber)}`;
}

/**
 * Every row of the spending dataset comes from a C-6 report, whose receipt is the PDC's document
 * `C6-<report number>`, the form of the dataset's own `url` column; a spending row's report id
 * carries the prefix so the profile links it there and never to a contribution report's page.
 */
export const WA_PDC_C6_PREFIX = 'C6-';

/** The PDC's copy of one C-6 report, by its prefixed report id. */
export function waPdcC6DocumentUrl(reportId: string): string {
  return `https://my.pdc.wa.gov/public/document?repno=${encodeURIComponent(reportId)}`;
}

/**
 * A campaign's expenditure total comes from its campaign summary row, which covers the whole
 * campaign and is no report: its id carries this prefix before the summary's own row id, and the
 * profile links it to the scope's state_site_url.
 */
export const WA_PDC_SUMMARY_PREFIX = 'summary-';

/** SoQL `$limit` per request. */
export const SOCRATA_PAGE_ROWS = 50_000;
/** Committee ids per `$where ... in(...)`. */
export const FILER_ID_CHUNK = 50;
export const WA_RESPONSE_MAX_BYTES = 64 * 1024 * 1024;

const CONTRIBUTIONS_ID = 'kv7h-kjye';
const IE_ID = '67cp-h962';
const EXPENDITURES_ID = 'tijg-9zyp';
const SUMMARY_ID = '3h9x-7bvm';
const CONTRIBUTIONS_DATASET = 'wa-pdc-contributions';
const IE_DATASET = 'wa-pdc-ie';
const EXPENDITURES_DATASET = 'wa-pdc-expenditures';
const SUMMARY_DATASET = 'wa-pdc-summary';

const COMMITTEE_ID = /^[0-9]{1,12}$/u;
const REPORT_NUMBER = /^[0-9]{1,12}$/u;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/u;
const YEAR = /^[0-9]{4}$/u;

// ---------------------------------------------------------------------------------------------
// The columns each query names. Nothing else is ever requested.

/** The filer query (one row per campaign group). */
export const FILER_SELECT = [
  'committee_id',
  'filer_id',
  'filer_name',
  'office',
  'legislative_district',
  'election_year',
  'count(id) AS row_count',
] as const;
const FILER_GROUP = 'committee_id,filer_id,filer_name,office,legislative_district,election_year';
const FILER_WHERE_COLUMNS = ['type', 'office', 'election_year', 'jurisdiction_type'] as const;

/**
 * A local campaign's position (`CITY COUNCIL MEMBER, POSITION 3`): grouped by and read only when
 * the dataset's recorded field list names the column, like the classifier's text columns.
 */
export const WA_POSITION_COLUMN = 'position';

/** The local filer query's group columns: the jurisdiction, and the position where it is read. */
export function localFilerGroup(position: string | null): string[] {
  return [
    'committee_id',
    'filer_id',
    'filer_name',
    'office',
    'jurisdiction',
    ...(position === null ? [] : [position]),
    'election_year',
  ];
}

/** The local filer query's select list (one row per campaign group). */
export function localFilerSelect(position: string | null): string[] {
  return [...localFilerGroup(position), 'count(id) AS row_count'];
}

/** The named organisational query. */
export const ORG_SELECT = [
  'id',
  'report_number',
  'origin',
  'committee_id',
  'election_year',
  'amount',
  'receipt_date',
  'code',
  'contributor_category',
  'contributor_name',
] as const;

/** The individuals' query groups by contributor: the name and ZIP code are hashed in memory and dropped. */
export const SUM_GROUP = [
  'committee_id',
  'code',
  'contributor_category',
  'contributor_name',
  'contributor_zip',
] as const;
const SUM_AGGREGATES = [
  'sum(amount) AS amount_sum',
  'count(id) AS row_count',
  'max(receipt_date) AS last_date',
  'max(report_number) AS last_report',
] as const;
/** The individuals' query with no employer or occupation column. */
export const SUM_SELECT = [...SUM_GROUP, ...SUM_AGGREGATES] as const;

/**
 * An individual's employer and occupation: grouped by and passed to the classifier only when the
 * dataset's recorded field list names the column (PIPE-money-categories); never in a row.
 */
export const WA_TEXT_COLUMNS = {
  employer: 'contributor_employer_name',
  occupation: 'contributor_occupation',
} as const;

/** The text columns a run reads: each null when the recorded fields do not name it. */
export type WaTextColumns = {
  readonly employer: string | null;
  readonly occupation: string | null;
};

const NO_TEXT_COLUMNS: WaTextColumns = { employer: null, occupation: null };

/** The individuals' query's group columns, with the text columns the run reads. */
export function sumGroupColumns(text: WaTextColumns): string[] {
  return [
    ...SUM_GROUP,
    ...(text.employer === null ? [] : [text.employer]),
    ...(text.occupation === null ? [] : [text.occupation]),
  ];
}

/** The individuals' query's select list. */
export function sumSelect(text: WaTextColumns): string[] {
  return [...sumGroupColumns(text), ...SUM_AGGREGATES];
}

/** The spending query. */
export const IE_SELECT = [
  'id',
  'report_number',
  'report_type',
  'report_date',
  'election_year',
  'sponsor_name',
  'candidate_committee_id',
  'candidate_filer_id',
  'candidate_office_type',
  'portion_of_amount',
  'for_or_against',
] as const;
const IE_WHERE_COLUMNS = ['candidate_office_type'] as const;

/**
 * The expenditure query. `description` is passed to the run's purpose lookup only; the recipient's
 * name and ZIP code only to the run's in-memory count of distinct payees. The recipient's address,
 * city, state and location, the payee and the creditor are never requested.
 */
export const EXPENDITURE_SELECT = [
  'id',
  'origin',
  'report_number',
  'committee_id',
  'amount',
  'itemized_or_non_itemized',
  'expenditure_date',
  'code',
  'description',
  'recipient_name',
  'recipient_zip',
] as const;
const EXPENDITURE_WHERE_COLUMNS = ['election_year'] as const;

/** The campaign summary query: the campaign's own expenditure total and nothing of its contacts. */
export const SUMMARY_SELECT = [
  'id',
  'committee_id',
  'election_year',
  'filing_type',
  'expenditures_amount',
  'updated_at',
] as const;
const SUMMARY_WHERE_COLUMNS = ['filer_type'] as const;

/** Contact columns of the campaign summary dataset: never requested and never stored. */
export const WA_PDC_SUMMARY_CONTACT_COLUMNS = [
  'committee_address',
  'committee_city',
  'committee_county',
  'committee_state',
  'committee_zip',
  'committee_email',
  'candidate_email',
  'candidate_committee_phone',
  'treasurer_name',
  'treasurer_address',
  'treasurer_city',
  'treasurer_state',
  'treasurer_zip',
  'treasurer_phone',
] as const;

/** Public non-PII columns of the campaign summary dataset used for local winners and name order. */
export const WA_PDC_SUMMARY_WINNER_SELECT = [
  'id',
  'person_id',
  'filer_name',
  'office',
  'jurisdiction',
  'jurisdiction_code',
  'jurisdiction_type',
  'position',
  'election_year',
  'election_date',
  'general_election_status',
  'candidate_committee_status',
  'url',
  'updated_at',
] as const;

/** The dataset column a select item reads: `sum(amount) AS amount_sum` reads `amount`. */
function columnOf(item: string): string {
  const inner = /^[a-z_]+\(([a-z_]+)\)/u.exec(item);
  return inner?.[1] ?? item.split(' ')[0] ?? item;
}

/** Every column of each dataset this adapter names in a query. */
export const WA_PDC_COLUMNS: Readonly<Record<WaDatasetId, readonly string[]>> = {
  [CONTRIBUTIONS_ID]: [
    ...new Set(
      [
        ...FILER_SELECT,
        ...localFilerSelect(null),
        ...FILER_WHERE_COLUMNS,
        ...ORG_SELECT,
        ...SUM_SELECT,
      ].map(columnOf),
    ),
  ],
  [IE_ID]: [...new Set([...IE_SELECT, ...IE_WHERE_COLUMNS].map(columnOf))],
  [EXPENDITURES_ID]: [
    ...new Set([...EXPENDITURE_SELECT, ...EXPENDITURE_WHERE_COLUMNS].map(columnOf)),
  ],
  [SUMMARY_ID]: [...new Set([...SUMMARY_SELECT, ...SUMMARY_WHERE_COLUMNS].map(columnOf))],
};

// ---------------------------------------------------------------------------------------------
// Errors

/** A column this adapter selects is missing from the dataset's metadata or its recorded fields. */
export class DatasetFieldsChanged extends Error {
  override readonly name = 'DatasetFieldsChanged';
  readonly reason = 'dataset_fields_changed';
  readonly datasetId: string;
  readonly column: string;

  constructor(datasetId: string, column: string) {
    super(`dataset_fields_changed: ${datasetId} lacks ${column}`);
    this.datasetId = datasetId;
    this.column = column;
  }
}

export type WaPdcFailure =
  | 'window_rule_unsupported'
  | 'response_too_large'
  | 'response_invalid'
  | 'request_failed'
  | 'amount_format'
  | 'filer_id_invalid';

/** The adapter cannot go on; the run fails the state. The message names the reason, never a value. */
export class WaPdcError extends Error {
  override readonly name = 'WaPdcError';

  readonly reason: WaPdcFailure;

  constructor(reason: WaPdcFailure, detail = '') {
    super(detail === '' ? reason : `${reason}: ${detail}`);
    this.reason = reason;
  }
}

// ---------------------------------------------------------------------------------------------
// The profile

const CHAMBERS: Readonly<Record<string, Chamber>> = {
  'STATE REPRESENTATIVE': 'house',
  'STATE SENATOR': 'senate',
};

/**
 * The statewide offices PDC files, by the `office` value its candidates' rows carry (as the
 * capture's `offices.json` shows them), and the office type each names
 * (STATE_SCOPE_STATEWIDE_TYPES).
 */
export const WA_STATEWIDE_OFFICES: Readonly<Record<string, string>> = {
  GOVERNOR: 'governor',
  'LIEUTENANT GOVERNOR': 'statewide-executive-other',
  'SECRETARY OF STATE': 'secretary-of-state',
  'STATE TREASURER': 'state-treasurer',
  'STATE AUDITOR': 'statewide-executive-other',
  'ATTORNEY GENERAL': 'attorney-general',
  'PUBLIC LANDS COMMISSIONER': 'oil-gas-land-commission',
  'SUPERINTENDENT OF PUBLIC INSTRUCTION': 'state-education-board',
  'INSURANCE COMMISSIONER': 'insurance-commissioner',
  'STATE SUPREME COURT JUSTICE': 'state-appellate-judge',
  'APPEALS COURT JUDGE': 'state-appellate-judge',
};

/** Specific office keys that disambiguate Washington statewide offices sharing one office type. */
export const WA_STATEWIDE_OFFICE_KEYS: Readonly<Record<string, string>> = {
  'LIEUTENANT GOVERNOR': 'lieutenant-governor',
  'STATE AUDITOR': 'auditor',
  'STATE SUPREME COURT JUSTICE': 'supreme-court',
  'APPEALS COURT JUDGE': 'court-of-appeals',
};

/** The `office` values of the filer query: both chambers and every statewide office. */
export const WA_FILER_OFFICES: readonly string[] = [
  ...Object.keys(CHAMBERS),
  ...Object.keys(WA_STATEWIDE_OFFICES),
];

/**
 * The filer query is sent once per group: data.wa.gov answers the grouped query over every office
 * at once too slowly for the fetcher's headers timeout, and each group alone quickly.
 */
export const WA_FILER_OFFICE_GROUPS: readonly (readonly string[])[] = [
  Object.keys(CHAMBERS),
  Object.keys(WA_STATEWIDE_OFFICES),
];

/** The filer query's condition: candidates' campaigns of the listed offices since the floor (D-1024). */
export function waFilerWhere(offices: readonly string[] = WA_FILER_OFFICES): string {
  return `type='Candidate' AND office in(${offices.map((office) => `'${office}'`).join(',')}) AND election_year >= ${yearLiteral(STATE_MONEY_FIRST_YEAR)}`;
}

/**
 * The local offices PDC files, by the `office` value its candidates' rows carry (as the capture's
 * `local-offices.json` shows them), and the office type each names: the type Washington's
 * B-offices give the same office, so a filer and a holder of one office compare equal. Null marks a
 * local office no office type covers: its campaigns are read, counted and not listed.
 */
export const WA_LOCAL_OFFICES: Readonly<Record<string, string | null>> = {
  'CITY ATTORNEY': 'city-officer',
  'CITY COUNCIL MEMBER': 'city-council',
  'CITY COUNCIL PRESIDENT': 'city-council',
  'CIVIL SERVICE BOARD MEMBER': null,
  'COMMUNITY COUNCIL MEMBER': null,
  'COUNTY ASSESSOR': 'county-assessor',
  'COUNTY ASSESSOR-TREASURER': null,
  'COUNTY AUDITOR': 'county-row-other',
  'COUNTY CHARTER REVIEW COMMISSIONER': null,
  'COUNTY CLERK': 'county-clerk',
  'COUNTY COMMISSIONER': 'county-commission',
  'COUNTY CORONER': 'county-row-other',
  'COUNTY COUNCIL MEMBER': 'county-commission',
  'COUNTY DIR OF COMM DEV': 'county-row-other',
  'COUNTY DIR OF ELECTIONS': 'county-clerk',
  'COUNTY EXECUTIVE': 'county-executive',
  'COUNTY PROSECUTOR': 'district-attorney',
  'COUNTY SHERIFF': 'sheriff',
  'COUNTY TREASURER': 'county-treasurer',
  'DISTRICT COURT JUDGE': 'trial-judge',
  'FIRE COMMISSIONER': 'fire-district-board',
  'HOSPITAL COMMISSIONER': 'special-district-other',
  MAYOR: 'mayor',
  'MUNICIPAL COURT JUDGE': 'trial-judge',
  'PARK & RECREATION COMMISSIONER': 'special-district-other',
  'PORT COMMISSIONER': 'special-district-other',
  'PUBLIC UTILITY COMMISSIONER': 'public-power-board',
  'SCHOOL DIRECTOR': 'school-board',
  'SUPERIOR COURT JUDGE': 'trial-judge',
  'WATER & SEWER COMMISSIONER': 'water-district-board',
};

/** The `jurisdiction_type` values of the local candidates' campaigns. */
export const WA_LOCAL_JURISDICTION_TYPES: readonly string[] = ['Local', 'Judicial'];

/** True for a city's office: the city offices are the first local filer group. */
function isCityOffice(office: string): boolean {
  return office.startsWith('CITY ') || office === 'MAYOR' || office === 'COMMUNITY COUNCIL MEMBER';
}

/**
 * The local filer query is sent once per group, as the state groups are: the city offices, the
 * county offices, then the district and court offices.
 */
export const WA_LOCAL_FILER_OFFICE_GROUPS: readonly (readonly string[])[] = [
  Object.keys(WA_LOCAL_OFFICES).filter(isCityOffice),
  Object.keys(WA_LOCAL_OFFICES).filter((office) => office.startsWith('COUNTY ')),
  Object.keys(WA_LOCAL_OFFICES).filter(
    (office) => !isCityOffice(office) && !office.startsWith('COUNTY '),
  ),
];

/** The local filer query's condition: local candidates' campaigns of the listed offices since the floor. */
export function waLocalFilerWhere(offices: readonly string[]): string {
  const types = WA_LOCAL_JURISDICTION_TYPES.map((type) => `'${type}'`).join(',');
  const list = offices.map((office) => `'${office.replace(/'/gu, "''")}'`).join(',');
  return `type='Candidate' AND jurisdiction_type in(${types}) AND office in(${list}) AND election_year >= ${yearLiteral(STATE_MONEY_FIRST_YEAR)}`;
}

/** The spending dataset's office types of the campaigns the adapter lists. */
export const WA_IE_OFFICE_TYPES: readonly string[] = [
  'Legislative',
  'Statewide',
  'Judicial',
  'Local',
];

export type WaOfficeGroup = 'Legislative' | 'Statewide' | 'Judicial' | 'Local';

const JUDICIAL_OFFICES: ReadonlySet<string> = new Set([
  'STATE SUPREME COURT JUSTICE',
  'APPEALS COURT JUDGE',
  'DISTRICT COURT JUDGE',
  'MUNICIPAL COURT JUDGE',
  'SUPERIOR COURT JUDGE',
]);

/** The IE office-type group a campaign's `office` text belongs to; null when unrecognised. */
export function waOfficeGroupOf(officeText: string | null): WaOfficeGroup | null {
  if (officeText === null) {
    return null;
  }
  const upper = officeText.trim().toUpperCase();
  if (waPdcProfile.chamberOf(officeText) !== null) {
    return 'Legislative';
  }
  if (JUDICIAL_OFFICES.has(upper)) {
    return 'Judicial';
  }
  if ((waPdcProfile.statewideOfficeOf?.(officeText) ?? null) !== null) {
    return 'Statewide';
  }
  if (isLocalOffice(officeText)) {
    return 'Local';
  }
  return null;
}

/** PDC's abbreviations in a jurisdiction's name, as whole words, and the words they stand for. */
const JURISDICTION_WORDS: Readonly<Record<string, string>> = {
  CO: 'COUNTY',
  DIST: 'DISTRICT',
  PROT: 'PROTECTION',
  METRO: 'METROPOLITAN',
  ISL: 'ISLAND',
  REG: 'REGIONAL',
  PK: 'PARK',
  MT: 'MOUNT',
  WA: 'WASHINGTON',
  HOSP: 'HOSPITAL',
};

/** Words PDC adds to a jurisdiction's name that its B-jurisdictions name does not carry. */
const JURISDICTION_EXTRA_WORDS: ReadonlySet<string> = new Set(['CONSOL']);

/**
 * A school district's own words at the end of a PDC name and its number (`SD 405`, `SD 100-C`,
 * `SD NO 201`, `SD J250-185`, `SCHOOL DIST 001`): a school district's name carries no number among
 * Washington's B-jurisdictions.
 */
const SCHOOL_DISTRICT_TAIL =
  /\s(?:SD|SCHOOL DIST|SCHOOL DISTRICT)(?:\s+NO\.?)?(?:\s+[A-Z]?[0-9][0-9A-Z/-]*)?$/u;

/** A public hospital district's name, with any place PDC writes after its number. */
const HOSPITAL_DISTRICT = /^(.*?)\s*(?:PUBLIC\s+)?HOSPITAL DISTRICT(?:\s+([0-9]+))?(?:\s+.*)?$/u;

/**
 * A PDC jurisdiction as the name the run resolves among Washington's B-jurisdictions: `CITY OF
 * AUBURN *` reads `CITY OF AUBURN`, `KING CO` `KING COUNTY`, `BELLEVUE SD 405` `BELLEVUE SCHOOL
 * DISTRICT`, `BENTON FIRE PROT DIST 04` `BENTON COUNTY FIRE PROTECTION DISTRICT 4`, `KING CO HOSP
 * DIST 1 VALLEY` `KING COUNTY PUBLIC HOSPITAL DISTRICT 1`, `METROPOLITAN PARK DIST TACOMA` `TACOMA
 * METROPOLITAN PARK DISTRICT`, and a court's name its county's or city's (`KING CO SUPERIOR COURT`
 * `KING COUNTY`). Null for an empty text. The run matches the result exactly and uniquely, so a
 * name this does not mend resolves to nothing.
 */
export function waJurisdictionName(jurisdictionText: string | null): string | null {
  if (jurisdictionText === null) {
    return null;
  }
  let name = ` ${jurisdictionText
    .toUpperCase()
    .replace(/[*,]/gu, ' ')
    .replace(/&/gu, ' AND ')
    .replace(/\s+/gu, ' ')
    .trim()}`;
  name = name.replace(SCHOOL_DISTRICT_TAIL, ' SCHOOL DISTRICT');
  // A court: the county or city it sits in.
  name = name.replace(/\s+(?:SUPERIOR|DISTRICT|MUNICIPAL)\s+COURT$/u, '');
  name = name
    .split(' ')
    .filter((word) => word !== '' && !JURISDICTION_EXTRA_WORDS.has(word))
    .map((word) =>
      Object.hasOwn(JURISDICTION_WORDS, word)
        ? (JURISDICTION_WORDS[word] ?? word)
        : /^[0-9]+$/u.test(word)
          ? String(Number(word))
          : word,
    )
    .join(' ');
  const hospital = HOSPITAL_DISTRICT.exec(name);
  if (hospital !== null) {
    const number = hospital[2] === undefined ? '' : ` ${hospital[2]}`;
    name = `${hospital[1] ?? ''} PUBLIC HOSPITAL DISTRICT${number}`.trim();
  }
  // A metropolitan park district named after its place.
  const park = /^METROPOLITAN PARK DISTRICT (.+)$/u.exec(name);
  if (park !== null) {
    name = `${park[1] ?? ''} METROPOLITAN PARK DISTRICT`;
  }
  return name === '' ? null : name;
}

/** A seat word a PDC position names, and the value after it. */
const POSITION_SEAT =
  /\b(POSITION|POS|SUB-?DISTRICT|DISTRICT|DIST|WARD|SEAT)\b\.?\s*(?:NO\.?\s*|NUMBER\s*|#\s*)?([A-Z0-9]+)?/gu;
const POSITION_SEAT_WORD: Readonly<Record<string, string>> = Object.freeze({
  POSITION: 'POSITION',
  POS: 'POSITION',
  DISTRICT: 'DISTRICT',
  DIST: 'DISTRICT',
  SUBDISTRICT: 'DISTRICT',
  'SUB-DISTRICT': 'DISTRICT',
  WARD: 'WARD',
  SEAT: 'SEAT',
});
const POSITION_ROLE_NUMBER =
  /^(?:(?:CITY|TOWN|COUNTY|FIRE|PORT|HOSPITAL|WATER(?:\s*(?:&|AND)\s*SEWER)?|SEWER|PARK(?:\s*(?:&|AND)\s*RECREATION)?|CEMETERY|SCHOOL|PUBLIC\s+UTILITY)\s+){0,2}(?:COMMISSIONER|COUNCIL\s*MEMBER|COUNCILMEMBER|DIRECTOR|SUPERVISOR|TRUSTEE)\s*(?:NO\.?\s*|#\s*)?0*([1-9]\d{0,2}[A-Z]?)$/u;
const POSITION_BARE_NUMBER = /^0*([1-9]\d{0,2})$/u;

/**
 * A local campaign's seat as the run compares it: the one seat its position names
 * (`CITY COUNCIL MEMBER, POSITION 3`, `Pos. 03`, `Fire Commissioner 3` and `3` all read
 * `POSITION 3`); null when the position names none, names no value, or names two seats
 * (`District 1, Position 1`), so the run then compares no seat.
 */
export function waPositionSeat(position: string | null): string | null {
  if (position === null) {
    return null;
  }
  const upper = position.trim().replace(/\s+/gu, ' ').toUpperCase();
  if (upper === '') {
    return null;
  }
  const seats = [...upper.matchAll(POSITION_SEAT)];
  if (seats.length > 1) {
    return null;
  }
  if (seats.length === 1) {
    const [, rawWord, rawValue] = seats[0] ?? [];
    const word = rawWord === undefined ? undefined : POSITION_SEAT_WORD[rawWord];
    if (word === undefined || rawValue === undefined) {
      return null;
    }
    const value = /^\d+[A-Z]?$/u.test(rawValue) ? rawValue.replace(/^0+(?=\d)/u, '') : rawValue;
    return value === '' || value === '0' ? null : `${word} ${value}`;
  }
  const roleNum = POSITION_ROLE_NUMBER.exec(upper);
  if (roleNum?.[1] !== undefined) {
    return `POSITION ${roleNum[1]}`;
  }
  const bareNum = POSITION_BARE_NUMBER.exec(upper);
  if (bareNum?.[1] !== undefined) {
    return `POSITION ${bareNum[1]}`;
  }
  return null;
}

/** Earliest election year queried from the campaign summary (covers 6-year local board terms). */
export function waPdcSummaryMinYear(today: string): number {
  return Number(today.slice(0, 4)) - 6;
}

/** Builds a SoQL page URL for local candidate rows of `3h9x-7bvm`, selecting only non-PII fields. */
export function waPdcSummaryLocalCandidatesUrl(
  today: string,
  offset: number,
  limit = SOCRATA_PAGE_ROWS,
): string {
  const minYear = waPdcSummaryMinYear(today);
  return buildSoqlUrl(WA_PDC_SUMMARY, {
    $select: WA_PDC_SUMMARY_WINNER_SELECT.join(','),
    $where: `filer_type='CA' AND jurisdiction_type='Local' AND election_year >= ${yearLiteral(minYear)}`,
    $order: ':id',
    $limit: String(limit),
    $offset: String(offset),
  });
}

/** Non-PII public fields parsed from a local candidate row of `3h9x-7bvm`. */
export type WaPdcSummaryCandidate = {
  readonly id: string;
  readonly personId: string | null;
  readonly filerName: string;
  readonly office: string;
  readonly jurisdiction: string;
  readonly jurisdictionCode: string | null;
  readonly jurisdictionType: string | null;
  readonly position: string | null;
  readonly electionYear: number;
  readonly electionDate: string | null;
  readonly generalElectionStatus: string | null;
  readonly committeeStatus: string | null;
  readonly url: string | null;
  readonly updatedAt: string | null;
};

/** True when a `3h9x-7bvm` row reports a general-election win without a withdrawal status. */
export function waPdcSummaryWinnerStatus(
  generalElectionStatus: string | null,
  committeeStatus: string | null,
): boolean {
  if (generalElectionStatus === null || !/^won\b/iu.test(generalElectionStatus.trim())) {
    return false;
  }
  if (committeeStatus !== null && /\bwithdr/iu.test(committeeStatus)) {
    return false;
  }
  return true;
}

function summaryUrlField(row: Record<string, unknown>): string | null {
  const value = row['url'];
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
  }
  const nested = asRecord(value);
  if (nested !== null) {
    return text(nested, 'url');
  }
  return null;
}

/**
 * Parses `3h9x-7bvm` local candidate JSON rows keeping only the allow-listed public fields.
 * Contact, address, email, phone and treasurer columns are never read or retained.
 * Returns `null` when the payload is not an array or contains a non-object item.
 */
export function parseWaPdcSummaryLocalCandidates(rows: unknown): WaPdcSummaryCandidate[] | null {
  if (!Array.isArray(rows)) {
    return null;
  }
  const parsed: WaPdcSummaryCandidate[] = [];
  for (const raw of rows) {
    const row = asRecord(raw);
    if (row === null) {
      return null;
    }
    const id = text(row, 'id');
    const filerName = text(row, 'filer_name');
    const office = text(row, 'office');
    const jurisdiction = text(row, 'jurisdiction');
    const electionYear = yearOf(text(row, 'election_year'));
    if (
      id === null ||
      filerName === null ||
      office === null ||
      jurisdiction === null ||
      electionYear === null
    ) {
      continue;
    }
    parsed.push({
      id,
      personId: text(row, 'person_id'),
      filerName,
      office,
      jurisdiction,
      jurisdictionCode: text(row, 'jurisdiction_code'),
      jurisdictionType: text(row, 'jurisdiction_type'),
      position: text(row, 'position'),
      electionYear,
      electionDate: dateOf(text(row, 'election_date')),
      generalElectionStatus: text(row, 'general_election_status'),
      committeeStatus: text(row, 'candidate_committee_status'),
      url: summaryUrlField(row),
      updatedAt: dateOf(text(row, 'updated_at')),
    });
  }
  return parsed;
}

const CLASSES: Readonly<Record<string, ContributorCategory>> = {
  'Business|Organization': 'organisation',
  'Political Action Committee|Organization': 'organisation',
  'Union|Organization': 'organisation',
  'Other|Organization': 'organisation',
  '|Organization': 'organisation',
  'Business|': 'organisation',
  'Political Action Committee|': 'organisation',
  'Union|': 'organisation',
  'Other|': 'organisation',
  'Party|Organization': 'party_caucus',
  'Caucus|Organization': 'party_caucus',
  'Party|': 'party_caucus',
  'Caucus|': 'party_caucus',
  'Individual|Individual': 'individual',
  'Other|Individual': 'individual',
  'Low-cost Fundraiser|Individual': 'individual',
  'Anonymous|Individual': 'individual',
  'Individual|': 'individual',
  'Anonymous|': 'individual',
  '|Individual': 'individual',
  '|': 'individual',
  'Self|Individual': 'self',
  'Self|': 'self',
};

/**
 * The PDC's expenditure codes (form C4 schedule A, as the dataset spells them) and their purposes,
 * by code only: a code maps to an FEC disbursement category only where the category's own
 * description names what the code is; a code that fits several categories, or none, is listed as
 * `not_categorised`, so the purpose map may still place its row by its description. The dataset
 * files no code on a correction or a loan line; any code not listed here is an unknown code.
 */
export const WA_PURPOSE_CLASSES: Readonly<Record<string, SpendingPurpose>> = {
  'Accounting, legal, regulatory compliance, etc.': 'administrative',
  'Bank and payment processing charges': 'administrative',
  'Computers, printers, software, phones, etc.': 'administrative',
  'Filing fees': 'administrative',
  'Internet, phone & text charges': 'administrative',
  'Office supplies, furniture, staff food & beverages, etc.': 'administrative',
  'Rent, lease, mortgage, PO box rental': 'administrative',
  'Utilities, phone, and other overhead costs': 'administrative',
  'Voter signature/petition gathering costs': 'administrative',
  'Wages, salaries, benefits, payroll taxes': 'administrative',
  'Mileage reimbursement': 'travel',
  'Travel, accommodations, meals': 'travel',
  'Fundraising events and related costs': 'fundraising',
  'Billboard advertising': 'advertising',
  'Broadcast/cable TV advertising': 'advertising',
  'Digital advertising': 'advertising',
  'Newspaper/periodical advertising': 'advertising',
  'Other advertising': 'advertising',
  'Radio advertising': 'advertising',
  'Surveys, polling, research costs': 'polling',
  'Campaign merchandise/paraphernalia': 'materials',
  'Printing campaign signs': 'materials',
  'Printing literature, fliers, postcards, etc.': 'materials',
  'Transfer to new campaign': 'transfers',
  'Transfer to surplus funds account': 'transfers',
  'Loan payments': 'loan_repayments',
  'Contribution Refunds': 'refunds',
  'Monetary contributions to PAC or candidate': 'contributions',
  'Transfer to political party or legislative caucus committee': 'contributions',
  Charity: 'donations',
  'Disposal of surplus funds to charity': 'donations',
  'Design/graphic art, etc.': 'not_categorised',
  'Independent Expenditure': 'not_categorised',
  'Inkind contribution': 'not_categorised',
  Interest: 'not_categorised',
  'Management and consulting services': 'not_categorised',
  Other: 'not_categorised',
  "Payment for candidate's lost earnings": 'not_categorised',
  'Postage costs, mail permits, purchase of stamps': 'not_categorised',
  Robocalls: 'not_categorised',
  'Transfer to state general fund': 'not_categorised',
};

/** The local office a filer's office and jurisdiction texts name; null for any other office. */
export function waLocalOfficeOf(
  officeText: string | null,
  jurisdictionText: string | null,
): { officeTypeId: string; jurisdictionName: string; district: string | null } | null {
  if (officeText === null) {
    return null;
  }
  const office = officeText.trim().toUpperCase();
  const type = Object.hasOwn(WA_LOCAL_OFFICES, office) ? (WA_LOCAL_OFFICES[office] ?? null) : null;
  const jurisdictionName = waJurisdictionName(jurisdictionText);
  return type === null || jurisdictionName === null
    ? null
    : { officeTypeId: type, jurisdictionName, district: null };
}

/** True for an office text of a local office, covered by a type or not. */
function isLocalOffice(officeText: string | null): boolean {
  return officeText !== null && Object.hasOwn(WA_LOCAL_OFFICES, officeText.trim().toUpperCase());
}

export const waPdcProfile: StateAdapterProfile = {
  classes: CLASSES,
  tiers: ['chamber_district_family', 'office_full_name'],
  chamberOf(officeText) {
    return officeText === null ? null : (CHAMBERS[officeText.trim().toUpperCase()] ?? null);
  },
  statewideOfficeOf(officeText) {
    if (officeText === null) {
      return null;
    }
    const office = officeText.trim().toUpperCase();
    return Object.hasOwn(WA_STATEWIDE_OFFICES, office)
      ? (WA_STATEWIDE_OFFICES[office] ?? null)
      : null;
  },
  statewideOfficeKeyOf(officeText) {
    if (officeText === null) {
      return null;
    }
    const office = officeText.trim().toUpperCase();
    return Object.hasOwn(WA_STATEWIDE_OFFICE_KEYS, office)
      ? (WA_STATEWIDE_OFFICE_KEYS[office] ?? null)
      : null;
  },
  localOfficeOf: waLocalOfficeOf,
  termYears: null,
  duplicateRule: 'none',
  reportUrl(reportId) {
    if (reportId.startsWith(WA_PDC_SUMMARY_PREFIX)) {
      return null;
    }
    return reportId.startsWith(WA_PDC_C6_PREFIX)
      ? waPdcC6DocumentUrl(reportId)
      : waPdcReportUrl(reportId);
  },
  nameFormat: 'first_last',
  stateNameTokens: ['WASHINGTON', 'WASH', 'WA'],
  datasets: [CONTRIBUTIONS_DATASET, IE_DATASET, EXPENDITURES_DATASET, SUMMARY_DATASET],
  purposeClasses: WA_PURPOSE_CLASSES,
  // No payeeEntityClasses: the expenditure dataset files no payee entity type, so every payee
  // counts as an individual and none is named.
};

// ---------------------------------------------------------------------------------------------
// Pure helpers

/** `<base>?<params>`, every value encoded by URLSearchParams. */
export function buildSoqlUrl(base: string, params: Readonly<Record<string, string>>): string {
  return `${base}?${new URLSearchParams(params).toString()}`;
}

/** A SoQL list of committee ids, each checked first; a year enters a query only as an integer. */
function committeeList(ids: readonly string[]): string {
  for (const id of ids) {
    if (!COMMITTEE_ID.test(id)) {
      throw new WaPdcError('filer_id_invalid');
    }
  }
  return ids.map((id) => `'${id}'`).join(',');
}

/** The same list for a dataset whose committee id is a number column, unquoted. */
function committeeNumberList(ids: readonly string[]): string {
  committeeList(ids);
  return ids.join(',');
}

function yearLiteral(year: number): string {
  if (!Number.isInteger(year) || year < 1000 || year > 9999) {
    throw new WaPdcError('response_invalid', 'year');
  }
  return String(year);
}

function text(row: Record<string, unknown>, key: string): string | null {
  const value = row[key];
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return null;
}

function asRecord(row: unknown): Record<string, unknown> | null {
  return typeof row === 'object' && row !== null && !Array.isArray(row)
    ? (row as Record<string, unknown>)
    : null;
}

function yearOf(value: string | null): number | null {
  return value !== null && YEAR.test(value) ? Number.parseInt(value, 10) : null;
}

/** The first ten characters of a floating timestamp, when they are a real calendar date. */
function dateOf(value: string | null): string | null {
  if (value === null) {
    return null;
  }
  const head = value.slice(0, 10);
  const match = ISO_DATE.exec(head);
  if (match === null) {
    return null;
  }
  const month = Number.parseInt(match[2] ?? '', 10);
  const day = Number.parseInt(match[3] ?? '', 10);
  const year = Number.parseInt(match[1] ?? '', 10);
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return month >= 1 && month <= 12 && day >= 1 && day <= days ? head : null;
}

function reportOf(value: string | null): string | null {
  return value !== null && REPORT_NUMBER.test(value) ? value : null;
}

function centsOf(value: string | null): number | null {
  if (value === null) {
    return null;
  }
  try {
    return parseCents(value);
  } catch (error) {
    if (error instanceof AmountFormatError) {
      return null;
    }
    throw error;
  }
}

/** `<code>|<contributor_category>`, an empty part for a missing field. */
function classOf(row: Record<string, unknown>): string {
  return `${text(row, 'code') ?? ''}|${text(row, 'contributor_category') ?? ''}`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Report numbers compared as numbers: the longer is greater, then byte order. */
function reportOrder(a: string, b: string): number {
  return a.length === b.length ? byteOrder(a, b) : a.length - b.length;
}

function bump(counts: Record<string, number>, reason: string): void {
  counts[reason] = (counts[reason] ?? 0) + 1;
}

// ---------------------------------------------------------------------------------------------
// Parsers

type FilerGroup = {
  readonly filer: StateFiler;
  readonly pdcFilerId: string | null;
  readonly rowCount: number;
};

/** True when `a` is the group that names its committee: most rows, then the greater election year, then the name in byte order. */
function wins(a: FilerGroup, b: FilerGroup): boolean {
  if (a.rowCount !== b.rowCount) {
    return a.rowCount > b.rowCount;
  }
  const ya = a.filer.electionYear ?? 0;
  const yb = b.filer.electionYear ?? 0;
  if (ya !== yb) {
    return ya > yb;
  }
  return byteOrder(a.filer.candidateName, b.filer.candidateName) < 0;
}

/**
 * The filer groups as one filer per committee id; rows with no valid committee id, name or year are
 * dropped. A local campaign carries its jurisdiction as filed and the seat its position names; one
 * whose office no type covers, or whose jurisdiction is not filed, is not listed and is counted as
 * uncovered.
 */
export function parseFilerRows(rows: readonly unknown[]): {
  filers: StateFiler[];
  pdcIds: ReadonlyMap<
    string,
    { pdcFilerId: string; electionYear: number; officeGroup: WaOfficeGroup | null }
  >;
  variants: number;
  dropped: number;
  uncovered: number;
} {
  const best = new Map<string, FilerGroup>();
  let variants = 0;
  let dropped = 0;
  for (const raw of rows) {
    const row = asRecord(raw);
    const committeeId = row === null ? null : text(row, 'committee_id');
    const candidateName = row === null ? null : text(row, 'filer_name');
    const electionYear = row === null ? null : yearOf(text(row, 'election_year'));
    const rowCount = row === null ? null : text(row, 'row_count');
    if (
      row === null ||
      committeeId === null ||
      !COMMITTEE_ID.test(committeeId) ||
      candidateName === null ||
      electionYear === null
    ) {
      dropped += 1;
      continue;
    }
    const officeText = text(row, 'office');
    const local = isLocalOffice(officeText);
    const group: FilerGroup = {
      filer: {
        filerId: committeeId,
        officeText,
        district: local
          ? waPositionSeat(text(row, WA_POSITION_COLUMN))
          : text(row, 'legislative_district'),
        candidateName,
        electionYear,
        ...(local ? { jurisdictionText: text(row, 'jurisdiction') } : {}),
      },
      pdcFilerId: text(row, 'filer_id'),
      rowCount: rowCount !== null && /^[0-9]{1,12}$/u.test(rowCount) ? Number(rowCount) : 0,
    };
    const known = best.get(committeeId);
    if (known === undefined) {
      best.set(committeeId, group);
      continue;
    }
    variants += 1;
    if (wins(group, known)) {
      best.set(committeeId, group);
    }
  }
  let uncovered = 0;
  const ordered = [...best.values()]
    .filter((group) => {
      const { officeText, jurisdictionText } = group.filer;
      if (
        !isLocalOffice(officeText) ||
        waLocalOfficeOf(officeText, jurisdictionText ?? null) !== null
      ) {
        return true;
      }
      uncovered += 1;
      return false;
    })
    .sort((a, b) => byteOrder(a.filer.filerId, b.filer.filerId));
  const pdcIds = new Map<
    string,
    { pdcFilerId: string; electionYear: number; officeGroup: WaOfficeGroup | null }
  >();
  for (const group of ordered) {
    if (group.pdcFilerId !== null && group.filer.electionYear !== null) {
      pdcIds.set(group.filer.filerId, {
        pdcFilerId: group.pdcFilerId,
        electionYear: group.filer.electionYear,
        officeGroup: waOfficeGroupOf(group.filer.officeText),
      });
    }
  }
  return { filers: ordered.map((group) => group.filer), pdcIds, variants, dropped, uncovered };
}

/** What a parser needs to classify an individual inside it: the run's classifier and the text columns read. */
export type WaIndividualReader = {
  readonly classifier: StateClassifier;
  readonly text: WaTextColumns;
};

function defaultReader(): WaIndividualReader {
  return { classifier: unclassifiedStateClassifier(), text: NO_TEXT_COLUMNS };
}

/** True for a row the source marks as an organisation's; any other row never yields a name. */
function isOrganisationRow(row: Record<string, unknown>): boolean {
  return text(row, 'contributor_category') === 'Organization';
}

/**
 * An individual's or the candidate's own row as a part of a total: the name and ZIP code hashed,
 * the employer and occupation (where read) classified, every text dropped here.
 */
function individualPart(
  row: Record<string, unknown>,
  reader: WaIndividualReader,
  fields: {
    filerId: string;
    contributorClass: string;
    reportId: string;
    date: string;
    amountCents: number;
  },
): IndividualPart {
  const { classifier } = reader;
  const name = text(row, 'contributor_name');
  const contributor = name === null ? null : classifier.hash(name, text(row, 'contributor_zip'));
  const classified = CLASSES[fields.contributorClass] !== 'self';
  const category = classified
    ? classifier.classify(
        {
          kind: 'individual',
          employer: reader.text.employer === null ? null : text(row, reader.text.employer),
          occupation: reader.text.occupation === null ? null : text(row, reader.text.occupation),
        },
        contributor,
        fields.amountCents,
      )
    : NO_CATEGORY;
  return { ...fields, category, classified, contributor, counted: true };
}

/**
 * One page of the named query. Only the listed fields of a row are read; an organisation's row
 * yields its name and the classifier's proposal, an individual's row (possible only in a full-row
 * response) becomes a part of a total in memory and yields no name.
 */
export function parseContributionPage(
  rows: readonly unknown[],
  reader: WaIndividualReader = defaultReader(),
): {
  named: StateContributionRow[];
  individuals: IndividualPart[];
  dropped: Record<string, number>;
} {
  const named: StateContributionRow[] = [];
  const individuals: IndividualPart[] = [];
  const dropped: Record<string, number> = {};
  for (const raw of rows) {
    const row = asRecord(raw);
    const filerId = row === null ? null : text(row, 'committee_id');
    if (row === null || filerId === null || !COMMITTEE_ID.test(filerId)) {
      bump(dropped, 'row_invalid');
      continue;
    }
    const amountCents = centsOf(text(row, 'amount'));
    const date = dateOf(text(row, 'receipt_date'));
    const reportId = reportOf(text(row, 'report_number'));
    if (amountCents === null || date === null || reportId === null) {
      bump(dropped, 'row_invalid');
      continue;
    }
    const contributorClass = classOf(row);
    if (isOrganisationRow(row)) {
      const organisationName = safeOrganisationName(text(row, 'contributor_name'));
      named.push({
        filerId,
        reportId,
        date,
        amountCents,
        contributorClass,
        organisationName,
        industryKey: organisationProposal(reader.classifier, organisationName, amountCents),
        contributorsCapped: null,
      });
      continue;
    }
    individuals.push(
      individualPart(row, reader, { filerId, contributorClass, reportId, date, amountCents }),
    );
  }
  return { named, individuals, dropped };
}

/** A server sum: a decimal string with at most two decimals once trailing zeros are removed. */
function sumCents(value: string): number {
  const match = /^([+-]?\d+)(?:\.(\d*))?$/u.exec(value.trim());
  if (match === null) {
    throw new WaPdcError('amount_format');
  }
  const fraction = (match[2] ?? '').replace(/0+$/u, '');
  if (fraction.length > 2) {
    throw new WaPdcError('amount_format');
  }
  try {
    return parseCents(fraction === '' ? (match[1] ?? '') : `${match[1] ?? ''}.${fraction}`);
  } catch (error) {
    if (error instanceof AmountFormatError) {
      throw new WaPdcError('amount_format');
    }
    throw error;
  }
}

/**
 * The individuals' server sums, one part per contributor group: the name and ZIP code hashed, the
 * employer and occupation (where read) classified, and nothing of them kept. Three decimals throw
 * amount_format.
 */
export function parseIndividualSums(
  rows: readonly unknown[],
  reader: WaIndividualReader = defaultReader(),
): {
  parts: IndividualPart[];
  dropped: Record<string, number>;
} {
  const parts: IndividualPart[] = [];
  const dropped: Record<string, number> = {};
  for (const raw of rows) {
    const row = asRecord(raw);
    const filerId = row === null ? null : text(row, 'committee_id');
    const sum = row === null ? null : text(row, 'amount_sum');
    if (row === null || filerId === null || !COMMITTEE_ID.test(filerId) || sum === null) {
      bump(dropped, 'row_invalid');
      continue;
    }
    const amountCents = sumCents(sum);
    const date = dateOf(text(row, 'last_date'));
    const reportId = reportOf(text(row, 'last_report'));
    if (date === null || reportId === null) {
      bump(dropped, 'row_invalid');
      continue;
    }
    parts.push(
      individualPart(row, reader, {
        filerId,
        reportId,
        date,
        amountCents,
        contributorClass: classOf(row),
      }),
    );
  }
  return { parts, dropped };
}

const IE_TYPES: ReadonlySet<string> = new Set([
  'Independent Expenditure',
  'Independent Expenditure Ad',
  'Electioneering Communication',
]);

const POSITIONS: Readonly<Record<string, StateSpendingRow['position']>> = {
  For: 'support',
  Against: 'oppose',
};

/** The spending rows with their campaign, the sponsor's position and the attributed amount. */
export function parseSpendingRows(
  rows: readonly unknown[],
  campaignOf: (row: {
    committeeId: string | null;
    pdcFilerId: string | null;
    electionYear: number;
    officeType?: string | null;
  }) => string | null,
): { spending: StateSpendingRow[]; dropped: Record<string, number> } {
  const spending: StateSpendingRow[] = [];
  const dropped: Record<string, number> = {};
  for (const raw of rows) {
    const row = asRecord(raw);
    const electionYear = row === null ? null : yearOf(text(row, 'election_year'));
    if (row === null || electionYear === null) {
      bump(dropped, 'row_invalid');
      continue;
    }
    const reportType = text(row, 'report_type');
    if (reportType === null || !IE_TYPES.has(reportType)) {
      bump(dropped, 'ie_type_other');
      continue;
    }
    const filerId = campaignOf({
      committeeId: text(row, 'candidate_committee_id'),
      pdcFilerId: text(row, 'candidate_filer_id'),
      electionYear,
      officeType: text(row, 'candidate_office_type'),
    });
    if (filerId === null) {
      bump(dropped, 'ie_unjoined');
      continue;
    }
    const forOrAgainst = text(row, 'for_or_against');
    const position = forOrAgainst === null ? undefined : POSITIONS[forOrAgainst];
    if (position === undefined) {
      bump(dropped, 'ie_position_unknown');
      continue;
    }
    const portion = text(row, 'portion_of_amount');
    if (portion === null) {
      bump(dropped, 'ie_amount_missing');
      continue;
    }
    const amountCents = centsOf(portion);
    const reportId = reportOf(text(row, 'report_number'));
    const reportDate = text(row, 'report_date');
    const date = dateOf(reportDate);
    if (amountCents === null || reportId === null || (reportDate !== null && date === null)) {
      bump(dropped, 'row_invalid');
      continue;
    }
    const sponsor = text(row, 'sponsor_name');
    if (sponsor === null) {
      bump(dropped, 'ie_sponsor_missing');
      continue;
    }
    spending.push({
      filerId,
      sponsor,
      position,
      amountCents,
      reportId: `${WA_PDC_C6_PREFIX}${reportId}`,
      date,
    });
  }
  return { spending, dropped };
}

/**
 * The campaign of a spending row: its candidate committee id when the row has one, otherwise the
 * one committee whose PDC filer id, election year and (when both carry one) office group equal
 * the row's; none, or two, is null.
 */
export function spendingCampaignOf(
  pdcIds: ReadonlyMap<
    string,
    { pdcFilerId: string; electionYear: number; officeGroup?: WaOfficeGroup | null }
  >,
): (row: {
  committeeId: string | null;
  pdcFilerId: string | null;
  electionYear: number;
  officeType?: string | null;
}) => string | null {
  const byFiler = new Map<string, { committeeId: string; officeGroup: WaOfficeGroup | null }[]>();
  for (const [committeeId, { pdcFilerId, electionYear, officeGroup = null }] of pdcIds) {
    const key = `${pdcFilerId}|${String(electionYear)}`;
    const list = byFiler.get(key);
    if (list === undefined) {
      byFiler.set(key, [{ committeeId, officeGroup }]);
    } else {
      list.push({ committeeId, officeGroup });
    }
  }
  return (row) => {
    if (row.committeeId !== null) {
      return COMMITTEE_ID.test(row.committeeId) ? row.committeeId : null;
    }
    if (row.pdcFilerId === null) {
      return null;
    }
    const candidates = byFiler.get(`${row.pdcFilerId}|${String(row.electionYear)}`) ?? [];
    const wantGroup = row.officeType?.trim().toUpperCase() ?? null;
    const found =
      wantGroup === null || wantGroup === ''
        ? candidates
        : candidates.filter(
            (candidate) =>
              candidate.officeGroup === null || candidate.officeGroup.toUpperCase() === wantGroup,
          );
    return found.length === 1 ? (found[0]?.committeeId ?? null) : null;
  };
}

/** The value the expenditure dataset files for a row that is one itemised expenditure. */
const ITEMISED = 'Itemized';
/** The origin of the dataset's non-itemised rows (schedule A's expenditures at or under the limit). */
const NOT_ITEMISED_ORIGIN = 'A/LE50';

/**
 * The recipient name the PDC files on a row that totals a period's small expenditures ("EXPENSES
 * OF $200 OR LESS", $50 before April 2023). Such a row is no itemised expenditure even where the
 * dataset flags it `Itemized` under origin A/GT50, as some filings carry it.
 */
export const WA_NOT_ITEMISED_LABEL = /^EXPENSES OF \$[0-9,]+(\.[0-9]{2})? OR LESS$/iu;

/** True for a row that totals small expenditures rather than itemising one. */
function notItemised(row: Record<string, unknown>): boolean {
  return (
    text(row, 'itemized_or_non_itemized') !== ITEMISED ||
    text(row, 'origin') === NOT_ITEMISED_ORIGIN ||
    WA_NOT_ITEMISED_LABEL.test(text(row, 'recipient_name') ?? '')
  );
}

/**
 * One page of the expenditure query as the run's rows. Only itemised rows are kept: a row that
 * totals a period's small payments (flagged non-itemised, of origin A/LE50, or carrying the PDC's
 * small-expenses label as its recipient) is the part a summary holds without itemised detail, and
 * is counted. A row whose date or amount the source gives in no readable form is still yielded (as
 * an empty date or a NaN amount), so the run withholds its filer's second source rather than compare
 * a total with rows that are missing (D-944). The recipient's name and ZIP code go to the run's
 * in-memory count only; the dataset files no payee entity type. Each row (origin and id) once.
 */
export function parseExpenditurePage(
  rows: readonly unknown[],
  seen: Set<string> = new Set(),
): { expenditures: StateExpenditureRow[]; dropped: Record<string, number> } {
  const expenditures: StateExpenditureRow[] = [];
  const dropped: Record<string, number> = {};
  for (const raw of rows) {
    const row = asRecord(raw);
    const filerId = row === null ? null : text(row, 'committee_id');
    const reportId = row === null ? null : reportOf(text(row, 'report_number'));
    const id = row === null ? null : text(row, 'id');
    if (
      row === null ||
      filerId === null ||
      !COMMITTEE_ID.test(filerId) ||
      reportId === null ||
      id === null
    ) {
      bump(dropped, 'row_invalid');
      continue;
    }
    if (notItemised(row)) {
      bump(dropped, 'expenditure_not_itemised');
      continue;
    }
    const key = `${text(row, 'origin') ?? ''}|${id}`;
    if (seen.has(key)) {
      bump(dropped, 'expenditure_repeated');
      continue;
    }
    seen.add(key);
    const amountCents = centsOf(text(row, 'amount'));
    const date = dateOf(text(row, 'expenditure_date'));
    if (amountCents === null || date === null) {
      bump(dropped, 'expenditure_unreadable');
    }
    expenditures.push({
      filerId,
      reportId,
      date: date ?? '',
      amountCents: amountCents ?? Number.NaN,
      purposeCode: text(row, 'code'),
      purposeText: text(row, 'description'),
      payeeName: text(row, 'recipient_name'),
      payeeEntityCode: null,
      payeeZip: text(row, 'recipient_zip'),
    });
  }
  return { expenditures, dropped };
}

/** The summary's filing type whose financial fields the PDC computes from electronic reports. */
const ELECTRONIC = 'Electronic';

/**
 * The campaign summaries as expenditure totals, one per campaign: its `expenditures_amount`, the
 * PDC's sum of every expenditure the campaign reported, as of the summary's `updated_at`. Only an
 * electronic filer's summary is a total: a paper filer's is empty and a mixed filer's is, in the
 * PDC's description, potentially incorrect. A campaign with no total, or with two summary rows in
 * one year, has none. An unreadable amount or date is yielded as NaN or an empty date, so the run
 * stores no second source for the campaign.
 */
export function parseSummaryRows(rows: readonly unknown[]): {
  totals: StateExpenditureTotal[];
  dropped: Record<string, number>;
} {
  const byCommittee = new Map<string, StateExpenditureTotal[]>();
  const dropped: Record<string, number> = {};
  for (const raw of rows) {
    const row = asRecord(raw);
    const filerId = row === null ? null : text(row, 'committee_id');
    const id = row === null ? null : text(row, 'id');
    if (row === null || filerId === null || !COMMITTEE_ID.test(filerId) || id === null) {
      bump(dropped, 'row_invalid');
      continue;
    }
    if (text(row, 'filing_type') !== ELECTRONIC) {
      bump(dropped, 'summary_not_electronic');
      continue;
    }
    const amount = text(row, 'expenditures_amount');
    if (amount === null) {
      bump(dropped, 'summary_total_missing');
      continue;
    }
    const totalCents = centsOf(amount);
    const periodTo = dateOf(text(row, 'updated_at'));
    if (totalCents === null || periodTo === null) {
      bump(dropped, 'summary_unreadable');
    }
    const list = byCommittee.get(filerId) ?? [];
    list.push({
      filerId,
      reportId: `${WA_PDC_SUMMARY_PREFIX}${id}`,
      periodTo: periodTo ?? '',
      totalCents: totalCents ?? Number.NaN,
    });
    byCommittee.set(filerId, list);
  }
  const totals: StateExpenditureTotal[] = [];
  for (const filerId of [...byCommittee.keys()].sort(byteOrder)) {
    const list = byCommittee.get(filerId) ?? [];
    if (list.length !== 1) {
      dropped['summary_ambiguous'] = (dropped['summary_ambiguous'] ?? 0) + list.length;
      continue;
    }
    totals.push(...list);
  }
  return { totals, dropped };
}

/** Parsed summary lines from a WA PDC C-4 report's `metadata` JSON (no float arithmetic). */
export type WaC4MetadataSums = {
  readonly previousReceiptsCents: number | null;
  readonly periodReceiptsCents: number | null;
  readonly campaignReceiptsCents: number | null;
  readonly previousExpendituresCents: number | null;
  readonly periodExpendituresCents: number | null;
  readonly campaignExpensesCents: number | null;
  readonly cashOnHandCents: number | null;
  readonly liabilitiesCents: number | null;
};

function c4LineAmount(section: Record<string, unknown> | null, key: string): number | null {
  if (section === null) return null;
  const entry = asRecord(section[key]);
  if (entry === null) return null;
  const raw = entry['amount'];
  if (typeof raw !== 'string') return null;
  return centsOf(raw);
}

/**
 * Parses a WA PDC C-4 report's `metadata` JSON without letting amounts pass through floats,
 * returning the period and campaign-cumulative receipt, expenditure, cash-on-hand and liability
 * lines (DN-230, DN-232).
 */
export function parseWaC4Metadata(metadataText: string): WaC4MetadataSums | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(
      metadataText,
      (_key: string, value: unknown, context?: { source?: string }) =>
        typeof value === 'number' ? (context?.source ?? null) : value,
    );
  } catch {
    return null;
  }
  const sums = asRecord(asRecord(parsed)?.['sums']);
  if (sums === null) return null;
  const receipts = asRecord(sums['receipts']);
  const expenditures = asRecord(sums['expenditures']);
  const cashSummary = asRecord(sums['cash_summary']);

  const prevReceipts = c4LineAmount(receipts, 'previous_receipts');
  const totalReceipts = c4LineAmount(receipts, 'total_receipts');
  const receiptAdj = c4LineAmount(receipts, 'receipt_adjustments') ?? 0;
  const campaignReceipts = c4LineAmount(receipts, 'campaign_receipts');

  const prevExp = c4LineAmount(expenditures, 'previous_expenditures');
  const totalExp = c4LineAmount(expenditures, 'total_expenditures');
  const expAdj = c4LineAmount(expenditures, 'expense_adjustments') ?? 0;
  const campaignExp = c4LineAmount(expenditures, 'campaign_expenses');

  const cashOnHand = c4LineAmount(cashSummary, 'cash_on_hand');
  const liabilities = c4LineAmount(cashSummary, 'liabilities');

  return {
    previousReceiptsCents: prevReceipts,
    periodReceiptsCents: totalReceipts === null ? null : totalReceipts + receiptAdj,
    campaignReceiptsCents: campaignReceipts,
    previousExpendituresCents: prevExp,
    periodExpendituresCents: totalExp === null ? null : totalExp + expAdj,
    campaignExpensesCents: campaignExp,
    cashOnHandCents: cashOnHand,
    liabilitiesCents: liabilities !== null && liabilities >= 0 ? liabilities : null,
  };
}

/**
 * Parses filed C-4 rows from `7qr9-q2c9` (DN-230, DN-232) instead of mismatched summary table
 * `3h9x-7bvm`. Drops reports superseded by an amendment (`amended_by_report` set or named by
 * another row's `amends_report`), selects the newest non-superseded C-4 per committee with the
 * campaign's earliest `report_from`, and verifies both the campaign cumulative identity
 * (`campaign_receipts - campaign_expenses === cash_on_hand`) and period identity
 * (`(prev_receipts - prev_expenses) + period_receipts - period_expenses === cash_on_hand`).
 * Loans and carry-forward balances stand inside `campaign_receipts` (`loansIncludedInRaised: true`,
 * `carryForwardIncludedInRaised: true`). Any imbalanced report is held.
 */
export function parseWaC4FiledReports(
  rows: readonly unknown[],
  opts: { readonly filerIds?: readonly string[]; readonly today?: string } = {},
): {
  readonly raw: StateFiledReport[];
  readonly reports: StateFiledReport[];
  readonly held: HeldFiledReport[];
  readonly superseded: number;
} {
  const wanted = opts.filerIds === undefined ? null : new Set(opts.filerIds);
  const amendedReportNumbers = new Set<string>();
  const parsedRows: Array<{
    readonly reportNumber: string;
    readonly amendsReport: string | null;
    readonly amendedByReport: string | null;
    readonly filerId: string;
    readonly reportFrom: string;
    readonly reportThrough: string;
    readonly receiptDate: string;
    readonly sums: WaC4MetadataSums;
  }> = [];

  for (const rawRow of rows) {
    const row = asRecord(rawRow);
    if (row === null) continue;
    if (text(row, 'origin') !== 'C4' || text(row, 'type') !== 'Candidate') continue;
    const reportNumber = text(row, 'report_number');
    const committeeId = text(row, 'committee_id');
    const filerId = committeeId ?? text(row, 'filer_id');
    if (reportNumber === null || !REPORT_NUMBER.test(reportNumber) || filerId === null) continue;
    if (wanted !== null && !wanted.has(filerId)) continue;
    const amendsReport = text(row, 'amends_report');
    const amendedByReport = text(row, 'amended_by_report');
    if (amendsReport !== null && REPORT_NUMBER.test(amendsReport)) {
      amendedReportNumbers.add(amendsReport);
    }
    const reportThrough = dateOf(text(row, 'report_through'));
    if (reportThrough === null) continue;
    if (opts.today !== undefined && reportThrough > opts.today) continue;
    const reportFromRaw = dateOf(text(row, 'report_from'));
    const reportFrom =
      reportFromRaw !== null && reportFromRaw <= reportThrough ? reportFromRaw : reportThrough;
    const receiptDate = dateOf(text(row, 'receipt_date')) ?? reportThrough;
    const metadataText = text(row, 'metadata');
    if (metadataText === null) continue;
    const sums = parseWaC4Metadata(metadataText);
    if (sums === null) continue;
    parsedRows.push({
      reportNumber,
      amendsReport,
      amendedByReport,
      filerId,
      reportFrom,
      reportThrough,
      receiptDate,
      sums,
    });
  }

  let preSuperseded = 0;
  const byFiler = new Map<string, typeof parsedRows>();
  for (const item of parsedRows) {
    if (
      (item.amendedByReport !== null && item.amendedByReport !== '') ||
      amendedReportNumbers.has(item.reportNumber)
    ) {
      preSuperseded += 1;
      continue;
    }
    const list = byFiler.get(item.filerId) ?? [];
    list.push(item);
    byFiler.set(item.filerId, list);
  }

  const raw: StateFiledReport[] = [];
  const periodHeld: HeldFiledReport[] = [];
  for (const filerId of [...byFiler.keys()].sort(byteOrder)) {
    const list = byFiler.get(filerId) ?? [];
    if (list.length === 0) continue;
    let earliestFrom = list[0]?.reportFrom ?? '';
    let newest = list[0];
    for (const item of list) {
      if (item.reportFrom < earliestFrom) earliestFrom = item.reportFrom;
      if (newest === undefined) {
        newest = item;
        continue;
      }
      if (
        item.reportThrough > newest.reportThrough ||
        (item.reportThrough === newest.reportThrough &&
          (item.receiptDate > newest.receiptDate ||
            (item.receiptDate === newest.receiptDate &&
              Number(item.reportNumber) > Number(newest.reportNumber))))
      ) {
        newest = item;
      }
    }
    if (newest === undefined) continue;
    const { sums } = newest;
    if (sums.campaignReceiptsCents === null || sums.campaignExpensesCents === null) continue;

    const report: StateFiledReport = {
      filerId,
      reportId: newest.reportNumber,
      amendsReportId: newest.amendsReport,
      isAmendment: newest.amendsReport !== null,
      reportName: 'C4',
      periodFrom: earliestFrom,
      periodTo: newest.reportThrough,
      reportDate: newest.receiptDate,
      openingCashCents: 0,
      raisedCents: sums.campaignReceiptsCents,
      spentCents: sums.campaignExpensesCents,
      closingCashCents: sums.cashOnHandCents,
      debtsCents: sums.liabilitiesCents,
      loansIncludedInRaised: true,
      carryForwardIncludedInRaised: true,
      sourceUrl: waPdcReportUrl(newest.reportNumber),
    };

    // Also verify the newest C-4 report's own period arithmetic if period lines are present.
    if (
      sums.previousReceiptsCents !== null &&
      sums.previousExpendituresCents !== null &&
      sums.periodReceiptsCents !== null &&
      sums.periodExpendituresCents !== null &&
      sums.cashOnHandCents !== null
    ) {
      const periodOpening = sums.previousReceiptsCents - sums.previousExpendituresCents;
      const expectedPeriodClosing =
        periodOpening + sums.periodReceiptsCents - sums.periodExpendituresCents;
      if (expectedPeriodClosing !== sums.cashOnHandCents) {
        periodHeld.push({
          report,
          reason: 'imbalanced_four_figures',
          expectedClosingCents: expectedPeriodClosing,
          actualClosingCents: sums.cashOnHandCents,
          diffCents: sums.cashOnHandCents - expectedPeriodClosing,
        });
        continue;
      }
    }

    raw.push(report);
  }

  const validated = validateFiledReports(raw);
  return {
    raw: [...raw, ...periodHeld.map((h) => h.report)],
    reports: validated.valid,
    held: [...periodHeld, ...validated.held],
    superseded: preSuperseded + validated.superseded,
  };
}

/**
 * Parses Washington PDC `mini reporting` candidate marks from `3h9x-7bvm` summary rows (DN-231).
 * Mini-reporting candidates declare under WAC 390-16-105 ($7,000 limit) and need not file full
 * C-4 reports. Emits structured per-person marks with source URL and date.
 */
export function parseWaMiniReportingMarks(
  rows: readonly unknown[],
  opts: { readonly asOfDate: string } = { asOfDate: '' },
): {
  readonly marks: StateNoReportRegisterMark[];
  readonly held: HeldNoReportMark[];
  readonly fullReporting: number;
} {
  const marks: StateNoReportRegisterMark[] = [];
  const held: HeldNoReportMark[] = [];
  let fullReporting = 0;

  for (const rawRow of rows) {
    const row = asRecord(rawRow);
    if (row === null) continue;
    const filerType = text(row, 'filer_type');
    const type = text(row, 'type');
    if (
      (filerType !== null && filerType !== 'CA') ||
      (filerType === null && type !== null && type !== 'Candidate')
    ) {
      continue;
    }
    const option =
      text(row, 'reporting_option') ?? text(row, 'filing_option') ?? text(row, 'mini_reporting');
    if (option === null) continue;
    if (!/\bmini\b/iu.test(option)) {
      fullReporting += 1;
      continue;
    }
    const candidateName = text(row, 'filer_name');
    const yearText = text(row, 'election_year');
    if (candidateName === null || yearText === null || !YEAR.test(yearText)) continue;
    const committeeId = text(row, 'committee_id');
    const filerId = committeeId ?? text(row, 'filer_id');
    const markDate =
      dateOf(text(row, 'updated_at')) ?? dateOf(text(row, 'registration_date')) ?? opts.asOfDate;
    const sourceUrl =
      committeeId !== null && COMMITTEE_ID.test(committeeId)
        ? `https://www.pdc.wa.gov/political-disclosure-reporting-data/browse-search-data/candidates/${encodeURIComponent(committeeId)}`
        : WA_PDC_SUMMARY_SOURCE_PAGE;
    const mark: StateNoReportRegisterMark = {
      state: 'WA',
      kind: 'wa_pdc_mini_reporting',
      filerId,
      candidateName,
      officeText: text(row, 'office'),
      district: text(row, 'legislative_district') ?? text(row, 'jurisdiction'),
      cycle: Number.parseInt(yearText, 10),
      reason: 'declared_under',
      thresholdCents: WA_MINI_REPORTING_THRESHOLD_CENTS,
      sourceUrl,
      markDate,
      printedMark: option,
      precedence: 'person_register',
    };
    const verdict = validateNoReportMark(mark);
    if (verdict.ok) {
      marks.push(verdict.mark);
    } else {
      held.push(verdict.held);
    }
  }
  return { marks, held, fullReporting };
}

// ---------------------------------------------------------------------------------------------
// Fetching

/** The UTC date of an HTTP date header; null when absent or unreadable. */
function headerDate(value: string | null): string | null {
  if (value === null) {
    return null;
  }
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : at.toISOString().slice(0, 10);
}

async function readCapped(body: Readable): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of body) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    bytes += buffer.length;
    if (bytes > WA_RESPONSE_MAX_BYTES) {
      body.destroy();
      return null;
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

function refused(result: Exclude<StreamResult, { kind: 'streamed' }>): WaPdcError {
  const why =
    result.kind === 'disallowed'
      ? result.reason
      : result.kind === 'error'
        ? result.reason
        : result.kind;
  return new WaPdcError(
    result.kind === 'error' && result.reason === 'too_large'
      ? 'response_too_large'
      : 'request_failed',
    why,
  );
}

/** Streams one request and parses its JSON; nothing is cached or written. */
export async function streamJson(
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
    }
    return 'done';
  });
  if (got.tooLarge) {
    throw new WaPdcError('response_too_large');
  }
  if (result.kind !== 'streamed') {
    throw refused(result);
  }
  if (result.status < 200 || result.status > 299) {
    throw new WaPdcError('request_failed', `status ${String(result.status)}`);
  }
  if (got.bad || got.json === undefined) {
    throw new WaPdcError('response_invalid', 'not JSON');
  }
  return { json: got.json, lastModified: got.lastModified };
}

/** The recorded `fields` list of a dataset, or null when its entry has none. */
export type RecordedFields = Readonly<Record<string, readonly string[] | null>>;

async function recordedFieldsFromRegister(): Promise<RecordedFields> {
  const sources = await loadSources();
  const out: Record<string, readonly string[] | null> = {};
  for (const id of SOURCE_IDS) {
    out[id] = sources.find((entry) => entry.id === id)?.fields ?? null;
  }
  return out;
}

export type WaPdcAdapterOptions = {
  /** The `fields` lists of data/sources.yaml; read from the register when absent. */
  readonly recordedFields?: () => Promise<RecordedFields>;
  /** The run's classifier pass; one that classifies nothing when absent. */
  readonly classifier?: StateClassifier;
};

type WaPdcAdapter = StateMoneyAdapter & {
  report(): AdapterReport;
  spending(ctx: RunContext, window: StateWindow): AsyncIterable<StateSpendingRow>;
  expenditures(ctx: RunContext, window: StateWindow): AsyncIterable<StateExpenditureRow>;
  expenditureTotals(ctx: RunContext, window: StateWindow): AsyncIterable<StateExpenditureTotal>;
};

/** One fresh `wa-pdc` adapter: it remembers its field check, its filers and its counts. */
export function createWaPdcAdapter(options: WaPdcAdapterOptions = {}): WaPdcAdapter {
  const loadFields = options.recordedFields ?? recordedFieldsFromRegister;
  const classifier = options.classifier ?? unclassifiedStateClassifier();
  const tally = new CategoryCentsTally();
  let textColumns: WaTextColumns = NO_TEXT_COLUMNS;
  let positionColumn: string | null = null;
  let fieldsChecked: Promise<void> | null = null;
  let expenditureFieldsChecked: Promise<void> | null = null;
  let pdcIds: ReadonlyMap<
    string,
    { pdcFilerId: string; electionYear: number; officeGroup: WaOfficeGroup | null }
  > | null = null;
  let today: string | null = null;
  const editions: Record<string, string | null | undefined> = {};
  const dropped: Record<string, number> = {};
  let rowsRead = 0;
  let requests = 0;

  const addDropped = (counts: Readonly<Record<string, number>>): void => {
    for (const [reason, count] of Object.entries(counts)) {
      dropped[reason] = (dropped[reason] ?? 0) + count;
    }
  };

  const request = async (ctx: RunContext, url: string, dataset: string | null) => {
    today = ctx.today;
    requests += 1;
    const answer = await streamJson(ctx, url);
    if (dataset !== null && editions[dataset] === undefined) {
      editions[dataset] = headerDate(answer.lastModified);
    }
    return answer.json;
  };

  /**
   * 08's field check of one dataset: every column named is in the metadata and in the recorded
   * field list. Returns the metadata's columns and the recorded list.
   */
  const checkDataset = async (
    ctx: RunContext,
    recorded: RecordedFields,
    datasetId: WaDatasetId,
    dataset: string,
  ): Promise<{ present: ReadonlySet<string>; listed: readonly string[] | null }> => {
    const json = asRecord(await request(ctx, WA_PDC_METADATA(datasetId), null));
    const columns = json?.['columns'];
    if (!Array.isArray(columns)) {
      throw new WaPdcError('response_invalid', `${datasetId} metadata`);
    }
    const present = new Set(
      columns
        .map((column) => asRecord(column)?.['fieldName'])
        .filter((name): name is string => typeof name === 'string'),
    );
    const listed = recorded[dataset] ?? null;
    if (listed === null) {
      dropped['fields_unrecorded'] = (dropped['fields_unrecorded'] ?? 0) + 1;
    }
    const listedSet = listed === null ? null : new Set(listed);
    for (const column of WA_PDC_COLUMNS[datasetId]) {
      if (!present.has(column) || (listedSet !== null && !listedSet.has(column))) {
        throw new DatasetFieldsChanged(datasetId, column);
      }
    }
    return { present, listed };
  };

  /** The field check of the contribution and spending datasets, before their first query. */
  const checkFields = async (ctx: RunContext): Promise<void> => {
    const recorded = await loadFields();
    for (const [datasetId, dataset] of [
      [CONTRIBUTIONS_ID, CONTRIBUTIONS_DATASET],
      [IE_ID, IE_DATASET],
    ] as const) {
      const { present, listed } = await checkDataset(ctx, recorded, datasetId, dataset);
      if (datasetId === CONTRIBUTIONS_ID) {
        const readable = (column: string): string | null =>
          textColumnReadable(column, present, listed) ? column : null;
        textColumns = {
          employer: readable(WA_TEXT_COLUMNS.employer),
          occupation: readable(WA_TEXT_COLUMNS.occupation),
        };
        positionColumn = readable(WA_POSITION_COLUMN);
        ctx.log.info('wa_pdc.text_columns', {
          employer: textColumns.employer !== null,
          occupation: textColumns.occupation !== null,
          position: positionColumn !== null,
        });
      }
    }
  };

  const ensureFields = (ctx: RunContext): Promise<void> => {
    fieldsChecked ??= checkFields(ctx);
    return fieldsChecked;
  };

  /** The field check of the expenditure and summary datasets, before their first query. */
  const ensureExpenditureFields = (ctx: RunContext): Promise<void> => {
    expenditureFieldsChecked ??= (async () => {
      const recorded = await loadFields();
      await checkDataset(ctx, recorded, EXPENDITURES_ID, EXPENDITURES_DATASET);
      await checkDataset(ctx, recorded, SUMMARY_ID, SUMMARY_DATASET);
    })();
    return expenditureFieldsChecked;
  };

  /** Every page of a query: a page of exactly SOCRATA_PAGE_ROWS rows asks for the next. */
  async function* pages(
    ctx: RunContext,
    base: string,
    params: Readonly<Record<string, string>>,
    dataset: string,
  ): AsyncIterable<unknown[]> {
    for (let offset = 0; ; offset += SOCRATA_PAGE_ROWS) {
      const json = await request(
        ctx,
        buildSoqlUrl(base, {
          ...params,
          $limit: String(SOCRATA_PAGE_ROWS),
          $offset: String(offset),
        }),
        dataset,
      );
      if (!Array.isArray(json)) {
        throw new WaPdcError('response_invalid', 'not a row set');
      }
      rowsRead += json.length;
      yield json;
      if (json.length < SOCRATA_PAGE_ROWS) {
        return;
      }
    }
  }

  /**
   * Every legislative, statewide and local campaign since the state money floor (D-1024), each its
   * own committee and window. data.wa.gov keeps a rolling ten years, so the oldest years leave it as
   * it rolls. A mini-reporting campaign files no contribution rows, so it has no filer.
   */
  const readFilers = async (ctx: RunContext): Promise<StateFiler[]> => {
    await ensureFields(ctx);
    const rows: unknown[] = [];
    for (const offices of WA_FILER_OFFICE_GROUPS) {
      for await (const page of pages(
        ctx,
        WA_PDC_CONTRIBUTIONS,
        {
          $select: FILER_SELECT.join(','),
          $where: waFilerWhere(offices),
          $group: FILER_GROUP,
          $order: 'committee_id,filer_name',
        },
        CONTRIBUTIONS_DATASET,
      )) {
        for (const row of page) rows.push(row);
      }
    }
    const localGroup = localFilerGroup(positionColumn);
    for (const offices of WA_LOCAL_FILER_OFFICE_GROUPS) {
      for await (const page of pages(
        ctx,
        WA_PDC_CONTRIBUTIONS,
        {
          $select: localFilerSelect(positionColumn).join(','),
          $where: waLocalFilerWhere(offices),
          $group: localGroup.join(','),
          $order: 'committee_id,filer_name',
        },
        CONTRIBUTIONS_DATASET,
      )) {
        for (const row of page) rows.push(row);
      }
    }
    const parsed = parseFilerRows(rows);
    if (parsed.dropped > 0) {
      dropped['filer_invalid'] = (dropped['filer_invalid'] ?? 0) + parsed.dropped;
    }
    if (parsed.uncovered > 0) {
      dropped['local_office_uncovered'] =
        (dropped['local_office_uncovered'] ?? 0) + parsed.uncovered;
    }
    ctx.log.info('wa_pdc.filers', {
      filers: parsed.filers.length,
      local: parsed.filers.filter((filer) => filer.jurisdictionText !== undefined).length,
      variants: parsed.variants,
      dropped: parsed.dropped,
      uncovered: parsed.uncovered,
    });
    pdcIds = parsed.pdcIds;
    return parsed.filers;
  };

  const latestCampaign = (window: StateWindow): void => {
    if (window.rule !== 'latest_campaign') {
      throw new WaPdcError('window_rule_unsupported');
    }
  };

  const adapter: WaPdcAdapter = {
    id: 'wa-pdc',
    state: 'WA',

    async *filers(ctx) {
      yield* await readFilers(ctx);
    },

    async *contributions(ctx, window) {
      latestCampaign(window);
      await ensureFields(ctx);
      const cycle = yearLiteral(window.cycle);
      for (let at = 0; at < window.filerIds.length; at += FILER_ID_CHUNK) {
        const ids = committeeList(window.filerIds.slice(at, at + FILER_ID_CHUNK));
        const reader: WaIndividualReader = { classifier, text: textColumns };
        const named: StateContributionRow[] = [];
        const sums = new IndividualSums(tally, reportOrder);
        for await (const page of pages(
          ctx,
          WA_PDC_CONTRIBUTIONS,
          {
            $select: ORG_SELECT.join(','),
            $where: `election_year=${cycle} AND committee_id in(${ids}) AND contributor_category='Organization'`,
            $order: 'id',
          },
          CONTRIBUTIONS_DATASET,
        )) {
          const parsed = parseContributionPage(page, reader);
          addDropped(parsed.dropped);
          for (const row of parsed.named) named.push(row);
          for (const part of parsed.individuals) sums.add(part);
        }
        const group = sumGroupColumns(textColumns);
        for await (const page of pages(
          ctx,
          WA_PDC_CONTRIBUTIONS,
          {
            $select: sumSelect(textColumns).join(','),
            $where: `election_year=${cycle} AND committee_id in(${ids}) AND (contributor_category='Individual' OR contributor_category IS NULL)`,
            $group: group.join(','),
            $order: group.join(','),
          },
          CONTRIBUTIONS_DATASET,
        )) {
          const parsed = parseIndividualSums(page, reader);
          addDropped(parsed.dropped);
          for (const part of parsed.parts) sums.add(part);
        }
        yield* named;
        yield* sums.rows();
      }
    },

    async *spending(ctx, window) {
      latestCampaign(window);
      if (pdcIds === null) {
        await readFilers(ctx);
      }
      const campaignOf = spendingCampaignOf(pdcIds ?? new Map());
      const wanted = new Set(window.filerIds);
      for await (const page of pages(
        ctx,
        WA_PDC_IE,
        {
          $select: IE_SELECT.join(','),
          $where: `election_year=${yearLiteral(window.cycle)} AND candidate_office_type in(${WA_IE_OFFICE_TYPES.map((type) => `'${type}'`).join(',')})`,
          $order: 'id',
        },
        IE_DATASET,
      )) {
        const parsed = parseSpendingRows(page, campaignOf);
        addDropped(parsed.dropped);
        for (const row of parsed.spending) {
          if (wanted.has(row.filerId)) {
            yield row;
          }
        }
      }
    },

    async *expenditures(ctx, window) {
      latestCampaign(window);
      await ensureExpenditureFields(ctx);
      const cycle = yearLiteral(window.cycle);
      for (let at = 0; at < window.filerIds.length; at += FILER_ID_CHUNK) {
        const ids = committeeList(window.filerIds.slice(at, at + FILER_ID_CHUNK));
        const seen = new Set<string>();
        for await (const page of pages(
          ctx,
          WA_PDC_EXPENDITURES,
          {
            $select: EXPENDITURE_SELECT.join(','),
            $where: `election_year=${cycle} AND committee_id in(${ids})`,
            $order: 'id,origin',
          },
          EXPENDITURES_DATASET,
        )) {
          const parsed = parseExpenditurePage(page, seen);
          addDropped(parsed.dropped);
          yield* parsed.expenditures;
        }
      }
    },

    async *expenditureTotals(ctx, window) {
      latestCampaign(window);
      await ensureExpenditureFields(ctx);
      const cycle = yearLiteral(window.cycle);
      for (let at = 0; at < window.filerIds.length; at += FILER_ID_CHUNK) {
        const ids = committeeNumberList(window.filerIds.slice(at, at + FILER_ID_CHUNK));
        const rows: unknown[] = [];
        for await (const page of pages(
          ctx,
          WA_PDC_SUMMARY,
          {
            $select: SUMMARY_SELECT.join(','),
            $where: `election_year=${cycle} AND filer_type='CA' AND committee_id in(${ids})`,
            $order: 'id',
          },
          SUMMARY_DATASET,
        )) {
          for (const row of page) rows.push(row);
        }
        const parsed = parseSummaryRows(rows);
        addDropped(parsed.dropped);
        yield* parsed.totals;
      }
    },

    async *filedReports(ctx, window) {
      latestCampaign(window);
      const cycle = yearLiteral(window.cycle);
      for (let at = 0; at < window.filerIds.length; at += FILER_ID_CHUNK) {
        const ids = committeeList(window.filerIds.slice(at, at + FILER_ID_CHUNK));
        const rows: unknown[] = [];
        for await (const page of pages(
          ctx,
          WA_PDC_C4_REPORTS,
          {
            $select: WA_PDC_C4_SELECT.join(','),
            $where: `origin='C4' AND type='Candidate' AND election_year=${cycle} AND committee_id in(${ids})`,
            $order: 'report_number',
          },
          CONTRIBUTIONS_DATASET,
        )) {
          for (const row of page) rows.push(row);
        }
        const parsed = parseWaC4FiledReports(rows, {
          filerIds: window.filerIds,
          today: ctx.today,
        });
        yield* parsed.raw;
      }
    },

    async *noReportMarks(ctx) {
      const rows: unknown[] = [];
      for await (const page of pages(
        ctx,
        WA_PDC_SUMMARY,
        {
          $select: WA_MINI_REPORTING_SELECT.join(','),
          $where: `filer_type='CA' AND election_year>=${String(STATE_MONEY_FIRST_YEAR)}`,
          $order: 'id',
        },
        SUMMARY_DATASET,
      )) {
        for (const row of page) rows.push(row);
      }
      const parsed = parseWaMiniReportingMarks(rows, { asOfDate: ctx.today });
      yield* parsed.marks;
    },

    report() {
      const datasets: Record<
        string,
        { edition: string; downloaded_on: string; source_url: string }
      > = {};
      if (today !== null) {
        for (const [dataset, url] of [
          [CONTRIBUTIONS_DATASET, WA_PDC_CONTRIBUTIONS],
          [IE_DATASET, WA_PDC_IE],
          [EXPENDITURES_DATASET, WA_PDC_EXPENDITURES],
          [SUMMARY_DATASET, WA_PDC_SUMMARY],
        ] as const) {
          const edition = editions[dataset];
          if (edition === undefined && dataset !== CONTRIBUTIONS_DATASET) {
            continue;
          }
          datasets[dataset] = { edition: edition ?? today, downloaded_on: today, source_url: url };
        }
      }
      return {
        datasets,
        rowsRead,
        requests,
        duplicatesRemoved: 0,
        rowsDropped: Object.entries(dropped)
          .sort(([a], [b]) => byteOrder(a, b))
          .map(([reason, count]) => ({ reason, count })),
        categoryCents: tally.snapshot(),
      };
    },
  };
  return adapter;
}

export const waPdcEntry: StateAdapterEntry = {
  id: 'wa-pdc',
  state: 'WA',
  profile: waPdcProfile,
  create: (classifier) => createWaPdcAdapter({ classifier }),
};
