// Strict schema and loader for `data/precinct-maps.yaml`: official and reviewed precinct boundary
// maps replacing 2020 Census VTDs for states in the precinct-party rollout.
import { join } from 'node:path';
import {
  IsoDateSchema,
  RefIdSchema,
  SafeUrlSchema,
  StateCodeSchema,
  text,
} from '@citizenrun/shared';
import { z } from 'zod';
import { dataDir } from './paths.ts';
import { PIPELINE_STATES, stateByCode } from './states.ts';
import { DataFileError, readYamlFile } from './yaml.ts';

export const PRECINCT_MAPS_FILE = 'precinct-maps.yaml';

const StateFipsSchema = z.string().regex(/^\d{2}$/, 'not a two-digit state FIPS code');
const CountyGeoidSchema = z.string().regex(/^\d{5}$/, 'not a five-digit county GEOID');
const Sha256Schema = z.string().regex(/^[0-9a-f]{64}$/, 'not a 64-character lowercase SHA-256 hex');
const FieldNameSchema = text(80).regex(/^[A-Za-z0-9_.-]+$/, 'not a field name');

export const PRECINCT_MAP_FORMATS = ['arcgis_geojson', 'geojson_gz', 'csv_gz'] as const;
export type PrecinctMapFormat = (typeof PRECINCT_MAP_FORMATS)[number];

export const COUNTY_FIPS_MODES = ['3digit', '5digit', 'prefix5', 'name', 'fixed'] as const;
export type CountyFipsMode = (typeof COUNTY_FIPS_MODES)[number];

export const PrecinctMapEntrySchema = z
  .strictObject({
    state: StateCodeSchema,
    state_fips: StateFipsSchema,
    dataset: RefIdSchema.max(100),
    edition: text(40),
    map_year: z.int().min(2024).max(2035),
    format: z.enum(PRECINCT_MAP_FORMATS),
    url: SafeUrlSchema,
    source_url: SafeUrlSchema,
    key_field: FieldNameSchema,
    county_field: FieldNameSchema.optional(),
    county_fips_mode: z.enum(COUNTY_FIPS_MODES),
    label_field: FieldNameSchema,
    geoid_label_delimiter: z.string().min(1).max(4).optional(),
    strip_leading_zeros: z.boolean().optional(),
    short_label_field: FieldNameSchema.optional(),
    object_id_field: FieldNameSchema.optional(),
    ward_field: FieldNameSchema.optional(),
    precinct_field: FieldNameSchema.optional(),
    expected_count: z.int().min(1).max(50_000),
    expected_counties: z.int().min(1).max(300),
    allow_null_geometries: z.int().min(0).max(50).optional(),
    counties: z.array(CountyGeoidSchema).min(1).max(300).optional(),
    replaces_2020_vtd: z.boolean(),
    max_record_count: z.int().min(100).max(50_000).optional(),
    last_edit_ms: z.int().min(1).optional(),
    sha256: Sha256Schema.optional(),
    lookup_hash: Sha256Schema.optional(),
    checked_on: IsoDateSchema,
    notes: text(800).optional(),
  })
  .superRefine((entry, ctx) => {
    const expectedFips = stateByCode(entry.state).fips;
    if (entry.state_fips !== expectedFips) {
      ctx.addIssue({
        code: 'custom',
        path: ['state_fips'],
        message: `state_fips ${entry.state_fips} does not match ${entry.state} (${expectedFips})`,
      });
    }
    if (entry.counties !== undefined) {
      const seen = new Set<string>();
      entry.counties.forEach((geoid, i) => {
        if (!geoid.startsWith(entry.state_fips)) {
          ctx.addIssue({
            code: 'custom',
            path: ['counties', i],
            message: `county ${geoid} does not belong to state_fips ${entry.state_fips}`,
          });
        }
        if (seen.has(geoid)) {
          ctx.addIssue({
            code: 'custom',
            path: ['counties', i],
            message: `duplicate county ${geoid}`,
          });
        }
        seen.add(geoid);
      });
      if (entry.counties.length !== entry.expected_counties) {
        ctx.addIssue({
          code: 'custom',
          path: ['expected_counties'],
          message: `expected_counties (${String(entry.expected_counties)}) must equal counties.length (${String(entry.counties.length)})`,
        });
      }
    }
    if (entry.county_fips_mode === 'fixed') {
      if (entry.counties === undefined || entry.counties.length !== 1) {
        ctx.addIssue({
          code: 'custom',
          path: ['counties'],
          message: 'county_fips_mode fixed requires exactly one county GEOID in counties',
        });
      }
    } else if (entry.county_field === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['county_field'],
        message: 'county_field is required unless county_fips_mode is fixed',
      });
    }
    if (entry.format === 'arcgis_geojson' && entry.max_record_count === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['max_record_count'],
        message: 'arcgis_geojson entries must specify max_record_count for pagination',
      });
    }
    if (entry.county_fips_mode === 'fixed' && entry.counties?.length !== 1) {
      ctx.addIssue({
        code: 'custom',
        path: ['counties'],
        message: 'county_fips_mode fixed requires exactly one county GEOID in counties',
      });
    }
  });

export type PrecinctMapEntry = z.infer<typeof PrecinctMapEntrySchema>;

export const PrecinctMapsSchema = z
  .array(PrecinctMapEntrySchema)
  .max(PIPELINE_STATES.length)
  .superRefine((rows, ctx) => {
    const seenStates = new Set<string>();
    const seenDatasets = new Set<string>();
    rows.forEach((row, i) => {
      if (seenStates.has(row.state)) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'state'],
          message: `duplicate precinct map entry for state ${row.state}`,
        });
      }
      seenStates.add(row.state);
      if (seenDatasets.has(row.dataset)) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'dataset'],
          message: `duplicate dataset id ${row.dataset}`,
        });
      }
      seenDatasets.add(row.dataset);
    });
  });

/**
 * Checks that every entry in `data/precinct-maps.yaml` references a registered dataset id in
 * `data/sources.yaml` (when `sourceIds` is supplied) and returns any problem strings.
 */
export function checkPrecinctMaps(
  rows: readonly PrecinctMapEntry[],
  sourceIds?: ReadonlySet<string>,
): readonly string[] {
  if (sourceIds === undefined) return [];
  const problems: string[] = [];
  rows.forEach((row, i) => {
    if (!sourceIds.has(row.dataset)) {
      problems.push(
        `[${String(i)}] (${row.state}): dataset ${row.dataset} is not registered in data/sources.yaml`,
      );
    }
  });
  return problems;
}

/** Loads and strictly validates `data/precinct-maps.yaml`. */
export async function loadPrecinctMaps(
  dir: string = dataDir(),
  sourceIds?: ReadonlySet<string>,
): Promise<readonly PrecinctMapEntry[]> {
  const rows = await readYamlFile(join(dir, PRECINCT_MAPS_FILE), PrecinctMapsSchema);
  const problems = checkPrecinctMaps(rows, sourceIds);
  if (problems.length > 0) {
    throw new DataFileError(problems.map((p) => `data/${PRECINCT_MAPS_FILE}: ${p}`));
  }
  return Object.freeze(rows.map((row) => Object.freeze({ ...row })));
}

/** Looks up one state's precinct map entry from a loaded register, or null when absent. */
export function precinctMapForState(
  maps: readonly PrecinctMapEntry[],
  state: string,
): PrecinctMapEntry | null {
  return maps.find((row) => row.state === state) ?? null;
}
