// PIPE-money-categories, the federal breakdowns (D-946, D-944): persons from their campaign
// committees' cells, committees from their `direct` rows, committee subjects, the scope's split and
// the checks. Every committee, person and amount is made up.
import { BMoneyCategoryBreakdownSchema, CategorySplitSchema } from '@citizenrun/shared/kinds';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import { loadCategoryFiles } from '../../lib/data-files-categories.ts';
import type { CategoryFiles } from '../../lib/data-files-categories.ts';
import {
  CAMPAIGN_A,
  CAMPAIGN_B,
  CHECKED,
  PAC_PARTY,
  PAC_SSF,
  PERSON,
  cells,
  committeeEntity,
  cycleCells,
  directRow,
  giverEntities,
  personCycle,
} from './__fixtures__/build/zz-build.fixtures.ts';
import {
  assembleBreakdowns,
  buildChecks,
  candidatePageUrl,
  cycleCheckedAt,
  donorCategoryRows,
  sumCommitteeCells,
} from './build.ts';
import type { AssembleInput } from './build.ts';
import { emptyCategoryCursor } from './partials.ts';

let files: CategoryFiles;
const sortOf = (code: string): number => {
  const found = files.scheme.categories.find((category) => category.code === code);
  if (found === undefined) throw new Error(`the scheme has no ${code}`);
  return found.sort;
};

beforeAll(async () => {
  files = await loadCategoryFiles();
});

function input(partial: Partial<AssembleInput>): AssembleInput {
  return {
    files,
    cycles: [],
    personCycles: [],
    receipts: [],
    entities: giverEntities(),
    ...partial,
  };
}

const personRow = (out: ReturnType<typeof assembleBreakdowns>, givers: string) =>
  out.breakdowns.find((row) => row.subject_kind === 'person' && row.givers === givers);

describe('the person breakdowns', () => {
  it("a person's two campaign committees sum and take the larger bound", () => {
    const law = sortOf('naics-5411');
    const finance = sortOf('naics-52');
    // Law: three contributors at A and four at B: at least four, never seven.
    const summed = sumCommitteeCells([
      cells([['naics-5411', law, 10_000, 3]], { cents: 0, bound: 0 }, 5),
      cells([['naics-5411', law, 20_000, 4]], { cents: 0, bound: 0 }, 4),
    ]);
    expect(summed?.cells).toEqual([{ code: 'naics-5411', sort: law, cents: 30_000, bound: 4 }]);
    expect(summed?.subjectBound).toBe(5);

    const out = assembleBreakdowns(
      input({
        personCycles: [personCycle({ committees: [CAMPAIGN_A, CAMPAIGN_B] })],
        cycles: [
          cycleCells(2026, {
            [CAMPAIGN_A]: cells(
              [
                ['naics-5411', law, 10_000, 3],
                ['naics-52', finance, 40_000, 5],
              ],
              { cents: 5_000, bound: 5 },
              5,
            ),
            [CAMPAIGN_B]: cells(
              [
                ['naics-5411', law, 20_000, 5],
                ['naics-52', finance, 60_000, 5],
              ],
              { cents: 0, bound: 0 },
              5,
            ),
          }),
        ],
      }),
    );
    const row = personRow(out, 'individuals');
    expect(row).toMatchObject({
      withheld: null,
      base_cents: 135_000,
      lines: [
        { code: 'naics-52', cents: 100_000 },
        { code: 'naics-5411', cents: 30_000 },
      ].sort((a, b) => sortOf(a.code) - sortOf(b.code)),
      smaller_cents: null,
      not_classified_cents: 5_000,
      source_url: candidatePageUrl('H6ZZ01001', 2026),
      checked_at: CHECKED,
    });
    expect(BMoneyCategoryBreakdownSchema.safeParse(row).success).toBe(true);
  });

  it('a person below five itemised contributors is withheld', () => {
    const out = assembleBreakdowns(
      input({
        personCycles: [personCycle({ individual_itemised_cents: 9_000 })],
        cycles: [
          cycleCells(2026, {
            [CAMPAIGN_A]: cells(
              [['naics-52', sortOf('naics-52'), 9_000, 4]],
              { cents: 0, bound: 0 },
              4,
            ),
          }),
        ],
      }),
    );
    expect(personRow(out, 'individuals')).toMatchObject({
      withheld: 'few_contributors',
      base_cents: null,
      lines: [],
      smaller_cents: null,
      not_classified_cents: null,
      agreement: 'no_second_source',
      second_source_cents: null,
    });
    // The campaign committee's own breakdown, from the same partials, is withheld too.
    expect(out.counts.withheld_few_contributors).toBe(2);
  });

  it('a 2% gap against the summary is a conflict and is kept', () => {
    const out = assembleBreakdowns(
      input({
        personCycles: [personCycle({ individual_itemised_cents: 102_000 })],
        cycles: [
          cycleCells(2026, {
            [CAMPAIGN_A]: cells([['naics-52', sortOf('naics-52'), 100_000, 5]]),
          }),
        ],
      }),
    );
    const row = personRow(out, 'individuals');
    expect(row).toMatchObject({
      agreement: 'conflict',
      base_cents: 100_000,
      second_source_cents: 102_000,
      lines: [{ code: 'naics-52', cents: 100_000 }],
    });
    expect(out.conflicts).toEqual([
      {
        source_key: row?.source_key,
        person_key: PERSON,
        cycle: 2026,
        base_cents: 100_000,
        second_source_cents: 102_000,
        difference_bp: 196,
      },
    ]);
  });

  it('a gap within 1% agrees', () => {
    const out = assembleBreakdowns(
      input({
        personCycles: [personCycle({ individual_itemised_cents: 100_500 })],
        cycles: [
          cycleCells(2026, {
            [CAMPAIGN_A]: cells([['naics-52', sortOf('naics-52'), 100_000, 5]]),
          }),
        ],
      }),
    );
    expect(personRow(out, 'individuals')).toMatchObject({
      agreement: 'agrees',
      second_source_cents: 100_500,
    });
    expect(out.conflicts).toEqual([]);
  });

  it('lines follow the scheme sort, never cents', () => {
    const retired = sortOf('st-retired');
    const farms = sortOf('naics-11');
    const health = sortOf('naics-62');
    expect(farms).toBeLessThan(health);
    expect(health).toBeLessThan(retired);
    const out = assembleBreakdowns(
      input({
        personCycles: [personCycle()],
        cycles: [
          cycleCells(2026, {
            // By cents the order would be retired, health, farms.
            [CAMPAIGN_A]: cells([
              ['st-retired', retired, 900_000, 5],
              ['naics-62', health, 500_000, 5],
              ['naics-11', farms, 1_000, 5],
            ]),
          }),
        ],
      }),
    );
    expect(personRow(out, 'individuals')?.lines.map((line) => line.code)).toEqual([
      'naics-11',
      'naics-62',
      'st-retired',
    ]);
  });

  it('a person with no partials for its committees has no individuals row', () => {
    const out = assembleBreakdowns(
      input({ personCycles: [personCycle()], cycles: [cycleCells(2026, {})] }),
    );
    expect(personRow(out, 'individuals')).toBeUndefined();
  });

  it("the committees breakdown is the person's campaign direct rows, apart from individuals", () => {
    const out = assembleBreakdowns(
      input({
        personCycles: [personCycle({ committees: [CAMPAIGN_A, CAMPAIGN_B] })],
        cycles: [
          cycleCells(2026, {
            [CAMPAIGN_A]: cells([['naics-52', sortOf('naics-52'), 100_000, 5]]),
          }),
        ],
        receipts: [
          directRow(PAC_PARTY, CAMPAIGN_A, 300_000),
          directRow(PAC_SSF, CAMPAIGN_B, 20_000),
          // Another recipient's row is not the person's.
          directRow(PAC_PARTY, 'C99999399', 7_000),
        ],
      }),
    );
    const individuals = personRow(out, 'individuals');
    const committees = personRow(out, 'committees');
    expect(individuals?.base_cents).toBe(100_000);
    expect(committees).toMatchObject({
      withheld: null,
      base_cents: 320_000,
      lines: [{ code: 'ig-party', cents: 300_000 }],
      not_classified_cents: 20_000,
      agreement: 'no_second_source',
      second_source_cents: null,
    });
    expect(BMoneyCategoryBreakdownSchema.safeParse(committees).success).toBe(true);
    expect(committees?.source_key).not.toBe(individuals?.source_key);
  });

  it('a cycle outside the loaded cycles makes no row', () => {
    const out = assembleBreakdowns(
      input({
        personCycles: [personCycle({ cycle: 2022, window_first_cycle: 2022 })],
        cycles: [
          cycleCells(2026, {
            [CAMPAIGN_A]: cells([['naics-52', sortOf('naics-52'), 100_000, 5]]),
          }),
        ],
      }),
    );
    expect(out.breakdowns.filter((row) => row.subject_kind === 'person')).toEqual([]);
  });
});

describe('the committee subjects and the split', () => {
  it("every FEC committee's own individuals breakdown comes from its partials", () => {
    const out = assembleBreakdowns(
      input({
        entities: [committeeEntity(PAC_SSF, { fec_committee_type: 'O' })],
        cycles: [
          cycleCells(2026, {
            [PAC_SSF]: cells([['naics-52', sortOf('naics-52'), 70_000, 5]], {
              cents: 30_000,
              bound: 2,
            }),
          }),
        ],
      }),
    );
    expect(out.breakdowns).toHaveLength(1);
    expect(out.breakdowns[0]).toMatchObject({
      subject_kind: 'committee',
      entity_key: `fec:${PAC_SSF}`,
      person_key: null,
      givers: 'individuals',
      base_cents: 100_000,
      // Not classified with two contributors joins the smaller group; the published line moves in.
      lines: [],
      smaller_cents: 100_000,
      smaller_includes_not_classified: true,
      source_url: `https://www.fec.gov/data/committee/${PAC_SSF}/?cycle=2026`,
    });
    expect(BMoneyCategoryBreakdownSchema.safeParse(out.breakdowns[0]).success).toBe(true);
  });

  it('the scope split gives each method its share per cycle and giver kind', () => {
    const out = assembleBreakdowns(
      input({
        cycles: [
          cycleCells(
            2026,
            {
              [CAMPAIGN_A]: cells([['naics-52', sortOf('naics-52'), 75_000, 5]], {
                cents: 25_000,
                bound: 5,
              }),
            },
            { rule: 50_000, model: 25_000, none: 25_000 },
          ),
        ],
        receipts: [
          directRow(PAC_PARTY, CAMPAIGN_A, 300_000),
          directRow(PAC_SSF, CAMPAIGN_A, 100_000),
        ],
      }),
    );
    expect(out.split).toEqual([
      {
        cycle: 2026,
        givers: 'individuals',
        rule_bp: 5_000,
        model_bp: 2_500,
        review_bp: 0,
        filed_code_bp: 0,
        not_classified_bp: 2_500,
      },
      {
        cycle: 2026,
        givers: 'committees',
        rule_bp: 0,
        model_bp: 0,
        review_bp: 0,
        filed_code_bp: 7_500,
        not_classified_bp: 2_500,
      },
    ]);
    expect(CategorySplitSchema.safeParse(out.split).success).toBe(true);
    expect(out.splitEntries[0]?.kinds_cents).toEqual({
      industry: 75_000,
      interest_group: 0,
      status: 0,
      not_classified: 25_000,
    });
  });

  it('rows come sorted by source key', () => {
    const out = assembleBreakdowns(
      input({
        personCycles: [
          personCycle({ person_key: 'bioguide:Z999902' }),
          personCycle({ person_key: 'bioguide:Z999901' }),
        ],
        cycles: [
          cycleCells(2026, {
            [CAMPAIGN_A]: cells([['naics-52', sortOf('naics-52'), 100_000, 5]]),
          }),
        ],
      }),
    );
    const keys = out.breakdowns.map((row) => row.source_key);
    expect(keys).toEqual([...keys].sort());
  });
});

describe('the scheme rows and the checks', () => {
  it('donor_categories carries every category in sort order with a concrete basis URL', async () => {
    const { rows, missingUrl } = donorCategoryRows(files, await loadSources());
    expect(missingUrl).toEqual([]);
    expect(rows.map((row) => row.code)).toEqual(
      [...files.scheme.categories].sort((a, b) => a.sort - b.sort).map((c) => c.code),
    );
    expect(rows.every((row) => row.basis_url.startsWith('https://'))).toBe(true);
    expect(rows.every((row) => row.scheme_version === files.scheme.scheme_version)).toBe(true);
  });

  it('a category whose source names no single document has no row and fails the row check', () => {
    const scheme = {
      ...files.scheme,
      categories: [
        {
          code: 'st-retired',
          kind: 'status' as const,
          name: 'Retired',
          sort: 10,
          basis: { source: 'fec-indiv', code: 'RETIRED', quote: 'Occupation means' },
        },
      ],
    };
    const result = donorCategoryRows({ scheme }, [
      {
        id: 'fec-indiv',
        url: 'https://www.fec.gov/files/bulk-downloads/<yyyy>/indiv<yy>.zip',
      } as never,
    ]);
    expect(result).toEqual({ rows: [], missingUrl: ['st-retired'] });
    const checks = buildChecks({
      files,
      missingUrl: result.missingUrl,
      output: assembleBreakdowns(input({})),
      categories: result.rows,
    });
    expect(checks.find((check) => check.name === 'row_schema')).toMatchObject({ passed: false });
  });

  it('a different rules version fails scheme_mismatch', () => {
    const checks = buildChecks({
      files: { ...files, rules: { ...files.rules, scheme_version: '2027-01' } },
      missingUrl: [],
      output: assembleBreakdowns(input({})),
      categories: [],
    });
    expect(checks.find((check) => check.name === 'scheme_mismatch')?.passed).toBe(false);
  });

  it('the newest pass time of a cycle is its checked_at', () => {
    const cursor = {
      ...emptyCategoryCursor(),
      rss: { last_file_number: 1, read_at: '2026-12-15T13:00:00.000Z' },
      indiv: {
        '2026': {
          last_modified: 'x',
          edition: '2026-12-14',
          streamed_at: '2026-12-14T07:00:00.000Z',
          file_numbers: [],
        },
      },
    };
    const now = new Date('2026-12-16T00:00:00.000Z');
    expect(cycleCheckedAt(cursor, 2026, now)).toBe('2026-12-15T13:00:00.000Z');
    expect(cycleCheckedAt(emptyCategoryCursor(), 2024, now)).toBe(now.toISOString());
  });
});
