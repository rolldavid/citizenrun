// Georgia PeachFile campaign-finance summary and cash-on-hand reader.
// Reads candidate registrations via GetCandidateDetails (pageSize 100 — 1000 is refused) to select
// the newest active election cycle per filer, then fetches dated cash on hand from
// GetFinancialSummaryDetails (paired with reportEndDate or GetFilerReport endDate). Cash is NEVER
// taken from the undated candidate list. Negative amounts are withheld (never clamped to 0),
// transfers are dropped, and personal contact fields are never read, stored, or logged.
import type { ContestJurisdiction, ContestOffice } from '../../filings/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import type { FinanceAdapter, FinanceBalance, FinanceEdition } from '../finance.ts';
import {
  byteOrder,
  datedCashBalance,
  ensureSummaryEdition,
  formatCandidateName,
  isTransferText,
  normaliseDistrictToken,
  oneSpace,
  parseMoneyCents,
  readStoredSummaryBalances,
  resolveSummaryOffice,
  stringField,
  validElectionCycleYear,
  withholdNegative,
} from './common.ts';
import type { FinanceSummaryCounts, FinanceSummaryRow, StoredSummaryPayload } from './types.ts';
import { emptySummaryCounts } from './types.ts';
import {
  fetchAllVendorPages,
  parseVendorReportDateMap,
  parseVendorSummary,
  postJsonText,
  sortSummaryRows,
} from './vendor-portal.ts';
import type { VendorFinancialSummary } from './vendor-portal.ts';

export const SOURCE_IDS = ['ga-ethics-cf'] as const;
export const GA_SUMMARY_SOURCE_ID = 'ga-ethics-cf';
export const GA_SUMMARY_DATASET = 'ga-ethics-cf-summary';
export const GA_HOME_PAGE = 'https://peachfile.ethics.ga.gov/';

const GA_API = 'https://api-peachfile.ethics.ga.gov/api';
export const GA_CANDIDATES_URL = `${GA_API}/PublicFilerDetails/GetCandidateDetails`;
export const GA_SUMMARY_URL = `${GA_API}/PublicFilerDetails/GetFinancialSummaryDetails`;
export const GA_FILER_REPORTS_URL = `${GA_API}/PublicFiledReportAndDownload/GetFilerReport`;

/** PeachFile refuses pageSize 1000; 100 is the verified maximum. */
export const GA_SUMMARY_PAGE_SIZE = 100;
export const GA_SUMMARY_MAX_PAGES = 200;

export const GA_STATEWIDE_MAP: Readonly<Record<string, string>> = Object.freeze({
  Governor: 'governor',
  'Lieutenant Governor': 'statewide-executive-other',
  'Secretary of State': 'secretary-of-state',
  'Attorney General': 'attorney-general',
  'Commissioner of Agriculture': 'statewide-executive-other',
  'Commissioner of Insurance': 'insurance-commissioner',
  'Commissioner of Labor': 'labor-commissioner',
  'Public Service Commissioner': 'utility-commission',
});

export type GaCandidateListing = {
  readonly filerId: string;
  readonly filerRegistrationGuid: string;
  readonly filerName: string;
  readonly office: string;
  readonly district: string | null;
  readonly electionYear: number | null;
  readonly listRaisedCents: number | null;
  readonly listSpentCents: number | null;
};

function hasMoney(item: GaCandidateListing): boolean {
  return (item.listRaisedCents ?? 0) > 0 || (item.listSpentCents ?? 0) > 0;
}

/**
 * Parses candidate list rows and selects the newest election cycle with money per filer
 * (falling back to the newest row when none has money). Cash is intentionally NOT read from the
 * list because the list carries no report date.
 */
export function selectGaNewestCandidates(
  items: readonly Record<string, unknown>[],
  today: string,
  counts: FinanceSummaryCounts = emptySummaryCounts(),
): GaCandidateListing[] {
  const maxYear = Number(today.slice(0, 4));
  const byFiler = new Map<string, GaCandidateListing>();

  for (const item of items) {
    counts.rowsRead += 1;
    const txLabel = stringField(item, 'transactionType') || stringField(item, 'registrationType');
    if (txLabel !== '' && isTransferText(txLabel)) {
      counts.transfersDropped += 1;
      continue;
    }
    const filerId = stringField(item, 'filerEntityID') || stringField(item, 'filerEntityId');
    const guid = stringField(item, 'guid') || stringField(item, 'filerRegistrationGuid');
    const office = stringField(item, 'office');
    if (filerId === '' || guid === '' || office === '') {
      counts.incompleteSkipped += 1;
      continue;
    }
    const filerName = formatCandidateName(
      item['candidateFirstName'],
      item['candidateLastName'],
      item['filerName'],
    );
    if (filerName === null) {
      counts.personalDataRejected += 1;
      continue;
    }
    const rawYear = validElectionCycleYear(item['electionCycle'] ?? item['electionYear'], today);
    const electionYear = rawYear !== null && rawYear <= maxYear + 2 ? rawYear : null;
    const district = normaliseDistrictToken(
      typeof item['districtName'] === 'string'
        ? oneSpace(item['districtName'])
        : typeof item['district'] === 'string'
          ? oneSpace(item['district'])
          : null,
    );
    const listRaisedCents = withholdNegative(
      parseMoneyCents(item['totalContributions'] ?? item['totalRaised']),
      () => {
        counts.negativeWithheld += 1;
      },
    );
    const listSpentCents = withholdNegative(
      parseMoneyCents(item['totalExpenditures'] ?? item['totalSpent']),
      () => {
        counts.negativeWithheld += 1;
      },
    );

    const candidate: GaCandidateListing = {
      filerId,
      filerRegistrationGuid: guid,
      filerName,
      office,
      district,
      electionYear,
      listRaisedCents,
      listSpentCents,
    };

    const existing = byFiler.get(filerId);
    if (existing === undefined) {
      byFiler.set(filerId, candidate);
      continue;
    }
    counts.duplicatesRemoved += 1;
    const existingMoney = hasMoney(existing);
    const candidateMoney = hasMoney(candidate);
    const candidateNewer =
      (candidateMoney && !existingMoney) ||
      (candidateMoney === existingMoney &&
        (candidate.electionYear ?? 0) > (existing.electionYear ?? 0));
    if (candidateNewer) {
      byFiler.set(filerId, candidate);
    }
  }

  return [...byFiler.values()].sort((a, b) => byteOrder(a.filerId, b.filerId));
}

/**
 * Combines selected Georgia candidates with per-filer summary responses and optional report-list
 * end dates. Cash on hand is emitted ONLY when a valid report end date (`<= today`) is present
 * and the balance is non-negative.
 */
export function buildGaSummaryRows(input: {
  readonly candidates: readonly GaCandidateListing[];
  readonly summariesByGuid: ReadonlyMap<string, VendorFinancialSummary>;
  readonly reportDatesByGuid?: ReadonlyMap<string, string>;
  readonly today: string;
  readonly counts?: FinanceSummaryCounts;
}): FinanceSummaryRow[] {
  const counts = input.counts ?? emptySummaryCounts();
  const rows: FinanceSummaryRow[] = [];

  for (const candidate of input.candidates) {
    const summary = input.summariesByGuid.get(candidate.filerRegistrationGuid);
    const reportDate =
      summary?.reportDate ?? input.reportDatesByGuid?.get(candidate.filerRegistrationGuid) ?? null;

    const raisedCents = withholdNegative(summary?.raisedCents ?? candidate.listRaisedCents, () => {
      counts.negativeWithheld += 1;
    });
    const spentCents = withholdNegative(summary?.spentCents ?? candidate.listSpentCents, () => {
      counts.negativeWithheld += 1;
    });
    const rawCash = summary?.cashOnHandCents ?? null;
    let cashOnHandCents = withholdNegative(rawCash, () => {
      counts.negativeWithheld += 1;
    });
    if (cashOnHandCents !== null && reportDate === null) {
      counts.undatedCashHeld += 1;
      cashOnHandCents = null;
    }

    const officeText = `${candidate.office}|${candidate.district ?? ''}|`;
    counts.rowsEmitted += 1;
    rows.push({
      state: 'GA',
      sourceId: GA_SUMMARY_SOURCE_ID,
      scope: 'state',
      filerId: candidate.filerId,
      filerName: candidate.filerName,
      officeText,
      district: candidate.district,
      jurisdictionText: null,
      electionYear: candidate.electionYear,
      raisedCents,
      spentCents,
      cashOnHandCents,
      reportDate: cashOnHandCents === null ? null : reportDate,
      sourceUrl: GA_HOME_PAGE,
    });
  }

  return sortSummaryRows(rows);
}

export function resolveGaFinanceOffice(
  officeText: string,
  offices: readonly ContestOffice[],
  jurisdictions?: readonly ContestJurisdiction[],
): string | null {
  return resolveSummaryOffice({
    state: 'GA',
    officeText,
    offices,
    ...(jurisdictions === undefined ? {} : { jurisdictions }),
    statewideMap: GA_STATEWIDE_MAP,
    houseLabels: ['State Representative'],
    senateLabels: ['State Senator'],
  });
}

async function fetchGaSummaryPayload(ctx: RunContext): Promise<StoredSummaryPayload | null> {
  const counts = emptySummaryCounts();
  const candidateItems = await fetchAllVendorPages({
    fetcher: ctx.fetcher,
    url: GA_CANDIDATES_URL,
    state: 'GA',
    pageSize: GA_SUMMARY_PAGE_SIZE,
    maxPages: GA_SUMMARY_MAX_PAGES,
  });
  if (candidateItems === null) {
    return null;
  }
  const candidates = selectGaNewestCandidates(candidateItems, ctx.today, counts);
  const reportItems = await fetchAllVendorPages({
    fetcher: ctx.fetcher,
    url: GA_FILER_REPORTS_URL,
    state: 'GA',
    pageSize: GA_SUMMARY_PAGE_SIZE,
    maxPages: GA_SUMMARY_MAX_PAGES,
  });
  const reportDatesByGuid =
    reportItems === null
      ? new Map<string, string>()
      : parseVendorReportDateMap(reportItems, ctx.today);

  const summariesByGuid = new Map<string, VendorFinancialSummary>();
  for (const candidate of candidates) {
    const text = await postJsonText({
      fetcher: ctx.fetcher,
      url: GA_SUMMARY_URL,
      state: 'GA',
      body: { filerRegistrationGuid: candidate.filerRegistrationGuid },
    });
    if (text === null) {
      continue;
    }
    const parsed = parseVendorSummary(text, ctx.today);
    if (parsed !== null) {
      summariesByGuid.set(candidate.filerRegistrationGuid, parsed);
    }
  }

  const summaries = buildGaSummaryRows({
    candidates,
    summariesByGuid,
    reportDatesByGuid,
    today: ctx.today,
    counts,
  });
  const balances: FinanceBalance[] = [];
  for (const row of summaries) {
    const balance = datedCashBalance(row, ctx.today);
    if (balance !== null) {
      balances.push(balance);
    }
  }
  ctx.log.info('ga_finance.summary', { ...counts, balances: balances.length });
  return {
    sourceId: GA_SUMMARY_SOURCE_ID,
    state: 'GA',
    fetchedOn: ctx.today,
    balances,
    summaries,
    counts,
  };
}

export function ensureGaFinanceEdition(ctx: RunContext): Promise<FinanceEdition | null> {
  return ensureSummaryEdition({
    ctx,
    dataset: GA_SUMMARY_DATASET,
    sourceUrl: GA_CANDIDATES_URL,
    freshDays: 1,
    fetchPayload: () => fetchGaSummaryPayload(ctx),
  });
}

export function createGaEthicsFinance(): FinanceAdapter {
  return {
    id: GA_SUMMARY_SOURCE_ID,
    state: 'GA',
    async *balances(ctx) {
      const edition = await ensureGaFinanceEdition(ctx);
      yield* readStoredSummaryBalances(ctx, edition);
    },
    async *registrations() {},
  };
}

export const gaEthicsFinance: FinanceAdapter = createGaEthicsFinance();
