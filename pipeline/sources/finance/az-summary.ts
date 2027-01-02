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
import type { Fetcher } from '../../lib/fetch/types.ts';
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

export const SOURCE_IDS = ['az-sos-cf'] as const;
export const AZ_SUMMARY_SOURCE_ID = 'az-sos-cf';
export const AZ_SUMMARY_DATASET = 'az-sos-cf-summary';
export const AZ_SEARCH_PAGE = 'https://seethemoney.az.gov/Reporting/AdvancedSearch/';
export const AZ_TABLE_BASE_URL = 'https://seethemoney.az.gov/Reporting/GetNEWTableData/';
export const AZ_REPORTS_BASE_URL = 'https://seethemoney.az.gov/Reporting/GetTableData/';
export const AZ_FORM_BODY = 'draw=1&start=0&length=5000';
export const AZ_MIN_EXPECTED_ROWS = 500;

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

/** Builds the SeeTheMoney per-entity report list URL (`Page=11`, `Name=1~EntityID`). */
export function azEntityReportsUrl(entityId: string): string {
  const params = new URLSearchParams({
    Page: '11',
    Name: `1~${entityId}`,
  });
  return `${AZ_REPORTS_BASE_URL}?${params.toString()}`;
}

/**
 * Parses Arizona's `EntityLastName` HTML cell (`"Last, First<br>(12345)"`) into a clean candidate
 * name and optional embedded entity id.
 */
export function parseAzEntityLastName(raw: unknown): {
  readonly name: string | null;
  readonly embeddedId: string | null;
} {
  if (typeof raw !== 'string') {
    return { name: null, embeddedId: null };
  }
  const idMatch = /\(\s*(\d+)\s*\)/u.exec(raw);
  const embeddedId = idMatch?.[1] ?? null;
  const cleaned = oneSpace(
    raw
      .replace(/<br\s*\/?>/giu, ' ')
      .replace(/<[^>]+>/gu, ' ')
      .replace(/\(\s*\d+\s*\)/gu, ' '),
  );
  return { name: cleaned === '' ? null : cleaned, embeddedId };
}

/**
 * Extracts the latest valid report end date (`<= today`) from a SeeTheMoney `GetTableData`
 * (`Page=11`, `Name=1~EntityID`) JSON response. When `HasPreviousVersions` marks an amended report
 * for a period, the newest filing/version stands.
 */
export function parseAzEntityReportDate(text: string, today: string): string | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const items: unknown[] | null = Array.isArray(raw)
    ? raw
    : typeof raw === 'object' && raw !== null && Array.isArray((raw as { data?: unknown }).data)
      ? (raw as { data: unknown[] }).data
      : null;
  if (items === null) {
    return null;
  }
  type ReportEntry = {
    readonly periodEnd: string;
    readonly filedDate: string;
    readonly amended: boolean;
  };
  const byPeriod = new Map<string, ReportEntry>();
  for (const entry of items) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue;
    const item = entry as Record<string, unknown>;
    const periodEnd =
      parseIsoDate(
        item['ReportEndDate'] ??
          item['PeriodEndDate'] ??
          item['ReportingPeriodEndDate'] ??
          item['EndDate'],
        today,
      ) ?? parseIsoDate(item['FilingDate'] ?? item['FiledDate'] ?? item['ReportDate'], today);
    if (periodEnd === null) continue;
    const filedDate =
      parseIsoDate(item['FilingDate'] ?? item['FiledDate'] ?? item['DateFiled'], today) ??
      periodEnd;
    const amended =
      item['HasPreviousVersions'] === true ||
      (typeof item['HasPreviousVersions'] === 'string' &&
        item['HasPreviousVersions'].toLowerCase() === 'true');
    const prev = byPeriod.get(periodEnd);
    if (
      prev === undefined ||
      filedDate > prev.filedDate ||
      (filedDate === prev.filedDate && amended && !prev.amended)
    ) {
      byPeriod.set(periodEnd, { periodEnd, filedDate, amended });
    }
  }
  let newest: string | null = null;
  for (const periodEnd of byPeriod.keys()) {
    if (newest === null || periodEnd > newest) {
      newest = periodEnd;
    }
  }
  return newest;
}

/**
 * Parses a SeeTheMoney `GetNEWTableData` JSON payload (`{ data: [...] }` or array).
 * - Reads candidate names from `EntityLastName` (`"Last, First<br>(id)"`) as well as plain fields.
 * - Deduplicates by `(entityId, officeText)` without EVER summing cash across rows.
 * - Withholds cash as `null` whenever no explicit valid `reportDate <= today` is present.
 * - Withholds negative raised/spent/cash as `null` (never clamps to 0).
 */
export function parseAzTableData(input: {
  readonly text: string;
  readonly today: string;
  readonly electionYear?: number | null;
  readonly reportDatesByEntityId?: ReadonlyMap<string, string>;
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
    const parsedEntityName = parseAzEntityLastName(item['EntityLastName']);
    const entityId =
      stringField(item, 'EntityID') ||
      stringField(item, 'EntityId') ||
      stringField(item, 'FilerId') ||
      parsedEntityName.embeddedId ||
      '';
    const office = stringField(item, 'OfficeName') || stringField(item, 'Office');
    if (entityId === '' || office === '') {
      counts.incompleteSkipped += 1;
      continue;
    }
    const filerName = formatCandidateName(
      item['FirstName'],
      item['LastName'],
      item['CandidateName'] ?? item['EntityName'] ?? item['Name'] ?? parsedEntityName.name,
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
    const reportDate =
      parseIsoDate(
        item['ReportEndDate'] ?? item['PeriodEndDate'] ?? item['ReportDate'] ?? item['AsOfDate'],
        input.today,
      ) ??
      (input.reportDatesByEntityId !== undefined
        ? parseIsoDate(input.reportDatesByEntityId.get(entityId), input.today)
        : null);
    let cashOnHandCents = withholdNegative(
      parseMoneyCents(item['CashBalance'] ?? item['CashOnHand'] ?? item['EndingBalance']),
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

/**
 * Aggregates multi-office rows belonging to one candidate (`filerId`): sums `raisedCents` (`Income`)
 * and `spentCents` (`Expense`) across offices, and takes `cashOnHandCents` (`CashBalance`) ONCE
 * (never summing cash across repeated office rows).
 */
export function aggregateAzPersonRows(rows: readonly FinanceSummaryRow[]): FinanceSummaryRow[] {
  const byFiler = new Map<string, FinanceSummaryRow[]>();
  for (const row of rows) {
    const list = byFiler.get(row.filerId) ?? [];
    list.push(row);
    byFiler.set(row.filerId, list);
  }
  const aggregated: FinanceSummaryRow[] = [];
  for (const group of byFiler.values()) {
    if (group.length === 1 && group[0] !== undefined) {
      aggregated.push(group[0]);
      continue;
    }
    const sorted = [...group].sort(
      (a, b) =>
        byteOrder(b.reportDate ?? '', a.reportDate ?? '') || byteOrder(a.officeText, b.officeText),
    );
    const primary = sorted[0];
    if (primary === undefined) continue;
    let raisedSum: number | null = null;
    let spentSum: number | null = null;
    let cash: number | null = null;
    let cashDate: string | null = null;
    for (const row of sorted) {
      if (row.raisedCents !== null) {
        raisedSum = (raisedSum ?? 0) + row.raisedCents;
      }
      if (row.spentCents !== null) {
        spentSum = (spentSum ?? 0) + row.spentCents;
      }
      if (cash === null && row.cashOnHandCents !== null && row.reportDate !== null) {
        cash = row.cashOnHandCents;
        cashDate = row.reportDate;
      }
    }
    aggregated.push({
      ...primary,
      raisedCents: raisedSum,
      spentCents: spentSum,
      cashOnHandCents: cash,
      reportDate: cash === null ? null : cashDate,
    });
  }
  return sortSummaryRows(aggregated);
}

/** Extracts ONLY dated, non-negative cash balances from parsed Arizona summary rows. */
export function extractAzDatedBalances(
  rows: readonly FinanceSummaryRow[],
  today: string,
): FinanceBalance[] {
  // Aggregate Income and Expense across multi-office rows while taking CashBalance once per person.
  const balances: FinanceBalance[] = [];
  for (const row of aggregateAzPersonRows(rows)) {
    const balance = datedCashBalance(row, today);
    if (balance !== null) {
      balances.push(balance);
    }
  }
  return balances;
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

async function postAzFormText(
  fetcher: Pick<Fetcher, 'stream'>,
  url: string,
  body: string = AZ_FORM_BODY,
): Promise<string | null> {
  const buf = await streamRequestBuffer(fetcher, {
    url,
    class: 'api',
    method: 'POST',
    state: 'AZ',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      accept: 'application/json',
    },
    body: new Uint8Array(Buffer.from(body, 'utf8')),
  });
  return buf === null ? null : buf.toString('utf8');
}

/** Fetches the Arizona SeeTheMoney table for `[startYear, min(endYear, todayYear)]` using form POST. */
export async function fetchAzSummaries(
  ctx: RunContext,
  startYear: number,
  endYear: number,
): Promise<FinanceSummaryRow[] | null> {
  const counts = emptySummaryCounts();
  const url = azTableDataUrl(startYear, endYear, ctx.today);
  const text = await postAzFormText(ctx.fetcher, url, AZ_FORM_BODY);
  if (text === null) {
    return null;
  }
  const preliminary = parseAzTableData({
    text,
    today: ctx.today,
    electionYear: Math.min(endYear, Number(ctx.today.slice(0, 4))),
  });
  const reportDatesByEntityId = new Map<string, string>();
  const needsDateIds = new Set(
    preliminary.filter((row) => row.reportDate === null).map((row) => row.filerId),
  );
  for (const entityId of [...needsDateIds].sort(byteOrder)) {
    const reportsText = await postAzFormText(
      ctx.fetcher,
      azEntityReportsUrl(entityId),
      AZ_FORM_BODY,
    );
    if (reportsText === null) continue;
    const reportDate = parseAzEntityReportDate(reportsText, ctx.today);
    if (reportDate !== null) {
      reportDatesByEntityId.set(entityId, reportDate);
    }
  }
  const rows = parseAzTableData({
    text,
    today: ctx.today,
    electionYear: Math.min(endYear, Number(ctx.today.slice(0, 4))),
    reportDatesByEntityId,
    counts,
  });
  if (counts.rowsRead < AZ_MIN_EXPECTED_ROWS) {
    ctx.log.warn('az_finance.low_row_count', {
      rowsRead: counts.rowsRead,
      minExpected: AZ_MIN_EXPECTED_ROWS,
    });
  }
  ctx.log.info('az_finance.summary', { ...counts, datedEntities: reportDatesByEntityId.size });
  return aggregateAzPersonRows(rows);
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
