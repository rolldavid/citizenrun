// District of Columbia Office of Campaign Finance (PIPE-money-state): the `dc-ocf` funding adapter
// of the scope DC, reading the Office's contributions table ("Campaign Financial Contributions")
// that the District's open data portal serves as an ArcGIS REST table on maps2.dcgis.dc.gov. A row
// is one receipt of a committee: the committee's name, its candidate's name (none for a political
// action, independent expenditure or ballot committee, and none for a candidate's own report filed
// without a committee), the election year, the contributor's class as filed (`CONTRIBUTORTYPE`),
// the contributor's name and employer, the contribution's form, the amount in whole dollars and
// the date of receipt.
//
// The table files no office. The office a filer sought is read from the committee's own filed
// name where that name states it (`for Ward 6`, `At-Large`, `for Chairman`, `DC Council`, `SBOE`,
// `ANC 6B04`); a committee whose name states none is listed with no office, so it can be joined
// only by the candidate's full name, a proposal the owner reviews (D-583 item 2). A committee that
// is not a candidate's campaign (a constituent services fund, an inaugural, transition, legal
// defense or exploratory committee, a party slate or party office, a political action, independent
// expenditure or ballot committee) is never a filer. The Council is the District's legislature
// (one chamber, read as `senate`); the advisory neighbourhood commissioners are local offices of
// the District's city (D-942); the Attorney General and the State Board of Education are statewide
// offices; the Mayor and the shadow delegation are not covered and their campaigns are counted, not
// listed.
//
// Individuals' and the candidate's own receipts leave the reading function only as totals per
// filer, class and category: the contributor's name is hashed there to count contributors, the
// employer goes to the contributor classifier there (D-946), and both are dropped. No address,
// ward, coordinate or employer address column is ever requested (12b invariant 6; INV-75). In-kind
// receipts count (D-1057); a transfer from another committee of the same campaign, a returned
// contribution and a zero are dropped by reason. The Office publishes report summaries only as a
// search form, so every person cycle reads `no_second_source` (D-944), and a report has no page of
// its own on the scope's hosts, so every row links to the scope's search page (D-583). Every request
// is streamed through the fetcher and parsed in memory; nothing is stored.
import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';
import { hasOrganisationWord, looksLikePersonName, looksPersonal } from '@citizenrun/shared';
import { loadSources } from '../../lib/data-files.ts';
import type { StreamResult } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import { AmountFormatError, parseCents } from '../../money/amounts.ts';
import type { CategoryResult, ContributorHash } from '../../money/categories/classify.ts';
import {
  CategoryCentsTally,
  IndividualSums,
  NO_CATEGORY,
  countColumnReadable,
  organisationProposal,
  textColumnReadable,
  unclassifiedStateClassifier,
} from '../../money/state/rows-individuals.ts';
import { STATE_MONEY_FIRST_YEAR } from '../../money/state/scope.ts';
import type {
  AdapterReport,
  Chamber,
  ContributorCategory,
  StateAdapterEntry,
  StateAdapterProfile,
  StateClassifier,
  StateContributionRow,
  StateFiler,
  StateMoneyAdapter,
  StateWindow,
} from '../../money/state/types.ts';

export const DC_CF_DATASET = 'dc-ocf-cf';
export const SOURCE_IDS = [DC_CF_DATASET] as const;
export const DC_SCOPE = 'DC';

/** The table's name in the dataset-changed error. */
export const DC_CF_TABLE = 'Public_Service_WebMercator/MapServer/34';
export const DC_LAYER =
  'https://maps2.dcgis.dc.gov/dcgis/rest/services/DCGIS_DATA/Public_Service_WebMercator/MapServer/34';
export const DC_METADATA = `${DC_LAYER}?f=json`;
export const DC_QUERY = `${DC_LAYER}/query`;

/** The table's `maxRecordCount`: rows per page of a row query. */
export const ARCGIS_PAGE_ROWS = 1000;
/** Committee names per `COMMITTEENAME IN (...)` of a row query. */
export const COMMITTEE_CHUNK = 20;
export const DC_RESPONSE_MAX_BYTES = 64 * 1024 * 1024;

/** The B-jurisdictions name of the District's city, whose local offices the scope covers. */
export const DC_CITY = 'Washington city';

// ---------------------------------------------------------------------------------------------
// The columns each query names. Nothing else is ever requested.

/** The filer list: one statistics group per committee, candidate spelling and election year. */
export const FILER_GROUP = ['COMMITTEENAME', 'CANDIDATENAME', 'ELECTIONYEAR'] as const;
/** The field the filer list counts rows on; also the row queries' page key, never yielded. */
export const ROW_ID = 'OBJECTID';
/** The receipts: the columns a row query returns. */
export const ROW_FIELDS = [
  'COMMITTEENAME',
  'CANDIDATENAME',
  'ELECTIONYEAR',
  'CONTRIBUTORNAME',
  'CONTRIBUTORTYPE',
  'CONTRIBUTIONTYPE',
  'EMPLOYER',
  'AMOUNT',
  'DATEOFRECEIPT',
  ROW_ID,
] as const;

/** Every column of the table this adapter names in a query. */
export const DC_COLUMNS: readonly string[] = [...new Set<string>([...FILER_GROUP, ...ROW_FIELDS])];

/** The column that carries an individual's employer: read only when recorded (PIPE-money-categories). */
export const DC_EMPLOYER = 'EMPLOYER';
/** The column hashed to count contributors. */
export const DC_CONTRIBUTOR_NAME = 'CONTRIBUTORNAME';

// ---------------------------------------------------------------------------------------------
// The receipts (R3: by the filed class only)

/** The class of a row filed with no contributor type: its dollars count in the total only. */
export const DC_UNCLASSIFIED = 'UNCLASSIFIED';

/** Every contributor type the table files, by its filed text (one space), and its category. */
const CLASSES: Readonly<Record<string, ContributorCategory>> = {
  Individual: 'individual',
  'Elected Official': 'individual',
  Senator: 'individual',
  Representative: 'individual',
  Candidate: 'self',
  Corporation: 'organisation',
  'Limited Liability Company': 'organisation',
  Partnership: 'organisation',
  'Sole Proprietorship': 'organisation',
  Organization: 'organisation',
  Labor: 'organisation',
  'Labor Sponsored PAC': 'organisation',
  'Corporate Sponsored PAC': 'organisation',
  PAC: 'organisation',
  'Other PAC or Committee': 'organisation',
  Committee: 'organisation',
  PCC: 'organisation',
  'A Multicandidate Qualified Committee': 'organisation',
  Explorer: 'organisation',
  Democratic: 'party_caucus',
  Republican: 'party_caucus',
  'Working Families': 'party_caucus',
  'Statehood Green Party': 'party_caucus',
  'Non-partisan': 'unclassified',
  Other: 'unclassified',
  None: 'unclassified',
  none: 'unclassified',
  [DC_UNCLASSIFIED]: 'unclassified',
};

/** Contributor types that are a committee's transfer, never a contribution received. */
export const DC_TRANSFER_CLASSES: readonly string[] = ['transfer of contributions'];

/** The forms of a contribution received, as filed; in kind and property count (D-1057). */
export const DC_CONTRIBUTION_TYPES: readonly string[] = [
  'Check',
  'Credit Card',
  'Cash',
  'Money Order',
  'Cashier Check',
  'Other',
  'InKind',
  'Personal Property',
];

// ---------------------------------------------------------------------------------------------
// Offices, read from a committee's filed name

/**
 * What a committee's name says it is: `office` with the office's key, or `excluded` with the reason
 * a committee that is not a candidate's campaign is never a filer. A name that states nothing is
 * `null` from `dcOfficeOf`.
 */
export type DcOfficeKind =
  | 'council_chair'
  | 'council_at_large'
  | 'council_ward'
  | 'council'
  | 'anc'
  | 'attorney_general'
  | 'state_board_of_education'
  | 'mayor'
  | 'federal'
  | 'party';

export type DcOffice = {
  readonly kind: DcOfficeKind;
  /** The ward of a ward seat, or the single member district of a commissioner; null when none is named. */
  readonly district: string | null;
};

/** The offices the scope does not cover: a filer for one is counted, never listed. */
const NOT_COVERED: ReadonlySet<DcOfficeKind> = new Set(['mayor', 'federal', 'party']);

/** Committee name words that mark a committee that is not a candidate's campaign, with the reason. */
const NOT_CAMPAIGN: readonly (readonly [RegExp, string])[] = [
  [/\bCONSTITUENT\b/u, 'constituent_services'],
  [/\bINAUGURAL\b/u, 'inaugural_committee'],
  [/\bTRANSITION\b/u, 'transition_committee'],
  [/\bLEGAL DEFEN[CS]E\b/u, 'legal_defense'],
  [/\bEXPLORATORY\b/u, 'exploratory_committee'],
  [/\b(?:RECALL|INITIATIVE|REFERENDUM)\b/u, 'ballot_committee'],
  [/\b(?:PAC|IEC|INDEPENDENT EXPENDITURE|POLITICAL ACTION)\b/u, 'political_committee'],
];

/** The offices a name states, tried in this order; the first that matches decides. */
const OFFICE_WORDS: readonly (readonly [RegExp, DcOfficeKind])[] = [
  [
    /\b(?:SLATE|DNC|RNC|DCGOP|GOP|DEMS|DEMOCRATS?|DEMOCRATIC|REPUBLICANS?|NATIONAL COMMITTEE(?:WO)?MAN|STATE COMMITTEE)\b/u,
    'party',
  ],
  [/\b(?:SENATE|SENATOR|US REP|U S REP|REPRESENTATIVE|DELEGATE|CONGRESS|SHADOW)\b/u, 'federal'],
  [/\b(?:MAYOR|MAYORAL)\b/u, 'mayor'],
  [/\b(?:ATTORNEY GENERAL|AG)\b/u, 'attorney_general'],
  [/\b(?:SBOE|BOARD OF EDUCATION|BOARD OF ED|SCHOOL BOARD)\b/u, 'state_board_of_education'],
  [/\b(?:ANC|ADVISORY NEIGHBORHOOD|SMD)\b/u, 'anc'],
  [/\b(?:CHAIR|CHAIRMAN|CHAIRWOMAN|CHAIRPERSON)\b/u, 'council_chair'],
  [/\bAT LARGE\b/u, 'council_at_large'],
  [/\b(?:WARD [1-8]|W[1-8])\b/u, 'council_ward'],
  [/\bCOUNCIL\b/u, 'council'],
];

const WARD = /\b(?:WARD |W)([1-8])\b/u;
const SINGLE_MEMBER_DISTRICT = /\b([1-8][A-G])\s?(0[1-9]|1[0-9])\b/u;

function oneSpace(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

/** A filed name's compared words: NFKD without marks, upper case, punctuation as one space. */
function words(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** The reason a committee's filed name marks it as no candidate's campaign; null for a campaign. */
export function dcCommitteeExcluded(committeeName: string): string | null {
  const text = words(committeeName);
  for (const [pattern, reason] of NOT_CAMPAIGN) {
    if (pattern.test(text)) {
      return reason;
    }
  }
  return null;
}

/** The office a committee's filed name states; null when it states none. */
export function dcOfficeOf(committeeName: string | null): DcOffice | null {
  if (committeeName === null) {
    return null;
  }
  const text = words(committeeName);
  const found = OFFICE_WORDS.find(([pattern]) => pattern.test(text));
  if (found === undefined) {
    return null;
  }
  const kind = found[1];
  if (kind === 'anc') {
    const smd = SINGLE_MEMBER_DISTRICT.exec(text);
    return { kind, district: smd === null ? null : `${smd[1] ?? ''}${smd[2] ?? ''}` };
  }
  if (kind === 'council_ward' || kind === 'state_board_of_education') {
    const ward = WARD.exec(text);
    return { kind, district: ward === null ? null : (ward[1] ?? null) };
  }
  return { kind, district: null };
}

/** The office's key in a filer's grouping: its kind and district. */
function officeKey(office: DcOffice | null): string {
  return office === null ? '' : `${office.kind}:${office.district ?? ''}`;
}

/** The Council is the District's one legislative chamber. */
export function dcChamberOf(officeText: string | null): Chamber | null {
  const office = dcOfficeOf(officeText);
  return office !== null && office.kind.startsWith('council') ? 'senate' : null;
}

/** The statewide office type a committee's name states, among STATE_SCOPE_STATEWIDE_TYPES. */
export function dcStatewideOfficeOf(officeText: string | null): string | null {
  const office = dcOfficeOf(officeText);
  if (office?.kind === 'attorney_general') return 'attorney-general';
  if (office?.kind === 'state_board_of_education') return 'state-education-board';
  return null;
}

/** An advisory neighbourhood commissioner's campaign: a local office of the District's city. */
export function dcLocalOfficeOf(
  officeText: string | null,
): { officeTypeId: string; jurisdictionName: string; district: string | null } | null {
  const office = dcOfficeOf(officeText);
  return office?.kind === 'anc'
    ? { officeTypeId: 'city-council', jurisdictionName: DC_CITY, district: office.district }
    : null;
}

// ---------------------------------------------------------------------------------------------
// A candidate's own report without a committee

/** Words of a committee's name that mark it as no person's own name. */
const NOT_NAME_WORDS: ReadonlySet<string> = new Set([
  'FOR',
  'OF',
  'THE',
  'AND',
  'TO',
  'IN',
  'ON',
  'DC',
  'D',
  'C',
  'WARD',
  'VOTE',
  'VOTERS',
  'YES',
  'NO',
  'ELECT',
  'REELECT',
  'RE',
  'FRIENDS',
  'CITIZENS',
  'NEIGHBORS',
  'RESIDENTS',
  'PEOPLE',
  'WASHINGTON',
  'DISTRICT',
  'COLUMBIA',
  'NOT',
  'NOW',
  'ALL',
  'OUR',
  'WE',
  'US',
  'ACTION',
  'UNITED',
  'FORWARD',
  'TOGETHER',
  'PROJECT',
  'MOVEMENT',
  'ALLIANCE',
  'COALITION',
  'NETWORK',
  'VOICES',
  'HOMES',
  'HOUSING',
  'SCHOOLS',
  'JOBS',
]);
const NAME_SUFFIX: ReadonlySet<string> = new Set(['JR', 'SR', 'II', 'III', 'IV', 'ESQ']);
const NAME_TOKEN = /^\p{L}+(?:['’.-]\p{L}*)*$/u;

/**
 * The candidate's name of a committee filed with no candidate when the committee's name is a
 * person's own (a candidate's report filed without a committee): two to five name words once
 * quoted and bracketed parts and a closing suffix are set aside, none of them an organisation's or
 * a campaign's word. Null for any other name.
 */
export function ownReportCandidate(committeeName: string): string | null {
  const plain = oneSpace(
    committeeName
      .replace(/\([^)]*\)/gu, ' ')
      .replace(/["“”]+[^"“”]*["“”]+/gu, ' ')
      .replace(/''[^']*''/gu, ' '),
  );
  if (plain === '' || /\d/u.test(plain) || hasOrganisationWord(plain) || looksPersonal(plain)) {
    return null;
  }
  const tokens = plain
    .split(/[\s,]+/u)
    .filter((token) => token !== '')
    .filter((token, i, all) => !(i === all.length - 1 && NAME_SUFFIX.has(words(token))));
  if (tokens.length < 2 || tokens.length > 5) {
    return null;
  }
  for (const token of tokens) {
    if (!NAME_TOKEN.test(token) || NOT_NAME_WORDS.has(words(token))) {
      return null;
    }
  }
  return oneSpace(committeeName.replace(/\([^)]*\d[^)]*\)/gu, ' '));
}

// ---------------------------------------------------------------------------------------------
// Errors

/** A column this adapter names is missing from the table's metadata or its recorded fields. */
export class DcOcfFieldsChanged extends Error {
  override readonly name = 'DcOcfFieldsChanged';
  readonly reason = 'dataset_fields_changed';
  readonly datasetId: string;
  readonly column: string;

  constructor(datasetId: string, column: string) {
    super(`dataset_fields_changed: ${datasetId} lacks ${column}`);
    this.datasetId = datasetId;
    this.column = column;
  }
}

export type DcOcfFailure =
  | 'window_rule_unsupported'
  | 'response_too_large'
  | 'response_invalid'
  | 'response_truncated'
  | 'request_failed'
  | 'amount_format';

/** The adapter cannot go on; the run fails the scope. The message names the reason, never a value. */
export class DcOcfError extends Error {
  override readonly name = 'DcOcfError';
  readonly reason: DcOcfFailure;

  constructor(reason: DcOcfFailure, detail = '') {
    super(detail === '' ? reason : `${reason}: ${detail}`);
    this.reason = reason;
  }
}

// ---------------------------------------------------------------------------------------------
// The profile

/**
 * Council members are tried on their ward, then the chamber and full name, then the full name;
 * commissioners on jurisdiction_office_full_name, then full_name (PIPE-money-state step 2). A
 * filer whose committee states no office is reached only by the full name. Every proposal waits
 * for the owner's review (D-583 item 2).
 */
export const dcOcfProfile: StateAdapterProfile = {
  classes: CLASSES,
  tiers: [
    'chamber_district_family',
    'chamber_full_name',
    'full_name',
    'jurisdiction_office_full_name',
  ],
  chamberOf: dcChamberOf,
  statewideOfficeOf: dcStatewideOfficeOf,
  localOfficeOf: (officeText) => dcLocalOfficeOf(officeText),
  termYears: null,
  // The table holds each receipt as filed; no amendment is a separate row.
  duplicateRule: 'none',
  // A report has no page of its own on the scope's hosts: every row links to state_site_url.
  reportUrl: () => null,
  nameFormat: 'first_last',
  stateNameTokens: ['DISTRICT OF COLUMBIA', 'DC', 'D C', 'WASHINGTON'],
  datasets: [DC_CF_DATASET],
};

// ---------------------------------------------------------------------------------------------
// Pure helpers

type Attributes = Record<string, unknown>;

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** An attribute by its field name, in any case (statistics fields come back upper case). */
function attr(row: Attributes, name: string): unknown {
  if (Object.hasOwn(row, name)) return row[name];
  const upper = name.toUpperCase();
  const key = Object.keys(row).find((candidate) => candidate.toUpperCase() === upper);
  return key === undefined ? undefined : row[key];
}

function text(row: Attributes, name: string): string | null {
  const value = attr(row, name);
  if (typeof value === 'string') {
    const one = oneSpace(value);
    return one === '' ? null : one;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return null;
}

function wholeNumber(row: Attributes, name: string): number | null {
  const value = attr(row, name);
  const parsed =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && /^-?\d{1,12}$/u.test(value.trim())
        ? Number(value.trim())
        : Number.NaN;
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function bump(counts: Record<string, number>, reason: string, by = 1): void {
  counts[reason] = (counts[reason] ?? 0) + by;
}

/** A name as compared: its words, one space. */
export function nameKey(name: string): string {
  return words(name);
}

/** The UTC calendar date of an ArcGIS date (milliseconds since the epoch); null when unreadable. */
export function arcgisDate(value: unknown): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null;
  }
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : at.toISOString().slice(0, 10);
}

/** Whole dollars as cents; null when the value is not a whole number of dollars. */
export function dollarsToCents(value: unknown): number | null {
  const dollars =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value.trim())
        : Number.NaN;
  if (!Number.isFinite(dollars)) {
    return null;
  }
  try {
    return parseCents(String(dollars));
  } catch (error) {
    if (error instanceof AmountFormatError) {
      return null;
    }
    throw error;
  }
}

/** A SQL string list, each value's quotes doubled. */
function quoted(values: readonly string[]): string {
  return values.map((value) => `'${value.replace(/'/gu, "''")}'`).join(',');
}

/** `DC_QUERY?<params>&f=json`, every value encoded by URLSearchParams. */
export function arcgisQueryUrl(params: Readonly<Record<string, string>>): string {
  return `${DC_QUERY}?${new URLSearchParams({ ...params, f: 'json' }).toString()}`;
}

/** The statistics query of one election year's committees and candidates, counted in rows. */
export function filerQuery(year: number, candidate: 'any' | 'named' | 'unnamed'): string {
  const filter =
    candidate === 'named'
      ? ' AND CANDIDATENAME IS NOT NULL'
      : candidate === 'unnamed'
        ? ' AND CANDIDATENAME IS NULL'
        : '';
  return arcgisQueryUrl({
    where: `ELECTIONYEAR = ${String(year)}${filter}`,
    outStatistics: JSON.stringify([
      { statisticType: 'count', onStatisticField: ROW_ID, outStatisticFieldName: 'row_count' },
    ]),
    groupByFieldsForStatistics: FILER_GROUP.join(','),
    orderByFields: FILER_GROUP.join(','),
  });
}

/** One page of the receipts of `committees` in one election year, after the row `afterId`. */
export function rowsQuery(year: number, committees: readonly string[], afterId: number): string {
  return arcgisQueryUrl({
    where: `ELECTIONYEAR = ${String(year)} AND COMMITTEENAME IN (${quoted(committees)}) AND ${ROW_ID} > ${String(afterId)}`,
    outFields: ROW_FIELDS.join(','),
    returnGeometry: 'false',
    orderByFields: ROW_ID,
    resultRecordCount: String(ARCGIS_PAGE_ROWS),
  });
}

/** The `features[].attributes` of an answer; throws response_invalid on an error answer. */
export function featuresOf(json: unknown): { rows: Attributes[]; exceeded: boolean } {
  const answer = asRecord(json);
  if (answer === null || answer['error'] !== undefined || !Array.isArray(answer['features'])) {
    throw new DcOcfError('response_invalid', 'not a feature set');
  }
  const rows: Attributes[] = [];
  for (const feature of answer['features'] as unknown[]) {
    const attributes = asRecord(asRecord(feature)?.['attributes']);
    if (attributes !== null) rows.push(attributes);
  }
  return { rows, exceeded: answer['exceededTransferLimit'] === true };
}

// ---------------------------------------------------------------------------------------------
// The filers

/** One committee of a filer, as filed: its name and its candidate's spelling (null when none). */
export type DcCommittee = { readonly committee: string; readonly candidate: string | null };

/** One filer: a candidate's campaign committees for one office in one election year. */
export type DcFiler = StateFiler & { readonly committees: readonly DcCommittee[] };

/** `<year>-<12 hex>`: the year, and the hash of the candidate's compared name and the office's key. */
export function dcFilerId(year: number, candidate: string, office: string): string {
  const hash = createHash('sha256')
    .update(`${nameKey(candidate)}|${office}`, 'utf8')
    .digest('hex');
  return `${String(year)}-${hash.slice(0, 12)}`;
}

type Member = {
  readonly committee: string;
  readonly candidate: string | null;
  readonly spelling: string;
  readonly office: DcOffice | null;
  readonly rows: number;
};

function most(counts: ReadonlyMap<string, number>): string | null {
  let chosen: { value: string; rows: number } | null = null;
  for (const [value, rows] of [...counts].sort(([a], [b]) => byteOrder(a, b))) {
    if (chosen === null || rows > chosen.rows) chosen = { value, rows };
  }
  return chosen?.value ?? null;
}

/**
 * The offices of one candidate's committees in one year, merged: a committee naming only the
 * Council takes the one Council seat another committee of the year names, and a committee naming
 * no office takes the one office the others name. Each office left is one filer.
 */
function mergeOffices(members: readonly Member[]): Map<string, Member[]> {
  const keys = new Set(members.map((member) => officeKey(member.office)));
  const seats = [...keys].filter(
    (key) => key.startsWith('council_') && !key.startsWith('council:'),
  );
  const council = officeKey({ kind: 'council', district: null });
  const remap = new Map<string, string>();
  const [seat] = seats;
  if (keys.has(council) && seats.length === 1 && seat !== undefined) {
    remap.set(council, seat);
  }
  const known = new Set([...keys].filter((key) => key !== '').map((key) => remap.get(key) ?? key));
  const [only] = known;
  if (known.size === 1 && only !== undefined) {
    remap.set('', only);
  }
  const out = new Map<string, Member[]>();
  for (const member of members) {
    const own = officeKey(member.office);
    const key = remap.get(own) ?? own;
    const list = out.get(key) ?? [];
    list.push(member);
    out.set(key, list);
  }
  return out;
}

/**
 * The filer list's statistics groups as filers. A group with no committee name or year, or whose
 * year is after `lastYear` or before the floor, is counted; a committee that is not a campaign, or
 * that has no candidate and whose name is not a person's own, is counted; the committees of one
 * candidate (by compared name) in one year are merged by `mergeOffices`, and a filer for an office
 * the scope does not cover is counted as `office_not_covered` and not listed. A filer's office text
 * is the name, with most rows, of a committee stating its office (any of its committees when none
 * does); its candidate's name the spelling with most rows (ties: byte order).
 */
export function parseFilerGroups(
  groups: readonly Attributes[],
  lastYear: number,
): { filers: DcFiler[]; dropped: Record<string, number> } {
  const dropped: Record<string, number> = {};
  const byCandidate = new Map<string, Member[]>();
  for (const group of groups) {
    const count = Math.max(wholeNumber(group, 'row_count') ?? 1, 1);
    const committee = text(group, 'COMMITTEENAME');
    const year = wholeNumber(group, 'ELECTIONYEAR');
    if (committee === null || year === null) {
      bump(dropped, 'filer_invalid', count);
      continue;
    }
    if (year < STATE_MONEY_FIRST_YEAR || year > lastYear) {
      bump(dropped, 'filer_out_of_years', count);
      continue;
    }
    const excluded = dcCommitteeExcluded(committee);
    if (excluded !== null) {
      bump(dropped, excluded, count);
      continue;
    }
    const candidate = text(group, 'CANDIDATENAME');
    const spelling = candidate ?? ownReportCandidate(committee);
    if (spelling === null) {
      bump(dropped, 'committee_not_candidate', count);
      continue;
    }
    const key = `${String(year)}\u0000${nameKey(spelling)}`;
    const list = byCandidate.get(key) ?? [];
    list.push({ committee, candidate, spelling, office: dcOfficeOf(committee), rows: count });
    byCandidate.set(key, list);
  }
  const filers: DcFiler[] = [];
  for (const [key, members] of byCandidate) {
    const year = Number(key.slice(0, 4));
    for (const [office, list] of mergeOffices(members)) {
      const rows = list.reduce((total, member) => total + member.rows, 0);
      const kind = list.find((member) => officeKey(member.office) === office)?.office?.kind;
      if (kind !== undefined && NOT_COVERED.has(kind)) {
        bump(dropped, 'office_not_covered', rows);
        continue;
      }
      const names = new Map<string, number>();
      const stating = new Map<string, number>();
      const any = new Map<string, number>();
      for (const member of list) {
        names.set(member.spelling, (names.get(member.spelling) ?? 0) + member.rows);
        any.set(member.committee, (any.get(member.committee) ?? 0) + member.rows);
        if (officeKey(member.office) === office) {
          stating.set(member.committee, (stating.get(member.committee) ?? 0) + member.rows);
        }
      }
      const candidateName = most(names);
      const officeText = office === '' ? most(any) : most(stating);
      if (candidateName === null) continue;
      const committees = [
        ...new Map(
          list.map((member) => [
            `${member.committee}\u0000${member.candidate ?? ''}`,
            { committee: member.committee, candidate: member.candidate },
          ]),
        ).values(),
      ].sort(
        (a, b) =>
          byteOrder(a.committee, b.committee) || byteOrder(a.candidate ?? '', b.candidate ?? ''),
      );
      filers.push({
        filerId: dcFilerId(year, candidateName, office),
        officeText,
        district: dcOfficeOf(officeText)?.district ?? null,
        candidateName,
        electionYear: year,
        jurisdictionText: null,
        committees,
      });
    }
  }
  return { filers: filers.sort((a, b) => byteOrder(a.filerId, b.filerId)), dropped };
}

// ---------------------------------------------------------------------------------------------
// One receipt row

/** What the row parser classifies with: the run's classifier and the optional columns it may read. */
export type DcReader = {
  readonly classifier: StateClassifier;
  /** The contributor's name may be hashed to count contributors. */
  readonly count: boolean;
  /** The employer may be read for the classifier. */
  readonly text: boolean;
};

type DcRowBase = {
  filerId: string;
  reportId: string;
  date: string;
  amountCents: number;
  contributorClass: string;
};

export type DcRowOutcome =
  | (DcRowBase & { kind: 'named'; organisationName: string | null; industryKey: string | null })
  | (DcRowBase & {
      kind: 'individual';
      category: CategoryResult;
      classified: boolean;
      contributor: ContributorHash | null;
      counted: boolean;
    })
  | { kind: 'drop'; reason: string };

/** A receipt's report id: the filer and the date of receipt (the table carries no report). */
export function dcReportId(filerId: string, date: string): string {
  return `${filerId}-${date.replaceAll('-', '')}`;
}

/** The filer of a row's committee and candidate spelling; null when no listed filer holds it. */
export type DcFilerOf = (committee: string, candidate: string | null) => DcFiler | null;

/**
 * True when a non-individual contributor name is safe to keep and classify: non-empty, holds no
 * personal contact data (`looksPersonal`), does not match `LAST, FIRST` (`looksLikePersonName`),
 * and is not a `First Last` or `First Middle Last` person-shaped name of two or three alphabetic
 * tokens with no organisation word (`hasOrganisationWord`).
 */
export function dcOrganisationNamed(name: string | null): boolean {
  if (name === null) {
    return false;
  }
  const trimmed = oneSpace(name);
  if (trimmed === '' || looksPersonal(trimmed) || looksLikePersonName(trimmed)) {
    return false;
  }
  if (!hasOrganisationWord(trimmed) && !/[,&/\d]/u.test(trimmed)) {
    const tokens = trimmed
      .split(/\s+/u)
      .filter((token) => token !== '')
      .filter((token, i, all) => !(i === all.length - 1 && NAME_SUFFIX.has(words(token))));
    if (
      tokens.length >= 2 &&
      tokens.length <= 3 &&
      tokens.every((token) => NAME_TOKEN.test(token))
    ) {
      return false;
    }
  }
  return true;
}

/**
 * One receipt: a row of no listed filer, a transfer (by its filed type, or a contributor named as
 * one of the filer's own committees), a form of receipt the profile does not list, an unreadable
 * date or amount, a zero and a returned contribution are dropped by reason. An organisation's or
 * party's row is named with the classifier's proposal unless its filed name fails
 * `dcOrganisationNamed` (empty, contact data, or a `LAST, FIRST` / `First Last` person name with
 * no organisation word), when it is kept unnamed and is never classified. An individual's or the
 * candidate's own row is a total's part with no name: the name is hashed here, the individual's
 * employer classified here, and both are dropped. A class the profile does not hold leaves with no
 * name or category, and fails the run.
 */
export function parseDcRow(row: Attributes, filerOf: DcFilerOf, reader: DcReader): DcRowOutcome {
  const committee = text(row, 'COMMITTEENAME');
  const filer = committee === null ? null : filerOf(committee, text(row, 'CANDIDATENAME'));
  if (filer === null) {
    return { kind: 'drop', reason: 'filer_not_listed' };
  }
  const filed = text(row, 'CONTRIBUTORTYPE');
  if (filed !== null && DC_TRANSFER_CLASSES.includes(filed)) {
    return { kind: 'drop', reason: 'transfer' };
  }
  const name = text(row, DC_CONTRIBUTOR_NAME);
  if (name !== null && filer.committees.some((own) => nameKey(own.committee) === nameKey(name))) {
    return { kind: 'drop', reason: 'transfer' };
  }
  const form = text(row, 'CONTRIBUTIONTYPE');
  if (form !== null && !DC_CONTRIBUTION_TYPES.includes(form)) {
    return { kind: 'drop', reason: 'contribution_form_unknown' };
  }
  const date = arcgisDate(attr(row, 'DATEOFRECEIPT'));
  const amountCents = dollarsToCents(attr(row, 'AMOUNT'));
  if (date === null || amountCents === null) {
    return { kind: 'drop', reason: 'row_invalid' };
  }
  if (amountCents === 0) {
    return { kind: 'drop', reason: 'zero_amount' };
  }
  if (amountCents < 0) {
    return { kind: 'drop', reason: 'refund' };
  }
  const code = filed ?? DC_UNCLASSIFIED;
  const base: DcRowBase = {
    filerId: filer.filerId,
    reportId: dcReportId(filer.filerId, date),
    date,
    amountCents,
    contributorClass: code,
  };
  const category = Object.hasOwn(CLASSES, code) ? CLASSES[code] : undefined;
  if (category === 'unclassified') {
    return {
      kind: 'individual',
      ...base,
      category: NO_CATEGORY,
      classified: false,
      contributor: null,
      counted: false,
    };
  }
  if (category === 'individual' || category === 'self') {
    const contributor = reader.count && name !== null ? reader.classifier.hash(name, null) : null;
    if (category === 'self') {
      return {
        kind: 'individual',
        ...base,
        category: NO_CATEGORY,
        classified: false,
        contributor,
        counted: reader.count,
      };
    }
    const classified = reader.classifier.classify(
      {
        kind: 'individual',
        employer: reader.text ? text(row, DC_EMPLOYER) : null,
        occupation: null,
      },
      contributor,
      amountCents,
    );
    return {
      kind: 'individual',
      ...base,
      category: classified,
      classified: true,
      contributor,
      counted: reader.count,
    };
  }
  if (category === undefined) {
    return { kind: 'named', ...base, organisationName: null, industryKey: null };
  }
  const organisationName = dcOrganisationNamed(name) ? name : null;
  return {
    kind: 'named',
    ...base,
    organisationName,
    industryKey: organisationProposal(reader.classifier, organisationName, amountCents),
  };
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
    if (bytes > DC_RESPONSE_MAX_BYTES) {
      body.destroy();
      return null;
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

function refused(result: Exclude<StreamResult, { kind: 'streamed' }>): DcOcfError {
  const why =
    result.kind === 'disallowed'
      ? result.reason
      : result.kind === 'error'
        ? result.reason
        : result.kind;
  return new DcOcfError(
    result.kind === 'error' && result.reason === 'too_large'
      ? 'response_too_large'
      : 'request_failed',
    why,
  );
}

/** Streams one request and parses its JSON; nothing is cached or written. */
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
  const result = await ctx.fetcher.stream(
    { url, class: 'api', state: DC_SCOPE },
    async (body, meta) => {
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
    },
  );
  if (got.tooLarge) {
    throw new DcOcfError('response_too_large');
  }
  if (result.kind !== 'streamed') {
    throw refused(result);
  }
  if (result.status < 200 || result.status > 299) {
    throw new DcOcfError('request_failed', `status ${String(result.status)}`);
  }
  if (got.bad || got.json === undefined) {
    throw new DcOcfError('response_invalid', 'not JSON');
  }
  return { json: got.json, lastModified: got.lastModified };
}

/** The table's recorded `fields` list in data/sources.yaml, or null when its entry has none. */
async function recordedFieldsFromRegister(): Promise<readonly string[] | null> {
  const sources = await loadSources();
  return sources.find((entry) => entry.id === DC_CF_DATASET)?.fields ?? null;
}

export type DcOcfAdapterOptions = {
  /** The table's recorded `fields` list; read from data/sources.yaml when absent. */
  readonly recordedFields?: () => Promise<readonly string[] | null>;
  /** The run's classifier pass; one that classifies nothing when absent. */
  readonly classifier?: StateClassifier;
};

type DcOcfAdapter = StateMoneyAdapter & { report(): AdapterReport };

/** One fresh `dc-ocf` adapter: it remembers its field check, its filers and its counts. */
export function createDcOcfAdapter(options: DcOcfAdapterOptions = {}): DcOcfAdapter {
  const loadFields = options.recordedFields ?? recordedFieldsFromRegister;
  const classifier = options.classifier ?? unclassifiedStateClassifier();
  const tally = new CategoryCentsTally();
  const dropped: Record<string, number> = {};
  let checked: Promise<DcReader> | null = null;
  let filerList: Promise<DcFiler[]> | null = null;
  let today: string | null = null;
  let edition: string | null | undefined;
  let rowsRead = 0;
  let requests = 0;

  const addDropped = (counts: Readonly<Record<string, number>>): void => {
    for (const [reason, count] of Object.entries(counts)) bump(dropped, reason, count);
  };

  const request = async (ctx: RunContext, url: string, data: boolean): Promise<unknown> => {
    today = ctx.today;
    requests += 1;
    const answer = await streamJson(ctx, url);
    if (data && edition === undefined) {
      edition = headerDate(answer.lastModified);
    }
    return answer.json;
  };

  /** 08's field check: every column named is in the metadata and in the recorded field list. */
  const checkFields = async (ctx: RunContext): Promise<DcReader> => {
    const listed = await loadFields();
    const json = asRecord(await request(ctx, DC_METADATA, false));
    const fields = json?.['fields'];
    if (!Array.isArray(fields)) {
      throw new DcOcfError('response_invalid', `${DC_CF_TABLE} metadata`);
    }
    const present = new Set(
      fields
        .map((field) => asRecord(field)?.['name'])
        .filter((name): name is string => typeof name === 'string'),
    );
    if (listed === null) {
      bump(dropped, 'fields_unrecorded');
    }
    const recorded = listed === null ? null : new Set(listed);
    for (const column of DC_COLUMNS) {
      if (!present.has(column) || (recorded !== null && !recorded.has(column))) {
        throw new DcOcfFieldsChanged(DC_CF_TABLE, column);
      }
    }
    return {
      classifier,
      count: countColumnReadable(DC_CONTRIBUTOR_NAME, present, listed),
      text: textColumnReadable(DC_EMPLOYER, present, listed),
    };
  };

  const ensureFields = (ctx: RunContext): Promise<DcReader> => {
    checked ??= checkFields(ctx);
    return checked;
  };

  /** One year's statistics groups; a truncated answer is asked again in two halves. */
  const yearGroups = async (ctx: RunContext, year: number): Promise<Attributes[]> => {
    const whole = featuresOf(await request(ctx, filerQuery(year, 'any'), true));
    if (!whole.exceeded) {
      rowsRead += whole.rows.length;
      return whole.rows;
    }
    const out: Attributes[] = [];
    for (const half of ['named', 'unnamed'] as const) {
      const part = featuresOf(await request(ctx, filerQuery(year, half), true));
      if (part.exceeded) {
        throw new DcOcfError('response_truncated', `committees of ${String(year)}`);
      }
      rowsRead += part.rows.length;
      for (const row of part.rows) out.push(row);
    }
    return out;
  };

  /**
   * The campaigns of every election from the floor's year to the run's year (no window reaches
   * past the run's year), as filers.
   */
  const readFilers = (ctx: RunContext): Promise<DcFiler[]> => {
    filerList ??= (async () => {
      await ensureFields(ctx);
      const lastYear = Number(ctx.today.slice(0, 4));
      const groups: Attributes[] = [];
      for (let year = STATE_MONEY_FIRST_YEAR; year <= lastYear; year += 1) {
        for (const group of await yearGroups(ctx, year)) groups.push(group);
      }
      const parsed = parseFilerGroups(groups, lastYear);
      addDropped(parsed.dropped);
      ctx.log.info('dc_ocf.filers', {
        filers: parsed.filers.length,
        not_covered: parsed.dropped['office_not_covered'] ?? 0,
        dropped: Object.values(parsed.dropped).reduce((a, b) => a + b, 0),
      });
      return parsed.filers;
    })();
    return filerList;
  };

  /** Every page of one chunk's receipts: the next page starts after the last row id read. */
  async function* receiptPages(
    ctx: RunContext,
    year: number,
    committees: readonly string[],
  ): AsyncIterable<Attributes[]> {
    let after = 0;
    for (;;) {
      const page = featuresOf(await request(ctx, rowsQuery(year, committees, after), true));
      rowsRead += page.rows.length;
      yield page.rows;
      let last = after;
      for (const row of page.rows) {
        const id = wholeNumber(row, ROW_ID);
        if (id !== null && id > last) last = id;
      }
      if (!page.exceeded && page.rows.length < ARCGIS_PAGE_ROWS) {
        return;
      }
      if (last === after) {
        throw new DcOcfError('response_invalid', 'a page with no new row id');
      }
      after = last;
    }
  }

  const adapter: DcOcfAdapter = {
    id: 'dc-ocf',
    state: DC_SCOPE,

    async *filers(ctx) {
      for (const filer of await readFilers(ctx)) {
        yield {
          filerId: filer.filerId,
          officeText: filer.officeText,
          district: filer.district,
          candidateName: filer.candidateName,
          electionYear: filer.electionYear,
          jurisdictionText: filer.jurisdictionText ?? null,
        };
      }
    },

    async *contributions(ctx, window: StateWindow) {
      if (window.rule !== 'latest_campaign') {
        throw new DcOcfError('window_rule_unsupported');
      }
      const year = window.cycle;
      if (year > Number(ctx.today.slice(0, 4))) {
        return;
      }
      const reader = await ensureFields(ctx);
      const wanted = new Set(window.filerIds);
      const filers = (await readFilers(ctx)).filter(
        (filer) => wanted.has(filer.filerId) && filer.electionYear === year,
      );
      const byCommittee = new Map<string, DcFiler>();
      for (const filer of filers) {
        for (const own of filer.committees) {
          byCommittee.set(`${own.committee}\u0000${nameKey(own.candidate ?? '')}`, filer);
        }
      }
      const filerOf: DcFilerOf = (committee, candidate) =>
        byCommittee.get(`${committee}\u0000${nameKey(candidate ?? '')}`) ?? null;
      const committees = [
        ...new Set(filers.flatMap((filer) => filer.committees.map((own) => own.committee))),
      ].sort(byteOrder);
      const sums = new IndividualSums(tally, byteOrder);
      for (let at = 0; at < committees.length; at += COMMITTEE_CHUNK) {
        const chunk = committees.slice(at, at + COMMITTEE_CHUNK);
        for await (const page of receiptPages(ctx, year, chunk)) {
          for (const row of page) {
            const outcome = parseDcRow(row, filerOf, reader);
            if (outcome.kind === 'drop') {
              bump(dropped, outcome.reason);
            } else if (outcome.kind === 'individual') {
              sums.add(outcome);
            } else {
              yield {
                filerId: outcome.filerId,
                reportId: outcome.reportId,
                date: outcome.date,
                amountCents: outcome.amountCents,
                contributorClass: outcome.contributorClass,
                organisationName: outcome.organisationName,
                industryKey: outcome.industryKey,
                contributorsCapped: null,
              } satisfies StateContributionRow;
            }
          }
        }
      }
      yield* sums.rows();
    },

    report() {
      const datasets: Record<
        string,
        { edition: string; downloaded_on: string; source_url: string }
      > = {};
      if (today !== null && edition !== undefined) {
        datasets[DC_CF_DATASET] = {
          edition: edition ?? today,
          downloaded_on: today,
          source_url: DC_LAYER,
        };
      }
      return {
        datasets,
        rowsRead,
        requests,
        duplicatesRemoved: 0,
        rowsDropped: Object.entries(dropped)
          .filter(([, count]) => count > 0)
          .sort(([a], [b]) => byteOrder(a, b))
          .map(([reason, count]) => ({ reason, count })),
        categoryCents: tally.snapshot(),
      };
    },
  };
  return adapter;
}

export const dcOcfEntry: StateAdapterEntry = {
  id: 'dc-ocf',
  state: DC_SCOPE,
  scope: DC_SCOPE,
  profile: dcOcfProfile,
  create: (classifier) => createDcOcfAdapter({ classifier }),
};
