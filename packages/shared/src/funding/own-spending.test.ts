import { describe, expect, it } from 'vitest';
import { OwnSpendingSchema } from '../schemas/funding.ts';
import { TEMPLATE_VALUES } from '../record/templates.ts';
import { spendingAgreement } from './own-spending-agreement.ts';
import { ownSpendingLines, spendPurposeTotal } from './own-spending.ts';
import type { OwnSpendingLineInput } from './own-spending.ts';
import { FEC_SPENDING_CATEGORIES, SPENDING_PURPOSES } from './vocab.ts';
import type { SpendingPurpose } from './vocab.ts';

// Fixture committees C99999811 and C99999812 of a made-up person; no real filing.

const CTX = { name: 'Fixture Person', cycle: 2026 };
const URL_A =
  'https://www.fec.gov/data/disbursements/?committee_id=C99999811&two_year_transaction_period=2026';
const URL_B =
  'https://www.fec.gov/data/disbursements/?committee_id=C99999812&two_year_transaction_period=2026';

function lineOf(overrides: Partial<OwnSpendingLineInput>): OwnSpendingLineInput {
  return {
    filerId: 'C99999811',
    purpose: 'advertising',
    basis: 'filed_code',
    amountCents: 100_000,
    count: 1,
    filerItemisedCents: 100_000,
    secondSourceCents: 100_000,
    totalsAgreement: 'agrees',
    through: '2026-09-30',
    sourceUrl: URL_A,
    organisationCents: 0,
    people: 'none',
    movedCents: 0,
    movedCount: 0,
    ...overrides,
  };
}

const spend = (purpose: SpendingPurpose, amountNetCents: number, count = 1) => ({
  channel: 'spend' as const,
  purpose,
  amountNetCents,
  count,
});

describe('spendPurposeTotal', () => {
  it('spendPurposeTotal sums one purpose only', () => {
    const rows = [
      spend('advertising', 1_200_000),
      spend('advertising', 300_000),
      spend('travel', 50_000),
    ];
    expect(spendPurposeTotal('advertising', rows, CTX)).toEqual({
      template: 'money.spend_purpose_total',
      values: { purpose: 'advertising', amountCents: 1_500_000 },
    });
    expect(spendPurposeTotal('travel', rows, CTX)?.values.amountCents).toBe(50_000);
  });

  it('spendPurposeTotal refuses another channel', () => {
    const rows = [
      spend('advertising', 1_200_000),
      {
        channel: 'ie_support' as const,
        purpose: 'advertising' as const,
        amountNetCents: 9,
        count: 1,
      },
    ];
    expect(() => spendPurposeTotal('advertising', rows, CTX)).toThrow(RangeError);
    const others = [
      { channel: 'direct' as const, purpose: 'travel' as const, amountNetCents: 9, count: 1 },
    ];
    expect(() => spendPurposeTotal('travel', others, CTX)).toThrow(RangeError);
  });

  it('a negative purpose sum gives 0', () => {
    const rows = [spend('refunds', 10_000), spend('refunds', -25_000)];
    expect(spendPurposeTotal('refunds', rows, CTX)?.values.amountCents).toBe(0);
  });

  it('no row of the purpose gives null', () => {
    expect(spendPurposeTotal('polling', [spend('advertising', 1_000)], CTX)).toBeNull();
    expect(spendPurposeTotal('polling', [], CTX)).toBeNull();
  });

  it('a period that is not a whole year is refused', () => {
    expect(() =>
      spendPurposeTotal('travel', [spend('travel', 1_000)], { ...CTX, cycle: 2026.5 }),
    ).toThrow(RangeError);
  });

  it("the subtotal equals the purpose's OwnSpending line cents", () => {
    const lines = [
      lineOf({ purpose: 'advertising', amountCents: 1_200_000, filerItemisedCents: 1_250_000 }),
      lineOf({ purpose: 'travel', amountCents: 50_000, filerItemisedCents: 1_250_000 }),
      lineOf({
        filerId: 'C99999812',
        purpose: 'advertising',
        amountCents: 300_000,
        filerItemisedCents: 300_000,
        sourceUrl: URL_B,
      }),
    ];
    const own = ownSpendingLines(lines, CTX);
    const rows = lines.map((l) => spend(l.purpose, l.amountCents, l.count));
    for (const purpose of ['advertising', 'travel'] as const) {
      const sent = own?.lines.find((l) => l.purpose === purpose)?.cents;
      expect(spendPurposeTotal(purpose, rows, CTX)?.values.amountCents).toBe(sent);
    }
    expect(own?.lines.find((l) => l.purpose === 'advertising')?.cents).toBe(1_500_000);
  });
});

describe('ownSpendingLines', () => {
  it('no spending line gives null', () => {
    expect(ownSpendingLines([], CTX)).toBeNull();
  });

  it('lines are ordered by cents with not_categorised last', () => {
    const own = ownSpendingLines(
      [
        lineOf({ purpose: 'not_categorised', basis: 'none', amountCents: 900_000 }),
        lineOf({ purpose: 'travel', amountCents: 20_000, count: 3 }),
        lineOf({ purpose: 'polling', amountCents: 400_000 }),
        lineOf({ purpose: 'administrative', amountCents: 400_000 }),
        lineOf({ purpose: 'events', amountCents: 0, count: 2 }),
        lineOf({ purpose: 'fundraising', basis: 'purpose_map', amountCents: 10_000, count: 1 }),
      ].map((l) => ({ ...l, filerItemisedCents: 1_730_000, secondSourceCents: 1_730_000 })),
      CTX,
    );
    expect(own?.lines.map((l) => l.purpose)).toEqual([
      'administrative',
      'polling',
      'travel',
      'fundraising',
      'not_categorised',
    ]);
    expect(own?.lines[2]?.line).toEqual({
      template: 'money.own_spending_line',
      values: { purpose: 'travel', cents: 20_000, count: 3 },
    });
    expect(own?.lines[3]?.line.template).toBe('money.own_spending_line_mapped');
    expect(own?.lines[4]?.basis).toBe('none');
    expect(own?.heading).toEqual({
      template: 'money.own_spending_heading',
      values: { name: 'Fixture Person', cycle: 2026, totalCents: 1_730_000 },
    });
    expect(own === null ? null : OwnSpendingSchema.parse(own)).toEqual(own);
  });

  it('a summary above the itemised total gives the not-itemised line', () => {
    const own = ownSpendingLines(
      [lineOf({ amountCents: 800_000, filerItemisedCents: 800_000, secondSourceCents: 1_000_000 })],
      CTX,
    );
    expect(own?.agreement).toBe('agrees');
    expect(own?.notItemised).toEqual({
      template: 'money.own_spending_not_itemised',
      values: { cents: 200_000 },
    });
    expect(own?.conflict).toBeNull();
  });

  it('one conflicting filer makes the period conflict', () => {
    const own = ownSpendingLines(
      [
        lineOf({ amountCents: 500_000, filerItemisedCents: 500_000, secondSourceCents: 600_000 }),
        lineOf({
          filerId: 'C99999812',
          amountCents: 300_000,
          filerItemisedCents: 300_000,
          secondSourceCents: 200_000,
          totalsAgreement: 'conflict',
          sourceUrl: URL_B,
        }),
      ],
      CTX,
    );
    expect(own?.agreement).toBe('conflict');
    expect(own?.totalCents).toBe(800_000);
    expect(own?.secondSourceCents).toBe(800_000);
    // The conflict line sets the conflicting filer's figures against each other only.
    expect(own?.conflict).toEqual({
      template: 'money.own_spending_conflict',
      values: { totalCents: 300_000, secondSourceCents: 200_000 },
    });
    expect(own?.notItemised).toBeNull();
    expect(own?.links.map((l) => l.url)).toEqual([URL_A, URL_B]);
    expect(own?.links[0]).toEqual({
      label: { template: 'money.link_own_spending', values: {} },
      url: URL_A,
      host: 'www.fec.gov',
    });
  });

  it('a filer with no summary makes the sum null and the period no_second_source', () => {
    const own = ownSpendingLines(
      [
        lineOf({}),
        lineOf({
          filerId: 'C99999812',
          secondSourceCents: null,
          totalsAgreement: 'no_second_source',
          sourceUrl: URL_B,
        }),
      ],
      CTX,
    );
    expect(own?.agreement).toBe('no_second_source');
    expect(own?.secondSourceCents).toBeNull();
    expect(own?.notItemised).toBeNull();
    expect(own?.totalCents).toBe(200_000);
  });

  it('through is the latest date of any line', () => {
    const own = ownSpendingLines(
      [lineOf({ through: '2026-03-31' }), lineOf({ purpose: 'travel', through: '2026-06-30' })],
      CTX,
    );
    expect(own?.through).toBe('2026-06-30');
    expect(ownSpendingLines([lineOf({ through: null })], CTX)?.through).toBeNull();
  });

  it('a link that is not https is left out', () => {
    const own = ownSpendingLines([lineOf({ sourceUrl: 'http://www.fec.gov/x' })], CTX);
    expect(own?.links).toEqual([]);
  });
});

describe('the spending vocabulary and the spending rule', () => {
  it('the twelve FEC categories map to the first twelve purposes in code order', () => {
    expect(Object.keys(FEC_SPENDING_CATEGORIES)).toEqual(
      Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(3, '0')),
    );
    expect(Object.values(FEC_SPENDING_CATEGORIES)).toEqual(SPENDING_PURPOSES.slice(0, 12));
    expect(SPENDING_PURPOSES.at(-1)).toBe('not_categorised');
  });

  it('itemised spending above the summary by more than 0.1% is a conflict, below it never', () => {
    expect(spendingAgreement(1_001_000, 1_000_000)).toBe('agrees');
    expect(spendingAgreement(1_001_001, 1_000_000)).toBe('conflict');
    expect(spendingAgreement(500_000, 1_000_000)).toBe('agrees');
    expect(spendingAgreement(0, 0)).toBe('agrees');
    expect(spendingAgreement(1, 0)).toBe('conflict');
    expect(spendingAgreement(1_000, null)).toBe('no_second_source');
    expect(() => spendingAgreement(1.5, 1)).toThrow(RangeError);
  });

  it('the own spending templates carry codes, not phrases', () => {
    expect(TEMPLATE_VALUES['money.own_spending_line']).toEqual(['purpose', 'cents', 'count']);
    expect(TEMPLATE_VALUES['money.spend_purpose_total']).toEqual(['purpose', 'amountCents']);
  });
});

describe('no sum beside the organisations is what fewer than five people were paid', () => {
  const filer = { filerItemisedCents: 1_000_003, secondSourceCents: 1_000_003 };
  const few = lineOf({
    ...filer,
    purpose: 'travel',
    amountCents: 60_701,
    count: 3,
    organisationCents: 50_000,
    people: 'few',
  });
  const staff = lineOf({
    ...filer,
    purpose: 'administrative',
    amountCents: 700_002,
    count: 40,
    organisationCents: 100_000,
    people: 'five_or_more',
  });
  const events = lineOf({
    ...filer,
    purpose: 'events',
    amountCents: 90_000,
    count: 9,
    organisationCents: 20_000,
    people: 'five_or_more',
  });
  const mail = lineOf({
    ...filer,
    purpose: 'materials',
    amountCents: 149_300,
    count: 2,
    organisationCents: 149_300,
  });

  it('joins the purpose with the smallest one that paid five people', () => {
    const own = ownSpendingLines([few, staff, events, mail], CTX);
    expect(OwnSpendingSchema.parse(own)).toEqual(own);
    expect(own?.lines.map((l) => l.purpose)).toEqual(['administrative', 'materials']);
    expect(own?.joined).toEqual({
      purposes: ['events', 'travel'],
      cents: 150_701,
      count: 12,
      line: { template: 'money.own_spending_joined', values: { cents: 150_701, count: 12 } },
    });
    expect(own?.totalCents).toBe(1_000_003);
  });

  it('joins every such purpose, not one alone', () => {
    const other = { ...few, purpose: 'polling' as const, amountCents: 1_000, organisationCents: 0 };
    expect(ownSpendingLines([few, other, staff], CTX)?.joined?.purposes).toEqual([
      'administrative',
      'travel',
      'polling',
    ]);
  });

  it('gives nothing, the total included, where no purpose paid five people', () => {
    expect(ownSpendingLines([few, mail], CTX)).toBeNull();
  });

  it('a purpose whose second filer paid five people stands alone', () => {
    const own = ownSpendingLines(
      [few, { ...events, purpose: 'travel', filerId: 'C99999812' }],
      CTX,
    );
    expect(own?.joined).toBeNull();
    expect(own?.lines.map((l) => [l.purpose, l.cents])).toEqual([['travel', 150_701]]);
  });

  it('a line that is all organisations hides nobody', () => {
    const own = ownSpendingLines([{ ...few, organisationCents: 60_701 }, mail], CTX);
    expect(own?.joined).toBeNull();
    expect(own?.lines).toHaveLength(2);
  });

  it('says the conflict of one filer of the whole period where its own sum may not stand', () => {
    const own = (over: Partial<OwnSpendingLineInput>, second: number | null) =>
      ownSpendingLines(
        [
          {
            ...few,
            totalsAgreement: 'conflict',
            filerItemisedCents: 60_701,
            secondSourceCents: 10_000,
          },
          {
            ...staff,
            filerId: 'C99999812',
            filerItemisedCents: 700_002,
            secondSourceCents: second,
            ...over,
          },
        ],
        CTX,
      );
    const whole = own({}, 700_002);
    expect(whole?.agreement).toBe('conflict');
    expect(whole?.conflict?.values).toEqual({ totalCents: 760_703, secondSourceCents: 710_002 });
    // The other filer's summary holds more than its entries, so the period's two sums agree.
    const covered = own({}, 900_000);
    expect(covered).toMatchObject({ agreement: 'agrees', conflict: null });
    expect(covered?.notItemised?.values.cents).toBe(149_297);
    const unknown = own({ totalsAgreement: 'no_second_source' }, null);
    expect(unknown).toMatchObject({
      agreement: 'no_second_source',
      secondSourceCents: null,
      conflict: null,
    });
    // Each side covers five people: the line is of the conflicting filer alone.
    const apart = ownSpendingLines(
      [
        {
          ...staff,
          totalsAgreement: 'conflict',
          filerItemisedCents: 700_002,
          secondSourceCents: 10,
        },
        { ...events, filerId: 'C99999812', filerItemisedCents: 90_000, secondSourceCents: 90_000 },
      ],
      CTX,
    );
    expect(apart?.conflict?.values).toEqual({ totalCents: 700_002, secondSourceCents: 10 });
  });
});

describe("money moved to the person's own other committees", () => {
  it('is in no purpose and not in the total, and the rest not itemised is as filed', () => {
    const filer = { filerItemisedCents: 2_100_000, secondSourceCents: 2_150_000 };
    const own = ownSpendingLines(
      [
        lineOf({
          ...filer,
          purpose: 'transfers',
          amountCents: 1_900_000,
          count: 4,
          movedCents: 1_900_000,
          movedCount: 4,
        }),
        lineOf({
          ...filer,
          purpose: 'donations',
          amountCents: 200_000,
          count: 5,
          movedCents: 50_000,
          movedCount: 1,
        }),
      ],
      CTX,
    );
    expect(own?.totalCents).toBe(150_000);
    expect(own?.heading.values.totalCents).toBe(150_000);
    expect(own?.lines.map((l) => [l.purpose, l.cents, l.count])).toEqual([
      ['donations', 150_000, 4],
    ]);
    expect(own?.notItemised?.values.cents).toBe(50_000);
  });
});
