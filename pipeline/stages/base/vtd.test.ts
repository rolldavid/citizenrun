import { Readable } from 'node:stream';
import { BDistrictSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { geomHash, multiPolygonToWkb, toHex } from '../../lib/wkb.ts';
import { scriptedRun } from '../../sources/dataset.fixtures.ts';
import type { VtdFeature } from '../../sources/tiger-vtd.ts';
import {
  VtdJoinError,
  allActualCounties,
  vtdDistrictKey,
  vtdDistrictName,
  vtdDistricts,
  vtdName20,
} from './vtd.ts';

const PL_URL = 'https://www2.census.gov/fixture/pl94171/zz2020.pl.zip';

function square(x: number, y: number): string {
  return toHex(
    multiPolygonToWkb([
      [
        [
          [x, y],
          [x + 1, y],
          [x + 1, y + 1],
          [x, y + 1],
          [x, y],
        ],
      ],
    ]),
  );
}

function vtd(
  geoid20: string,
  name20: string,
  actual: boolean,
  wkb: string | null = square(0, 0),
): VtdFeature {
  return { geoid20, name20, actual, countyGeoid: geoid20.slice(0, 5), wkb };
}

/** Four made-up voting districts of the fixture state: county 99001 all actual, 99003 not. */
const VTDS: VtdFeature[] = [
  vtd('99003000001', 'Fixture 1', true, square(0, 1)),
  vtd('99001000002', 'Fixture 1', true, square(1, 0)),
  vtd('99001000001', 'Fixture North', true, square(0, 0)),
  vtd('99003ZZZZZZ', 'Voting Districts not defined', false, square(1, 1)),
];

const ASSIGNMENT = new Map([
  ['990010001001000', '99001000001'],
  ['990010001001001', '99001000001'],
  ['990010001002000', '99001000002'],
  ['990030001001000', '99003000001'],
  ['990030001001001', '99003ZZZZZZ'],
]);

const BLOCKS = [
  { geoid: '990010001001000', p1: 10, p3: 8 },
  { geoid: '990010001001001', p1: 20, p3: 15 },
  { geoid: '990010001002000', p1: 40, p3: 30 },
  { geoid: '990030001001000', p1: 80, p3: 60 },
  { geoid: '990030001001001', p1: 5, p3: 5 },
];

function run(
  input: Partial<{
    vtds: VtdFeature[];
    assignment: Map<string, string>;
    blocks: { geoid: string; p1: number; p3: number }[];
  }> = {},
) {
  const { ctx } = scriptedRun(() => undefined);
  return vtdDistricts(ctx, 'ZZ', {
    vtds: input.vtds ?? VTDS,
    assignment: input.assignment ?? ASSIGNMENT,
    blocks: input.blocks ?? BLOCKS,
    plFileUrl: PL_URL,
  });
}

describe('vtdDistricts', () => {
  it('names carry the 2020 map', async () => {
    const { districts } = await run();
    expect(districts.map((row) => [row.source_key, row.name])).toEqual([
      ['tiger:vtd:99001000001', 'Precinct Fixture North (2020 map)'],
      ['tiger:vtd:99001000002', 'Precinct Fixture 1 (2020 map)'],
      ['tiger:vtd:99003000001', 'Precinct Fixture 1 (2020 map)'],
    ]);
    expect(vtdDistrictName('12-A')).toBe('Precinct 12-A (2020 map)');
    expect(vtdName20(vtdDistrictName('Fixture 1'))).toBe('Fixture 1');
    expect(vtdName20('Fixture 1')).toBeNull();
  });

  it('writes only actual districts, exact and special on the state, with their own hash', async () => {
    const { districts, geometryInputs, counters, invalid } = await run();
    for (const row of districts) {
      expect(BDistrictSchema.parse(row)).toEqual(row);
      expect(row).toMatchObject({
        jurisdiction_key: 'state:ZZ',
        level: 'special',
        geometry_quality: 'exact',
        lean: null,
        lean_basis: null,
      });
    }
    expect(districts.map((row) => row.source_key)).not.toContain('tiger:vtd:99003ZZZZZZ');
    expect(districts[0]?.geom_hash).toBe(geomHash(multiPolygonToWkb(SQUARE_00)));
    expect(geometryInputs).toEqual([
      { key: 'tiger:vtd:99001000001', lookupWkbHex: square(0, 0) },
      { key: 'tiger:vtd:99001000002', lookupWkbHex: square(1, 0) },
      { key: 'tiger:vtd:99003000001', lookupWkbHex: square(0, 1) },
    ]);
    expect(counters).toEqual({
      'vtd:actual': 3,
      'vtd:pseudo': 1,
      'vtd:counties_all_actual': 1,
      'vtd:invalid_code_features': 0,
      'vtd:invalid_code_blocks': 0,
      'vtd:counties_with_invalid_codes': 0,
    });
    expect(invalid).toEqual([]);
  });

  it('population sums the assigned blocks', async () => {
    const { districts } = await run();
    // By hand: 99001000001 holds blocks 1000 and 1001 (10 + 20, 8 + 15); 99001000002 block 2000;
    // 99003000001 block 1000 of county 003. The pseudo district's block counts for no district.
    expect(districts.map((row) => [row.source_key, row.population, row.population_18])).toEqual([
      ['tiger:vtd:99001000001', 30, 23],
      ['tiger:vtd:99001000002', 40, 30],
      ['tiger:vtd:99003000001', 80, 60],
    ]);
    expect(districts[0]?.field_meta['population']).toEqual({
      source_url: PL_URL,
      quote: 'blocks assigned: 2',
      confidence: 'medium',
      checked_at: '2026-11-26T12:00:00.000Z',
      population_source: 'pl94171-block-sum',
      population_year: 2020,
    });
    expect(districts[0]?.field_meta['population_18']).toEqual(
      districts[0]?.field_meta['population'],
    );
  });

  it('population reads blocks as they stream, and a district no block is assigned to stays not known', async () => {
    const stream = () => Readable.from(BLOCKS);
    const { ctx } = scriptedRun(() => undefined);
    const extra = vtd('99001000003', 'Fixture Empty', true, square(2, 0));
    const { districts } = await vtdDistricts(ctx, 'ZZ', {
      vtds: [...VTDS, extra],
      assignment: ASSIGNMENT,
      blocks: stream(),
      plFileUrl: PL_URL,
    });
    const empty = districts.find((row) => row.source_key === 'tiger:vtd:99001000003');
    expect(empty).toMatchObject({ population: null, population_18: null, field_meta: {} });
    expect(districts.find((row) => row.source_key === 'tiger:vtd:99001000001')?.population).toBe(
      30,
    );
  });

  it('a repeated NAME20 in two counties gives two districts with their own keys', async () => {
    const { districts } = await run();
    const named = districts.filter((row) => row.name === 'Precinct Fixture 1 (2020 map)');
    expect(named.map((row) => row.source_key)).toEqual([
      'tiger:vtd:99001000002',
      'tiger:vtd:99003000001',
    ]);
    expect(new Set(districts.map((row) => row.source_key)).size).toBe(districts.length);
    expect(vtdDistrictKey('99001000002')).toBe('tiger:vtd:99001000002');
  });

  it('an actual district with no valid shape has no row and is listed', async () => {
    const vtds = VTDS.map((row) => (row.geoid20 === '99001000002' ? { ...row, wkb: null } : row));
    const { districts, geometryInputs, counters, invalid } = await run({ vtds });
    expect(invalid).toEqual(['tiger:vtd:99001000002']);
    expect(districts.map((row) => row.source_key)).toEqual([
      'tiger:vtd:99001000001',
      'tiger:vtd:99003000001',
    ]);
    expect(geometryInputs).toHaveLength(2);
    expect(counters['vtd:actual']).toBe(3);
  });

  it('files of two vintages fail the join', async () => {
    // A block assigned to a district the file lacks.
    await expect(
      run({ assignment: new Map([...ASSIGNMENT, ['990010001003000', '99001000009']]) }),
    ).rejects.toThrow(VtdJoinError);
    // A block assigned but missing from the block table.
    await expect(run({ blocks: BLOCKS.slice(1) })).rejects.toThrow(
      /1 assigned blocks are not in the block table/,
    );
    // A block of the table with no assignment is left out of every sum.
    const { districts } = await run({
      blocks: [...BLOCKS, { geoid: '990010001009000', p1: 999, p3: 999 }],
    });
    expect(districts.map((row) => row.population)).toEqual([30, 40, 80]);
  });
});

describe('allActualCounties', () => {
  it('a county with a pseudo district is not all actual', () => {
    expect([...allActualCounties(VTDS)]).toEqual(['99001']);
    expect([
      ...allActualCounties([
        vtd('99005000001', 'Fixture A', false),
        vtd('99005000002', 'Fixture B', true),
        vtd('99007000001', 'Fixture C', true),
      ]),
    ]).toEqual(['99007']);
    expect(allActualCounties([]).size).toBe(0);
  });
});

const SQUARE_00 = [
  [
    [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
      [0, 0],
    ],
  ],
] as const;
