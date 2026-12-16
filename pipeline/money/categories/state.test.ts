// PIPE-money-categories, the state pass (D-946): a person window's cells, the breakdown rows they
// publish under the five rule, and the scope's split by method. Every row here is a made-up total.
import { BMoneyCategoryBreakdownSchema, CategorySplitSchema } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import { loadCategoryFiles } from '../../lib/data-files-categories.ts';
import { DONOR_PROMPT_VERSION } from '@citizenrun/ai';
import { NO_FETCHER } from '../../lib/runner.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { donorCategoryIndex, withReviewedCategories } from '../state/rows.ts';
import type { ClassifiedRow } from '../state/rows.ts';
import { CATEGORY_CACHE_KEY, addToCategoryCache, categoryInputHash } from './cache.ts';
import {
  committeeCentsOf,
  openLookupClassifier,
  schemeIndex,
  stateBreakdownRows,
  stateCategorySplit,
  stateCells,
} from './state.ts';
import type { SchemeIndex, StateBreakdownInput, StateCellRow } from './state.ts';

const SCHEME: SchemeIndex = new Map([
  ['naics-52', { sort: 200, kind: 'industry' as const }],
  ['naics-54', { sort: 300, kind: 'industry' as const }],
  ['naics-62', { sort: 400, kind: 'industry' as const }],
  ['ig-labor', { sort: 900, kind: 'interest_group' as const }],
  ['st-retired', { sort: 1000, kind: 'status' as const }],
]);

function individual(
  amountCents: number,
  industryKey: string | null,
  contributorsCapped: number | null,
): StateCellRow {
  return { amountCents, industryKey, contributorsCapped, category: 'individual' };
}

function organisation(amountCents: number, industryKey: string | null): StateCellRow {
  return { amountCents, industryKey, contributorsCapped: null, category: 'organisation' };
}

function input(cells: ReturnType<typeof stateCells>): StateBreakdownInput {
  return {
    scope: 'ZZ',
    cycle: 2026,
    personKey: 'openstates:ocd-person/zz-fixture-0001',
    cells,
    schemeVersion: '2026-12',
    sourceUrl: {
      individuals: 'https://fixture.example/report/1',
      committees: 'https://fixture.example/report/2',
    },
    checkedAt: '2026-06-01T12:00:00.000Z',
  };
}

describe('stateCells', () => {
  it('bounds come from the largest single filer sum', () => {
    // Two filers' totals of one category: three and four contributors, never seven.
    const cells = stateCells(
      [
        individual(30_000, 'naics-54', 3),
        individual(40_000, 'naics-54', 4),
        individual(90_000, 'naics-52', 5),
      ],
      SCHEME,
    );
    expect(cells.individuals).toEqual({
      kind: 'cells',
      cells: {
        subjectBound: 5,
        cells: [
          { code: 'naics-52', sort: 200, cents: 90_000, bound: 5 },
          { code: 'naics-54', sort: 300, cents: 70_000, bound: 4 },
        ],
        notClassified: { cents: 0, bound: 0 },
        baseCents: 160_000,
      },
    });
    const [row] = stateBreakdownRows(input(cells));
    // naics-54 rests on fewer than five: it joins the smaller categories, which then take naics-52
    // (the five rule's step 3), so no category is shown on its own.
    expect(row).toMatchObject({ withheld: null, lines: [], smaller_cents: 160_000 });
  });

  it('organisation money below the row floor still counts in the base', () => {
    // $500 and $250: each below the $1,000 row floor, so no receipt row names them.
    const cells = stateCells(
      [organisation(50_000, 'ig-labor'), organisation(25_000, null), individual(10_000, null, 5)],
      SCHEME,
    );
    expect(cells.committees).toEqual({
      subjectBound: 5,
      cells: [{ code: 'ig-labor', sort: 900, cents: 50_000, bound: 5 }],
      notClassified: { cents: 25_000, bound: 5 },
      baseCents: 75_000,
    });
    const committees = stateBreakdownRows(input(cells)).find((r) => r.givers === 'committees');
    expect(committees).toMatchObject({
      base_cents: 75_000,
      lines: [{ code: 'ig-labor', cents: 50_000 }],
      not_classified_cents: 25_000,
      agreement: 'no_second_source',
      second_source_cents: null,
    });
    expect(cells.committeeCents).toEqual({ review: 50_000, none: 25_000 });
  });

  it('an unreviewed organisation is not classified', () => {
    const base: Omit<ClassifiedRow, 'organisationName' | 'industryKey'> = {
      filerId: 'ZZ-F-1',
      reportId: 'ZZ-R-1',
      date: '2026-01-01',
      amountCents: 200_000,
      contributorClass: 'ORG',
      contributorsCapped: null,
      category: 'organisation',
    };
    const rows: ClassifiedRow[] = [
      // The classifier proposes a code; with no reviewed donor it is only a proposal (R3).
      { ...base, organisationName: 'Fixture Clinic Group', industryKey: 'naics-62' },
      { ...base, organisationName: 'Fixture Labor Council', industryKey: 'naics-54' },
    ];
    const reviewed = withReviewedCategories(
      rows,
      donorCategoryIndex({
        state: 'ZZ',
        reviewedOn: '2026-02-01',
        sha256: '0'.repeat(64),
        donors: [
          {
            key: 'state:ZZ:fixture-labor-council',
            name: 'Fixture Labor Council',
            spellings: ['Fixture Labor Council'],
            decidedOn: '2026-02-01',
            category: 'ig-labor',
          },
        ],
      }),
    );
    expect(reviewed.map((row) => row.industryKey)).toEqual([null, 'ig-labor']);
    const cells = stateCells(reviewed, SCHEME);
    expect(cells.committees).toMatchObject({
      cells: [{ code: 'ig-labor', cents: 200_000 }],
      notClassified: { cents: 200_000 },
    });
  });

  it('a source with no count withholds individuals with no_count', () => {
    const cells = stateCells(
      [individual(50_000, 'naics-54', null), individual(20_000, null, null)],
      SCHEME,
    );
    expect(cells.individuals).toEqual({ kind: 'no_count' });
    const [row] = stateBreakdownRows(input(cells));
    expect(row).toMatchObject({
      givers: 'individuals',
      withheld: 'no_count',
      base_cents: null,
      lines: [],
      smaller_cents: null,
      not_classified_cents: null,
    });
    expect(BMoneyCategoryBreakdownSchema.safeParse(row).success).toBe(true);
  });

  it('a total with a count gives a lower bound though another source row has none', () => {
    const cells = stateCells(
      [individual(50_000, 'naics-54', 5), individual(20_000, 'naics-54', null)],
      SCHEME,
    );
    expect(cells.individuals).toMatchObject({
      kind: 'cells',
      cells: { subjectBound: 5, cells: [{ code: 'naics-54', cents: 70_000, bound: 5 }] },
    });
  });

  it("the candidate's own money is in neither breakdown, and a code outside the scheme is not classified", () => {
    const cells = stateCells(
      [
        { amountCents: 500_000, industryKey: null, contributorsCapped: 1, category: 'self' },
        individual(60_000, 'naics-54', 5),
        individual(40_000, 'naics-99', 5),
      ],
      SCHEME,
    );
    expect(cells.unknownCodes).toBe(1);
    expect(cells.committees).toBeNull();
    expect(cells.individuals).toMatchObject({
      kind: 'cells',
      cells: { baseCents: 100_000, notClassified: { cents: 40_000, bound: 5 } },
    });
  });

  it('a status is never an organisation category', () => {
    const cells = stateCells([organisation(10_000, 'st-retired')], SCHEME);
    expect(cells.committees).toMatchObject({ cells: [], notClassified: { cents: 10_000 } });
    expect(committeeCentsOf([organisation(10_000, 'st-retired')], SCHEME)).toEqual({
      review: 0,
      none: 10_000,
    });
  });

  it('cells summing below zero give no row', () => {
    const cells = stateCells([individual(-5_000, 'naics-54', 5), organisation(-1, null)], SCHEME);
    expect(cells.individuals).toEqual({ kind: 'negative' });
    expect(cells.committees).toBe('negative');
    expect(stateBreakdownRows(input(cells))).toEqual([]);
  });
});

describe('stateBreakdownRows', () => {
  it('publishes lines in the scheme order, never by cents, and every row parses', () => {
    const cells = stateCells(
      [
        individual(10_000, 'naics-52', 5),
        individual(900_000, 'naics-54', 5),
        individual(500_000, 'st-retired', 5),
        individual(30_000, null, 5),
        organisation(250_000, 'ig-labor'),
      ],
      SCHEME,
    );
    const rows = stateBreakdownRows(input(cells));
    expect(rows.map((row) => row.source_key)).toEqual([
      'cat|ZZ|2026|person|openstates:ocd-person/zz-fixture-0001|individuals',
      'cat|ZZ|2026|person|openstates:ocd-person/zz-fixture-0001|committees',
    ]);
    expect(rows[0]?.lines).toEqual([
      { code: 'naics-52', cents: 10_000 },
      { code: 'naics-54', cents: 900_000 },
      { code: 'st-retired', cents: 500_000 },
    ]);
    expect(rows[0]?.base_cents).toBe(1_440_000);
    expect(rows[0]?.not_classified_cents).toBe(30_000);
    for (const row of rows) {
      expect(BMoneyCategoryBreakdownSchema.safeParse(row).success, row.source_key).toBe(true);
      expect(JSON.stringify(row)).not.toMatch(/contributor|employer|occupation/u);
    }
  });

  it('a person below five contributors is withheld with no amount', () => {
    const cells = stateCells([individual(80_000, 'naics-54', 4)], SCHEME);
    const [row] = stateBreakdownRows(input(cells));
    expect(row).toMatchObject({ withheld: 'few_contributors', base_cents: null, lines: [] });
  });
});

describe('stateCategorySplit', () => {
  it('gives each method its share of the base, per cycle and giver kind', () => {
    const split = stateCategorySplit([
      {
        cycle: 2026,
        individuals: { rule: 6_000, model: 1_000, none: 3_000 },
        committees: { review: 1, none: 2 },
      },
      {
        cycle: 2024,
        individuals: { rule: 0, model: 0, none: 0 },
        committees: { review: 5, none: 0 },
      },
    ]);
    expect(split).toEqual([
      {
        cycle: 2024,
        givers: 'committees',
        rule_bp: 0,
        model_bp: 0,
        review_bp: 10_000,
        filed_code_bp: 0,
        not_classified_bp: 0,
      },
      {
        cycle: 2026,
        givers: 'individuals',
        rule_bp: 6_000,
        model_bp: 1_000,
        review_bp: 0,
        filed_code_bp: 0,
        not_classified_bp: 3_000,
      },
      {
        cycle: 2026,
        givers: 'committees',
        rule_bp: 0,
        model_bp: 0,
        review_bp: 3_333,
        filed_code_bp: 0,
        not_classified_bp: 6_667,
      },
    ]);
    expect(CategorySplitSchema.safeParse(split).success).toBe(true);
  });

  it('a cycle whose parts sum below zero has no entry', () => {
    expect(
      stateCategorySplit([
        {
          cycle: 2026,
          individuals: { rule: 100, model: 0, none: -200 },
          committees: { review: -1, none: 0 },
        },
      ]),
    ).toEqual([]);
  });
});

describe('openLookupClassifier', () => {
  it("proposes a cached organisation's code with the words that show it, and queues nothing", async () => {
    const files = await loadCategoryFiles();
    const bucket = createMemoryBucket();
    const code = [...schemeIndex(files)].find(([, entry]) => entry.kind === 'industry')?.[0];
    if (code === undefined) throw new Error('the scheme holds no industry');
    // A grounded model answer for the normalised name, as collect caches it.
    await addToCategoryCache(bucket, [
      {
        hash: categoryInputHash(
          files.scheme.scheme_version,
          DONOR_PROMPT_VERSION,
          'organisation',
          'FIXTURE BUILDERS GUILD',
        ),
        field: 'organisation',
        code,
        quote_start: 8,
        quote_end: 16,
        model: 'fixture-model',
        scheme_version: files.scheme.scheme_version,
        prompt_version: DONOR_PROMPT_VERSION,
        decided_on: '2026-05-01',
      },
    ]);
    const ctx = fixtureContext({
      bucket,
      fetcher: NO_FETCHER,
      now: new Date('2026-06-01T12:00:00.000Z'),
    });
    const classifier = await openLookupClassifier(ctx, files);
    expect(classifier.proposal('Fixture Builders Guild')).toEqual({ code, quote: 'BUILDERS' });
    expect(classifier.proposal('Fixture Unknown Group')).toBeNull();
    expect(
      classifier.classify(
        { kind: 'organisation', name: 'Fixture Builders Guild', connectedOrg: null },
        null,
      ).code,
    ).toBe(code);
    const keys: string[] = [];
    for await (const info of bucket.list('')) keys.push(info.key);
    expect(keys).toEqual([CATEGORY_CACHE_KEY]);
  });
});
