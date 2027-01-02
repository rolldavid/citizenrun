// Vermont Campaign Finance System summary and cash-on-hand reader.
// Reads GetCandidateDetails (pageSize 100) using `electionCycle` — NEVER `electionYear` (which
// records the candidate's original registration year, not the active election cycle). Because the
// candidate list totals diverge from filed summaries on half of filers, raised, spent, and
// closing cash are read from GetFinancialSummaryDetails and paired with the report period end date
// from GetPublicFilerProfileFiling. Negative amounts are withheld (never clamped to 0) and
// personal contact fields are never read, stored, or logged.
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
  parseVendorLatestReportDate,
  parseVendorSummary,
  postJsonText,
  sortSummaryRows,
} from './vendor-portal.ts';
import type { VendorFinancialSummary } from './vendor-portal.ts';

export const SOURCE_IDS = ['vt-sos-cf'] as const;
export const VT_SUMMARY_SOURCE_ID = 'vt-sos-cf';
export const VT_SUMMARY_DATASET = 'vt-sos-cf-summary';
export const VT_HOME_PAGE = 'https://campaignfinance.vermont.gov/';

const VT_API = 'https://api.campaignfinance.vermont.gov/api';
export const VT_CANDIDATES_URL = `${VT_API}/PublicFilerDetails/GetCandidateDetails`;
export const VT_SUMMARY_URL = `${VT_API}/PublicFilerDetails/GetFinancialSummaryDetails`;
export const VT_FILINGS_URL = `${VT_API}/PublicFiledReportAndDownload/GetPublicFilerProfileFiling`;

export const VT_SUMMARY_PAGE_SIZE = 100;
export const VT_SUMMARY_MAX_PAGES = 60;

export const VT_STATEWIDE_MAP: Readonly<Record<string, string>> = Object.freeze({
  Governor: 'governor',
  'Lieutenant Governor': 'statewide-executive-other',
  'Secretary of State': 'secretary-of-state',
  'State Treasurer': 'state-treasurer',
  'Auditor of Accounts': 'statewide-executive-other',
  'Attorney General': 'attorney-general',
});

const VT_STATE_OFFICES: ReadonlySet<string> = new Set([
  'State Representative',
  'State Senator',
  ...Object.keys(VT_STATEWIDE_MAP),
]);

export type VtCandidateListing = {
  readonly filerId: string;
  readonly filerRegistrationGuid: string;
  readonly scope: FinanceSummaryScope;
  readonly filerName: string;
  readonly office: string;
  readonly district: string | null;
  readonly jurisdictionText: string | null;
  /** Strictly parsed from `electionCycle` (NEVER `electionYear`, which is registration year). */
  readonly electionYear: number | null;
  /** Raised total reported in the candidate list, used when the detail call omits raised. */
  readonly listRaisedCents: number | null;
  /** Spent total reported in the candidate list, used when the detail call omits spent. */
  readonly listSpentCents: number | null;
};

function firstListMoney(
  item: Readonly<Record<string, unknown>>,
  keys: readonly string[],
): number | null {
  for (const key of keys) {
    if (Object.hasOwn(item, key)) {
      const parsed = parseMoneyCents(item[key]);
      if (parsed !== null) {
        return parsed;
      }
    }
  }
  return null;
}

/**
 * Parses Vermont candidate rows strictly reading `electionCycle` and NEVER `electionYear`
 * (registration year). Reads current API key names (`entityID`, `registrationGuid`, `town`)
 * with fallbacks to prior names (`filerEntityId`, `filingEntityId`, `filerRegistrationGuid`,
 * `jurisdiction`). Keeps the newest `electionCycle` per filer.
 */
export function selectVtNewestCandidates(
  items: readonly Record<string, unknown>[],
  today: string,
  counts: FinanceSummaryCounts = emptySummaryCounts(),
): VtCandidateListing[] {
  const currentYear = Number(today.slice(0, 4));
  const byFiler = new Map<string, VtCandidateListing>();

  for (const item of items) {
    counts.rowsRead += 1;
    const txLabel = stringField(item, 'transactionType') || stringField(item, 'registrationType');
    if (txLabel !== '' && isTransferText(txLabel)) {
      counts.transfersDropped += 1;
      continue;
    }
    const filerId =
      stringField(item, 'entityID') ||
      stringField(item, 'entityId') ||
      stringField(item, 'filerEntityId') ||
      stringField(item, 'filingEntityId');
    const guid =
      stringField(item, 'registrationGuid') || stringField(item, 'filerRegistrationGuid');
    const office = stringField(item, 'office') || stringField(item, 'officeSought');
    if (filerId === '' || guid === '' || office === '') {
      counts.incompleteSkipped += 1;
      continue;
    }
    const filerName = formatCandidateName(
      item['candidateFirstName'],
      item['candidateLastName'],
      item['filerName'] ?? item['candidateName'] ?? item['name'],
    );
    if (filerName === null) {
      counts.personalDataRejected += 1;
      continue;
    }
    // NEVER read item['electionYear'] — in Vermont that is the registration year, not election cycle.
    const rawCycle = validElectionCycleYear(item['electionCycle'], today);
    const electionYear = rawCycle !== null && rawCycle <= currentYear + 2 ? rawCycle : null;

    const rawDistrict =
      typeof item['districtName'] === 'string'
        ? oneSpace(item['districtName'])
        : typeof item['district'] === 'string'
          ? oneSpace(item['district'])
          : null;
    const district = normaliseDistrictToken(rawDistrict);
    const isState = VT_STATE_OFFICES.has(office);
    const scope: FinanceSummaryScope = isState ? 'state' : 'local';
    const rawTown = typeof item['town'] === 'string' ? oneSpace(item['town']) : '';
    const rawJurisdiction =
      rawTown !== ''
        ? rawTown
        : typeof item['jurisdiction'] === 'string'
          ? oneSpace(item['jurisdiction'])
          : '';
    const jurisdictionText = scope === 'local' && rawJurisdiction !== '' ? rawJurisdiction : null;

    const listRaisedCents = firstListMoney(item, [
      'totalContributions',
      'totalReceipts',
      'totalRaised',
      'contributionsTotal',
      'raised',
    ]);
    const listSpentCents = firstListMoney(item, [
      'totalExpenditures',
      'totalSpent',
      'expendituresTotal',
      'spent',
    ]);

    const candidate: VtCandidateListing = {
      filerId,
      filerRegistrationGuid: guid,
      scope,
      filerName,
      office,
      district,
      jurisdictionText,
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
    if ((candidate.electionYear ?? 0) > (existing.electionYear ?? 0)) {
      byFiler.set(filerId, candidate);
    }
  }

  return [...byFiler.values()].sort((a, b) => byteOrder(a.filerId, b.filerId));
}

/**
 * Combines Vermont candidates with per-filer summary responses (`GetFinancialSummaryDetails`) and
 * filing end dates (`GetPublicFilerProfileFiling`). Raised and spent prefer the detail summary and
 * fall back to the candidate list totals; closing cash comes strictly from `endBalance` on the
 * detail call (NEVER computed as raised minus spent, because carry-over balances are common), and
 * undated cash is held back as null.
 */
export function buildVtSummaryRows(input: {
  readonly candidates: readonly VtCandidateListing[];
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

    const raisedCents = withholdNegative(
      summary?.raisedCents ?? candidate.listRaisedCents ?? null,
      () => {
        counts.negativeWithheld += 1;
      },
    );
    const spentCents = withholdNegative(
      summary?.spentCents ?? candidate.listSpentCents ?? null,
      () => {
        counts.negativeWithheld += 1;
      },
    );
    let cashOnHandCents = withholdNegative(summary?.cashOnHandCents ?? null, () => {
      counts.negativeWithheld += 1;
    });
    if (cashOnHandCents !== null && reportDate === null) {
      counts.undatedCashHeld += 1;
      cashOnHandCents = null;
    }

    counts.rowsEmitted += 1;
    rows.push({
      state: 'VT',
      sourceId: VT_SUMMARY_SOURCE_ID,
      scope: candidate.scope,
      filerId: candidate.filerId,
      filerName: candidate.filerName,
      officeText: `${candidate.office}|${candidate.district ?? ''}|${candidate.jurisdictionText ?? ''}`,
      district: candidate.district,
      jurisdictionText: candidate.jurisdictionText,
      electionYear: candidate.electionYear,
      raisedCents,
      spentCents,
      cashOnHandCents,
      reportDate: cashOnHandCents === null ? null : reportDate,
      sourceUrl: VT_HOME_PAGE,
    });
  }

  return sortSummaryRows(rows);
}

export function resolveVtFinanceOffice(
  officeText: string,
  offices: readonly ContestOffice[],
  jurisdictions?: readonly ContestJurisdiction[],
): string | null {
  return resolveSummaryOffice({
    state: 'VT',
    officeText,
    offices,
    ...(jurisdictions === undefined ? {} : { jurisdictions }),
    statewideMap: VT_STATEWIDE_MAP,
    houseLabels: ['State Representative'],
    senateLabels: ['State Senator'],
  });
}

async function fetchVtSummaryPayload(ctx: RunContext): Promise<StoredSummaryPayload | null> {
  const counts = emptySummaryCounts();
  const candidateItems = await fetchAllVendorPages({
    fetcher: ctx.fetcher,
    url: VT_CANDIDATES_URL,
    state: 'VT',
    pageSize: VT_SUMMARY_PAGE_SIZE,
    maxPages: VT_SUMMARY_MAX_PAGES,
  });
  if (candidateItems === null) {
    return null;
  }
  const candidates = selectVtNewestCandidates(candidateItems, ctx.today, counts);
  const summariesByGuid = new Map<string, VendorFinancialSummary>();
  const reportDatesByGuid = new Map<string, string>();

  for (const candidate of candidates) {
    let hasSummaryDate = false;
    const summaryText = await postJsonText({
      fetcher: ctx.fetcher,
      url: VT_SUMMARY_URL,
      state: 'VT',
      body: { filerRegistrationGuid: candidate.filerRegistrationGuid },
    });
    if (summaryText !== null) {
      const parsed = parseVendorSummary(summaryText, ctx.today);
      if (parsed !== null) {
        summariesByGuid.set(candidate.filerRegistrationGuid, parsed);
        hasSummaryDate = parsed.reportDate !== null;
      }
    }
    if (!hasSummaryDate) {
      const filingText = await postJsonText({
        fetcher: ctx.fetcher,
        url: VT_FILINGS_URL,
        state: 'VT',
        body: {
          filerRegistrationGuid: candidate.filerRegistrationGuid,
          pageNumber: 1,
          pageSize: 20,
        },
      });
      if (filingText !== null) {
        const date = parseVendorLatestReportDate(
          filingText,
          ctx.today,
          candidate.filerRegistrationGuid,
        );
        if (date !== null) {
          reportDatesByGuid.set(candidate.filerRegistrationGuid, date);
        }
      }
    }
  }

  const summaries = buildVtSummaryRows({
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
  if (counts.rowsRead > 0 && counts.rowsEmitted === 0) {
    ctx.log.warn('vt_finance.all_rows_skipped', { ...counts });
  }
  ctx.log.info('vt_finance.summary', { ...counts, balances: balances.length });
  return {
    sourceId: VT_SUMMARY_SOURCE_ID,
    state: 'VT',
    fetchedOn: ctx.today,
    balances,
    summaries,
    counts,
  };
}

export function ensureVtFinanceEdition(ctx: RunContext): Promise<FinanceEdition | null> {
  return ensureSummaryEdition({
    ctx,
    dataset: VT_SUMMARY_DATASET,
    sourceUrl: VT_CANDIDATES_URL,
    freshDays: 1,
    fetchPayload: () => fetchVtSummaryPayload(ctx),
  });
}

export function createVtSosFinance(): FinanceAdapter {
  return {
    id: VT_SUMMARY_SOURCE_ID,
    state: 'VT',
    async *balances(ctx) {
      const edition = await ensureVtFinanceEdition(ctx);
      yield* readStoredSummaryBalances(ctx, edition);
    },
    async *registrations() {},
  };
}

export const vtSosFinance: FinanceAdapter = createVtSosFinance();
