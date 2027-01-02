// The open-data city finance and lobbying portals: the survey of nine city systems, and the readers
// built for the ones that publish structured, reusable data.
//
// - Austin, Texas (scope TX-AUS): the City Clerk's campaign finance datasets on the city's Socrata
//   portal, read as a local-scope funding adapter (PIPE-money-state). Candidates file Texas
//   candidate/officeholder reports (COH), corrected by correction affidavits (CORCOH) that re-file
//   the whole report; only the latest version of each report is read (`superseded_original`). The
//   report detail set is the second source (D-944): a report's total of political contributions
//   less its unitemised line equals the itemised rows of its current version.
// - Chicago (Board of Ethics) and Montgomery County, Maryland (Ethics Commission): lobbying
//   employer-years in the state lobbying adapter shape (PIPE-money-lobbying-state).
//
// Every request goes through the fetcher and every reply is parsed in memory; nothing is stored.
// No query selects a contributor's address, ZIP code, city or phone, an individual's name, or a
// lobbyist's address, phone or email (D-084). An individual's employer and occupation reach the
// contributor classifier inside the parser and are dropped (D-946). No name is logged.
import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';
import { looksLikePersonName, looksPersonal } from '@citizenrun/shared';
import { loadSources } from '../lib/data-files.ts';
import type { SourceEntry } from '../lib/data-files.ts';
import type { FetchRequest, StreamResult } from '../lib/fetch/types.ts';
import type { RunContext, StageResult } from '../lib/runner.ts';
import { AmountFormatError, parseCents } from './amounts.ts';
import { filedCents, nameEmployerId } from './lobbying-repeats.ts';
import { editionsDiffer, storedEditions } from './lobbying-state/editions.ts';
import { LobbyDatasetError } from './lobbying-state/types.ts';
import type {
  LobbyAdapterReport,
  LobbyEmployerYear,
  LobbyOfficialRecord,
  StateLobbyingAdapter,
  StateLobbyingAdapterEntry,
} from './lobbying-state/types.ts';
import {
  CategoryCentsTally,
  IndividualSums,
  NO_CATEGORY,
  organisationProposal,
  unclassifiedStateClassifier,
} from './state/rows-individuals.ts';
import type { IndividualPart } from './state/rows-individuals.ts';
import { STATE_MONEY_FIRST_YEAR } from './state/scope.ts';
import type {
  AdapterReport,
  ContributorCategory,
  StateAdapterEntry,
  StateAdapterProfile,
  StateClassifier,
  StateContributionRow,
  StateFiledReport,
  StateFiler,
  StateMoneyAdapter,
  StateSummaryRow,
  StateWindow,
} from './state/types.ts';

// ---------------------------------------------------------------------------------------------
// The register ids

export const AUS_TRANSACTIONS = 'tx-austincf-transactions';
export const AUS_REPORTS = 'tx-austincf-reports';
export const DAL_TRANSACTIONS = 'tx-dallascf-transactions';
export const CHI_LOBBY_COMPENSATION = 'il-chicago-lobby-compensation';
export const CHI_LOBBY_CONTRIBUTIONS = 'il-chicago-lobby-contributions';
export const MOCO_LOBBY_ACTIVITY = 'md-moco-lobby-activity';
export const PHL_CAMPAIGN_FINANCE = 'pa-phila-campfin';
export const PDX_LOBBYING = 'or-portland-lobbying';

/** The data/sources.yaml entries this module reads. */
export const SOURCE_IDS = [
  AUS_TRANSACTIONS,
  AUS_REPORTS,
  DAL_TRANSACTIONS,
  CHI_LOBBY_COMPENSATION,
  CHI_LOBBY_CONTRIBUTIONS,
  MOCO_LOBBY_ACTIVITY,
] as const;

// ---------------------------------------------------------------------------------------------
// The survey

export type CityPortalStatus = 'finance_adapter' | 'lobbying_adapter' | 'state_system' | 'not_read';

/** Why a portal is not read by an adapter of this module. */
export type CityPortalReason =
  'terms' | 'blocked' | 'historical_only' | 'no_open_data' | 'state_system';

export type CityPortal = {
  readonly city: string;
  readonly state: string;
  /** The money scope of a finance adapter; null otherwise. */
  readonly scope: string | null;
  readonly status: CityPortalStatus;
  /** The data/sources.yaml ids read, or recorded with `adapter: none`. */
  readonly sourceIds: readonly string[];
  readonly hosts: readonly string[];
  /** Null for a portal an adapter reads. */
  readonly reason: CityPortalReason | null;
  readonly note: string;
};

/** The nine city systems surveyed, as checked through the fetcher on 2026-12-22. */
export const CITY_PORTALS: readonly CityPortal[] = [
  {
    city: 'Philadelphia',
    state: 'PA',
    scope: null,
    status: 'not_read',
    sourceIds: [PHL_CAMPAIGN_FINANCE],
    hosts: ['phl.carto.com', 'opendataphilly.org'],
    reason: 'terms',
    note: "The Board of Ethics' campaign finance tables (2019 on) are on the city's Carto service; the dataset page binds every use to the City's terms of use, which prohibit distribution or republication without the City's written permission.",
  },
  {
    city: 'Denver',
    state: 'CO',
    scope: null,
    status: 'not_read',
    sourceIds: [],
    hosts: ['opendata-geospatialdenver.hub.arcgis.com'],
    reason: 'historical_only',
    note: 'The only open dataset is a 1.27 GB zip of 2002 to 2022 summary data (last changed 2024-12) with no licence stated; current filings are in a script application.',
  },
  {
    city: 'Austin',
    state: 'TX',
    scope: 'TX-AUS',
    status: 'finance_adapter',
    sourceIds: [AUS_TRANSACTIONS, AUS_REPORTS],
    hosts: ['datahub.austintexas.gov'],
    reason: null,
    note: 'Campaign finance transaction and report detail sets (2022 on), Public Domain. The lobbyist sets file compensation as ranges (7 of 134,683 client rows give an exact amount), so no lobbying adapter is built.',
  },
  {
    city: 'Dallas',
    state: 'TX',
    scope: 'TX-DAL',
    status: 'finance_adapter',
    sourceIds: [DAL_TRANSACTIONS],
    hosts: ['www.dallasopendata.com'],
    reason: null,
    note: 'Campaign finance transactions dataset (ndxz-gccx, 2024 on), Open Data Commons Attribution License; queried without contributor street, ZIP, or individual giver name.',
  },
  {
    city: 'San Diego',
    state: 'CA',
    scope: null,
    status: 'not_read',
    sourceIds: [],
    hosts: ['data.sandiego.gov', 'seshat.datasd.org'],
    reason: 'historical_only',
    note: "The City Clerk's transactions set holds yearly files for 2012 to 2021 only (last changed 2023-09); current filings moved to eFile (not NetFile).",
  },
  {
    city: 'Seattle',
    state: 'WA',
    scope: null,
    status: 'state_system',
    sourceIds: [],
    hosts: ['data.seattle.gov'],
    reason: 'state_system',
    note: "City candidates file with the state Public Disclosure Commission, read under WA's local scope; data.seattle.gov lists no campaign finance or lobbying dataset.",
  },
  {
    city: 'Chicago',
    state: 'IL',
    scope: null,
    status: 'lobbying_adapter',
    sourceIds: [CHI_LOBBY_COMPENSATION, CHI_LOBBY_CONTRIBUTIONS],
    hosts: ['data.cityofchicago.org'],
    reason: null,
    note: "The Board of Ethics' lobbyist compensation (dw2f-w78u) and lobbyist contributions (p9p7-vfqc) sets (2014 on), aggregated strictly by client/recipient and quarter without lobbyist names.",
  },
  {
    city: 'Montgomery County',
    state: 'MD',
    scope: null,
    status: 'lobbying_adapter',
    sourceIds: [MOCO_LOBBY_ACTIVITY],
    hosts: ['data.montgomerycountymd.gov'],
    reason: null,
    note: "The Ethics Commission's lobbying registration and semi-annual activity set (2013 on), Public Domain; county candidates file in Maryland's state system.",
  },
  {
    city: 'Portland',
    state: 'OR',
    scope: null,
    status: 'not_read',
    sourceIds: [PDX_LOBBYING],
    hosts: ['www.portland.gov'],
    reason: 'blocked',
    note: "The Auditor's lobbying page answered 403 to the fetcher; city candidates file in the state's ORESTAR system.",
  },
  {
    city: 'Minneapolis',
    state: 'MN',
    scope: null,
    status: 'not_read',
    sourceIds: [],
    hosts: ['opendata.minneapolismn.gov'],
    reason: 'no_open_data',
    note: "The city's open data hub lists no campaign finance or lobbying dataset.",
  },
];

// ---------------------------------------------------------------------------------------------
// Shared helpers

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/u;
const RESPONSE_MAX_BYTES = 64 * 1024 * 1024;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function oneSpace(value: string): string {
  return value.replace(/\s+/gu, ' ').trim();
}

function bump(counts: Record<string, number>, reason: string, by = 1): void {
  counts[reason] = (counts[reason] ?? 0) + by;
}

function asRecord(row: unknown): Record<string, unknown> | null {
  return typeof row === 'object' && row !== null && !Array.isArray(row)
    ? (row as Record<string, unknown>)
    : null;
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

/** The first ten characters of a floating timestamp, when they are a real calendar date. */
export function dateOf(value: string | null): string | null {
  if (value === null) return null;
  const head = value.slice(0, 10);
  const match = ISO_DATE.exec(head);
  if (match === null) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return month >= 1 && month <= 12 && day >= 1 && day <= days ? head : null;
}

/** A decimal string with at most two decimals once trailing zeros are removed, in cents. */
export function decimalCents(value: string | null): number | null {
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

function rowCount(row: Record<string, unknown>): number {
  const count = text(row, 'row_count');
  return count !== null && /^[0-9]{1,12}$/u.test(count) ? Number(count) : 0;
}

/** `<base>?<params>`, every value encoded by URLSearchParams. */
export function soqlUrl(base: string, params: Readonly<Record<string, string>>): string {
  return `${base}?${new URLSearchParams(params).toString()}`;
}

/** A SoQL list of string literals. */
export function quoted(values: readonly string[]): string {
  return values.map((value) => `'${value.replace(/'/gu, "''")}'`).join(',');
}

/** The SoQL condition of `column`'s dates from `from` to `to` (YYYY-MM-DD), whole days. */
export function datesWhere(column: string, from: string, to: string): string {
  return `${column} between '${from}T00:00:00.000' and '${to}T23:59:59.999'`;
}

function sha16(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex').slice(0, 16);
}

/** The UTC date of an HTTP date header; null when absent or unreadable. */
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
    if (bytes > RESPONSE_MAX_BYTES) {
      body.destroy();
      return null;
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

/** Why one JSON request gave nothing to parse. */
export type JsonFailure = 'refused' | 'failed' | 'too_large' | 'not_json';

type JsonAnswer =
  | { readonly ok: true; readonly json: unknown; readonly lastModified: string | null }
  | { readonly ok: false; readonly failure: JsonFailure };

/**
 * One request streamed through the fetcher and parsed as JSON in memory. A robots, host or
 * challenge refusal, or a 403, is `refused`; another non-2xx answer or transport error `failed`.
 */
async function readJson(ctx: RunContext, req: FetchRequest): Promise<JsonAnswer> {
  const got: { json: unknown; lastModified: string | null; tooLarge: boolean; bad: boolean } = {
    json: undefined,
    lastModified: null,
    tooLarge: false,
    bad: false,
  };
  const result: StreamResult = await ctx.fetcher.stream(req, async (body, meta) => {
    got.lastModified = meta.lastModified;
    if (meta.status < 200 || meta.status > 299) {
      body.destroy();
      return 'abort';
    }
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
  if (got.tooLarge) return { ok: false, failure: 'too_large' };
  if (result.kind !== 'streamed') {
    const refused =
      result.kind === 'disallowed' ||
      result.kind === 'challenge' ||
      (result.kind === 'error' && result.status === 403);
    return { ok: false, failure: refused ? 'refused' : 'failed' };
  }
  if (result.status < 200 || result.status > 299) {
    return { ok: false, failure: result.status === 403 ? 'refused' : 'failed' };
  }
  if (got.bad || got.json === undefined) return { ok: false, failure: 'not_json' };
  return { ok: true, json: got.json, lastModified: got.lastModified };
}

/** The column names of a Socrata metadata reply, computed columns left out; null when unreadable. */
export function metadataColumns(json: unknown): string[] | null {
  const columns = asRecord(json)?.['columns'];
  if (!Array.isArray(columns)) return null;
  return columns
    .map((column) => asRecord(column)?.['fieldName'])
    .filter((name): name is string => typeof name === 'string' && !name.startsWith(':'));
}

/** A Socrata metadata reply's `rowsUpdatedAt` as an ISO instant; null when absent. */
export function metadataEdition(json: unknown): string | null {
  const at = asRecord(json)?.['rowsUpdatedAt'];
  return typeof at === 'number' && Number.isInteger(at) && at > 0
    ? new Date(at * 1000).toISOString()
    : null;
}

// ---------------------------------------------------------------------------------------------
// Austin: offices, reports and versions

export const AUS_SCOPE = 'TX-AUS';
export const AUS_HOST = 'datahub.austintexas.gov';
/** The B-jurisdictions name of the city whose offices the reports name. */
export const AUS_CITY = 'Austin city';

export type AusDatasetId = 'g4yx-aw9r' | 'b2pc-2s8n';
export const AUS_TRANSACTIONS_ID: AusDatasetId = 'g4yx-aw9r';
export const AUS_REPORTS_ID: AusDatasetId = 'b2pc-2s8n';
const AUS_DATASET_SOURCE: Readonly<Record<AusDatasetId, string>> = {
  'g4yx-aw9r': AUS_TRANSACTIONS,
  'b2pc-2s8n': AUS_REPORTS,
};
export const AUS_RESOURCE = (datasetId: AusDatasetId): string =>
  `https://${AUS_HOST}/resource/${datasetId}.json`;
export const AUS_METADATA = (datasetId: AusDatasetId): string =>
  `https://${AUS_HOST}/api/views/${datasetId}.json`;

/**
 * The candidate/officeholder forms: the report (COH) and its correction affidavit (CORCOH, which
 * re-files the whole report under a new id). Committees' and final-designation forms are excluded.
 */
export const AUS_CANDIDATE_FORMS = [
  'COH - Candidate /Officeholder Campaign Finance Report',
  'CORCOH - Correction Affidavit For Candidate/Officeholder',
] as const;

/** True when a report's `form_type` is an Austin candidate COH or CORCOH filing. */
export function isAustinCohForm(formType: string | null): boolean {
  if (formType === null) return false;
  const upper = oneSpace(formType).toUpperCase();
  return (
    upper === 'COH' ||
    upper === 'CORCOH' ||
    upper.startsWith('COH -') ||
    upper.startsWith('CORCOH -') ||
    upper.startsWith('COH ') ||
    upper.startsWith('CORCOH ')
  );
}
export const AUS_CONTRIBUTION_TYPE = 'Contribution';
/** The entity code of a receipt from anyone but an individual: requested by name. */
export const AUS_NAMED_ENTITY = 'ENTITY';

/** The receipts' entity codes as filed; a row with none is unclassified. */
const AUS_CLASSES: Readonly<Record<string, ContributorCategory>> = {
  INDIVIDUAL: 'individual',
  ENTITY: 'organisation',
  '': 'unclassified',
};

/** A report id: `R`, the first day of the period covered (YYYYMMDD), then a filing sequence. */
const AUS_REPORT_ID = /^R(\d{8})\d{1,16}$/u;
/** Report ids per `report_id in(...)`. */
export const AUS_REPORT_CHUNK = 100;
/** SoQL `$limit` per request. */
export const AUS_PAGE_ROWS = 50_000;

export type AustinOffice = {
  readonly officeTypeId: string;
  readonly jurisdictionName: string;
  readonly district: string | null;
};

/**
 * The office an `office_sought` text names: `MAYOR ...` the mayor, `COUNCIL_MBR_DISTRICT_<nn> ...`
 * the council seat of district nn (1 to 10); anything else (`NONE`, blank) none.
 */
export function austinLocalOfficeOf(officeText: string | null): AustinOffice | null {
  if (officeText === null) return null;
  const compared = oneSpace(officeText).toUpperCase();
  const council = /^COUNCIL_MBR_DISTRICT_(\d{1,2})(?:\s|$)/u.exec(compared);
  if (council !== null) {
    const district = Number(council[1]);
    return district >= 1 && district <= 10
      ? { officeTypeId: 'city-council', jurisdictionName: AUS_CITY, district: String(district) }
      : null;
  }
  if (/^MAYOR(?:\s|$)/u.test(compared)) {
    return { officeTypeId: 'mayor', jurisdictionName: AUS_CITY, district: null };
  }
  return null;
}

/** A candidate's name as compared across reports: one space, none before a comma, upper case. */
export function candidateKey(name: string): string {
  return oneSpace(name).replace(/\s+,/gu, ',').toUpperCase();
}

/** Report ids by filing sequence: a report filed later has the greater id. */
export function reportOrder(a: string, b: string): number {
  return a.length - b.length || byteOrder(a, b);
}

/**
 * The versions of one report share their filer, the first day of the period (from the id) and
 * the report type; null for an id not of the published form.
 */
export function reportVersionKey(
  filerId: string,
  reportId: string,
  reportType: string | null,
): string | null {
  const match = AUS_REPORT_ID.exec(reportId);
  return match === null ? null : `${filerId}\u0000${match[1] ?? ''}\u0000${reportType ?? ''}`;
}

/** One filer: a candidate's reports for one office, its current report versions listed. */
export type AustinFiler = StateFiler & { readonly reportIds: readonly string[] };

export type AustinFilerList = {
  readonly filers: AustinFiler[];
  /** Every current report id to its filer. */
  readonly filerOfReport: ReadonlyMap<string, string>;
  /** Contribution rows of the report versions a later version replaced. */
  readonly superseded: number;
  readonly dropped: Record<string, number>;
};

type ReportSeen = { readonly reportType: string | null; rows: number };
type FilerGroup = {
  readonly key: string;
  readonly office: AustinOffice;
  readonly names: Map<string, number>;
  readonly offices: Map<string, number>;
  readonly reports: Map<string, ReportSeen>;
};

function most(counts: ReadonlyMap<string, number>): string | null {
  let chosen: { value: string; rows: number } | null = null;
  for (const [value, count] of [...counts].sort(([a], [b]) => byteOrder(a, b))) {
    if (chosen === null || count > chosen.rows) chosen = { value, rows: count };
  }
  return chosen?.value ?? null;
}

/**
 * The candidates' reports, as filers. Each input row is one (filer name, office text, report,
 * report type) with its contribution rows counted. A row with no name or an unreadable report id
 * is dropped as `filer_invalid`. The reports of one candidate (by `candidateKey`), office and
 * district are one filer, whose id is a hash of that key; its name and office text are the
 * spellings with most rows (ties: byte order). A report whose office text names no covered office
 * joins the candidate's filer when the candidate has exactly one, else is dropped as
 * `office_not_covered`; a report claimed by two filers is dropped as `report_ambiguous`. Of the
 * versions of one report (`reportVersionKey`) only the last filed is current.
 */
export function parseAustinReportRows(rows: readonly unknown[]): AustinFilerList {
  const dropped: Record<string, number> = {};
  const groups = new Map<string, FilerGroup>();
  const uncovered: { candidate: string; name: string; reportId: string; seen: ReportSeen }[] = [];
  const add = (group: FilerGroup, reportId: string, seen: ReportSeen): void => {
    const known = group.reports.get(reportId);
    if (known === undefined) group.reports.set(reportId, { ...seen });
    else known.rows += seen.rows;
  };
  for (const raw of rows) {
    const row = asRecord(raw);
    const name = row === null ? null : text(row, 'filer_name');
    const reportId = row === null ? null : text(row, 'report_id');
    if (row === null || name === null || reportId === null || !AUS_REPORT_ID.test(reportId)) {
      bump(dropped, 'filer_invalid', row === null ? 1 : Math.max(rowCount(row), 1));
      continue;
    }
    const count = Math.max(rowCount(row), 1);
    const seen: ReportSeen = { reportType: text(row, 'report_type'), rows: count };
    const officeText = text(row, 'office_sought');
    const office = austinLocalOfficeOf(officeText);
    const candidate = candidateKey(name);
    const spelling = oneSpace(name).replace(/\s+,/gu, ',');
    if (office === null || officeText === null) {
      uncovered.push({ candidate, name: spelling, reportId, seen });
      continue;
    }
    const key = `${candidate}\u0000${office.officeTypeId}\u0000${office.district ?? ''}`;
    let group = groups.get(key);
    if (group === undefined) {
      group = { key, office, names: new Map(), offices: new Map(), reports: new Map() };
      groups.set(key, group);
    }
    group.names.set(spelling, (group.names.get(spelling) ?? 0) + count);
    const officeSpelling = oneSpace(officeText);
    group.offices.set(officeSpelling, (group.offices.get(officeSpelling) ?? 0) + count);
    add(group, reportId, seen);
  }
  const byCandidate = new Map<string, FilerGroup[]>();
  for (const group of groups.values()) {
    const candidate = group.key.slice(0, group.key.indexOf('\u0000'));
    byCandidate.set(candidate, [...(byCandidate.get(candidate) ?? []), group]);
  }
  for (const report of uncovered) {
    const own = byCandidate.get(report.candidate) ?? [];
    const only = own.length === 1 ? own[0] : undefined;
    if (only === undefined) {
      bump(dropped, 'office_not_covered', report.seen.rows);
      continue;
    }
    add(only, report.reportId, report.seen);
  }
  // A report id claimed by two filers is dropped from both.
  const claims = new Map<string, number>();
  for (const group of groups.values()) {
    for (const reportId of group.reports.keys()) {
      claims.set(reportId, (claims.get(reportId) ?? 0) + 1);
    }
  }
  const filers: AustinFiler[] = [];
  const filerOfReport = new Map<string, string>();
  let superseded = 0;
  for (const group of groups.values()) {
    const filerId = sha16(group.key);
    const latest = new Map<string, string>();
    for (const [reportId, seen] of group.reports) {
      if ((claims.get(reportId) ?? 0) > 1) {
        bump(dropped, 'report_ambiguous', seen.rows);
        continue;
      }
      const version = reportVersionKey(filerId, reportId, seen.reportType);
      if (version === null) continue;
      const known = latest.get(version);
      if (known === undefined || reportOrder(reportId, known) > 0) latest.set(version, reportId);
    }
    const current = new Set(latest.values());
    for (const [reportId, seen] of group.reports) {
      if ((claims.get(reportId) ?? 0) <= 1 && !current.has(reportId)) superseded += seen.rows;
    }
    const candidateName = most(group.names);
    if (candidateName === null || current.size === 0) continue;
    const reportIds = [...current].sort(reportOrder);
    for (const reportId of reportIds) filerOfReport.set(reportId, filerId);
    filers.push({
      filerId,
      officeText: most(group.offices),
      district: group.office.district,
      candidateName,
      electionYear: null,
      jurisdictionText: null,
      reportIds,
    });
  }
  return {
    filers: filers.sort((a, b) => byteOrder(a.filerId, b.filerId)),
    filerOfReport,
    superseded,
    dropped,
  };
}

// ---------------------------------------------------------------------------------------------
// Austin: receipts and summaries

/** What a parser needs to classify an individual inside it: the run's classifier. */
export type AustinReader = { readonly classifier: StateClassifier };

/** What one page of receipts gave. */
export type AustinParsed = {
  readonly named: StateContributionRow[];
  readonly parts: IndividualPart[];
  readonly dropped: Record<string, number>;
  /** Filers with a dropped row the report's total counts: their summaries are withheld. */
  readonly withheld: Set<string>;
  /** Per report, the itemised cents kept: the first source of the reconciliation. */
  readonly itemised: Map<string, number>;
};

function emptyParsed(): AustinParsed {
  return { named: [], parts: [], dropped: {}, withheld: new Set(), itemised: new Map() };
}

type Drop = { readonly reason: string; readonly withholds: boolean };

/**
 * The drop a receipt calls for, or null: a pledge (not received, and not in the report's total),
 * a returned or negative amount (the total counts it, so the filer's summary is withheld), a zero.
 */
function dropOf(row: Record<string, unknown>, cents: number | null): Drop | null {
  if ((text(row, 'schedule_reported') ?? '').toUpperCase().includes('PLEDGE')) {
    return { reason: 'pledge', withholds: false };
  }
  if (cents !== null && cents < 0) return { reason: 'refund', withholds: true };
  if (cents === 0) return { reason: 'zero_amount', withholds: false };
  return null;
}

function addItemised(out: AustinParsed, reportId: string, cents: number): void {
  out.itemised.set(reportId, (out.itemised.get(reportId) ?? 0) + cents);
}

/**
 * One page of the named query: receipts from an entity. A row of a report no filer holds is
 * dropped as `filer_not_listed`; a row whose date or amount cannot be read as `row_invalid`, which
 * withholds its filer. The organisation's filed name is kept and classified unless it holds an
 * address, a phone or an email, or has a person's `LAST, FIRST` shape (`organisation_name_withheld`).
 */
export function parseAustinNamedRows(
  rows: readonly unknown[],
  filerOf: (reportId: string) => string | null,
  reader: AustinReader = { classifier: unclassifiedStateClassifier() },
): AustinParsed {
  const out = emptyParsed();
  for (const raw of rows) {
    const row = asRecord(raw);
    const reportId = row === null ? null : text(row, 'report_id');
    const filerId = reportId === null ? null : filerOf(reportId);
    if (row === null || reportId === null || filerId === null) {
      bump(out.dropped, row === null ? 'row_invalid' : 'filer_not_listed');
      continue;
    }
    const cents = decimalCents(text(row, 'transaction_amount'));
    const drop = dropOf(row, cents);
    if (drop !== null) {
      bump(out.dropped, drop.reason);
      if (drop.withholds) out.withheld.add(filerId);
      continue;
    }
    const date = dateOf(text(row, 'transaction_date'));
    if (cents === null || date === null) {
      bump(out.dropped, 'row_invalid');
      out.withheld.add(filerId);
      continue;
    }
    const filed = text(row, 'transactor_name');
    const named = filed !== null && !looksPersonal(filed) && !looksLikePersonName(filed);
    if (filed !== null && !named) bump(out.dropped, 'organisation_name_withheld');
    const organisationName = named ? oneSpace(filed) : null;
    out.named.push({
      filerId,
      reportId,
      date,
      amountCents: cents,
      contributorClass: text(row, 'entity') ?? '',
      organisationName,
      industryKey: organisationProposal(reader.classifier, organisationName, cents),
      contributorsCapped: null,
    });
    addItemised(out, reportId, cents);
  }
  return out;
}

/**
 * One page of the server sums: receipts from individuals (and rows filing no entity code), summed
 * per report, code, schedule and the individual's employer and occupation, which go to the
 * classifier and are dropped here. The drops are those of `parseAustinNamedRows`.
 */
export function parseAustinSumRows(
  rows: readonly unknown[],
  filerOf: (reportId: string) => string | null,
  reader: AustinReader = { classifier: unclassifiedStateClassifier() },
): AustinParsed {
  const out = emptyParsed();
  for (const raw of rows) {
    const row = asRecord(raw);
    const count = row === null ? 1 : Math.max(rowCount(row), 1);
    const reportId = row === null ? null : text(row, 'report_id');
    const filerId = reportId === null ? null : filerOf(reportId);
    if (row === null || reportId === null || filerId === null) {
      bump(out.dropped, row === null ? 'row_invalid' : 'filer_not_listed', count);
      continue;
    }
    const cents = decimalCents(text(row, 'amount_sum'));
    const drop = dropOf(row, cents);
    if (drop !== null) {
      bump(out.dropped, drop.reason, count);
      if (drop.withholds) out.withheld.add(filerId);
      continue;
    }
    const date = dateOf(text(row, 'last_date'));
    if (cents === null || date === null) {
      bump(out.dropped, 'row_invalid', count);
      out.withheld.add(filerId);
      continue;
    }
    const code = text(row, 'entity') ?? '';
    const individual = AUS_CLASSES[code] === 'individual';
    const category = individual
      ? reader.classifier.classify(
          {
            kind: 'individual',
            employer: text(row, 'transactor_employer'),
            occupation: text(row, 'transactor_occupation'),
          },
          null,
          cents,
        )
      : NO_CATEGORY;
    out.parts.push({
      filerId,
      contributorClass: code,
      reportId,
      date,
      amountCents: cents,
      category,
      classified: individual,
      contributor: null,
      counted: false,
    });
    addItemised(out, reportId, cents);
  }
  return out;
}

/**
 * The report detail rows as summary rows. A row of a report that is not current (a version a
 * later one replaced, or a report no filer holds) is dropped as `summary_not_current`; a row whose
 * period or total cannot be read withholds its filer, as does any filer in `withheld`
 * (`summary_withheld`). The contributions are the report's total of political contributions, the
 * unitemised cents its unitemised line (null when the report states none).
 */
export function parseAustinSummaryRows(
  rows: readonly unknown[],
  filerOf: (reportId: string) => string | null,
  withheld: ReadonlySet<string>,
): { rows: StateSummaryRow[]; dropped: Record<string, number> } {
  const dropped: Record<string, number> = {};
  type DatedSummary = {
    readonly row: StateSummaryRow;
    readonly dateFiled: string;
    readonly isCorrection: boolean;
  };
  const byPeriod = new Map<string, DatedSummary>();
  const unreadable = new Set<string>();
  for (const raw of rows) {
    const row = asRecord(raw);
    const reportId = row === null ? null : text(row, 'report_id');
    const filerId = reportId === null ? null : filerOf(reportId);
    if (row === null || reportId === null || filerId === null) {
      bump(dropped, 'summary_not_current');
      continue;
    }
    const formType = text(row, 'form_type');
    if (formType !== null && !isAustinCohForm(formType)) {
      bump(dropped, 'summary_not_coh');
      continue;
    }
    const periodFrom = dateOf(text(row, 'period_from'));
    const periodTo = dateOf(text(row, 'period_to'));
    const total = decimalCents(text(row, 'contrib_total'));
    const unitemisedText = text(row, 'unitemized_contrib_total');
    const unitemised = decimalCents(unitemisedText);
    if (
      periodFrom === null ||
      periodTo === null ||
      total === null ||
      (unitemisedText !== null && unitemised === null)
    ) {
      bump(dropped, 'summary_invalid');
      unreadable.add(filerId);
      continue;
    }
    const dateFiled = dateOf(text(row, 'date_filed')) ?? periodTo;
    const isCorrection = formType !== null && oneSpace(formType).toUpperCase().startsWith('CORCOH');
    const candidate: DatedSummary = {
      row: {
        filerId,
        reportId,
        periodFrom,
        periodTo,
        contributionsCents: total,
        unitemisedCents: unitemised,
      },
      dateFiled,
      isCorrection,
    };
    const periodKey = `${filerId}\u0000${periodFrom}\u0000${periodTo}`;
    const existing = byPeriod.get(periodKey);
    if (existing !== undefined) {
      bump(dropped, 'summary_period_superseded');
      const newer =
        candidate.dateFiled > existing.dateFiled ||
        (candidate.dateFiled === existing.dateFiled &&
          ((candidate.isCorrection && !existing.isCorrection) ||
            (candidate.isCorrection === existing.isCorrection &&
              reportOrder(candidate.row.reportId, existing.row.reportId) > 0)));
      if (!newer) continue;
    }
    byPeriod.set(periodKey, candidate);
  }
  const out: StateSummaryRow[] = [];
  for (const { row } of byPeriod.values()) {
    if (withheld.has(row.filerId) || unreadable.has(row.filerId)) {
      bump(dropped, 'summary_withheld');
      continue;
    }
    out.push(row);
  }
  return { rows: out.sort((a, b) => reportOrder(a.reportId, b.reportId)), dropped };
}

/**
 * Parses Austin `b2pc-2s8n` report detail rows into `StateFiledReport` entries carrying raised
 * (`contrib_total`), spent (`expend_total`), ending cash (`contrib_balance`), and outstanding
 * loans (`outstand_loan`) with covered periods and filing dates.
 * - Filters strictly to `COH` and `CORCOH` forms.
 * - Deduplicates repeated periods per filer by keeping the newest `date_filed` (with `CORCOH`
 *   breaking ties), so cycle sums never double-count amended/duplicate periods and ending cash
 *   comes from the newest `period_to`, then newest `date_filed`.
 */
export function parseAustinFiledReports(
  rows: readonly unknown[],
  filerOf: (reportId: string) => string | null,
): { reports: StateFiledReport[]; dropped: Record<string, number>; superseded: number } {
  const dropped: Record<string, number> = {};
  let superseded = 0;
  type Entry = {
    readonly report: StateFiledReport;
    readonly dateFiled: string;
    readonly isCorrection: boolean;
  };
  const byPeriod = new Map<string, Entry>();

  for (const raw of rows) {
    const row = asRecord(raw);
    const reportId = row === null ? null : text(row, 'report_id');
    const filerId = reportId === null ? null : filerOf(reportId);
    if (row === null || reportId === null || filerId === null) {
      bump(dropped, 'filed_report_not_current');
      continue;
    }
    const formType = text(row, 'form_type');
    if (formType !== null && !isAustinCohForm(formType)) {
      bump(dropped, 'filed_report_not_coh');
      continue;
    }
    const periodFrom = dateOf(text(row, 'period_from'));
    const periodTo = dateOf(text(row, 'period_to'));
    const contribText = text(row, 'contrib_total');
    const expendText = text(row, 'expend_total');
    const cashText = text(row, 'contrib_balance');
    const loanText = text(row, 'outstand_loan');
    if (contribText === null && expendText === null && cashText === null) {
      bump(dropped, 'filed_report_invalid');
      continue;
    }
    const raisedCents = contribText === null ? 0 : decimalCents(contribText);
    const spentCents = expendText === null ? 0 : decimalCents(expendText);
    const rawCashCents = cashText === null ? null : decimalCents(cashText);
    const closingCashCents = rawCashCents !== null && rawCashCents < 0 ? null : rawCashCents;
    const loanCents = loanText === null ? null : decimalCents(loanText);
    const dateFiled = dateOf(text(row, 'date_filed')) ?? periodTo;
    if (
      periodFrom === null ||
      periodTo === null ||
      dateFiled === null ||
      periodFrom > periodTo ||
      raisedCents === null ||
      spentCents === null ||
      spentCents < 0 ||
      (cashText !== null && rawCashCents === null) ||
      (loanText !== null && loanCents === null)
    ) {
      bump(dropped, 'filed_report_invalid');
      continue;
    }
    const isCorrection = formType !== null && oneSpace(formType).toUpperCase().startsWith('CORCOH');
    const report: StateFiledReport = {
      filerId,
      reportId,
      isAmendment: isCorrection,
      reportName: text(row, 'report_type'),
      periodFrom,
      periodTo,
      reportDate: dateFiled,
      openingCashCents: null,
      raisedCents,
      spentCents,
      closingCashCents,
      ...(loanCents !== null && loanCents >= 0 ? { debtsCents: loanCents } : {}),
      loansIncludedInRaised: false,
      carryForwardIncludedInRaised: false,
    };
    const periodKey = `${filerId}\u0000${periodFrom}\u0000${periodTo}`;
    const existing = byPeriod.get(periodKey);
    if (existing !== undefined) {
      superseded += 1;
      const newer =
        dateFiled > existing.dateFiled ||
        (dateFiled === existing.dateFiled &&
          ((isCorrection && !existing.isCorrection) ||
            (isCorrection === existing.isCorrection &&
              reportOrder(report.reportId, existing.report.reportId) > 0)));
      if (!newer) continue;
    }
    byPeriod.set(periodKey, { report, dateFiled, isCorrection });
  }

  const reports = [...byPeriod.values()]
    .map((entry) => entry.report)
    .sort(
      (a, b) =>
        byteOrder(a.filerId, b.filerId) ||
        byteOrder(a.periodTo, b.periodTo) ||
        byteOrder(a.reportDate, b.reportDate) ||
        reportOrder(a.reportId, b.reportId),
    );
  return { reports, dropped, superseded };
}

/** One report's two sources side by side. */
export type ReportReconciliation = {
  readonly reportId: string;
  readonly filerId: string;
  /** The itemised receipts read for the report, in cents. */
  readonly itemisedCents: number;
  /** The report's own total less its unitemised line, in cents. */
  readonly filedItemisedCents: number;
  readonly agrees: boolean;
};

/**
 * Each summary's report reconciled to the cent: the itemised receipts read for it against its
 * total less its unitemised line (0 when it states none). Sorted by report id.
 */
export function reconcileReports(
  itemised: ReadonlyMap<string, number>,
  summaries: readonly StateSummaryRow[],
): ReportReconciliation[] {
  return summaries
    .map((summary) => {
      const itemisedCents = itemised.get(summary.reportId) ?? 0;
      const filedItemisedCents = summary.contributionsCents - (summary.unitemisedCents ?? 0);
      return {
        reportId: summary.reportId,
        filerId: summary.filerId,
        itemisedCents,
        filedItemisedCents,
        agrees: itemisedCents === filedItemisedCents,
      };
    })
    .sort((a, b) => reportOrder(a.reportId, b.reportId));
}

// ---------------------------------------------------------------------------------------------
// Austin: the queries

/** The report query: per filer name, office text, report and report type, the receipts counted. */
export const AUS_REPORT_SELECT = [
  'filer_name',
  'office_sought',
  'report_id',
  'report_type',
  'count(*) AS row_count',
] as const;
export const AUS_REPORT_GROUP = [
  'filer_name',
  'office_sought',
  'report_id',
  'report_type',
] as const;

/** The named query: an entity's receipt, its filed name read in memory. */
export const AUS_NAMED_SELECT = [
  'report_id',
  'transaction_id',
  'transaction_date',
  'transaction_amount',
  'transactor_name',
  'entity',
  'schedule_reported',
] as const;

/** The summed query: never a name, an address, a city or a ZIP code. */
export const AUS_SUM_GROUP = [
  'report_id',
  'entity',
  'schedule_reported',
  'transactor_employer',
  'transactor_occupation',
] as const;
export const AUS_SUM_SELECT = [
  ...AUS_SUM_GROUP,
  'sum(transaction_amount) AS amount_sum',
  'max(transaction_date) AS last_date',
  'count(*) AS row_count',
] as const;

export const AUS_SUMMARY_SELECT = [
  'report_id',
  'form_type',
  'report_type',
  'period_from',
  'period_to',
  'date_filed',
  'contrib_total',
  'unitemized_contrib_total',
  'expend_total',
  'contrib_balance',
  'outstand_loan',
] as const;

/** Columns named only in a query's conditions. */
const AUS_TRANSACTION_WHERE_COLUMNS = ['form', 'transaction_type'] as const;

function columnOf(item: string): string {
  const head = item.split(/\s+AS\s+/iu)[0] ?? item;
  const inner = /\(([^)]*)\)/u.exec(head);
  return (inner === null ? head : (inner[1] ?? '')).trim();
}

function columnsOf(...lists: readonly (readonly string[])[]): string[] {
  const out = new Set<string>();
  for (const list of lists) {
    for (const item of list) {
      const column = columnOf(item);
      if (column !== '*' && column !== '') out.add(column);
    }
  }
  return [...out].sort(byteOrder);
}

/** Every column each Austin query names; each must be in the metadata and the register's fields. */
export const AUS_COLUMNS: Readonly<Record<AusDatasetId, readonly string[]>> = {
  'g4yx-aw9r': columnsOf(
    AUS_REPORT_SELECT,
    AUS_NAMED_SELECT,
    AUS_SUM_SELECT,
    AUS_TRANSACTION_WHERE_COLUMNS,
  ),
  'b2pc-2s8n': columnsOf(AUS_SUMMARY_SELECT),
};

/** Columns of a contributor's address, city, state or ZIP code: never named by a query. */
export const AUS_NEVER_SELECTED = [
  'transactor_address_2',
  'transactor_city',
  'transactor_state',
  'transactor_zip_code',
  'guarantor_name',
  'guarantor_address_2',
  'guarantor_city',
  'filer_address_2',
  'filer_city',
  'filer_phone',
] as const;

const CANDIDATE_RECEIPTS_WHERE = `form in(${quoted(AUS_CANDIDATE_FORMS)}) AND transaction_type=${quoted([AUS_CONTRIBUTION_TYPE])}`;
const NAMED_WHERE = `entity=${quoted([AUS_NAMED_ENTITY])}`;
const SUMMED_WHERE = `(entity IS NULL OR entity!=${quoted([AUS_NAMED_ENTITY])})`;

function reportList(ids: readonly string[]): string {
  for (const id of ids) {
    if (!AUS_REPORT_ID.test(id)) throw new CityPortalError('report_id_invalid');
  }
  return quoted(ids);
}

/** The year a window's dated rows may reach: never past the run's own year. */
export function windowDates(
  window: StateWindow,
  today: string,
): { from: string; to: string } | null {
  const lastDay = `${today.slice(0, 4)}-12-31`;
  const to = window.to < lastDay ? window.to : lastDay;
  return window.from > to ? null : { from: window.from, to };
}

export type CityPortalFailure =
  | 'request_failed'
  | 'response_invalid'
  | 'response_too_large'
  | 'report_id_invalid'
  | 'window_rule_unsupported';

export class CityPortalError extends Error {
  override readonly name = 'CityPortalError';
  readonly reason: CityPortalFailure;

  constructor(reason: CityPortalFailure, detail = '') {
    super(detail === '' ? reason : `${reason}: ${detail}`);
    this.reason = reason;
  }
}

/** A dataset's columns no longer hold one the adapter names. */
export class CityPortalFieldsChanged extends Error {
  override readonly name = 'CityPortalFieldsChanged';
  readonly reason = 'fields_changed';

  constructor(datasetId: string, column: string) {
    super(`fields_changed: ${datasetId} ${column}`);
  }
}

/**
 * Local people are tried on jurisdiction_office_full_name, then full_name (PIPE-money-state step
 * 2); the reports name city offices only. Every proposal waits for the owner's review (D-583).
 */
export const austinCfProfile: StateAdapterProfile = {
  classes: AUS_CLASSES,
  tiers: ['jurisdiction_office_full_name', 'full_name'],
  chamberOf: () => null,
  statewideOfficeOf: () => null,
  localOfficeOf: (officeText) => austinLocalOfficeOf(officeText),
  termYears: null,
  // A correction affidavit re-files the whole report: only the last version of a report is read.
  duplicateRule: 'superseded_original',
  // A report's document link is a row value, not a function of its id: rows link to the scope's
  // search page.
  reportUrl: () => null,
  nameFormat: 'last_first',
  stateNameTokens: ['AUSTIN', 'ATX'],
  datasets: [AUS_TRANSACTIONS, AUS_REPORTS],
};

/** Each dataset's recorded `fields` list in data/sources.yaml, null when its entry has none. */
export type AusRecordedFields = Readonly<Record<AusDatasetId, readonly string[] | null>>;

async function ausFieldsFromRegister(): Promise<AusRecordedFields> {
  const sources = await loadSources();
  const fieldsOf = (id: string): readonly string[] | null =>
    sources.find((entry) => entry.id === id)?.fields ?? null;
  return { 'g4yx-aw9r': fieldsOf(AUS_TRANSACTIONS), 'b2pc-2s8n': fieldsOf(AUS_REPORTS) };
}

export type AustinCfAdapterOptions = {
  /** The datasets' recorded `fields` lists; read from data/sources.yaml when absent. */
  readonly recordedFields?: () => Promise<AusRecordedFields>;
  /** The run's classifier pass; one that classifies nothing when absent. */
  readonly classifier?: StateClassifier;
  /** Rows per page; AUS_PAGE_ROWS when absent. */
  readonly pageRows?: number;
};

type AustinCfAdapter = StateMoneyAdapter & { report(): AdapterReport };

type WindowRead = {
  readonly rows: StateContributionRow[];
  readonly withheld: ReadonlySet<string>;
  readonly itemised: ReadonlyMap<string, number>;
};

/** One fresh Austin adapter: it remembers its field checks, its filers and its counts. */
export function createAustinCfAdapter(options: AustinCfAdapterOptions = {}): AustinCfAdapter {
  const loadFields = options.recordedFields ?? ausFieldsFromRegister;
  const pageRows = options.pageRows ?? AUS_PAGE_ROWS;
  const reader: AustinReader = { classifier: options.classifier ?? unclassifiedStateClassifier() };
  const tally = new CategoryCentsTally();
  const dropped: Record<string, number> = {};
  const editions = new Map<AusDatasetId, string | null>();
  const reads = new Map<string, Promise<WindowRead>>();
  const reportReads = new Map<
    string,
    Promise<{ readonly rows: unknown[]; readonly filerOf: (reportId: string) => string | null }>
  >();
  let fieldsChecked: Promise<void> | null = null;
  let filerList: Promise<AustinFilerList> | null = null;
  let today: string | null = null;
  let rowsRead = 0;
  let requests = 0;
  let duplicatesRemoved = 0;

  const addDropped = (counts: Readonly<Record<string, number>>): void => {
    for (const [reason, count] of Object.entries(counts)) bump(dropped, reason, count);
  };

  const request = async (
    ctx: RunContext,
    url: string,
    dataset: AusDatasetId | null,
  ): Promise<unknown> => {
    today = ctx.today;
    requests += 1;
    const answer = await readJson(ctx, { url, class: 'api', state: 'TX' });
    if (!answer.ok) {
      throw new CityPortalError(
        answer.failure === 'too_large'
          ? 'response_too_large'
          : answer.failure === 'not_json'
            ? 'response_invalid'
            : 'request_failed',
        answer.failure,
      );
    }
    if (dataset !== null && !editions.has(dataset)) {
      editions.set(dataset, headerDate(answer.lastModified));
    }
    return answer.json;
  };

  /** Every column named is in the metadata and in the recorded field list. */
  const checkFields = async (ctx: RunContext): Promise<void> => {
    const recorded = await loadFields();
    for (const datasetId of [AUS_TRANSACTIONS_ID, AUS_REPORTS_ID]) {
      const columns = metadataColumns(await request(ctx, AUS_METADATA(datasetId), null));
      if (columns === null) throw new CityPortalError('response_invalid', `${datasetId} metadata`);
      const present = new Set(columns);
      const listed = recorded[datasetId];
      if (listed === null) bump(dropped, 'fields_unrecorded');
      const known = listed === null ? null : new Set(listed);
      for (const column of AUS_COLUMNS[datasetId]) {
        if (!present.has(column) || (known !== null && !known.has(column))) {
          throw new CityPortalFieldsChanged(datasetId, column);
        }
      }
    }
  };

  const ensureFields = (ctx: RunContext): Promise<void> => {
    fieldsChecked ??= checkFields(ctx);
    return fieldsChecked;
  };

  /** Every page of a query: a page of exactly `pageRows` rows asks for the next. */
  async function* pages(
    ctx: RunContext,
    dataset: AusDatasetId,
    params: Readonly<Record<string, string>>,
  ): AsyncIterable<unknown[]> {
    for (let offset = 0; ; offset += pageRows) {
      const json = await request(
        ctx,
        soqlUrl(AUS_RESOURCE(dataset), {
          ...params,
          $limit: String(pageRows),
          $offset: String(offset),
        }),
        dataset,
      );
      if (!Array.isArray(json)) throw new CityPortalError('response_invalid', 'not a row set');
      rowsRead += json.length;
      yield json;
      if (json.length < pageRows) return;
    }
  }

  async function all(
    ctx: RunContext,
    dataset: AusDatasetId,
    params: Readonly<Record<string, string>>,
  ): Promise<unknown[]> {
    const rows: unknown[] = [];
    for await (const page of pages(ctx, dataset, params)) {
      for (const row of page) rows.push(row);
    }
    return rows;
  }

  /** The candidates' reports with a receipt dated from the floor's year to the run's year. */
  const readFilers = (ctx: RunContext): Promise<AustinFilerList> => {
    filerList ??= (async () => {
      await ensureFields(ctx);
      const parsed = parseAustinReportRows(
        await all(ctx, AUS_TRANSACTIONS_ID, {
          $select: AUS_REPORT_SELECT.join(','),
          $where: `${CANDIDATE_RECEIPTS_WHERE} AND ${datesWhere('transaction_date', `${String(STATE_MONEY_FIRST_YEAR)}-01-01`, `${ctx.today.slice(0, 4)}-12-31`)}`,
          $group: AUS_REPORT_GROUP.join(','),
          $order: AUS_REPORT_GROUP.join(','),
        }),
      );
      addDropped(parsed.dropped);
      duplicatesRemoved = parsed.superseded;
      ctx.log.info('austin_cf.filers', {
        filers: parsed.filers.length,
        reports: parsed.filerOfReport.size,
        superseded_rows: parsed.superseded,
        not_covered: parsed.dropped['office_not_covered'] ?? 0,
      });
      return parsed;
    })();
    return filerList;
  };

  /** The window's filers' current reports, and the report-to-filer map. */
  const windowReports = async (
    ctx: RunContext,
    window: StateWindow,
  ): Promise<{ reportIds: string[]; filerOf: (reportId: string) => string | null }> => {
    const wanted = new Set(window.filerIds);
    const byReport = new Map<string, string>();
    for (const filer of (await readFilers(ctx)).filers) {
      if (!wanted.has(filer.filerId)) continue;
      for (const reportId of filer.reportIds) byReport.set(reportId, filer.filerId);
    }
    return {
      reportIds: [...byReport.keys()].sort(reportOrder),
      filerOf: (reportId) => byReport.get(reportId) ?? null,
    };
  };

  /** One read per window: the named receipts and the server sums of the window's reports. */
  const readWindow = (ctx: RunContext, window: StateWindow): Promise<WindowRead> => {
    if (window.rule === 'latest_campaign') {
      return Promise.reject(new CityPortalError('window_rule_unsupported'));
    }
    const key = `${window.from}|${window.to}|${window.filerIds.join(',')}`;
    let read = reads.get(key);
    if (read === undefined) {
      read = (async (): Promise<WindowRead> => {
        const dates = windowDates(window, ctx.today);
        if (dates === null) return { rows: [], withheld: new Set(), itemised: new Map() };
        const { reportIds, filerOf } = await windowReports(ctx, window);
        const named: StateContributionRow[] = [];
        const sums = new IndividualSums(tally, reportOrder);
        const withheld = new Set<string>();
        const itemised = new Map<string, number>();
        const take = (parsed: AustinParsed): void => {
          addDropped(parsed.dropped);
          for (const row of parsed.named) named.push(row);
          for (const part of parsed.parts) sums.add(part);
          for (const filerId of parsed.withheld) withheld.add(filerId);
          for (const [reportId, cents] of parsed.itemised) {
            itemised.set(reportId, (itemised.get(reportId) ?? 0) + cents);
          }
        };
        const inWindow = datesWhere('transaction_date', dates.from, dates.to);
        for (let at = 0; at < reportIds.length; at += AUS_REPORT_CHUNK) {
          const ids = reportList(reportIds.slice(at, at + AUS_REPORT_CHUNK));
          const where = `report_id in(${ids}) AND ${CANDIDATE_RECEIPTS_WHERE} AND ${inWindow}`;
          for await (const page of pages(ctx, AUS_TRANSACTIONS_ID, {
            $select: AUS_NAMED_SELECT.join(','),
            $where: `${where} AND ${NAMED_WHERE}`,
            $order: 'report_id,transaction_id',
          })) {
            take(parseAustinNamedRows(page, filerOf, reader));
          }
          for await (const page of pages(ctx, AUS_TRANSACTIONS_ID, {
            $select: AUS_SUM_SELECT.join(','),
            $where: `${where} AND ${SUMMED_WHERE}`,
            $group: AUS_SUM_GROUP.join(','),
            $order: AUS_SUM_GROUP.join(','),
          })) {
            take(parseAustinSumRows(page, filerOf, reader));
          }
        }
        const rows = [...named, ...sums.rows()].sort(
          (a, b) => byteOrder(a.filerId, b.filerId) || reportOrder(a.reportId, b.reportId),
        );
        return { rows, withheld, itemised };
      })();
      reads.set(key, read);
    }
    return read;
  };

  const readWindowReports = (
    ctx: RunContext,
    window: StateWindow,
  ): Promise<{
    readonly rows: unknown[];
    readonly filerOf: (reportId: string) => string | null;
  }> => {
    const key = `${window.from}|${window.to}|${window.filerIds.join(',')}`;
    let pending = reportReads.get(key);
    if (pending === undefined) {
      pending = (async () => {
        const dates = windowDates(window, ctx.today);
        const { reportIds, filerOf } = await windowReports(ctx, window);
        if (dates === null) return { rows: [], filerOf };
        const rows: unknown[] = [];
        for (let at = 0; at < reportIds.length; at += AUS_REPORT_CHUNK) {
          const ids = reportList(reportIds.slice(at, at + AUS_REPORT_CHUNK));
          for await (const page of pages(ctx, AUS_REPORTS_ID, {
            $select: AUS_SUMMARY_SELECT.join(','),
            $where: `report_id in(${ids}) AND form_type in(${quoted(AUS_CANDIDATE_FORMS)}) AND ${datesWhere('period_to', dates.from, dates.to)}`,
            $order: 'period_to DESC,date_filed DESC,report_id DESC',
          })) {
            for (const row of page) rows.push(row);
          }
        }
        return { rows, filerOf };
      })();
      reportReads.set(key, pending);
    }
    return pending;
  };

  const adapter: AustinCfAdapter = {
    id: 'tx-austincf',
    state: 'TX',

    async *filers(ctx) {
      for (const filer of (await readFilers(ctx)).filers) {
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
      yield* (await readWindow(ctx, window)).rows;
    },

    async *summaries(ctx, window: StateWindow) {
      const { withheld, itemised } = await readWindow(ctx, window);
      const { rows, filerOf } = await readWindowReports(ctx, window);
      const parsed = parseAustinSummaryRows(rows, filerOf, withheld);
      addDropped(parsed.dropped);
      const reconciled = reconcileReports(itemised, parsed.rows);
      ctx.log.info('austin_cf.reconciled', {
        reports: reconciled.length,
        agree: reconciled.filter((row) => row.agrees).length,
        disagree: reconciled.filter((row) => !row.agrees).length,
      });
      yield* parsed.rows;
    },

    async *filedReports(ctx, window: StateWindow) {
      const { rows, filerOf } = await readWindowReports(ctx, window);
      const parsed = parseAustinFiledReports(rows, filerOf);
      addDropped(parsed.dropped);
      yield* parsed.reports;
    },

    report() {
      const datasets: Record<
        string,
        { edition: string; downloaded_on: string; source_url: string }
      > = {};
      if (today !== null) {
        for (const [datasetId, edition] of editions) {
          datasets[AUS_DATASET_SOURCE[datasetId]] = {
            edition: edition ?? today,
            downloaded_on: today,
            source_url: AUS_RESOURCE(datasetId),
          };
        }
      }
      return {
        datasets,
        rowsRead,
        requests,
        duplicatesRemoved,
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

/** Austin's entry for the state adapter registry: scope TX-AUS. */
export const austinCfEntry: StateAdapterEntry = {
  id: 'tx-austincf',
  state: 'TX',
  scope: AUS_SCOPE,
  profile: austinCfProfile,
  create: (classifier) => createAustinCfAdapter({ classifier }),
};

// ---------------------------------------------------------------------------------------------
// Dallas campaign finance (TX-DAL, Socrata ndxz-gccx)

export const DAL_SCOPE = 'TX-DAL';
export const DAL_HOST = 'www.dallasopendata.com';
export const DAL_DATASET_ID = 'ndxz-gccx';
export const DAL_RESOURCE = `https://${DAL_HOST}/resource/${DAL_DATASET_ID}.json`;
export const DAL_PAGE_ROWS = 5000;
const DAL_MAX_BYTES = 50_000_000;

/** Non-PII Socrata columns requested from Dallas's campaign finance dataset. */
export const DAL_COLUMNS = [
  'candidate_name',
  'record_type',
  'transaction_date',
  'amount',
  'contact_type',
  'entity_name',
  'report_id',
  'transaction_id',
  'filing_date',
  'office_sought',
  'district',
  'election_date',
] as const;

/** Columns that hold contributor address or personal giver identity and are NEVER requested. */
export const DAL_NEVER_SELECTED = [
  'first_name',
  'last_name',
  'contributor_name',
  'street',
  'address',
  'city',
  'zip',
  'zip_code',
  'phone',
  'email',
] as const;

const DAL_CLASSES: Readonly<Record<string, ContributorCategory>> = {
  INDIVIDUAL: 'individual',
  ENTITY: 'organisation',
  PAC: 'organisation',
  SELF: 'self',
  UNCLASSIFIED: 'unclassified',
};

const DAL_CONTRIBUTION_TYPES = /\b(?:CONTRIBUTION|IN[- ]?KIND|MONETARY|RECEIPT|COH)\b/iu;
const DAL_NON_CONTRIBUTION_TYPES =
  /\b(?:EXPENDITURE|DISBURSEMENT|LOAN|TRANSFER|REFUND|RETURNED|INTEREST|PLEDGE)\b/iu;
const DAL_OWN_COMMITTEE_CUE =
  /\b(?:CAMPAIGN|CANDIDATE|CARRYOVER|COMMITTEE|ELECT|EXPLORATORY|FOR|FRIENDS|REELECT|TRANSFER)\b/u;
const DAL_ORG_CUE =
  /\b(?:INC|LLC|LLP|CORP|CORPORATION|COMPANY|CO|ASSOCIATES|PARTNERS|GROUP|BANK|TRUST|INSURANCE|LAW|FIRM|PARTY|PAC|UNION|ASSOCIATION|FUND)\b/u;

/** Maps a Dallas office string to a local office type and district under Dallas city. */
export function dallasLocalOfficeOf(officeText: string | null): {
  readonly officeTypeId: string;
  readonly jurisdictionName: string;
  readonly district: string | null;
} | null {
  if (officeText === null) return null;
  const text = officeText.replace(/\s+/gu, ' ').trim();
  if (text === '') return null;
  const upper = text.toUpperCase();
  if (/\bMAYOR\b/u.test(upper) || /\bPLACE\s*15\b/u.test(upper)) {
    return { officeTypeId: 'mayor', jurisdictionName: 'Dallas city', district: null };
  }
  const distMatch = /\b(?:DISTRICT|DIST\.?|PLACE)\s*#?\s*0?(\d{1,2})\b/iu.exec(text);
  if (distMatch?.[1] !== undefined) {
    const num = Number(distMatch[1]);
    if (num >= 1 && num <= 14) {
      return {
        officeTypeId: 'city-council',
        jurisdictionName: 'Dallas city',
        district: String(num),
      };
    }
  }
  if (/\bCOUNCIL\b/u.test(upper)) {
    return { officeTypeId: 'city-council', jurisdictionName: 'Dallas city', district: null };
  }
  return null;
}

/** Stable Dallas filer identifier derived from the normalised candidate name. */
export function dallasFilerId(candidateName: string): string {
  const clean = candidateName.replace(/\s+/gu, ' ').trim().toUpperCase();
  return `DAL-${createHash('sha256').update(clean).digest('hex').slice(0, 12)}`;
}

export const dallasCfProfile: StateAdapterProfile = {
  classes: DAL_CLASSES,
  tiers: ['jurisdiction_office_full_name', 'full_name'],
  chamberOf: () => null,
  termYears: null,
  localOfficeOf: (officeText) => dallasLocalOfficeOf(officeText),
  duplicateRule: 'superseded_original',
  reportUrl: () => null,
  nameFormat: 'first_last',
  stateNameTokens: ['TX', 'TEXAS', 'DALLAS'],
  datasets: [DAL_TRANSACTIONS],
};

export type DallasCfOptions = {
  readonly sources?: () => Promise<readonly SourceEntry[]>;
  readonly classifier?: StateClassifier;
  readonly pageRows?: number;
};

type DallasCfAdapter = StateMoneyAdapter & { report(): AdapterReport };

type DallasRawRow = Record<string, unknown>;

function dalStr(row: DallasRawRow, key: string): string {
  const value = row[key];
  if (typeof value === 'string') return value.replace(/\s+/gu, ' ').trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function dalDate(raw: string): string | null {
  if (raw === '') return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})/u.exec(raw);
  if (iso !== null) return `${iso[1] ?? ''}-${iso[2] ?? ''}-${iso[3] ?? ''}`;
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/u.exec(raw);
  if (us !== null) {
    return `${us[3] ?? ''}-${(us[1] ?? '').padStart(2, '0')}-${(us[2] ?? '').padStart(2, '0')}`;
  }
  return null;
}

/** Creates the Dallas local campaign finance adapter (`tx-dallascf`, scope `TX-DAL`). */
export function createDallasCfAdapter(opts: DallasCfOptions = {}): DallasCfAdapter {
  const loadRegister = opts.sources ?? (() => loadSources());
  const classifier = opts.classifier ?? unclassifiedStateClassifier();
  const pageRows = opts.pageRows ?? DAL_PAGE_ROWS;
  const tally = new CategoryCentsTally();
  const dropped: Record<string, number> = {};
  let rowsRead = 0;
  let requests = 0;
  let duplicatesRemoved = 0;
  let today: string | null = null;
  let edition: string | null = null;
  let cachePromise: Promise<{
    filers: StateFiler[];
    rows: StateContributionRow[];
  }> | null = null;

  const bumpDrop = (reason: string, by = 1): void => {
    if (by > 0) dropped[reason] = (dropped[reason] ?? 0) + by;
  };

  const getJson = async (ctx: RunContext, url: string): Promise<unknown> => {
    requests += 1;
    let text = '';
    const answer: StreamResult = await ctx.fetcher.stream(
      { url, class: 'api', state: 'TX', maxBytes: DAL_MAX_BYTES },
      async (body: Readable) => {
        const chunks: Buffer[] = [];
        for await (const chunk of body as AsyncIterable<Buffer>) chunks.push(chunk);
        text = Buffer.concat(chunks).toString('utf8');
        return 'done';
      },
    );
    if (answer.kind !== 'streamed') {
      throw new CityPortalError(
        'request_failed',
        `${DAL_TRANSACTIONS}: ${answer.kind === 'error' ? answer.reason : answer.kind}`,
      );
    }
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new CityPortalError('response_invalid', `${DAL_TRANSACTIONS}: invalid_json`);
    }
  };

  const loadAll = (ctx: RunContext) => {
    cachePromise ??= (async () => {
      const entry = (await loadRegister()).find((item) => item.id === DAL_TRANSACTIONS);
      if (entry === undefined) {
        throw new CityPortalError('request_failed', `${DAL_TRANSACTIONS}: not_registered`);
      }
      if (entry.forbidden || entry.link_only === true) {
        throw new CityPortalError('request_failed', `${DAL_TRANSACTIONS}: forbidden`);
      }
      today = ctx.today;

      const meta = (await getJson(ctx, `https://${DAL_HOST}/api/views/${DAL_DATASET_ID}.json`)) as {
        rowsUpdatedAt?: unknown;
        columns?: { fieldName?: string }[];
      } | null;
      if (meta === null || typeof meta !== 'object' || !Array.isArray(meta.columns)) {
        throw new CityPortalFieldsChanged(DAL_TRANSACTIONS, 'metadata');
      }
      if (typeof meta.rowsUpdatedAt === 'number' && Number.isFinite(meta.rowsUpdatedAt)) {
        edition = new Date(meta.rowsUpdatedAt * 1000).toISOString();
      }
      const availableFields = new Set(
        meta.columns.map((c) => c.fieldName ?? '').filter((f) => f !== '' && !f.startsWith(':')),
      );
      for (const reqField of ['candidate_name', 'record_type', 'transaction_date', 'amount']) {
        if (!availableFields.has(reqField)) {
          throw new CityPortalFieldsChanged(DAL_TRANSACTIONS, reqField);
        }
      }
      const selectCols = DAL_COLUMNS.filter((c) => availableFields.has(c));

      const rawRows: DallasRawRow[] = [];
      for (let offset = 0; ; offset += pageRows) {
        const params = new URLSearchParams({
          $select: selectCols.join(','),
          $where: `transaction_date >= '${String(STATE_MONEY_FIRST_YEAR)}-01-01'`,
          $order: 'transaction_date ASC',
          $limit: String(pageRows),
          $offset: String(offset),
        });
        const page = await getJson(ctx, `${DAL_RESOURCE}?${params.toString()}`);
        if (!Array.isArray(page)) {
          throw new CityPortalFieldsChanged(DAL_TRANSACTIONS, 'rows_array');
        }
        rowsRead += page.length;
        for (const item of page) {
          if (item !== null && typeof item === 'object' && !Array.isArray(item)) {
            rawRows.push(item as DallasRawRow);
          }
        }
        if (page.length < pageRows) break;
      }

      const filers = new Map<string, StateFiler>();
      const unreadableFilers = new Set<string>();
      type DalPart = {
        readonly txKey: string | null;
        readonly version: string;
        readonly filerId: string;
        readonly reportId: string;
        readonly date: string;
        readonly amountCents: number;
        readonly contributorClass: string;
        readonly organisationName: string | null;
      };
      const parts: DalPart[] = [];

      for (const row of rawRows) {
        const candidateName = dalStr(row, 'candidate_name');
        if (candidateName === '') {
          bumpDrop('no_candidate');
          continue;
        }
        const filerId = dallasFilerId(candidateName);
        if (!filers.has(filerId)) {
          const officeRaw = dalStr(row, 'office_sought') || null;
          const local = dallasLocalOfficeOf(officeRaw);
          const districtRaw = dalStr(row, 'district');
          const elecDate = dalDate(dalStr(row, 'election_date'));
          const elecYear = elecDate !== null ? Number(elecDate.slice(0, 4)) : null;
          filers.set(filerId, {
            filerId,
            officeText: officeRaw,
            district: local?.district ?? (districtRaw !== '' ? districtRaw : null),
            candidateName,
            electionYear:
              elecYear !== null && elecYear >= 1990 && elecYear <= 2100 ? elecYear : null,
            jurisdictionText: 'Dallas city',
          });
        }

        const recordType = dalStr(row, 'record_type');
        if (DAL_NON_CONTRIBUTION_TYPES.test(recordType)) {
          const upper = recordType.toUpperCase();
          bumpDrop(
            upper.includes('LOAN')
              ? 'loan'
              : upper.includes('TRANSFER')
                ? 'transfer'
                : upper.includes('REFUND') || upper.includes('RETURN')
                  ? 'refund'
                  : upper.includes('INTEREST')
                    ? 'interest'
                    : 'non_contribution',
          );
          continue;
        }
        if (recordType !== '' && !DAL_CONTRIBUTION_TYPES.test(recordType)) {
          bumpDrop('non_contribution');
          continue;
        }

        const date = dalDate(dalStr(row, 'transaction_date'));
        if (date === null) {
          bumpDrop('row_unreadable');
          unreadableFilers.add(filerId);
          continue;
        }
        if (date > ctx.today) {
          bumpDrop('future_date');
          continue;
        }
        if (Number(date.slice(0, 4)) < STATE_MONEY_FIRST_YEAR) {
          bumpDrop('before_window');
          continue;
        }

        let amountCents: number;
        try {
          amountCents = parseCents(dalStr(row, 'amount').replace(/^\$/u, '').replace(/,/gu, ''));
        } catch (error) {
          if (error instanceof AmountFormatError) {
            bumpDrop('row_unreadable');
            unreadableFilers.add(filerId);
            continue;
          }
          throw error;
        }

        const contactType = dalStr(row, 'contact_type').toUpperCase();
        const entityNameRaw = dalStr(row, 'entity_name');
        const reportId = dalStr(row, 'report_id') || `dal-${date.slice(0, 4)}`;
        const txId = dalStr(row, 'transaction_id');
        const filingDate = dalDate(dalStr(row, 'filing_date')) ?? date;
        const version = `${filingDate}|${reportId.padStart(12, '0')}`;

        let contributorClass = 'UNCLASSIFIED';
        let organisationName: string | null = null;
        if (contactType.includes('INDIVIDUAL') || contactType.includes('PERSON')) {
          contributorClass = 'INDIVIDUAL';
        } else if (contactType.includes('SELF') || contactType.includes('CANDIDATE')) {
          contributorClass = 'SELF';
        } else if (contactType.includes('PAC')) {
          contributorClass = 'PAC';
        } else if (
          contactType.includes('ENTITY') ||
          contactType.includes('CORP') ||
          contactType.includes('ORG')
        ) {
          contributorClass = 'ENTITY';
        }

        if (contributorClass === 'ENTITY' || contributorClass === 'PAC') {
          if (
            entityNameRaw !== '' &&
            DAL_OWN_COMMITTEE_CUE.test(entityNameRaw.toUpperCase()) &&
            candidateName
              .toUpperCase()
              .split(/\s+/u)
              .some((part) => part.length >= 3 && entityNameRaw.toUpperCase().includes(part))
          ) {
            bumpDrop('transfer');
            continue;
          }
          if (
            entityNameRaw !== '' &&
            !looksPersonal(entityNameRaw) &&
            (!looksLikePersonName(entityNameRaw) || DAL_ORG_CUE.test(entityNameRaw.toUpperCase()))
          ) {
            organisationName = entityNameRaw;
          }
        }

        parts.push({
          txKey: txId !== '' ? `${filerId}\u0000${txId}` : null,
          version,
          filerId,
          reportId,
          date,
          amountCents,
          contributorClass,
          organisationName,
        });
      }

      const latest = new Map<string, string>();
      for (const part of parts) {
        if (part.txKey === null) continue;
        const prev = latest.get(part.txKey);
        if (prev === undefined || part.version > prev) latest.set(part.txKey, part.version);
      }

      const seenTx = new Set<string>();
      const namedGroups = new Map<
        string,
        {
          filerId: string;
          reportId: string;
          date: string;
          contributorClass: string;
          organisationName: string | null;
          industryKey: string | null;
          amountCents: number;
        }
      >();
      const sums = new IndividualSums(tally, byteOrder);

      for (const part of parts) {
        if (part.txKey !== null) {
          if (part.version < (latest.get(part.txKey) ?? '') || seenTx.has(part.txKey)) {
            duplicatesRemoved += 1;
            continue;
          }
          seenTx.add(part.txKey);
        }
        if (unreadableFilers.has(part.filerId)) {
          bumpDrop('filer_withheld_unreadable');
          continue;
        }
        if (part.contributorClass === 'ENTITY' || part.contributorClass === 'PAC') {
          const industryKey = organisationProposal(
            classifier,
            part.organisationName,
            part.amountCents,
          );
          const gKey = [
            part.filerId,
            part.contributorClass,
            part.organisationName ?? '',
            industryKey ?? '',
          ].join('\u0000');
          const existing = namedGroups.get(gKey);
          if (existing === undefined) {
            namedGroups.set(gKey, {
              filerId: part.filerId,
              reportId: part.reportId,
              date: part.date,
              contributorClass: part.contributorClass,
              organisationName: part.organisationName,
              industryKey,
              amountCents: part.amountCents,
            });
          } else {
            existing.amountCents += part.amountCents;
            if (part.date > existing.date) {
              existing.date = part.date;
              existing.reportId = part.reportId;
            }
          }
          continue;
        }
        sums.add({
          filerId: part.filerId,
          contributorClass: part.contributorClass,
          reportId: part.reportId,
          date: part.date,
          amountCents: part.amountCents,
          category: NO_CATEGORY,
          classified: false,
          contributor: null,
          counted: false,
        });
      }

      const rows: StateContributionRow[] = [];
      for (const group of namedGroups.values()) {
        if (group.amountCents <= 0) {
          bumpDrop('negative_or_zero_group');
          continue;
        }
        if (group.organisationName === null) bumpDrop('entity_unnamed');
        rows.push({
          filerId: group.filerId,
          reportId: group.reportId,
          date: group.date,
          amountCents: group.amountCents,
          contributorClass: group.contributorClass,
          organisationName: group.organisationName,
          industryKey: group.industryKey,
          contributorsCapped: null,
        });
      }
      for (const ind of sums.rows()) {
        if (ind.amountCents <= 0) {
          bumpDrop('negative_or_zero_group');
          continue;
        }
        rows.push(ind);
      }

      return {
        filers: [...filers.values()].sort((a, b) => byteOrder(a.filerId, b.filerId)),
        rows,
      };
    })();
    return cachePromise;
  };

  return {
    id: 'tx-dallascf',
    state: 'TX',

    async *filers(ctx) {
      yield* (await loadAll(ctx)).filers;
    },

    async *contributions(ctx, window: StateWindow) {
      if (window.rule !== 'two_year_dated') {
        throw new CityPortalError('window_rule_unsupported', DAL_TRANSACTIONS);
      }
      const { rows } = await loadAll(ctx);
      const wanted = new Set(window.filerIds);
      for (const row of rows) {
        if (wanted.has(row.filerId) && row.date >= window.from && row.date <= window.to) {
          yield row;
        }
      }
    },

    report() {
      const datasets: Record<
        string,
        { edition: string; downloaded_on: string; source_url: string }
      > = {};
      if (today !== null) {
        datasets[DAL_TRANSACTIONS] = {
          edition: edition ?? today,
          downloaded_on: today,
          source_url: DAL_RESOURCE,
        };
      }
      return {
        datasets,
        rowsRead,
        requests,
        duplicatesRemoved,
        rowsDropped: Object.entries(dropped)
          .filter(([, count]) => count > 0)
          .sort(([a], [b]) => byteOrder(a, b))
          .map(([reason, count]) => ({ reason, count })),
        categoryCents: tally.snapshot(),
      };
    },
  };
}

/** Dallas's entry for the state adapter registry: scope TX-DAL. */
export const dallasCfEntry: StateAdapterEntry = {
  id: 'tx-dallascf',
  state: 'TX',
  scope: DAL_SCOPE,
  profile: dallasCfProfile,
  create: (classifier) => createDallasCfAdapter({ classifier }),
};

/** The city finance adapters this module builds, by scope code. */
export const CITY_FINANCE_ADAPTERS: readonly StateAdapterEntry[] = [austinCfEntry, dallasCfEntry];

// ---------------------------------------------------------------------------------------------
// City lobbying: shared

type LobbyCounters = {
  readonly datasets: Record<string, StageResult['datasets'][string]>;
  readonly dropped: Map<string, number>;
  rowsRead: number;
  requests: number;
};

function newLobbyCounters(): LobbyCounters {
  return { datasets: {}, dropped: new Map(), rowsRead: 0, requests: 0 };
}

function lobbyDrop(counters: LobbyCounters, reason: string): void {
  counters.dropped.set(reason, (counters.dropped.get(reason) ?? 0) + 1);
}

function lobbyReport(counters: LobbyCounters): LobbyAdapterReport {
  return {
    datasets: { ...counters.datasets },
    rowsRead: counters.rowsRead,
    requests: counters.requests,
    rowsDropped: [...counters.dropped]
      .map(([reason, count]) => ({ reason, count }))
      .sort((a, b) => byteOrder(a.reason, b.reason)),
  };
}

/** No official is named with a lobbying employer here: nothing, and no request. */
function noOfficials(): AsyncIterable<LobbyOfficialRecord> {
  return {
    [Symbol.asyncIterator]: () => ({
      next: () => Promise.resolve({ done: true, value: undefined }),
    }),
  };
}

export type CityLobbyOptions = {
  /** data/sources.yaml's entries; read from the repository when absent. */
  readonly sources?: () => Promise<readonly SourceEntry[]>;
  /** Grouped rows per page. */
  readonly pageRows?: number;
};

/** Grouped rows per page of a city lobbying query (`$limit`). */
export const CITY_LOBBY_PAGE_ROWS = 1000;
const SOCRATA_ID = /\/resource\/([a-z0-9]{4}-[a-z0-9]{4})\.json$/u;

type SocrataLobby = {
  readonly dataset: string;
  readonly state: string;
  readonly host: string;
  /** The columns a query names; each must be in the register's fields. */
  readonly named: readonly string[];
};

/**
 * The parts every Socrata lobbying adapter shares: the registered entry, the metadata check (the
 * dataset's columns are exactly the register's `fields` and hold every column named), and paged
 * JSON reads that fail the dataset as `refused`, `failed` or `layout_changed`.
 */
function socrataLobby(spec: SocrataLobby, opts: CityLobbyOptions, counters: LobbyCounters) {
  let loaded: Promise<readonly SourceEntry[]> | null = null;
  let opened: Promise<{ socrataId: string; url: string }> | null = null;

  const entry = async (): Promise<SourceEntry & { fields: readonly string[] }> => {
    loaded ??= (opts.sources ?? (() => loadSources()))();
    const found = (await loaded).find((source) => source.id === spec.dataset);
    if (found?.fields === undefined || !found.url.startsWith('https://')) {
      throw new LobbyDatasetError(spec.dataset, 'not_registered');
    }
    return found as SourceEntry & { fields: readonly string[] };
  };

  const getJson = async (ctx: RunContext, url: string): Promise<unknown> => {
    counters.requests += 1;
    const answer = await readJson(ctx, { url, class: 'api', state: spec.state });
    if (!answer.ok) {
      throw new LobbyDatasetError(
        spec.dataset,
        answer.failure === 'refused'
          ? 'refused'
          : answer.failure === 'not_json'
            ? 'layout_changed'
            : 'failed',
      );
    }
    return answer.json;
  };

  const metadata = async (ctx: RunContext) => {
    const registered = await entry();
    const socrataId = SOCRATA_ID.exec(registered.url)?.[1];
    if (socrataId === undefined) throw new LobbyDatasetError(spec.dataset, 'not_registered');
    const json = await getJson(ctx, `https://${spec.host}/api/views/${socrataId}.json`);
    const columns = metadataColumns(json);
    const edition = metadataEdition(json);
    if (columns === null || edition === null) {
      throw new LobbyDatasetError(spec.dataset, 'layout_changed');
    }
    return { registered, socrataId, columns, edition };
  };

  const open = (ctx: RunContext): Promise<{ socrataId: string; url: string }> => {
    opened ??= (async () => {
      const meta = await metadata(ctx);
      const fields = meta.registered.fields;
      if (
        meta.columns.length !== fields.length ||
        meta.columns.some((name, i) => name !== fields[i]) ||
        spec.named.some((name) => !fields.includes(name))
      ) {
        throw new LobbyDatasetError(spec.dataset, 'fields_changed');
      }
      counters.datasets[spec.dataset] = {
        edition: meta.edition,
        downloaded_on: ctx.today,
        source_url: meta.registered.url,
      };
      return { socrataId: meta.socrataId, url: meta.registered.url };
    })();
    return opened;
  };

  /** Every page of a grouped query; a page of exactly `pageRows` rows asks for the next. */
  async function* pages(
    ctx: RunContext,
    socrataId: string,
    params: Readonly<Record<string, string>>,
  ): AsyncIterable<unknown[]> {
    const pageRows = opts.pageRows ?? CITY_LOBBY_PAGE_ROWS;
    for (let offset = 0; ; offset += pageRows) {
      const page = await getJson(
        ctx,
        soqlUrl(`https://${spec.host}/resource/${socrataId}.json`, {
          ...params,
          $limit: String(pageRows),
          $offset: String(offset),
        }),
      );
      if (!Array.isArray(page)) throw new LobbyDatasetError(spec.dataset, 'layout_changed');
      counters.rowsRead += page.length;
      yield page as unknown[];
      if (page.length < pageRows) return;
    }
  }

  const changed = async (ctx: RunContext): Promise<boolean> => {
    const current = { [spec.dataset]: (await metadata(ctx)).edition };
    return editionsDiffer(await storedEditions(ctx, spec.state), current);
  };

  return { open, pages, changed };
}

function yearsSpan(years: readonly number[]): { from: number; to: number } {
  return { from: Math.min(...years), to: Math.max(...years) };
}

// ---------------------------------------------------------------------------------------------
// Chicago

export const CHI_LOBBY_ADAPTER_ID = 'il-chicago-lobby';
export const CHI_HOST = 'data.cityofchicago.org';

/** The only Chicago columns a query names: the client, the period and the amount. */
export const CHI_NAMED_COLUMNS = [
  'client_id',
  'client_name',
  'period_start',
  'compensation_amount',
] as const;

/** One page of Chicago's grouped query: per client id and calendar year, the compensation summed. */
export function chiLobbyParams(years: readonly number[]): Record<string, string> {
  const { from, to } = yearsSpan(years);
  return {
    $select:
      'client_id,date_extract_y(period_start) AS income_year,sum(compensation_amount) AS income_total,max(client_name) AS client_label',
    $where: `${datesWhere('period_start', `${String(from)}-01-01`, `${String(to)}-12-31`)} AND client_id IS NOT NULL`,
    $group: 'client_id,income_year',
    $order: 'client_id,income_year',
  };
}

/**
 * Chicago's adapter on the Board of Ethics' compensation set: the employer is the client, by the
 * Board's client id, and a client-year's compensation is what its lobbyists reported receiving
 * from it in the quarters that began that year. Lobbyists' names are never requested.
 */
export function createChicagoLobbyAdapter(opts: CityLobbyOptions = {}): StateLobbyingAdapter {
  const counters = newLobbyCounters();
  const socrata = socrataLobby(
    { dataset: CHI_LOBBY_COMPENSATION, state: 'IL', host: CHI_HOST, named: CHI_NAMED_COLUMNS },
    opts,
    counters,
  );
  return {
    id: CHI_LOBBY_ADAPTER_ID,
    state: 'IL',
    datasets: [CHI_LOBBY_COMPENSATION],
    keyDatasets: { employerYears: CHI_LOBBY_COMPENSATION, officialRecords: CHI_LOBBY_COMPENSATION },

    async *employerYears(ctx, years): AsyncIterable<LobbyEmployerYear> {
      if (years.length === 0) return;
      const wanted = new Set(years);
      const { socrataId, url } = await socrata.open(ctx);
      for await (const page of socrata.pages(ctx, socrataId, chiLobbyParams(years))) {
        for (const raw of page) {
          const row = asRecord(raw);
          const employerId = row === null ? null : text(row, 'client_id');
          const name = row === null ? null : text(row, 'client_label');
          const year = row === null ? NaN : Number(text(row, 'income_year'));
          if (
            row === null ||
            employerId === null ||
            !/^\d{1,12}$/u.test(employerId) ||
            name === null ||
            !wanted.has(year)
          ) {
            lobbyDrop(counters, 'row_unreadable');
            continue;
          }
          const cents = filedCents(text(row, 'income_total') ?? '');
          if (cents === null) {
            lobbyDrop(counters, 'unparsable_amount');
            continue;
          }
          if (cents < 0) {
            lobbyDrop(counters, 'negative_amount');
            continue;
          }
          yield {
            employerId,
            employerNameAsFiled: oneSpace(name),
            year,
            compensationCents: cents,
            expensesCents: null,
            sourceUrl: url,
          };
        }
      }
    },

    officialRecords: noOfficials,
    changed: (ctx) => socrata.changed(ctx),
    report: () => lobbyReport(counters),
  };
}

export const CHI_LOBBY_CONTRIBUTIONS_ID = 'p9p7-vfqc';
export const CHI_LOBBY_CONTRIBUTIONS_ADAPTER_ID = 'il-chicago-lobby-contributions';

/** The only Chicago lobbyist-contribution columns a query names: recipient, period, and amount. */
export const CHI_CONTRIB_NAMED_COLUMNS = [
  'recipient',
  'period_start',
  'period_end',
  'amount',
] as const;

/** Lobbyist personal identifier columns never requested from Chicago lobbyist contributions. */
export const CHI_CONTRIB_NEVER_SELECTED = [
  'lobbyist_id',
  'lobbyist_first_name',
  'lobbyist_last_name',
] as const;

/** Aggregated lobbyist contributions to one recipient in one reporting period (zero donor PII). */
export type ChicagoLobbyContributionAggregate = {
  readonly recipient: string;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly year: number;
  readonly amountCents: number;
  readonly contributionCount: number;
  readonly sourceUrl: string;
};

/** One page of Chicago's grouped lobbyist contributions query: strictly by recipient and period. */
export function chiLobbyContribParams(years: readonly number[]): Record<string, string> {
  const { from, to } = yearsSpan(years);
  return {
    $select: 'recipient,period_start,period_end,sum(amount) AS amount_total,count(*) AS row_count',
    $where: `${datesWhere('period_start', `${String(from)}-01-01`, `${String(to)}-12-31`)} AND recipient IS NOT NULL`,
    $group: 'recipient,period_start,period_end',
    $order: 'recipient,period_start,period_end',
  };
}

export type ChicagoLobbyContributionsReader = {
  readonly id: typeof CHI_LOBBY_CONTRIBUTIONS_ADAPTER_ID;
  readonly state: 'IL';
  readonly datasets: readonly [typeof CHI_LOBBY_CONTRIBUTIONS];
  aggregates(
    ctx: RunContext,
    years: readonly number[],
  ): AsyncIterable<ChicagoLobbyContributionAggregate>;
  changed(ctx: RunContext): Promise<boolean>;
  report(): LobbyAdapterReport;
};

/**
 * Chicago's reader on the Board of Ethics' lobbyist contributions dataset (`p9p7-vfqc`): sums
 * contributions strictly by recipient and reporting period (`period_start`, `period_end`), never
 * requesting lobbyist names or identifiers.
 */
export function createChicagoLobbyContributionsReader(
  opts: CityLobbyOptions = {},
): ChicagoLobbyContributionsReader {
  const counters = newLobbyCounters();
  const socrata = socrataLobby(
    {
      dataset: CHI_LOBBY_CONTRIBUTIONS,
      state: 'IL',
      host: CHI_HOST,
      named: CHI_CONTRIB_NAMED_COLUMNS,
    },
    opts,
    counters,
  );
  return {
    id: CHI_LOBBY_CONTRIBUTIONS_ADAPTER_ID,
    state: 'IL',
    datasets: [CHI_LOBBY_CONTRIBUTIONS],

    async *aggregates(ctx, years): AsyncIterable<ChicagoLobbyContributionAggregate> {
      if (years.length === 0) return;
      const wanted = new Set(years);
      const { socrataId, url } = await socrata.open(ctx);
      for await (const page of socrata.pages(ctx, socrataId, chiLobbyContribParams(years))) {
        for (const raw of page) {
          const row = asRecord(raw);
          const recipientRaw = row === null ? null : text(row, 'recipient');
          const periodStart = row === null ? null : dateOf(text(row, 'period_start'));
          const periodEnd = row === null ? null : dateOf(text(row, 'period_end'));
          const year = periodStart === null ? NaN : Number(periodStart.slice(0, 4));
          const count = row === null ? 0 : rowCount(row);
          if (
            row === null ||
            recipientRaw === null ||
            periodStart === null ||
            periodEnd === null ||
            periodEnd < periodStart ||
            !wanted.has(year) ||
            count <= 0
          ) {
            lobbyDrop(counters, 'row_unreadable');
            continue;
          }
          const cents = filedCents(text(row, 'amount_total') ?? '');
          if (cents === null) {
            lobbyDrop(counters, 'unparsable_amount');
            continue;
          }
          if (cents < 0) {
            lobbyDrop(counters, 'negative_amount');
            continue;
          }
          if (cents === 0) {
            lobbyDrop(counters, 'zero_amount');
            continue;
          }
          yield {
            recipient: oneSpace(recipientRaw),
            periodStart,
            periodEnd,
            year,
            amountCents: cents,
            contributionCount: count,
            sourceUrl: url,
          };
        }
      }
    },

    changed: (ctx) => socrata.changed(ctx),
    report: () => lobbyReport(counters),
  };
}

// ---------------------------------------------------------------------------------------------
// Montgomery County, Maryland

export const MOCO_LOBBY_ADAPTER_ID = 'md-moco-lobby';
export const MOCO_HOST = 'data.montgomerycountymd.gov';

/** The only Montgomery County columns a query names: the principal, the year and the two halves. */
export const MOCO_NAMED_COLUMNS = ['year', 'principal', 'firsthalf', 'secondhalf'] as const;

/** One page of the grouped query: per principal spelling and year, each half's expenses summed. */
export function mocoLobbyParams(years: readonly number[]): Record<string, string> {
  const { from, to } = yearsSpan(years);
  return {
    $select: 'principal,year,sum(firsthalf) AS first_total,sum(secondhalf) AS second_total',
    $where: `year between ${String(from)} and ${String(to)} AND principal IS NOT NULL`,
    $group: 'principal,year',
    $order: 'principal,year',
  };
}

/**
 * Montgomery County's adapter on the Ethics Commission's lobbying set: the employer is the
 * principal (it has no id, so its id is a hash of its filed name, spellings that differ only in
 * case, accents or punctuation sharing one), and a principal-year's expenses are the total its
 * registered lobbyists reported for the two semi-annual periods. A half with no figure counts
 * nothing; a principal-year with neither half is not yielded. Lobbyists' names are never requested.
 */
export function createMocoLobbyAdapter(opts: CityLobbyOptions = {}): StateLobbyingAdapter {
  const counters = newLobbyCounters();
  const socrata = socrataLobby(
    { dataset: MOCO_LOBBY_ACTIVITY, state: 'MD', host: MOCO_HOST, named: MOCO_NAMED_COLUMNS },
    opts,
    counters,
  );
  return {
    id: MOCO_LOBBY_ADAPTER_ID,
    state: 'MD',
    datasets: [MOCO_LOBBY_ACTIVITY],
    keyDatasets: { employerYears: MOCO_LOBBY_ACTIVITY, officialRecords: MOCO_LOBBY_ACTIVITY },

    async *employerYears(ctx, years): AsyncIterable<LobbyEmployerYear> {
      if (years.length === 0) return;
      const wanted = new Set(years);
      const { socrataId, url } = await socrata.open(ctx);
      type Group = { name: string; year: number; cents: number; figures: number };
      const groups = new Map<string, Group>();
      for await (const page of socrata.pages(ctx, socrataId, mocoLobbyParams(years))) {
        for (const raw of page) {
          const row = asRecord(raw);
          const filed = row === null ? null : text(row, 'principal');
          const name = filed === null ? '' : oneSpace(filed);
          const year = row === null ? NaN : Number(text(row, 'year'));
          const employerId = nameEmployerId(name);
          if (row === null || employerId === null || !wanted.has(year)) {
            lobbyDrop(counters, 'row_unreadable');
            continue;
          }
          const halves = [text(row, 'first_total'), text(row, 'second_total')];
          const cents = halves.map((half) => (half === null ? null : filedCents(half)));
          if (cents.some((value, i) => halves[i] !== null && value === null)) {
            lobbyDrop(counters, 'unparsable_amount');
            continue;
          }
          if (cents.some((value) => value !== null && value < 0)) {
            lobbyDrop(counters, 'negative_amount');
            continue;
          }
          const key = `${employerId}\u0000${String(year)}`;
          const group = groups.get(key) ?? { name, year, cents: 0, figures: 0 };
          // The spelling kept is the first in byte order, so it does not depend on page order.
          if (byteOrder(name, group.name) < 0) group.name = name;
          for (const value of cents) {
            if (value !== null) {
              group.cents += value;
              group.figures += 1;
            }
          }
          groups.set(key, group);
        }
      }
      for (const [key, group] of [...groups].sort(([a], [b]) => byteOrder(a, b))) {
        if (group.figures === 0) {
          lobbyDrop(counters, 'no_figure');
          continue;
        }
        yield {
          employerId: key.slice(0, key.indexOf('\u0000')),
          employerNameAsFiled: group.name,
          year: group.year,
          compensationCents: null,
          expensesCents: group.cents,
          sourceUrl: url,
        };
      }
    },

    officialRecords: noOfficials,
    changed: (ctx) => socrata.changed(ctx),
    report: () => lobbyReport(counters),
  };
}

/**
 * The city lobbying adapters. Not in the state lobbying registry: its one adapter per state and
 * its `lobby:<ST>:` keys have no local scope, so a city's employers would read as its state's.
 */
export const CITY_LOBBYING_ADAPTERS: readonly StateLobbyingAdapterEntry[] = [
  { id: CHI_LOBBY_ADAPTER_ID, state: 'IL', create: () => createChicagoLobbyAdapter() },
  { id: MOCO_LOBBY_ADAPTER_ID, state: 'MD', create: () => createMocoLobbyAdapter() },
];
