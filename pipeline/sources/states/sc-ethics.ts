// South Carolina State Ethics Commission: the `sc-ethics` state and local campaign finance
// adapter. The Ethics Commission public JSON API serves yearly contribution searches, yearly
// expenditure searches, campaign report lists, and report overview summaries without a browser
// session. Each required calendar year is fetched at most once per run in memory without writing
// raw bytes to disk or object storage.
//
// Legislative, statewide, and local candidates are listed as filers keyed by `officeRunId`, with
// `electionYear` derived strictly from a valid `electionDate` (null when absent). Transfers
// (including own-candidate committee transfers), loans, refunds, and interest receipts are dropped
// by reason. In-kind contributions are counted in receipts. Organisation rows keep their filed
// name only when the contributor class is an organisation and the text does not look like a
// person or personal contact detail. Individual names are hashed in memory to count distinct
// donors and passed with occupation only to the classifier; addresses are never read or stored.
// Amendments are resolved per `(filerId, contributionId)` keeping the latest filing, negative
// groups emit no lines, and any filer with an unreadable receipt row in a cycle is withheld.
import type { Readable } from 'node:stream';
import { IsoDateSchema, looksLikePersonName, looksPersonal, parseName } from '@citizenrun/shared';
import type { SourceEntry } from '../../lib/data-files.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import { AmountFormatError, parseCents } from '../../money/amounts.ts';
import type { CategoryResult, ContributorHash } from '../../money/categories/classify.ts';
import { cycleOfDate } from '../../money/period.ts';
import {
  CategoryCentsTally,
  IndividualSums,
  NO_CATEGORY,
  organisationProposal,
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
  StateExpenditureRow,
  StateFiler,
  StateMoneyAdapter,
  StateSummaryRow,
  StateWindow,
} from '../../money/state/types.ts';

export const SC_DATASET_ID = 'sc-ethics-cf';
export const SOURCE_IDS = ['sc-ethics-cf'] as const;
export const SC_STATE_CODE = 'SC';

/** Public South Carolina State Ethics Commission filing portal URL. */
export const SC_HOME_PAGE = 'https://ethicsfiling.sc.gov/';
const SC_API = 'https://ethicsfiling.sc.gov/api';

/** Yearly contribution search endpoint (POST JSON). */
export const SC_CONTRIBUTIONS_URL = `${SC_API}/Candidate/Contribution/Search/`;
/** Yearly expenditure search endpoint (POST JSON). */
export const SC_EXPENDITURES_URL = `${SC_API}/Candidate/Expenditure/Public/Get/All/Advanced/Campaign/Expenditures`;
/** Campaign report list endpoint (POST JSON; reportType and electionType must be "Any"). */
export const SC_REPORTS_URL = `${SC_API}/Candidate/Report/Public/Campaign/Get/Reports`;
/** Report overview endpoint prefix (GET JSON, suffixed with reportId). */
export const SC_REPORT_OVERVIEW_PREFIX = `${SC_API}/Ethics/Get/Public/Candidate/Report/Details/Overview/`;

export const SC_CONTRIBUTION_MAX_BYTES = 200_000_000;
export const SC_EXPENDITURE_MAX_BYTES = 100_000_000;
export const SC_REPORT_MAX_BYTES = 50_000_000;

/** Required JSON keys checked on every contribution search item. */
export const SC_CONTRIBUTION_KEYS = [
  'contributionId',
  'officeRunId',
  'date',
  'amount',
  'officeName',
] as const;

/** Contributor class for rows whose group is empty, anonymous, or unitemised. */
export const SC_UNCLASSIFIED = 'UNCLASSIFIED';

const SC_STATEWIDE_OFFICES: Readonly<Record<string, string>> = {
  GOVERNOR: 'governor',
  'LIEUTENANT GOVERNOR': 'statewide-executive-other',
  'SECRETARY OF STATE': 'secretary-of-state',
  'ATTORNEY GENERAL': 'attorney-general',
  'STATE TREASURER': 'state-treasurer',
  TREASURER: 'state-treasurer',
  'COMPTROLLER GENERAL': 'state-comptroller',
  'STATE SUPERINTENDENT OF EDUCATION': 'statewide-executive-other',
  'SUPERINTENDENT OF EDUCATION': 'statewide-executive-other',
  'COMMISSIONER OF AGRICULTURE': 'statewide-executive-other',
  'ADJUTANT GENERAL': 'statewide-executive-other',
};

const CLASSES: Readonly<Record<string, ContributorCategory>> = {
  Individual: 'individual',
  Self: 'self',
  Candidate: 'self',
  Business: 'organisation',
  Corporation: 'organisation',
  PAC: 'organisation',
  Committee: 'organisation',
  'Political Action Committee': 'organisation',
  Organization: 'organisation',
  'Political Party': 'party_caucus',
  Party: 'party_caucus',
  [SC_UNCLASSIFIED]: 'unclassified',
};

const ID_PATTERN = /^[A-Za-z0-9_-]{1,40}$/u;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/u;
const US_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s.*)?$/u;
const DISTRICT_NUM = /\b(?:district|dist\.?|seat|ward)\s*#?\s*(\d{1,3})\b/iu;
const OWN_COMMITTEE_CUE =
  /\b(?:CAMPAIGN|CANDIDATE|CARRYOVER|COMMITTEE|ELECT|EXPLORATORY|FOR|FRIENDS|REELECT|RE-ELECT|TRANSFER)\b/u;
const BUSINESS_OR_PARTY_CUE =
  /\b(?:INC|LLC|LLP|CORP|CORPORATION|COMPANY|CO|ASSOCIATES|PARTNERS|GROUP|BANK|TRUST|INSURANCE|HOSPITAL|CLINIC|LAW|FIRM|COUNTY|PARTY|DEMOCRATIC|REPUBLICAN|PAC|ASSOC|ASSOCIATION|UNION|FUND)\b/u;
const TRANSFER_CUE = /\b(?:TRANSFER|CARRYOVER|CARRY OVER|FROM OWN COMMITTEE)\b/iu;
const LOAN_CUE = /\b(?:LOAN|PROMISSORY|REPAYMENT OF LOAN)\b/iu;
const REFUND_CUE = /\b(?:REFUND|RETURNED CONTRIBUTION|REVERSAL|VOID|BOUNCED|NSF)\b/iu;
const INTEREST_CUE = /\b(?:INTEREST|DIVIDEND)\b/iu;

// ---------------------------------------------------------------------------------------------
// Errors

export class ScFieldsChanged extends Error {
  override readonly name = 'ScFieldsChanged';
  readonly dataset: string;
  readonly field: string;

  constructor(dataset: string, field: string) {
    super(`sc-ethics fields changed in ${dataset}: ${field}`);
    this.dataset = dataset;
    this.field = field;
  }
}

export class ScSourceRefused extends Error {
  override readonly name = 'ScSourceRefused';
  readonly dataset: string;
  readonly reason: string;

  constructor(dataset: string, reason: string) {
    super(`sc-ethics refused (${dataset}): ${reason}`);
    this.dataset = dataset;
    this.reason = reason;
  }
}

export class ScSourceNotCleared extends Error {
  override readonly name = 'ScSourceNotCleared';
  readonly reason: string;

  constructor(reason: string) {
    super(`sc-ethics not cleared: ${reason}`);
    this.reason = reason;
  }
}

export class ScEthicsError extends Error {
  override readonly name = 'ScEthicsError';
  readonly reason: string;

  constructor(reason: string) {
    super(`sc-ethics error: ${reason}`);
    this.reason = reason;
  }
}

// ---------------------------------------------------------------------------------------------
// Pure helpers

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function oneSpace(value: string): string {
  return value.replace(/\s+/gu, ' ').trim();
}

function bump(counts: Record<string, number>, reason: string, by = 1): void {
  if (by > 0) {
    counts[reason] = (counts[reason] ?? 0) + by;
  }
}

function asString(value: unknown): string {
  if (typeof value === 'string') return oneSpace(value);
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function optionalString(value: unknown): string | null {
  const text = asString(value);
  return text === '' ? null : text;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Parses an ISO or MM/DD/YYYY date string into YYYY-MM-DD, returning null when invalid. */
export function parseScDate(value: unknown): string | null {
  const text = asString(value);
  if (text === '') return null;
  const iso = ISO_DATE.exec(text);
  if (iso !== null) {
    const candidate = `${iso[1] ?? ''}-${iso[2] ?? ''}-${iso[3] ?? ''}`;
    return IsoDateSchema.safeParse(candidate).success ? candidate : null;
  }
  const us = US_DATE.exec(text);
  if (us !== null) {
    const month = (us[1] ?? '').padStart(2, '0');
    const day = (us[2] ?? '').padStart(2, '0');
    const candidate = `${us[3] ?? ''}-${month}-${day}`;
    return IsoDateSchema.safeParse(candidate).success ? candidate : null;
  }
  return null;
}

/** Parses a real election year from an electionDate string; returns null when absent or invalid. */
export function parseScElectionYear(electionDate: unknown): number | null {
  const iso = parseScDate(electionDate);
  if (iso === null) return null;
  const year = Number(iso.slice(0, 4));
  return year >= 1990 && year <= 2100 ? year : null;
}

/** Parses a JSON amount value into integer cents. Throws AmountFormatError on unreadable input. */
export function parseScCents(value: unknown): number {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new AmountFormatError('non_finite');
    return Math.round(value * 100);
  }
  if (typeof value === 'string') {
    const cleaned = value.trim().replace(/^\$/u, '').replace(/,/gu, '');
    if (cleaned === '') throw new AmountFormatError('empty');
    return parseCents(cleaned);
  }
  throw new AmountFormatError('invalid_type');
}

/** Legislative chamber named by a South Carolina office title. */
export function scChamberOf(officeText: string | null): Chamber | null {
  if (officeText === null) return null;
  const upper = oneSpace(officeText).toUpperCase();
  if (/\b(?:SC\s+)?HOUSE\b/u.test(upper) || /\bSTATE REPRESENTATIVE\b/u.test(upper)) {
    return 'house';
  }
  if (/\b(?:SC\s+)?SENATE\b/u.test(upper) || /\bSTATE SENATOR\b/u.test(upper)) {
    return 'senate';
  }
  return null;
}

/** Statewide office type named by a South Carolina office title. */
export function scStatewideOfficeOf(officeText: string | null): string | null {
  if (officeText === null) return null;
  const upper = oneSpace(officeText)
    .toUpperCase()
    .replace(/^SC\s+/u, '')
    .replace(/^SOUTH CAROLINA\s+/u, '');
  return SC_STATEWIDE_OFFICES[upper] ?? null;
}

/** Local office classification for South Carolina county, municipal, and school district offices. */
export function scLocalOfficeOf(
  officeText: string | null,
  jurisdictionText: string | null,
): {
  readonly officeTypeId: string;
  readonly jurisdictionName: string;
  readonly district: string | null;
} | null {
  if (officeText === null) return null;
  if (scChamberOf(officeText) !== null || scStatewideOfficeOf(officeText) !== null) {
    return null;
  }
  const text = oneSpace(officeText);
  const district = DISTRICT_NUM.exec(text)?.[1] ?? null;

  const patterns: readonly (readonly [RegExp, string])[] = [
    [/^(.+?)\s+County\s+Council\b/iu, 'county-commission'],
    [/^(.+?)\s+School\s+(?:Board|District\s+Board|Trustees?)\b/iu, 'school-board'],
    [/^(.+?)\s+(?:City|Town)\s+Council\b/iu, 'city-council'],
    [/^Mayor(?:\s+of)?\s+(.+)$/iu, 'mayor'],
    [/^(.+?)\s+Mayor$/iu, 'mayor'],
    [/^(.+?)\s+County\s+Sheriff\b/iu, 'sheriff'],
    [/^Sheriff(?:\s+of|\s+-)?\s+(.+?\s+County)\b/iu, 'sheriff'],
    [/^(.+?)\s+County\s+Coroner\b/iu, 'coroner'],
    [/^(.+?)\s+County\s+Auditor\b/iu, 'county-auditor'],
    [/^(.+?)\s+County\s+Treasurer\b/iu, 'county-treasurer'],
    [/^(.+?)\s+County\s+Clerk\s+of\s+Court\b/iu, 'court-clerk'],
    [/^(.+?)\s+County\s+Probate\s+Judge\b/iu, 'trial-judge'],
  ];

  for (const [pattern, officeTypeId] of patterns) {
    const match = pattern.exec(text);
    if (match !== null) {
      const place = oneSpace(
        (match[1] ?? '').replace(/\s*-\s*$/u, '').replace(/\bDistrict\s+\d+$/iu, ''),
      );
      const jurisdictionName = place !== '' ? place : oneSpace(jurisdictionText ?? '');
      if (jurisdictionName !== '') {
        const suffix =
          officeTypeId === 'county-commission' ||
          officeTypeId === 'sheriff' ||
          officeTypeId === 'coroner' ||
          officeTypeId === 'county-auditor' ||
          officeTypeId === 'county-treasurer' ||
          officeTypeId === 'court-clerk' ||
          officeTypeId === 'trial-judge'
            ? /\bCounty$/iu.test(jurisdictionName)
              ? jurisdictionName
              : `${jurisdictionName} County`
            : jurisdictionName;
        return { officeTypeId, jurisdictionName: suffix, district };
      }
    }
  }
  return null;
}

/** Extracts a legislative or local district number from an office string. */
export function scDistrictOf(officeText: string | null): string | null {
  if (officeText === null) return null;
  const match = DISTRICT_NUM.exec(officeText);
  return match?.[1] === undefined ? null : String(Number(match[1]));
}

/** Maps a South Carolina `group` string to a registered contributor class key. */
export function scContributorClassOf(group: string | null, contributorName: string | null): string {
  if (group !== null) {
    const trimmed = oneSpace(group);
    if (trimmed in CLASSES) return trimmed;
    const upper = trimmed.toUpperCase();
    if (upper.includes('INDIVIDUAL') || upper.includes('PERSON')) return 'Individual';
    if (upper.includes('SELF') || upper.includes('CANDIDATE')) return 'Self';
    if (upper.includes('PARTY')) return 'Political Party';
    if (upper.includes('PAC') || upper.includes('COMMITTEE')) return 'PAC';
    if (upper.includes('BUSINESS') || upper.includes('CORP') || upper.includes('ORG')) {
      return 'Business';
    }
  }
  if (contributorName === null) return SC_UNCLASSIFIED;
  if (looksLikePersonName(contributorName)) return 'Individual';
  return SC_UNCLASSIFIED;
}

/** True when an organisation contribution actually comes from the candidate's own committee. */
export function isOwnCommitteeTransfer(candidateName: string, contributorName: string): boolean {
  const upper = oneSpace(contributorName).toUpperCase();
  if (!OWN_COMMITTEE_CUE.test(upper)) return false;
  const parsed = parseName(candidateName);
  const last = parsed.last.toUpperCase();
  if (last.length < 3) return false;
  return new RegExp(`\\b${last.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}\\b`, 'u').test(upper);
}

/** True when a contributor name may safely be stored as an organisation name. */
export function scOrganisationNamed(contributorClass: string, contributorName: string): boolean {
  const category = CLASSES[contributorClass];
  if (category !== 'organisation' && category !== 'party_caucus') return false;
  const clean = oneSpace(contributorName);
  if (clean === '') return false;
  if (looksPersonal(clean)) return false;
  if (looksLikePersonName(clean) && !BUSINESS_OR_PARTY_CUE.test(clean.toUpperCase())) {
    return false;
  }
  return true;
}

/** Calendar years to request, capped at today's year and bounded below by STATE_MONEY_FIRST_YEAR. */
export function scYearsForWindows(
  windows: readonly StateWindow[],
  today: string,
): readonly number[] {
  const maxYear = Number(today.slice(0, 4));
  const years = new Set<number>();
  if (windows.length === 0) {
    const start = Math.max(STATE_MONEY_FIRST_YEAR, maxYear - 1);
    for (let y = start; y <= maxYear; y += 1) years.add(y);
  } else {
    for (const w of windows) {
      const lo = Math.max(STATE_MONEY_FIRST_YEAR, Number(w.from.slice(0, 4)));
      const hi = Math.min(maxYear, Number(w.to.slice(0, 4)));
      for (let y = lo; y <= hi; y += 1) years.add(y);
    }
  }
  return [...years].sort((a, b) => a - b);
}

/** Public portal report overview link on the official host. */
export function scReportUrl(reportId: string): string | null {
  if (!/^\d{1,15}$/u.test(reportId)) return null;
  return `${SC_HOME_PAGE}#/public/campaign-reports/reports/${reportId}`;
}

// ---------------------------------------------------------------------------------------------
// Row parsing & amendment resolution

type ScPartBase = {
  readonly transactionId: string;
  readonly filerId: string;
  readonly reportId: string;
  readonly date: string;
  readonly amountCents: number;
  readonly contributorClass: string;
  readonly version: string;
};

export type ScPart =
  | (ScPartBase & {
      readonly kind: 'named';
      readonly organisationName: string | null;
      readonly industryKey: string | null;
    })
  | (ScPartBase & {
      readonly kind: 'individual';
      readonly category: CategoryResult;
      readonly classified: boolean;
      readonly contributor: ContributorHash | null;
      readonly counted: boolean;
    });

export type ScRowOutcome =
  | { readonly kind: 'part'; readonly part: ScPart }
  | { readonly kind: 'drop'; readonly reason: string; readonly unreadableFiler?: string };

/** Parses one JSON contribution search item into a typed part or drop reason. */
export function parseScContributionItem(
  item: Record<string, unknown>,
  classifier: StateClassifier,
  today: string,
): ScRowOutcome {
  for (const key of SC_CONTRIBUTION_KEYS) {
    if (!(key in item)) {
      throw new ScFieldsChanged(SC_DATASET_ID, key);
    }
  }
  const filerId = asString(item.officeRunId);
  const transactionId = asString(item.contributionId);
  if (!ID_PATTERN.test(filerId) || !ID_PATTERN.test(transactionId)) {
    return {
      kind: 'drop',
      reason: 'row_unreadable',
      ...(ID_PATTERN.test(filerId) ? { unreadableFiler: filerId } : {}),
    };
  }
  const date = parseScDate(item.date);
  if (date === null) {
    return { kind: 'drop', reason: 'row_unreadable', unreadableFiler: filerId };
  }
  if (date > today) {
    return { kind: 'drop', reason: 'future_date' };
  }
  const year = Number(date.slice(0, 4));
  if (year < STATE_MONEY_FIRST_YEAR) {
    return { kind: 'drop', reason: 'before_window' };
  }

  let amountCents: number;
  try {
    amountCents = parseScCents(item.amount);
  } catch (error) {
    if (error instanceof AmountFormatError) {
      return { kind: 'drop', reason: 'row_unreadable', unreadableFiler: filerId };
    }
    throw error;
  }

  const description = asString(item.contributionDescription);
  const groupText = optionalString(item.group);
  const combinedDesc = `${groupText ?? ''} ${description}`;
  if (TRANSFER_CUE.test(combinedDesc)) return { kind: 'drop', reason: 'transfer' };
  if (LOAN_CUE.test(combinedDesc)) return { kind: 'drop', reason: 'loan' };
  if (REFUND_CUE.test(combinedDesc)) return { kind: 'drop', reason: 'refund' };
  if (INTEREST_CUE.test(combinedDesc)) return { kind: 'drop', reason: 'interest' };

  const candidateName = asString(item.candidateName ?? item.candidate);
  const contributorName = optionalString(item.contributorName);
  const occupation = optionalString(item.contributorOccupation);
  const reportId = asString(item.reportId) || `sc-${String(year)}`;
  const lastUpdated = parseScDate(item.lastUpdated) ?? date;
  const version = `${lastUpdated}|${reportId.padStart(12, '0')}`;

  const contributorClass = scContributorClassOf(groupText, contributorName);
  const category = CLASSES[contributorClass] ?? 'unclassified';

  const base: ScPartBase = {
    transactionId,
    filerId,
    reportId,
    date,
    amountCents,
    contributorClass,
    version,
  };

  if (category === 'individual' || category === 'self' || category === 'unclassified') {
    const hash =
      category === 'individual' && contributorName !== null
        ? classifier.hash(contributorName, null)
        : null;
    const classified = category === 'individual' && occupation !== null;
    const catResult: CategoryResult = classified
      ? classifier.classify({ kind: 'individual', employer: null, occupation }, hash, amountCents)
      : NO_CATEGORY;
    return {
      kind: 'part',
      part: {
        ...base,
        kind: 'individual',
        category: catResult,
        classified,
        contributor: hash,
        counted: hash !== null,
      },
    };
  }

  if (
    contributorName !== null &&
    candidateName !== '' &&
    isOwnCommitteeTransfer(candidateName, contributorName)
  ) {
    return { kind: 'drop', reason: 'transfer' };
  }

  const organisationName =
    contributorName !== null && scOrganisationNamed(contributorClass, contributorName)
      ? contributorName
      : null;

  return {
    kind: 'part',
    part: {
      ...base,
      kind: 'named',
      organisationName,
      industryKey: organisationProposal(classifier, organisationName, amountCents),
    },
  };
}

/** Resolves amendments per `(filerId, transactionId)` keeping only the latest filing. */
export function resolveScAmendments(parts: readonly ScPart[]): {
  readonly kept: ScPart[];
  readonly dropped: number;
} {
  const latest = new Map<string, string>();
  for (const part of parts) {
    const key = `${part.filerId}\u0000${part.transactionId}`;
    const prev = latest.get(key);
    if (prev === undefined || part.version > prev) {
      latest.set(key, part.version);
    }
  }
  const kept: ScPart[] = [];
  const seen = new Set<string>();
  let dropped = 0;
  for (const part of parts) {
    const key = `${part.filerId}\u0000${part.transactionId}`;
    if (part.version < (latest.get(key) ?? '') || seen.has(key)) {
      dropped += 1;
      continue;
    }
    seen.add(key);
    kept.push(part);
  }
  return { kept, dropped };
}

/** Builds a StateFiler from a SC contribution item when it carries an eligible office and candidate. */
export function scFilerFromItem(item: Record<string, unknown>): StateFiler | null {
  const filerId = asString(item.officeRunId);
  if (!ID_PATTERN.test(filerId)) return null;
  const officeText = optionalString(item.officeName);
  const candidateName = asString(item.candidateName ?? item.candidate);
  if (officeText === null || candidateName === '') return null;
  const chamber = scChamberOf(officeText);
  const statewide = scStatewideOfficeOf(officeText);
  const local = scLocalOfficeOf(officeText, null);
  if (chamber === null && statewide === null && local === null) {
    return null;
  }
  return {
    filerId,
    officeText,
    district: chamber !== null ? scDistrictOf(officeText) : (local?.district ?? null),
    candidateName,
    electionYear: parseScElectionYear(item.electionDate),
    ...(local !== null ? { jurisdictionText: local.jurisdictionName } : {}),
  };
}

// ---------------------------------------------------------------------------------------------
// Profile

export const scEthicsProfile: StateAdapterProfile = {
  classes: CLASSES,
  tiers: [
    'chamber_district_family',
    'chamber_full_name',
    'office_full_name',
    'jurisdiction_office_full_name',
  ],
  chamberOf: scChamberOf,
  termYears: null,
  statewideOfficeOf: scStatewideOfficeOf,
  localOfficeOf: scLocalOfficeOf,
  duplicateRule: 'superseded_original',
  reportUrl: (reportId) => scReportUrl(reportId),
  nameFormat: 'first_last',
  stateNameTokens: ['SC', 'SOUTH CAROLINA'],
  datasets: [SC_DATASET_ID],
};

// ---------------------------------------------------------------------------------------------
// Adapter

export type ScAdapterDeps = {
  readonly sources?: () => Promise<readonly SourceEntry[]>;
  readonly classifier?: StateClassifier;
};

type ScEthicsAdapter = StateMoneyAdapter & { report(): AdapterReport };

type CycleRows = {
  readonly named: StateContributionRow[];
  readonly individuals: StateContributionRow[];
};

type ScIndex = {
  readonly filers: StateFiler[];
  readonly cycles: ReadonlyMap<number, CycleRows>;
};

export function makeScEthicsAdapter(deps: ScAdapterDeps = {}): ScEthicsAdapter {
  const loadRegister = deps.sources ?? (() => loadSources());
  const classifier = deps.classifier ?? unclassifiedStateClassifier();
  const tally = new CategoryCentsTally();
  const dropped: Record<string, number> = {};
  let rowsRead = 0;
  let requests = 0;
  let duplicatesRemoved = 0;
  let today: string | null = null;
  let plannedWindows: readonly StateWindow[] = [];
  let indexPromise: Promise<ScIndex> | null = null;
  const loadedYears = new Map<number, Record<string, unknown>[]>();
  const expenditureCache = new Map<number, StateExpenditureRow[]>();
  const reportListCache = new Map<number, Record<string, unknown>[]>();

  const clearance = async (): Promise<SourceEntry> => {
    const entry = (await loadRegister()).find((item) => item.id === SC_DATASET_ID);
    if (entry === undefined) throw new ScSourceNotCleared('not_registered');
    if (entry.forbidden || entry.link_only === true) throw new ScSourceNotCleared('forbidden');
    return entry;
  };

  const fetchJson = async (
    ctx: RunContext,
    url: string,
    maxBytes: number,
    postBody?: unknown,
  ): Promise<unknown> => {
    requests += 1;
    let raw = '';
    const result = await ctx.fetcher.stream(
      {
        url,
        class: 'api',
        state: SC_STATE_CODE,
        maxBytes,
        ...(postBody !== undefined
          ? {
              method: 'POST' as const,
              headers: { 'Content-Type': 'application/json' },
              body: new TextEncoder().encode(JSON.stringify(postBody)),
            }
          : {}),
      },
      async (body: Readable) => {
        const chunks: Buffer[] = [];
        for await (const chunk of body as AsyncIterable<Buffer>) chunks.push(chunk);
        raw = Buffer.concat(chunks).toString('utf8');
        return 'done';
      },
    );
    switch (result.kind) {
      case 'streamed':
        break;
      case 'challenge':
        throw new ScSourceRefused(SC_DATASET_ID, 'challenge');
      case 'disallowed':
        throw new ScSourceRefused(SC_DATASET_ID, result.reason);
      case 'not_modified':
        throw new ScEthicsError('not_modified');
      case 'error':
        throw new ScEthicsError(result.reason);
    }
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      throw new ScFieldsChanged(SC_DATASET_ID, 'invalid_json');
    }
  };

  const fetchYearContributions = async (
    ctx: RunContext,
    year: number,
  ): Promise<Record<string, unknown>[]> => {
    const cached = loadedYears.get(year);
    if (cached !== undefined) return cached;
    const payload = await fetchJson(ctx, SC_CONTRIBUTIONS_URL, SC_CONTRIBUTION_MAX_BYTES, {
      amountMin: 0,
      amountMax: 0,
      officeRun: '',
      candidate: '',
      contributionYear: year,
      contributorName: '',
      contributorOccupation: '',
      contributionDescription: '',
    });
    if (!Array.isArray(payload)) {
      throw new ScFieldsChanged(SC_DATASET_ID, 'contributions_array');
    }
    const items: Record<string, unknown>[] = [];
    for (const row of payload) {
      if (!isRecord(row)) {
        bump(dropped, 'row_unreadable');
        continue;
      }
      items.push(row);
    }
    loadedYears.set(year, items);
    return items;
  };

  const indexed = (
    ctx: RunContext,
    extraWindows: readonly StateWindow[] = [],
  ): Promise<ScIndex> => {
    const windows = extraWindows.length > 0 ? [...plannedWindows, ...extraWindows] : plannedWindows;
    if (indexPromise !== null && extraWindows.length === 0) {
      return indexPromise;
    }
    const build = (async (): Promise<ScIndex> => {
      await clearance();
      today = ctx.today;
      const years = scYearsForWindows(windows, ctx.today);
      const filers = new Map<string, StateFiler>();
      const allParts: ScPart[] = [];
      const unreadableByCycleFiler = new Set<string>();

      for (const year of years) {
        const items = await fetchYearContributions(ctx, year);
        rowsRead += items.length;
        for (const item of items) {
          const filer = scFilerFromItem(item);
          if (filer !== null && !filers.has(filer.filerId)) {
            filers.set(filer.filerId, filer);
          }
          const outcome = parseScContributionItem(item, classifier, ctx.today);
          if (outcome.kind === 'drop') {
            bump(dropped, outcome.reason);
            if (outcome.unreadableFiler !== undefined) {
              const fallbackCycle = year % 2 === 0 ? year : year + 1;
              unreadableByCycleFiler.add(`${String(fallbackCycle)}|${outcome.unreadableFiler}`);
            }
            continue;
          }
          allParts.push(outcome.part);
        }
      }

      const resolved = resolveScAmendments(allParts);
      duplicatesRemoved += resolved.dropped;

      const namedGroups = new Map<
        string,
        {
          cycle: number;
          filerId: string;
          reportId: string;
          date: string;
          contributorClass: string;
          organisationName: string | null;
          industryKey: string | null;
          amountCents: number;
        }
      >();
      const sums = new Map<number, IndividualSums>();

      for (const part of resolved.kept) {
        const rowCycle = cycleOfDate(part.date);
        if (unreadableByCycleFiler.has(`${String(rowCycle)}|${part.filerId}`)) {
          bump(dropped, 'filer_withheld_unreadable');
          continue;
        }
        if (part.kind === 'named') {
          const gKey = [
            String(rowCycle),
            part.filerId,
            part.contributorClass,
            part.organisationName ?? '',
            part.industryKey ?? '',
          ].join('\u0000');
          const existing = namedGroups.get(gKey);
          if (existing === undefined) {
            namedGroups.set(gKey, {
              cycle: rowCycle,
              filerId: part.filerId,
              reportId: part.reportId,
              date: part.date,
              contributorClass: part.contributorClass,
              organisationName: part.organisationName,
              industryKey: part.industryKey,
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
        let sum = sums.get(rowCycle);
        if (sum === undefined) {
          sum = new IndividualSums(tally, byteOrder);
          sums.set(rowCycle, sum);
        }
        sum.add({
          filerId: part.filerId,
          contributorClass: part.contributorClass,
          reportId: part.reportId,
          date: part.date,
          amountCents: part.amountCents,
          category: part.category,
          classified: part.classified,
          contributor: part.contributor,
          counted: part.counted,
        });
      }

      const namedByCycle = new Map<number, StateContributionRow[]>();
      for (const group of namedGroups.values()) {
        if (group.amountCents <= 0) {
          bump(dropped, 'negative_or_zero_group');
          continue;
        }
        if (group.organisationName === null) {
          bump(dropped, 'entity_unnamed');
        }
        const list = namedByCycle.get(group.cycle) ?? [];
        list.push({
          filerId: group.filerId,
          reportId: group.reportId,
          date: group.date,
          amountCents: group.amountCents,
          contributorClass: group.contributorClass,
          organisationName: group.organisationName,
          industryKey: group.industryKey,
          contributorsCapped: null,
        });
        namedByCycle.set(group.cycle, list);
      }

      const cycles = new Map<number, CycleRows>();
      for (const cycle of new Set([...namedByCycle.keys(), ...sums.keys()])) {
        const indRows = (sums.get(cycle)?.rows() ?? []).filter((row) => {
          if (row.amountCents <= 0) {
            bump(dropped, 'negative_or_zero_group');
            return false;
          }
          return true;
        });
        cycles.set(cycle, {
          named: namedByCycle.get(cycle) ?? [],
          individuals: indRows,
        });
      }

      const listedFilers = [...filers.values()].sort((a, b) => byteOrder(a.filerId, b.filerId));
      return { filers: listedFilers, cycles };
    })();

    if (extraWindows.length === 0) {
      indexPromise = build;
    }
    return build;
  };

  const adapter: ScEthicsAdapter = {
    id: 'sc-ethics',
    state: 'SC',

    planWindows(windows) {
      plannedWindows = [...windows];
    },

    async *filers(ctx) {
      yield* (await indexed(ctx)).filers;
    },

    async *contributions(ctx, window) {
      if (window.rule !== 'two_year_dated') {
        throw new ScEthicsError('window_rule_unsupported');
      }
      const needsLoad = scYearsForWindows([window], ctx.today).some((y) => !loadedYears.has(y));
      const { cycles } = await indexed(ctx, needsLoad ? [window] : []);
      const wanted = new Set(window.filerIds);
      const rows = cycles.get(window.cycle);
      if (rows === undefined) return;
      const inWindow = (row: StateContributionRow): boolean =>
        wanted.has(row.filerId) && row.date >= window.from && row.date <= window.to;
      yield* rows.named.filter(inWindow);
      yield* rows.individuals.filter(inWindow);
    },

    async *summaries(ctx, window) {
      if (window.rule !== 'two_year_dated') {
        throw new ScEthicsError('window_rule_unsupported');
      }
      await clearance();
      today = ctx.today;
      const wanted = new Set(window.filerIds);
      const years = scYearsForWindows([window], ctx.today);
      const latestByReportKey = new Map<
        string,
        { reportId: string; filerId: string; updated: string }
      >();

      for (const year of years) {
        let reports = reportListCache.get(year);
        if (reports === undefined) {
          const payload = await fetchJson(ctx, SC_REPORTS_URL, SC_REPORT_MAX_BYTES, {
            candidate: '',
            office: '',
            reportType: 'Any',
            electionyear: year,
            electionType: 'Any',
          });
          if (!Array.isArray(payload)) {
            throw new ScFieldsChanged(SC_DATASET_ID, 'reports_array');
          }
          reports = payload.filter(isRecord);
          reportListCache.set(year, reports);
        }
        for (const item of reports) {
          const filerId = asString(item.campaignId ?? item.officeRunId);
          const reportId = asString(item.reportId);
          if (!wanted.has(filerId) || !ID_PATTERN.test(reportId)) continue;
          const periodKey = `${filerId}|${asString(item.reportName ?? item.reportType)}|${String(year)}`;
          const updated = parseScDate(item.lastUpdated ?? item.submittedDate) ?? '';
          const prev = latestByReportKey.get(periodKey);
          if (
            prev === undefined ||
            updated > prev.updated ||
            (updated === prev.updated && Number(reportId) > Number(prev.reportId))
          ) {
            latestByReportKey.set(periodKey, { reportId, filerId, updated });
          }
        }
      }

      for (const { reportId, filerId } of latestByReportKey.values()) {
        const overview = await fetchJson(
          ctx,
          `${SC_REPORT_OVERVIEW_PREFIX}${encodeURIComponent(reportId)}`,
          SC_REPORT_MAX_BYTES,
        );
        if (!isRecord(overview)) continue;
        const periodFrom = parseScDate(overview.periodStartDate ?? overview.startDate);
        const periodTo = parseScDate(
          overview.periodEndDate ?? overview.endDate ?? overview.submittedDate,
        );
        if (periodFrom === null || periodTo === null) continue;
        if (periodTo < window.from || periodFrom > window.to) continue;
        let contributionsCents: number;
        try {
          contributionsCents = parseScCents(
            overview.totalContributions ?? overview.periodContributions ?? overview.receipts,
          );
        } catch {
          bump(dropped, 'summary_unreadable');
          continue;
        }
        yield {
          filerId,
          reportId,
          periodFrom,
          periodTo,
          contributionsCents,
          unitemisedCents: null,
        } satisfies StateSummaryRow;
      }
    },

    async *expenditures(ctx, window) {
      if (window.rule !== 'two_year_dated') {
        throw new ScEthicsError('window_rule_unsupported');
      }
      await clearance();
      today = ctx.today;
      const wanted = new Set(window.filerIds);
      const years = scYearsForWindows([window], ctx.today);
      for (const year of years) {
        let rows = expenditureCache.get(year);
        if (rows === undefined) {
          const payload = await fetchJson(ctx, SC_EXPENDITURES_URL, SC_EXPENDITURE_MAX_BYTES, {
            candidate: '',
            office: '',
            vendorName: '',
            amount: 0,
            expDesc: '',
            expYear: year,
          });
          if (!Array.isArray(payload)) {
            throw new ScFieldsChanged(SC_DATASET_ID, 'expenditures_array');
          }
          rows = [];
          for (const item of payload) {
            if (!isRecord(item)) continue;
            const filerId = asString(item.officeRunId ?? item.campaignId);
            const date = parseScDate(item.date ?? item.expDate);
            if (!ID_PATTERN.test(filerId) || date === null || date > ctx.today) continue;
            let amountCents: number;
            try {
              amountCents = parseScCents(item.amount);
            } catch {
              bump(dropped, 'expenditure_unreadable');
              continue;
            }
            const vendor = optionalString(item.vendorName);
            const safePayee =
              vendor !== null &&
              !looksPersonal(vendor) &&
              !looksLikePersonName(vendor) &&
              (BUSINESS_OR_PARTY_CUE.test(vendor.toUpperCase()) ||
                !/^[A-Z][a-z]+(?:\s+[A-Z]\.?)?\s+[A-Z][a-z]+$/u.test(vendor))
                ? vendor
                : null;
            rows.push({
              filerId,
              reportId: asString(item.reportId) || `sc-exp-${String(year)}`,
              date,
              amountCents,
              purposeCode: null,
              purposeText: optionalString(item.expDesc ?? item.description),
              payeeName: safePayee,
              payeeEntityCode: null,
              payeeZip: null,
            });
          }
          expenditureCache.set(year, rows);
        }
        for (const row of rows) {
          if (wanted.has(row.filerId) && row.date >= window.from && row.date <= window.to) {
            yield row;
          }
        }
      }
    },

    report() {
      const datasets: Record<
        string,
        { edition: string; downloaded_on: string; source_url: string }
      > = {};
      if (today !== null) {
        datasets[SC_DATASET_ID] = {
          edition: today,
          downloaded_on: today,
          source_url: SC_HOME_PAGE,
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

  return adapter;
}

export const scEthicsEntry: StateAdapterEntry = {
  id: 'sc-ethics',
  state: 'SC',
  profile: scEthicsProfile,
  create: (classifier) => makeScEthicsAdapter({ classifier }),
};
