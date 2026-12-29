import type { MoneyPersonCycleRow } from '@citizenrun/db/records';
import { MoneyCoverageSchema, sendableAddress } from '@citizenrun/shared';
import type {
  CampaignTotals,
  MoneyCoverage,
  MoneyGifts,
  MoneyOutsideTotal,
  MoneySmallDonors,
  RaceCampaigns,
  RenderedLine,
} from '@citizenrun/shared';
import {
  coverageLine,
  FEC_CANDIDATE_ID,
  giftFigures,
  giftLines,
  outsideTotalLine,
  shareBp,
  smallDonorFigures,
  smallDonorLine,
} from '@citizenrun/shared/funding';
import type { NoReport, OutsideTotals, StateSpan } from '@citizenrun/shared/funding';
import type { ScopeFacts } from './scopes.ts';

// The figures of one stored period, read the same way for every person, scope and page (INV-76):
// its coverage and the reason behind it, its source page, its gift figures, its small-donor money
// and its outside totals.

const FEDERAL = 'federal';
const NO_REPORT_REASONS: readonly NoReport['reason'][] = [
  'office_exempt',
  'declared_under',
  'none_listed',
  'none_on_file',
];

/** A stored coverage as the wire vocabulary; a value it does not have reads as not covered. */
export function coverageOf(stored: string): MoneyCoverage {
  const parsed = MoneyCoverageSchema.safeParse(stored);
  return parsed.success ? parsed.data : 'not_covered';
}

/** A stored page link a reader may follow: https only (rule 11), and never one that holds personal data (D-084). */
export function httpsOrNull(url: string | null | undefined): string | null {
  return url?.startsWith('https://') === true ? sendableAddress(url) : null;
}

function noReportOf(pc: MoneyPersonCycleRow): NoReport | null {
  const reason = NO_REPORT_REASONS.find((value) => value === pc.noReportReason);
  return reason === undefined ? null : { reason, thresholdCents: pc.noReportThresholdCents };
}

/**
 * A period's coverage, its line and the link of a known reason. The coverage is read after the race
 * rule, so a race still pending never shows a reason stored under it.
 */
export function coverageFieldsOf(
  pc: MoneyPersonCycleRow,
  personName: string,
): { coverage: MoneyCoverage; coverageLine: RenderedLine | null; coverageUrl: string | null } {
  const coverage = coverageOf(pc.coverage);
  return {
    coverage,
    coverageLine: coverageLine(coverage, personName, pc.cycle, noReportOf(pc)),
    coverageUrl: coverage === 'no_report' ? httpsOrNull(pc.noReportUrl) : null,
  };
}

/**
 * The page a period's figures were reported on: the FEC candidate page of the period for a federal
 * row, by its first well-formed candidate id, or, of several, the one of the period's own office
 * (`letter`, the first letter of its ids); the state's search page for a state row.
 */
export function periodSourceUrl(
  row: { scope: string; cycle: number; candidateIds: readonly string[] },
  stateSiteUrl: string | null | undefined,
  letter: string | null = null,
): string | null {
  if (row.scope !== FEDERAL) {
    return httpsOrNull(stateSiteUrl);
  }
  const candidates = row.candidateIds.filter((id) => FEC_CANDIDATE_ID.test(id));
  const candidate =
    candidates.find((id) => letter !== null && id.startsWith(letter)) ?? candidates[0];
  return candidate === undefined ? null : candidatePageUrl(candidate, row.cycle);
}

/**
 * Whether a person has several campaigns, or accounts, in a period: several FEC candidate ids in a
 * federal one, several filers in a state's. The totals may hold any of them, so they are the money of
 * no one campaign (D-1169).
 */
export function hasSeveralCampaigns(
  pc: Pick<MoneyPersonCycleRow, 'scope' | 'candidateIds' | 'linkedCommittees'>,
): boolean {
  const count =
    pc.scope === FEDERAL
      ? new Set(pc.candidateIds).size
      : Array.isArray(pc.linkedCommittees)
        ? pc.linkedCommittees.length
        : 0;
  return count > 1;
}

/** The FEC's page of one campaign of a person in a period. */
export function candidatePageUrl(candidateId: string, cycle: number): string {
  return `https://www.fec.gov/data/candidate/${candidateId}/?cycle=${String(cycle)}`;
}

/** A period's gift figures; null with fewer than five donors, tested again here (INV-75). */
export function giftsOf(pc: MoneyPersonCycleRow, ruleUrl: string | null): MoneyGifts | null {
  const figures = giftFigures(pc);
  return figures === null
    ? null
    : {
        ...figures,
        thresholdUrl: figures.thresholdCents === null ? null : httpsOrNull(ruleUrl),
        lines: giftLines(figures),
      };
}

/** A period's small-donor money and its share of the money from individuals; null when not known. */
export function smallDonorsOf(pc: MoneyPersonCycleRow): MoneySmallDonors | null {
  const figures = smallDonorFigures(pc);
  return figures === null ? null : { ...figures, line: smallDonorLine(figures) };
}

type CampaignFigures = Pick<
  RaceCampaigns['campaigns'][number],
  'spentCents' | 'cashCents' | 'cashBelowZero' | 'debtsCents' | 'balancesAsOf'
>;

export const NO_FIGURES: CampaignFigures = {
  spentCents: null,
  cashCents: null,
  cashBelowZero: false,
  debtsCents: null,
  balancesAsOf: null,
};

/** What a campaign spent, held and owed; of cash filed below zero no amount is given. */
export function campaignFiguresOf(pc: MoneyPersonCycleRow): CampaignFigures {
  const cashBelowZero = pc.cashOnHandCents !== null && pc.cashOnHandCents < 0;
  const cashCents = cashBelowZero ? null : pc.cashOnHandCents;
  return {
    spentCents: pc.totalSpentCents,
    cashCents,
    cashBelowZero,
    debtsCents: pc.debtsCents,
    balancesAsOf: cashCents === null && pc.debtsCents === null ? null : pc.balancesAsOf,
  };
}

/** A covered period's totals and the home shares of its named gifts; null with nothing known. */
export function campaignTotalsOf(pc: MoneyPersonCycleRow): CampaignTotals | null {
  const base = pc.placeBaseCents;
  const share = (cents: number | null): number | null =>
    cents === null || base === null || base <= 0 ? null : shareBp(cents, base);
  const totals = {
    ...campaignFiguresOf(pc),
    loansRepaidCents: pc.candidateLoansRepaidCents,
    homeStateShareBp: share(pc.homeStateCents),
    homeDistrictShareBp: share(pc.homeDistrictCents),
    districtUnsureShareBp: share(pc.districtUnsureCents),
  };
  return Object.values(totals).every((value) => value === null || value === false)
    ? null
    : { ...totals, coveredFrom: pc.coveredFrom };
}

/**
 * What the spending of a state's period is kept by: its election year where the scope keeps
 * campaigns by it, else the days of its window, or null when either end is not stored. Null for a
 * federal period, whose lines name the cycle.
 */
export function spendingSpanOf(
  pc: Pick<MoneyPersonCycleRow, 'cycle' | 'windowFrom' | 'windowTo'>,
  scope: Pick<ScopeFacts, 'isState' | 'byElectionYear'>,
): StateSpan | null {
  if (!scope.isState) {
    return null;
  }
  if (scope.byElectionYear) {
    return { year: pc.cycle };
  }
  return pc.windowFrom === null || pc.windowTo === null
    ? null
    : { from: pc.windowFrom, to: pc.windowTo };
}

/** A period's outside totals with their lines, in the channel order. */
export function outsideWire(
  outside: OutsideTotals,
  personName: string,
  pc: MoneyPersonCycleRow,
  scope: Pick<ScopeFacts, 'isState' | 'byElectionYear'>,
): MoneyOutsideTotal[] {
  const period = { cycle: pc.cycle, span: spendingSpanOf(pc, scope) };
  return outside.totals.map((total) => ({
    ...total,
    line: outsideTotalLine(total, personName, period),
  }));
}
