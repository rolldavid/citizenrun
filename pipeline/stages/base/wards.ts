// Ward and council-district layers (D-320): every layer data/boundary_sources.yaml registers for
// the state's places, downloaded as GeoJSON, written as exact `ward:` districts through the
// geometry steps 2 to 8. Which cities have a layer is discovery's rule alone (every municipality of
// 10,000 or more whose council is elected by district or ward, largest first; ward-discover.ts):
// the stage loads every registered layer, with no limit a state.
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

export type WardDistrict = {
  readonly key: string;
  readonly jurisdictionKey: string;
  /** The label as the layer writes it. */
  readonly name: string;
  readonly geometry: GeometryRow;
  readonly lookupWkbHex: string;
  readonly display: MultiPolygonCoords;
};

export type WardFailure = { readonly layer: string; readonly reason: string };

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

async function toWardDistricts(
  keyed: readonly { key: string; jurisdictionKey: string; feature: LayerFeature }[],
  layerKey: string,
  ctx: { stateFips: string; mask: MultiPolygonCoords },
): Promise<{ districts: WardDistrict[] } | WardFailure> {
  const clipped = await displayLayer(
    keyed.map(({ feature }) => feature),
    ctx.mask,
  );
  const districts: WardDistrict[] = [];
  for (const { key, jurisdictionKey, feature } of keyed) {
    const display = clipped.get(key) ?? null;
    if (display === null) {
      return { layer: layerKey, reason: 'a feature lies outside the land' };
    }
    const shifted = shiftForAlaska(display, ctx.stateFips);
    const outline = outlineFor(shifted);
    const wkb = multiPolygonToWkb(feature.coords);
    const lookupWkbHex = toHex(wkb);
    districts.push({
      key,
      jurisdictionKey,
      name: feature.namelsad,
      lookupWkbHex,
      display,
      geometry: BGeometrySchema.parse({
        source_key: key,
        lookup_wkb: lookupWkbHex,
        display_wkb: toHex(multiPolygonToWkb(display)),
        label_point: await labelPoint(shifted),
        outline_svg: outline?.outline_svg ?? null,
        outline_bbox: outline?.outline_bbox ?? null,
        geom_hash: geomHash(wkb),
      }),
    });
  }
  districts.sort((a, b) => Buffer.compare(Buffer.from(a.key), Buffer.from(b.key)));
  return { districts };
}

/**
 * One single-unit layer's districts from its GeoJSON: every feature needs a label in `label_field`,
 * and no two labels may share a kebab form (after any optional `dissolve_field` merge).
 * Throws nothing for a bad layer: it returns the reason instead.
 */
export async function wardLayerDistricts(
  json: object,
  entry: BoundarySource,
  ctx: { jurisdictionKey: string; stateFips: string; mask: MultiPolygonCoords },
): Promise<{ districts: WardDistrict[] } | WardFailure> {
  const unitGeoid = boundaryUnitGeoid(entry);
  if (unitGeoid === null) {
    return { layer: entry.key, reason: 'multi-unit layer requires unitOwners' };
  }
  let read: { features: LayerFeature[]; invalid: string[] };
  try {
    read = await readGeoJsonLayer(json, {
      layer: entry.key,
      fields: { id: entry.label_field, name: entry.label_field },
      ...(entry.dissolve_field === undefined ? {} : { dissolveFields: [entry.dissolve_field] }),
    });
  } catch (error) {
    if (error instanceof LayerFieldError) {
      return { layer: entry.key, reason: 'a feature has no label' };
    }
    throw error;
  }
  if (read.invalid.length > 0) {
    return { layer: entry.key, reason: 'a feature has no valid polygon' };
  }
  if (read.features.length === 0) {
    return { layer: entry.key, reason: 'the layer has no feature' };
  }
  const prefix = entry.label_prefix ?? '';
  const byKebab = new Map<string, LayerFeature>();
  for (const raw of read.features) {
    const feature = { ...raw, namelsad: applyLabelPrefix(raw.namelsad, prefix) };
    const label = kebab(feature.namelsad);
    if (label === '') {
      return { layer: entry.key, reason: 'a feature has no label' };
    }
    if (byKebab.has(label)) {
      return { layer: entry.key, reason: 'two features share a label' };
    }
    byKebab.set(label, feature);
  }
  const keyed = [...byKebab].map(([label, feature]) => ({
    key: `ward:${unitGeoid}:${label}`,
    jurisdictionKey: ctx.jurisdictionKey,
    feature: { ...feature, geoid: `ward:${unitGeoid}:${label}` },
  }));
  return toWardDistricts(keyed, entry.key, ctx);
}

/**
 * Multi-unit GeoJSON layer (one statewide file covering many counties, cities, or school districts
 * keyed by `unit_field`). Units listed in `exclude_geoids` or not in `unitOwners` are skipped.
 */
export async function multiUnitWardLayerDistricts(
  json: object,
  entry: BoundarySource,
  ctx: {
    unitOwners: ReadonlyMap<string, string>;
    stateFips: string;
    mask: MultiPolygonCoords;
  },
): Promise<{ districts: WardDistrict[] } | WardFailure> {
  if (entry.unit_field === undefined) {
    return { layer: entry.key, reason: 'multi-unit layer has no unit_field' };
  }
  const dissolveFields =
    entry.dissolve_field === undefined ? undefined : [entry.unit_field, entry.dissolve_field];
  let read: { features: LayerFeature[]; invalid: string[] };
  try {
    read = await readGeoJsonLayer(json, {
      layer: entry.key,
      fields: { id: entry.unit_field, name: entry.label_field },
      ...(dissolveFields === undefined ? {} : { dissolveFields }),
    });
  } catch (error) {
    if (error instanceof LayerFieldError) {
      return { layer: entry.key, reason: 'a feature has no label' };
    }
    throw error;
  }
  if (read.invalid.length > 0) {
    return { layer: entry.key, reason: 'a feature has no valid polygon' };
  }
  if (read.features.length === 0) {
    return { layer: entry.key, reason: 'the layer has no feature' };
  }
  const excluded = new Set(entry.exclude_geoids ?? []);
  const prefix = entry.label_prefix ?? '';
  const byUnit = new Map<string, Map<string, LayerFeature>>();
  for (const raw of read.features) {
    const unitGeoid = raw.geoid.trim();
    if (excluded.has(unitGeoid) || !ctx.unitOwners.has(unitGeoid)) continue;
    const feature = { ...raw, namelsad: applyLabelPrefix(raw.namelsad, prefix) };
    const label = kebab(feature.namelsad);
    if (label === '') {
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
    unitLabels.set(label, feature);
  }
  const keyed: { key: string; jurisdictionKey: string; feature: LayerFeature }[] = [];
  for (const [unitGeoid, labels] of byUnit) {
    const jurisdictionKey = ctx.unitOwners.get(unitGeoid);
    if (jurisdictionKey === undefined) continue;
    for (const [label, feature] of labels) {
      const key = `ward:${unitGeoid}:${label}`;
      keyed.push({ key, jurisdictionKey, feature: { ...feature, geoid: key } });
    }
  }
  if (keyed.length === 0) {
    return { layer: entry.key, reason: 'no loaded unit matched the layer' };
  }
  return toWardDistricts(keyed, entry.key, ctx);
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
  return applyLabelPrefix(text, entry.label_prefix ?? '');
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
  for (const [countyGeoid, labels] of byCounty) {
    const jurisdictionKey = ctx.countyOwners.get(countyGeoid);
    if (jurisdictionKey === undefined) continue;
    for (const [label, feature] of labels) {
      const key = `ward:${countyGeoid}:${label}`;
      keyed.push({ key, jurisdictionKey, feature: { ...feature, geoid: key } });
    }
  }
  if (keyed.length === 0) {
    return { layer: entry.key, reason: 'no matching cousub districts found' };
  }
  return toWardDistricts(keyed, entry.key, ctx);
}

/**
 * Every registered layer of the state's places, counties, or school districts: downloaded through
 * the fetcher (`api` class) into `datasets/ward-layers/<retrieved_on>/<key>.geojson`, or read from
 * the already-downloaded Census `cousub` layer. A layer that fails is logged and counted and leaves
 * the other layers and the state's run alone.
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
    /** The state's already-loaded Census TIGER `cousub` features. */
    cousubFeatures?: readonly LayerFeature[];
    mask: MultiPolygonCoords;
  },
): Promise<{ districts: WardDistrict[]; failures: WardFailure[] }> {
  const districts: WardDistrict[] = [];
  const failures: WardFailure[] = [];
  const countyOwners = input.countyOwners ?? new Map<string, string>();
  const schoolOwners = input.schoolOwners ?? new Map<string, string>();
  const allUnitOwners = new Map<string, string>([
    ...input.placeOwners,
    ...countyOwners,
    ...schoolOwners,
  ]);
  for (const entry of wardEntriesForState(input.entries, input.stateFips)) {
    const fail = (reason: string) => {
      failures.push({ layer: entry.key, reason });
      ctx.log.warn('wards.layer_failed', { layer: entry.key, reason });
    };
    if (entry.format === 'tiger_cousub') {
      const result = await cousubWardDistricts(input.cousubFeatures ?? [], entry, {
        countyOwners,
        stateFips: input.stateFips,
        mask: input.mask,
      });
      if ('reason' in result) {
        fail(result.reason);
        continue;
      }
      appendAll(districts, result.districts);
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
            : input.placeOwners;
      jurisdictionKey = owners.get(singleGeoid);
      if (jurisdictionKey === undefined) {
        fail('no loaded unit is joined to the place');
        continue;
      }
    }
    const file = await ensureDatasetFile(ctx, {
      dataset: WARD_DATASET,
      edition: entry.retrieved_on,
      url: entry.url,
      file: `${entry.key}.geojson`,
      class: 'api',
      maxBytes: WARD_MAX_BYTES,
      expectContentType: GEOJSON,
    });
    if (!('key' in file)) {
      fail('needsSeed' in file ? 'needs_seed' : file.failed);
      continue;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of await openDatasetFile(ctx, file.key)) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
    }
    let json: unknown;
    try {
      json = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      fail('the layer is not JSON');
      continue;
    }
    if (typeof json !== 'object' || json === null) {
      fail('the layer is not a GeoJSON object');
      continue;
    }
    const result =
      jurisdictionKey !== undefined
        ? await wardLayerDistricts(json, entry, {
            jurisdictionKey,
            stateFips: input.stateFips,
            mask: input.mask,
          })
        : await multiUnitWardLayerDistricts(json, entry, {
            unitOwners: allUnitOwners,
            stateFips: input.stateFips,
            mask: input.mask,
          });
    if ('reason' in result) {
      fail(result.reason);
      continue;
    }
    appendAll(districts, result.districts);
  }
  return { districts, failures };
}
