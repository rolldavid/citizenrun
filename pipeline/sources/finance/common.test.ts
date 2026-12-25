import { describe, expect, it } from 'vitest';
import { fixtureContext } from '../../extract/queue.fixtures.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  capWindowYears,
  datedCashBalance,
  dedupeLatestByTransactionId,
  ensureSummaryEdition,
  isTransferText,
  parseIsoDate,
  parseMoneyCents,
  readStoredSummaryBalances,
  sanitizeFilerName,
  validElectionCycleYear,
  withholdNegative,
} from './common.ts';
import type { FinanceSummaryRow } from './types.ts';

const TODAY = '2026-12-24';

describe('finance summary common helpers', () => {
  it('converts dollar strings and numbers to integer cents without float drift', () => {
    expect(parseMoneyCents('$1,234.56')).toBe(123456);
    expect(parseMoneyCents('($50.25)')).toBe(-5025);
    expect(parseMoneyCents('-12.3')).toBe(-1230);
    expect(parseMoneyCents('0.00')).toBe(0);
    expect(parseMoneyCents(28519575.78)).toBe(2851957578);
    expect(parseMoneyCents('434.5200')).toBe(43452);
    expect(parseMoneyCents('1.234')).toBeNull();
    expect(parseMoneyCents('')).toBeNull();
    expect(parseMoneyCents('N/A')).toBeNull();
  });

  it('validates ISO, US, and month-name dates and rejects future or impossible dates', () => {
    expect(parseIsoDate('2026-10-18', TODAY)).toBe('2026-10-18');
    expect(parseIsoDate('2026-10-18T14:30:00Z', TODAY)).toBe('2026-10-18');
    expect(parseIsoDate('10/18/2026', TODAY)).toBe('2026-10-18');
    expect(parseIsoDate('October 18, 2026', TODAY)).toBe('2026-10-18');
    expect(parseIsoDate('2026-02-30', TODAY)).toBeNull();
    expect(parseIsoDate('2027-01-15', TODAY)).toBeNull();
  });

  it('caps window years at today year and keeps electionYear null unless real cycle', () => {
    expect(capWindowYears([2016, 2020, 2024, 2026, 2028, 2030], TODAY, 2018)).toEqual([
      2020, 2024, 2026,
    ]);
    expect(validElectionCycleYear('2026 General', TODAY)).toBe(2026);
    expect(validElectionCycleYear('unknown', TODAY)).toBeNull();
    expect(validElectionCycleYear(null, TODAY)).toBeNull();
  });

  it('withholds negative amounts as null and never clamps to zero', () => {
    let withheld = 0;
    expect(withholdNegative(-100, () => (withheld += 1))).toBeNull();
    expect(withheld).toBe(1);
    expect(withholdNegative(0, () => (withheld += 1))).toBe(0);
    expect(withholdNegative(500, () => (withheld += 1))).toBe(500);
    expect(withheld).toBe(1);
  });

  it('drops transfers and keeps latest filing by transaction ID', () => {
    expect(isTransferText('Receipt of Transfer of Excess Funds')).toBe(true);
    expect(isTransferText('Itemized Contribution')).toBe(false);

    const { kept, duplicatesRemoved } = dedupeLatestByTransactionId([
      { transactionId: 'tx-1', filedDate: '2026-10-01', amended: false, amount: 100 },
      { transactionId: 'tx-1', filedDate: '2026-10-01', amended: true, amount: 250 },
      { transactionId: 'tx-2', filedDate: '2026-10-05', amended: false, amount: 300 },
      { transactionId: 'tx-2', filedDate: '2026-10-01', amended: true, amount: 50 },
    ]);
    expect(duplicatesRemoved).toBe(2);
    expect(kept.map((row) => [row.transactionId, row.amount])).toEqual([
      ['tx-1', 250],
      ['tx-2', 300],
    ]);
  });

  it('refuses undated or negative balances in datedCashBalance', () => {
    const base: FinanceSummaryRow = {
      state: 'GA',
      sourceId: 'ga-ethics-cf',
      scope: 'state',
      filerId: '1',
      filerName: 'Candidate, Fixture',
      officeText: 'State Senator|7|',
      district: '7',
      jurisdictionText: null,
      electionYear: 2026,
      raisedCents: 100_00,
      spentCents: 50_00,
      cashOnHandCents: 50_00,
      reportDate: '2026-10-18',
      sourceUrl: 'https://example.test/report',
    };
    expect(datedCashBalance(base, TODAY)).not.toBeNull();
    expect(datedCashBalance({ ...base, reportDate: null }, TODAY)).toBeNull();
    expect(datedCashBalance({ ...base, cashOnHandCents: -1 }, TODAY)).toBeNull();
    expect(datedCashBalance({ ...base, reportDate: '2027-02-01' }, TODAY)).toBeNull();
  });

  it('refuses personal contact details in filer names', () => {
    expect(sanitizeFilerName('donor@example.test')).toBeNull();
    expect(sanitizeFilerName('555-867-5309')).toBeNull();
    expect(sanitizeFilerName('123 Maple Street')).toBeNull();
    expect(sanitizeFilerName('Candidate, Fixture')).toBe('Candidate, Fixture');
  });

  it('keeps the last good summary edition when a subsequent fetch returns null or throws', async () => {
    const bucket = createMemoryBucket();
    const day1 = fixtureContext(bucket, { runId: 'ed-1', now: new Date('2026-11-10T12:00:00Z') });
    const first = await ensureSummaryEdition({
      ctx: day1,
      dataset: 'zz-test-summary',
      sourceUrl: 'https://example.test/summary',
      freshDays: 1,
      fetchPayload: () =>
        Promise.resolve({
          sourceId: 'zz-test',
          state: 'GA',
          fetchedOn: '2026-11-10',
          balances: [
            {
              filerName: 'Candidate, Fixture',
              officeText: 'State Senator|7|',
              endingBalanceCents: 4349152,
              reportDate: '2026-10-18',
              sourceUrl: 'https://example.test/summary',
            },
          ],
          summaries: [],
        }),
    });
    expect(first?.edition).toBe('2026-11-10');

    // Five days later, fetch fails: the last good edition (2026-11-10) is kept untouched.
    const day6 = fixtureContext(bucket, { runId: 'ed-2', now: new Date('2026-11-15T12:00:00Z') });
    const keptOnError = await ensureSummaryEdition({
      ctx: day6,
      dataset: 'zz-test-summary',
      sourceUrl: 'https://example.test/summary',
      freshDays: 1,
      fetchPayload: () => Promise.reject(new Error('upstream 503')),
    });
    expect(keptOnError?.edition).toBe('2026-11-10');

    const balances = [];
    for await (const b of readStoredSummaryBalances(day6, keptOnError)) {
      balances.push(b);
    }
    expect(balances).toHaveLength(1);
    expect(balances[0]?.endingBalanceCents).toBe(4349152);
  });
});
