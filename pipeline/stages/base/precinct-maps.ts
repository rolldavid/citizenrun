// Generic official/reviewed precinct map layer reader driven by `data/precinct-maps.yaml`.
// Supports ArcGIS FeatureServer paginated GeoJSON (Michigan 2026, Indiana 2026, etc.) and
// compressed national GeoJSON compilations (Idaho 2024, Ohio 2024), guaranteeing clean replacement
// of legacy 2020 `tiger:vtd:` districts for every covered county.
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import type { PrecinctMapEntry } from '../../lib/data-files-precinct-maps.ts';
import type { RunContext } from '../../lib/runner.ts';
import { ensureDatasetFile, openDatasetFile } from '../../sources/dataset.ts';
import {
  completeStatePrecinctMap,
  encodePrecinctCode,
  precinctMapDistrictName,
  statePrecinctKey,
} from '../../sources/precinct-keys.ts';
import { vtdCounty } from '../expand/precincts.ts';
import type { VotingDistrictLayer } from '../s01-base.ts';
import { exactDistrictRow } from './districts.ts';
import { featuresFromGeoJson, lookupProducts } from './geometry.ts';
import type { MultiPolygonCoords } from './geometry.ts';
import { vtdGeometryRows } from './vtd.ts';
import { GEOJSON } from './wards.ts';

const MAX_ARCGIS_PAGES = 30;
const MAX_ARCGIS_PAGE_BYTES = 50_000_000;
const MAX_GEOJSON_GZ_BYTES = 100_000_000;
const GEOJSON_GZ_CONTENT =
  /^(application\/(x-)?gzip|application\/octet-stream|application\/((vnd\.)?geo\+)?json|text\/plain)\b/i;

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function normalizeLabel(raw: string): string {
  return raw.trim().replace(/\s+/gu, ' ');
}

/** Builds a paginated GeoJSON query URL for an ArcGIS FeatureServer precinct layer. */
export function arcgisPrecinctQueryUrl(
  entry: PrecinctMapEntry,
  offset: number,
  pageSize: number = entry.max_record_count ?? 2000,
): string {
  const objectIdField = entry.object_id_field ?? 'OBJECTID';
  const outFields = [
    objectIdField,
    entry.key_field,
    ...(entry.county_field ? [entry.county_field] : []),
    entry.label_field,
    ...(entry.short_label_field ? [entry.short_label_field] : []),
    ...(entry.ward_field ? [entry.ward_field] : []),
    ...(entry.precinct_field ? [entry.precinct_field] : []),
  ];
  const uniqueFields = [...new Set(outFields)].join(',');
  const base = entry.url.replace(/\/+$/u, '');
  const params = new URLSearchParams({
    where: '1=1',
    outFields: uniqueFields,
    orderByFields: objectIdField,
    resultOffset: String(offset),
    resultRecordCount: String(pageSize),
    returnGeometry: 'true',
    outSR: '4326',
    f: 'geojson',
  });
  return `${base}/query?${params.toString()}`;
}

/** Extracts a five-digit county GEOID from a raw feature property without applying `entry.counties` filtering. */
function parsePrecinctCountyGeoidUnfiltered(
  entry: PrecinctMapEntry,
  rawCounty: string | number | null | undefined,
): string | null {
  if (entry.county_fips_mode === 'fixed') {
    const fixed = entry.counties?.length === 1 ? entry.counties[0] : undefined;
    if (
      fixed === undefined ||
      !/^\d{5}$/u.test(fixed) ||
      !fixed.startsWith(entry.state_fips) ||
      fixed.endsWith('000')
    ) {
      return null;
    }
    return fixed;
  }
  if (rawCounty === null || rawCounty === undefined) return null;
  const text = String(rawCounty).trim();
  if (text === '') return null;
  let geoid: string | null = null;
  if (entry.county_fips_mode === '3digit') {
    if (!/^\d{1,3}$/u.test(text)) return null;
    geoid = entry.state_fips + text.padStart(3, '0');
  } else if (entry.county_fips_mode === '5digit') {
    if (!/^\d{5}$/u.test(text)) return null;
    geoid = text;
  } else if (entry.county_fips_mode === 'prefix5') {
    const prefix = text.slice(0, 5);
    if (!/^\d{5}$/u.test(prefix)) return null;
    geoid = prefix;
  } else {
    return null;
  }
  if (!geoid.startsWith(entry.state_fips) || geoid.endsWith('000')) return null;
  return geoid;
}

/** Extracts a five-digit county GEOID from a raw feature property according to `entry.county_fips_mode`. */
export function resolvePrecinctCountyGeoid(
  entry: PrecinctMapEntry,
  rawCounty: string | number | null | undefined,
): string | null {
  const geoid = parsePrecinctCountyGeoidUnfiltered(entry, rawCounty);
  if (geoid === null) return null;
  if (entry.counties !== undefined && !entry.counties.includes(geoid)) return null;
  return geoid;
}

export type PrecinctIdentifier = {
  readonly key: string;
  readonly county: string;
  readonly code: string;
  readonly label: string;
};

/**
 * Extracts and validates the canonical precinct district key, county GEOID, code, and label from
 * one feature's attribute map. Never reads voter counts or personal contact fields.
 */
export function extractPrecinctIdentifier(
  entry: PrecinctMapEntry,
  properties: Readonly<Record<string, string | number | null>>,
): PrecinctIdentifier | null {
  const rawCode = properties[entry.key_field];
  const rawLabel = properties[entry.label_field];
  const rawCounty = entry.county_field !== undefined ? properties[entry.county_field] : null;
  if (
    (typeof rawCode !== 'string' && typeof rawCode !== 'number') ||
    typeof rawLabel !== 'string'
  ) {
    return null;
  }
  const county = resolvePrecinctCountyGeoid(entry, rawCounty);
  if (county === null) return null;
  let code = String(rawCode).trim();
  let label = normalizeLabel(rawLabel);
  if (entry.geoid_label_delimiter !== undefined) {
    const prefix = `${county}${entry.geoid_label_delimiter}`;
    if (entry.label_field === entry.county_field) {
      if (!label.startsWith(prefix)) return null;
      label = normalizeLabel(label.slice(prefix.length));
    }
    if (entry.key_field === entry.county_field) {
      if (!code.startsWith(prefix)) return null;
      const encoded = encodePrecinctCode(code.slice(prefix.length));
      if (encoded === null) return null;
      code = encoded;
    }
  }
  if (entry.strip_leading_zeros === true) {
    code = code.replace(/^0+(?=[1-9A-Za-z])/u, '') || '0';
    label = label.replace(/^0+(?=[1-9A-Za-z])/u, '') || '0';
  }
  if (code === '' || label === '') return null;
  const key = statePrecinctKey(entry.state, county, code);
  if (key === null) return null;
  return { key, county, code, label };
}

/**
 * Builds and validates a `VotingDistrictLayer` from one or more GeoJSON FeatureCollection objects
 * for a `data/precinct-maps.yaml` entry. Rejects invalid geometry, missing/duplicate keys, county
 * count mismatches, or total count mismatches.
 */
export async function buildPrecinctMapLayer(
  entry: PrecinctMapEntry,
  collections: readonly unknown[],
  mask: MultiPolygonCoords,
): Promise<VotingDistrictLayer> {
  const mergedFeatures: unknown[] = [];
  let nullGeometries = 0;
  const allowedNulls = entry.allow_null_geometries ?? 0;
  const countyScope =
    entry.counties !== undefined && entry.county_fips_mode !== 'fixed'
      ? new Set(entry.counties)
      : null;
  for (const collection of collections) {
    if (
      typeof collection !== 'object' ||
      collection === null ||
      !Array.isArray((collection as Record<string, unknown>)['features'])
    ) {
      throw new Error(`Invalid ${entry.state} precinct GeoJSON page`);
    }
    for (const feature of (collection as Record<string, unknown>)['features'] as unknown[]) {
      if (countyScope !== null && typeof feature === 'object' && feature !== null) {
        const props = (feature as Record<string, unknown>)['properties'];
        if (typeof props === 'object' && props !== null && entry.county_field !== undefined) {
          const rawCounty = (props as Record<string, string | number | null | undefined>)[
            entry.county_field
          ];
          const featureCounty = parsePrecinctCountyGeoidUnfiltered(entry, rawCounty);
          if (featureCounty !== null && !countyScope.has(featureCounty)) {
            continue;
          }
        }
      }
      if (
        allowedNulls > 0 &&
        typeof feature === 'object' &&
        feature !== null &&
        (feature as Record<string, unknown>)['geometry'] === null
      ) {
        nullGeometries += 1;
        continue;
      }
      mergedFeatures.push(feature);
    }
  }
  if (nullGeometries > allowedNulls) {
    throw new Error(
      `Invalid ${entry.state} precinct inventory: ${String(nullGeometries)} null geometries exceed allowed ${String(allowedNulls)}`,
    );
  }
  const combined = { type: 'FeatureCollection', features: mergedFeatures };
  const raw = featuresFromGeoJson(combined, {
    layer: `${entry.state} precincts`,
    fields: { id: entry.key_field, name: entry.label_field },
  });
  if (raw.invalid.length > 0 || raw.features.length !== entry.expected_count) {
    throw new Error(
      `Invalid ${entry.state} precinct inventory: expected ${String(entry.expected_count)}, got ${String(raw.features.length)} (${String(raw.invalid.length)} invalid)`,
    );
  }

  const districts = [];
  const inputs = [];
  const counts = new Map<string, number>();
  const seenKeys = new Set<string>();

  for (const feature of [...raw.features].sort((a, b) => byteOrder(a.geoid, b.geoid))) {
    const id = extractPrecinctIdentifier(entry, feature.properties);
    if (id === null || seenKeys.has(id.key)) {
      throw new Error(
        `Inconsistent or duplicate ${entry.state} precinct identifier: ${feature.geoid}`,
      );
    }
    seenKeys.add(id.key);
    const { lookup_wkb, geom_hash } = lookupProducts(feature);
    districts.push(
      exactDistrictRow(
        {
          key: id.key,
          name: precinctMapDistrictName(id.label, entry.map_year),
          jurisdictionKey: `state:${entry.state}`,
          level: 'special',
        },
        geom_hash,
        null,
      ),
    );
    inputs.push({ key: id.key, lookupWkbHex: lookup_wkb });
    counts.set(id.county, (counts.get(id.county) ?? 0) + 1);
  }

  if (
    !completeStatePrecinctMap(
      {
        state: entry.state,
        expectedCount: entry.expected_count,
        expectedCounties: entry.expected_counties,
        counties: entry.counties,
        lookupHash: entry.lookup_hash,
      },
      districts,
    )
  ) {
    throw new Error(`${entry.state} precinct map failed completeness validation`);
  }

  const shaped = await vtdGeometryRows(inputs, { stateFips: entry.state_fips, mask });
  const check = shaped.checks[0];
  if (
    !check?.passed ||
    shaped.rows.size !== districts.length ||
    districts.some((d) => shaped.rows.get(d.source_key)?.geom_hash !== d.geom_hash)
  ) {
    throw new Error(`${entry.state} precinct map failed geometry validation`);
  }

  return {
    districts,
    geometry: [...shaped.rows.values()],
    counties: [...counts]
      .sort(([a], [b]) => byteOrder(a, b))
      .map(([county_geoid, actual]) => ({ county_geoid, actual, pseudo: 0 })),
    counters: {
      [`precinct:${entry.dataset}`]: districts.length,
      [`precinct:${entry.state.toLowerCase()}-counties`]: counts.size,
    },
    check,
    used: [[entry.dataset, entry.edition]],
  };
}

/**
 * Replaces legacy 2020 `tiger:vtd:` districts, geometry rows, and county counts for every county
 * present in `mapLayer` in the same run so a county never carries both 2020 and current precinct
 * keys at once.
 */
export function replaceCountyVtds(
  vtdLayer: VotingDistrictLayer,
  mapLayer: VotingDistrictLayer,
): VotingDistrictLayer {
  const replacedCounties = new Set(mapLayer.counties.map((c) => c.county_geoid));
  const keepKey = (sourceKey: string): boolean => {
    const county = vtdCounty(sourceKey);
    return county === null || !replacedCounties.has(county);
  };
  const districts = [
    ...vtdLayer.districts.filter((d) => keepKey(d.source_key)),
    ...mapLayer.districts,
  ].sort((a, b) => byteOrder(a.source_key, b.source_key));
  const geometry = [
    ...vtdLayer.geometry.filter((g) => keepKey(g.source_key)),
    ...mapLayer.geometry,
  ].sort((a, b) => byteOrder(a.source_key, b.source_key));
  const counties = [
    ...vtdLayer.counties.filter((c) => !replacedCounties.has(c.county_geoid)),
    ...mapLayer.counties,
  ].sort((a, b) => byteOrder(a.county_geoid, b.county_geoid));
  const counters: Record<string, number> = { ...vtdLayer.counters };
  for (const [key, value] of Object.entries(mapLayer.counters)) {
    counters[key] = (counters[key] ?? 0) + value;
  }
  counters['precinct:replaced-vtd-counties'] = replacedCounties.size;
  return {
    districts,
    geometry,
    counties,
    counters,
    used: [...vtdLayer.used, ...mapLayer.used],
    check: {
      passed: vtdLayer.check.passed && mapLayer.check.passed,
      detail: `${vtdLayer.check.detail}; ${mapLayer.check.detail}`,
    },
  };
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

/** Fetches an ArcGIS FeatureServer or compressed GeoJSON precinct layer into the dataset store and validates it. */
export async function readPrecinctMapLayer(
  ctx: RunContext,
  entry: PrecinctMapEntry,
  mask: MultiPolygonCoords,
): Promise<VotingDistrictLayer> {
  if (entry.format === 'geojson_gz') {
    const file = await ensureDatasetFile(ctx, {
      dataset: entry.dataset,
      edition: entry.edition,
      url: entry.url,
      sourceUrl: entry.source_url,
      file: `${entry.state.toLowerCase()}-precincts.geojson.gz`,
      maxBytes: MAX_GEOJSON_GZ_BYTES,
      class: 'api',
      expectContentType: GEOJSON_GZ_CONTENT,
    });
    if (!('key' in file)) {
      throw new Error(`${entry.state} precinct map archive unavailable`);
    }
    const chunks: Buffer[] = [];
    for await (const chunk of await openDatasetFile(ctx, file.key)) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
    }
    const compressed = Buffer.concat(chunks);
    if (entry.sha256 !== undefined) {
      const digest = createHash('sha256').update(compressed).digest('hex');
      if (digest !== entry.sha256) {
        throw new Error(`${entry.state} precinct map changed; review before switching maps`);
      }
    }
    const text = gunzipSync(compressed).toString('utf8');
    const parsed: unknown = JSON.parse(text);
    return buildPrecinctMapLayer(entry, [parsed], mask);
  }
  if (entry.format !== 'arcgis_geojson') {
    throw new Error(
      `Unsupported precinct map format ${entry.format} for ${entry.state} in precinct map reader`,
    );
  }
  const pageSize = entry.max_record_count ?? 2000;
  const collections: unknown[] = [];
  const pageDigests: string[] = [];
  let offset = 0;

  for (let page = 0; page < MAX_ARCGIS_PAGES; page += 1) {
    const url = arcgisPrecinctQueryUrl(entry, offset, pageSize);
    const file = await ensureDatasetFile(ctx, {
      dataset: entry.dataset,
      edition: entry.edition,
      url,
      sourceUrl: entry.source_url,
      file: `${entry.state.toLowerCase()}-precincts-p${String(page)}.geojson`,
      maxBytes: MAX_ARCGIS_PAGE_BYTES,
      class: 'api',
      expectContentType: GEOJSON,
    });
    if (!('key' in file)) {
      throw new Error(`${entry.state} precinct map page ${String(page)} unavailable`);
    }
    const chunks: Buffer[] = [];
    for await (const chunk of await openDatasetFile(ctx, file.key)) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
    }
    const bytes = Buffer.concat(chunks);
    pageDigests.push(createHash('sha256').update(bytes).digest('hex'));
    const parsed: unknown = JSON.parse(bytes.toString('utf8'));
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      !Array.isArray((parsed as Record<string, unknown>)['features'])
    ) {
      throw new Error(`Invalid ${entry.state} precinct GeoJSON page ${String(page)}`);
    }
    const record = parsed as Record<string, unknown>;
    const features = record['features'] as unknown[];
    collections.push(record);
    if (features.length === 0) break;
    offset += features.length;
    if (!hasExceededTransferLimit(record) && features.length < pageSize) break;
  }

  if (entry.sha256 !== undefined) {
    const combinedHash = createHash('sha256').update(pageDigests.join('\n')).digest('hex');
    if (combinedHash !== entry.sha256) {
      throw new Error(`${entry.state} precinct map changed; review before switching maps`);
    }
  }

  return buildPrecinctMapLayer(entry, collections, mask);
}
