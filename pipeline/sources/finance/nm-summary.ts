// New Mexico Secretary of State Campaign Finance Information System (CFIS) summary reader.
//
// Queries three official public keyless JSON endpoints on https://login.cfis.sos.state.nm.us:
// 1. `POST /api/Organization/SearchCandidates` (paginated candidate index filtered in memory to
//    state legislative and statewide offices).
// 2. `GET /api/Organization/GetCandidateSummaryInformation?memberId=<id>&year=0` (aggregate
//    contributions, in-kind contributions, expenditures, cash on hand, and debt balance).
// 3. `GET /api/Filing/GetFilings?officeID=<o>&committeeID=<id>&electionYear=0&districtId=<d>&electionId=0`
//    (filed report dates, reporting period bounds, report IDs, and amendment flags).
//
// Privacy and accuracy rules enforced:
// - Summary-only: never queries transaction/donor endpoints and never stores, logs, or returns
//   candidate street addresses, emails, phone numbers, or treasurer names.
// - Rejects any candidate name or office failing `looksPersonal`.
// - Negative cash-on-hand and debt balances are withheld as null (never clamped to 0).
// - Every emitted `StateFiledReport` requires authentic filed report dates and passes
//   `validateFiledReports`.
import { looksPersonal, normaliseOfficeText } from '@citizenrun/shared';
import type { ContestJurisdiction, ContestOffice } from '../../filings/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import { validateFiledReports } from '../../money/state/filed-reports.ts';
import type { HeldFiledReport, StateFiledReport } from '../../money/state/types.ts';
import type { FinanceAdapter, FinanceBalance, FinanceEdition } from '../finance.ts';
import {
  byteOrder,
  datedCashBalance,
  ensureSummaryEdition,
  normaliseDistrictToken,
  oneSpace,
  parseIsoDate,
  parseMoneyCents,
  readStoredSummaryBalances,
  resolveSummaryOffice,
  streamRequestBuffer,
  stringField,
  validElectionCycleYear,
  withholdNegative,
} from './common.ts';
import type { FinanceSummaryCounts, FinanceSummaryRow, StoredSummaryPayload } from './types.ts';
import { emptySummaryCounts } from './types.ts';
import { sortSummaryRows } from './vendor-portal.ts';

export const SOURCE_IDS = ['nm-sos-cf'] as const;
export const NM_SUMMARY_SOURCE_ID = 'nm-sos-cf';
export const NM_SUMMARY_DATASET = 'nm-sos-cf-summary';
export const NM_CFIS_BASE_URL = 'https://login.cfis.sos.state.nm.us';
export const NM_PUBLIC_PORTAL_URL = 'https://login.cfis.sos.state.nm.us/';
export const NM_SEARCH_CANDIDATES_URL = `${NM_CFIS_BASE_URL}/api/Organization/SearchCandidates`;
export const NM_DEFAULT_PAGE_SIZE = 250;
export const NM_MAX_PAGES = 20;

export const NM_STATEWIDE_MAP: Readonly<Record<string, string>> = Object.freeze({
  Governor: 'governor',
  'Lieutenant Governor': 'statewide-executive-other',
  'Secretary of State': 'secretary-of-state',
  'Attorney General': 'attorney-general',
  'State Treasurer': 'state-treasurer',
  'State Auditor': 'statewide-executive-other',
  'Commissioner of Public Lands': 'statewide-executive-other',
  'Justice of the Supreme Court': 'state-supreme-court',
  'Judge of the Court of Appeals': 'state-appellate-court',
});

const NM_STATEWIDE_BY_NORM: ReadonlyMap<string, string> = new Map(
  Object.entries(NM_STATEWIDE_MAP).map(([label, type]) => [normaliseOfficeText(label), type]),
);

const NM_LEGISLATIVE_OFFICES: ReadonlySet<string> = new Set([
  normaliseOfficeText('State Senator'),
  normaliseOfficeText('State Representative'),
]);

const CANDIDATE_FINANCE_TYPE_RE = /\bcandidate\b/iu;

export function nmCandidateSummaryUrl(memberId: string, year = 0): string {
  return (
    `${NM_CFIS_BASE_URL}/api/Organization/GetCandidateSummaryInformation` +
    `?memberId=${encodeURIComponent(memberId)}&year=${String(year)}`
  );
}

export function nmCandidateFilingsUrl(opts: {
  readonly officeId: number;
  readonly committeeId: string;
  readonly districtId: number;
  readonly electionYear?: number;
  readonly electionId?: number;
}): string {
  return (
    `${NM_CFIS_BASE_URL}/api/Filing/GetFilings` +
    `?officeID=${String(opts.officeId)}` +
    `&committeeID=${encodeURIComponent(opts.committeeId)}` +
    `&electionYear=${String(opts.electionYear ?? 0)}` +
    `&districtId=${String(opts.districtId)}` +
    `&electionId=${String(opts.electionId ?? 0)}`
  );
}

/** Maps a New Mexico statewide office label to its canonical office type id, or null. */
export function nmStatewideOfficeOf(officeText: string | null): string | null {
  if (officeText === null) return null;
  const norm = normaliseOfficeText(officeText);
  return norm === '' ? null : (NM_STATEWIDE_BY_NORM.get(norm) ?? null);
}

/** True when `officeName` is a New Mexico state legislative or statewide office. */
export function isNmStateOffice(officeName: string): boolean {
  const norm = normaliseOfficeText(officeName);
  return NM_LEGISLATIVE_OFFICES.has(norm) || NM_STATEWIDE_BY_NORM.has(norm);
}

export type NmCandidateEntry = {
  readonly memberId: string;
  readonly candidateName: string;
  readonly officeName: string;
  readonly district: string | null;
  readonly electionYear: number | null;
  readonly officeId: number;
  readonly districtId: number;
};

export type NmCandidateSummary = {
  readonly raisedCents: number;
  readonly spentCents: number;
  readonly closingCashCents: number | null;
  readonly debtsCents: number | null;
};

export type NmFilingWindow = {
  readonly reportId: string;
  readonly reportName: string | null;
  readonly isAmendment: boolean;
  readonly coveredFrom: string;
  readonly periodTo: string;
  readonly reportDate: string;
};

export type NmReadResult = {
  readonly candidates: readonly NmCandidateEntry[];
  readonly summaries: readonly FinanceSummaryRow[];
  readonly reports: readonly StateFiledReport[];
  readonly held: readonly HeldFiledReport[];
  readonly rowsRead: number;
  readonly personalDataRejected: number;
};

function asObject(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function intField(obj: Record<string, unknown>, key: string): number {
  const raw = obj[key];
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.trunc(raw);
  }
  if (typeof raw === 'string' && /^-?\d+$/u.test(raw.trim())) {
    return Number.parseInt(raw.trim(), 10);
  }
  return 0;
}

/**
 * Parses one page of `POST /api/Organization/SearchCandidates` into state legislative and
 * statewide candidate records. Drops all local offices, non-candidate finance types, and any
 * record failing `looksPersonal`. Never reads address, phone, email, or treasurer columns.
 */
export function parseNmCandidatesPage(
  json: unknown,
  today: string,
  counts: FinanceSummaryCounts = emptySummaryCounts(),
): {
  readonly candidates: NmCandidateEntry[];
  readonly totalRows: number | null;
  readonly rowsRead: number;
  readonly personalDataRejected: number;
} {
  if (!Array.isArray(json)) {
    return { candidates: [], totalRows: null, rowsRead: 0, personalDataRejected: 0 };
  }
  let rowsRead = 0;
  let personalDataRejected = 0;
  let totalRows: number | null = null;
  const candidates: NmCandidateEntry[] = [];

  for (const item of json) {
    rowsRead += 1;
    counts.rowsRead += 1;
    const obj = asObject(item);
    if (obj === null) continue;
    if (typeof obj['TotalRows'] === 'number' && Number.isInteger(obj['TotalRows'])) {
      totalRows = obj['TotalRows'];
    }
    const financeType = oneSpace(stringField(obj, 'FinanceType'));
    if (financeType !== '' && !CANDIDATE_FINANCE_TYPE_RE.test(financeType)) {
      continue;
    }
    const officeName = oneSpace(stringField(obj, 'OfficeName'));
    if (officeName === '' || !isNmStateOffice(officeName)) {
      continue;
    }
    const memberId = oneSpace(stringField(obj, 'IDNumber'));
    const candidateName = oneSpace(stringField(obj, 'CandidateName'));
    if (memberId === '' || candidateName === '') {
      counts.incompleteSkipped += 1;
      continue;
    }
    if (looksPersonal(candidateName) || looksPersonal(officeName)) {
      personalDataRejected += 1;
      counts.personalDataRejected += 1;
      continue;
    }
    const rawDistrict = stringField(obj, 'District');
    const district = normaliseDistrictToken(rawDistrict || null);
    const electionYear = validElectionCycleYear(obj['ElectionYear'], today);

    candidates.push({
      memberId,
      candidateName,
      officeName,
      district,
      electionYear,
      officeId: intField(obj, 'OfficeId'),
      districtId: intField(obj, 'DistrictId'),
    });
  }

  return { candidates, totalRows, rowsRead, personalDataRejected };
}

/**
 * Parses `GET /api/Organization/GetCandidateSummaryInformation?memberId=<id>&year=0`.
 * Combines monetary and in-kind contributions into `raisedCents` and monetary + in-kind
 * expenditures into `spentCents`. Negative cash and debt balances are withheld as null.
 */
export function parseNmCandidateSummary(
  json: unknown,
  counts?: FinanceSummaryCounts,
): NmCandidateSummary | null {
  const row = Array.isArray(json) ? asObject(json[0]) : asObject(json);
  if (row === null) return null;

  const monetaryContrib = parseMoneyCents(row['TotalContributions']) ?? 0;
  const inKindContrib = parseMoneyCents(row['TotalInkindContributions']) ?? 0;
  const monetaryExpend = parseMoneyCents(row['TotalExpenditures']) ?? 0;
  const inKindExpend = parseMoneyCents(row['TotalInkindExpenditures']) ?? 0;
  const rawCash = parseMoneyCents(row['TotalCashonHand']);
  const rawDebt = parseMoneyCents(row['TotalDebtBalance']);

  const raisedCents = monetaryContrib + inKindContrib;
  const spentCents = monetaryExpend + inKindExpend;
  if (raisedCents < 0 || spentCents < 0) {
    if (counts !== undefined) counts.negativeWithheld += 1;
    return null;
  }

  const closingCashCents = withholdNegative(rawCash, () => {
    if (counts !== undefined) counts.negativeWithheld += 1;
  });
  const debtsCents = withholdNegative(rawDebt, () => {
    if (counts !== undefined) counts.negativeWithheld += 1;
  });

  return { raisedCents, spentCents, closingCashCents, debtsCents };
}

type ParsedNmFiling = {
  readonly reportId: string;
  readonly reportName: string | null;
  readonly isAmendment: boolean;
  readonly periodFrom: string;
  readonly periodTo: string;
  readonly filedDate: string;
  readonly electionYear: number | null;
};

/**
 * Parses `GET /api/Filing/GetFilings` into the candidate's covered date window and newest filed
 * report metadata. Filters to filings matching `electionYear` when any exist for that year, and
 * rejects any filing with missing or future period-end dates.
 */
export function parseNmCandidateFilings(
  json: unknown,
  today: string,
  electionYear?: number | null,
): NmFilingWindow | null {
  if (!Array.isArray(json)) return null;
  const parsed: ParsedNmFiling[] = [];

  for (const item of json) {
    const obj = asObject(item);
    if (obj === null) continue;
    const rawId = obj['ReportID'] ?? obj['ReportId'];
    const reportId =
      typeof rawId === 'number' && Number.isInteger(rawId) && rawId > 0
        ? String(rawId)
        : oneSpace(stringField(obj, 'ReportID') || stringField(obj, 'ReportId'));
    if (reportId === '') continue;

    const filedDate = parseIsoDate(obj['FiledDate'], today);
    const periodTo = parseIsoDate(obj['FilingEndDate'], today) ?? filedDate;
    if (periodTo === null) continue;
    const rawStart = parseIsoDate(obj['FilingStartDate'], today);
    const periodFrom = rawStart !== null && rawStart <= periodTo ? rawStart : periodTo;
    const reportDate = filedDate ?? periodTo;
    const rawAmended = obj['Amended'];
    const isAmendment =
      rawAmended === true ||
      (typeof rawAmended === 'number' && rawAmended > 0) ||
      (typeof rawAmended === 'string' &&
        (rawAmended.trim() === '1' ||
          rawAmended.trim().toLowerCase() === 'true' ||
          rawAmended.trim().toLowerCase() === 'amended'));
    const rawName = oneSpace(stringField(obj, 'ReportName'));
    const reportName = rawName !== '' && !looksPersonal(rawName) ? rawName : null;
    const filingYear = validElectionCycleYear(obj['ElectionYear'], today);

    parsed.push({
      reportId,
      reportName,
      isAmendment,
      periodFrom,
      periodTo,
      filedDate: reportDate,
      electionYear: filingYear,
    });
  }

  if (parsed.length === 0) return null;
  const yearFiltered =
    electionYear !== undefined && electionYear !== null
      ? parsed.filter((f) => f.electionYear === electionYear)
      : parsed;
  const active = yearFiltered.length > 0 ? yearFiltered : parsed;

  let latest = active[0];
  if (latest === undefined) return null;
  let coveredFrom = latest.periodFrom;

  for (const filing of active) {
    if (filing.periodFrom < coveredFrom) {
      coveredFrom = filing.periodFrom;
    }
    const cmp =
      byteOrder(filing.periodTo, latest.periodTo) ||
      byteOrder(filing.filedDate, latest.filedDate) ||
      Number(filing.isAmendment) - Number(latest.isAmendment) ||
      byteOrder(filing.reportId, latest.reportId);
    if (cmp > 0) {
      latest = filing;
    }
  }

  if (coveredFrom > latest.periodTo) {
    coveredFrom = latest.periodTo;
  }

  return {
    reportId: `nm-cfis:${latest.reportId}`,
    reportName: latest.reportName,
    isAmendment: latest.isAmendment,
    coveredFrom,
    periodTo: latest.periodTo,
    reportDate: latest.filedDate,
  };
}

/** Builds a `StateFiledReport` from a candidate record, summary totals, and filing dates. */
export function buildNmFiledReport(
  candidate: NmCandidateEntry,
  summary: NmCandidateSummary,
  filing: NmFilingWindow,
): StateFiledReport {
  return {
    filerId: candidate.memberId,
    reportId: filing.reportId,
    isAmendment: filing.isAmendment,
    ...(filing.reportName === null ? {} : { reportName: filing.reportName }),
    periodFrom: filing.coveredFrom,
    periodTo: filing.periodTo,
    reportDate: filing.reportDate,
    openingCashCents: null,
    raisedCents: summary.raisedCents,
    spentCents: summary.spentCents,
    closingCashCents: summary.closingCashCents,
    ...(summary.debtsCents === null ? {} : { debtsCents: summary.debtsCents }),
    loansIncludedInRaised: null,
    carryForwardIncludedInRaised: null,
    sourceUrl: NM_PUBLIC_PORTAL_URL,
  };
}

export function resolveNmFinanceOffice(
  officeText: string,
  offices: readonly ContestOffice[],
  jurisdictions?: readonly ContestJurisdiction[],
): string | null {
  return resolveSummaryOffice({
    state: 'NM',
    officeText,
    offices,
    ...(jurisdictions === undefined ? {} : { jurisdictions }),
    statewideMap: NM_STATEWIDE_MAP,
    houseLabels: ['State Representative', 'House', 'Representative'],
    senateLabels: ['State Senator', 'Senate', 'Senator'],
  });
}

async function fetchJson(ctx: RunContext, url: string, postBody?: unknown): Promise<unknown> {
  const bytes = await streamRequestBuffer(ctx.fetcher, {
    url,
    class: 'api',
    method: postBody === undefined ? 'GET' : 'POST',
    state: 'NM',
    headers:
      postBody === undefined
        ? { accept: 'application/json' }
        : { accept: 'application/json', 'content-type': 'application/json' },
    ...(postBody === undefined ? {} : { body: new TextEncoder().encode(JSON.stringify(postBody)) }),
  });
  if (bytes === null) return null;
  try {
    return JSON.parse(bytes.toString('utf8')) as unknown;
  } catch {
    return null;
  }
}

function defaultElectionYears(today: string): number[] {
  const year = Number(today.slice(0, 4));
  const even = year % 2 === 0 ? year : year + 1;
  return [even - 2, even];
}

/**
 * Reads New Mexico state legislative and statewide candidate campaign finance summaries and
 * dated filed reports from the official keyless CFIS JSON API with zero donor or contact PII.
 */
export async function readNmFiledReports(
  ctx: RunContext,
  opts: {
    readonly electionYears?: readonly number[];
    readonly pageSize?: number;
    readonly maxPages?: number;
  } = {},
): Promise<NmReadResult | null> {
  const counts = emptySummaryCounts();
  const pageSize = opts.pageSize ?? NM_DEFAULT_PAGE_SIZE;
  const maxPages = opts.maxPages ?? NM_MAX_PAGES;
  const years =
    opts.electionYears !== undefined && opts.electionYears.length > 0
      ? [...new Set(opts.electionYears)].sort((a, b) => a - b)
      : defaultElectionYears(ctx.today);

  const byMember = new Map<string, NmCandidateEntry>();
  let rowsRead = 0;
  let personalDataRejected = 0;
  let fetchedAny = false;

  for (const year of years) {
    for (let page = 1; page <= maxPages; page += 1) {
      const json = await fetchJson(ctx, NM_SEARCH_CANDIDATES_URL, {
        ElectionYear: String(year),
        PageNumber: page,
        PageSize: pageSize,
      });
      if (json === null) {
        if (!fetchedAny && page === 1 && year === years[0]) {
          return null;
        }
        break;
      }
      fetchedAny = true;
      const parsed = parseNmCandidatesPage(json, ctx.today, counts);
      rowsRead += parsed.rowsRead;
      personalDataRejected += parsed.personalDataRejected;
      for (const cand of parsed.candidates) {
        const prev = byMember.get(cand.memberId);
        if (prev === undefined || (cand.electionYear ?? 0) >= (prev.electionYear ?? 0)) {
          byMember.set(cand.memberId, cand);
        }
      }
      if (parsed.rowsRead < pageSize) {
        break;
      }
      if (parsed.totalRows !== null && page * pageSize >= parsed.totalRows) {
        break;
      }
    }
  }

  const candidates = [...byMember.values()].sort((a, b) => byteOrder(a.memberId, b.memberId));
  const summaries: FinanceSummaryRow[] = [];
  const rawReports: StateFiledReport[] = [];

  for (const candidate of candidates) {
    const summaryJson = await fetchJson(ctx, nmCandidateSummaryUrl(candidate.memberId, 0));
    const summary = parseNmCandidateSummary(summaryJson, counts);
    if (summary === null) continue;

    const filingsJson = await fetchJson(
      ctx,
      nmCandidateFilingsUrl({
        officeId: candidate.officeId,
        committeeId: candidate.memberId,
        districtId: candidate.districtId,
      }),
    );
    const filing = parseNmCandidateFilings(filingsJson, ctx.today, candidate.electionYear);
    if (filing === null) continue;

    rawReports.push(buildNmFiledReport(candidate, summary, filing));
    summaries.push({
      state: 'NM',
      sourceId: NM_SUMMARY_SOURCE_ID,
      scope: 'state',
      filerId: candidate.memberId,
      filerName: candidate.candidateName,
      officeText: `${candidate.officeName}|${candidate.district ?? ''}|`,
      district: candidate.district,
      jurisdictionText: null,
      electionYear: candidate.electionYear,
      raisedCents: summary.raisedCents,
      spentCents: summary.spentCents,
      cashOnHandCents: summary.closingCashCents,
      reportDate: summary.closingCashCents === null ? null : filing.periodTo,
      sourceUrl: NM_PUBLIC_PORTAL_URL,
    });
    counts.rowsEmitted += 1;
  }

  const { valid, held } = validateFiledReports(rawReports);
  ctx.log.info('nm_finance.summary', {
    ...counts,
    candidates: candidates.length,
    reports: valid.length,
    held: held.length,
  });
  return {
    candidates,
    summaries: sortSummaryRows(summaries),
    reports: valid,
    held,
    rowsRead,
    personalDataRejected,
  };
}

async function fetchNmSummaryPayload(ctx: RunContext): Promise<StoredSummaryPayload | null> {
  const read = await readNmFiledReports(ctx);
  if (read === null) return null;
  const balances: FinanceBalance[] = [];
  for (const row of read.summaries) {
    const balance = datedCashBalance(row, ctx.today);
    if (balance !== null) {
      balances.push(balance);
    }
  }
  return {
    sourceId: NM_SUMMARY_SOURCE_ID,
    state: 'NM',
    fetchedOn: ctx.today,
    balances,
    summaries: read.summaries,
  };
}

export function ensureNmFinanceEdition(ctx: RunContext): Promise<FinanceEdition | null> {
  return ensureSummaryEdition({
    ctx,
    dataset: NM_SUMMARY_DATASET,
    sourceUrl: NM_SEARCH_CANDIDATES_URL,
    freshDays: 1,
    fetchPayload: () => fetchNmSummaryPayload(ctx),
  });
}

export function createNmSosFinance(): FinanceAdapter {
  return {
    id: NM_SUMMARY_SOURCE_ID,
    state: 'NM',
    async *balances(ctx) {
      const edition = await ensureNmFinanceEdition(ctx);
      yield* readStoredSummaryBalances(ctx, edition);
    },
    async *registrations() {},
  };
}

export const nmSosFinance: FinanceAdapter = createNmSosFinance();
