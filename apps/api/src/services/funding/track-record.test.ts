import type { MoneyPersonCycleRow } from '@citizenrun/db/records';
import { describe, expect, it } from 'vitest';
import { personCycleRow } from './testing/person-cycle.ts';
import { trackFundingOf } from './track-record.ts';

// The newest period the campaign reported on, over every level (D-1117). Fixture values throughout.

const NOT_KNOWN = { status: 'not_known', period: null };

function reported(over: Partial<MoneyPersonCycleRow>): MoneyPersonCycleRow {
  return personCycleRow({
    coverage: 'covered',
    campaignReportFiled: true,
    totalReceiptsCents: 1_000,
    ...over,
  });
}

describe('trackFundingOf', () => {
  it('says the newest reported period with its level, dates and figures', () => {
    const found = trackFundingOf([
      reported({ cycle: 2022, totalReceiptsCents: 5_000 }),
      reported({
        scope: 'WA',
        cycle: 2025,
        windowFrom: '2023-07-01',
        windowTo: '2025-06-30',
        through: '2025-06-30',
        totalReceiptsCents: 900_000,
        individualItemisedCents: 400_000,
        smallDonorCents: 100_000,
        itemisationThresholdCents: 0,
        giftDonorCount: 5,
        giftCount: 8,
        giftCents: 4_000,
        giftMedianCents: 400,
        giftThrough: '2025-06-30',
      }),
      // Newer, and nobody has reported on it yet.
      reported({ cycle: 2026, campaignReportFiled: false }),
    ]);
    expect(found).toEqual({
      status: 'known',
      period: {
        scope: 'WA',
        level: 'state',
        scopeName: null,
        cycle: 2025,
        from: '2023-07-01',
        to: '2025-06-30',
        through: '2025-06-30',
        raisedCents: 900_000,
        smallDonorShareBp: 2_500,
        giftCount: 8,
        averageGiftCents: 500,
        severalCampaigns: false,
      },
    });
  });

  it('says that the person has several campaigns, whose total may not hold them all', () => {
    const several = (over: Partial<MoneyPersonCycleRow>) =>
      trackFundingOf([reported(over)]).period?.severalCampaigns;
    expect(several({ candidateIds: ['H9ZZ00001', 'S6ZZ00001'] })).toBe(true);
    expect(several({ candidateIds: ['H9ZZ00001'] })).toBe(false);
    expect(several({ scope: 'WA', linkedCommittees: [{ name: 'A' }, { name: 'B' }] })).toBe(true);
  });

  it('a newest period with no total, two that disagree or no coverage is not known, never an older one', () => {
    const older = reported({ cycle: 2024 });
    for (const over of [
      { totalReceiptsCents: null },
      { totalsAgreement: 'conflict' },
      { coverage: 'race_pending' },
      { coverage: 'no_report' },
    ]) {
      expect(trackFundingOf([older, reported({ cycle: 2026, ...over })])).toEqual(NOT_KNOWN);
    }
    expect(trackFundingOf([older]).status).toBe('known');
  });

  it('nobody reported, or no period, is not known', () => {
    expect(trackFundingOf([])).toEqual(NOT_KNOWN);
    expect(trackFundingOf([reported({ campaignReportFiled: false })])).toEqual(NOT_KNOWN);
  });

  it('two levels of one period: federal, then state, then local, whatever the order read', () => {
    const rows = [
      reported({ scope: 'WA-SEATTLE', cycle: 2026 }),
      reported({ scope: 'WA', cycle: 2026 }),
      reported({ scope: 'federal', cycle: 2026 }),
    ];
    expect(trackFundingOf(rows).period?.scope).toBe('federal');
    expect(trackFundingOf(rows.slice(0, 2)).period?.scope).toBe('WA');
    expect(trackFundingOf(rows.slice(0, 2).toReversed()).period?.scope).toBe('WA');
  });

  it('a local campaign is named by the place of its office, and no other is', () => {
    const office = '00000000-0000-7000-8000-0000000000aa';
    const places = new Map([[office, 'Fixture City']]);
    const nameOf = (scope: string, officeId: string | null) =>
      trackFundingOf([reported({ scope, officeId, cycle: 2025 })], places).period?.scopeName;
    expect(nameOf('ZZ-TOWN', office)).toBe('Fixture City');
    expect(nameOf('ZZ-TOWN', null)).toBeNull();
    expect(nameOf('ZZ', office)).toBeNull();
    expect(nameOf('federal', office)).toBeNull();
  });

  it('gifts of fewer than five donors leave no count or average', () => {
    const period = trackFundingOf([
      reported({
        giftDonorCount: 1,
        giftCount: 5,
        giftCents: 500,
        giftMedianCents: 100,
        giftThrough: '2026-06-30',
      }),
    ]).period;
    expect(period).toMatchObject({ giftCount: null, averageGiftCents: null });
  });
});
