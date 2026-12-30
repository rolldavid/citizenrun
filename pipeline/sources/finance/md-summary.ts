// Maryland MDCRIS campaign-finance summary reader (state and local jurisdictions).
// Reads GetCommitteeList (pageSize 100 — 1000 is refused) for Maryland State (jurisdictionId 189)
// and five large local governments (Anne Arundel 5, Baltimore City 6, Baltimore County 7,
// Montgomery 19, Prince George's 20). Party central committee seats are dropped.
//
// Cash on hand is held back (`cashOnHandCents: null`) whenever the portal provides no explicit
// report end date; MDCRIS's summary endpoint currently omits report end dates. Negative amounts are
// withheld (never clamped to 0), transfers are dropped, and personal contact fields are never read.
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
import type {
  FinanceSummaryCounts,
  FinanceSummaryRow,
  FinanceSummaryScope,
  StoredSummaryPayload,
} from './types.ts';
import { emptySummaryCounts } from './types.ts';
import { fetchAllVendorPages, sortSummaryRows } from './vendor-portal.ts';

export const SOURCE_IDS = ['md-sbe-cf'] as const;
export const MD_SUMMARY_SOURCE_ID = 'md-sbe-cf';
export const MD_SUMMARY_DATASET = 'md-sbe-cf-summary';
export const MD_HOME_PAGE = 'https://campaignfinance.maryland.gov/';

const MD_API = 'https://api-campaignfinance.maryland.gov/api';
export const MD_COMMITTEES_URL = `${MD_API}/PublicGrid/GetCommitteeList`;

/** Page size 1000 is refused by MDCRIS; use 100. */
export const MD_SUMMARY_PAGE_SIZE = 100;
export const MD_SUMMARY_MAX_PAGES = 100;

export const MD_STATE_JURISDICTION_ID = 189;
export const MD_CANDIDATE_COMMITTEE_CODE = 'CC';

/** Five large Maryland local jurisdictions covered by the local summary query. */
export const MD_LOCAL_JURISDICTIONS: Readonly<Record<number, string>> = Object.freeze({
  5: 'Anne Arundel County',
  6: 'Baltimore City',
  7: 'Baltimore County',
  19: 'Montgomery County',
  20: "Prince George's County",
});

export const MD_STATEWIDE_MAP: Readonly<Record<string, string>> = Object.freeze({
  Governor: 'governor',
  'Governor/Lieutenant Governor': 'governor',
  'Lieutenant Governor': 'statewide-executive-other',
  'Attorney General': 'attorney-general',
  Comptroller: 'state-treasurer',
});

const PARTY_COMMITTEE_OFFICE =
  /\b(?:central\s+committee|party\s+committee|democratic\s+central|republican\s+central)\b/iu;

/**
 * Parses MDCRIS `GetCommitteeList` items for one jurisdiction (state or local) into summary rows.
 * Keeps `totalContributions` (raised) and `totalExpenditures` (spent). Cash is withheld as null
 * unless an explicit valid `reportEndDate <= today` is present on the row.
 */
export function parseMdCommitteeSummaries(input: {
  readonly items: readonly Record<string, unknown>[];
  readonly jurisdictionId: number;
  readonly today: string;
  readonly counts?: FinanceSummaryCounts;
}): FinanceSummaryRow[] {
  const counts = input.counts ?? emptySummaryCounts();
  const isState = input.jurisdictionId === MD_STATE_JURISDICTION_ID;
  const scope: FinanceSummaryScope = isState ? 'state' : 'local';
  const defaultJurisdiction = isState
    ? null
    : (MD_LOCAL_JURISDICTIONS[input.jurisdictionId] ?? null);
  const currentYear = Number(input.today.slice(0, 4));
  const byFiler = new Map<string, FinanceSummaryRow>();

  for (const item of input.items) {
    counts.rowsRead += 1;
    const committeeType =
      stringField(item, 'committeeType') || stringField(item, 'transactionType');
    if (committeeType !== '' && isTransferText(committeeType)) {
      counts.transfersDropped += 1;
      continue;
    }
    const filerId = stringField(item, 'filingEntityId') || stringField(item, 'ccfId');
    const office = stringField(item, 'officeSought') || stringField(item, 'office');
    if (filerId === '' || office === '') {
      counts.incompleteSkipped += 1;
      continue;
    }
    // Drop party central committee seats.
    if (PARTY_COMMITTEE_OFFICE.test(office)) {
      continue;
    }
    const filerName = formatCandidateName(
      item['candidateFirstName'],
      item['candidateLastName'],
      item['candidateName'] ?? item['committeeName'],
    );
    if (filerName === null) {
      counts.personalDataRejected += 1;
      continue;
    }
    const rawDistrict =
      typeof item['district'] === 'string'
        ? oneSpace(item['district'])
        : typeof item['legislativeDistrict'] === 'string'
          ? oneSpace(item['legislativeDistrict'])
          : null;
    const district = normaliseDistrictToken(rawDistrict);
    const jurisdictionText = isState
      ? null
      : typeof item['jurisdiction'] === 'string' && oneSpace(item['jurisdiction']) !== ''
        ? oneSpace(item['jurisdiction'])
        : defaultJurisdiction;

    const rawYear = validElectionCycleYear(
      item['electionCycle'] ?? item['electionYear'],
      input.today,
    );
    const electionYear = rawYear !== null && rawYear <= currentYear ? rawYear : null;

    const raisedCents = withholdNegative(parseMoneyCents(item['totalContributions']), () => {
      counts.negativeWithheld += 1;
    });
    const spentCents = withholdNegative(parseMoneyCents(item['totalExpenditures']), () => {
      counts.negativeWithheld += 1;
    });

    // Cash on hand requires an explicit report end date; MDCRIS currently provides none.
    const reportDate = parseIsoDate(
      item['reportEndDate'] ?? item['periodEndDate'] ?? item['endDate'],
      input.today,
    );
    const rawCash = parseMoneyCents(item['cashOnHand'] ?? item['endingBalance']);
    let cashOnHandCents = withholdNegative(rawCash, () => {
      counts.negativeWithheld += 1;
    });
    if (cashOnHandCents !== null && reportDate === null) {
      counts.undatedCashHeld += 1;
      cashOnHandCents = null;
    }

    const row: FinanceSummaryRow = {
      state: 'MD',
      sourceId: MD_SUMMARY_SOURCE_ID,
      scope,
      filerId,
      filerName,
      officeText: `${office}|${district ?? ''}|${jurisdictionText ?? ''}`,
      district,
      jurisdictionText,
      electionYear,
      raisedCents,
      spentCents,
      cashOnHandCents,
      reportDate: cashOnHandCents === null ? null : reportDate,
      sourceUrl: MD_HOME_PAGE,
    };

    const existing = byFiler.get(filerId);
    if (existing !== undefined) {
      counts.duplicatesRemoved += 1;
      if ((row.electionYear ?? 0) < (existing.electionYear ?? 0)) {
        continue;
      }
    }
    byFiler.set(filerId, row);
  }

  const out = sortSummaryRows([...byFiler.values()]);
  counts.rowsEmitted += out.length;
  return out;
}

export function resolveMdFinanceOffice(
  officeText: string,
  offices: readonly ContestOffice[],
  jurisdictions?: readonly ContestJurisdiction[],
): string | null {
  return resolveSummaryOffice({
    state: 'MD',
    officeText,
    offices,
    ...(jurisdictions === undefined ? {} : { jurisdictions }),
    statewideMap: MD_STATEWIDE_MAP,
    houseLabels: ['House of Delegates'],
    senateLabels: ['State Senator'],
  });
}

/** Fetches state and/or local Maryland candidate committee summary rows. */
export async function fetchMdSummaries(
  ctx: RunContext,
  opts: { readonly includeLocal?: boolean } = {},
): Promise<FinanceSummaryRow[] | null> {
  const counts = emptySummaryCounts();
  const jurisdictionIds = [
    MD_STATE_JURISDICTION_ID,
    ...(opts.includeLocal === true ? Object.keys(MD_LOCAL_JURISDICTIONS).map(Number) : []),
  ];
  const allRows: FinanceSummaryRow[] = [];
  for (const jurisdictionId of jurisdictionIds) {
    const items = await fetchAllVendorPages({
      fetcher: ctx.fetcher,
      url: MD_COMMITTEES_URL,
      state: 'MD',
      pageSize: MD_SUMMARY_PAGE_SIZE,
      maxPages: MD_SUMMARY_MAX_PAGES,
      extraBody: {
        jurisdictionId,
        committeeTypeCode: MD_CANDIDATE_COMMITTEE_CODE,
      },
    });
    if (items === null) {
      if (jurisdictionId === MD_STATE_JURISDICTION_ID) {
        return null;
      }
      continue;
    }
    allRows.push(...parseMdCommitteeSummaries({ items, jurisdictionId, today: ctx.today, counts }));
  }
  ctx.log.info('md_finance.summary', { ...counts });
  return sortSummaryRows(allRows);
}

async function fetchMdSummaryPayload(ctx: RunContext): Promise<StoredSummaryPayload | null> {
  const summaries = await fetchMdSummaries(ctx, { includeLocal: true });
  if (summaries === null) {
    return null;
  }
  const balances: FinanceBalance[] = [];
  for (const row of summaries) {
    const balance = datedCashBalance(row, ctx.today);
    if (balance !== null) {
      balances.push(balance);
    }
  }
  return {
    sourceId: MD_SUMMARY_SOURCE_ID,
    state: 'MD',
    fetchedOn: ctx.today,
    balances,
    summaries,
  };
}

export function ensureMdFinanceEdition(ctx: RunContext): Promise<FinanceEdition | null> {
  return ensureSummaryEdition({
    ctx,
    dataset: MD_SUMMARY_DATASET,
    sourceUrl: MD_HOME_PAGE,
    freshDays: 1,
    fetchPayload: () => fetchMdSummaryPayload(ctx),
  });
}

export function createMdSbeFinance(): FinanceAdapter {
  return {
    id: MD_SUMMARY_SOURCE_ID,
    state: 'MD',
    async *balances(ctx) {
      const edition = await ensureMdFinanceEdition(ctx);
      yield* readStoredSummaryBalances(ctx, edition);
    },
    async *registrations() {},
  };
}

export const mdSbeFinance: FinanceAdapter = createMdSbeFinance();
