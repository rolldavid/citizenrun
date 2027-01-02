// Stage 1, the base load: every government unit of a state as a jurisdiction, its exact,
// approximate or fallback district with geometry, populations, zones, validated websites, budgets
// registered ward layers and the special districts' registry layers; `US` writes the ZIP centroids.
import type {
  BDistrict,
  BDistrictFallback,
  BJurisdiction,
  BZipCentroid,
  FieldMetaMap,
  FieldMetaRow,
} from '@citizenrun/shared';
import { BDistrictSchema, BGeometrySchema, BJurisdictionSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { readPageIndex, writePageIndex } from '../crawlers/page-index.ts';
import { decodeHtml } from '../crawlers/text-decode.ts';
import {
  validateWebsite,
  validateWebsiteWithHygiene,
  websiteOutcome,
  websiteRequestUrl,
} from '../crawlers/website-validate.ts';
import { PageIndexRowSchema } from '../extract/stage6-files.ts';
import type { PageIndexRow } from '../extract/stage6-files.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { resolve } from '../lib/confidence.ts';
import {
  loadNonCensusUnits,
  loadBoundarySources,
  loadPrecinctMaps,
  loadPrecinctRollout,
  loadRegistries,
  loadUnitOverrides,
  loadWholeUnitDistricts,
  precinctMapForState,
} from '../lib/data-files.ts';
import type {
  NonCensusUnitEntry,
  BoundarySource,
  PrecinctMapEntry,
  PrecinctRolloutRow,
  RegistryEntry,
  UnitOverride,
  WholeUnitDistrictEntry,
} from '../lib/data-files.ts';
import type { Fetcher } from '../lib/fetch/types.ts';
import { readNdjsonGz } from '../lib/ndjson.ts';
import { readStageMeta, readStageRows } from '../lib/runner.ts';
import { scratchServerUrl } from '../lib/scratch-db.ts';
import type { RunContext, StageModule, StageOptions, StageResult } from '../lib/runner.ts';
import { PIPELINE_STATES, stateByCode } from '../lib/states.ts';
import { loadTimezoneRegister } from '../lib/timezones.ts';
import { ipedsCollegeBoardsForState, ipedsWebsiteForUnit } from '../lib/ipeds-college-boards.ts';
import type { TimezoneRegister } from '../lib/timezones.ts';
import {
  ACS_DATASET,
  ACS_DIRECTORY,
  ACS_EDITION,
  PARSED_ACS_FILE,
  ensureAcsFile,
  readB01001,
  readParsedAcs,
  writeParsedAcs,
} from '../sources/acs.ts';
import type { AcsRow } from '../sources/acs.ts';
import { EMPLOYEES_COUNTER, attachEmployees, readAspep } from '../sources/aspep.ts';
import {
  LISTING_DATASET,
  LISTING_EDITION,
  LISTING_ZIP,
  PARSED_LISTING_FILE,
  downloadListing,
  openListingWorkbook,
  readParsedListing,
  writeParsedListing,
} from '../sources/census-gus.ts';
import type { ParsedListingRow } from '../sources/census-gus.ts';
import {
  DatasetFileMissingError,
  DatasetRecordMissingError,
  DatasetUnavailableError,
  datasetEntry,
  datasetTempFile,
  openDatasetFile,
  readEditionRecord,
} from '../sources/dataset.ts';
import { DOTGOV_DATASET, DotgovFormatError, loadDotgov } from '../sources/dotgov.ts';
import type { DotgovEdition, DotgovRow } from '../sources/dotgov.ts';
import {
  UNIT_FILE_LAYOUT,
  isUnitImputed,
  readGovFinance,
  totalThousands,
} from '../sources/gov-finance.ts';
import type { GovFinanceInputs } from '../sources/gov-finance.ts';
import { CCD_LEA, F33, loadNces, ncesWebsite, schoolCrosswalk } from '../sources/nces-edge.ts';
import type { CcdLea, NcesWebsite } from '../sources/nces-edge.ts';
import {
  BlockTableRowSchema,
  PL_DATASET,
  PL_EDITION,
  PL_ROOT,
  buildBlockTable,
  plStateFolder,
} from '../sources/pl94171.ts';
import type { PlBlock } from '../sources/pl94171.ts';
import {
  findMissingOregonVotingDistricts,
  loadOrVotingDistricts,
} from '../sources/registers/or-voting-districts.ts';
import {
  SCHOOL_FINANCE_DATASET,
  SCHOOL_FINANCE_EDITION,
  SCHOOL_FINANCE_FILE,
  ensureSchoolFinanceFile,
  readSchoolBudgets,
  readSchoolFinance,
} from '../sources/school-finance.ts';
import {
  feedsOf,
  readComptroller,
  reconcileBudgets,
} from '../sources/state-comptroller-budgets.ts';
import type { ComptrollerInputs, ListedUnit } from '../sources/state-comptroller-budgets.ts';
import {
  CB_STATE_DATASET,
  CB_STATE_EDITION,
  TIGER_DATASET,
  TIGER_EDITION,
  TIGER_LAYERS,
  ensureLayerFile,
  ensureMaskFile,
  readDbf,
} from '../sources/tiger.ts';
import type { TigerLayer } from '../sources/tiger.ts';
import {
  BAF_DATASET,
  VTD_DATASET,
  VTD_EDITION,
  VtdCodeSkips,
  ensureVtdEdition,
  readVtd,
  readVtdBlockAssignment,
} from '../sources/tiger-vtd.ts';
import type { VtdFeature } from '../sources/tiger-vtd.ts';
import { VEST_DATASET } from '../sources/vest.ts';
import { WikidataQueryError, officialWebsites } from '../sources/wikidata-websites.ts';
import type { OfficialWebsite } from '../sources/wikidata-websites.ts';
import { runBlockSums } from './base/block-sums.ts';
import type { BlockSum } from './base/block-sums.ts';
import { BUDGET_COUNTER, stateBudgets, writeBudgetConflicts } from './base/budgets.ts';
import type { Budget, StateBudgets } from './base/budgets.ts';
import { collectAndWritePublicDetail } from './base/public-detail.ts';
import { recordStateBaseConfigHash } from './base/config-hashes.ts';
import { Coverage, CoverageRowSchema } from './base/coverage.ts';
import { TOTAL_EXPENDITURE_CITATION } from './base/finance-items.ts';
import {
  NAME_ONLY_LAYERS,
  STATE_WIDE_LAYERS,
  approxDistrictRow,
  approxGeometryRow,
  approxViaKeys,
  districtKey,
  exactDistrictRow,
  fallbackRows,
  isUndefinedDistrict,
  levelFor,
  planApproxDistricts,
  undrawnCounties,
  readNameLayer,
} from './base/districts.ts';
import type { ApproxDistrict, ApproxUnit, Level } from './base/districts.ts';
import {
  NATION_STATE_FIPS,
  buildGeometryRows,
  buildLandMask,
  nationGeometryRow,
  readLayer,
  readMaskStates,
  runNationUnion,
} from './base/geometry.ts';
import type { GeometryRow, LayerFeature, LayerId, MultiPolygonCoords } from './base/geometry.ts';
import { withNycPrecincts } from './base/nyc-precincts.ts';
import { readPrecinctMapLayer, replaceCountyVtds } from './base/precinct-maps.ts';
import { readTexasLayer } from './base/tx-precincts.ts';
import { readWashingtonLayer } from './base/wa-precincts.ts';
import { readOregonLayers } from './base/or-precincts.ts';
import { VTD_KEY_PREFIX, vtdDistricts, vtdGeometryRows } from './base/vtd.ts';
import { compareStateWithVest } from './base/vtd-compare.ts';
import type { StateVestComparison, VtdShape } from './base/vtd-compare.ts';
import {
  JOIN_KINDS,
  cityCousubs,
  featureId,
  iowaTownshipCousubs,
  joinRateCheck,
  joinUnits,
  kansasTownshipCousubs,
  refusedPlaceOverrides,
  schoolJoinPermille,
  unjoinedConnecticutTowns,
} from './base/joins.ts';
import type { TigerGeoids } from './base/joins.ts';
import {
  addedUnitJurisdictionRow,
  cousubTownshipJurisdictionRow,
  jurisdictionName,
  stateJurisdictionRow,
  stateKey,
  unitJurisdictionRow,
  unitKey,
  websiteMeta,
} from './base/jurisdictions.ts';
import {
  UNIT_KINDS,
  applyUnitOverrides,
  isUnitOverrideActive,
  loadKnownUnitTypes,
  nationalCounts,
  readCheckedListing,
  unitCountsCheck,
  unitKind,
} from './base/listing.ts';
import type { Check, UnitKind } from './base/listing.ts';
import {
  SCHOOL_DISTRICT_LAYERS,
  acsIndex,
  acsPopulation,
  blockSumPopulation,
} from './base/population.ts';
import type { AcsIndex, DistrictPopulation, JurisdictionPopulation } from './base/population.ts';
import {
  registryDistrictRow,
  registryDistricts,
  registryUnits,
  settleRegistryShapes,
} from './base/registry-boundaries.ts';
import type { RegistryDistrict } from './base/registry-boundaries.ts';
import { applyWaEndedJurisdictions } from './expand/wa-sao-inactive.ts';
import {
  buildWardDistricts,
  filterBalancedWardDistricts,
  settleChangedWardBalance,
  settleInvalidWardShapes,
  wardDistrictsChanged,
  wardEntriesForState,
  wardUnitFromKey,
} from './base/wards.ts';
import type { StoredWardDistrict, WardDistrict } from './base/wards.ts';
import {
  loadDiscoveredArcGisBoundaryCatalog,
  normalizeArcGisLayerUrl,
  resolveDiscoveredArcGisBoundarySources,
} from './base/discovered-arcgis-boundaries.ts';
import type {
  DiscoveredArcGisCandidate,
  DiscoveredArcGisCatalog,
  DiscoveredArcGisUnitContext,
} from './base/discovered-arcgis-boundaries.ts';
import {
  discoverStateArcGisRootsForWards,
  loadOfficialArcGisServiceRoots,
} from './base/arcgis-service-root-discover.ts';
import type { ExtractedArcGisRoots } from './base/arcgis-service-root-discover.ts';
import {
  DISCOVERY_COUNTERS,
  discoverWebsites,
  resolveLiveIpedsCollegeBoards,
  wikidataCode,
} from './base/websites.ts';
import type { DiscoveredSite, DiscoveryUnit } from './base/websites.ts';
import { assignZctas, stateGeometryRow, stateShape } from './base/zip-centroids.ts';
import type { StateShape } from './base/zip-centroids.ts';
import { NATION_KEY, NATION_NAME, NATION_STATE } from './national.ts';

export const BLOCKING_CHECKS = [
  'listing_header',
  'unit_counts',
  'join_rate',
  'geometry_valid',
  'finance_item_codes',
];
/** Website checks run at once; each host keeps its own pace in the fetcher. */
const WEBSITE_CONCURRENCY = 8;
const INVALID_DETAIL_KEYS = 20;
const UNCLIPPED_LOG_KEYS = 50;

/** A unit override's place code (D-887) that names no TIGER feature for the unit. */
export class UnitOverrideRefused extends Error {
  override readonly name = 'UnitOverrideRefused';
  constructor(pid6s: readonly string[]) {
    super(`unit-overrides.yaml fips_place not in TIGER for PID6 ${pid6s.join(', ')}`);
  }
}

/** An added unit in `data/added-units.yaml` whose key collides with an existing jurisdiction key. */
export class AddedUnitKeyCollisionError extends Error {
  override readonly name = 'AddedUnitKeyCollisionError';
  constructor(keys: readonly string[]) {
    super(`added-units.yaml key collides with existing jurisdiction: ${keys.join(', ')}`);
  }
}

/**
 * Streams Oregon's Secretary of State voting districts register and returns any verified
 * voter-elected special districts absent from Oregon's Census listing and `data/non-census-units.yaml`.
 * Network or format failures return an empty list so base never fails on register hiccups.
 */
export async function resolveOregonRegisterAddedUnits(
  ctx: Pick<RunContext, 'fetcher' | 'log'>,
  existingUnitNames: readonly string[],
  existingKeys: ReadonlySet<string>,
): Promise<readonly NonCensusUnitEntry[]> {
  try {
    const registerRows = await loadOrVotingDistricts(ctx);
    if (registerRows === null || registerRows.length === 0) return [];
    const missing = findMissingOregonVotingDistricts(registerRows, existingUnitNames);
    const out: NonCensusUnitEntry[] = [];
    for (const entry of missing) {
      const key = entry.key.replace(/^or_sos:/u, 'or-sos:');
      if (existingKeys.has(key)) continue;
      out.push({
        key,
        name: entry.name,
        kind: 'special_district',
        state: 'OR',
        parent: stateKey('OR'),
        source_url: entry.source_url,
      });
    }
    return out;
  } catch (error) {
    ctx.log.warn('s01_base.or_voting_districts_failed', {
      errorClass: error instanceof Error ? error.name : 'UnknownError',
    });
    return [];
  }
}

/**
 * Emits validated `BJurisdiction` rows for all `data/added-units.yaml` entries in `state`,
 * rejecting any key that collides with an already-emitted jurisdiction.
 */
export function emitAddedUnitJurisdictions(input: {
  readonly addedUnits: readonly NonCensusUnitEntry[];
  readonly state: string;
  readonly existingKeys: ReadonlySet<string>;
  readonly register: TimezoneRegister;
  readonly checkedAt: string;
}): BJurisdiction[] {
  const matching = input.addedUnits.filter((unit) => unit.state === input.state);
  const collisions = matching.map((unit) => unit.key).filter((key) => input.existingKeys.has(key));
  if (collisions.length > 0) {
    throw new AddedUnitKeyCollisionError(collisions);
  }
  return matching.map((unit) =>
    addedUnitJurisdictionRow({
      unit,
      register: input.register,
      checkedAt: input.checkedAt,
    }),
  );
}

/** The TIGER STATE row of a state differs from the pipeline's table of states: a table error. */
export class StateTableError extends Error {
  override readonly name = 'StateTableError';
}

const byteOrder = (a: string, b: string): number => Buffer.compare(Buffer.from(a), Buffer.from(b));

function tigerLayer(token: string): TigerLayer {
  const found = TIGER_LAYERS.find((layer) => layer.token === token);
  if (found === undefined) throw new Error(`no TIGER layer ${token}`);
  return found;
}

// ---------------------------------------------------------------------------------------------
// Inputs read once per run

type ListingLoad =
  | { ok: true; rows: readonly ParsedListingRow[]; checks: readonly Check[]; countsOk: boolean }
  | { ok: false; checks: readonly Check[]; needsSeed: boolean };

type RunInputs = {
  listing?: Promise<ListingLoad>;
  school?: Promise<{ map: ReadonlyMap<string, string> | null; needsSeed: boolean }>;
  acs?: Promise<{ rows: readonly AcsRow[] | null; fileUrl: string | null; needsSeed: boolean }>;
  register?: Promise<TimezoneRegister>;
  overrides?: Promise<readonly UnitOverride[]>;
  addedUnits?: Promise<readonly NonCensusUnitEntry[]>;
  boundaries?: Promise<readonly BoundarySource[]>;
  wholeUnitDistricts?: Promise<readonly WholeUnitDistrictEntry[]>;
  discoveredArcGis?: Promise<DiscoveredArcGisCatalog>;
  officialArcGisRoots?: Promise<ExtractedArcGisRoots>;
  registries?: Promise<readonly RegistryEntry[]>;
  finance?: Promise<GovFinanceInputs>;
  rollout?: Promise<readonly PrecinctRolloutRow[]>;
  precinctMaps?: Promise<readonly PrecinctMapEntry[]>;
};

const runInputs = new WeakMap<RunContext, RunInputs>();

function inputs(ctx: RunContext): RunInputs {
  let found = runInputs.get(ctx);
  if (found === undefined) {
    found = {};
    runInputs.set(ctx, found);
  }
  return found;
}

/** The stored file a failed or gated download falls back on, when its edition record lists one. */
async function storedFile(
  ctx: RunContext,
  dataset: string,
  edition: string,
  file: string,
): Promise<string | null> {
  const record = await readEditionRecord(ctx, dataset, edition);
  const key = bucketKeys.dataset(dataset, edition, file);
  return record?.files.some((entry) => entry.name === file) === true &&
    (await ctx.bucket.head(key)) !== null
    ? key
    : null;
}

/**
 * The national listing, parsed once per run: the header of each tab, the General Purpose types
 * and the national counts are checked before any state is filtered from it.
 */
async function loadListing(ctx: RunContext): Promise<ListingLoad> {
  const download = await downloadListing(ctx);
  let zipKey: string;
  let fresh = false;
  if ('key' in download) {
    zipKey = download.key;
    fresh = !download.fromCache;
  } else {
    const reason = 'needsSeed' in download ? 'needs_seed' : download.failed;
    const stored = await storedFile(ctx, LISTING_DATASET, LISTING_EDITION, LISTING_ZIP);
    if (stored === null) {
      if (reason !== 'needs_seed') throw new DatasetUnavailableError(LISTING_DATASET, reason);
      return {
        ok: false,
        needsSeed: true,
        checks: [{ name: 'listing_header', passed: false, detail: 'needs_seed' }],
      };
    }
    ctx.log.warn('dataset.previous_file', { dataset: LISTING_DATASET, reason });
    zipKey = stored;
  }
  const read = await readCheckedListing(
    await openListingWorkbook(ctx, zipKey),
    await loadKnownUnitTypes(),
  );
  if (read.rows === null) {
    return { ok: false, needsSeed: false, checks: [read.check] };
  }
  const { rows } = read;
  const header = read.check;
  const parsedKey = bucketKeys.dataset(LISTING_DATASET, LISTING_EDITION, PARSED_LISTING_FILE);
  if (fresh || (await ctx.bucket.head(parsedKey)) === null) {
    await writeParsedListing(ctx, rows);
  }
  const counts = unitCountsCheck(LISTING_EDITION, nationalCounts(rows), null);
  const outside = rows.filter((row) => !PIPELINE_STATES.some((s) => s.fips === row.fips_state));

  if (outside.length > 0) {
    ctx.log.warn('listing.outside_states', { count: outside.length });
  }
  return { ok: true, rows, checks: [header, counts], countsOk: counts.passed };
}

/** The school finance file read into total expenditure by PID6, or whether a hand seed is needed. */
export async function loadSchool(
  ctx: RunContext,
): Promise<{ map: ReadonlyMap<string, string> | null; needsSeed: boolean }> {
  const result = await ensureSchoolFinanceFile(ctx);
  let key: string;
  if ('key' in result) {
    key = result.key;
  } else {
    const reason = 'needsSeed' in result ? 'needs_seed' : result.failed;
    const stored = await storedFile(
      ctx,
      SCHOOL_FINANCE_DATASET,
      SCHOOL_FINANCE_EDITION,
      SCHOOL_FINANCE_FILE,
    );
    if (stored === null) {
      if (reason !== 'needs_seed') {
        throw new DatasetUnavailableError(SCHOOL_FINANCE_DATASET, reason);
      }
      return { map: null, needsSeed: true };
    }
    ctx.log.warn('dataset.previous_file', { dataset: SCHOOL_FINANCE_DATASET, reason });
    key = stored;
  }
  return { map: await readSchoolFinance(await openDatasetFile(ctx, key)), needsSeed: false };
}

async function loadAcs(
  ctx: RunContext,
): Promise<{ rows: readonly AcsRow[] | null; fileUrl: string | null; needsSeed: boolean }> {
  let key: string;
  try {
    key = await ensureAcsFile(ctx);
  } catch (error) {
    if (error instanceof DatasetUnavailableError && error.reason === 'needs_seed') {
      return { rows: null, fileUrl: null, needsSeed: true };
    }
    throw error;
  }
  const fileUrl = `${ACS_DIRECTORY}${key.slice(key.lastIndexOf('/') + 1)}`;
  const parsedKey = bucketKeys.dataset(ACS_DATASET, ACS_EDITION, PARSED_ACS_FILE);
  const rows: AcsRow[] = [];
  if ((await ctx.bucket.head(parsedKey)) === null) {
    for await (const row of readB01001(await openDatasetFile(ctx, key))) rows.push(row);
    await writeParsedAcs(ctx, rows);
  } else {
    for await (const row of readParsedAcs(ctx)) rows.push(row);
  }
  return { rows, fileUrl, needsSeed: false };
}

function once<K extends keyof RunInputs>(
  ctx: RunContext,
  key: K,
  load: () => NonNullable<RunInputs[K]>,
): NonNullable<RunInputs[K]> {
  const cache = inputs(ctx);
  const found = cache[key];
  if (found !== undefined) return found;
  const made = load();
  cache[key] = made;
  return made;
}

// ---------------------------------------------------------------------------------------------
// Layers

type StateLayers = {
  /** Features by layer; invalid features are listed by GEOID apart. */
  readonly features: Map<LayerId, LayerFeature[]>;
  readonly invalid: Map<LayerId, string[]>;
};

async function withTemp<T>(
  ctx: RunContext,
  key: string,
  use: (path: string) => Promise<T>,
): Promise<T> {
  const temp = await datasetTempFile(ctx, key, '.zip');
  try {
    return await use(temp.path);
  } finally {
    await temp.remove();
  }
}

const STATE_FILE_LAYERS: readonly { id: LayerId; token: string }[] = [
  { id: 'place', token: 'place' },
  { id: 'cousub', token: 'cousub' },
  { id: 'cd', token: 'cd120' },
  { id: 'sldu', token: 'sldu' },
  { id: 'sldl', token: 'sldl' },
  { id: 'unsd', token: 'unsd' },
  { id: 'elsd', token: 'elsd' },
  { id: 'scsd', token: 'scsd' },
  { id: 'concity', token: 'concity' },
];

async function readStateLayers(ctx: RunContext, state: string, fips: string): Promise<StateLayers> {
  const features = new Map<LayerId, LayerFeature[]>();
  const invalid = new Map<LayerId, string[]>();
  const stateKeyFile = await ensureLayerFile(ctx, tigerLayer('state'), 'us');
  if (stateKeyFile === null) throw new StateTableError('TIGER lists no national STATE file');
  const stateRead = await withTemp(ctx, stateKeyFile, (path) =>
    readNameLayer(path, 'state', { stateFips: fips }),
  );
  const [only] = stateRead.features;
  const total = stateRead.features.length + stateRead.invalid.length;
  const matches =
    total === 1 &&
    (only === undefined
      ? stateRead.invalid[0] === fips
      : only.geoid === fips && only.properties['STUSPS'] === state);
  if (!matches) {
    throw new StateTableError(`the TIGER STATE row of ${fips} is not ${state}`);
  }
  features.set('state', stateRead.features);
  invalid.set('state', stateRead.invalid);

  const countyFile = await ensureLayerFile(ctx, tigerLayer('county'), 'us');
  if (countyFile === null) throw new StateTableError('TIGER lists no national COUNTY file');
  const county = await withTemp(ctx, countyFile, (path) =>
    readLayer(path, 'county', { stateFips: fips }),
  );
  features.set('county', county.features);
  invalid.set('county', county.invalid);

  for (const { id, token } of STATE_FILE_LAYERS) {
    const key = await ensureLayerFile(ctx, tigerLayer(token), fips);
    if (key === null) {
      features.set(id, []);
      invalid.set(id, []);
      continue;
    }
    const read = await withTemp(ctx, key, (path) =>
      NAME_ONLY_LAYERS.has(id)
        ? readNameLayer(path, id, { stateFips: null })
        : readLayer(path, id, { stateFips: null }),
    );
    features.set(id, read.features);
    invalid.set(id, read.invalid);
  }
  return { features, invalid };
}

function geoids(layers: StateLayers, layer: LayerId): Set<string> {
  return new Set([
    ...(layers.features.get(layer) ?? []).map((feature) => feature.geoid),
    ...(layers.invalid.get(layer) ?? []),
  ]);
}

// ---------------------------------------------------------------------------------------------
// Voting districts (PIPE-precincts)

/** Stage 1's internal file of a rollout state: each county's actual and pseudo voting districts. */
export const VTD_COUNTIES_FILE = 'vtd_counties';

export const VtdCountyRowSchema = z.strictObject({
  county_geoid: z.string().regex(/^\d{5}$/),
  actual: z.int().min(0),
  pseudo: z.int().min(0),
  /** Older stage files omit this. A skipped feature or assignment keeps the county stand-in. */
  incomplete: z.literal(true).optional(),
});
export type VtdCountyRow = z.infer<typeof VtdCountyRowSchema>;

/** The voting districts of a rollout state, ready for the state's files. */
export type VotingDistrictLayer = {
  /** Authoritative identifiers without a published polygon stay separate. */
  readonly unmapped?: readonly ApproxDistrict[];
  /** Exact voting districts with geometry keyed by edition. */
  readonly districts: readonly BDistrict[];
  readonly geometry: readonly GeometryRow[];
  /** By county GEOID. */
  readonly counties: readonly VtdCountyRow[];
  /** Actual, pseudo, fully covered county and skipped code counts, plus VEST when compared. */
  readonly counters: Readonly<Record<string, number>>;
  /** The layer's part of the state's `geometry_valid` check. */
  readonly check: { readonly passed: boolean; readonly detail: string };
  readonly used: readonly (readonly [string, string])[];
};

export type VotingDistrictOptions = {
  /** The VEST comparison; compareStateWithVest by default. */
  readonly compare?: (
    ctx: RunContext,
    state: string,
    vtds: readonly VtdShape[],
  ) => Promise<StateVestComparison>;
};

/** The state's 2020 blocks with P1 and P3, streamed from its stored block table. */
async function* storedBlocks(ctx: RunContext, blocksKey: string): AsyncIterable<PlBlock> {
  const found = await ctx.bucket.getStream(blocksKey);
  if (found === null) throw new StateTableError(`the block table ${blocksKey} is missing`);
  for await (const row of readNdjsonGz(found.body, BlockTableRowSchema)) {
    yield { geoid: row.geoid, p1: row.p1, p3: row.p3 };
  }
}

/** Each county's actual and pseudo voting districts, by county GEOID. */
function vtdCounties(vtds: readonly VtdFeature[], incomplete: ReadonlySet<string>): VtdCountyRow[] {
  const counts = new Map<string, { actual: number; pseudo: number; incomplete?: true }>();
  for (const county of incomplete) counts.set(county, { actual: 0, pseudo: 0, incomplete: true });
  for (const vtd of vtds) {
    const entry = counts.get(vtd.countyGeoid) ?? { actual: 0, pseudo: 0 };
    if (vtd.actual) entry.actual += 1;
    else entry.pseudo += 1;
    counts.set(vtd.countyGeoid, entry);
  }
  return [...counts]
    .sort(([a], [b]) => byteOrder(a, b))
    .map(([county, entry]) => VtdCountyRowSchema.parse({ county_geoid: county, ...entry }));
}

/**
 * PIPE-precincts in stage 1: for a state of data/precinct-rollout.yaml, its actual 2020 voting
 * districts as exact districts (population by the block assignment join), their geometry rows
 * (PIPE-geometry), then the VEST 2020 comparison over the districts that have one. Null for a state
 * outside the rollout (except the Texas preview), or without a VTD20 file or official map.
 * A voting district left
 * without a valid shape holds the state's: no districts, a passing check that names them.
 */
export async function votingDistrictLayer(
  ctx: RunContext,
  state: string,
  input: {
    readonly rollout: ReadonlySet<string>;
    readonly stateFips: string;
    readonly mask: MultiPolygonCoords;
    readonly blocksKey: string;
    readonly plFileUrl: string;
    readonly precinctMaps?: readonly PrecinctMapEntry[] | undefined;
  },
  opts: VotingDistrictOptions = {},
): Promise<VotingDistrictLayer | null> {
  // Stage the reviewed Texas map with the production mask before enabling seats.
  // S04 and the bundle keep the county form until the separate rollout decision.
  if (state === 'TX') {
    if (input.stateFips !== '48') throw Error('Inconsistent Texas map state');
    return readTexasLayer(ctx, input.mask);
  }
  if (!input.rollout.has(state)) return null;
  // The county map has its own codes, no TIGER block join or VEST comparison.
  if (state === 'OR' && input.stateFips === '41') return readOregonLayers(ctx, input.mask);
  if (state === 'WA' && input.stateFips === '53') return readWashingtonLayer(ctx, input.mask);
  const precinctMap =
    input.precinctMaps !== undefined ? precinctMapForState(input.precinctMaps, state) : null;
  if (precinctMap !== null && precinctMap.state_fips !== input.stateFips) {
    throw Error(`Inconsistent ${state} precinct map state FIPS`);
  }
  if (
    precinctMap !== null &&
    precinctMap.replaces_2020_vtd &&
    (precinctMap.counties === undefined || state === 'KS')
  ) {
    return readPrecinctMapLayer(ctx, precinctMap, input.mask);
  }
  const files = await ensureVtdEdition(ctx, state);
  if (files === null) {
    ctx.log.warn('vtd.no_file', { state });
    return null;
  }
  const skipped = new VtdCodeSkips();
  const vtds = await withTemp(ctx, files.vtdKey, async (path) => {
    const out: VtdFeature[] = [];
    for await (const feature of readVtd(path, skipped)) out.push(feature);
    return out;
  });
  const assignment = await withTemp(ctx, files.assignmentKey, (path) =>
    readVtdBlockAssignment(path, skipped),
  );
  if (skipped.counties.size > 0) {
    ctx.log.warn('vtd.invalid_codes', {
      state,
      features: skipped.features,
      blocks: skipped.blocks.size,
      counties: skipped.counties.size,
    });
  }
  const counties = vtdCounties(vtds, skipped.counties);
  const made = await vtdDistricts(ctx, state, {
    vtds,
    skipped,
    assignment,
    blocks: storedBlocks(ctx, input.blocksKey),
    plFileUrl: input.plFileUrl,
  });
  const used: [string, string][] = [
    [VTD_DATASET, VTD_EDITION],
    [BAF_DATASET, VTD_EDITION],
  ];
  if (skipped.counties.size > 0 && made.counters['vtd:actual'] === 0) {
    return {
      districts: [],
      geometry: [],
      counties,
      counters: made.counters,
      used,
      check: {
        passed: true,
        detail: 'no actual voting districts after skipping unsupported codes',
      },
    };
  }
  const shaped = await vtdGeometryRows(made.geometryInputs, {
    stateFips: input.stateFips,
    mask: input.mask,
  });
  const districts: BDistrict[] = [];
  const geometry: GeometryRow[] = [];
  const invalid = [...made.invalid];
  for (const district of made.districts) {
    const row = shaped.rows.get(district.source_key);
    if (row === undefined) {
      invalid.push(district.source_key);
      continue;
    }
    districts.push(district);
    geometry.push(row);
  }
  invalid.sort(byteOrder);
  const [layerCheck] = shaped.checks;
  if (invalid.length > 0 || layerCheck?.passed === false) {
    // A voting district without a valid shape holds the state's voting districts back, and so its
    // precinct seats (stage 4 keeps every county's stand-in), rather than failing geometry_valid
    // and with it the national bundle. The check passes and says so.
    ctx.log.warn('vtd.held', { state, invalid: invalid.length });
    return {
      districts: [],
      geometry: [],
      counties,
      counters: { ...made.counters },
      check: {
        passed: true,
        detail:
          `held: ${layerCheck?.detail ?? ''}` +
          (invalid.length === 0
            ? ''
            : `; ${String(invalid.length)} without a shape: ${invalid
                .slice(0, INVALID_DETAIL_KEYS)
                .join(', ')}`),
      },
      used,
    };
  }
  const check = { passed: true, detail: layerCheck?.detail ?? '' };

  // The comparison after geometry: the lookup shape of every district kept.
  const compared = await (opts.compare ?? compareStateWithVest)(
    ctx,
    state,
    geometry.map((row) => ({
      geoid20: row.source_key.slice(VTD_KEY_PREFIX.length),
      wkbHex: row.lookup_wkb ?? '',
    })),
  );
  const counters: Record<string, number> = { ...made.counters };
  if (compared.status === 'compared') {
    Object.assign(counters, compared.counters);
    used.push([VEST_DATASET, compared.edition]);
  }
  ctx.log.info('vtd.layer', {
    state,
    districts: districts.length,
    invalid: invalid.length,
    vest: compared.status,
  });
  const layer = { districts, geometry, counties, counters, check, used };
  if (precinctMap !== null && precinctMap.replaces_2020_vtd) {
    const mapLayer = await readPrecinctMapLayer(ctx, precinctMap, input.mask);
    return replaceCountyVtds(layer, mapLayer);
  }
  return state === 'NY' && input.stateFips === '36'
    ? withNycPrecincts(ctx, layer, input.mask)
    : layer;
}

// ---------------------------------------------------------------------------------------------
// The state run

async function previousWebsites(
  ctx: RunContext,
  state: string,
): Promise<Map<string, { url: string; meta: FieldMetaRow | null }>> {
  const out = new Map<string, { url: string; meta: FieldMetaRow | null }>();
  const meta = await readStageMeta(ctx.bucket, 's01-base', state);
  if (meta?.files.some((file) => file.name === 'jurisdictions') !== true) return out;
  for await (const row of readStageRows(
    ctx.bucket,
    's01-base',
    state,
    'jurisdictions',
    BJurisdictionSchema,
  )) {
    if (row.website !== null) {
      out.set(row.source_key, { url: row.website, meta: row.field_meta['website'] ?? null });
    }
  }
  return out;
}

async function pool<T>(
  items: readonly T[],
  size: number,
  work: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const runners = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next];
      next += 1;
      if (item !== undefined) await work(item);
    }
  });
  await Promise.all(runners);
}

function datasetEntries(
  ctx: RunContext,
  used: readonly (readonly [string, string])[],
): StageResult['datasets'] {
  const out: Record<string, { edition: string; downloaded_on: string; source_url: string }> = {};
  for (const [id, edition] of used) {
    try {
      out[id] = datasetEntry(ctx, id, edition);
    } catch (error) {
      if (!(error instanceof DatasetRecordMissingError)) throw error;
    }
  }
  return out;
}

type Unit = {
  readonly row: ParsedListingRow;
  readonly listed: ParsedListingRow;
  readonly kind: UnitKind;
};

/** One state's base load (PIPE-base-load), written through `opts.out`. */
/**
 * PIPE-registry-boundaries in stage 1: each special district a registry layer drew is exact under
 * its own key, its population from block sums, and leaves the stand-in list, so it has no
 * `county_approx` row and no `district_fallbacks` row. The other stand-ins are returned as given.
 */
export function withRegistryDistricts(
  approx: readonly ApproxDistrict[],
  drawn: readonly RegistryDistrict[],
  populationOf: (key: string) => DistrictPopulation | null,
): { approx: ApproxDistrict[]; districts: BDistrict[]; geometry: GeometryRow[] } {
  const byKey = new Map(drawn.map((district) => [district.key, district]));
  return {
    approx: approx.filter((district) => !byKey.has(district.key)),
    districts: drawn.map((district) => registryDistrictRow(district, populationOf(district.key))),
    geometry: drawn.map((district) => district.geometry),
  };
}

export async function runState(
  ctx: RunContext,
  state: string,
  opts: StageOptions,
): Promise<StageResult> {
  const { fips } = stateByCode(state);
  const checkedAt = ctx.now.toISOString();
  const coverage = new Coverage();
  const checks: Check[] = [];
  const needsSeed: string[] = [];

  // Listing: national, parsed once per run; a header failure stops the state here.
  const listing = await once(ctx, 'listing', () => loadListing(ctx));
  checks.push(...listing.checks);
  if (!listing.ok) {
    if (listing.needsSeed) {
      needsSeed.push(LISTING_DATASET);
      checks.push({ name: `dataset:${LISTING_DATASET}`, passed: false, detail: 'needs_seed' });
    }
    return { files: [], checks, datasets: {} };
  }
  if (!listing.countsOk) {
    return {
      files: [],
      checks,
      datasets: datasetEntries(ctx, [[LISTING_DATASET, LISTING_EDITION]]),
    };
  }

  const school = await once(ctx, 'school', () => loadSchool(ctx));
  if (school.needsSeed) needsSeed.push(SCHOOL_FINANCE_DATASET);
  const acs = await once(ctx, 'acs', () => loadAcs(ctx));
  if (acs.needsSeed) needsSeed.push(ACS_DATASET);
  // The NCES files (F-33 crosswalk, LEA directory): national, read once; absent ones are skipped.
  const nces = await loadNces(ctx);
  needsSeed.push(...nces.needsSeed);
  const register = await once(ctx, 'register', () => loadTimezoneRegister());
  const overrides = await once(ctx, 'overrides', () => loadUnitOverrides());
  const addedUnits = await once(ctx, 'addedUnits', () => loadNonCensusUnits());
  const boundaries = await once(ctx, 'boundaries', () => loadBoundarySources());
  const wholeUnitDistricts = await once(ctx, 'wholeUnitDistricts', () => loadWholeUnitDistricts());
  const discoveredArcGis = await once(ctx, 'discoveredArcGis', () =>
    loadDiscoveredArcGisBoundaryCatalog(),
  );
  const finance = await once(ctx, 'finance', () => readGovFinance(ctx));
  const aspep = await readAspep(ctx);
  const comptroller = await readComptroller(ctx, state);

  const layers = await readStateLayers(ctx, state, fips);
  const maskKey = await ensureMaskFile(ctx);
  const mask: MultiPolygonCoords = await withTemp(ctx, maskKey, (path) =>
    buildLandMask(path, fips),
  );
  const blocksKey = await buildBlockTable(ctx, state);
  const plFileUrl = `${PL_ROOT}${plStateFolder(state)}${state.toLowerCase()}2020.pl.zip`;

  // Units of the state, corrected by data/unit-overrides.yaml.
  // Overrides run before state filtering so state-reassignment overrides move a unit to its
  // target FIPS state and added units appear in their state.
  const listedByPid6 = new Map(listing.rows.map((row) => [row.pid6, row]));
  const overridesByPid6 = new Map(overrides.map((row) => [row.pid6, row]));
  const overriddenRows = applyUnitOverrides(listing.rows, overrides, ctx.today).filter(
    (row) => row.fips_state === fips,
  );
  const mismatched = overriddenRows.filter((row) => row.state !== state).length;
  if (mismatched > 0) {
    ctx.log.warn('listing.state_mismatch', { state, count: mismatched });
  }
  const overrideNames = new Map(
    overrides.flatMap((row) =>
      row.name === undefined || !isUnitOverrideActive(row, ctx.today)
        ? []
        : [[row.pid6, row.name] as const],
    ),
  );
  const units: Unit[] = overriddenRows.map((row) => ({
    row,
    listed:
      overridesByPid6.get(row.pid6)?.fips_state !== undefined
        ? row
        : (listedByPid6.get(row.pid6) ?? row),
    kind: unitKind(row),
  }));
  for (const kind of UNIT_KINDS) {
    coverage.set(`units:${kind}`, units.filter((unit) => unit.kind === kind).length);
  }
  const loaded = new Set(units.map((unit) => unit.row.pid6));

  // Joins.
  const tiger: TigerGeoids = {
    county: geoids(layers, 'county'),
    place: geoids(layers, 'place'),
    cousub: geoids(layers, 'cousub'),
    concity: geoids(layers, 'concity'),
    unsd: geoids(layers, 'unsd'),
    elsd: geoids(layers, 'elsd'),
    scsd: geoids(layers, 'scsd'),
  };
  const schoolIds = schoolCrosswalk(
    school.map,
    nces.f33?.rows ?? null,
    (geoid) => tiger.unsd.has(geoid) || tiger.elsd.has(geoid) || tiger.scsd.has(geoid),
  );
  const joined = joinUnits(
    units.map((unit) => ({
      ...unit.row,
      kind: unit.kind,
      excludeFromJoinRate:
        !listedByPid6.has(unit.row.pid6) &&
        unit.row.fips_place === null &&
        (unit.kind === 'city' || unit.kind === 'township'),
    })),
    tiger,
    schoolIds.ids,
  );
  const refused = refusedPlaceOverrides(
    units.map((unit) => unit.row),
    overrides,
    joined,
  );
  if (refused.length > 0) {
    throw new UnitOverrideRefused(refused);
  }
  const rates = joinRateCheck(joined);
  checks.push(rates.joinRate, rates.schoolRate);
  if (!rates.schoolRate.passed) {
    ctx.log.warn('joins.school_rate_low', { state, detail: rates.schoolRate.detail });
  }
  for (const kind of JOIN_KINDS) {
    coverage.set(`join:${kind}:units`, joined.counts[kind].units);
    coverage.set(`join:${kind}:matched`, joined.counts[kind].matched);
  }
  const permille = schoolJoinPermille(joined);
  if (permille !== null) coverage.set('school_join_rate_permille', permille);
  coverage.set('district_shared', joined.shared.length);
  coverage.set(
    'school_join_nces_f33',
    units.filter((unit) => schoolIds.fromF33.has(unit.row.pid6) && joined.joins.has(unit.row.pid6))
      .length,
  );

  // Feature names, for district and jurisdiction names.
  const featureByKey = new Map<string, LayerFeature>();
  for (const [layer, list] of layers.features) {
    for (const feature of list) featureByKey.set(districtKey(layer, feature.geoid), feature);
  }
  const nameOf = (key: string): string | null => {
    const feature = featureByKey.get(key);
    if (feature === undefined) return null;
    return feature.namelsad;
  };

  // Exact districts: the features the loaded units use, and every state-wide feature.
  type Exact = {
    key: string;
    layer: LayerId;
    geoid: string;
    jurisdictionKey: string;
    level: Level;
  };
  const exact = new Map<string, Exact>();
  const exactByPid6 = new Map<string, string>();
  for (const [pid6, ref] of joined.joins) {
    const key = districtKey(ref.layer, ref.geoid);
    exactByPid6.set(pid6, key);
    const owner = joined.owners.get(featureId(ref));
    if (owner === pid6) {
      exact.set(key, {
        key,
        layer: ref.layer,
        geoid: ref.geoid,
        jurisdictionKey: unitKey(pid6),
        level: levelFor(ref.layer),
      });
    }
  }
  let undefinedSkipped = 0;
  for (const layer of STATE_WIDE_LAYERS) {
    for (const geoid of geoids(layers, layer)) {
      const key = districtKey(layer, geoid);
      if (isUndefinedDistrict(layer, geoid, featureByKey.get(key))) {
        undefinedSkipped += 1;
        continue;
      }
      exact.set(key, {
        key,
        layer,
        geoid,
        jurisdictionKey: stateKey(state),
        level: levelFor(layer),
      });
    }
  }
  ctx.log.info('districts.undefined_skipped', { state, count: undefinedSkipped });
  // Town boundaries for county sets (D-997). An unowned subdivision belongs to the state.
  // A city keeps its own PLACE district even when the town has a different code.
  const cityCousubRefs = cityCousubs(
    units.map((unit) => ({ ...unit.row, kind: unit.kind })),
    tiger,
    joined,
  );
  const townRefs = unjoinedConnecticutTowns(state, tiger.cousub, joined.owners);
  for (const ref of [...cityCousubRefs.values(), ...townRefs]) {
    const key = districtKey(ref.layer, ref.geoid);
    if (exact.has(key)) continue;
    exact.set(key, {
      key,
      layer: ref.layer,
      geoid: ref.geoid,
      jurisdictionKey: stateKey(state),
      level: levelFor(ref.layer),
    });
  }
  if (cityCousubRefs.size > 0) {
    ctx.log.info('districts.city_cousubs', { state, count: cityCousubRefs.size });
  }

  if (townRefs.length > 0) {
    ctx.log.info('districts.unjoined_towns', { state, count: townRefs.length });
  }
  const iaTownships = iowaTownshipCousubs(
    state,
    layers.features.get('cousub') ?? [],
    joined.owners,
  );
  const ksTownships = kansasTownshipCousubs(
    state,
    layers.features.get('cousub') ?? [],
    joined.owners,
  );
  const extraTownships = [...iaTownships, ...ksTownships];
  for (const township of extraTownships) {
    const key = districtKey('cousub', township.geoid);
    if (exact.has(key)) continue;
    exact.set(key, {
      key,
      layer: 'cousub',
      geoid: township.geoid,
      jurisdictionKey: key,
      level: 'local',
    });
  }
  if (iaTownships.length > 0) {
    coverage.set('units:ia_township_cousub', iaTownships.length);
    ctx.log.info('districts.ia_townships', { state, count: iaTownships.length });
  }
  if (ksTownships.length > 0) {
    coverage.set('units:ks_township_cousub', ksTownships.length);
    ctx.log.info('districts.ks_townships', { state, count: ksTownships.length });
  }

  // Approximate and fallback districts, and the county districts they stand in through.
  const unitNames = new Map<string, string>();
  for (const unit of units) {
    const ref = joined.joins.get(unit.row.pid6);
    const owned = ref !== undefined && joined.owners.get(featureId(ref)) === unit.row.pid6;
    const joinedName = owned ? nameOf(districtKey(ref.layer, ref.geoid)) : null;
    unitNames.set(
      unit.row.pid6,
      jurisdictionName(unit.listed.unit_name, joinedName, overrideNames.get(unit.row.pid6) ?? null),
    );
  }
  const extraCountiesByPid6 = new Map<string, readonly string[]>();
  for (const override of overrides) {
    if (
      override.extra_fips_counties !== undefined &&
      override.extra_fips_counties.length > 0 &&
      isUnitOverrideActive(override, ctx.today)
    ) {
      extraCountiesByPid6.set(override.pid6, override.extra_fips_counties);
    }
  }
  const approxUnits: ApproxUnit[] = units.map((unit) => {
    const extraCounties = extraCountiesByPid6.get(unit.row.pid6);
    return {
      pid6: unit.row.pid6,
      tab: unit.row.tab,
      fips_state: unit.row.fips_state,
      fips_county: unit.row.fips_county,
      ...(extraCounties !== undefined ? { extra_fips_counties: extraCounties } : {}),
      parent_pid6:
        unit.row.parent_pid6 !== null && loaded.has(unit.row.parent_pid6)
          ? unit.row.parent_pid6
          : null,
      kind: unit.kind,
      name: unitNames.get(unit.row.pid6) ?? unit.row.unit_name,
    };
  });
  const countyGeoids = new Set(
    (layers.features.get('county') ?? []).map((feature) => feature.geoid),
  );
  const { approx, unplaced } = planApproxDistricts({
    units: approxUnits,
    exactByPid6,
    countyGeoids,
  });
  coverage.set('approx_unplaced', unplaced.length);
  let viaOnly = 0;
  for (const district of approx) {
    for (const viaKey of approxViaKeys(district)) {
      if (exact.has(viaKey)) continue;
      if (!viaKey.startsWith('tiger:county:')) continue;
      const geoid = viaKey.slice('tiger:county:'.length);
      exact.set(viaKey, {
        key: viaKey,
        layer: 'county',
        geoid,
        jurisdictionKey: stateKey(state),
        level: 'county',
      });
      viaOnly += 1;
    }
  }
  if (viaOnly > 0) ctx.log.info('districts.via_only_counties', { state, count: viaOnly });
  // Every other county of the layer, as Kalawao County, which has no government in the listing and
  // no unit standing in through it: its party committees still stand in through it.
  const undrawn = undrawnCounties(countyGeoids, new Set(exact.keys()));
  for (const key of undrawn) {
    exact.set(key, {
      key,
      layer: 'county',
      geoid: key.slice('tiger:county:'.length),
      jurisdictionKey: stateKey(state),
      level: 'county',
    });
  }
  if (undrawn.length > 0)
    ctx.log.info('districts.unused_counties', { state, count: undrawn.length });

  // Geometry of the exact districts (PIPE-geometry steps 3 to 8).
  const wanted = new Map<string, { layer: LayerId; geoid: string }>();
  for (const district of exact.values())
    wanted.set(district.key, { layer: district.layer, geoid: district.geoid });
  const geometry = await buildGeometryRows({
    stateFips: fips,
    layers: layers.features,
    mask,
    wanted,
  });
  coverage.set('outline_dropped', geometry.droppedOutlines.length);
  ctx.log.info('geometry.display_unclipped', {
    state,
    count: geometry.unclippedDisplay.length,
    keys: geometry.unclippedDisplay.slice(0, UNCLIPPED_LOG_KEYS),
  });

  // Wards and sub-districts of the registered and verified discovered ArcGIS layers.
  const placeOwners = new Map<string, string>();
  const countyOwners = new Map<string, string>();
  const schoolOwners = new Map<string, string>();
  const cousubOwners = new Map<string, string>();
  const stateOwners = new Map<string, string>([[fips, stateKey(state)]]);
  const discoveredUnitContexts: DiscoveredArcGisUnitContext[] = [];
  const unitByPid6 = new Map(units.map((u) => [u.row.pid6, u]));
  for (const [pid6, ref] of joined.joins) {
    if (joined.owners.get(featureId(ref)) !== pid6) continue;
    const jKey = unitKey(pid6);
    const unit = unitByPid6.get(pid6);
    if (ref.layer === 'place' || ref.layer === 'concity') {
      placeOwners.set(ref.geoid, jKey);
      if (unit !== undefined) {
        discoveredUnitContexts.push({
          jurisdictionKey: jKey,
          kind: 'city',
          name: unitNames.get(unit.row.pid6) ?? unit.row.unit_name,
          geoid: ref.geoid,
          website: unit.row.web_address,
        });
      }
    } else if (ref.layer === 'cousub') {
      cousubOwners.set(ref.geoid, jKey);
    } else if (ref.layer === 'county') {
      countyOwners.set(ref.geoid, jKey);
      if (unit !== undefined) {
        discoveredUnitContexts.push({
          jurisdictionKey: jKey,
          kind: 'county',
          name: unitNames.get(unit.row.pid6) ?? unit.row.unit_name,
          geoid: ref.geoid,
          website: unit.row.web_address,
        });
      }
    } else {
      schoolOwners.set(ref.geoid, jKey);
      if (unit !== undefined) {
        discoveredUnitContexts.push({
          jurisdictionKey: jKey,
          kind: 'school_district',
          name: unitNames.get(unit.row.pid6) ?? unit.row.unit_name,
          geoid: ref.geoid,
          website: unit.row.web_address,
        });
      }
    }
  }
  const resolvedDiscovered = resolveDiscoveredArcGisBoundarySources({
    state,
    stateFips: fips,
    candidates: discoveredArcGis.candidates,
    units: discoveredUnitContexts,
    existingBoundarySources: boundaries,
    wholeUnitDistricts,
    verifiedOn: discoveredArcGis.verifiedOn,
  });
  if (resolvedDiscovered.entries.length > 0) {
    ctx.log.info('wards.discovered_arcgis', {
      state,
      resolved: resolvedDiscovered.entries.length,
      skipped: resolvedDiscovered.skipped,
    });
  }
  const previousWards = await loadPreviousWards(ctx, state);
  const wards = await buildWardDistricts(ctx, {
    entries: [...boundaries, ...resolvedDiscovered.entries],
    stateFips: fips,
    placeOwners,
    countyOwners,
    schoolOwners,
    cousubOwners,
    stateOwners,
    cousubFeatures: layers.features.get('cousub') ?? [],
    previousWards: previousWards.byUnit,
    mask,
  });
  coverage.set('ward_layer_failed', wards.failures.length);

  // Special districts of the registry layers (PIPE-registry-boundaries), before the stand-ins.
  const registries = await once(ctx, 'registries', () => loadRegistries());
  const countyFeatures = layers.features.get('county') ?? [];
  const placeFeatures = layers.features.get('place') ?? [];
  const registry = await registryDistricts(ctx, state, registries, registryUnits(approx), {
    stateFips: fips,
    mask,
    counties: new Map(countyFeatures.map((feature) => [feature.geoid, feature.coords])),
    countyNames: new Map(countyFeatures.map((feature) => [feature.geoid, feature.namelsad])),
    places: new Map(
      placeFeatures.map((feature) => [
        feature.geoid,
        { name: feature.namelsad, coords: feature.coords },
      ]),
    ),
  });
  for (const [name, value] of Object.entries(registry.counters)) coverage.set(name, value);

  // Voting districts of a rollout state, compared with VEST after their geometry (PIPE-precincts).
  const rollout = await once(ctx, 'rollout', () => loadPrecinctRollout());
  const precinctMaps = await once(ctx, 'precinctMaps', () => loadPrecinctMaps());
  const precincts = await votingDistrictLayer(ctx, state, {
    rollout: new Set(rollout.map((row) => row.state)),
    stateFips: fips,
    mask,
    blocksKey,
    plFileUrl,
    precinctMaps,
  });
  if (precincts !== null) {
    for (const [name, value] of Object.entries(precincts.counters)) coverage.set(name, value);
  }

  // Block sums and the PostGIS validity check over every lookup geometry.
  const sumByKey = new Map<string, { key: string; lookupWkbHex: string }>();
  const addSumInput = (item: { key: string; lookupWkbHex: string }): void => {
    if (!sumByKey.has(item.key)) sumByKey.set(item.key, item);
  };
  for (const [key, row] of geometry.rows) {
    if (row.lookup_wkb !== null) addSumInput({ key, lookupWkbHex: row.lookup_wkb });
  }
  for (const ward of wards.districts)
    addSumInput({ key: ward.key, lookupWkbHex: ward.lookupWkbHex });
  for (const district of registry.districts)
    addSumInput({ key: district.key, lookupWkbHex: district.lookupWkbHex });
  const sumInput = [...sumByKey.values()].sort((a, b) => byteOrder(a.key, b.key));
  const found = await runBlockSums({ runId: ctx.runId, blocksKey, districts: sumInput }, ctx);
  // A registry district PostGIS finds invalid is cleaned again alone, and held (counted, its unit
  // on its stand-in) when it is still invalid, so it never fails the state's geometry_valid.
  const shapes = await settleRegistryShapes(
    registry.districts,
    found,
    { stateFips: fips, mask },
    (districts) => runBlockSums({ runId: ctx.runId, blocksKey, districts }, ctx),
  );
  for (const [name, value] of Object.entries(shapes.counters)) coverage.set(name, value);
  if (shapes.held.length > 0) {
    ctx.log.warn('registries.held', {
      state,
      held: shapes.held.length,
      keys: shapes.held.slice(0, INVALID_DETAIL_KEYS),
    });
  }
  const settledWards = settleInvalidWardShapes(
    wards.districts,
    shapes.invalid,
    previousWards.byUnit,
  );
  for (const item of settledWards.preserved) {
    ctx.log.warn('wards.kept_last_good', item);
  }
  if (settledWards.droppedUnits.length > 0) {
    ctx.log.warn('wards.invalid_dropped', {
      state,
      units: settledWards.droppedUnits.slice(0, INVALID_DETAIL_KEYS),
    });
  }
  const balancedWards = filterBalancedWardDistricts(settledWards.districts, shapes.sums);
  if (balancedWards.held.length > 0) {
    ctx.log.warn('wards.population_unbalanced', {
      state,
      held: balancedWards.held.length,
      units: balancedWards.held.slice(0, INVALID_DETAIL_KEYS).map((h) => ({
        unit: h.unitGeoid,
        districts: h.districts,
        deviationPct: h.deviationPct,
      })),
    });
  }
  coverage.set(
    'ward_layer_preserved',
    (wards.preserved?.length ?? 0) + settledWards.preserved.length,
  );
  coverage.set('ward_unit_held_unbalanced', balancedWards.held.length);
  const wardByKey = new Map<string, WardDistrict>(
    balancedWards.kept.map((ward) => [ward.key, ward]),
  );
  const blockSums = { sums: shapes.sums, invalid: settledWards.remainingInvalid };
  const [wp7] = geometry.checks;
  const invalidKeys = [...blockSums.invalid].sort(byteOrder);
  const geometryPassed =
    (wp7?.passed ?? false) && invalidKeys.length === 0 && (precincts?.check.passed ?? true);
  checks.push({
    name: `geometry_valid:${state}`,
    passed: geometryPassed,
    detail: (
      (invalidKeys.length === 0
        ? (wp7?.detail ?? '')
        : `${wp7?.detail ?? ''}; PostGIS finds ${String(invalidKeys.length)} invalid: ${invalidKeys
            .slice(0, INVALID_DETAIL_KEYS)
            .join(', ')}`) +
      (precincts === null ? '' : `; voting districts: ${precincts.check.detail}`)
    ).slice(0, 2000),
  });

  // Populations of the exact districts.
  const index: AcsIndex = acs.rows === null ? new Map() : acsIndex(acs.rows, fips);
  const populationOf = (
    key: string,
    layer: LayerId | 'ward',
    geoid: string,
  ): DistrictPopulation | null => {
    if (layer !== 'ward' && acs.fileUrl !== null) {
      const found = acsPopulation(index, layer, geoid, acs.fileUrl, checkedAt);
      if (found !== null) return found;
    }
    const sum: BlockSum = blockSums.sums.get(key) ?? { p1: 0, p3: 0, blocks: 0 };
    return blockSumPopulation(sum, plFileUrl, checkedAt);
  };

  // Districts, fallbacks and geometry rows.
  const districts: BDistrict[] = [];
  const geometryRows: GeometryRow[] = [];
  for (const district of exact.values()) {
    const row = geometry.rows.get(district.key);
    if (row === undefined) continue; // missing or invalid: geometry_valid has failed
    const name =
      district.layer === 'state' ? (nameOf(district.key) ?? state) : nameOf(district.key);
    if (name === null) continue;
    districts.push(
      exactDistrictRow(
        {
          key: district.key,
          jurisdictionKey: district.jurisdictionKey,
          name,
          level: district.level,
        },
        row.geom_hash,
        populationOf(district.key, district.layer, district.geoid),
      ),
    );
    geometryRows.push(row);
  }
  for (const ward of wardByKey.values()) {
    districts.push(
      exactDistrictRow(
        {
          key: ward.key,
          jurisdictionKey: ward.jurisdictionKey,
          name: ward.name,
          level: ward.jurisdictionKey.startsWith('state:') ? 'state' : 'local',
        },
        ward.geometry.geom_hash,
        populationOf(ward.key, 'ward', ''),
      ),
    );
    geometryRows.push(ward.geometry);
  }
  // A registry district has no ACS row: its population is its block sum, as a ward's.
  const drawn = withRegistryDistricts(approx, shapes.districts, (key) =>
    populationOf(key, 'ward', ''),
  );
  for (const row of drawn.districts) districts.push(row);
  for (const row of drawn.geometry) geometryRows.push(row);
  for (const row of precincts?.districts ?? []) districts.push(row);
  for (const row of precincts?.geometry ?? []) geometryRows.push(row);
  const fallbacks: BDistrictFallback[] = [];
  let approxCount = 0;
  let parentCount = 0;
  for (const district of [...drawn.approx, ...(precincts?.unmapped ?? [])]) {
    const via = geometry.rows.get(district.via);
    const viaDisplay = geometry.display.get(district.via) ?? null;
    if (via === undefined || viaDisplay === null) {
      if (precincts?.unmapped?.includes(district))
        throw Error('Missing county outline for a reporting district');
      continue;
    }
    const extraViaRows: GeometryRow[] = [];
    const extraViaDisplays: MultiPolygonCoords[] = [];
    for (const extraKey of district.extraVias ?? []) {
      const extraRow = geometry.rows.get(extraKey);
      const extraDisp = geometry.display.get(extraKey) ?? null;
      if (extraRow !== undefined && extraDisp !== null) {
        extraViaRows.push(extraRow);
        extraViaDisplays.push(extraDisp);
      }
    }
    districts.push(approxDistrictRow(district));
    fallbacks.push(...fallbackRows(district));
    geometryRows.push(
      await approxGeometryRow(district, via, viaDisplay, extraViaRows, extraViaDisplays),
    );
    if (district.quality === 'county_approx') approxCount += 1;
    else parentCount += 1;
  }
  coverage.set('districts:exact', districts.length - approxCount - parentCount);
  coverage.set('districts:county_approx', approxCount);
  coverage.set('districts:parent_fallback', parentCount);

  // Websites (crawl class: a refusal by the crawl policy leaves them unchecked), and the sites
  // discovered for units with no listed address (D-320).
  const previous = await previousWebsites(ctx, state);
  const { websites, dotgovEdition } = await websiteStep(ctx, state, {
    units: units.map((unit) => {
      const ref = joined.joins.get(unit.row.pid6);
      const owned = ref !== undefined && joined.owners.get(featureId(ref)) === unit.row.pid6;
      const webAddress = unit.row.web_address;
      // A school unit the listing gives no address takes its NCES agency's directory website.
      const site = ncesSiteOf(
        { kind: unit.kind },
        schoolIds.ids.get(unit.row.pid6),
        nces.leas,
        checkedAt,
      );
      return {
        pid6: unit.row.pid6,
        name: unitNames.get(unit.row.pid6) ?? unit.row.unit_name,
        kind: unit.kind,
        city: unit.row.city,
        county: unit.row.county_area_name,
        zip: unit.row.zip,
        feature: owned ? { layer: ref.layer, geoid: ref.geoid } : null,
        listed: webAddress !== null || site !== null,
        webAddress,
        nces: site,
      };
    }),
    previous,
    coverage,
    checkedAt,
  });

  // Jurisdictions.
  const labelOf = (key: string | undefined): readonly [number, number] | null => {
    if (key === undefined) return null;
    return geometry.rows.get(key)?.label_point ?? null;
  };
  const budgeted = withComptroller(
    stateBudgets({
      state,
      fips,
      units: units.map((unit) => ({ pid6: unit.row.pid6, kind: unit.kind })),
      finance,
      schoolBudgets: await readSchoolBudgets(ctx),
      now: ctx.now,
    }),
    comptroller,
    units.map((unit) => ({
      pid6: unit.row.pid6,
      kind: unit.kind,
      name: unit.row.unit_name,
      county: unit.row.county_area_name,
    })),
    ctx.now,
  );
  const stateBudget = stateGovernmentBudget(finance, fips, ctx.now);
  recordBudgets(ctx, state, budgeted, stateBudget, coverage, checks);
  // Exact 1-to-1 TIGER school-district populations for jurisdiction population backfill.
  const districtByKey = new Map(districts.map((district) => [district.source_key, district]));
  const joinCountByDistrict = new Map<string, number>();
  for (const key of exactByPid6.values()) {
    joinCountByDistrict.set(key, (joinCountByDistrict.get(key) ?? 0) + 1);
  }
  const schoolPopulationOf = (pid6: string): JurisdictionPopulation | null => {
    const ref = joined.joins.get(pid6);
    if (ref === undefined || !SCHOOL_DISTRICT_LAYERS.has(ref.layer)) return null;
    const key = districtKey(ref.layer, ref.geoid);
    if (joinCountByDistrict.get(key) !== 1) return null;
    const district = districtByKey.get(key);
    const meta = district?.field_meta['population'];
    if (district === undefined || district.population === null || meta === undefined) return null;
    return { population: district.population, meta };
  };
  let parentUnmatched = 0;
  const jurisdictions: BJurisdiction[] = [];
  for (const unit of units) {
    const { pid6 } = unit.row;
    let parentKey: string | null = null;
    if (unit.row.tab === 'DEP School Dist') {
      if (unit.row.parent_pid6 !== null && loaded.has(unit.row.parent_pid6)) {
        parentKey = unitKey(unit.row.parent_pid6);
      } else {
        parentUnmatched += 1;
      }
    }
    jurisdictions.push(
      unitJurisdictionRow({
        state,
        kind: unit.kind,
        listed: unit.listed,
        name: unitNames.get(pid6) ?? unit.row.unit_name,
        parentKey,
        website: websites.get(pid6) ?? null,
        register,
        budget: budgeted.budgets.get(pid6) ?? null,
        label: labelOf(exactByPid6.get(pid6)),
        districtPopulation: unit.kind === 'school_district' ? schoolPopulationOf(pid6) : null,
        checkedAt,
      }),
    );
  }
  coverage.set('parent_unmatched', parentUnmatched);
  if (extraTownships.length > 0) {
    const countyKeyByGeoid = new Map<string, string>();
    for (const unit of units) {
      if (unit.kind === 'county' && unit.row.fips_county !== null) {
        countyKeyByGeoid.set(
          `${unit.row.fips_state}${unit.row.fips_county}`,
          unitKey(unit.row.pid6),
        );
      }
    }
    for (const township of extraTownships) {
      const key = districtKey('cousub', township.geoid);
      const district = districtByKey.get(key);
      const popMeta = district?.field_meta['population'];
      jurisdictions.push(
        cousubTownshipJurisdictionRow({
          state,
          geoid: township.geoid,
          name: township.namelsad,
          parentKey: countyKeyByGeoid.get(township.geoid.slice(0, 5)) ?? null,
          population:
            district !== undefined && district.population !== null && popMeta !== undefined
              ? { value: district.population, meta: popMeta }
              : null,
          register,
          label: labelOf(key),
          checkedAt,
        }),
      );
    }
  }
  const stateDistrict = districtKey('state', fips);
  const statePopulation =
    acs.fileUrl === null ? null : acsPopulation(index, 'state', fips, acs.fileUrl, checkedAt);
  jurisdictions.push(
    withBudget(
      stateJurisdictionRow({
        state,
        name: nameOf(stateDistrict) ?? stateByCode(state).name,
        population:
          statePopulation === null
            ? null
            : { value: statePopulation.population, meta: statePopulation.meta },
        register,
        label: labelOf(stateDistrict),
        checkedAt,
      }),
      stateBudget,
    ),
  );
  const existingJurisdictionKeys = new Set(jurisdictions.map((row) => row.source_key));
  const orRegisterUnits =
    state === 'OR'
      ? await resolveOregonRegisterAddedUnits(
          ctx,
          [
            ...jurisdictions.map((row) => row.name),
            ...addedUnits.filter((u) => u.state === 'OR').map((u) => u.name),
          ],
          new Set([
            ...existingJurisdictionKeys,
            ...addedUnits.filter((u) => u.state === 'OR').map((u) => u.key),
          ]),
        )
      : [];
  const addedJurisdictions = emitAddedUnitJurisdictions({
    addedUnits: [...addedUnits, ...orRegisterUnits],
    state,
    existingKeys: existingJurisdictionKeys,
    register,
    checkedAt,
  });
  if (addedJurisdictions.length > 0) {
    jurisdictions.push(...addedJurisdictions);
    coverage.set('units:added', addedJurisdictions.length);
  }
  if (orRegisterUnits.length > 0) {
    coverage.set('units:or_register_added', orRegisterUnits.length);
  }

  for (const id of needsSeed) {
    coverage.set(`dataset_needs_seed:${id}`, 1);
    checks.push({ name: `dataset:${id}`, passed: false, detail: 'needs_seed' });
  }

  const staffed = attachEmployees(aspep, state, jurisdictions, ctx.now);
  coverage.set(EMPLOYEES_COUNTER, staffed.withValue);
  const finalJurisdictions =
    state === 'WA' ? applyWaEndedJurisdictions(staffed.rows, ctx.now.toISOString()) : staffed.rows;

  // Writing, in the stage's order, each file sorted by its key.
  finalJurisdictions.sort((a, b) => byteOrder(a.source_key, b.source_key));
  districts.sort((a, b) => byteOrder(a.source_key, b.source_key));
  fallbacks.sort((a, b) => byteOrder(a.source_key, b.source_key));
  geometryRows.sort((a, b) => byteOrder(a.source_key, b.source_key));
  const files = [
    await opts.out.writeRows('jurisdictions', finalJurisdictions),
    await opts.out.writeRows('districts', districts),
    await opts.out.writeRows('district_fallbacks', fallbacks),
    await opts.out.writeRows('geometry', geometryRows),
    await opts.out.writeRows('coverage', coverage.rows()),
  ];
  if (precincts !== null) {
    files.push(await opts.out.writeRows(VTD_COUNTIES_FILE, precincts.counties));
  }
  await writeBudgetConflicts(ctx, state, budgeted.conflicts);
  const publicDetail = await collectAndWritePublicDetail(ctx, {
    state,
    fips,
    pid6s: loaded,
    finance,
  });
  const used: [string, string][] = [
    [LISTING_DATASET, LISTING_EDITION],
    [TIGER_DATASET, TIGER_EDITION],
    [CB_STATE_DATASET, CB_STATE_EDITION],
    [SCHOOL_FINANCE_DATASET, SCHOOL_FINANCE_EDITION],
    [ACS_DATASET, ACS_EDITION],
    [PL_DATASET, PL_EDITION],
  ];
  if (nces.f33 !== null) used.push([F33.dataset, F33.edition]);
  if (nces.leas !== null) used.push([CCD_LEA.dataset, CCD_LEA.edition]);
  for (const [dataset, edition] of finance.used) used.push([dataset, edition]);
  for (const [dataset, edition] of aspep.used) used.push([dataset, edition]);
  for (const [dataset, edition] of comptroller.used) used.push([dataset, edition]);
  for (const [dataset, edition] of publicDetail.employmentUsed) used.push([dataset, edition]);
  if (dotgovEdition !== null) used.push([DOTGOV_DATASET, dotgovEdition]);
  for (const [dataset, edition] of precincts?.used ?? []) used.push([dataset, edition]);
  if (!ctx.bucket.dryRun) {
    const precinctMaps = await once(ctx, 'precinctMaps', () => loadPrecinctMaps());
    const pid6ToState = new Map<string, string>();
    for (const row of listing.rows) {
      if (row.state !== null) {
        pid6ToState.set(row.pid6, row.state);
      }
    }
    await recordStateBaseConfigHash(ctx, state, { overrides, precinctMaps, pid6ToState });
  }
  return { files, checks, datasets: datasetEntries(ctx, used) };
}

/**
 * The Census step's budgets with the state's own finance reports applied by the two-source rule
 * (sources/state-comptroller-budgets.ts); the counters gain the reconciliation's, and the budget
 * and conflict counts follow the new figures.
 */
function withComptroller(
  budgeted: StateBudgets,
  comptroller: ComptrollerInputs,
  units: readonly ListedUnit[],
  now: Date,
): StateBudgets {
  if (comptroller.totals.length === 0) return budgeted;
  const reconciled = reconcileBudgets(
    {
      units,
      budgets: budgeted.budgets,
      conflicts: budgeted.conflicts,
      totals: comptroller.totals,
    },
    now,
  );
  const counters = new Map(budgeted.counters);
  for (const [name, value] of reconciled.counters) counters.set(name, value);
  counters.set('budgets:with_budget', reconciled.budgets.size);
  counters.set('budgets:conflicts', reconciled.conflicts.length);
  return { ...budgeted, budgets: reconciled.budgets, conflicts: reconciled.conflicts, counters };
}

/** The listing's names and counties of a refreshed state's units; none when the listing is gone. */
async function listedUnitsOf(
  ctx: RunContext,
  fips: string,
  units: readonly { readonly pid6: string; readonly kind: UnitKind }[],
): Promise<ListedUnit[]> {
  const kinds = new Map(units.map((unit) => [unit.pid6, unit.kind]));
  const out: ListedUnit[] = [];
  try {
    for await (const row of readParsedListing(ctx, LISTING_EDITION)) {
      const kind = row.fips_state === fips ? kinds.get(row.pid6) : undefined;
      if (kind !== undefined) {
        out.push({ pid6: row.pid6, kind, name: row.unit_name, county: row.county_area_name });
      }
    }
  } catch (error) {
    if (!(error instanceof DatasetFileMissingError)) throw error;
    ctx.log.warn('budgets.listing_missing', { edition: LISTING_EDITION });
    return [];
  }
  return out;
}

/** The coverage counter of the state government's budget: 1 when the state row carries one. */
export const STATE_GOVERNMENT_BUDGET_COUNTER = 'budgets:state_government';

/** The Census Bureau's type code of a state government in the unit files. */
const STATE_GOVERNMENT_TYPE = 0;

/**
 * The state government's budget: its total expenditure (direct plus intergovernmental) computed
 * from its type 0 lines in the Individual Unit Files, by the same item codes as a local unit's,
 * from the newest file whose state government states an expenditure line. Null when an item code
 * is not classified, when a file holds more than one state government for the state, when none
 * states expenditure, or when its net total is negative. Pure: reads no clock and writes nothing.
 */
export function stateGovernmentBudget(
  finance: GovFinanceInputs,
  fips: string,
  now: Date,
): Budget | null {
  if (finance.unknownCodes.length > 0) return null;
  for (const file of finance.unitFiles) {
    const governments = [...(file.sums.units.get(fips)?.values() ?? [])].filter(
      (unit) => unit.type === STATE_GOVERNMENT_TYPE,
    );
    if (governments.length > 1) return null;
    const [unit] = governments;
    if (unit === undefined || unit.expenditureItems === 0 || isUnitImputed(unit)) continue;
    const thousands = totalThousands(unit);
    // Expenditure is net of recoveries; a net negative total is no budget.
    if (thousands < 0) return null;
    const resolved = resolve(
      'budget_cents',
      [
        {
          kind: 'computed',
          value: thousands * UNIT_FILE_LAYOUT.centsPerUnit,
          source_url: file.spec.url,
          quote: `PID6 ${unit.pid6}: total expenditure ${String(thousands)} (${String(unit.year)})`,
          rule_citation: TOTAL_EXPENDITURE_CITATION,
          checked_at: file.checkedAt,
        },
      ],
      now,
      { keepSources: true },
    );
    return typeof resolved.value === 'number' && resolved.meta !== null
      ? { cents: resolved.value, year: unit.year, meta: resolved.meta }
      : null;
  }
  return null;
}

/** The budget step's checks and counters, added to the state's; the outcome is logged. */
function recordBudgets(
  ctx: RunContext,
  state: string,
  budgeted: StateBudgets,
  stateBudget: Budget | null,
  coverage: Coverage,
  checks: Check[],
): void {
  for (const [name, value] of budgeted.counters) coverage.set(name, value);
  coverage.set(STATE_GOVERNMENT_BUDGET_COUNTER, stateBudget === null ? 0 : 1);
  checks.push(...budgeted.checks);
  ctx.log.info('budgets.state', {
    state,
    stateTotalPassed: budgeted.stateTotal.passed,
    diffPermille: budgeted.stateTotal.diffPermille,
    computedThousands: budgeted.stateTotal.computedThousands,
    publishedThousands: budgeted.stateTotal.publishedThousands,
    budgets: budgeted.budgets.size,
    computed: budgeted.counters.get('budgets:computed') ?? 0,
    schoolFile: budgeted.counters.get('budgets:school_file') ?? 0,
    conflicts: budgeted.conflicts.length,
    stateGovernment: stateBudget !== null,
  });
}

// ---------------------------------------------------------------------------------------------
// The budget refresh

/** `base --refresh budgets` for a state with no complete stage 1 output, or for the nation. */
export class BudgetRefreshError extends Error {
  override readonly name = 'BudgetRefreshError';
}

/** Any stored row, passed through unchanged. */
const StoredRowSchema = z.custom<Record<string, unknown>>(
  (value) => typeof value === 'object' && value !== null && !Array.isArray(value),
);

/**
 * A jurisdiction row with its three budget fields replaced: `budget_cents`, `budget_year` and the
 * `budget_cents` entry of `field_meta`, which keeps its place among the other entries.
 */
export function withBudget(row: BJurisdiction, budget: Budget | null): BJurisdiction {
  const fieldMeta: FieldMetaMap = {};
  let placed = false;
  for (const [key, value] of Object.entries(row.field_meta)) {
    if (key === 'budget_cents') {
      if (budget !== null) fieldMeta[key] = budget.meta;
      placed = true;
    } else {
      fieldMeta[key] = value;
    }
  }
  if (!placed && budget !== null) fieldMeta['budget_cents'] = budget.meta;
  return BJurisdictionSchema.parse({
    ...row,
    budget_cents: budget?.cents ?? null,
    budget_year: budget?.year ?? null,
    field_meta: fieldMeta,
  });
}

/**
 * `base --refresh budgets` (PIPE-budgets): from the state's newest complete stage 1 output,
 * recomputes the budgets and writes the same files, in the same order, with only the three budget
 * fields of `jurisdictions` and the budget counters of `coverage` changed; writes the state's
 * conflict rows. The runner writes the new `_meta.json`, whose checks and datasets are the old
 * ones with the budget step's replaced. Every stored file is checked against its sha256 as it is
 * read.
 */
export async function refreshBudgets(
  ctx: RunContext,
  state: string,
  opts: StageOptions,
): Promise<StageResult> {
  if (state === NATION_STATE) {
    throw new BudgetRefreshError('the nation has no budget to refresh');
  }
  const { fips } = stateByCode(state);
  const meta = await readStageMeta(ctx.bucket, 's01-base', state);
  if (meta === null) {
    throw new BudgetRefreshError(`${state} has no complete stage 1 output`);
  }
  const rows: BJurisdiction[] = [];
  for await (const row of readStageRows(
    ctx.bucket,
    's01-base',
    state,
    'jurisdictions',
    BJurisdictionSchema,
  )) {
    rows.push(row);
  }
  const unitKinds: ReadonlySet<string> = new Set(UNIT_KINDS);
  const units = rows.flatMap((row) =>
    row.census_id !== null && unitKinds.has(row.kind)
      ? [{ pid6: row.census_id, kind: row.kind as UnitKind }]
      : [],
  );
  const finance = await once(ctx, 'finance', () => readGovFinance(ctx));
  const comptroller = await readComptroller(ctx, state);
  const budgeted = withComptroller(
    stateBudgets({
      state,
      fips,
      units,
      finance,
      schoolBudgets: await readSchoolBudgets(ctx),
      now: ctx.now,
    }),
    comptroller,
    feedsOf(state).length === 0 ? [] : await listedUnitsOf(ctx, fips, units),
    ctx.now,
  );
  const coverage = new Coverage();
  for await (const row of readStageRows(
    ctx.bucket,
    's01-base',
    state,
    'coverage',
    CoverageRowSchema,
  )) {
    if (!BUDGET_COUNTER.test(row.name)) coverage.set(row.name, row.value);
  }
  const checks: Check[] = meta.checks.filter((check) => !check.name.startsWith('finance_'));
  const stateBudget = stateGovernmentBudget(finance, fips, ctx.now);
  recordBudgets(ctx, state, budgeted, stateBudget, coverage, checks);

  const files: StageResult['files'][number][] = [];
  for (const file of meta.files) {
    if (file.name === 'jurisdictions') {
      files.push(
        await opts.out.writeRows(
          file.name,
          rows.map((row) => {
            if (row.kind === 'state' && row.source_key === stateKey(state)) {
              return withBudget(row, stateBudget);
            }
            return row.census_id === null || !unitKinds.has(row.kind)
              ? row
              : withBudget(row, budgeted.budgets.get(row.census_id) ?? null);
          }),
        ),
      );
    } else if (file.name === 'coverage') {
      files.push(await opts.out.writeRows(file.name, coverage.rows()));
    } else {
      files.push(
        await opts.out.writeRows(
          file.name,
          readStageRows(ctx.bucket, 's01-base', state, file.name, StoredRowSchema),
        ),
      );
    }
  }
  await writeBudgetConflicts(ctx, state, budgeted.conflicts);
  const publicDetail = await collectAndWritePublicDetail(ctx, {
    state,
    fips,
    pid6s: new Set(units.map((u) => u.pid6)),
    finance,
  });
  const datasets: Record<string, StageResult['datasets'][string]> = { ...meta.datasets };
  Object.assign(datasets, datasetEntries(ctx, finance.used));
  Object.assign(datasets, datasetEntries(ctx, comptroller.used));
  Object.assign(datasets, datasetEntries(ctx, publicDetail.employmentUsed));
  return { files, checks, datasets };
}

// ---------------------------------------------------------------------------------------------
// Websites (step 10) and `base --part websites`

/** The coverage counters of step 10: `base --part websites` recomputes these and keeps the rest. */
export const WEBSITE_COUNTERS: readonly string[] = [
  'units_with_website',
  'units_website_from_nces',
  'units_website_valid',
  'website_invalid',
  'website_unchecked',
  ...DISCOVERY_COUNTERS,
];

type WebsiteUnit = DiscoveryUnit & {
  readonly webAddress: string | null;
  /** The NCES directory's website of a school unit whose listing row gives none, else null. */
  readonly nces: NcesWebsite | null;
};
type Site = { url: string; meta: FieldMetaRow };

/**
 * The NCES directory's website of an operating school unit, or null: the agency is the one the
 * school crosswalk names for the unit (D-311). Used both when the Census listing gives no address
 * and as a fallback when a listed Census address is dead.
 */
function ncesSiteOf(
  unit: { readonly kind: string },
  leaid: string | undefined,
  leas: ReadonlyMap<string, CcdLea> | null,
  checkedAt: string,
): NcesWebsite | null {
  if (unit.kind !== 'school_district') return null;
  return ncesWebsite(leaid === undefined ? undefined : leas?.get(leaid), checkedAt);
}

export type RecordedBody = {
  readonly cacheKey: string;
  readonly contentType: string | null;
  readonly sha256: string;
  readonly finalUrl: string;
  readonly status: number;
  readonly etag: string | null;
  readonly lastModified: string | null;
};

/**
 * A fetcher that passes every request on and remembers where each answered page's body is, so the
 * home page a validation fetched — whether listed or discovered — is read from the cache and
 * indexed without requesting it a second time.
 */
export function bodyRecorder(fetcher: Fetcher): {
  fetcher: Fetcher;
  body(url: string): RecordedBody | undefined;
} {
  const bodies = new Map<string, RecordedBody>();
  const remember = (url: string, entry: RecordedBody): void => {
    bodies.set(url, entry);
    try {
      const parsed = new URL(url);
      bodies.set(`${parsed.origin}${parsed.pathname}`, entry);
    } catch {
      // Ignore unparseable URL keys.
    }
  };
  return {
    fetcher: {
      async fetch(req) {
        const result = await fetcher.fetch(req);
        if (result.kind === 'ok') {
          const entry: RecordedBody = {
            cacheKey: result.cacheKey,
            contentType: result.contentType,
            sha256: result.sha256,
            finalUrl: result.finalUrl,
            status: result.status,
            etag: result.etag,
            lastModified: result.lastModified,
          };
          remember(req.url, entry);
          remember(result.finalUrl, entry);
        }
        return result;
      },
      download: (req, key) => fetcher.download(req, key),
      stream: (req, consume) => fetcher.stream(req, consume),
    },
    body: (url) => {
      const direct = bodies.get(url);
      if (direct !== undefined) return direct;
      try {
        const parsed = new URL(url);
        return bodies.get(`${parsed.origin}${parsed.pathname}`);
      } catch {
        return undefined;
      }
    },
  };
}

const VALID_SHA256 = /^[0-9a-f]{64}$/;
const HTML_CONTENT_TYPE = /^(?:text\/html|application\/xhtml\+xml)\b/i;

/**
 * Merges newly validated unit home-page cache entries (both listed and discovered) into the
 * state's page index so downstream contact and local stages can read them from cache with zero
 * additional HTTP requests. Never overwrites a fresher crawl entry that already carries a body.
 */
async function persistValidatedHomePages(
  ctx: RunContext,
  state: string,
  websites: ReadonlyMap<string, Site | null>,
  recorder: { body(url: string): RecordedBody | undefined },
  checkedAt: string,
): Promise<void> {
  if (ctx.bucket.dryRun) return;
  const pending: PageIndexRow[] = [];
  for (const [pid6, site] of websites) {
    if (site === null) continue;
    const found = recorder.body(site.url);
    if (
      found === undefined ||
      found.status !== 200 ||
      !VALID_SHA256.test(found.sha256) ||
      !HTML_CONTENT_TYPE.test(found.contentType ?? '')
    ) {
      continue;
    }
    let host: string;
    try {
      host = new URL(site.url).hostname.toLowerCase();
    } catch {
      continue;
    }
    const parsed = PageIndexRowSchema.safeParse({
      url: site.url,
      host,
      jurisdiction_key: unitKey(pid6),
      kind: 'html',
      status: found.status,
      etag: found.etag,
      last_modified: found.lastModified,
      raw_sha256: found.sha256,
      text_sha256: null,
      fetched_at: checkedAt,
      checked_at: checkedAt,
      selected: true,
      reason: 'unit_home_validated',
    });
    if (parsed.success) {
      pending.push(parsed.data);
    }
  }
  if (pending.length === 0) return;

  const existing = new Map(await readPageIndex(ctx.bucket, state));
  let added = 0;
  for (const row of pending) {
    const prior = existing.get(row.url);
    if (
      prior !== undefined &&
      prior.raw_sha256 !== null &&
      prior.checked_at !== null &&
      prior.checked_at >= (row.checked_at ?? '')
    ) {
      continue;
    }
    existing.set(row.url, row);
    added += 1;
  }
  if (added > 0) {
    await writePageIndex(ctx.bucket, state, [...existing.values()]);
  }
}

const dotgovLoads = new WeakMap<
  RunContext,
  Promise<{ edition: DotgovEdition; rows: readonly DotgovRow[] } | null>
>();

/** The registry's local rows, read once per run; null when no edition can be read. */
function dotgovOnce(
  ctx: RunContext,
): Promise<{ edition: DotgovEdition; rows: readonly DotgovRow[] } | null> {
  let found = dotgovLoads.get(ctx);
  if (found === undefined) {
    found = loadDotgov(ctx).catch((error: unknown) => {
      if (!(error instanceof DotgovFormatError)) throw error;
      ctx.log.warn('websites.dotgov_unreadable', { reason: error.message });
      return null;
    });
    dotgovLoads.set(ctx, found);
  }
  return found;
}

/** The state's Wikidata items with one official website; null when the query failed. */
async function wikidataSites(
  ctx: RunContext,
  state: string,
): Promise<readonly OfficialWebsite[] | null> {
  try {
    return await officialWebsites(ctx, stateByCode(state).fips);
  } catch (error) {
    if (!(error instanceof WikidataQueryError)) throw error;
    ctx.log.warn('websites.wikidata_failed', { state, reason: error.reason });
    return null;
  }
}

/**
 * Step 10 (D-310, D-320): each listed address, and the NCES directory's address of a school unit
 * the listing gives none, is validated; for each unit with neither, a site the .gov registry or the
 * unit's Wikidata item names is kept when it validates and names the unit. Sets the step's
 * coverage counters and returns each unit's website and the registry edition read.
 */
async function websiteStep(
  ctx: RunContext,
  state: string,
  input: {
    readonly units: readonly WebsiteUnit[];
    readonly previous: ReadonlyMap<string, { url: string; meta: FieldMetaRow | null }>;
    readonly coverage: Coverage;
    readonly checkedAt: string;
  },
): Promise<{ websites: Map<string, Site | null>; dotgovEdition: string | null }> {
  const { coverage, checkedAt, previous } = input;
  const websites = new Map<string, Site | null>();
  const recorder = bodyRecorder(ctx.fetcher);
  for (const name of WEBSITE_COUNTERS) coverage.set(name, 0);
  const withWebsite = input.units.filter((unit) => unit.webAddress !== null || unit.nces !== null);
  coverage.set('units_with_website', withWebsite.length);
  const clearedForDiscovery = new Set<string>();
  await pool(withWebsite, WEBSITE_CONCURRENCY, async (unit) => {
    const primaryFromNces = unit.webAddress === null;
    const primaryAddress = unit.webAddress ?? unit.nces?.address ?? '';
    const ncesFallback = unit.nces;
    const ipedsOffer = ipedsWebsiteForUnit(unit.pid6, checkedAt, state);
    const preferIpedsDistrictOffice =
      !primaryFromNces &&
      ipedsOffer !== null &&
      ipedsOffer.sector === 0 &&
      websiteRequestUrl(ipedsOffer.address) !== websiteRequestUrl(primaryAddress);

    let verdict = preferIpedsDistrictOffice
      ? await validateWebsiteWithHygiene(
          recorder.fetcher,
          { webAddress: ipedsOffer.address, unitId: unit.pid6, state, kind: unit.kind ?? null },
          state,
          { bucket: ctx.bucket },
        )
      : await validateWebsiteWithHygiene(
          recorder.fetcher,
          { webAddress: primaryAddress, unitId: unit.pid6, state, kind: unit.kind ?? null },
          state,
          { bucket: ctx.bucket },
        );
    let usedNces = primaryFromNces;
    let usedIpeds = preferIpedsDistrictOffice && verdict.kind === 'valid';
    let freshMeta = (): FieldMetaRow =>
      usedIpeds && ipedsOffer !== null
        ? ipedsOffer.meta
        : primaryFromNces && ncesFallback !== null
          ? ncesFallback.meta
          : websiteMeta(unit.pid6, primaryAddress, checkedAt);

    // If the SECTOR 0 district-office candidate did not validate, fall back to the listed address.
    if (preferIpedsDistrictOffice && verdict.kind !== 'valid') {
      verdict = await validateWebsiteWithHygiene(
        recorder.fetcher,
        { webAddress: primaryAddress, unitId: unit.pid6, state, kind: unit.kind ?? null },
        state,
        { bucket: ctx.bucket },
      );
      usedIpeds = false;
    }

    // When a school district's Census listing address is dead, fall back to its operating NCES
    // directory website if NCES provides a different URL.
    if (
      !primaryFromNces &&
      verdict.kind === 'invalid' &&
      ncesFallback !== null &&
      websiteRequestUrl(ncesFallback.address) !== websiteRequestUrl(primaryAddress)
    ) {
      const fallbackVerdict = await validateWebsiteWithHygiene(
        recorder.fetcher,
        { webAddress: ncesFallback.address, unitId: unit.pid6, state, kind: unit.kind ?? null },
        state,
        { bucket: ctx.bucket },
      );
      if (fallbackVerdict.kind !== 'invalid') {
        verdict = fallbackVerdict;
        usedNces = true;
        freshMeta = () => ncesFallback.meta;
      }
    }

    // When a public college board's listed Census address is dead, fall back to its IPEDS HD2024
    // official website if IPEDS provides a different URL.
    if (
      !usedIpeds &&
      !preferIpedsDistrictOffice &&
      verdict.kind === 'invalid' &&
      ipedsOffer !== null &&
      websiteRequestUrl(ipedsOffer.address) !== websiteRequestUrl(primaryAddress)
    ) {
      const fallbackVerdict = await validateWebsiteWithHygiene(
        recorder.fetcher,
        { webAddress: ipedsOffer.address, unitId: unit.pid6, state, kind: unit.kind ?? null },
        state,
        { bucket: ctx.bucket },
      );
      if (fallbackVerdict.kind !== 'invalid') {
        verdict = fallbackVerdict;
        usedIpeds = true;
        freshMeta = () => ipedsOffer.meta;
      }
    }

    if (usedNces) {
      coverage.add('units_website_from_nces');
    }
    if (usedIpeds) {
      coverage.add('website_discovered:ipeds');
    }
    const before = previous.get(unitKey(unit.pid6)) ?? null;
    const outcome = websiteOutcome(verdict, before?.url ?? null);
    coverage.add(outcome.counter);
    if (outcome.website === null) {
      websites.set(unit.pid6, null);
      if (verdict.kind === 'invalid' && verdict.needsDiscovery === true) {
        clearedForDiscovery.add(unit.pid6);
      }
    } else if (outcome.kept && before !== null) {
      websites.set(unit.pid6, { url: outcome.website, meta: before.meta ?? freshMeta() });
    } else {
      websites.set(unit.pid6, { url: outcome.website, meta: freshMeta() });
    }
  });

  const unlisted = input.units.filter(
    (unit) =>
      (unit.webAddress === null && unit.nces === null) || clearedForDiscovery.has(unit.pid6),
  );
  if (unlisted.length === 0) {
    await persistValidatedHomePages(ctx, state, websites, recorder, checkedAt);
    return { websites, dotgovEdition: null };
  }
  const discoveryUnits =
    clearedForDiscovery.size === 0
      ? input.units
      : input.units.map((unit) =>
          clearedForDiscovery.has(unit.pid6) ? { ...unit, listed: false } : unit,
        );
  const dotgov = await dotgovOnce(ctx);
  const wikidata = unlisted.some((unit) => wikidataCode(unit.feature) !== null)
    ? await wikidataSites(ctx, state)
    : [];
  const staticIpeds = ipedsCollegeBoardsForState(state);
  const existingIpedsPid6s = new Set(
    staticIpeds.map((entry) => entry.unit.replace(/^census:/u, '')),
  );
  const liveIpeds = await resolveLiveIpedsCollegeBoards(ctx, {
    state,
    units: unlisted.map((unit) => ({
      pid6: unit.pid6,
      state,
      name: unit.name,
      webAddress: unit.webAddress,
      zip: unit.zip ?? null,
      address1: unit.address1 ?? null,
    })),
    existingPid6s: existingIpedsPid6s,
  });
  const ipedsEntries = liveIpeds.length > 0 ? [...staticIpeds, ...liveIpeds] : staticIpeds;
  const discovered = await discoverWebsites({
    state,
    units: discoveryUnits,
    dotgov: dotgov === null ? null : { sourceUrl: dotgov.edition.sourceUrl, rows: dotgov.rows },
    wikidata,
    ipeds: ipedsEntries,
    validate: (address) =>
      validateWebsite(recorder.fetcher, address, state, { bucket: ctx.bucket }),
    fetchHome: async (address) => {
      const url = websiteRequestUrl(address);
      const found = url === null ? undefined : recorder.body(url);
      if (found === undefined) return null;
      const bytes = await ctx.bucket.getBytes(found.cacheKey);
      return bytes === null ? null : decodeHtml(bytes, found.contentType);
    },
    previous: (pid6): DiscoveredSite | null => {
      const before = previous.get(unitKey(pid6));
      return before?.meta == null ? null : { url: before.url, meta: before.meta };
    },
    checkedAt,
    count: (counter) => {
      coverage.add(counter);
    },
  });
  for (const [pid6, site] of discovered) websites.set(pid6, site);
  await persistValidatedHomePages(ctx, state, websites, recorder, checkedAt);
  ctx.log.info('websites.discovery', {
    state,
    units: unlisted.length,
    ...Object.fromEntries(DISCOVERY_COUNTERS.map((name) => [name, coverage.get(name)])),
  });
  return { websites, dotgovEdition: dotgov?.edition.edition ?? null };
}

/** `base --part websites` for a state with no complete stage 1 output, or for the nation. */
export class WebsiteRefreshError extends Error {
  override readonly name = 'WebsiteRefreshError';
}

/**
 * A jurisdiction row with its website and the `website` entry of `field_meta` replaced. The entry
 * keeps its place, or takes the place a base run gives it: after `population`, before the rest.
 */
export function withWebsite(row: BJurisdiction, site: Site | null): BJurisdiction {
  const fieldMeta: FieldMetaMap = {};
  const had = 'website' in row.field_meta;
  let placed = false;
  for (const [key, value] of Object.entries(row.field_meta)) {
    if (key === 'website') {
      if (site !== null) fieldMeta[key] = site.meta;
      placed = true;
      continue;
    }
    if (!had && !placed && site !== null && key !== 'population') {
      fieldMeta['website'] = site.meta;
      placed = true;
    }
    fieldMeta[key] = value;
  }
  if (!placed && site !== null) fieldMeta['website'] = site.meta;
  return BJurisdictionSchema.parse({ ...row, website: site?.url ?? null, field_meta: fieldMeta });
}

const listingLoads = new WeakMap<RunContext, Promise<readonly ParsedListingRow[]>>();

/** The parsed national listing of the edition stage 1 reads, read once per run. */
function parsedListingOnce(ctx: RunContext): Promise<readonly ParsedListingRow[]> {
  let found = listingLoads.get(ctx);
  if (found === undefined) {
    found = (async () => {
      const rows: ParsedListingRow[] = [];
      for await (const row of readParsedListing(ctx, LISTING_EDITION)) rows.push(row);
      return rows;
    })();
    listingLoads.set(ctx, found);
  }
  return found;
}

const DistrictOwnerSchema = z.looseObject({
  source_key: z.string(),
  jurisdiction_key: z.string(),
  geometry_quality: z.string(),
});
const TIGER_KEY = /^tiger:([a-z0-9]+):(\d+)$/;
const SCHOOL_LAYERS: ReadonlySet<string> = new Set(['unsd', 'elsd', 'scsd']);

/**
 * The NCES agency of each school unit in a websites refresh, and the directory it reads (D-311):
 * the school district the unit owns in the stored output, which is the agency the base load joined
 * it by; else the base load's crosswalk, with the stored school districts standing in for the
 * school layers.
 */
async function refreshSchoolIds(
  ctx: RunContext,
  features: ReadonlyMap<string, { layer: string; geoid: string }>,
): Promise<{
  leaidOf: (sourceKey: string, pid6: string) => string | undefined;
  leas: ReadonlyMap<string, CcdLea> | null;
  used: [string, string][];
}> {
  const nces = await loadNces(ctx);
  let census: ReadonlyMap<string, string> | null = null;
  try {
    census = (await once(ctx, 'school', () => loadSchool(ctx))).map;
  } catch (error) {
    if (!(error instanceof DatasetUnavailableError)) throw error;
    ctx.log.warn('websites.school_finance_unavailable', { reason: error.reason });
  }
  const stored = new Set(
    [...features.values()]
      .filter((feature) => SCHOOL_LAYERS.has(feature.layer))
      .map((feature) => feature.geoid),
  );
  const ids = schoolCrosswalk(census, nces.f33?.rows ?? null, (geoid) => stored.has(geoid)).ids;
  const used: [string, string][] = [];
  if (nces.f33 !== null) used.push([F33.dataset, F33.edition]);
  if (nces.leas !== null) used.push([CCD_LEA.dataset, CCD_LEA.edition]);
  return {
    leaidOf: (sourceKey, pid6) => {
      const owned = features.get(sourceKey);
      return owned !== undefined && SCHOOL_LAYERS.has(owned.layer) ? owned.geoid : ids.get(pid6);
    },
    leas: nces.leas,
    used,
  };
}

/**
 * `base --part websites` (PIPE-base-load step 10, D-320): from the state's newest complete stage 1
 * output, re-runs step 10 (the listed addresses of the parsed listing with its overrides, and the
 * discovery for units with none) and writes the same files in the same order: `jurisdictions` with
 * only `website` and its proof changed, `coverage` with only step 10's counters recomputed, and
 * every other file copied row for row. The units' TIGER features come from the stored districts.
 */
export async function refreshWebsites(
  ctx: RunContext,
  state: string,
  opts: StageOptions,
): Promise<StageResult> {
  if (state === NATION_STATE) {
    throw new WebsiteRefreshError('the nation has no websites to refresh');
  }
  const { fips } = stateByCode(state);
  const meta = await readStageMeta(ctx.bucket, 's01-base', state);
  if (meta?.files.some((file) => file.name === 'jurisdictions') !== true) {
    throw new WebsiteRefreshError(`${state} has no complete stage 1 output`);
  }
  const checkedAt = ctx.now.toISOString();
  const rows: BJurisdiction[] = [];
  for await (const row of readStageRows(
    ctx.bucket,
    's01-base',
    state,
    'jurisdictions',
    BJurisdictionSchema,
  )) {
    rows.push(row);
  }
  const features = new Map<string, { layer: string; geoid: string }>();
  if (meta.files.some((file) => file.name === 'districts')) {
    for await (const row of readStageRows(
      ctx.bucket,
      's01-base',
      state,
      'districts',
      DistrictOwnerSchema,
    )) {
      const match = TIGER_KEY.exec(row.source_key);
      if (match === null || row.geometry_quality !== 'exact') continue;
      const [, layer = '', geoid = ''] = match;
      features.set(row.jurisdiction_key, { layer, geoid });
    }
  }
  const overrides = await once(ctx, 'overrides', () => loadUnitOverrides());
  const listed = applyUnitOverrides(await parsedListingOnce(ctx), overrides, ctx.today).filter(
    (row) => row.fips_state === fips,
  );
  const listedByPid6 = new Map(listed.map((row) => [row.pid6, row]));
  const unitKinds: ReadonlySet<string> = new Set(UNIT_KINDS);
  const addressOf = (pid6: string): string | null => listedByPid6.get(pid6)?.web_address ?? null;
  // Read the NCES directory whenever any school unit is present so missing or dead listing
  // addresses can fall back to the operating NCES website (refreshSchoolIds).
  const schools = rows.some((row) => row.kind === 'school_district' && row.census_id !== null)
    ? await refreshSchoolIds(ctx, features)
    : null;
  const previous = new Map<string, { url: string; meta: FieldMetaRow | null }>();
  const units: WebsiteUnit[] = [];
  for (const row of rows) {
    if (row.website !== null) {
      previous.set(row.source_key, { url: row.website, meta: row.field_meta['website'] ?? null });
    }
    if (row.census_id === null || !unitKinds.has(row.kind)) continue;
    const webAddress = addressOf(row.census_id);
    const site =
      schools === null
        ? null
        : ncesSiteOf(
            { kind: row.kind },
            schools.leaidOf(row.source_key, row.census_id),
            schools.leas,
            checkedAt,
          );
    units.push({
      pid6: row.census_id,
      name: row.name,
      kind: row.kind as UnitKind,
      feature: features.get(row.source_key) ?? null,
      listed: webAddress !== null || site !== null,
      webAddress,
      nces: site,
    });
  }

  const coverage = new Coverage();
  const counters = new Set(WEBSITE_COUNTERS);
  if (meta.files.some((file) => file.name === 'coverage')) {
    for await (const row of readStageRows(
      ctx.bucket,
      's01-base',
      state,
      'coverage',
      CoverageRowSchema,
    )) {
      if (!counters.has(row.name)) coverage.set(row.name, row.value);
    }
  }
  const { websites, dotgovEdition } = await websiteStep(ctx, state, {
    units,
    previous,
    coverage,
    checkedAt,
  });

  const files: StageResult['files'][number][] = [];
  for (const file of meta.files) {
    if (file.name === 'jurisdictions') {
      files.push(
        await opts.out.writeRows(
          file.name,
          rows.map((row) =>
            row.census_id === null || !unitKinds.has(row.kind)
              ? row
              : withWebsite(row, websites.get(row.census_id) ?? null),
          ),
        ),
      );
    } else if (file.name === 'coverage') {
      files.push(await opts.out.writeRows(file.name, coverage.rows()));
    } else {
      files.push(
        await opts.out.writeRows(
          file.name,
          readStageRows(ctx.bucket, 's01-base', state, file.name, StoredRowSchema),
        ),
      );
    }
  }
  const datasets: Record<string, StageResult['datasets'][string]> = { ...meta.datasets };
  if (schools !== null) Object.assign(datasets, datasetEntries(ctx, schools.used));
  if (dotgovEdition !== null) {
    Object.assign(datasets, datasetEntries(ctx, [[DOTGOV_DATASET, dotgovEdition]]));
  }
  return { files, checks: meta.checks, datasets };
}

// ---------------------------------------------------------------------------------------------
// Ward boundary refresh (`base --part wards`)

/** `base --part wards` for a state with no complete stage 1 output, or for the nation. */
export class WardRefreshError extends Error {
  override readonly name = 'WardRefreshError';
}

const WARD_COVERAGE_COUNTERS: ReadonlySet<string> = new Set([
  'ward_layer_failed',
  'ward_layer_preserved',
  'ward_unit_held_unbalanced',
  'ward_unit_held_untested',
  'districts:exact',
]);

async function loadPreviousWards(
  ctx: RunContext,
  state: string,
): Promise<{
  readonly byUnit: Map<string, StoredWardDistrict[]>;
  readonly districtsByKey: Map<string, BDistrict>;
}> {
  const byUnit = new Map<string, StoredWardDistrict[]>();
  const districtsByKey = new Map<string, BDistrict>();
  const meta = await readStageMeta(ctx.bucket, 's01-base', state);
  if (
    meta === null ||
    !meta.files.some((file) => file.name === 'districts') ||
    !meta.files.some((file) => file.name === 'geometry')
  ) {
    return { byUnit, districtsByKey };
  }
  const wardDistricts: BDistrict[] = [];
  for await (const row of readStageRows(
    ctx.bucket,
    's01-base',
    state,
    'districts',
    BDistrictSchema,
  )) {
    if (!row.source_key.startsWith('ward:')) continue;
    wardDistricts.push(row);
    districtsByKey.set(row.source_key, row);
  }
  if (wardDistricts.length === 0) {
    return { byUnit, districtsByKey };
  }
  const geometryByKey = new Map<string, GeometryRow>();
  for await (const row of readStageRows(
    ctx.bucket,
    's01-base',
    state,
    'geometry',
    BGeometrySchema,
  )) {
    if (districtsByKey.has(row.source_key)) {
      geometryByKey.set(row.source_key, row);
    }
  }
  for (const district of wardDistricts) {
    const unit = wardUnitFromKey(district.source_key);
    const geometry = geometryByKey.get(district.source_key);
    if (unit === null || geometry === undefined) continue;
    const list = byUnit.get(unit) ?? [];
    list.push({
      key: district.source_key,
      jurisdictionKey: district.jurisdiction_key,
      name: district.name,
      geometry,
    });
    byUnit.set(unit, list);
  }
  return { byUnit, districtsByKey };
}

/**
 * `base --part wards`: reads the state's registered boundary layers, compares their shapes against
 * the stored stage 1 `ward:` districts, and rebuilds only what changed. Failed or shrunken layers
 * keep their last good shapes and log a warning alarm; unbalanced units (>12% deviation) are held.
 */
export async function refreshWards(
  ctx: RunContext,
  state: string,
  opts: StageOptions,
): Promise<StageResult> {
  if (state === NATION_STATE) {
    throw new WardRefreshError('the nation has no ward layers to refresh');
  }
  const { fips } = stateByCode(state);
  const meta = await readStageMeta(ctx.bucket, 's01-base', state);
  if (
    meta === null ||
    !meta.files.some((file) => file.name === 'districts') ||
    !meta.files.some((file) => file.name === 'geometry')
  ) {
    throw new WardRefreshError(`${state} has no complete stage 1 output`);
  }
  const boundaries = await once(ctx, 'boundaries', () => loadBoundarySources());
  const wholeUnitDistricts = await once(ctx, 'wholeUnitDistricts', () => loadWholeUnitDistricts());
  const discoveredArcGis = await once(ctx, 'discoveredArcGis', () =>
    loadDiscoveredArcGisBoundaryCatalog(),
  );
  const officialArcGisRoots = await once(ctx, 'officialArcGisRoots', () =>
    loadOfficialArcGisServiceRoots(),
  );
  const staticStateEntries = wardEntriesForState(boundaries, fips);
  const hasStateRoots = officialArcGisRoots.serviceRoots.some((root) => root.state === state);
  const hasStateDiscovered =
    hasStateRoots || discoveredArcGis.candidates.some((c) => c.state === state);
  const previousWards = await loadPreviousWards(ctx, state);
  if (staticStateEntries.length === 0 && !hasStateDiscovered && previousWards.byUnit.size === 0) {
    const files: StageResult['files'][number][] = [];
    for (const file of meta.files) {
      files.push(
        await opts.out.writeRows(
          file.name,
          readStageRows(ctx.bucket, 's01-base', state, file.name, StoredRowSchema),
        ),
      );
    }
    return { files, checks: meta.checks, datasets: meta.datasets };
  }

  const jurisdictionsByKey = new Map<string, BJurisdiction>();
  if (hasStateDiscovered && meta.files.some((file) => file.name === 'jurisdictions')) {
    for await (const row of readStageRows(
      ctx.bucket,
      's01-base',
      state,
      'jurisdictions',
      BJurisdictionSchema,
    )) {
      jurisdictionsByKey.set(row.source_key, row);
    }
  }

  const placeOwners = new Map<string, string>();
  const countyOwners = new Map<string, string>();
  const schoolOwners = new Map<string, string>();
  const cousubOwners = new Map<string, string>();
  const stateOwners = new Map<string, string>([[fips, stateKey(state)]]);
  const discoveredUnitContexts: DiscoveredArcGisUnitContext[] = [];
  const keptDistricts: BDistrict[] = [];
  for await (const row of readStageRows(
    ctx.bucket,
    's01-base',
    state,
    'districts',
    BDistrictSchema,
  )) {
    if (!row.source_key.startsWith('ward:')) {
      keptDistricts.push(row);
    }
    const match = TIGER_KEY.exec(row.source_key);
    if (match === null || row.geometry_quality !== 'exact') continue;
    const [, layer = '', geoid = ''] = match;
    const jurisdiction = jurisdictionsByKey.get(row.jurisdiction_key);
    if (layer === 'place' || layer === 'concity') {
      placeOwners.set(geoid, row.jurisdiction_key);
      if (jurisdiction !== undefined) {
        discoveredUnitContexts.push({
          jurisdictionKey: row.jurisdiction_key,
          kind: 'city',
          name: jurisdiction.name,
          geoid,
          website: jurisdiction.website,
        });
      }
    } else if (layer === 'cousub' && row.jurisdiction_key !== stateKey(state)) {
      cousubOwners.set(geoid, row.jurisdiction_key);
    } else if (layer === 'county') {
      countyOwners.set(geoid, row.jurisdiction_key);
      if (jurisdiction !== undefined) {
        discoveredUnitContexts.push({
          jurisdictionKey: row.jurisdiction_key,
          kind: 'county',
          name: jurisdiction.name,
          geoid,
          website: jurisdiction.website,
        });
      }
    } else if (SCHOOL_LAYERS.has(layer)) {
      schoolOwners.set(geoid, row.jurisdiction_key);
      if (jurisdiction !== undefined) {
        discoveredUnitContexts.push({
          jurisdictionKey: row.jurisdiction_key,
          kind: 'school_district',
          name: jurisdiction.name,
          geoid,
          website: jurisdiction.website,
        });
      }
    }
  }

  let mergedCandidates: readonly DiscoveredArcGisCandidate[] = discoveredArcGis.candidates;
  if (hasStateRoots) {
    const knownUrls = new Set<string>([
      ...boundaries.map((entry) => normalizeArcGisLayerUrl(entry.url)),
      ...discoveredArcGis.candidates.map((candidate) => normalizeArcGisLayerUrl(candidate.url)),
    ]);
    const rootDiscovery = await discoverStateArcGisRootsForWards(ctx, {
      state,
      today: ctx.today,
      knownLayerUrls: knownUrls,
      extractedRoots: officialArcGisRoots,
    });
    if (rootDiscovery.rootsAttempted > 0 || rootDiscovery.candidates.length > 0) {
      ctx.log.info('wards.arcgis_root_discover', {
        state,
        rootsAvailable: rootDiscovery.rootsAvailable,
        rootsAttempted: rootDiscovery.rootsAttempted,
        hubPortals: rootDiscovery.hubPortalsCount,
        discovered: rootDiscovery.candidates.length,
        stoppedByDeadline: rootDiscovery.stoppedByDeadline,
      });
    }
    if (rootDiscovery.candidates.length > 0) {
      const seenUrls = new Set(
        discoveredArcGis.candidates.map((candidate) => normalizeArcGisLayerUrl(candidate.url)),
      );
      const netNew = rootDiscovery.candidates.filter(
        (candidate) => !seenUrls.has(normalizeArcGisLayerUrl(candidate.url)),
      );
      if (netNew.length > 0) {
        mergedCandidates = [...discoveredArcGis.candidates, ...netNew];
      }
    }
  }

  const resolvedDiscovered = hasStateDiscovered
    ? resolveDiscoveredArcGisBoundarySources({
        state,
        stateFips: fips,
        candidates: mergedCandidates,
        units: discoveredUnitContexts,
        existingBoundarySources: boundaries,
        wholeUnitDistricts,
        verifiedOn: discoveredArcGis.verifiedOn,
      })
    : { entries: [], skipped: {} };
  const stateEntries = [...staticStateEntries, ...resolvedDiscovered.entries];
  if (stateEntries.length === 0 && previousWards.byUnit.size === 0) {
    const files: StageResult['files'][number][] = [];
    for (const file of meta.files) {
      files.push(
        await opts.out.writeRows(
          file.name,
          readStageRows(ctx.bucket, 's01-base', state, file.name, StoredRowSchema),
        ),
      );
    }
    return { files, checks: meta.checks, datasets: meta.datasets };
  }

  const maskKey = await ensureMaskFile(ctx);
  const mask = await withTemp(ctx, maskKey, (path) => buildLandMask(path, fips));
  let cousubFeatures: LayerFeature[] = [];
  if (stateEntries.some((entry) => entry.format === 'tiger_cousub')) {
    const cousubKey = await ensureLayerFile(ctx, tigerLayer('cousub'), fips);
    if (cousubKey !== null) {
      cousubFeatures = (
        await withTemp(ctx, cousubKey, (path) => readLayer(path, 'cousub', { stateFips: fips }))
      ).features;
    }
  }
  const wards = await buildWardDistricts(ctx, {
    entries: stateEntries,
    stateFips: fips,
    placeOwners,
    countyOwners,
    schoolOwners,
    cousubOwners,
    stateOwners,
    cousubFeatures,
    previousWards: previousWards.byUnit,
    mask,
  });
  const diff = wardDistrictsChanged(previousWards.byUnit, wards.districts);
  if (!diff.changed) {
    ctx.log.info('wards.refresh_unchanged', {
      state,
      layers: stateEntries.length,
      failed: wards.failures.length,
      preserved: wards.preserved?.length ?? 0,
    });
    const files: StageResult['files'][number][] = [];
    for (const file of meta.files) {
      files.push(
        await opts.out.writeRows(
          file.name,
          readStageRows(ctx.bucket, 's01-base', state, file.name, StoredRowSchema),
        ),
      );
    }
    return { files, checks: meta.checks, datasets: meta.datasets };
  }

  const changedUnitSet = new Set(diff.changedUnits);
  const changedWards = wards.districts.filter((ward) => {
    const unit = wardUnitFromKey(ward.key);
    return unit !== null && changedUnitSet.has(unit) && ward.preserved !== true;
  });
  const plEdition = meta.datasets[PL_DATASET]?.edition;
  const blocksKey =
    plEdition === undefined
      ? null
      : bucketKeys.dataset(PL_DATASET, plEdition, `blocks-${state}.ndjson.gz`);
  const plFileUrl = meta.datasets[PL_DATASET]?.source_url ?? PL_ROOT;
  let sums: ReadonlyMap<string, BlockSum> = new Map();
  let invalid: readonly string[] = [];
  if (
    changedWards.length > 0 &&
    blocksKey !== null &&
    (await ctx.bucket.head(blocksKey)) !== null
  ) {
    const uniqueChanged = new Map<string, { key: string; lookupWkbHex: string }>();
    for (const w of changedWards) {
      if (!uniqueChanged.has(w.key)) {
        uniqueChanged.set(w.key, { key: w.key, lookupWkbHex: w.lookupWkbHex });
      }
    }
    const sumResult = await runBlockSums(
      {
        runId: ctx.runId,
        blocksKey,
        districts: [...uniqueChanged.values()],
      },
      ctx,
    );
    sums = sumResult.sums;
    invalid = sumResult.invalid;
  }
  const settled = settleInvalidWardShapes(wards.districts, invalid, previousWards.byUnit);
  for (const item of settled.preserved) {
    ctx.log.warn('wards.kept_last_good', item);
  }
  const changedAfterSettle = settled.districts.filter((ward) => {
    const unit = wardUnitFromKey(ward.key);
    return unit !== null && changedUnitSet.has(unit) && ward.preserved !== true;
  });
  const unchangedAfterSettle = settled.districts.filter(
    (ward) => !changedAfterSettle.includes(ward),
  );
  const balancedChanged = settleChangedWardBalance(changedAfterSettle, sums, previousWards.byUnit);
  for (const item of balancedChanged.preserved) {
    ctx.log.warn('wards.kept_last_good', item);
  }
  if (balancedChanged.untestedUnits.length > 0) {
    ctx.log.warn('wards.balance_untested', {
      state,
      untested: balancedChanged.untestedUnits.length,
      preserved: balancedChanged.preserved.length,
      units: balancedChanged.untestedUnits.slice(0, INVALID_DETAIL_KEYS),
    });
  }
  if (balancedChanged.held.length > 0) {
    ctx.log.warn('wards.population_unbalanced', {
      state,
      held: balancedChanged.held.length,
      units: balancedChanged.held.slice(0, INVALID_DETAIL_KEYS).map((h) => ({
        unit: h.unitGeoid,
        districts: h.districts,
        deviationPct: h.deviationPct,
      })),
    });
  }
  const finalWards = [...unchangedAfterSettle, ...balancedChanged.kept].sort((a, b) =>
    byteOrder(a.key, b.key),
  );
  const checkedAt = ctx.now.toISOString();
  const nextDistricts: BDistrict[] = [...keptDistricts];
  for (const ward of finalWards) {
    const stored = previousWards.districtsByKey.get(ward.key);
    if (ward.preserved === true && stored !== undefined) {
      nextDistricts.push(stored);
      continue;
    }
    const unit = wardUnitFromKey(ward.key);
    if (unit !== null && !changedUnitSet.has(unit) && stored !== undefined) {
      nextDistricts.push(stored);
      continue;
    }
    const sum = sums.get(ward.key);
    nextDistricts.push(
      exactDistrictRow(
        {
          key: ward.key,
          jurisdictionKey: ward.jurisdictionKey,
          name: ward.name,
          level: ward.jurisdictionKey.startsWith('state:') ? 'state' : 'local',
        },
        ward.geometry.geom_hash,
        sum === undefined ? null : blockSumPopulation(sum, plFileUrl, checkedAt),
      ),
    );
  }
  nextDistricts.sort((a, b) => byteOrder(a.source_key, b.source_key));

  const nextGeometry: GeometryRow[] = [];
  for await (const row of readStageRows(
    ctx.bucket,
    's01-base',
    state,
    'geometry',
    BGeometrySchema,
  )) {
    if (!row.source_key.startsWith('ward:')) {
      nextGeometry.push(row);
    }
  }
  for (const ward of finalWards) {
    nextGeometry.push(ward.geometry);
  }
  nextGeometry.sort((a, b) => byteOrder(a.source_key, b.source_key));

  const coverage = new Coverage();
  if (meta.files.some((file) => file.name === 'coverage')) {
    for await (const row of readStageRows(
      ctx.bucket,
      's01-base',
      state,
      'coverage',
      CoverageRowSchema,
    )) {
      if (!WARD_COVERAGE_COUNTERS.has(row.name)) coverage.set(row.name, row.value);
    }
  }
  coverage.set('ward_layer_failed', wards.failures.length);
  coverage.set(
    'ward_layer_preserved',
    (wards.preserved?.length ?? 0) + settled.preserved.length + balancedChanged.preserved.length,
  );
  coverage.set('ward_unit_held_unbalanced', balancedChanged.held.length);
  coverage.set('ward_unit_held_untested', balancedChanged.untestedUnits.length);
  coverage.set(
    'districts:exact',
    nextDistricts.filter((d) => d.geometry_quality === 'exact').length,
  );

  const files: StageResult['files'][number][] = [];
  for (const file of meta.files) {
    if (file.name === 'districts') {
      files.push(await opts.out.writeRows(file.name, nextDistricts));
    } else if (file.name === 'geometry') {
      files.push(await opts.out.writeRows(file.name, nextGeometry));
    } else if (file.name === 'coverage') {
      files.push(await opts.out.writeRows(file.name, coverage.rows()));
    } else {
      files.push(
        await opts.out.writeRows(
          file.name,
          readStageRows(ctx.bucket, 's01-base', state, file.name, StoredRowSchema),
        ),
      );
    }
  }
  return { files, checks: meta.checks, datasets: meta.datasets };
}

// ---------------------------------------------------------------------------------------------
// The national run

/** One state's value of a population field and its proof, or a null value when it has none. */
export type PopulationPart = {
  readonly value: number | null;
  readonly meta: FieldMetaRow | undefined;
};

const CONFIDENCE_ORDER = ['low', 'medium', 'high'] as const;
const BLOCKS_COVERED = /^blocks covered: (\d+)$/;
const QUOTE_MAX = 2000;

/**
 * The nation's value of a population field (D-943): the sum of the 51 state rows' values, null when
 * any is missing or null. Its proof is that of the rows when they share one population source and
 * year: their lowest confidence, newest check, common URL (for block sums of different state files,
 * the 2020 redistricting directory that holds them all) and their quotes together; rows of
 * different sources give the sum no proof.
 */
export function nationPopulation(
  parts: readonly PopulationPart[],
  expected: number = PIPELINE_STATES.length,
): { value: number | null; meta: FieldMetaRow | null } {
  if (parts.length !== expected || parts.some((part) => part.value === null)) {
    return { value: null, meta: null };
  }
  const value = parts.reduce((sum, part) => sum + (part.value ?? 0), 0);
  const metas = parts.flatMap((part) => (part.meta === undefined ? [] : [part.meta]));
  const [first] = metas;
  if (
    first === undefined ||
    metas.length !== parts.length ||
    metas.some(
      (meta) =>
        meta.population_source !== first.population_source ||
        meta.population_year !== first.population_year,
    )
  ) {
    return { value, meta: null };
  }
  const urls = new Set(metas.map((meta) => meta.source_url));
  const sourceUrl =
    urls.size === 1
      ? first.source_url
      : first.population_source === 'pl94171-block-sum'
        ? PL_ROOT
        : null;
  const blocks = metas.map((meta) => BLOCKS_COVERED.exec(meta.quote ?? '')?.[1]);
  const joined = metas.map((meta) => meta.quote ?? '').join('; ');
  const quote = blocks.every((n) => n !== undefined)
    ? `blocks covered: ${String(blocks.reduce((sum, n) => sum + Number(n), 0))}`
    : joined.length <= QUOTE_MAX
      ? joined
      : `the ${String(parts.length)} state rows summed`;
  const lowest = Math.min(...metas.map((meta) => CONFIDENCE_ORDER.indexOf(meta.confidence)));
  const checkedAt = metas.reduce(
    (newest, meta) => (meta.checked_at > newest ? meta.checked_at : newest),
    first.checked_at,
  );
  const meta: FieldMetaRow = {
    source_url: sourceUrl,
    quote,
    confidence: sourceUrl === null ? 'low' : (CONFIDENCE_ORDER[lowest] ?? 'low'),
    checked_at: checkedAt,
  };
  if (first.population_source !== undefined) meta.population_source = first.population_source;
  if (first.population_year !== undefined) meta.population_year = first.population_year;
  return { value, meta };
}

/** Each state's state row and state district, as far as its complete stage 1 output has them. */
type StatePopulations = {
  readonly jurisdictions: PopulationPart[];
  readonly population: PopulationPart[];
  readonly population18: PopulationPart[];
};

/** The nation's jurisdiction and district rows (D-943), from the union's geometry row and the states' sums. */
export function nationRows(
  geometry: GeometryRow,
  populations: StatePopulations,
): { jurisdiction: BJurisdiction; district: BDistrict } {
  const jurisdictionPopulation = nationPopulation(populations.jurisdictions);
  const population = nationPopulation(populations.population);
  const population18 = nationPopulation(populations.population18);
  const jurisdictionMeta: FieldMetaMap = {};
  if (jurisdictionPopulation.meta !== null) {
    jurisdictionMeta['population'] = jurisdictionPopulation.meta;
  }
  const districtMeta: FieldMetaMap = {};
  if (population.meta !== null) districtMeta['population'] = population.meta;
  if (population18.meta !== null) districtMeta['population_18'] = population18.meta;
  return {
    jurisdiction: BJurisdictionSchema.parse({
      source_key: NATION_KEY,
      kind: 'nation',
      name: NATION_NAME,
      state: NATION_STATE,
      census_id: null,
      parent_key: null,
      population: jurisdictionPopulation.value,
      website: null,
      // No zone: the nation spans many, so its dates take the fallback zone rule.
      timezone: null,
      budget_cents: null,
      budget_year: null,
      census_active: null,
      label_lng: geometry.label_point?.[0] ?? null,
      label_lat: geometry.label_point?.[1] ?? null,
      field_meta: jurisdictionMeta,
    } satisfies BJurisdiction),
    district: BDistrictSchema.parse({
      source_key: NATION_KEY,
      jurisdiction_key: NATION_KEY,
      name: NATION_NAME,
      level: 'federal',
      geometry_quality: 'exact',
      geom_hash: geometry.geom_hash,
      population: population.value,
      population_18: population18.value,
      lean: null,
      lean_basis: null,
      field_meta: districtMeta,
    } satisfies BDistrict),
  };
}

/** The state row and state district of one state's complete stage 1 output, as population parts. */
async function statePopulations(
  ctx: RunContext,
  code: string,
  fips: string,
  into: StatePopulations,
): Promise<void> {
  for await (const row of readStageRows(
    ctx.bucket,
    's01-base',
    code,
    'jurisdictions',
    BJurisdictionSchema,
  )) {
    if (row.source_key === stateKey(code)) {
      into.jurisdictions.push({ value: row.population, meta: row.field_meta['population'] });
      break;
    }
  }
  for await (const row of readStageRows(
    ctx.bucket,
    's01-base',
    code,
    'districts',
    BDistrictSchema,
  )) {
    if (row.source_key === districtKey('state', fips)) {
      into.population.push({ value: row.population, meta: row.field_meta['population'] });
      into.population18.push({ value: row.population_18, meta: row.field_meta['population_18'] });
      break;
    }
  }
}

/**
 * `base --state US`: the ZIP centroids from the national ZCTA table and each state's stage 1
 * geometry, and the nation (D-943): its jurisdiction and district, with the union of the 50 states'
 * and DC's `cb-state` features as geometry and the sums of the 51 state rows as populations.
 */
export async function runNational(ctx: RunContext, opts: StageOptions): Promise<StageResult> {
  const key = await ensureLayerFile(ctx, tigerLayer('zcta520'), 'us');
  if (key === null) throw new StateTableError('TIGER lists no national ZCTA520 file');
  const table = await readDbf(key, ctx, ['ZCTA5CE20', 'INTPTLAT20', 'INTPTLON20']);
  const display: StateShape[] = [];
  const lookup: StateShape[] = [];
  const populations: StatePopulations = { jurisdictions: [], population: [], population18: [] };
  let missing = 0;
  for (const { code, fips } of PIPELINE_STATES) {
    if ((await readStageMeta(ctx.bucket, 's01-base', code)) === null) {
      missing += 1;
      continue;
    }
    await statePopulations(ctx, code, fips, populations);
    const row = await stateGeometryRow(
      readStageRows(ctx.bucket, 's01-base', code, 'geometry', BGeometrySchema),
      fips,
    );
    if (row === null) {
      missing += 1;
      continue;
    }
    const land = stateShape(code, row.display_wkb);
    const whole = stateShape(code, row.lookup_wkb);
    if (land !== null) display.push(land);
    if (whole !== null) lookup.push(whole);
  }
  const { rows, unassigned } = assignZctas(table, display, lookup);
  const coverage = new Coverage();
  coverage.set('zcta_unassigned', unassigned);
  coverage.set('states_without_base', missing);
  ctx.log.info('zip_centroids.assigned', {
    rows: rows.length,
    unassigned,
    statesWithoutBase: missing,
  });

  // The nation: the union of the 50 states' and DC's cartographic boundaries in the scratch
  // database, then PIPE-geometry's steps over it.
  const maskKey = await ensureMaskFile(ctx);
  const mask = await withTemp(ctx, maskKey, (path) => readMaskStates(path));
  const union = await runNationUnion(mask.features, {
    server: scratchServerUrl(ctx.env),
    runId: ctx.runId,
    log: ctx.log,
  });
  const unionValid = union.valid && union.states === NATION_STATE_FIPS.length;
  const checks: Check[] = [
    {
      name: `geometry_valid:${NATION_STATE}`,
      passed: unionValid,
      detail: `the union of ${String(union.states)} of ${String(NATION_STATE_FIPS.length)} state features is ${union.valid ? 'valid' : 'invalid'}`,
    },
  ];
  if (!unionValid) {
    return { files: [], checks, datasets: {} };
  }
  const nationGeometry = await nationGeometryRow(NATION_KEY, union.coords);
  const nation = nationRows(nationGeometry, populations);
  coverage.set('nation_population_known', nation.jurisdiction.population === null ? 0 : 1);

  const files = [
    await opts.out.writeRows('zip_centroids', rows satisfies BZipCentroid[]),
    await opts.out.writeRows('jurisdictions', [nation.jurisdiction]),
    await opts.out.writeRows('districts', [nation.district]),
    await opts.out.writeRows('geometry', [nationGeometry]),
    await opts.out.writeRows('coverage', coverage.rows()),
  ];
  return {
    files,
    checks,
    datasets: datasetEntries(ctx, [
      [TIGER_DATASET, TIGER_EDITION],
      [CB_STATE_DATASET, CB_STATE_EDITION],
    ]),
  };
}

/** Stage 1 (PIPE-base-load). */
export const s01Base: StageModule = {
  id: 's01-base',
  milestone: 2,
  blockingChecks: BLOCKING_CHECKS,
  states: () => Promise.resolve(PIPELINE_STATES.map((row) => row.code)),
  run: (ctx, state, opts) => {
    if (opts.part === 'websites') return refreshWebsites(ctx, state, opts);
    if (opts.part === 'wards') return refreshWards(ctx, state, opts);
    if (opts.refresh === 'budgets') return refreshBudgets(ctx, state, opts);
    return state === 'US' ? runNational(ctx, opts) : runState(ctx, state, opts);
  },
};
