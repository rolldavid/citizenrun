// Idaho Sunshine campaign-finance summary and cash-on-hand reader (state and local offices).
// Reads GetCandidateDetails (state + county/city/school local candidates) keeping only the newest
// election year per filer, then fetches dated cash on hand from GetFilerFinancialSummary (which
// returns reportEndDate and endBalance). Cash is NEVER read from the undated list endpoint.
// Negative balances are withheld (never clamped to 0), window years are capped at today's year,
// and personal contact columns are never read, stored, or logged.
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
import type {
  FinanceSummaryCounts,
  FinanceSummaryRow,
  FinanceSummaryScope,
  StoredSummaryPayload,
} from './types.ts';
import { emptySummaryCounts } from './types.ts';
import {
  fetchAllVendorPages,
  parseVendorSummary,
  postJsonText,
  sortSummaryRows,
} from './vendor-portal.ts';
import type { VendorFinancialSummary } from './vendor-portal.ts';

export const SOURCE_IDS = ['id-sos-cf'] as const;
export const ID_SUMMARY_SOURCE_ID = 'id-sos-cf';
export const ID_SUMMARY_DATASET = 'id-sos-cf-summary';
export const ID_PORTAL_URL = 'https://sunshine.voteidaho.gov/public/cf/downloads';

const ID_API = 'https://api-sunshine.voteidaho.gov/api';
export const ID_CANDIDATES_URL = `${ID_API}/PublicFilerDetails/GetCandidateDetails`;
export const ID_SUMMARY_URL = `${ID_API}/PublicFilerDetails/GetFilerFinancialSummary`;

export const ID_SUMMARY_PAGE_SIZE = 5000;
export const ID_SUMMARY_MAX_PAGES = 20;
/** Maximum fraction of candidate rows allowed to be skipped before flagging/refusing the fetch. */
export const ID_MAX_SKIPPED_RATIO = 0.05;

export const ID_STATEWIDE_MAP: Readonly<Record<string, string>> = Object.freeze({
  Governor: 'governor',
  'Lieutenant Governor': 'statewide-executive-other',
  'Secretary of State': 'secretary-of-state',
  'State Controller': 'state-treasurer',
  'State Treasurer': 'state-treasurer',
  'Attorney General': 'attorney-general',
  'Supreme Court Justice': 'state-appellate-judge',
  'Appellate Court Judge': 'state-appellate-judge',
});

const ID_STATE_OFFICES: ReadonlySet<string> = new Set([
  'State Representative',
  'State Senator',
  ...Object.keys(ID_STATEWIDE_MAP),
]);

export type IdCandidateListing = {
  readonly filerId: string;
  readonly filerRegistrationGuid: string;
  readonly scope: FinanceSummaryScope;
  readonly filerName: string;
  readonly office: string;
  readonly district: string | null;
  readonly seatZone: string | null;
  readonly jurisdictionText: string | null;
  readonly electionYear: number | null;
  readonly listRaisedCents: number | null;
  readonly listSpentCents: number | null;
  readonly listBalanceCents: number | null;
  readonly active: boolean;
};

/** Fraction of candidate list rows skipped due to missing required keys. */
export function idSkippedRatio(
  counts: Pick<FinanceSummaryCounts, 'rowsRead' | 'incompleteSkipped'>,
): number {
  return counts.rowsRead === 0 ? 0 : counts.incompleteSkipped / counts.rowsRead;
}

function classifyScope(office: string, jurisdiction: string | null): FinanceSummaryScope {
  if (ID_STATE_OFFICES.has(office)) {
    return 'state';
  }
  if (jurisdiction !== null && !/^state(?:\s+of\s+idaho)?$/iu.test(jurisdiction)) {
    return 'local';
  }
  return 'local';
}

/**
 * Parses Idaho candidate rows (both state and local offices) and keeps ONLY the newest election
 * year per filer. Cash is intentionally NOT taken from the undated candidate list.
 */
export function selectIdNewestCandidates(
  items: readonly Record<string, unknown>[],
  today: string,
  counts: FinanceSummaryCounts = emptySummaryCounts(),
): IdCandidateListing[] {
  const currentYear = Number(today.slice(0, 4));
  const byFiler = new Map<string, IdCandidateListing>();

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
    const rawYear = validElectionCycleYear(item['electionYear'] ?? item['electionCycle'], today);
    const electionYear = rawYear !== null && rawYear <= currentYear ? rawYear : null;
    const rawDistrict =
      typeof item['cityDistrict'] === 'string' ? oneSpace(item['cityDistrict']) : null;
    const rawSeatZone = typeof item['seatZone'] === 'string' ? oneSpace(item['seatZone']) : '';
    const seatZone = rawSeatZone === '' ? null : rawSeatZone;
    const district = normaliseDistrictToken(
      rawDistrict !== null && rawDistrict !== '' ? rawDistrict : seatZone,
    );
    const rawJurisdiction =
      typeof item['jurisdiction'] === 'string' ? oneSpace(item['jurisdiction']) : '';
    const jurisdictionText = rawJurisdiction === '' ? null : rawJurisdiction;
    const scope = classifyScope(office, jurisdictionText);
    const status = stringField(item, 'registrationStatus') || stringField(item, 'status');
    const active = status === '' || !/^(?:closed|ended|inactive|terminated)$/iu.test(status);

    const listRaisedCents = withholdNegative(
      parseMoneyCents(item['totalRaised'] ?? item['totalContributions']),
      () => {
        counts.negativeWithheld += 1;
      },
    );
    const listSpentCents = withholdNegative(
      parseMoneyCents(item['totalSpent'] ?? item['totalExpenditures']),
      () => {
        counts.negativeWithheld += 1;
      },
    );
    const listBalanceCents = withholdNegative(parseMoneyCents(item['balanceOfFunds']), () => {
      counts.negativeWithheld += 1;
    });

    const candidate: IdCandidateListing = {
      filerId,
      filerRegistrationGuid: guid,
      scope,
      filerName,
      office,
      district,
      seatZone,
      jurisdictionText: scope === 'local' ? jurisdictionText : null,
      electionYear,
      listRaisedCents,
      listSpentCents,
      listBalanceCents,
      active,
    };

    const existing = byFiler.get(filerId);
    if (existing === undefined) {
      byFiler.set(filerId, candidate);
      continue;
    }
    counts.duplicatesRemoved += 1;
    const candidateNewer =
      (candidate.electionYear ?? 0) > (existing.electionYear ?? 0) ||
      ((candidate.electionYear ?? 0) === (existing.electionYear ?? 0) &&
        candidate.active &&
        !existing.active);
    if (candidateNewer) {
      byFiler.set(filerId, candidate);
    }
  }

  return [...byFiler.values()].sort((a, b) => byteOrder(a.filerId, b.filerId));
}

/**
 * Combines Idaho state and local candidate listings with per-filer summary responses
 * (`GetFilerFinancialSummary`). Cash on hand is emitted ONLY when the summary provides both a
 * non-negative balance and a valid explicit `reportEndDate <= today`.
 */
export function buildIdSummaryRows(input: {
  readonly candidates: readonly IdCandidateListing[];
  readonly summariesByGuid: ReadonlyMap<string, VendorFinancialSummary>;
  readonly today: string;
  readonly counts?: FinanceSummaryCounts;
}): FinanceSummaryRow[] {
  const counts = input.counts ?? emptySummaryCounts();
  const rows: FinanceSummaryRow[] = [];

  for (const candidate of input.candidates) {
    const summary = input.summariesByGuid.get(candidate.filerRegistrationGuid);
    const reportDate = summary?.reportDate ?? null;

    let raisedCents = withholdNegative(summary?.raisedCents ?? candidate.listRaisedCents, () => {
      counts.negativeWithheld += 1;
    });
    let spentCents = withholdNegative(summary?.spentCents ?? candidate.listSpentCents, () => {
      counts.negativeWithheld += 1;
    });
    const rawCash =
      summary?.cashOnHandCents ?? (reportDate !== null ? candidate.listBalanceCents : null);
    let cashOnHandCents = withholdNegative(rawCash, () => {
      counts.negativeWithheld += 1;
    });
    if (reportDate === null) {
      // Zero without a reportEndDate indicates no report has been filed, not a filed $0.
      if (raisedCents === 0) raisedCents = null;
      if (spentCents === 0) spentCents = null;
      if (cashOnHandCents !== null) {
        counts.undatedCashHeld += 1;
        cashOnHandCents = null;
      }
    }

    const districtToken = candidate.district ?? candidate.seatZone ?? '';
    const officeText = `${candidate.office}|${districtToken}|${candidate.jurisdictionText ?? ''}`;
    counts.rowsEmitted += 1;
    rows.push({
      state: 'ID',
      sourceId: ID_SUMMARY_SOURCE_ID,
      scope: candidate.scope,
      filerId: candidate.filerId,
      filerName: candidate.filerName,
      officeText,
      district: candidate.district,
      jurisdictionText: candidate.jurisdictionText,
      electionYear: candidate.electionYear,
      raisedCents,
      spentCents,
      cashOnHandCents,
      reportDate: cashOnHandCents === null ? null : reportDate,
      sourceUrl: ID_PORTAL_URL,
    });
  }

  return sortSummaryRows(rows);
}

export function resolveIdFinanceOffice(
  officeText: string,
  offices: readonly ContestOffice[],
  jurisdictions?: readonly ContestJurisdiction[],
): string | null {
  return resolveSummaryOffice({
    state: 'ID',
    officeText,
    offices,
    ...(jurisdictions === undefined ? {} : { jurisdictions }),
    statewideMap: ID_STATEWIDE_MAP,
    houseLabels: ['State Representative'],
    senateLabels: ['State Senator'],
  });
}

async function fetchIdSummaryPayload(ctx: RunContext): Promise<StoredSummaryPayload | null> {
  const counts = emptySummaryCounts();
  const candidateItems = await fetchAllVendorPages({
    fetcher: ctx.fetcher,
    url: ID_CANDIDATES_URL,
    state: 'ID',
    pageSize: ID_SUMMARY_PAGE_SIZE,
    maxPages: ID_SUMMARY_MAX_PAGES,
  });
  if (candidateItems === null) {
    return null;
  }
  const candidates = selectIdNewestCandidates(candidateItems, ctx.today, counts);
  const skippedRatio = idSkippedRatio(counts);
  if (counts.rowsRead > 0 && skippedRatio > ID_MAX_SKIPPED_RATIO) {
    ctx.log.warn('id_finance.high_skip_rate', {
      rowsRead: counts.rowsRead,
      incompleteSkipped: counts.incompleteSkipped,
      skippedRatio: Number(skippedRatio.toFixed(4)),
    });
    return null;
  }
  const summariesByGuid = new Map<string, VendorFinancialSummary>();
  for (const candidate of candidates) {
    const text = await postJsonText({
      fetcher: ctx.fetcher,
      url: ID_SUMMARY_URL,
      state: 'ID',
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

  const summaries = buildIdSummaryRows({ candidates, summariesByGuid, today: ctx.today, counts });
  const balances: FinanceBalance[] = [];
  for (const row of summaries) {
    const balance = datedCashBalance(row, ctx.today);
    if (balance !== null) {
      balances.push(balance);
    }
  }
  ctx.log.info('id_finance.summary', { ...counts, balances: balances.length });
  return {
    sourceId: ID_SUMMARY_SOURCE_ID,
    state: 'ID',
    fetchedOn: ctx.today,
    balances,
    summaries,
    counts,
  };
}

export function ensureIdFinanceEdition(ctx: RunContext): Promise<FinanceEdition | null> {
  return ensureSummaryEdition({
    ctx,
    dataset: ID_SUMMARY_DATASET,
    sourceUrl: ID_CANDIDATES_URL,
    freshDays: 1,
    fetchPayload: () => fetchIdSummaryPayload(ctx),
  });
}

export function createIdSosFinance(): FinanceAdapter {
  return {
    id: ID_SUMMARY_SOURCE_ID,
    state: 'ID',
    async *balances(ctx) {
      const edition = await ensureIdFinanceEdition(ctx);
      yield* readStoredSummaryBalances(ctx, edition);
    },
    async *registrations() {},
  };
}

export const idSosFinance: FinanceAdapter = createIdSosFinance();
