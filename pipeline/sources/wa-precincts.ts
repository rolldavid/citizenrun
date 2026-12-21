// Washington Secretary of State precinct identifiers in the two reviewed
// 2026 election shapefiles. These are not equivalent to the 2020 VTD IDs.
import { createHash } from 'node:crypto';
import type { BDistrict } from '@citizenrun/shared';

const prefixes = [
  'AD',
  'AS',
  'BE',
  'CH',
  'CM',
  'CR',
  'CU',
  'CZ',
  'DG',
  'FE',
  'FR',
  'GA',
  'GR',
  'GY',
  'IS',
  'JE',
  'KI',
  'KP',
  'KS',
  'KT',
  'LE',
  'LI',
  'MA',
  'OK',
  'PA',
  'PE',
  'PI',
  'SJ',
  'SK',
  'SM',
  'SN',
  'SP',
  'ST',
  'TH',
  'WK',
  'WL',
  'WM',
  'WT',
  'YA',
] as const;

export function washingtonPrecinct(key: string): { county: string; code: string } | null {
  const [, county, code] = /^precinct:WA:(53\d{3}):([A-Z]{2}\d{8})$/.exec(key) ?? [];
  if (!county || !code || prefixes[(Number(county) - 53001) / 2] !== code.slice(0, 2)) return null;
  return { county, code };
}

export const WA_MAP = {
  prefix: 'precinct:WA:',
  dataset: 'wa-sos-precincts',
  edition: '2026-general',
  publication:
    'https://www.sos.wa.gov/elections/data-research/election-data-and-maps/reports-data-and-statistics/precinct-shapefiles',
  url: 'https://www.sos.wa.gov/sites/default/files/2026-10/Statewide_Precincts_2026General_0.zip',
  archiveHash: '72960eb1c81055472ba616e19926aea8acc4f91e8959cb5d603d9265d8dd5321',
  // Sorted [district key, ballot label, SHA-256 of lookup WKB]. A whole
  // state count alone can't detect renumbering, swapped seats or lost holes.
  lookupHash: 'be4e08da8b46956d92aa4ca00e5f21368250e0f4d2b06885d11acfdd1ab51e32',
  count: 8118,
  counties: prefixes.length,
} as const;

export function washingtonName(label: string) {
  return 'Precinct ' + label + ' (2026 general map)';
}
export function washingtonLabel(name: string) {
  return /^Precinct (.+) \(2026 general map\)$/u.exec(name)?.[1] ?? null;
}

type District = Pick<
  BDistrict,
  'source_key' | 'jurisdiction_key' | 'name' | 'level' | 'geometry_quality' | 'geom_hash'
>;

// The primary and general archives differ. Only the current general map
// drives districts. The election reader separately holds disputed identities.
export function completeWashington(districts: readonly District[]) {
  if (districts.length !== WA_MAP.count) return false;
  const checked: string[][] = [];
  const seen = new Set<string>();
  const counties = new Set<string>();
  for (const d of districts) {
    const key = washingtonPrecinct(d.source_key);
    const label = washingtonLabel(d.name);
    if (
      !key ||
      seen.has(d.source_key) ||
      !label ||
      d.jurisdiction_key !== 'state:WA' ||
      d.level !== 'special' ||
      d.geometry_quality !== 'exact'
    )
      return false;
    seen.add(d.source_key);
    counties.add(key.county);
    checked.push([d.source_key, label, d.geom_hash]);
  }
  return (
    counties.size === WA_MAP.counties &&
    createHash('sha256').update(JSON.stringify(checked.sort())).digest('hex') === WA_MAP.lookupHash
  );
}
