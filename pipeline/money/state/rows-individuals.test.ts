import { describe, expect, it } from 'vitest';
import { EMPTY_GIFT_FIGURES } from '../categories/gift-figures.ts';
import {
  CategoryCentsTally,
  EMPTY_STATE_GIFT_FIGURES,
  IndividualSums,
  NO_CATEGORY,
  SMALL_DONOR_CAP_CENTS,
  StateGiftFiguresAccumulator,
  contributorHasher,
} from './rows-individuals.ts';
import type { IndividualPart } from './rows-individuals.ts';
import { scopeItemisationRule } from './scope.ts';

function makePart(
  hash: ReturnType<typeof contributorHasher>,
  overrides: Partial<IndividualPart> & {
    readonly name?: string;
    readonly zip?: string | null;
  } = {},
): IndividualPart {
  const { name = 'FIXTURE DONOR', zip = '98101', ...rest } = overrides;
  return {
    filerId: 'F1',
    contributorClass: 'IND',
    reportId: 'R1',
    date: '2026-03-01',
    amountCents: 10_000,
    category: NO_CATEGORY,
    classified: true,
    contributor: hash(name, zip),
    counted: true,
    ...rest,
  };
}

describe('StateGiftFiguresAccumulator', () => {
  it('suppresses all five gift figures when one donor gives five times', () => {
    const hash = contributorHasher();
    const acc = new StateGiftFiguresAccumulator();
    for (let i = 1; i <= 5; i += 1) {
      acc.add(
        makePart(hash, {
          name: 'SINGLE DONOR',
          zip: '98101',
          amountCents: 5_000,
          date: `2026-02-0${String(i)}`,
        }),
      );
    }
    // 1 distinct donor <= $200 (sum $250 > $200 actually -> 1 large donor) -> both gift figures and small_donor_cents suppressed.
    expect(acc.computeForFilers(['F1'], { unitemisedCents: 12_000 })).toEqual(
      EMPTY_STATE_GIFT_FIGURES,
    );
  });

  it('computes exact gift figures and small_donor_cents with cumulative $200 donor threshold across filers', () => {
    const hash = contributorHasher();
    const acc = new StateGiftFiguresAccumulator();
    // 5 small donors: cumulative total <= $200 (20_000 cents)
    // Donor 1 gives $100 to F1 and $100 to F2 -> cumulative $200 (still small donor)
    acc.add(
      makePart(hash, {
        filerId: 'F1',
        name: 'SMALL 1',
        zip: '98101',
        amountCents: 10_000,
        date: '2026-01-10',
      }),
    );
    acc.add(
      makePart(hash, {
        filerId: 'F2',
        name: 'SMALL 1',
        zip: '98101',
        amountCents: 10_000,
        date: '2026-01-15',
      }),
    );
    acc.add(
      makePart(hash, {
        filerId: 'F1',
        name: 'SMALL 2',
        zip: '98102',
        amountCents: 5_000,
        date: '2026-01-20',
      }),
    );
    acc.add(
      makePart(hash, {
        filerId: 'F1',
        name: 'SMALL 3',
        zip: '98103',
        amountCents: 15_000,
        date: '2026-02-01',
      }),
    );
    acc.add(
      makePart(hash, {
        filerId: 'F1',
        name: 'SMALL 4',
        zip: '98104',
        amountCents: 20_000,
        date: '2026-02-10',
      }),
    );
    acc.add(
      makePart(hash, {
        filerId: 'F1',
        name: 'SMALL 5',
        zip: '98105',
        amountCents: 10_000,
        date: '2026-02-20',
      }),
    );

    // 5 large donors: cumulative total > $200 (20_000 cents)
    // Large 1 gives $150 to F1 and $100 to F2 -> cumulative $250 (> $200, NOT a small donor!)
    acc.add(
      makePart(hash, {
        filerId: 'F1',
        name: 'LARGE 1',
        zip: '98201',
        amountCents: 15_000,
        date: '2026-03-01',
      }),
    );
    acc.add(
      makePart(hash, {
        filerId: 'F2',
        name: 'LARGE 1',
        zip: '98201',
        amountCents: 10_000,
        date: '2026-03-05',
      }),
    );
    acc.add(
      makePart(hash, {
        filerId: 'F1',
        name: 'LARGE 2',
        zip: '98202',
        amountCents: 30_000,
        date: '2026-03-10',
      }),
    );
    acc.add(
      makePart(hash, {
        filerId: 'F1',
        name: 'LARGE 3',
        zip: '98203',
        amountCents: 40_000,
        date: '2026-03-15',
      }),
    );
    acc.add(
      makePart(hash, {
        filerId: 'F1',
        name: 'LARGE 4',
        zip: '98204',
        amountCents: 50_000,
        date: '2026-03-20',
      }),
    );
    acc.add(
      makePart(hash, {
        filerId: 'F1',
        name: 'LARGE 5',
        zip: '98205',
        amountCents: 100_000,
        date: '2026-04-01',
      }),
    );

    // Candidate self-contribution and refund must be ignored.
    acc.add(
      makePart(hash, {
        filerId: 'F1',
        contributorClass: 'SELF',
        classified: false,
        name: 'CANDIDATE',
        zip: '98999',
        amountCents: 500_000,
        date: '2026-06-01',
      }),
    );
    acc.add(
      makePart(hash, {
        filerId: 'F1',
        name: 'REFUNDED',
        zip: '98998',
        amountCents: -25_000,
        date: '2026-06-02',
      }),
    );

    // 10 distinct donors, 12 gifts.
    // Sorted amounts: [5k, 10k, 10k, 10k, 10k, 15k, 15k, 20k, 30k, 40k, 50k, 100k]
    // Middle pair: 15_000 and 15_000 -> median 15_000.
    // Total gift cents: 315_000.
    // Small itemised donors sum: 20k + 5k + 15k + 20k + 10k = 70_000.
    // Plus unitemised 30_000 -> small_donor_cents = 100_000.
    const result = acc.computeForFilers(['F1', 'F2'], {
      unitemisedCents: 30_000,
      itemisationThresholdCents: 10_000,
    });
    expect(SMALL_DONOR_CAP_CENTS).toBe(20_000);
    expect(result).toEqual({
      gift_donor_count: 10,
      gift_count: 12,
      gift_cents: 315_000,
      gift_median_cents: 15_000,
      gift_through: '2026-04-01',
      small_donor_cents: 100_000,
    });
  });

  it('enforces the two-sided anonymity floor for small_donor_cents', () => {
    const hash = contributorHasher();

    // Case 1: 6 small donors and 2 large donors -> large side is in 1..4 -> small_donor_cents MUST be null.
    const fewLarge = new StateGiftFiguresAccumulator();
    for (let i = 1; i <= 6; i += 1) {
      fewLarge.add(makePart(hash, { name: `S${String(i)}`, zip: '10001', amountCents: 10_000 }));
    }
    for (let i = 1; i <= 2; i += 1) {
      fewLarge.add(makePart(hash, { name: `L${String(i)}`, zip: '10002', amountCents: 50_000 }));
    }
    const resFewLarge = fewLarge.computeForFilers(['F1'], { unitemisedCents: 5_000 });
    expect(resFewLarge.gift_donor_count).toBe(8);
    expect(resFewLarge.small_donor_cents).toBeNull();

    // Case 2: 3 small donors and 6 large donors -> small side is in 1..4 -> small_donor_cents MUST be null.
    const fewSmall = new StateGiftFiguresAccumulator();
    for (let i = 1; i <= 3; i += 1) {
      fewSmall.add(makePart(hash, { name: `S${String(i)}`, zip: '10001', amountCents: 10_000 }));
    }
    for (let i = 1; i <= 6; i += 1) {
      fewSmall.add(makePart(hash, { name: `L${String(i)}`, zip: '10002', amountCents: 50_000 }));
    }
    const resFewSmall = fewSmall.computeForFilers(['F1'], { unitemisedCents: 5_000 });
    expect(resFewSmall.gift_donor_count).toBe(9);
    expect(resFewSmall.small_donor_cents).toBeNull();

    // Case 3: 5 small donors and 0 large donors -> neither side is in 1..4 -> small_donor_cents emitted!
    const allSmall = new StateGiftFiguresAccumulator();
    for (let i = 1; i <= 5; i += 1) {
      allSmall.add(makePart(hash, { name: `S${String(i)}`, zip: '10001', amountCents: 10_000 }));
    }
    const resAllSmall = allSmall.computeForFilers(['F1'], { itemisationThresholdCents: 0 });
    expect(resAllSmall.gift_donor_count).toBe(5);
    expect(resAllSmall.small_donor_cents).toBe(50_000);

    // Case 4: 0 small itemised donors and 5 large donors -> neither side is in 1..4 -> small_donor_cents = unitemised.
    const allLarge = new StateGiftFiguresAccumulator();
    for (let i = 1; i <= 5; i += 1) {
      allLarge.add(makePart(hash, { name: `L${String(i)}`, zip: '10002', amountCents: 50_000 }));
    }
    expect(
      allLarge.computeForFilers(['F1'], {
        unitemisedCents: 12_000,
        itemisationThresholdCents: 20_000,
      }).small_donor_cents,
    ).toBe(12_000);
    // When unitemised is unknown and threshold > 0, small_donor_cents stays null rather than undercounting.
    expect(
      allLarge.computeForFilers(['F1'], {
        unitemisedCents: null,
        itemisationThresholdCents: 10_000,
      }).small_donor_cents,
    ).toBeNull();
  });

  it('IndividualSums exposes giftFiguresFor and wipes donor hashes when rows() is called', () => {
    const hash = contributorHasher();
    const sums = new IndividualSums(new CategoryCentsTally());
    for (let i = 1; i <= 5; i += 1) {
      sums.add(
        makePart(hash, {
          name: `DONOR ${String(i)}`,
          zip: `9800${String(i)}`,
          amountCents: i * 4_000,
          date: `2026-05-0${String(i)}`,
        }),
      );
    }
    const beforeRows = sums.giftFiguresFor(['F1'], { itemisationThresholdCents: 0 });
    expect(beforeRows).toEqual({
      gift_donor_count: 5,
      gift_count: 5,
      gift_cents: 60_000,
      gift_median_cents: 12_000,
      gift_through: '2026-05-05',
      small_donor_cents: 60_000,
    });
    const rows = sums.rows();
    expect(rows).toHaveLength(1);
    // After rows() clears internal state, hashes are gone.
    expect(sums.giftFiguresFor(['F1'], { itemisationThresholdCents: 0 })).toEqual({
      ...EMPTY_GIFT_FIGURES,
      small_donor_cents: null,
    });
  });

  it('scopeItemisationRule requires both threshold and rule URL', () => {
    expect(
      scopeItemisationRule({
        itemisation_threshold_cents: 10_000,
        itemisation_rule_url: 'https://www.pdc.wa.gov/example',
      }),
    ).toEqual({
      itemisation_threshold_cents: 10_000,
      itemisation_rule_url: 'https://www.pdc.wa.gov/example',
    });
    expect(
      scopeItemisationRule({
        itemisation_threshold_cents: 10_000,
        itemisation_rule_url: null,
      }),
    ).toEqual({
      itemisation_threshold_cents: null,
      itemisation_rule_url: null,
    });
    expect(scopeItemisationRule({})).toEqual({
      itemisation_threshold_cents: null,
      itemisation_rule_url: null,
    });
  });
});
