// A hand-made fixture of the lean roll-up in the fixture state ZZ (FIPS 99): squares in degrees
// with the corner (-100.00, 40.00) as origin and 0.01 degree units, laid out so the leans equal the
// rows L1 and L2 of L-lean-combine. Nothing here is real data.
import { multiPolygonToWkb, toHex } from '../../lib/wkb.ts';
import type { Margins } from '../../sources/medsl-county.ts';
import type { VestPrecinct } from '../../sources/vest.ts';
import type { BlockInput } from '../../stages/s11-lean-inputs.ts';
import type { SqlDistrict } from '../../stages/s11-lean-sql.ts';

const ORIGIN_LNG = -100;
const ORIGIN_LAT = 40;
const UNIT = 0.01;

/** The square [x0, x1] x [y0, y1] in fixture units as hex WKB. */
export function square(x0: number, x1: number, y0 = 0, y1 = 1): string {
  const lng = (x: number) => ORIGIN_LNG + x * UNIT;
  const lat = (y: number) => ORIGIN_LAT + y * UNIT;
  return toHex(
    multiPolygonToWkb([
      [
        [
          [lng(x0), lat(y0)],
          [lng(x1), lat(y0)],
          [lng(x1), lat(y1)],
          [lng(x0), lat(y1)],
          [lng(x0), lat(y0)],
        ],
      ],
    ]),
  );
}

/** A block over [x0, x1] x [0, 1] with its internal point at the square's centre. */
function block(geoid: string, x0: number, x1: number, p1: number, p3: number): BlockInput {
  return {
    geoid,
    p1,
    p3,
    lng: ORIGIN_LNG + ((x0 + x1) / 2) * UNIT,
    lat: ORIGIN_LAT + 0.5 * UNIT,
    wkbHex: square(x0, x1),
  };
}

export const FIXTURE_BLOCKS: readonly BlockInput[] = [
  block('990010001001001', 0, 1, 1000, 800),
  block('990030001001002', 1, 2, 200, 150),
  block('990050001001003', 2, 3, 100, 50),
  block('990030001001004', 3, 4, 100, 100),
];

/** A fifth block with no population, which only precinct PZ covers. */
export const FIXTURE_EMPTY_BLOCK: BlockInput = block('990030001001005', 4, 5, 0, 0);

export const FIXTURE_PRECINCTS: readonly VestPrecinct[] = [
  { pid: 'PA', dem: 6000, rep: 4000, wkbHex: square(0, 1.2) },
  { pid: 'PB', dem: 4500, rep: 5500, wkbHex: square(1.2, 4) },
];

/** A precinct whose only block has no voting-age population. */
export const FIXTURE_PRECINCT_PZ: VestPrecinct = {
  pid: 'PZ',
  dem: 300,
  rep: 100,
  wkbHex: square(4, 5),
};

/** A precinct far from every block. */
export const FIXTURE_PRECINCT_PX: VestPrecinct = {
  pid: 'PX',
  dem: 7,
  rep: 3,
  wkbHex: square(10, 11),
};

export const FIXTURE_DISTRICTS: readonly SqlDistrict[] = [
  { key: 'tiger:sldu:99001', method: 'point', code: '', wkbHex: square(0, 1.1) },
  { key: 'tiger:sldu:99002', method: 'point', code: '', wkbHex: square(1.1, 4) },
];

/** The county margins as the county returns' reader would give them from the fixture's rows. */
export const FIXTURE_MARGINS: ReadonlyMap<string, Margins> = new Map([
  ['99001', { m2020: (550 - 450) / 1000, m2024: (520 - 480) / 1000 }],
  ['99003', { m2020: (650 - 350) / 1000, m2024: (610 - 390) / 1000 }],
  ['99005', { m2020: (450 - 550) / 1000, m2024: (460 - 540) / 1000 }],
]);
