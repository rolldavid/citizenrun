import { gunzipSync } from 'node:zlib';
import { publishBreakdown } from '@citizenrun/shared/funding';
import type { CategoryCells } from '@citizenrun/shared/funding';
import type { BDonorCategory, BMoneyCategoryBreakdown } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import {
  CATEGORY_GATE,
  CategoriesOutputInvalid,
  FIVE_RULE_CHECK,
  assembleCategoryRows,
  categoryGate,
  categoryInputHashes,
  encodeDonorCategories,
  fiveRuleCheck,
  fiveRuleClause,
  personCycleKey,
  readCategoriesOutput,
  withCategorySplit,
  withGiftFigures,
} from './bundle-categories.ts';
import {
  FIXTURE_CAMPAIGN,
  FIXTURE_CYCLE,
  FIXTURE_ENTITY,
  FIXTURE_ENTITY_COMMITTEE,
  FIXTURE_PERSON,
  FIXTURE_SPLIT,
  PUBLISHED_BOUNDS,
  committeeIndividuals,
  personCommittees,
  personIndividuals,
} from './bundle-categories-testing.ts';
import type { FixtureBounds } from './bundle-categories-testing.ts';
import { fixtureRows, passRows, writeStageOutput } from './bundle-testing.ts';
import { CATEGORIES_STAGE, CATEGORY_OUTPUT } from './categories/build.ts';
import { computeGiftFigures } from './categories/gift-figures.ts';
import { categoriesContext } from './categories/__fixtures__/build/zz-build.fixtures.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { StageMeta } from '../lib/runner.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';

const VERSION = '2026-12';

function category(code: string, kind: BDonorCategory['kind'], sort: number): BDonorCategory {
  return {
    code,
    kind,
    name: `Fixture category ${code}`,
    sort,
    basis_source: 'census-naics-2022',
    basis_code: String(sort),
    basis_url: 'https://www.census.gov/naics/',
    scheme_version: VERSION,
  };
}

const SCHEME: BDonorCategory[] = [
  category('naics-11', 'industry', 10),
  category('naics-23', 'industry', 50),
  category('ig-labor', 'interest_group', 260),
  category('st-retired', 'status', 350),
];

const PERSONS = new Set([personCycleKey(FIXTURE_PERSON, 'federal', FIXTURE_CYCLE)]);
const ENTITIES = new Set([FIXTURE_ENTITY]);

function gate(breakdowns: readonly unknown[], categories: readonly unknown[] = SCHEME) {
  return categoryGate({ categories, breakdowns, personCycles: PERSONS, entities: ENTITIES });
}

/** The cells the fixture's partials merge into, with the bounds given. */
function cellsOf(bounds: FixtureBounds): CategoryCells {
  return {
    subjectBound: bounds.subject,
    cells: [
      { code: 'naics-11', sort: 10, cents: 90_000, bound: bounds.agriculture },
      { code: 'naics-23', sort: 50, cents: 30_000, bound: bounds.construction },
    ],
    notClassified: { cents: 5_000, bound: bounds.notClassified },
    baseCents: 125_000,
  };
}

const PERSON_CYCLES = fixtureRows('pass', 'money_person_cycles');
const DONOR_ENTITIES = fixtureRows('pass', 'donor_entities');

async function fiveRule(rows: readonly unknown[], bounds: FixtureBounds) {
  const asked: number[] = [];
  const result = await fiveRuleCheck({
    breakdowns: rows,
    personCycles: PERSON_CYCLES,
    entities: DONOR_ENTITIES,
    cellsOf: (cycle) => {
      asked.push(cycle);
      return Promise.resolve(
        new Map([
          [FIXTURE_CAMPAIGN, cellsOf(bounds)],
          [FIXTURE_ENTITY_COMMITTEE, cellsOf(bounds)],
        ]),
      );
    },
  });
  return { result, asked };
}

describe('the fixture breakdown', () => {
  it('is what the five rule publishes from the fixture cells', () => {
    const published = publishBreakdown(cellsOf(PUBLISHED_BOUNDS));
    const row = personIndividuals(VERSION);
    expect(published).toEqual({
      withheld: null,
      baseCents: row.base_cents,
      lines: row.lines,
      smallerCents: row.smaller_cents,
      smallerIncludesNotClassified: row.smaller_includes_not_classified,
      notClassifiedCents: row.not_classified_cents,
    });
  });
});

describe('the five rule from the partials', () => {
  it('a line resting on four contributors stops the publish', async () => {
    const { result } = await fiveRule([personIndividuals(VERSION)], {
      ...PUBLISHED_BOUNDS,
      agriculture: 4,
    });
    expect(result.name).toBe(FIVE_RULE_CHECK);
    expect(result.passed).toBe(false);
    expect(result.detail).toContain(
      'money_category_breakdowns:1 a line rests on fewer than five contributors',
    );
    // The detail names a line, never a key.
    expect(result.detail).not.toContain(FIXTURE_PERSON);
  });

  it('a good build passes, reading each cycle once', async () => {
    const { result, asked } = await fiveRule(
      [personIndividuals(VERSION), personCommittees(VERSION), committeeIndividuals(VERSION)],
      PUBLISHED_BOUNDS,
    );
    expect(result).toEqual({
      name: FIVE_RULE_CHECK,
      passed: true,
      detail:
        "checked 2 federal rows from the partials; 0 state rows rest on their state run's bounds",
    });
    expect(asked).toEqual([FIXTURE_CYCLE]);
  });

  it('a committee subject is checked against its own partials', async () => {
    const { result } = await fiveRule([committeeIndividuals(VERSION)], {
      ...PUBLISHED_BOUNDS,
      subject: 4,
    });
    expect(result.passed).toBe(false);
    expect(result.detail).toContain('the subject rests on fewer than five contributors');
  });

  it('a row no partial holds stops the publish', async () => {
    const result = await fiveRuleCheck({
      breakdowns: [personIndividuals(VERSION)],
      personCycles: PERSON_CYCLES,
      entities: DONOR_ENTITIES,
      cellsOf: () => Promise.resolve(new Map()),
    });
    expect(result.passed).toBe(false);
    expect(result.detail).toContain('no partial holds the subject');
  });

  it('withheld, committees and state rows read no partials', async () => {
    const withheld = personIndividuals(VERSION, {
      withheld: 'few_contributors',
      base_cents: null,
      lines: [],
      smaller_cents: null,
      smaller_includes_not_classified: false,
      not_classified_cents: null,
    });
    const state = personIndividuals(VERSION, {
      source_key: `cat|ZZ|2025|person|${FIXTURE_PERSON}|individuals`,
      scope: 'ZZ',
      cycle: 2025,
    });
    const result = await fiveRuleCheck({
      breakdowns: [withheld, personCommittees(VERSION), state],
      personCycles: PERSON_CYCLES,
      entities: DONOR_ENTITIES,
      cellsOf: () => Promise.reject(new Error('no partial is read')),
    });
    expect(result.passed).toBe(true);
    expect(result.detail).toContain('1 state rows');
  });
});

describe('fiveRuleClause', () => {
  const row = personIndividuals(VERSION);

  it('passes the published fixture', () => {
    expect(fiveRuleClause(row, cellsOf(PUBLISHED_BOUNDS))).toBeNull();
  });

  it('refuses a subject below five', () => {
    expect(fiveRuleClause(row, cellsOf({ ...PUBLISHED_BOUNDS, subject: 4 }))).toBe(
      'the subject rests on fewer than five contributors',
    );
  });

  it('refuses smaller categories whose largest bound is below five', () => {
    expect(fiveRuleClause(row, cellsOf({ ...PUBLISHED_BOUNDS, construction: 3 }))).toBe(
      'the smaller categories rest on fewer than five contributors',
    );
  });

  it('refuses a not-classified amount shown alone on fewer than five', () => {
    const alone = personIndividuals(VERSION, {
      lines: [
        { code: 'naics-11', cents: 90_000 },
        { code: 'naics-23', cents: 30_000 },
      ],
      smaller_cents: null,
      smaller_includes_not_classified: false,
      not_classified_cents: 5_000,
    });
    expect(fiveRuleClause(alone, cellsOf(PUBLISHED_BOUNDS))).toBe(
      'not classified rests on fewer than five contributors',
    );
    expect(fiveRuleClause(alone, cellsOf({ ...PUBLISHED_BOUNDS, notClassified: 5 }))).toBeNull();
  });

  it('refuses a line whose code the partials do not hold', () => {
    const other = personIndividuals(VERSION, { lines: [{ code: 'ig-labor', cents: 90_000 }] });
    expect(fiveRuleClause(other, cellsOf(PUBLISHED_BOUNDS))).toBe(
      'a line rests on fewer than five contributors',
    );
  });
});

describe('money_gate_16, pipeline side', () => {
  const good = () => [
    committeeIndividuals(VERSION),
    personCommittees(VERSION),
    personIndividuals(VERSION),
  ];

  it('passes a good build', () => {
    expect(gate(good())).toEqual({ name: CATEGORY_GATE, passed: true, detail: 'checked 7 rows' });
  });

  it('a withheld row with lines stops it', () => {
    const withheld = personIndividuals(VERSION, {
      withheld: 'few_contributors',
      base_cents: null,
      smaller_cents: null,
      smaller_includes_not_classified: false,
    });
    const result = gate([withheld]);
    expect(result.passed).toBe(false);
    expect(result.detail).toBe('1 failing of 5: money_category_breakdowns:1 row does not parse');
  });

  const cases: [string, Partial<BMoneyCategoryBreakdown>, string][] = [
    [
      'a source_key that is not its fields',
      { source_key: `cat|federal|2024|person|${FIXTURE_PERSON}|individuals` },
      'source_key is not categoryBreakdownKey of the row',
    ],
    [
      'a line code outside the scheme',
      { lines: [{ code: 'naics-99', cents: 90_000 }] },
      'a line code is not a donor category of the bundle',
    ],
    [
      'lines out of sort order',
      {
        lines: [
          { code: 'naics-23', cents: 45_000 },
          { code: 'naics-11', cents: 45_000 },
        ],
      },
      'lines are not in sort order, each code once',
    ],
    [
      'a sum that misses base_cents',
      { base_cents: 125_001 },
      'lines, smaller and not classified do not sum to base_cents',
    ],
    [
      'an agreement that is not agreementOf',
      { agreement: 'agrees', second_source_cents: 200_000 },
      'agreement is not what base_cents and second_source_cents give',
    ],
    [
      'another scheme version',
      { scheme_version: '2025-01' },
      'scheme_version is not the one version of the donor categories',
    ],
    [
      'a person with no person cycle in the bundle',
      {
        source_key: 'cat|federal|2026|person|bioguide:Z000099|individuals',
        person_key: 'bioguide:Z000099',
      },
      'person_key names no money_person_cycles row of its scope and cycle',
    ],
  ];
  for (const [what, over, clause] of cases) {
    it(`refuses ${what}`, () => {
      const result = gate([personIndividuals(VERSION, over)]);
      expect(result.passed).toBe(false);
      expect(result.detail).toBe(`1 failing of 5: money_category_breakdowns:1 ${clause}`);
    });
  }

  it('refuses a committees row with a status code', () => {
    const row = { ...personCommittees(VERSION), lines: [{ code: 'st-retired', cents: 50_000 }] };
    expect(gate([row]).detail).toContain('a committees row has a status code');
  });

  it('refuses a committee subject the bundle has no donor entity for', () => {
    const row = committeeIndividuals(VERSION);
    const result = categoryGate({
      categories: SCHEME,
      breakdowns: [row],
      personCycles: PERSONS,
      entities: new Set(),
    });
    expect(result.detail).toContain('entity_key names no donor_entities row of the bundle');
  });

  it('refuses a source_key twice', () => {
    const result = gate([personIndividuals(VERSION), personIndividuals(VERSION)]);
    expect(result.detail).toBe(
      '1 failing of 6: money_category_breakdowns:2 source_key is not unique',
    );
  });

  it('refuses a string that looks personal', () => {
    const row = personIndividuals(VERSION, {
      source_url: 'https://www.fec.gov/data/?contact=fixture@example.test',
    });
    expect(gate([row]).detail).toContain('a string field looks personal');
  });

  it('refuses categories that share a sort or state two versions', () => {
    const twice = gate([], [...SCHEME, { ...category('naics-21', 'industry', 10) }]);
    expect(twice.detail).toBe('1 failing of 5: donor_categories:5 code or sort is not unique');
    const versions = gate(good(), [
      ...SCHEME,
      { ...category('naics-21', 'industry', 20), scheme_version: '2025-01' },
    ]);
    expect(versions.passed).toBe(false);
    expect(versions.detail).toContain(
      'donor_categories:5 scheme_version differs from the first category',
    );
  });
});

describe('encodeDonorCategories', () => {
  it('writes the scheme in sort order with keys in schema order, byte-stable', () => {
    const reversed = [...SCHEME].reverse().map((row) => ({
      scheme_version: row.scheme_version,
      code: row.code,
      basis_url: row.basis_url,
      basis_code: row.basis_code,
      basis_source: row.basis_source,
      sort: row.sort,
      name: row.name,
      kind: row.kind,
    }));
    const a = encodeDonorCategories(reversed);
    const b = encodeDonorCategories(SCHEME);
    expect(Buffer.from(a.bytes).equals(Buffer.from(b.bytes))).toBe(true);
    expect(a.rows).toBe(4);
    const lines = gunzipSync(a.bytes).toString('utf8').split('\n').filter(Boolean);
    expect(lines.map((line) => (JSON.parse(line) as BDonorCategory).code)).toEqual([
      'naics-11',
      'naics-23',
      'ig-labor',
      'st-retired',
    ]);
    expect(Object.keys(JSON.parse(lines[0] ?? '{}') as object)).toEqual([
      'code',
      'kind',
      'name',
      'sort',
      'basis_source',
      'basis_code',
      'basis_url',
      'scheme_version',
    ]);
  });

  it('refuses a row that fails its schema', () => {
    expect(() => encodeDonorCategories([{ ...SCHEME[0], code: 'Not A Code' }])).toThrow(
      'a donor_categories row fails its schema: Not A Code',
    );
  });
});

describe('the federal split and the bundle inputs', () => {
  it("gives the federal scope the split of its own cycles and leaves a state's alone", () => {
    const rows = passRows();
    const state = { ...rows.money_scopes[0], source_key: 'ZZ', scope: 'ZZ' } as never;
    const split = [...FIXTURE_SPLIT, { ...FIXTURE_SPLIT[0], cycle: 2022 } as never];
    const out = withCategorySplit({ ...rows, money_scopes: [...rows.money_scopes, state] }, split);
    expect(out.money_scopes[0]?.category_split).toEqual(FIXTURE_SPLIT);
    expect(out.money_scopes[1]?.category_split).toBeUndefined();
    expect(withCategorySplit(rows, null)).toBe(rows);
    expect(
      withCategorySplit(rows, [{ ...FIXTURE_SPLIT[0], cycle: 2022 } as never]).money_scopes[0]
        ?.category_split,
    ).toBeNull();
  });

  it('names only the data files of the output as inputs', () => {
    const meta = {
      files: [
        { name: 'donor_categories', rows: 1, sha256: 'a'.repeat(64) },
        { name: 'money_category_breakdowns', rows: 1, sha256: 'b'.repeat(64) },
        { name: 'category_split.json', rows: 1, sha256: 'c'.repeat(64) },
        { name: 'gift_figures.json', rows: 1, sha256: 'e'.repeat(64) },
        { name: 'model.json', rows: 1, sha256: 'd'.repeat(64) },
      ],
    } as unknown as StageMeta;
    expect(categoryInputHashes(meta)).toEqual({
      's07-money-categories/US/donor_categories': 'a'.repeat(64),
      's07-money-categories/US/money_category_breakdowns': 'b'.repeat(64),
      's07-money-categories/US/category_split.json': 'c'.repeat(64),
      's07-money-categories/US/gift_figures.json': 'e'.repeat(64),
    });
    expect(categoryInputHashes(null)).toEqual({});
  });

  it('reads gift_figures.json from the categories stage output and joins it onto covered federal person cycles', async () => {
    const bucket = createMemoryBucket();
    const { ctx } = categoriesContext(bucket);
    const rows = passRows();
    const federalRow = rows.money_person_cycles.find(
      (row) => row.scope === 'federal' && row.coverage === 'covered',
    );
    expect(federalRow).toBeDefined();
    if (federalRow === undefined) return;

    const figures = computeGiftFigures({
      distinctDonors: 5,
      amounts: [25_000, 50_000, 75_000, 100_000, 150_000],
      through: '2026-10-15',
    });
    const meta = await writeStageOutput(bucket, CATEGORIES_STAGE, {
      donor_categories: SCHEME,
      money_category_breakdowns: [personIndividuals(VERSION)],
      'category_split.json': FIXTURE_SPLIT,
      'gift_figures.json': { [federalRow.source_key]: figures } as unknown as readonly unknown[],
    });
    const output = await readCategoriesOutput(ctx, meta);
    expect(output?.giftFigures?.get(federalRow.source_key)).toEqual(figures);

    const stateRow = {
      ...federalRow,
      source_key: 'bioguide:Z000001|WA|2026',
      scope: 'WA',
      small_donor_cents: 12_345,
    };
    const joined = withGiftFigures(
      { ...rows, money_person_cycles: [federalRow, stateRow] },
      output?.giftFigures,
    );
    expect(joined.money_person_cycles[0]).toMatchObject({
      source_key: federalRow.source_key,
      gift_donor_count: 5,
      gift_count: 5,
      gift_cents: 400_000,
      gift_median_cents: 75_000,
      gift_through: '2026-10-15',
      small_donor_cents: null,
    });
    expect(joined.money_person_cycles[1]).toEqual(stateRow);

    // Tampering with gift_figures.json fails SHA-256 verification.
    await bucket.putBytes(
      bucketKeys.stageOut(CATEGORIES_STAGE, 'US', CATEGORY_OUTPUT.giftFigures),
      Buffer.from('{}', 'utf8'),
      'application/json',
    );
    await expect(readCategoriesOutput(ctx, meta)).rejects.toBeInstanceOf(CategoriesOutputInvalid);
  });
});

describe('assembleCategoryRows', () => {
  const base = {
    stateBreakdowns: [] as Record<string, unknown>[],
    previousListed: false,
    schemeRows: () => SCHEME,
    builtPersonCycles: PERSONS,
    finalPersonCycles: PERSONS,
  };

  it('lists nothing with no output, no state breakdowns and no earlier file', () => {
    expect(assembleCategoryRows({ ...base, output: null })).toEqual({ rows: null, leftOut: 0 });
  });

  it("lists the repository's scheme for a state's breakdowns when no output exists", () => {
    const state = personIndividuals(VERSION, {
      source_key: `cat|ZZ|2025|person|${FIXTURE_PERSON}|individuals`,
      scope: 'ZZ',
      cycle: 2025,
    });
    const out = assembleCategoryRows({ ...base, output: null, stateBreakdowns: [state] });
    expect(out.rows?.donor_categories.map((row) => row['code'])).toEqual(
      SCHEME.map((row) => row.code),
    );
    expect(out.rows?.money_category_breakdowns).toEqual([state]);
  });

  it('leaves out a person row whose person cycle an override withdrew, in source_key order', () => {
    const rows = [
      personIndividuals(VERSION),
      committeeIndividuals(VERSION),
      personCommittees(VERSION),
    ];
    const output = {
      meta: {} as StageMeta,
      categories: SCHEME,
      breakdowns: rows,
      split: null,
      reports: [],
    };
    const kept = assembleCategoryRows({ ...base, output });
    expect(kept.leftOut).toBe(0);
    expect(kept.rows?.money_category_breakdowns.map((row) => row['source_key'])).toEqual(
      [...rows].map((row) => row.source_key).sort(),
    );
    const withdrawn = assembleCategoryRows({ ...base, output, finalPersonCycles: new Set() });
    expect(withdrawn.leftOut).toBe(2);
    expect(withdrawn.rows?.money_category_breakdowns).toEqual([committeeIndividuals(VERSION)]);
  });
});
