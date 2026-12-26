import { beforeAll, describe, expect, it } from 'vitest';
import { loadCategoryFiles } from '../../lib/data-files-categories.ts';
import type { CategoryFiles } from '../../lib/data-files-categories.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  INDIV_URL_2026,
  LAST_MODIFIED,
  fixtureEmployer,
  fixtureOccupation,
  fixtureRun,
  indivText,
} from './__fixtures__/federal/zz-federal.fixtures.ts';
import type { IndivRow } from './__fixtures__/federal/zz-federal.fixtures.ts';
import {
  EMPTY_GIFT_FIGURES,
  FederalGiftFiguresAccumulator,
  GiftFiguresSchema,
  computeGiftFigures,
  giftMedianCents,
} from './gift-figures.ts';
import { runBulkPass } from './stream.ts';

const CAMPAIGN = 'C99999101';
const CAMPAIGN_B = 'C99999102';
const FILE = 1_900_101;

describe('FederalGiftFiguresAccumulator', () => {
  it('one donor giving five times returns null for all five gift figure fields', () => {
    const acc = new FederalGiftFiguresAccumulator();
    for (let i = 1; i <= 5; i += 1) {
      acc.add({
        key: CAMPAIGN,
        name: 'JANE DOE',
        zip: '98101-1234',
        amountCents: 25_000,
        date: `2026-01-0${String(i)}`,
        transactionType: '15',
      });
    }
    const result = acc.finish();
    expect(result.get(CAMPAIGN)).toEqual(EMPTY_GIFT_FIGURES);
    expect(result.get(CAMPAIGN)).toEqual({
      gift_donor_count: null,
      gift_count: null,
      gift_cents: null,
      gift_median_cents: null,
      gift_through: null,
    });
  });

  it('one person across five different ZIP codes does not pass the floor of five, while five different names do and keep (name, zip) donor count', () => {
    const acc = new FederalGiftFiguresAccumulator();
    const zips = ['98101', '98102', '98103', '98104', '98105'];
    for (let i = 0; i < zips.length; i += 1) {
      acc.add({
        key: CAMPAIGN,
        name: 'JANE DOE',
        zip: zips[i] ?? null,
        amountCents: 25_000,
        date: `2026-01-0${String(i + 1)}`,
        transactionType: '15',
      });
    }
    // Five different named people; Alice also gives from a second ZIP code.
    const diverse = [
      { name: 'ALICE ADAMS', zip: '98101', amountCents: 25_000, date: '2026-02-01' },
      { name: 'ALICE ADAMS', zip: '98109', amountCents: 35_000, date: '2026-02-02' },
      { name: 'BOB BAKER', zip: '98102', amountCents: 50_000, date: '2026-02-03' },
      { name: 'CAROL CLARK', zip: '98103', amountCents: 75_000, date: '2026-02-04' },
      { name: 'DAVID DAVIS', zip: '98104', amountCents: 100_000, date: '2026-02-05' },
      { name: 'EVE EVANS', zip: '98105', amountCents: 125_000, date: '2026-02-06' },
    ];
    for (const gift of diverse) {
      acc.add({ key: CAMPAIGN_B, transactionType: '15', ...gift });
    }
    const result = acc.finish();
    expect(result.get(CAMPAIGN)).toEqual(EMPTY_GIFT_FIGURES);
    expect(result.get(CAMPAIGN_B)).toEqual({
      gift_donor_count: 6,
      gift_count: 6,
      gift_cents: 410_000,
      gift_median_cents: 62_500,
      gift_through: '2026-02-06',
    });
  });

  it('four distinct donors giving many times still returns null for all five fields', () => {
    const acc = new FederalGiftFiguresAccumulator();
    for (let donor = 1; donor <= 4; donor += 1) {
      for (let gift = 1; gift <= 3; gift += 1) {
        acc.add({
          key: CAMPAIGN,
          name: `DONOR ${String(donor)}`,
          zip: `9810${String(donor)}`,
          amountCents: 50_000,
          date: `2026-02-0${String(gift)}`,
          transactionType: '15',
        });
      }
    }
    expect(acc.finish().get(CAMPAIGN)).toEqual(EMPTY_GIFT_FIGURES);
  });

  it('five distinct donors emits exact count, gifts, sum, median, and latest date', () => {
    const acc = new FederalGiftFiguresAccumulator();
    const gifts = [
      { name: 'ALICE ADAMS', zip: '98101', amountCents: 25_000, date: '2026-01-10' },
      { name: 'BOB BAKER', zip: '98102', amountCents: 50_000, date: '2026-02-15' },
      { name: 'CAROL CLARK', zip: '98103', amountCents: 100_000, date: '2026-03-20' },
      { name: 'DAVID DAVIS', zip: '98104', amountCents: 150_000, date: '2026-04-05' },
      { name: 'EVE EVANS', zip: '98105', amountCents: 200_000, date: '2026-05-12' },
      // Alice gives a second time with a ZIP+4 suffix; still the same distinct donor.
      { name: 'Alice  Adams', zip: '98101-9999', amountCents: 75_000, date: '2026-05-01' },
    ];
    for (const gift of gifts) {
      acc.add({ key: CAMPAIGN, transactionType: '15', ...gift });
    }
    const result = acc.finish().get(CAMPAIGN);
    // Sorted amounts: [25_000, 50_000, 75_000, 100_000, 150_000, 200_000]
    // Even count median: round half up of (75_000 + 100_000) / 2 = 87_500
    expect(result).toEqual({
      gift_donor_count: 5,
      gift_count: 6,
      gift_cents: 600_000,
      gift_median_cents: 87_500,
      gift_through: '2026-05-12',
    });
    expect(GiftFiguresSchema.parse(result)).toEqual(result);
    // No donor name, ZIP, or hash appears in the serialised snapshot.
    const json = JSON.stringify(result);
    expect(json).not.toContain('ALICE');
    expect(json).not.toContain('98101');
  });

  it('excludes memos, refunds, candidate self-contributions, intermediary rows, and superseded filings', () => {
    const acc = new FederalGiftFiguresAccumulator({
      supersededFiles: new Map([[CAMPAIGN, new Set([1001])]]),
    });
    // Five valid distinct donors.
    for (let i = 1; i <= 5; i += 1) {
      acc.add({
        key: CAMPAIGN,
        name: `VALID DONOR ${String(i)}`,
        zip: `1000${String(i)}`,
        amountCents: i * 10_000,
        date: `2026-03-0${String(i)}`,
        transactionType: '15E',
        fileNum: 1002,
      });
    }
    // Excluded rows that must not alter donor count, gift count, sum, median, or through date.
    acc.add({
      key: CAMPAIGN,
      name: 'MEMO DONOR',
      zip: '10009',
      amountCents: 999_900,
      date: '2026-12-01',
      memo: true,
      transactionType: '15',
    });
    acc.add({
      key: CAMPAIGN,
      name: 'REFUND TYPE DONOR',
      zip: '10010',
      amountCents: 50_000,
      date: '2026-12-02',
      transactionType: '22Y',
    });
    acc.add({
      key: CAMPAIGN,
      name: 'NEGATIVE AMOUNT DONOR',
      zip: '10011',
      amountCents: -25_000,
      date: '2026-12-03',
      transactionType: '15',
    });
    acc.add({
      key: CAMPAIGN,
      name: 'SELF CONTRIBUTION TYPE',
      zip: '10012',
      amountCents: 500_000,
      date: '2026-12-04',
      transactionType: '15C',
    });
    acc.add({
      key: CAMPAIGN,
      name: 'SELF FLAG DONOR',
      zip: '10013',
      amountCents: 500_000,
      date: '2026-12-05',
      isCandidateSelf: true,
      transactionType: '15',
    });
    acc.add({
      key: CAMPAIGN,
      name: 'CONDUIT OUT',
      zip: '10014',
      amountCents: 500_000,
      date: '2026-12-06',
      transactionType: '24T',
    });
    acc.add({
      key: CAMPAIGN,
      name: 'AMENDED AWAY DONOR',
      zip: '10015',
      amountCents: 500_000,
      date: '2026-12-07',
      transactionType: '15',
      fileNum: 1001,
    });
    acc.add({
      key: CAMPAIGN,
      name: '   ',
      zip: '10016',
      amountCents: 500_000,
      date: '2026-12-08',
      transactionType: '15',
    });

    expect(acc.finish().get(CAMPAIGN)).toEqual({
      gift_donor_count: 5,
      gift_count: 5,
      gift_cents: 150_000,
      gift_median_cents: 30_000,
      gift_through: '2026-03-05',
    });
  });

  it('rejects adding after finish and enforces the median <= sum / 3 check', () => {
    const acc = new FederalGiftFiguresAccumulator();
    acc.finish();
    expect(() => {
      acc.add({
        key: CAMPAIGN,
        name: 'LATE DONOR',
        zip: '98101',
        amountCents: 10_000,
        date: '2026-01-01',
      });
    }).toThrow(/already finished/);

    expect(giftMedianCents([10_000, 20_000, 30_000, 40_000, 50_000])).toBe(30_000);
    expect(giftMedianCents([10_000, 20_000, 30_000, 40_000])).toBe(25_000);
    expect(
      computeGiftFigures({
        distinctDonors: 5,
        amounts: [10_000, 20_000, 30_000, 40_000, 50_000],
        through: null,
      }),
    ).toEqual(EMPTY_GIFT_FIGURES);
    expect(
      GiftFiguresSchema.safeParse({
        gift_donor_count: 5,
        gift_count: 5,
        gift_cents: 100_000,
        gift_median_cents: 34_000,
        gift_through: '2026-05-01',
      }).success,
    ).toBe(false);
  });
});

describe('runBulkPass federal gift figures integration', () => {
  let files: CategoryFiles;

  beforeAll(async () => {
    files = await loadCategoryFiles();
  });

  function indivRow(person: number, overrides: Partial<IndivRow> = {}): IndivRow {
    return {
      cmte: CAMPAIGN,
      type: '15',
      person,
      employer: fixtureEmployer(person),
      occupation: fixtureOccupation(person),
      dollars: 100,
      fileNum: FILE,
      ...overrides,
    };
  }

  it('computes real distinct donor count above five in bulk pass and suppresses one donor with five gifts', async () => {
    const bucket = createMemoryBucket();
    const rows: IndivRow[] = [
      // Campaign A: 7 distinct donors, 8 gifts (donor 1 gives twice).
      ...[1, 2, 3, 4, 5, 6, 7].map((n) => indivRow(n, { dollars: n * 100 })),
      indivRow(1, { dollars: 200 }),
      // Campaign B: 1 donor giving 5 times -> must be suppressed (all null).
      ...[1, 2, 3, 4, 5].map(() => indivRow(9, { cmte: CAMPAIGN_B, dollars: 250 })),
    ];
    const run = await fixtureRun(bucket, {
      indiv: new Map([[INDIV_URL_2026, { text: indivText(rows), lastModified: LAST_MODIFIED }]]),
    });
    const report = await runBulkPass(run.ctx, {
      cycle: 2026,
      ifChanged: false,
      dryRun: true,
      files,
    });
    expect(report.giftFigures?.get(CAMPAIGN)).toEqual({
      gift_donor_count: 7,
      gift_count: 8,
      gift_cents: 300_000,
      gift_median_cents: 35_000,
      gift_through: '2026-09-15',
    });
    expect(report.giftFigures?.get(CAMPAIGN_B)).toEqual(EMPTY_GIFT_FIGURES);
  });
});
