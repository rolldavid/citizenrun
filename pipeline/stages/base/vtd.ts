// The voting district layer of stage 1 (PIPE-precincts, D-318): every actual voting district of
// the 2020 TIGER/Line VTD20 file becomes an exact district `tiger:vtd:<GEOID20>` of its state,
// named with its 2020 map, its population summed from the 2020 blocks the block assignment file
// assigns to it (a table join, no geometry), and its geometry made by PIPE-geometry steps 3 to 8.
// Pseudo voting districts are counted and never written.
import type { BDistrict } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import { geomHash } from '../../lib/wkb.ts';
import type { PlBlock } from '../../sources/pl94171.ts';
import type { VtdCodeSkips, VtdFeature } from '../../sources/tiger-vtd.ts';
import { exactDistrictRow } from './districts.ts';
import { buildGeometryRows } from './geometry.ts';
import type {
  GeometryCheck,
  GeometryRow,
  LayerFeature,
  LayerId,
  MultiPolygonCoords,
} from './geometry.ts';
import { stateKey } from './jurisdictions.ts';
import { BLOCK_SUM_POPULATION_YEAR } from './population.ts';
import type { DistrictPopulation } from './population.ts';
import { multiPolygonFromWkbHex } from './zip-centroids.ts';

export const VTD_KEY_PREFIX = 'tiger:vtd:';

/** The district key of a voting district: its GEOID20, never its name (names repeat in a state). */
export const vtdDistrictKey = (geoid20: string): string => `${VTD_KEY_PREFIX}${geoid20}`;

/** The district name: the 2020 vintage is part of the name wherever it appears. */
export const vtdDistrictName = (name20: string): string => `Precinct ${name20} (2020 map)`;

/** The `NAME20` part of a voting district's name; null for any other name. */
export function vtdName20(name: string): string | null {
  const match = /^Precinct (.+) \(2020 map\)$/.exec(name);
  return match?.[1] ?? null;
}

/** A voting-district file and a block assignment file that do not describe the same districts. */
export class VtdJoinError extends Error {
  override readonly name = 'VtdJoinError';
}

export type VtdCounters = {
  readonly 'vtd:actual': number;
  readonly 'vtd:pseudo': number;
  readonly 'vtd:counties_all_actual': number;
  readonly 'vtd:invalid_code_features': number;
  readonly 'vtd:invalid_code_blocks': number;
  readonly 'vtd:counties_with_invalid_codes': number;
};

/** The input of the geometry steps for one voting district: its key and its lookup shape. */
export type VtdGeometryInput = { readonly key: string; readonly lookupWkbHex: string };

/** The counties (five-digit GEOIDs) whose every voting district is actual. */
export function allActualCounties(
  vtds: Iterable<Pick<VtdFeature, 'countyGeoid' | 'actual'>>,
): Set<string> {
  const actual = new Set<string>();
  const pseudo = new Set<string>();
  for (const vtd of vtds) {
    (vtd.actual ? actual : pseudo).add(vtd.countyGeoid);
  }
  for (const county of pseudo) {
    actual.delete(county);
  }
  return actual;
}

const byteOrder = (a: string, b: string): number => Buffer.compare(Buffer.from(a), Buffer.from(b));

/**
 * The state's actual voting districts and their geometry inputs. Track actual and pseudo districts,
 * fully covered counties and unsupported codes. Population and population 18 and over
 * are the P1 and P3 sums of the blocks `assignment` gives the district; a district no block is
 * assigned to keeps both null. An actual district whose shape did not survive cleaning has no row
 * and is listed in `invalid` (the state's `geometry_valid` check). An assignment naming a voting
 * district the file lacks, or a block the block table lacks, throws VtdJoinError: the two files
 * would not be one vintage.
 */
export async function vtdDistricts(
  ctx: RunContext,
  state: string,
  input: {
    readonly vtds: readonly VtdFeature[];
    readonly skipped?: VtdCodeSkips;
    /** Block GEOID to voting district GEOID20, from the block assignment file. */
    readonly assignment: ReadonlyMap<string, string>;
    /** The state's 2020 blocks with P1 and P3. */
    readonly blocks: Iterable<PlBlock> | AsyncIterable<PlBlock>;
    /** The P.L. 94-171 file the block counts come from, the population's source. */
    readonly plFileUrl: string;
  },
): Promise<{
  districts: BDistrict[];
  geometryInputs: VtdGeometryInput[];
  counters: VtdCounters;
  invalid: string[];
}> {
  const known = new Set<string>();
  const sums = new Map<string, { p1: number; p3: number; blocks: number }>();
  let pseudo = 0;
  for (const vtd of input.vtds) {
    known.add(vtd.geoid20);
    if (vtd.actual) {
      sums.set(vtd.geoid20, { p1: 0, p3: 0, blocks: 0 });
    } else {
      pseudo += 1;
    }
  }
  let assigned = 0;
  let skippedBlocks = 0;
  let unassigned = 0;
  for await (const block of input.blocks) {
    const geoid20 = input.assignment.get(block.geoid);
    if (geoid20 === undefined) {
      if (input.skipped?.blocks.has(block.geoid)) skippedBlocks += 1;
      else unassigned += 1;
      continue;
    }
    if (!known.has(geoid20)) {
      throw new VtdJoinError(`block ${block.geoid} is assigned to ${geoid20}, not in the file`);
    }
    assigned += 1;
    const sum = sums.get(geoid20);
    if (sum !== undefined) {
      sum.p1 += block.p1;
      sum.p3 += block.p3;
      sum.blocks += 1;
    }
  }
  if (skippedBlocks !== (input.skipped?.blocks.size ?? 0)) {
    throw new VtdJoinError(
      'a block with an invalid voting district code is missing from the block table',
    );
  }
  if (assigned !== input.assignment.size) {
    throw new VtdJoinError(
      `${String(input.assignment.size - assigned)} assigned blocks are not in the block table`,
    );
  }

  const checkedAt = ctx.now.toISOString();
  const population = (geoid20: string): DistrictPopulation | null => {
    const sum = sums.get(geoid20);
    if (sum === undefined || sum.blocks === 0) return null;
    return {
      population: sum.p1,
      population_18: sum.p3,
      meta: {
        source_url: input.plFileUrl,
        quote: `blocks assigned: ${String(sum.blocks)}`,
        confidence: 'medium',
        checked_at: checkedAt,
        population_source: 'pl94171-block-sum',
        population_year: BLOCK_SUM_POPULATION_YEAR,
      },
    };
  };

  const districts: BDistrict[] = [];
  const geometryInputs: VtdGeometryInput[] = [];
  const invalid: string[] = [];
  const actual = input.vtds
    .filter((vtd) => vtd.actual)
    .sort((a, b) => byteOrder(a.geoid20, b.geoid20));
  for (const vtd of actual) {
    const key = vtdDistrictKey(vtd.geoid20);
    if (vtd.wkb === null) {
      invalid.push(key);
      continue;
    }
    districts.push(
      exactDistrictRow(
        {
          key,
          jurisdictionKey: stateKey(state),
          name: vtdDistrictName(vtd.name20),
          level: 'special',
        },
        geomHash(Buffer.from(vtd.wkb, 'hex')),
        population(vtd.geoid20),
      ),
    );
    geometryInputs.push({ key, lookupWkbHex: vtd.wkb });
  }
  const complete = allActualCounties(input.vtds);
  for (const county of input.skipped?.counties ?? []) complete.delete(county);
  const counters: VtdCounters = {
    'vtd:actual': actual.length,
    'vtd:pseudo': pseudo,
    'vtd:counties_all_actual': complete.size,
    'vtd:invalid_code_features': input.skipped?.features ?? 0,
    'vtd:invalid_code_blocks': skippedBlocks,
    'vtd:counties_with_invalid_codes': input.skipped?.counties.size ?? 0,
  };
  ctx.log.info('vtd.done', {
    state,
    districts: districts.length,
    invalid: invalid.length,
    unassignedBlocks: unassigned,
    ...counters,
  });
  return { districts, geometryInputs, counters, invalid };
}

/**
 * buildGeometryRows groups features by layer id and uses the id for nothing else; the voting
 * districts are the one group of their own call, keyed by district key, so the id here names no
 * TIGER layer read.
 */
const VTD_GROUP: LayerId = 'place';

/**
 * PIPE-geometry steps 3 to 8 for the voting districts: the lookup shape as read, the display shape
 * clipped to the state's land and simplified over the whole layer at once, the outline and the
 * label point; `checks` carries `geometry_valid`. Each row's `geom_hash` is its district's.
 */
export async function vtdGeometryRows(
  inputs: readonly VtdGeometryInput[],
  opts: { readonly stateFips: string; readonly mask: MultiPolygonCoords },
): Promise<{
  rows: Map<string, GeometryRow>;
  display: Map<string, MultiPolygonCoords | null>;
  checks: GeometryCheck[];
  droppedOutlines: string[];
  unclippedDisplay: string[];
}> {
  const features: LayerFeature[] = inputs.map((input) => ({
    geoid: input.key,
    namelsad: input.key,
    properties: {},
    coords: multiPolygonFromWkbHex(input.lookupWkbHex),
  }));
  return buildGeometryRows({
    stateFips: opts.stateFips,
    layers: new Map([[VTD_GROUP, features]]),
    mask: opts.mask,
    wanted: new Map(
      inputs.map((input) => [input.key, { layer: VTD_GROUP, geoid: input.key }] as const),
    ),
  });
}
