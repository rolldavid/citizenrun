// NYC identifies an election district by BOTH the Assembly District and ED.
// Keep this edition separate from Census geography and from statistical units
// used for tabulation. A combined counter never pools the members of two EDs.
import { createHash } from 'node:crypto';
import type { BDistrict } from '@citizenrun/shared';

export const NYC_ED = {
  prefix: 'precinct:NY:20261102:',
  edition: '2026-11-02',
  election: '2026-11-03',
  counties: new Set(['36005', '36047', '36061', '36081', '36085']),
  parties: ['democratic', 'republican', 'conservative', 'working_families'],
  count: 4285,
  polygons: 4214,
  // Sorted [county FIPS, AD + ED, WKB SHA-256 or null]. A null pins an
  // observed BOE counter without a polygon and must stay a county fallback.
  digest: '9ba6db73a2cf685bb27b03adb9e4aed59d4605f04904bbffa87c61120c7c82c4',
} as const;

export function cityEd(key: string) {
  const [, county, code] = /^precinct:NY:20261102:(36[0-9]{3}):([0-9]{5})$/u.exec(key) ?? [];
  return county &&
    code &&
    NYC_ED.counties.has(county) &&
    !code.startsWith('00') &&
    !code.endsWith('000')
    ? { county, code }
    : null;
}
export const cityEdName = (code: string) =>
  'AD ' + code.slice(0, 2) + ' ED ' + code.slice(2) + ' (2026 map)';
export const legacyCityVtd = (key: string) =>
  key.startsWith('tiger:vtd:') &&
  NYC_ED.counties.has(key.slice('tiger:vtd:'.length, 'tiger:vtd:'.length + 5));

type District = Pick<
  BDistrict,
  'source_key' | 'jurisdiction_key' | 'geometry_quality' | 'name' | 'geom_hash'
>;
export function completeCityMap(districts: readonly District[]) {
  const rows: [string, string, string | null][] = [];
  for (const d of districts) {
    if (legacyCityVtd(d.source_key)) return false;
    if (!d.source_key.startsWith('precinct:NY:')) continue;
    const id = cityEd(d.source_key);
    if (!id || d.jurisdiction_key !== 'state:NY' || d.name !== cityEdName(id.code)) return false;
    if (d.geometry_quality === 'exact' && d.geom_hash) rows.push([id.county, id.code, d.geom_hash]);
    else if (
      d.geometry_quality === 'county_approx' &&
      d.geom_hash ===
        createHash('sha256')
          .update('fallback:tiger:county:' + id.county)
          .digest('hex')
    )
      rows.push([id.county, id.code, null]);
    else return false;
  }
  rows.sort(([c, a], [d, b]) => (c < d ? -1 : c > d ? 1 : a < b ? -1 : a > b ? 1 : 0));
  return (
    rows.length === NYC_ED.count &&
    createHash('sha256').update(JSON.stringify(rows)).digest('hex') === NYC_ED.digest
  );
}
