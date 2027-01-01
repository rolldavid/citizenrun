// Canonical precinct district key helpers across historical 2020 Census VTDs (`tiger:vtd:`) and
// current official/reviewed precinct maps (`precinct:<STATE>:<COUNTY_GEOID>:<CODE>`).
// Shared by Michigan now and designed so Indiana, Idaho, Ohio, Florida, and other states use the
// same key builder, parser, label formatter, and completeness validator.
import { createHash } from 'node:crypto';
import type { BDistrict } from '@citizenrun/shared';
import { PIPELINE_STATES } from '../lib/states.ts';
import { cityEd } from './nyc-precincts.ts';
import { oregonPrecinct } from './or-precincts.ts';
import { texasPrecinct } from './tx-precincts.ts';
import { washingtonPrecinct } from './wa-precincts.ts';

export const STATE_PRECINCT_PREFIX = 'precinct:';

const STATE_FIPS_BY_CODE: ReadonlyMap<string, string> = new Map(
  PIPELINE_STATES.map((row) => [row.code, row.fips]),
);

/** States with bespoke pre-existing precinct validators that enforce stricter key formats. */
const CUSTOM_PRECINCT_STATES: ReadonlySet<string> = new Set(['NY', 'OR', 'TX', 'WA']);

/** Safe identifier code segment in `precinct:<STATE>:<COUNTY_GEOID>:<CODE>`. */
const SAFE_PRECINCT_CODE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u;

/** Michigan official 2026 ArcGIS `PrecinctID` format: `WP-<county3>-<mcd5>-<ward2><precinct3>`. */
const MI_PRECINCT_ID = /^WP-(\d{3})-(\d{5})-([A-Za-z0-9]{4,6})$/u;

/** Michigan has 83 counties with odd 3-digit county FIPS codes `001` through `165`. */
export const MI_MAP = {
  state: 'MI',
  stateFips: '26',
  prefix: 'precinct:MI:',
  dataset: 'mi-sos-precincts',
  edition: '2026-09-29',
  mapYear: 2026,
  count: 3895,
  counties: 83,
} as const;

/** Indiana official 2026 ArcGIS `p26_stfid` format: `18<county3><4-5 digits>`. */
const IN_PRECINCT_ID = /^18(\d{3})\d{4,5}$/u;

/** Indiana has 92 counties with odd 3-digit county FIPS codes `001` through `183`. */
export const IN_MAP = {
  state: 'IN',
  stateFips: '18',
  prefix: 'precinct:IN:',
  dataset: 'in-gio-precincts',
  edition: '2026-09-11',
  mapYear: 2026,
  count: 5121,
  counties: 92,
} as const;

/** Broward County, Florida official 2024 GIS voter precincts (`A001`..`Z001`, 358 precincts). */
const FL_BROWARD_PRECINCT_ID = /^[A-Z]\d{3}$/u;

export const FL_BROWARD_MAP = {
  state: 'FL',
  stateFips: '12',
  county: '12011',
  prefix: 'precinct:FL:12011:',
  dataset: 'fl-broward-precincts',
  edition: '2026-08-14',
  mapYear: 2024,
  count: 358,
  counties: ['12011'],
} as const;

/** Idaho has 44 counties with odd 3-digit county FIPS codes `001` through `087`. */
export const ID_MAP = {
  state: 'ID',
  stateFips: '16',
  prefix: 'precinct:ID:',
  dataset: 'id-nyt-2024-precincts',
  edition: '2024-11-05',
  mapYear: 2024,
  count: 971,
  counties: 44,
  parties: ['constitution', 'democratic', 'libertarian', 'republican'] as const,
} as const;

/** Ohio has 88 counties with odd 3-digit county FIPS codes `001` through `175`. */
export const OH_MAP = {
  state: 'OH',
  stateFips: '39',
  prefix: 'precinct:OH:',
  dataset: 'oh-nyt-2024-precincts',
  edition: '2024-11-05',
  mapYear: 2024,
  count: 8876,
  counties: 88,
  excludePerPrecinctCounties: ['39049'] as const,
} as const;

/** Montana has 56 counties with odd 3-digit county FIPS codes `001` through `111`. */
export const MT_MAP = {
  state: 'MT',
  stateFips: '30',
  prefix: 'precinct:MT:',
  dataset: 'mt-msl-precincts',
  edition: '2026-10-20',
  mapYear: 2026,
  count: 728,
  counties: 56,
  officesPerPrecinct: 2,
} as const;

/** Kansas Sedgwick County (`20173`) official 2026 ArcGIS precinct layer (541 precincts). */
export const KS_SEDGWICK_MAP = {
  state: 'KS',
  stateFips: '20',
  prefix: 'precinct:KS:',
  dataset: 'ks-sedgwick-precincts',
  edition: '2026-12-18',
  mapYear: 2026,
  count: 541,
  expectedCounties: 1,
  counties: ['20173'] as const,
} as const;

/** Arizona 15 valid county GEOIDs (includes even-numbered 04012 La Paz County). */
const AZ_COUNTY_GEOIDS: ReadonlySet<string> = new Set([
  '04001',
  '04003',
  '04005',
  '04007',
  '04009',
  '04011',
  '04012',
  '04013',
  '04015',
  '04017',
  '04019',
  '04021',
  '04023',
  '04025',
  '04027',
]);

/** Arizona has 15 counties across all five ballot-recognized parties in its template. */
export const AZ_MAP = {
  state: 'AZ',
  stateFips: '04',
  prefix: 'precinct:AZ:',
  dataset: 'az-nyt-2024-precincts',
  edition: '2024-11-05',
  mapYear: 2024,
  count: 1694,
  counties: 15,
  parties: ['democratic', 'green', 'libertarian', 'no_labels', 'republican'] as const,
} as const;

/** New Jersey 2024 compilation covering the 20 counties outside Sussex County (`34037`). */
export const NJ_MAP = {
  state: 'NJ',
  stateFips: '34',
  prefix: 'precinct:NJ:',
  dataset: 'nj-nyt-2024-precincts',
  edition: '2024-11-05',
  mapYear: 2024,
  count: 6266,
  expectedCounties: 20,
  counties: [
    '34001',
    '34003',
    '34005',
    '34007',
    '34009',
    '34011',
    '34013',
    '34015',
    '34017',
    '34019',
    '34021',
    '34023',
    '34025',
    '34027',
    '34029',
    '34031',
    '34033',
    '34035',
    '34039',
    '34041',
  ] as const,
} as const;

export type ParsedStatePrecinctKey = {
  readonly state: string;
  readonly county: string;
  readonly code: string;
};

/** Validates a Michigan 2026 precinct key `precinct:MI:26<county3>:WP-<county3>-<mcd5>-<wp>`. */
export function michiganPrecinct(key: string): ParsedStatePrecinctKey | null {
  const match = /^precinct:MI:(26(\d{3})):(WP-\d{3}-\d{5}-[A-Za-z0-9]{4,6})$/u.exec(key);
  if (!match) return null;
  const [, county, county3, code] = match;
  if (!county || !county3 || !code) return null;
  const num = Number(county3);
  if (!Number.isInteger(num) || num < 1 || num > 165 || num % 2 !== 1) return null;
  const idParts = MI_PRECINCT_ID.exec(code);
  if (!idParts || idParts[1] !== county3) return null;
  return { state: 'MI', county, code };
}

/** Validates an Indiana 2026 precinct key `precinct:IN:18<county3>:18<county3><4-5 digits>`. */
export function indianaPrecinct(key: string): ParsedStatePrecinctKey | null {
  const match = /^precinct:IN:(18(\d{3})):(18\d{3}\d{4,5})$/u.exec(key);
  if (!match) return null;
  const [, county, county3, code] = match;
  if (!county || !county3 || !code) return null;
  const num = Number(county3);
  if (!Number.isInteger(num) || num < 1 || num > 183 || num % 2 !== 1) return null;
  const idParts = IN_PRECINCT_ID.exec(code);
  if (!idParts || idParts[1] !== county3) return null;
  return { state: 'IN', county, code };
}

/** Validates a Broward County, Florida precinct key `precinct:FL:12011:<Letter><3 digits>`. */
export function floridaBrowardPrecinct(key: string): ParsedStatePrecinctKey | null {
  const match = /^precinct:FL:(12011):([A-Z]\d{3})$/u.exec(key);
  if (!match?.[1] || !match[2] || !FL_BROWARD_PRECINCT_ID.test(match[2])) return null;
  return { state: 'FL', county: match[1], code: match[2] };
}

/** Validates an Idaho 2024 precinct key `precinct:ID:16<county3>:<safeCode>`. */
export function idahoPrecinct(key: string): ParsedStatePrecinctKey | null {
  const match = /^precinct:ID:(16(\d{3})):([A-Za-z0-9][A-Za-z0-9._-]{0,63})$/u.exec(key);
  if (!match) return null;
  const [, county, county3, code] = match;
  if (!county || !county3 || !code) return null;
  const num = Number(county3);
  if (!Number.isInteger(num) || num < 1 || num > 87 || num % 2 !== 1) return null;
  return { state: 'ID', county, code };
}

/** Validates an Ohio 2024 precinct key `precinct:OH:39<county3>:<safeCode>`. */
export function ohioPrecinct(key: string): ParsedStatePrecinctKey | null {
  const match = /^precinct:OH:(39(\d{3})):([A-Za-z0-9][A-Za-z0-9._-]{0,63})$/u.exec(key);
  if (!match) return null;
  const [, county, county3, code] = match;
  if (!county || !county3 || !code) return null;
  const num = Number(county3);
  if (!Number.isInteger(num) || num < 1 || num > 175 || num % 2 !== 1) return null;
  return { state: 'OH', county, code };
}

/** Validates a Montana 2026 precinct key `precinct:MT:30<county3>:<safeCode>`. */
export function montanaPrecinct(key: string): ParsedStatePrecinctKey | null {
  const match = /^precinct:MT:(30(\d{3})):([A-Za-z0-9][A-Za-z0-9._-]{0,63})$/u.exec(key);
  if (!match) return null;
  const [, county, county3, code] = match;
  if (!county || !county3 || !code) return null;
  const num = Number(county3);
  if (!Number.isInteger(num) || num < 1 || num > 111 || num % 2 !== 1) return null;
  return { state: 'MT', county, code };
}

/** Validates a Kansas precinct key `precinct:KS:20<county3>:<safeCode>` (105 counties, odd FIPS `001`–`209`). */
export function kansasPrecinct(key: string): ParsedStatePrecinctKey | null {
  const match = /^precinct:KS:(20(\d{3})):([A-Za-z0-9][A-Za-z0-9._-]{0,63})$/u.exec(key);
  if (!match) return null;
  const [, county, county3, code] = match;
  if (!county || !county3 || !code) return null;
  const num = Number(county3);
  if (!Number.isInteger(num) || num < 1 || num > 209 || num % 2 !== 1) return null;
  return { state: 'KS', county, code };
}

/** Validates an Arizona 2024 precinct key `precinct:AZ:04<county3>:<safeCode>` (15 counties including 04012 La Paz). */
export function arizonaPrecinct(key: string): ParsedStatePrecinctKey | null {
  const match = /^precinct:AZ:(04\d{3}):([A-Za-z0-9][A-Za-z0-9._-]{0,63})$/u.exec(key);
  if (!match) return null;
  const [, county, code] = match;
  if (!county || !code || !AZ_COUNTY_GEOIDS.has(county)) return null;
  return { state: 'AZ', county, code };
}

/** Validates a New Jersey 2024 precinct key `precinct:NJ:34<county3>:<safeCode>` (21 counties, odd FIPS `001`–`041`). */
export function newJerseyPrecinct(key: string): ParsedStatePrecinctKey | null {
  const match = /^precinct:NJ:(34(\d{3})):([A-Za-z0-9][A-Za-z0-9._-]{0,63})$/u.exec(key);
  if (!match) return null;
  const [, county, county3, code] = match;
  if (!county || !county3 || !code) return null;
  const num = Number(county3);
  if (!Number.isInteger(num) || num < 1 || num > 41 || num % 2 !== 1) return null;
  return { state: 'NJ', county, code };
}

/**
 * Normalizes a raw precinct label or identifier into a safe key code segment matching
 * `SAFE_PRECINCT_CODE` (replacing whitespace and punctuation with `_`), returning null if empty.
 */
export function encodePrecinctCode(raw: string): string | null {
  const encoded = raw
    .trim()
    .replace(/[^A-Za-z0-9._-]+/gu, '_')
    .replace(/^_+|_+$/gu, '')
    .slice(0, 64);
  return SAFE_PRECINCT_CODE.test(encoded) ? encoded : null;
}

/**
 * Builds a canonical `precinct:<STATE>:<COUNTY_GEOID>:<CODE>` district key after validating the
 * state code, five-digit county GEOID prefix, and safe code segment. Returns null when invalid.
 */
export function statePrecinctKey(state: string, countyGeoid: string, code: string): string | null {
  const stateFips = STATE_FIPS_BY_CODE.get(state);
  if (stateFips === undefined) return null;
  if (!/^\d{5}$/u.test(countyGeoid) || !countyGeoid.startsWith(stateFips)) return null;
  const trimmedCode = code.trim();
  if (!SAFE_PRECINCT_CODE.test(trimmedCode)) return null;
  const key = `${STATE_PRECINCT_PREFIX}${state}:${countyGeoid}:${trimmedCode}`;
  if (state === 'MI') {
    return michiganPrecinct(key) !== null ? key : null;
  }
  if (state === 'IN') {
    return indianaPrecinct(key) !== null ? key : null;
  }
  if (state === 'FL' && countyGeoid === FL_BROWARD_MAP.county) {
    return floridaBrowardPrecinct(key) !== null ? key : null;
  }
  if (state === 'ID') {
    return idahoPrecinct(key) !== null ? key : null;
  }
  if (state === 'OH') {
    return ohioPrecinct(key) !== null ? key : null;
  }
  if (state === 'MT') {
    return montanaPrecinct(key) !== null ? key : null;
  }
  if (state === 'KS') {
    return kansasPrecinct(key) !== null ? key : null;
  }
  if (state === 'AZ') {
    return arizonaPrecinct(key) !== null ? key : null;
  }
  if (state === 'NJ') {
    return newJerseyPrecinct(key) !== null ? key : null;
  }
  return key;
}

/**
 * Parses any valid `precinct:<STATE>:<COUNTY_GEOID>:<CODE>` key. Delegates NY, OR, TX, and WA to
 * their existing strict validators so no invalid key in those states can slip through, enforces
 * Michigan's `WP-<county3>-<mcd5>-<wp>` identity check, and supports general rollout states
 * (such as IN, ID, OH, and FL) on the same scheme.
 */
export function parseStatePrecinctKey(key: string): ParsedStatePrecinctKey | null {
  if (!key.startsWith(STATE_PRECINCT_PREFIX)) return null;
  const ny = cityEd(key);
  if (ny !== null) return { state: 'NY', county: ny.county, code: ny.code };
  const parts = key.split(':');
  if (parts.length !== 4) return null;
  const [, state, county, code] = parts;
  if (!state || !county || !code) return null;
  if (CUSTOM_PRECINCT_STATES.has(state)) {
    if (state === 'WA') {
      const wa = washingtonPrecinct(key);
      return wa ? { state: 'WA', county: wa.county, code: wa.code } : null;
    }
    if (state === 'OR') {
      const or = oregonPrecinct(key);
      return or ? { state: 'OR', county: or.map.county, code: or.code } : null;
    }
    if (state === 'TX') {
      const tx = texasPrecinct(key);
      return tx ? { state: 'TX', county: tx.county, code: tx.code } : null;
    }
    return null;
  }
  if (state === 'MI') {
    return michiganPrecinct(key);
  }
  if (state === 'IN') {
    return indianaPrecinct(key);
  }
  if (state === 'FL' && county === FL_BROWARD_MAP.county) {
    return floridaBrowardPrecinct(key);
  }
  if (state === 'ID') {
    return idahoPrecinct(key);
  }
  if (state === 'OH') {
    return ohioPrecinct(key);
  }
  if (state === 'MT') {
    return montanaPrecinct(key);
  }
  if (state === 'KS') {
    return kansasPrecinct(key);
  }
  if (state === 'AZ') {
    return arizonaPrecinct(key);
  }
  if (state === 'NJ') {
    return newJerseyPrecinct(key);
  }
  const stateFips = STATE_FIPS_BY_CODE.get(state);
  if (stateFips === undefined) return null;
  if (!/^\d{5}$/u.test(county) || !county.startsWith(stateFips) || county.endsWith('000')) {
    return null;
  }
  if (!SAFE_PRECINCT_CODE.test(code)) return null;
  return { state, county, code };
}

/** Formats a precinct district name from its official map label and year: `Precinct <label> (<year> map)`. */
export function precinctMapDistrictName(label: string, mapYear: number): string {
  return `Precinct ${label.trim().replace(/\s+/gu, ' ')} (${String(mapYear)} map)`;
}

/** Extracts the label from `Precinct <label> (<year>[ <edition>] map)`, or null. */
export function precinctMapLabel(name: string): string | null {
  return /^Precinct (.+) \(\d{4}(?: [a-z]+)? map\)$/u.exec(name)?.[1] ?? null;
}

type PrecinctDistrictCheck = Pick<
  BDistrict,
  'source_key' | 'jurisdiction_key' | 'name' | 'level' | 'geometry_quality' | 'geom_hash'
>;

export type StatePrecinctCompletenessSpec = {
  readonly state: string;
  readonly expectedCount: number;
  readonly expectedCounties: number;
  readonly counties?: readonly string[] | undefined;
  readonly lookupHash?: string | undefined;
};

/**
 * Verifies that a state's precinct map district set is complete, unique, exact, county-consistent,
 * and (when pinned) matches its deterministic `[source_key, label, geom_hash]` SHA-256 hash.
 */
export function completeStatePrecinctMap(
  spec: StatePrecinctCompletenessSpec,
  districts: readonly PrecinctDistrictCheck[],
): boolean {
  if (districts.length !== spec.expectedCount) return false;
  const prefix = `${STATE_PRECINCT_PREFIX}${spec.state}:`;
  const allowedCounties = spec.counties ? new Set(spec.counties) : null;
  const seen = new Set<string>();
  const counties = new Set<string>();
  const checked: string[][] = [];
  for (const d of districts) {
    if (!d.source_key.startsWith(prefix)) return false;
    const parsed = parseStatePrecinctKey(d.source_key);
    const label = precinctMapLabel(d.name);
    if (
      !parsed ||
      parsed.state !== spec.state ||
      (allowedCounties !== null && !allowedCounties.has(parsed.county)) ||
      seen.has(d.source_key) ||
      !label ||
      d.jurisdiction_key !== `state:${spec.state}` ||
      d.level !== 'special' ||
      d.geometry_quality !== 'exact'
    ) {
      return false;
    }
    seen.add(d.source_key);
    counties.add(parsed.county);
    checked.push([d.source_key, label, d.geom_hash]);
  }
  if (counties.size !== spec.expectedCounties) return false;
  if (allowedCounties !== null && [...allowedCounties].some((c) => !counties.has(c))) return false;
  if (spec.lookupHash !== undefined) {
    const actual = createHash('sha256').update(JSON.stringify(checked.sort())).digest('hex');
    if (actual !== spec.lookupHash) return false;
  }
  return true;
}

/** Deterministic SHA-256 digest of sorted `[source_key, label, geom_hash]` tuples for map pinning. */
export function statePrecinctLookupHash(
  districts: readonly Pick<BDistrict, 'source_key' | 'name' | 'geom_hash'>[],
): string {
  const rows = districts
    .map((d) => [d.source_key, precinctMapLabel(d.name) ?? d.name, d.geom_hash])
    .sort();
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex');
}

/** Current state and county precinct maps coexist with historical Census VTDs. */
export const precinctDistrictKey = (key: string): boolean =>
  key.startsWith('tiger:vtd:') || parseStatePrecinctKey(key) !== null;
