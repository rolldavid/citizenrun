// Ward and council-district layers (D-320): every layer data/boundary_sources.yaml registers for
// the state's places, counties, or school districts, downloaded as GeoJSON (or read from Census
// TIGER cousub), written as exact `ward:` districts through geometry steps 2 to 8. Includes
// 2020 Census population-balance gating so stale pre-redistricting lines are held back, and
// last-good-shape preservation when a source fails, loses districts, or returns invalid geometry.
import { BGeometrySchema } from '@citizenrun/shared';
import { boundaryStateFips, boundaryUnitGeoid } from '../../lib/data-files.ts';
import type { BoundarySource } from '../../lib/data-files.ts';
import { geomHash, multiPolygonToWkb, toHex } from '../../lib/wkb.ts';
import type { RunContext } from '../../lib/runner.ts';
import { ensureDatasetFile, openDatasetFile } from '../../sources/dataset.ts';
import {
  LayerFieldError,
  displayLayer,
  labelPoint,
  readGeoJsonLayer,
  shiftForAlaska,
} from './geometry.ts';
import type { GeometryRow, LayerFeature, MultiPolygonCoords } from './geometry.ts';
import { outlineFor } from './outline.ts';
import { appendAll } from '../../lib/arrays.ts';

export const WARD_DATASET = 'ward-layers';
/** GeoJSON's media types (RFC 7946 and the older vnd form), JSON, or plain text, D-901. */
export const GEOJSON = /^(application\/((vnd\.)?geo\+)?json|text\/plain)\b/i;
/** A layer larger than this is not a city's ward layer. */
export const WARD_MAX_BYTES = 50_000_000;
/** Default maximum allowed total population deviation `(max - min) / mean * 100` across a unit's districts. */
export const WARD_MAX_POPULATION_DEVIATION_PCT = 12;
/** Maximum number of ArcGIS pages fetched for one paginated layer. */
const MAX_WARD_PAGES = 20;

export type WardDistrict = {
  readonly key: string;
  readonly jurisdictionKey: string;
  /** The label as the layer writes it. */
  readonly name: string;
  readonly geometry: GeometryRow;
  readonly lookupWkbHex: string;
  readonly display?: MultiPolygonCoords;
  readonly layerKey?: string;
  readonly maxPopulationDeviationPct?: number;
  readonly preserved?: boolean;
};

/** A previously stored ward district row and geometry, used to preserve last-good shapes on failure. */
export type StoredWardDistrict = {
  readonly key: string;
  readonly jurisdictionKey: string;
  readonly name: string;
  readonly geometry: GeometryRow;
  readonly layerKey?: string;
};

export type WardFailure = { readonly layer: string; readonly reason: string };

/** Recorded whenever last-good shapes are kept instead of dropping districts on a failed or shrunken read. */
export type WardPreserved = {
  readonly layer: string;
  readonly unitGeoid: string;
  readonly reason: string;
  readonly previousCount: number;
  readonly fetchedCount: number;
};

/** Recorded whenever a unit's districts fail the 2020 Census population-balance check and are held back. */
export type WardBalanceHold = {
  readonly unitGeoid: string;
  readonly districts: number;
  readonly totalPopulation: number;
  readonly deviationPct: number | null;
  readonly maxDeviationPct: number;
};

const WARD_KEY_UNIT = /^ward:([^:]+):/u;
const WARD_KEY_TYPED = /^ward:([^:]+):([^:]+):([^:]+)$/u;

/** Extracts the unit GEOID from `ward:<unitGeoid>:<label>` or `ward:<unitGeoid>:<officeKind>:<label>`. */
export function wardUnitFromKey(key: string): string | null {
  return WARD_KEY_UNIT.exec(key)?.[1] ?? null;
}

/** Extracts the optional office kind from `ward:<unitGeoid>:<officeKind>:<label>`, or null. */
export function wardOfficeKindFromKey(key: string): string | null {
  return WARD_KEY_TYPED.exec(key)?.[2] ?? null;
}

/** Builds a ward district key, scoping with `<officeKind>` when multiple layers share one unit. */
export function wardDistrictKey(
  unitGeoid: string,
  label: string,
  officeKind?: string | null,
): string {
  const cleanKind = officeKind?.trim() ?? '';
  return cleanKind === ''
    ? `ward:${unitGeoid}:${label}`
    : `ward:${unitGeoid}:${cleanKind}:${label}`;
}

/**
 * Grouping key for balancing and settling a ward district: pairs the unit GEOID with its layer key
 * (or embedded office kind) so distinct district layers under one place or county are checked
 * independently rather than measured together.
 */
export function wardGroupKey(district: Pick<WardDistrict, 'key' | 'layerKey'>): string | null {
  const unit = wardUnitFromKey(district.key);
  if (unit === null) return null;
  if (district.layerKey !== undefined && district.layerKey !== '') {
    return `${unit}\u0000${district.layerKey}`;
  }
  const officeKind = wardOfficeKindFromKey(district.key);
  return officeKind === null ? unit : `${unit}\u0000${officeKind}`;
}

/** A label in its kebab form: lower-case letters and digits joined by single hyphens. */
export function kebab(label: string): string {
  return label
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Legal/Statistical Area Description codes for county governing districts in Census cousub. */
const COUSUB_DISTRICT_LSADS: ReadonlySet<string> = new Set(['27', '28']);

/** The entries whose place, county, school district, or state matches the state's FIPS code. */
export function wardEntriesForState(
  entries: readonly BoundarySource[],
  stateFips: string,
): BoundarySource[] {
  return entries.filter((entry) => boundaryStateFips(entry) === stateFips);
}

function applyLabelPrefix(raw: string, prefix: string): string {
  const trimmed = raw.trim();
  if (prefix === '' || trimmed === '') return trimmed;
  return trimmed.toLowerCase().startsWith(prefix.toLowerCase()) ? trimmed : `${prefix}${trimmed}`;
}

/** Formats a feature's raw label using optional extraction, mapping, and prefixing rules. */
export function formatWardLabel(raw: string, entry: BoundarySource): string {
  let value = raw.trim();
  if (value === '') return '';
  if (entry.label_extract === 'last_integer') {
    const match = /(\d+)(?!.*\d)/u.exec(value);
    if (match?.[1] !== undefined) {
      value = String(Number(match[1]));
    }
  }
  if (entry.label_map !== undefined) {
    const mapped = entry.label_map[value] ?? entry.label_map[value.toLowerCase()];
    if (mapped !== undefined) {
      value = mapped;
    }
  }
  return applyLabelPrefix(value, entry.label_prefix ?? '');
}

function resolveUnitGeoid(
  rawValue: string,
  entry: BoundarySource,
  unitMap: ReadonlyMap<string, string> | null,
): string {
  const trimmed = rawValue.trim();
  if (unitMap !== null) {
    const mapped = unitMap.get(trimmed.toLowerCase());
    if (mapped !== undefined) return mapped;
  }
  if (entry.unit_prefix_length !== undefined && trimmed.length >= entry.unit_prefix_length) {
    return trimmed.slice(0, entry.unit_prefix_length);
  }
  return trimmed;
}

function buildUnitLookup(entry: BoundarySource): Map<string, string> | null {
  if (entry.unit_map === undefined) return null;
  const map = new Map<string, string>();
  for (const [name, geoid] of Object.entries(entry.unit_map)) {
    map.set(name.trim().toLowerCase(), geoid);
  }
  return map;
}

const GEOJSON_ROOT_TYPES: ReadonlySet<string> = new Set([
  'FeatureCollection',
  'Feature',
  'GeometryCollection',
  'Polygon',
  'MultiPolygon',
]);

function geoJsonObjectError(json: unknown): string | null {
  if (typeof json !== 'object' || json === null || Array.isArray(json)) {
    return 'the layer is not a GeoJSON object';
  }
  const record = json as Record<string, unknown>;
  if (typeof record['error'] === 'object' && record['error'] !== null) {
    return 'the layer answered an error';
  }
  const type = record['type'];
  if (typeof type !== 'string' || !GEOJSON_ROOT_TYPES.has(type)) {
    return 'the layer is not a GeoJSON object';
  }
  if (type === 'FeatureCollection' && !Array.isArray(record['features'])) {
    return 'the layer is not a GeoJSON object';
  }
  return null;
}

async function toWardDistricts(
  keyed: readonly { key: string; jurisdictionKey: string; feature: LayerFeature }[],
  entry: BoundarySource,
  ctx: { stateFips: string; mask: MultiPolygonCoords },
): Promise<{ districts: WardDistrict[] } | WardFailure> {
  let clipped: ReadonlyMap<string, MultiPolygonCoords | null>;
  try {
    clipped = await displayLayer(
      keyed.map(({ feature }) => feature),
      ctx.mask,
    );
  } catch {
    return { layer: entry.key, reason: 'a feature has no valid polygon' };
  }
  const districts: WardDistrict[] = [];
  for (const { key, jurisdictionKey, feature } of keyed) {
    const display = clipped.get(key) ?? null;
    if (display === null) {
      return { layer: entry.key, reason: 'a feature lies outside the land' };
    }
    const shifted = shiftForAlaska(display, ctx.stateFips);
    const outline = outlineFor(shifted);
    const wkb = multiPolygonToWkb(feature.coords);
    const lookupWkbHex = toHex(wkb);
    let point: [number, number];
    try {
      point = await labelPoint(shifted);
    } catch {
      return { layer: entry.key, reason: 'a feature has no valid polygon' };
    }
    districts.push({
      key,
      jurisdictionKey,
      name: feature.namelsad,
      lookupWkbHex,
      display,
      layerKey: entry.key,
      ...(entry.max_population_deviation_pct === undefined
        ? {}
        : { maxPopulationDeviationPct: entry.max_population_deviation_pct }),
      geometry: BGeometrySchema.parse({
        source_key: key,
        lookup_wkb: lookupWkbHex,
        display_wkb: toHex(multiPolygonToWkb(display)),
        label_point: point,
        outline_svg: outline?.outline_svg ?? null,
        outline_bbox: outline?.outline_bbox ?? null,
        geom_hash: geomHash(wkb),
      }),
    });
  }
  districts.sort((a, b) => Buffer.compare(Buffer.from(a.key), Buffer.from(b.key)));
  return { districts };
}

function dropBlankLabelFeatures(json: object, labelField: string): object {
  const raw = (json as { features?: unknown }).features;
  if (!Array.isArray(raw)) return json;
  const filtered = raw.filter((item) => {
    if (typeof item !== 'object' || item === null) return false;
    const props = (item as { properties?: unknown }).properties;
    if (typeof props !== 'object' || props === null) return false;
    const value = (props as Record<string, unknown>)[labelField];
    if (typeof value === 'number') return Number.isFinite(value);
    if (typeof value === 'string') return value.trim() !== '';
    return false;
  });
  return { ...json, features: filtered };
}

/**
 * One single-unit layer's districts from its GeoJSON: every feature needs a label in `label_field`,
 * and no two labels may share a kebab form (after any optional `dissolve_field` merge).
 * Throws nothing for a bad layer: it returns the reason instead.
 */
export async function wardLayerDistricts(
  json: object,
  entry: BoundarySource,
  ctx: {
    jurisdictionKey: string;
    stateFips: string;
    mask: MultiPolygonCoords;
    officeKind?: string | null;
  },
): Promise<{ districts: WardDistrict[] } | WardFailure> {
  const unitGeoid = boundaryUnitGeoid(entry);
  if (unitGeoid === null) {
    return { layer: entry.key, reason: 'multi-unit layer requires unitOwners' };
  }
  const geoJsonError = geoJsonObjectError(json);
  if (geoJsonError !== null) {
    return { layer: entry.key, reason: geoJsonError };
  }
  const sourceJson =
    entry.skip_invalid_features === true ? dropBlankLabelFeatures(json, entry.label_field) : json;
  let read: { features: LayerFeature[]; invalid: string[] };
  try {
    read = await readGeoJsonLayer(sourceJson, {
      layer: entry.key,
      fields: { id: entry.label_field, name: entry.label_field },
      ...(entry.dissolve_field === undefined ? {} : { dissolveFields: [entry.dissolve_field] }),
    });
  } catch (error) {
    if (error instanceof LayerFieldError) {
      return { layer: entry.key, reason: 'a feature has no label' };
    }
    return { layer: entry.key, reason: 'the layer could not be read as GeoJSON' };
  }
  if (read.invalid.length > 0 && entry.skip_invalid_features !== true) {
    return { layer: entry.key, reason: 'a feature has no valid polygon' };
  }
  if (read.features.length === 0) {
    return { layer: entry.key, reason: 'the layer has no feature' };
  }
  const byKebab = new Map<string, LayerFeature>();
  for (const raw of read.features) {
    const formatted = formatWardLabel(raw.namelsad, entry);
    const label = kebab(formatted);
    if (label === '') {
      if (entry.skip_invalid_features === true) continue;
      return { layer: entry.key, reason: 'a feature has no label' };
    }
    if (byKebab.has(label)) {
      return { layer: entry.key, reason: 'two features share a label' };
    }
    byKebab.set(label, { ...raw, namelsad: formatted });
  }
  if (byKebab.size === 0) {
    return { layer: entry.key, reason: 'the layer has no feature' };
  }
  const keyed = [...byKebab].map(([label, feature]) => {
    const key = wardDistrictKey(unitGeoid, label, ctx.officeKind);
    return {
      key,
      jurisdictionKey: ctx.jurisdictionKey,
      feature: { ...feature, geoid: key },
    };
  });
  return toWardDistricts(keyed, entry, ctx);
}

/**
 * Multi-unit GeoJSON layer (one statewide or regional file covering many counties, cities, or
 * school districts keyed by `unit_field` and optional `unit_map`). Units listed in `exclude_geoids`
 * or not in `unitOwners` are skipped.
 */
export async function multiUnitWardLayerDistricts(
  json: object,
  entry: BoundarySource,
  ctx: {
    unitOwners: ReadonlyMap<string, string>;
    stateFips: string;
    mask: MultiPolygonCoords;
    multiLayerUnits?: ReadonlySet<string>;
  },
): Promise<{ districts: WardDistrict[] } | WardFailure> {
  if (entry.unit_field === undefined) {
    return { layer: entry.key, reason: 'multi-unit layer has no unit_field' };
  }
  const geoJsonError = geoJsonObjectError(json);
  if (geoJsonError !== null) {
    return { layer: entry.key, reason: geoJsonError };
  }
  const dissolveFields =
    entry.dissolve_field === undefined ? undefined : [entry.unit_field, entry.dissolve_field];
  const sourceJson =
    entry.skip_invalid_features === true ? dropBlankLabelFeatures(json, entry.label_field) : json;
  let read: { features: LayerFeature[]; invalid: string[] };
  try {
    read = await readGeoJsonLayer(sourceJson, {
      layer: entry.key,
      fields: { id: entry.unit_field, name: entry.label_field },
      ...(dissolveFields === undefined ? {} : { dissolveFields }),
    });
  } catch (error) {
    if (error instanceof LayerFieldError) {
      return { layer: entry.key, reason: 'a feature has no label' };
    }
    return { layer: entry.key, reason: 'the layer could not be read as GeoJSON' };
  }
  if (read.invalid.length > 0 && entry.skip_invalid_features !== true) {
    return { layer: entry.key, reason: 'a feature has no valid polygon' };
  }
  if (read.features.length === 0) {
    return { layer: entry.key, reason: 'the layer has no feature' };
  }
  const excluded = new Set(entry.exclude_geoids ?? []);
  const unitMap = buildUnitLookup(entry);
  const byUnit = new Map<string, Map<string, LayerFeature>>();
  for (const raw of read.features) {
    const unitGeoid = resolveUnitGeoid(raw.geoid, entry, unitMap);
    if (excluded.has(unitGeoid) || !ctx.unitOwners.has(unitGeoid)) continue;
    const formatted = formatWardLabel(raw.namelsad, entry);
    const label = kebab(formatted);
    if (label === '') {
      if (entry.skip_invalid_features === true) continue;
      return { layer: entry.key, reason: 'a feature has no label' };
    }
    let unitLabels = byUnit.get(unitGeoid);
    if (unitLabels === undefined) {
      unitLabels = new Map();
      byUnit.set(unitGeoid, unitLabels);
    }
    if (unitLabels.has(label)) {
      return { layer: entry.key, reason: 'two features share a label' };
    }
    unitLabels.set(label, { ...raw, namelsad: formatted });
  }
  const keyed: { key: string; jurisdictionKey: string; feature: LayerFeature }[] = [];
  const defaultOfficeKind = entry.office_types?.[0] ?? null;
  for (const [unitGeoid, labels] of byUnit) {
    const jurisdictionKey = ctx.unitOwners.get(unitGeoid);
    if (jurisdictionKey === undefined) continue;
    const officeKind = ctx.multiLayerUnits?.has(unitGeoid) === true ? defaultOfficeKind : null;
    for (const [label, feature] of labels) {
      const key = wardDistrictKey(unitGeoid, label, officeKind);
      keyed.push({ key, jurisdictionKey, feature: { ...feature, geoid: key } });
    }
  }
  if (keyed.length === 0) {
    return { layer: entry.key, reason: 'no loaded unit matched the layer' };
  }
  return toWardDistricts(keyed, entry, ctx);
}

function cousubCountyGeoid(feature: LayerFeature): string | null {
  const stateFp = feature.properties['STATEFP'];
  const countyFp = feature.properties['COUNTYFP'];
  if (typeof stateFp === 'string' && typeof countyFp === 'string') {
    const joined = `${stateFp}${countyFp}`;
    if (/^\d{5}$/u.test(joined)) return joined;
  }
  return /^\d{10}$/u.test(feature.geoid) ? feature.geoid.slice(0, 5) : null;
}

function cousubDistrictLabel(feature: LayerFeature, entry: BoundarySource): string {
  const raw =
    feature.properties[entry.label_field] ??
    feature.properties['BASENAME'] ??
    feature.properties['NAME'] ??
    feature.namelsad;
  const text = typeof raw === 'number' ? String(raw) : typeof raw === 'string' ? raw : '';
  return formatWardLabel(text, entry);
}

/**
 * County board districts taken from the Census TIGER `cousub` layer already loaded for the state
 * (features with LSAD/LSADC 27 or 28).
 */
export async function cousubWardDistricts(
  cousubFeatures: readonly LayerFeature[],
  entry: BoundarySource,
  ctx: {
    countyOwners: ReadonlyMap<string, string>;
    stateFips: string;
    mask: MultiPolygonCoords;
    multiLayerUnits?: ReadonlySet<string>;
  },
): Promise<{ districts: WardDistrict[] } | WardFailure> {
  const excluded = new Set(entry.exclude_geoids ?? []);
  const byCounty = new Map<string, Map<string, LayerFeature>>();
  for (const raw of cousubFeatures) {
    const lsad = String(raw.properties['LSAD'] ?? raw.properties['LSADC'] ?? '').trim();
    if (!COUSUB_DISTRICT_LSADS.has(lsad)) continue;
    const countyGeoid = cousubCountyGeoid(raw);
    if (
      countyGeoid === null ||
      !countyGeoid.startsWith(ctx.stateFips) ||
      excluded.has(countyGeoid) ||
      !ctx.countyOwners.has(countyGeoid)
    ) {
      continue;
    }
    const name = cousubDistrictLabel(raw, entry);
    const label = kebab(name);
    if (label === '') continue;
    let labels = byCounty.get(countyGeoid);
    if (labels === undefined) {
      labels = new Map();
      byCounty.set(countyGeoid, labels);
    }
    if (labels.has(label)) {
      return { layer: entry.key, reason: 'two features share a label' };
    }
    labels.set(label, { ...raw, namelsad: name });
  }
  const keyed: { key: string; jurisdictionKey: string; feature: LayerFeature }[] = [];
  const defaultOfficeKind = entry.office_types?.[0] ?? null;
  for (const [countyGeoid, labels] of byCounty) {
    const jurisdictionKey = ctx.countyOwners.get(countyGeoid);
    if (jurisdictionKey === undefined) continue;
    const officeKind = ctx.multiLayerUnits?.has(countyGeoid) === true ? defaultOfficeKind : null;
    for (const [label, feature] of labels) {
      const key = wardDistrictKey(countyGeoid, label, officeKind);
      keyed.push({ key, jurisdictionKey, feature: { ...feature, geoid: key } });
    }
  }
  if (keyed.length === 0) {
    return { layer: entry.key, reason: 'no matching cousub districts found' };
  }
  return toWardDistricts(keyed, entry, ctx);
}

/**
 * Computes overall population deviation `(max - min) / mean * 100` for a unit's districts.
 * Returns `null` when any district has zero population or total population is zero.
 */
export function populationDeviationPct(populations: readonly number[]): number | null {
  if (populations.length < 2) return 0;
  let total = 0;
  let min = Infinity;
  let max = -Infinity;
  for (const pop of populations) {
    if (!Number.isFinite(pop) || pop <= 0) return null;
    total += pop;
    if (pop < min) min = pop;
    if (pop > max) max = pop;
  }
  if (total <= 0) return null;
  const ideal = total / populations.length;
  return Number((((max - min) / ideal) * 100).toFixed(1));
}

type BalancedWardGroup = {
  readonly groupKey: string;
  readonly unitGeoid: string;
  readonly layerKey: string | undefined;
  readonly districts: readonly WardDistrict[];
  readonly hold: WardBalanceHold;
};

function filterBalancedWardGroups(
  districts: readonly WardDistrict[],
  blockSums: ReadonlyMap<string, { readonly p1: number }>,
  options: { readonly defaultMaxDeviationPct?: number } = {},
): { readonly kept: WardDistrict[]; readonly heldGroups: BalancedWardGroup[] } {
  const defaultMax = options.defaultMaxDeviationPct ?? WARD_MAX_POPULATION_DEVIATION_PCT;
  const byGroup = new Map<
    string,
    { unitGeoid: string; layerKey: string | undefined; list: WardDistrict[] }
  >();
  const ungrouped: WardDistrict[] = [];
  for (const district of districts) {
    const unit = wardUnitFromKey(district.key);
    const groupKey = wardGroupKey(district);
    if (unit === null || groupKey === null) {
      ungrouped.push(district);
      continue;
    }
    const existing = byGroup.get(groupKey);
    if (existing === undefined) {
      byGroup.set(groupKey, { unitGeoid: unit, layerKey: district.layerKey, list: [district] });
    } else {
      existing.list.push(district);
    }
  }
  const kept: WardDistrict[] = [...ungrouped];
  const heldGroups: BalancedWardGroup[] = [];
  for (const [groupKey, group] of byGroup) {
    const unitDistricts = group.list;
    if (unitDistricts.length < 2) {
      appendAll(kept, unitDistricts);
      continue;
    }
    const maxDeviationPct = unitDistricts[0]?.maxPopulationDeviationPct ?? defaultMax;
    const populations = unitDistricts.map((district) => blockSums.get(district.key)?.p1 ?? 0);
    const totalPopulation = populations.reduce((sum, n) => sum + n, 0);
    const deviationPct = populationDeviationPct(populations);
    if (deviationPct === null || deviationPct > maxDeviationPct) {
      heldGroups.push({
        groupKey,
        unitGeoid: group.unitGeoid,
        layerKey: group.layerKey,
        districts: unitDistricts,
        hold: {
          unitGeoid: group.unitGeoid,
          districts: unitDistricts.length,
          totalPopulation,
          deviationPct,
          maxDeviationPct,
        },
      });
      continue;
    }
    appendAll(kept, unitDistricts);
  }
  kept.sort((a, b) => Buffer.compare(Buffer.from(a.key), Buffer.from(b.key)));
  return { kept, heldGroups };
}

/**
 * Holds back any `(unit, layer)` group whose mapped districts exceed the allowed 2020 Census
 * population deviation (default 12%) so stale pre-redistricting lines are not published while
 * distinct district layers under one place or county are checked independently.
 */
export function filterBalancedWardDistricts(
  districts: readonly WardDistrict[],
  blockSums: ReadonlyMap<string, { readonly p1: number }>,
  options: { readonly defaultMaxDeviationPct?: number } = {},
): { readonly kept: WardDistrict[]; readonly held: WardBalanceHold[] } {
  const { kept, heldGroups } = filterBalancedWardGroups(districts, blockSums, options);
  return { kept, held: heldGroups.map((group) => group.hold) };
}

/**
 * Selects the subset of stored previous ward rows belonging to one `(unit, layer)` group.
 * Matches by explicit `layerKey` when stored rows carry it, then by office kind or key overlap
 * when multiple layers share one unit, falling back to all rows of the unit for legacy single-layer
 * snapshots.
 */
function previousWardsForGroup(
  previousWards: ReadonlyMap<string, readonly StoredWardDistrict[]> | undefined,
  unitGeoid: string,
  layerKey: string | undefined,
  groupDistricts?: readonly Pick<WardDistrict, 'key'>[],
  entryOfficeTypes?: readonly string[],
): readonly StoredWardDistrict[] {
  const prev = previousWards?.get(unitGeoid) ?? [];
  if (prev.length === 0) return [];
  if (layerKey !== undefined && prev.some((row) => row.layerKey !== undefined)) {
    return prev.filter((row) => row.layerKey === layerKey);
  }
  const groupKinds = new Set<string>();
  for (const district of groupDistricts ?? []) {
    const kind = wardOfficeKindFromKey(district.key);
    if (kind !== null) groupKinds.add(kind);
  }
  for (const type of entryOfficeTypes ?? []) {
    if (type !== '') groupKinds.add(type);
  }
  if (groupKinds.size > 0 && prev.some((row) => wardOfficeKindFromKey(row.key) !== null)) {
    return prev.filter((row) => {
      const kind = wardOfficeKindFromKey(row.key);
      return kind !== null && groupKinds.has(kind);
    });
  }
  return prev;
}

/**
 * Applies the 2020 Census population-balance gate to newly changed ward districts while preserving
 * each held `(unit, layer)` group's last good stored shapes:
 * - When `blockSums.size === 0` (block population file unavailable), changed groups are held as
 *   untested rather than published unchecked, keeping any previously stored good shapes.
 * - When `blockSums.size > 0`, changed groups are checked independently with
 *   `filterBalancedWardDistricts`, and any group that fails keeps its previously stored good shapes
 *   without disturbing sibling layers under the same unit.
 */
export function settleChangedWardBalance(
  changedDistricts: readonly WardDistrict[],
  blockSums: ReadonlyMap<string, { readonly p1: number }>,
  previousWards?: ReadonlyMap<string, readonly StoredWardDistrict[]>,
  options: { readonly defaultMaxDeviationPct?: number } = {},
): {
  readonly kept: WardDistrict[];
  readonly held: WardBalanceHold[];
  readonly untestedUnits: string[];
  readonly preserved: WardPreserved[];
} {
  if (changedDistricts.length === 0) {
    return { kept: [], held: [], untestedUnits: [], preserved: [] };
  }
  const groups = new Map<
    string,
    { unitGeoid: string; layerKey: string | undefined; districts: WardDistrict[] }
  >();
  for (const district of changedDistricts) {
    const unit = wardUnitFromKey(district.key);
    const groupKey = wardGroupKey(district);
    if (unit === null || groupKey === null) continue;
    const existing = groups.get(groupKey);
    if (existing === undefined) {
      groups.set(groupKey, { unitGeoid: unit, layerKey: district.layerKey, districts: [district] });
    } else {
      existing.districts.push(district);
    }
  }
  const restoredKeys = new Set<string>();
  const restorePrevious = (
    unitGeoid: string,
    layerKey: string | undefined,
    groupDistricts: readonly WardDistrict[],
    reason: string,
    into: WardDistrict[],
    preserved: WardPreserved[],
  ): void => {
    const prev = previousWardsForGroup(previousWards, unitGeoid, layerKey, groupDistricts).filter(
      (row) => !restoredKeys.has(row.key),
    );
    if (prev.length === 0 || !prev.every((row) => row.geometry.lookup_wkb !== null)) return;
    const layer = layerKey ?? `ward:${unitGeoid}`;
    for (const row of prev) {
      restoredKeys.add(row.key);
      into.push({
        key: row.key,
        jurisdictionKey: row.jurisdictionKey,
        name: row.name,
        geometry: row.geometry,
        lookupWkbHex: row.geometry.lookup_wkb ?? '',
        layerKey: row.layerKey ?? layer,
        preserved: true,
      });
    }
    preserved.push({
      layer,
      unitGeoid,
      reason,
      previousCount: prev.length,
      fetchedCount: groupDistricts.length,
    });
  };

  if (blockSums.size === 0) {
    const sortedGroups = [...groups.values()].sort(
      (a, b) =>
        Buffer.compare(Buffer.from(a.unitGeoid), Buffer.from(b.unitGeoid)) ||
        Buffer.compare(Buffer.from(a.layerKey ?? ''), Buffer.from(b.layerKey ?? '')),
    );
    const untestedUnits = [...new Set(sortedGroups.map((g) => g.unitGeoid))].sort();
    const kept: WardDistrict[] = [];
    const preserved: WardPreserved[] = [];
    for (const group of sortedGroups) {
      restorePrevious(
        group.unitGeoid,
        group.layerKey,
        group.districts,
        'balance_untested',
        kept,
        preserved,
      );
    }
    kept.sort((a, b) => Buffer.compare(Buffer.from(a.key), Buffer.from(b.key)));
    return { kept, held: [], untestedUnits, preserved };
  }

  const filtered = filterBalancedWardGroups(changedDistricts, blockSums, options);
  const kept: WardDistrict[] = [...filtered.kept];
  const preserved: WardPreserved[] = [];
  for (const heldGroup of filtered.heldGroups) {
    restorePrevious(
      heldGroup.unitGeoid,
      heldGroup.layerKey,
      heldGroup.districts,
      'population_unbalanced',
      kept,
      preserved,
    );
  }
  kept.sort((a, b) => Buffer.compare(Buffer.from(a.key), Buffer.from(b.key)));
  return {
    kept,
    held: filtered.heldGroups.map((g) => g.hold),
    untestedUnits: [],
    preserved,
  };
}

/**
 * Handles PostGIS-invalid newly fetched ward districts: removes those ward keys from `invalid`
 * (preventing an external layer from breaking the state's `geometry_valid` check), drops only the
 * invalid `(unit, layer)` group's newly fetched shapes, and restores that group's last good stored
 * shapes when present without disturbing sibling layers under the same unit.
 */
export function settleInvalidWardShapes(
  districts: readonly WardDistrict[],
  invalidKeys: readonly string[],
  previousWards?: ReadonlyMap<string, readonly StoredWardDistrict[]>,
): {
  readonly districts: WardDistrict[];
  readonly remainingInvalid: string[];
  readonly droppedUnits: string[];
  readonly preserved: WardPreserved[];
} {
  const districtByKey = new Map(districts.map((d) => [d.key, d]));
  const badGroups = new Set<string>();
  const remainingInvalid: string[] = [];
  for (const key of invalidKeys) {
    const matched = districtByKey.get(key);
    if (matched !== undefined) {
      const groupKey = wardGroupKey(matched);
      if (groupKey !== null) badGroups.add(groupKey);
      continue;
    }
    remainingInvalid.push(key);
  }
  if (badGroups.size === 0) {
    return { districts: [...districts], remainingInvalid, droppedUnits: [], preserved: [] };
  }
  const droppedByGroup = new Map<
    string,
    { unitGeoid: string; layerKey: string | undefined; districts: WardDistrict[] }
  >();
  const kept: WardDistrict[] = [];
  for (const district of districts) {
    const unit = wardUnitFromKey(district.key);
    const groupKey = wardGroupKey(district);
    if (unit !== null && groupKey !== null && badGroups.has(groupKey)) {
      const existing = droppedByGroup.get(groupKey);
      if (existing === undefined) {
        droppedByGroup.set(groupKey, {
          unitGeoid: unit,
          layerKey: district.layerKey,
          districts: [district],
        });
      } else {
        existing.districts.push(district);
      }
      continue;
    }
    kept.push(district);
  }
  const preserved: WardPreserved[] = [];
  const droppedUnitSet = new Set<string>();
  const sortedBad = [...droppedByGroup.values()].sort(
    (a, b) =>
      Buffer.compare(Buffer.from(a.unitGeoid), Buffer.from(b.unitGeoid)) ||
      Buffer.compare(Buffer.from(a.layerKey ?? ''), Buffer.from(b.layerKey ?? '')),
  );
  for (const group of sortedBad) {
    const prev = previousWardsForGroup(
      previousWards,
      group.unitGeoid,
      group.layerKey,
      group.districts,
    );
    const layer = group.layerKey ?? `ward:${group.unitGeoid}`;
    if (prev.length > 0 && prev.every((row) => row.geometry.lookup_wkb !== null)) {
      for (const row of prev) {
        kept.push({
          key: row.key,
          jurisdictionKey: row.jurisdictionKey,
          name: row.name,
          geometry: row.geometry,
          lookupWkbHex: row.geometry.lookup_wkb ?? '',
          layerKey: row.layerKey ?? layer,
          preserved: true,
        });
      }
      preserved.push({
        layer,
        unitGeoid: group.unitGeoid,
        reason: 'invalid_geometry',
        previousCount: prev.length,
        fetchedCount: group.districts.length,
      });
    } else {
      droppedUnitSet.add(group.unitGeoid);
    }
  }
  kept.sort((a, b) => Buffer.compare(Buffer.from(a.key), Buffer.from(b.key)));
  return {
    districts: kept,
    remainingInvalid,
    droppedUnits: [...droppedUnitSet].sort(),
    preserved,
  };
}

/** Compares newly built ward districts against stored ward districts by `(key, geom_hash)`. */
export function wardDistrictsChanged(
  previousWards: ReadonlyMap<string, readonly StoredWardDistrict[]>,
  nextDistricts: readonly WardDistrict[],
): { readonly changed: boolean; readonly changedUnits: readonly string[] } {
  const nextByUnit = new Map<string, Map<string, string>>();
  for (const district of nextDistricts) {
    const unit = wardUnitFromKey(district.key);
    if (unit === null) continue;
    let map = nextByUnit.get(unit);
    if (map === undefined) {
      map = new Map();
      nextByUnit.set(unit, map);
    }
    map.set(district.key, district.geometry.geom_hash);
  }
  const allUnits = new Set([...previousWards.keys(), ...nextByUnit.keys()]);
  const changedUnits: string[] = [];
  for (const unit of [...allUnits].sort()) {
    const prevList = previousWards.get(unit) ?? [];
    const nextMap = nextByUnit.get(unit) ?? new Map<string, string>();
    if (prevList.length !== nextMap.size) {
      changedUnits.push(unit);
      continue;
    }
    if (prevList.some((row) => nextMap.get(row.key) !== row.geometry.geom_hash)) {
      changedUnits.push(unit);
    }
  }
  return { changed: changedUnits.length > 0, changedUnits };
}

function withQueryParam(url: string, key: string, value: string): string {
  const parsed = new URL(url);
  parsed.searchParams.set(key, value);
  return parsed.toString();
}

function hasExceededTransferLimit(json: Record<string, unknown>): boolean {
  if (json['exceededTransferLimit'] === true) return true;
  const props = json['properties'];
  return (
    typeof props === 'object' &&
    props !== null &&
    (props as Record<string, unknown>)['exceededTransferLimit'] === true
  );
}

async function fetchLayerGeoJson(
  ctx: RunContext,
  entry: BoundarySource,
): Promise<{ json: object } | { reason: string }> {
  const readPage = async (
    url: string,
    fileName: string,
  ): Promise<{ json: Record<string, unknown> } | { reason: string }> => {
    const file = await ensureDatasetFile(ctx, {
      dataset: WARD_DATASET,
      edition: entry.retrieved_on,
      url,
      file: fileName,
      class: 'api',
      maxBytes: WARD_MAX_BYTES,
      expectContentType: GEOJSON,
    });
    if (!('key' in file)) {
      return { reason: 'needsSeed' in file ? 'needs_seed' : file.failed };
    }
    const chunks: Buffer[] = [];
    for await (const chunk of await openDatasetFile(ctx, file.key)) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
    }
    let json: unknown;
    try {
      json = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      return { reason: 'the layer is not JSON' };
    }
    const geoJsonError = geoJsonObjectError(json);
    if (geoJsonError !== null) {
      return { reason: geoJsonError };
    }
    return { json: json as Record<string, unknown> };
  };

  const first = await readPage(entry.url, `${entry.key}.geojson`);
  if ('reason' in first) return first;
  if (entry.paginate !== true || !hasExceededTransferLimit(first.json)) {
    return first;
  }
  const rawInitial = first.json['features'];
  const initialFeatures: unknown[] = Array.isArray(rawInitial)
    ? [...(rawInitial as unknown[])]
    : [];
  if (initialFeatures.length === 0) return first;
  let offset = initialFeatures.length;
  for (let page = 1; page < MAX_WARD_PAGES; page += 1) {
    const pageUrl = withQueryParam(entry.url, 'resultOffset', String(offset));
    const next = await readPage(pageUrl, `${entry.key}-page-${String(page)}.geojson`);
    if ('reason' in next) return next;
    const rawNext = next.json['features'];
    const features: unknown[] = Array.isArray(rawNext) ? (rawNext as unknown[]) : [];
    if (features.length === 0) break;
    initialFeatures.push(...features);
    offset += features.length;
    if (!hasExceededTransferLimit(next.json)) break;
  }
  return { json: { ...first.json, features: initialFeatures } };
}

function toPreservedDistricts(
  stored: readonly StoredWardDistrict[],
  entry: BoundarySource,
): WardDistrict[] {
  return stored.map((row) => ({
    key: row.key,
    jurisdictionKey: row.jurisdictionKey,
    name: row.name,
    geometry: row.geometry,
    lookupWkbHex: row.geometry.lookup_wkb ?? '',
    layerKey: entry.key,
    ...(entry.max_population_deviation_pct === undefined
      ? {}
      : { maxPopulationDeviationPct: entry.max_population_deviation_pct }),
    preserved: true,
  }));
}

function candidatePreviousUnitsForEntry(
  entry: BoundarySource,
  stateFips: string,
  owners: {
    readonly countyOwners: ReadonlyMap<string, string>;
    readonly allUnitOwners: ReadonlyMap<string, string>;
  },
  previousWards: ReadonlyMap<string, readonly StoredWardDistrict[]> | undefined,
): string[] {
  if (previousWards === undefined || previousWards.size === 0) return [];
  const excluded = new Set(entry.exclude_geoids ?? []);
  const hasPrevForEntry = (geoid: string): boolean =>
    previousWardsForGroup(previousWards, geoid, entry.key, undefined, entry.office_types).length >
    0;
  const singleGeoid = boundaryUnitGeoid(entry);
  if (singleGeoid !== null) {
    return !excluded.has(singleGeoid) && hasPrevForEntry(singleGeoid) ? [singleGeoid] : [];
  }
  if (entry.unit_map !== undefined) {
    return [...new Set(Object.values(entry.unit_map))]
      .filter((geoid) => !excluded.has(geoid) && hasPrevForEntry(geoid))
      .sort();
  }
  const sourceOwners = entry.format === 'tiger_cousub' ? owners.countyOwners : owners.allUnitOwners;
  return [...previousWards.keys()]
    .filter(
      (geoid) =>
        geoid.startsWith(stateFips) &&
        !excluded.has(geoid) &&
        sourceOwners.has(geoid) &&
        hasPrevForEntry(geoid),
    )
    .sort();
}

/** Units targeted by more than one boundary entry in the same state (need office-kind key scoping). */
function multiLayerUnitsOf(entries: readonly BoundarySource[]): Set<string> {
  const counts = new Map<string, number>();
  const bump = (geoid: string): void => {
    counts.set(geoid, (counts.get(geoid) ?? 0) + 1);
  };
  for (const entry of entries) {
    const excluded = new Set(entry.exclude_geoids ?? []);
    const singleGeoid = boundaryUnitGeoid(entry);
    if (singleGeoid !== null) {
      if (!excluded.has(singleGeoid)) bump(singleGeoid);
    } else if (entry.unit_map !== undefined) {
      for (const geoid of new Set(Object.values(entry.unit_map))) {
        if (!excluded.has(geoid)) bump(geoid);
      }
    }
  }
  const multi = new Set<string>();
  for (const [geoid, count] of counts) {
    if (count > 1) multi.add(geoid);
  }
  return multi;
}

/**
 * Every registered layer of the state's places, counties, or school districts: downloaded through
 * the fetcher (`api` class) into `datasets/ward-layers/<retrieved_on>/<key>.geojson`, or read from
 * the already-downloaded Census `cousub` layer. When `previousWards` is supplied, any failed layer
 * or unit whose fetched district count drops below its stored count preserves its last good stored
 * shapes and logs a warning alarm instead of dropping districts.
 */
export async function buildWardDistricts(
  ctx: RunContext,
  input: {
    entries: readonly BoundarySource[];
    stateFips: string;
    /** The jurisdiction key of the unit joined to each place GEOID. */
    placeOwners: ReadonlyMap<string, string>;
    /** The jurisdiction key of the unit joined to each 5-digit county GEOID. */
    countyOwners?: ReadonlyMap<string, string>;
    /** The jurisdiction key of the unit joined to each 7-digit school district GEOID. */
    schoolOwners?: ReadonlyMap<string, string>;
    /** The jurisdiction key of the unit joined to each 10-digit county subdivision GEOID. */
    cousubOwners?: ReadonlyMap<string, string>;
    /** The jurisdiction key of the state joined to each 2-digit state GEOID. */
    stateOwners?: ReadonlyMap<string, string>;
    /** The state's already-loaded Census TIGER `cousub` features. */
    cousubFeatures?: readonly LayerFeature[];
    /** Previously stored ward districts by unit GEOID, for last-good-shape preservation. */
    previousWards?: ReadonlyMap<string, readonly StoredWardDistrict[]>;
    mask: MultiPolygonCoords;
  },
): Promise<{
  districts: WardDistrict[];
  failures: WardFailure[];
  preserved?: WardPreserved[];
}> {
  const districts: WardDistrict[] = [];
  const seenKeys = new Set<string>();
  const failures: WardFailure[] = [];
  const preserved: WardPreserved[] = [];
  const countyOwners = input.countyOwners ?? new Map<string, string>();
  const schoolOwners = input.schoolOwners ?? new Map<string, string>();
  const cousubOwners = input.cousubOwners ?? new Map<string, string>();
  const stateOwners = input.stateOwners ?? new Map<string, string>();
  const allUnitOwners = new Map<string, string>([
    ...input.placeOwners,
    ...countyOwners,
    ...schoolOwners,
    ...cousubOwners,
    ...stateOwners,
  ]);

  /**
   * Appends districts for one layer while guaranteeing every emitted `district.key` is unique
   * across layers (first/higher-priority layer wins deterministically). If any district of a
   * `(unit, layer)` group collides with an already-emitted key, the entire colliding unit group
   * from the lower-priority layer is skipped so partial layers are never mixed.
   */
  const appendUniqueDistricts = (layerKey: string, incoming: readonly WardDistrict[]): void => {
    if (incoming.length === 0) return;
    const byGroup = new Map<string, WardDistrict[]>();
    const ungrouped: WardDistrict[] = [];
    for (const district of incoming) {
      const groupKey = wardGroupKey(district);
      if (groupKey === null) {
        ungrouped.push(district);
        continue;
      }
      const list = byGroup.get(groupKey) ?? [];
      list.push(district);
      byGroup.set(groupKey, list);
    }
    let duplicateCount = 0;
    let sampleKey: string | null = null;
    for (const groupList of byGroup.values()) {
      const colliding = groupList.find((d) => seenKeys.has(d.key));
      if (colliding !== undefined) {
        duplicateCount += groupList.length;
        sampleKey ??= colliding.key;
        continue;
      }
      for (const district of groupList) {
        if (seenKeys.has(district.key)) {
          duplicateCount += 1;
          sampleKey ??= district.key;
          continue;
        }
        seenKeys.add(district.key);
        districts.push(district);
      }
    }
    for (const district of ungrouped) {
      if (seenKeys.has(district.key)) {
        duplicateCount += 1;
        sampleKey ??= district.key;
        continue;
      }
      seenKeys.add(district.key);
      districts.push(district);
    }
    if (duplicateCount > 0) {
      ctx.log.warn('wards.duplicate_key', {
        layer: layerKey,
        duplicates: duplicateCount,
        sampleKey,
      });
    }
  };

  const keepPreviousForUnits = (
    entry: BoundarySource,
    units: readonly string[],
    reason: string,
    fetchedByUnit: ReadonlyMap<string, readonly WardDistrict[]>,
  ): void => {
    for (const unitGeoid of units) {
      const nextList = fetchedByUnit.get(unitGeoid);
      const prev = previousWardsForGroup(
        input.previousWards,
        unitGeoid,
        entry.key,
        nextList,
        entry.office_types,
      );
      if (prev.length === 0) continue;
      if (prev.some((row) => seenKeys.has(row.key))) continue;
      const fetchedCount = nextList?.length ?? 0;
      appendUniqueDistricts(entry.key, toPreservedDistricts(prev, entry));
      preserved.push({
        layer: entry.key,
        unitGeoid,
        reason,
        previousCount: prev.length,
        fetchedCount,
      });
      ctx.log.warn('wards.kept_last_good', {
        layer: entry.key,
        unitGeoid,
        reason,
        previousCount: prev.length,
        fetchedCount,
      });
    }
  };

  const commitEntryDistricts = (entry: BoundarySource, fetched: readonly WardDistrict[]): void => {
    const prevUnits = candidatePreviousUnitsForEntry(
      entry,
      input.stateFips,
      { countyOwners, allUnitOwners },
      input.previousWards,
    );
    if (prevUnits.length === 0) {
      appendUniqueDistricts(entry.key, fetched);
      return;
    }
    const fetchedByUnit = new Map<string, WardDistrict[]>();
    const ungrouped: WardDistrict[] = [];
    for (const district of fetched) {
      const unit = wardUnitFromKey(district.key);
      if (unit === null) {
        ungrouped.push(district);
        continue;
      }
      const list = fetchedByUnit.get(unit) ?? [];
      list.push(district);
      fetchedByUnit.set(unit, list);
    }
    appendUniqueDistricts(entry.key, ungrouped);
    const allUnits = new Set([...fetchedByUnit.keys(), ...prevUnits]);
    for (const unitGeoid of [...allUnits].sort()) {
      const nextList = fetchedByUnit.get(unitGeoid) ?? [];
      const prevList = previousWardsForGroup(
        input.previousWards,
        unitGeoid,
        entry.key,
        nextList,
        entry.office_types,
      );
      if (prevList.length > 0 && nextList.length < prevList.length) {
        const reason = nextList.length === 0 ? 'unit_missing' : 'district_count_dropped';
        failures.push({ layer: entry.key, reason });
        keepPreviousForUnits(entry, [unitGeoid], reason, new Map([[unitGeoid, nextList]]));
        continue;
      }
      appendUniqueDistricts(entry.key, nextList);
    }
  };

  const stateEntries = wardEntriesForState(input.entries, input.stateFips);
  const multiLayerUnits = multiLayerUnitsOf(stateEntries);
  for (const entry of stateEntries) {
    const prevUnits = candidatePreviousUnitsForEntry(
      entry,
      input.stateFips,
      { countyOwners, allUnitOwners },
      input.previousWards,
    );
    const fail = (reason: string) => {
      failures.push({ layer: entry.key, reason });
      ctx.log.warn('wards.layer_failed', { layer: entry.key, reason });
      if (prevUnits.length > 0) {
        keepPreviousForUnits(entry, prevUnits, reason, new Map());
      }
    };
    if (entry.format === 'tiger_cousub') {
      const result = await cousubWardDistricts(input.cousubFeatures ?? [], entry, {
        countyOwners,
        stateFips: input.stateFips,
        mask: input.mask,
        multiLayerUnits,
      });
      if ('reason' in result) {
        fail(result.reason);
        continue;
      }
      commitEntryDistricts(entry, result.districts);
      continue;
    }
    const singleGeoid = boundaryUnitGeoid(entry);
    let jurisdictionKey: string | undefined;
    if (singleGeoid !== null) {
      const owners =
        entry.county_geoid !== undefined
          ? countyOwners
          : entry.school_geoid !== undefined
            ? schoolOwners
            : entry.cousub_geoid !== undefined
              ? cousubOwners
              : entry.state_geoid !== undefined
                ? stateOwners
                : input.placeOwners;
      jurisdictionKey = owners.get(singleGeoid);
      if (jurisdictionKey === undefined) {
        fail('no loaded unit is joined to the place');
        continue;
      }
    }
    const fetched = await fetchLayerGeoJson(ctx, entry);
    if ('reason' in fetched) {
      fail(fetched.reason);
      continue;
    }
    const singleOfficeKind =
      singleGeoid !== null && multiLayerUnits.has(singleGeoid)
        ? (entry.office_types?.[0] ?? null)
        : null;
    const result =
      jurisdictionKey !== undefined
        ? await wardLayerDistricts(fetched.json, entry, {
            jurisdictionKey,
            stateFips: input.stateFips,
            mask: input.mask,
            officeKind: singleOfficeKind,
          })
        : await multiUnitWardLayerDistricts(fetched.json, entry, {
            unitOwners: allUnitOwners,
            stateFips: input.stateFips,
            mask: input.mask,
            multiLayerUnits,
          });
    if ('reason' in result) {
      fail(result.reason);
      continue;
    }
    commitEntryDistricts(entry, result.districts);
  }
  return preserved.length > 0 ? { districts, failures, preserved } : { districts, failures };
}
