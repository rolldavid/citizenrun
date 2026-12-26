import { moneyPersonCycles, moneyReports, moneySeatCycles } from '@citizenrun/db/records';
import { getTableColumns } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { FIGURES, withShownFigures } from './disputed.ts';
import type { DisputedPeriods } from './disputed.ts';

// A disputed period shows no figure: a column of money that is not in FIGURES would still be shown.

/** The columns of a person cycle that are no figure of its campaign's money. */
const NOT_FIGURES = [
  'id',
  'sourceKey',
  'personId',
  'scope',
  'cycle',
  'officeId',
  'electionId',
  'role',
  'seatClass',
  'seatUpInCycle',
  'nextElectionYear',
  'windowFirstCycle',
  'windowFrom',
  'windowTo',
  'linkedCommittees',
  'candidateIds',
  'candidateIdsChecked',
  'campaignReportFiled',
  'electionsInCycle',
  'itemisationThresholdCents', // the law's
  'noReportReason',
  'noReportThresholdCents', // the law's
  'noReportUrl',
  'coverage',
  'through',
  'checkedAt',
  'createdAt',
];

describe('the figures of a disputed period', () => {
  it('hold every column of a person cycle that is a figure', () => {
    const columns = Object.keys(getTableColumns(moneyPersonCycles));
    expect(columns.filter((name) => !NOT_FIGURES.includes(name)).sort()).toEqual(
      FIGURES.filter((name) => columns.includes(name)).sort(),
    );
  });

  it('hold every amount of a report and of a campaign for a seat', () => {
    for (const table of [moneyReports, moneySeatCycles]) {
      const amounts = Object.keys(getTableColumns(table)).filter((name) => name.endsWith('Cents'));
      expect(amounts.length).toBeGreaterThan(0);
      expect(amounts.filter((name) => !(FIGURES as readonly string[]).includes(name))).toEqual([]);
    }
  });

  it('are null while it is disputed, a filed zero too, and stay as they are otherwise', () => {
    const period = {
      personId: 'p',
      scope: 'federal',
      cycle: 2026,
      totalReceiptsCents: 100,
      typeBreakdown: null,
      individualItemisedCents: null,
      individualUnitemisedCents: null,
      candidateContributionsCents: null,
      candidateLoansCents: null,
      totalSpentCents: 0,
      cashOnHandCents: 5,
      balancesAsOf: '2026-03-31',
      homeStateCents: 7,
      coverage: 'covered',
    };
    const disputed = (figures: boolean): DisputedPeriods => ({
      held: () => false,
      figures: () => figures,
      outside: () => false,
      fewGivers: () => 'none',
    });
    expect(withShownFigures([period], disputed(false))).toEqual([period]);
    expect(withShownFigures([period], disputed(true))).toEqual([
      {
        ...period,
        totalReceiptsCents: null,
        totalSpentCents: null,
        cashOnHandCents: null,
        balancesAsOf: null,
        homeStateCents: null,
      },
    ]);
  });
});
