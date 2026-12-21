// Hand-made tables of summary and row totals (made-up figures, no committee named).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { firstDueDate } from './due-dates.ts';
import {
  hasReportCoveringCycle,
  line23FromBulk,
  line23FromRaw,
  queuesOverItemised,
  spendStatusOf,
} from './status.ts';
import type { CommitteeSummaryRow, FilingLogEntry, RawFilingCheck } from './types.ts';

const COMMITTEE = 'C99999901';
const MONTHLY_DUE = firstDueDate(2028, { type: 'Q', filingFrequency: 'M' });
const PAC_DUE = firstDueDate(2028, { type: 'Q', filingFrequency: 'Q' });

/** A committee with a report covering the cycle, compared on its totals. */
function bulk(summaryCents: number | null, codedCents: number, codedRows = 1) {
  return line23FromBulk({
    summaryCents,
    codedCents,
    codedRows,
    hasReportCoveringCycle: true,
    firstDue: '2025-07-31',
    today: '2026-11-15',
    terminated: false,
  });
}

function check(line23Cents: number, rowsCents: number): RawFilingCheck {
  return {
    fileNumber: 1,
    form: 'F3XN',
    coverageFrom: '2026-09-01',
    coverageThrough: '2026-09-30',
    amends: null,
    line23Cents,
    rowsCents,
    rows: 1,
    ownCents: 0,
    earmarkCents: rowsCents,
    line16Cents: null,
    line16RowsCents: null,
  };
}

function spend(
  reportedCents: number | null,
  periodicCents: number,
  extra: Partial<{ held: boolean; holdsEvery: boolean }> = {},
) {
  return spendStatusOf({
    held: extra.held ?? false,
    reportedCents,
    periodicCents,
    holdsEveryPeriodicReportThroughSummary: extra.holdsEvery ?? true,
    hasReportCoveringCycle: true,
    firstDue: '2025-07-31',
    today: '2026-11-15',
    terminated: false,
  });
}

type BulkCase = Parameters<typeof line23FromBulk>[0] & { case: string; expected: string };

describe('line23FromBulk', () => {
  it('gives each row of the hand-made table its status', () => {
    const table = JSON.parse(
      readFileSync(
        join(import.meta.dirname, '__fixtures__', 'status', 'zz-line23-bulk.json'),
        'utf8',
      ),
    ) as BulkCase[];
    expect(table.length).toBeGreaterThanOrEqual(10);
    for (const { case: name, expected, ...input } of table) {
      expect(line23FromBulk(input), name).toBe(expected);
    }
  });

  it('coded at 99.9% of the summary is complete; 99.8% is lagging; 100.2% is over_itemised', () => {
    expect(bulk(10_000_000, 9_990_000)).toBe('complete');
    expect(bulk(10_000_000, 10_010_000)).toBe('complete');
    expect(bulk(10_000_000, 9_980_000)).toBe('lagging');
    expect(bulk(10_000_000, 10_020_000)).toBe('over_itemised');
    // One cent past the 0.1% band on either side.
    expect(bulk(10_000_000, 9_989_999)).toBe('lagging');
    expect(bulk(10_000_000, 10_010_001)).toBe('over_itemised');
  });

  it('a zero summary with one row is over_itemised', () => {
    expect(bulk(0, 50_000, 1)).toBe('over_itemised');
    expect(bulk(null, 50_000, 1)).toBe('over_itemised');
    expect(bulk(0, 0, 0)).toBe('complete');
  });

  it('a null summary with no rows and a logged report is lagging', () => {
    expect(bulk(null, 0, 0)).toBe('lagging');
  });

  it('a monthly filer on 19 February of an odd year with no report is not_yet_due and on 21 February is no_report', () => {
    const base = {
      summaryCents: null,
      codedCents: 0,
      codedRows: 0,
      hasReportCoveringCycle: false,
      firstDue: MONTHLY_DUE,
      terminated: false,
    };
    expect(line23FromBulk({ ...base, today: '2027-02-19' })).toBe('not_yet_due');
    expect(line23FromBulk({ ...base, today: '2027-02-20' })).toBe('no_report');
    expect(line23FromBulk({ ...base, today: '2027-02-21' })).toBe('no_report');
  });

  it('a quarterly PAC is not_yet_due until 31 July', () => {
    const base = {
      summaryCents: null,
      codedCents: 0,
      codedRows: 0,
      hasReportCoveringCycle: false,
      firstDue: PAC_DUE,
      terminated: false,
    };
    expect(line23FromBulk({ ...base, today: '2027-04-16' })).toBe('not_yet_due');
    expect(line23FromBulk({ ...base, today: '2027-07-30' })).toBe('not_yet_due');
    expect(line23FromBulk({ ...base, today: '2027-07-31' })).toBe('no_report');
  });

  it('a terminated committee with no report is no_report', () => {
    expect(
      line23FromBulk({
        summaryCents: null,
        codedCents: 0,
        codedRows: 0,
        hasReportCoveringCycle: false,
        firstDue: PAC_DUE,
        today: '2027-01-05',
        terminated: true,
      }),
    ).toBe('no_report');
  });
});

describe('line23FromRaw', () => {
  it('reconciles a signed F3X period by magnitude and keeps a cent outside the boundary', () => {
    expect(line23FromRaw([check(-600_000, -600_000)], null)).toBe('reconciled');
    expect(line23FromRaw([check(-600_000, -599_400)], 10)).toBe('reconciled');
    expect(line23FromRaw([check(-600_000, -599_399)], 10)).toBe('unreconciled');
    expect(line23FromRaw([check(-600_000, -599_999)], null)).toBe('unreconciled');
  });

  it('a raw read with one filing a cent off is unreconciled', () => {
    expect(line23FromRaw([check(1_000_000, 1_000_000), check(1_000_000, 999_999)], null)).toBe(
      'unreconciled',
    );
    expect(line23FromRaw([check(1_000_000, 1_000_000), check(5, 5)], null)).toBe('reconciled');
  });

  it('the same with a recorded tolerance of 1 basis point on a line of $10,000.00 or more is reconciled', () => {
    expect(line23FromRaw([check(1_000_000, 1_000_000), check(1_000_000, 999_999)], 1)).toBe(
      'reconciled',
    );
    // One basis point of $10,000.00 is $1.00: $1.00 off passes, $1.01 off does not.
    expect(line23FromRaw([check(1_000_000, 999_900)], 1)).toBe('reconciled');
    expect(line23FromRaw([check(1_000_000, 999_899)], 1)).toBe('unreconciled');
    // Below $100.00 one basis point is under a cent.
    expect(line23FromRaw([check(9_999, 9_998)], 1)).toBe('unreconciled');
  });
});

describe('spendStatusOf', () => {
  it('spending at 100.05% with every periodic report held is complete, at 99% is partial, at 100.2% is over_itemised', () => {
    expect(spend(10_000_000, 10_005_000)).toBe('complete');
    expect(spend(10_000_000, 9_900_000)).toBe('partial');
    expect(spend(10_000_000, 10_020_000)).toBe('over_itemised');
    // Within 0.1% but missing a periodic report is partial.
    expect(spend(10_000_000, 10_005_000, { holdsEvery: false })).toBe('partial');
  });

  it('a held spender is held', () => {
    expect(spend(10_000_000, 10_000_000, { held: true })).toBe('held');
  });

  it('a null reported total is never complete', () => {
    expect(spend(null, 0)).toBe('partial');
    expect(spend(null, 0, { holdsEvery: true })).toBe('partial');
    expect(spend(null, 100)).toBe('over_itemised');
    expect(spend(0, 100)).toBe('over_itemised');
  });

  it('takes the due-date states as line 23 does', () => {
    const base = {
      held: false,
      reportedCents: null,
      periodicCents: 0,
      holdsEveryPeriodicReportThroughSummary: false,
      hasReportCoveringCycle: false,
      firstDue: PAC_DUE,
      terminated: false,
    };
    expect(spendStatusOf({ ...base, today: '2027-07-30' })).toBe('not_yet_due');
    expect(spendStatusOf({ ...base, today: '2027-07-31' })).toBe('no_report');
    expect(spendStatusOf({ ...base, today: '2027-01-02', terminated: true })).toBe('no_report');
  });
});

describe('hasReportCoveringCycle', () => {
  const summary = (coverageEnd: string | null): CommitteeSummaryRow => ({
    cycle: 2028,
    committeeId: COMMITTEE,
    line23Cents: 0,
    coverageEnd,
    totalReceiptsCents: null,
    individualContributionsCents: null,
    otherCommitteeContributionsCents: null,
    partyContributionsCents: null,
    totalDisbursementsCents: null,
  });
  const logged = (form: string, coverageThrough: string): FilingLogEntry => ({
    committeeId: COMMITTEE,
    fileNumber: 1,
    form,
    reportType: 'M2',
    coverageFrom: null,
    coverageThrough,
    filedOn: null,
    seenAt: '2027-02-20T00:00:00.000Z',
  });

  it('reads the summary coverage end, then the log', () => {
    expect(hasReportCoveringCycle(COMMITTEE, 2028, summary('2027-01-31'), [])).toBe(true);
    expect(hasReportCoveringCycle(COMMITTEE, 2028, summary('2026-12-31'), [])).toBe(false);
    expect(hasReportCoveringCycle(COMMITTEE, 2028, undefined, [logged('F3XN', '2027-01-31')])).toBe(
      true,
    );
    expect(hasReportCoveringCycle(COMMITTEE, 2028, undefined, [logged('F3A', '2027-03-31')])).toBe(
      true,
    );
    expect(hasReportCoveringCycle(COMMITTEE, 2028, undefined, [logged('F3PN', '2027-03-31')])).toBe(
      true,
    );
    // A Form 3L and a filing of the cycle before do not cover it.
    expect(hasReportCoveringCycle(COMMITTEE, 2028, undefined, [logged('F3LN', '2027-03-31')])).toBe(
      false,
    );
    expect(hasReportCoveringCycle(COMMITTEE, 2028, undefined, [logged('F3XN', '2026-12-31')])).toBe(
      false,
    );
    expect(
      hasReportCoveringCycle('C99999902', 2028, undefined, [logged('F3XN', '2027-01-31')]),
    ).toBe(false);
  });
});

describe('the over-itemised review queue', () => {
  it('leaves out designation-J filers, which keep the status', () => {
    expect(queuesOverItemised('over_itemised', 'U')).toBe(true);
    expect(queuesOverItemised('over_itemised', null)).toBe(true);
    expect(queuesOverItemised('over_itemised', 'J')).toBe(false);
    expect(queuesOverItemised('lagging', 'U')).toBe(false);
  });
});
