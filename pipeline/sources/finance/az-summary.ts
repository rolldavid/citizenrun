// Arizona SeeTheMoney campaign-finance summary reader (`GetNEWTableData`).
//
// Critical rules enforced here:
// - Dated balances ONLY: the `GetNEWTableData` list carries no report end date, so `cashOnHandCents`
//   is HELD as `null` unless an explicit valid `reportDate <= today` is present on the row.
//   `raisedCents` (`Income`) and `spentCents` (`Expense`) are loaded from the table.
// - A candidate has one row per office sought and the cash balance repeats across rows: NEVER add
//   cash across rows!
// - Window years are capped at `today`'s year; negative groups are withheld (never clamped to 0);
//   transfers are dropped; personal contact fields are never read, stored, or logged.
import type { ContestJurisdiction, ContestOffice } from '../../filings/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import type { FinanceAdapter, FinanceBalance, FinanceEdition } from '../finance.ts';
import {
  datedCashBalance,
  ensureSummaryEdition,
  formatCandidateName,
  isTransferText,
  normaliseDistrictToken,
  oneSpace,
  parseIsoDate,
  parseMoneyCents,
  readStoredSummaryBalances,
  resolveSummaryOffice,
  stringField,
  validElectionCycleYear,
  withholdNegative,
} from './common.ts';
import type { FinanceSummaryCounts, FinanceSummaryRow, StoredSummaryPayload } from './types.ts';
import { emptySummaryCounts } from './types.ts';
import { postJsonText, sortSummaryRows } from './vendor-portal.ts';

export const SOURCE_IDS = ['az-sos-cf'] as const;
export const AZ_SUMMARY_SOURCE_ID = 'az-sos-cf';
export const AZ_SUMMARY_DATASET = 'az-sos-cf-summary';
export const AZ_SEARCH_PAGE = 'https://seethemoney.az.gov/Reporting/AdvancedSearch/';
export const AZ_TABLE_BASE_URL = 'https://seethemoney.az.gov/Reporting/GetNEWTableData/';

export const AZ_STATEWIDE_MAP: Readonly<Record<string, string>> = Object.freeze({
  Governor: 'governor',
  'Secretary of State': 'secretary-of-state',
  'Sec of State': 'secretary-of-state',
  'Attorney General': 'attorney-general',
  'State Treasurer': 'state-treasurer',
  'State Mine Inspector': 'statewide-executive-other',
  'Mine Inspector': 'statewide-executive-other',
  'Corporation Commissioner': 'utility-commission',
  'Corp Commissioner': 'utility-commission',
  'Justice Supreme Court': 'state-appellate-judge',
  'Judge Court Appeals': 'state-appellate-judge',
});

/** Builds the SeeTheMoney table URL with `endYear` strictly capped at `today`'s calendar year. */
export function azTableDataUrl(startYear: number, endYear: number, today: string): string {
  const maxYear = Number(today.slice(0, 4));
  const cappedEnd = Math.min(endYear, maxYear);
  const cappedStart = Math.min(startYear, cappedEnd);
  const params = new URLSearchParams({
    Page: '1',
    startYear: String(cappedStart),
    endYear: String(cappedEnd),
    JurisdictionId: '0',
    TablePage: '1',
    TableLength: '5000',
    IsLessActive: 'true',
    ShowOfficeHolder: 'false',
    ChartName: '1',
  });
  return `${AZ_TABLE_BASE_URL}?${params.toString()}`;
}

/**
 * Parses a SeeTheMoney `GetNEWTableData` JSON payload (`{ data: [...] }` or array).
 * - Deduplicates by `(entityId, officeText)` without EVER summing cash across rows.
 * - Withholds cash as `null` whenever no explicit valid `reportDate <= today` is present.
 * - Withholds negative raised/spent/cash as `null` (never clamps to 0).
 */
export function parseAzTableData(input: {
  readonly text: string;
  readonly today: string;
  readonly electionYear?: number | null;
  readonly counts?: FinanceSummaryCounts;
}): FinanceSummaryRow[] {
  const counts = input.counts ?? emptySummaryCounts();
  let raw: unknown;
  try {
    raw = JSON.parse(input.text);
  } catch {
    return [];
  }
  const items: unknown[] | null = Array.isArray(raw)
    ? raw
    : typeof raw === 'object' && raw !== null && Array.isArray((raw as { data?: unknown }).data)
      ? (raw as { data: unknown[] }).data
      : null;
  if (items === null) {
    return [];
  }

  const currentYear = Number(input.today.slice(0, 4));
  const byEntityOffice = new Map<string, FinanceSummaryRow>();

  for (const entry of items) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      continue;
    }
    const item = entry as Record<string, unknown>;
    counts.rowsRead += 1;
    const txLabel = stringField(item, 'TransactionType') || stringField(item, 'EntityType');
    if (txLabel !== '' && isTransferText(txLabel)) {
      counts.transfersDropped += 1;
      continue;
    }
    const entityId =
      stringField(item, 'EntityID') ||
      stringField(item, 'EntityId') ||
      stringField(item, 'FilerId');
    const office = stringField(item, 'OfficeName') || stringField(item, 'Office');
    if (entityId === '' || office === '') {
      counts.incompleteSkipped += 1;
      continue;
    }
    const filerName = formatCandidateName(
      item['FirstName'],
      item['LastName'],
      item['CandidateName'] ?? item['EntityName'] ?? item['Name'],
    );
    if (filerName === null) {
      counts.personalDataRejected += 1;
      continue;
    }
    const district = normaliseDistrictToken(
      typeof item['District'] === 'string' ? oneSpace(item['District']) : office,
    );
    const rawYear =
      validElectionCycleYear(item['ElectionCycle'] ?? item['Cycle'], input.today) ??
      (input.electionYear !== undefined &&
      input.electionYear !== null &&
      input.electionYear <= currentYear
        ? input.electionYear
        : null);
    const electionYear = rawYear !== null && rawYear <= currentYear ? rawYear : null;

    const baseIncome = parseMoneyCents(
      item['Income'] ?? item['TotalIncome'] ?? item['Contributions'],
    );
    const inKind = parseMoneyCents(item['InKind'] ?? item['InKindContributions']);
    const raisedRaw =
      baseIncome !== null && inKind !== null && !Object.hasOwn(item, 'TotalIncome')
        ? baseIncome + inKind
        : (baseIncome ?? inKind);
    const raisedCents = withholdNegative(raisedRaw, () => {
      counts.negativeWithheld += 1;
    });
    const spentCents = withholdNegative(
      parseMoneyCents(item['Expense'] ?? item['TotalExpense'] ?? item['Expenditures']),
      () => {
        counts.negativeWithheld += 1;
      },
    );

    // Cash on hand requires an explicit valid report date; undated balances are held as null.
    const reportDate = parseIsoDate(
      item['ReportEndDate'] ?? item['PeriodEndDate'] ?? item['ReportDate'] ?? item['AsOfDate'],
      input.today,
    );
    let cashOnHandCents = withholdNegative(
      parseMoneyCents(item['CashOnHand'] ?? item['CashBalance'] ?? item['EndingBalance']),
      () => {
        counts.negativeWithheld += 1;
      },
    );
    if (cashOnHandCents !== null && reportDate === null) {
      counts.undatedCashHeld += 1;
      cashOnHandCents = null;
    }

    const officeText = `${office}|${district ?? ''}|`;
    const key = `${entityId}|${officeText}`;
    const existing = byEntityOffice.get(key);
    if (existing !== undefined) {
      // Never sum cash across repeated rows for the same entity/office; keep the newer dated row.
      counts.duplicatesRemoved += 1;
      if ((reportDate ?? '') <= (existing.reportDate ?? '')) {
        continue;
      }
    }

    byEntityOffice.set(key, {
      state: 'AZ',
      sourceId: AZ_SUMMARY_SOURCE_ID,
      scope: 'state',
      filerId: entityId,
      filerName,
      officeText,
      district,
      jurisdictionText: null,
      electionYear,
      raisedCents,
      spentCents,
      cashOnHandCents,
      reportDate: cashOnHandCents === null ? null : reportDate,
      sourceUrl: AZ_SEARCH_PAGE,
    });
  }

  const out = sortSummaryRows([...byEntityOffice.values()]);
  counts.rowsEmitted += out.length;
  return out;
}

/** Extracts ONLY dated, non-negative cash balances from parsed Arizona summary rows. */
export function extractAzDatedBalances(
  rows: readonly FinanceSummaryRow[],
  today: string,
): FinanceBalance[] {
  // Never add cash across multiple office rows for the same filer; keep one balance per filerId
  // (latest report date wins).
  const byFiler = new Map<string, FinanceBalance>();
  for (const row of rows) {
    const balance = datedCashBalance(row, today);
    if (balance === null) {
      continue;
    }
    const prev = byFiler.get(row.filerId);
    if (prev === undefined || balance.reportDate > prev.reportDate) {
      byFiler.set(row.filerId, balance);
    }
  }
  return [...byFiler.values()];
}

export function resolveAzFinanceOffice(
  officeText: string,
  offices: readonly ContestOffice[],
  jurisdictions?: readonly ContestJurisdiction[],
): string | null {
  return resolveSummaryOffice({
    state: 'AZ',
    officeText,
    offices,
    ...(jurisdictions === undefined ? {} : { jurisdictions }),
    statewideMap: AZ_STATEWIDE_MAP,
    houseLabels: ['State Representative', 'Rep Dist', 'Representative'],
    senateLabels: ['State Senator', 'Senator Dist', 'Senator'],
  });
}

/** Fetches the Arizona SeeTheMoney table for `[startYear, min(endYear, todayYear)]`. */
export async function fetchAzSummaries(
  ctx: RunContext,
  startYear: number,
  endYear: number,
): Promise<FinanceSummaryRow[] | null> {
  const counts = emptySummaryCounts();
  const url = azTableDataUrl(startYear, endYear, ctx.today);
  const text = await postJsonText({
    fetcher: ctx.fetcher,
    url,
    state: 'AZ',
    body: {},
  });
  if (text === null) {
    return null;
  }
  const rows = parseAzTableData({
    text,
    today: ctx.today,
    electionYear: Math.min(endYear, Number(ctx.today.slice(0, 4))),
    counts,
  });
  ctx.log.info('az_finance.summary', { ...counts });
  return rows;
}

async function fetchAzSummaryPayload(ctx: RunContext): Promise<StoredSummaryPayload | null> {
  const currentYear = Number(ctx.today.slice(0, 4));
  const summaries = await fetchAzSummaries(ctx, Math.max(2020, currentYear - 2), currentYear);
  if (summaries === null) {
    return null;
  }
  const balances = extractAzDatedBalances(summaries, ctx.today);
  return {
    sourceId: AZ_SUMMARY_SOURCE_ID,
    state: 'AZ',
    fetchedOn: ctx.today,
    balances,
    summaries,
  };
}

export function ensureAzFinanceEdition(ctx: RunContext): Promise<FinanceEdition | null> {
  return ensureSummaryEdition({
    ctx,
    dataset: AZ_SUMMARY_DATASET,
    sourceUrl: AZ_SEARCH_PAGE,
    freshDays: 1,
    fetchPayload: () => fetchAzSummaryPayload(ctx),
  });
}

export function createAzSosFinance(): FinanceAdapter {
  return {
    id: AZ_SUMMARY_SOURCE_ID,
    state: 'AZ',
    async *balances(ctx) {
      const edition = await ensureAzFinanceEdition(ctx);
      yield* readStoredSummaryBalances(ctx, edition);
    },
    async *registrations() {},
  };
}

export const azSosFinance: FinanceAdapter = createAzSosFinance();
