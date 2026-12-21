// Multnomah Elections, October 2026. Oregon has no 2020 TIGER VTD file.
// Keep the county's own identity and vintage out of every TIGER namespace.
import { createHash } from 'node:crypto';
import type { BDistrict } from '@citizenrun/shared';

export const MULTNOMAH = {
  county: '41051',
  prefix: 'precinct:OR:41051:',
  mapPage: 'https://multco.us/info/maps-and-data-multnomah-county-elections',
  layer:
    'https://services5.arcgis.com/x7DNZL1YqNQVNykA/arcgis/rest/services/Elections_PrecinctSplits_2024/FeatureServer/0',
  edition: '2026-10-27',
  dataset: 'or-multnomah-precincts',
  sha256: '95b9a6cd3a508b261c13fedd4b57d3ff23df47ddc05a3e3eddc8697110c0ffba',
  lookupHash: '2d612841c41edf3932ff6ab062bde5ff216a9f64654437c4981187923768cc00',
  directory: 'https://multco.us/info/political-parties-and-precinct-committee-information',
  allocation: 'https://multco.us/file/pcp_calculation_for_may_2026_primary.pdf/download',
  allocationHash: 'faa6ee5fc1ef9f2f538d23340b352ca1c1bbccb7d3783d320dc3ba5ca26c9a71',
  checkedAt: '2026-12-20T23:55:24.000Z',
} as const;

// County May 2026 calculation, Name and Number Of PCPs columns. All 107
// counts also equal members + vacancies on each Nov 17 party report.
// Three later codes have no primary allocation. Keep their seats unknown.
const allocations: Readonly<Record<string, number>> = {
  '2801': 34,
  '2802': 5,
  '2803': 13,
  '2804': 30,
  '2805': 36,
  '2806': 38,
  '3101': 9,
  '3301': 5,
  '3302': 35,
  '3303': 38,
  '3304': 35,
  '3305': 2,
  '3306': 35,
  '3307': 24,
  '3308': 17,
  '3401': 3,
  '3402': 2,
  '3801': 5,
  '3802': 9,
  '3803': 34,
  '3804': 16,
  '3805': 30,
  '3806': 2,
  '4101': 13,
  '4102': 14,
  '4103': 16,
  '4104': 25,
  '4105': 30,
  '4201': 26,
  '4202': 36,
  '4203': 33,
  '4204': 31,
  '4205': 36,
  '4206': 27,
  '4207': 15,
  '4208': 14,
  '4301': 20,
  '4302': 29,
  '4303': 35,
  '4304': 33,
  '4305': 33,
  '4306': 31,
  '4307': 35,
  '4401': 24,
  '4402': 32,
  '4403': 38,
  '4404': 31,
  '4405': 39,
  '4406': 36,
  '4407': 2,
  '4501': 38,
  '4502': 38,
  '4503': 37,
  '4504': 3,
  '4505': 13,
  '4506': 38,
  '4507': 2,
  '4508': 35,
  '4509': 5,
  '4601': 32,
  '4602': 29,
  '4603': 21,
  '4604': 32,
  '4605': 29,
  '4606': 30,
  '4607': 23,
  '4608': 2,
  '4701': 2,
  '4702': 12,
  '4703': 28,
  '4704': 23,
  '4705': 18,
  '4706': 16,
  '4707': 33,
  '4708': 33,
  '4709': 6,
  '4710': 8,
  '4801': 4,
  '4802': 31,
  '4803': 20,
  '4804': 33,
  '4805': 2,
  '4806': 34,
  '4807': 2,
  '4808': 11,
  '4809': 2,
  '4901': 2,
  '4902': 2,
  '4903': 27,
  '4904': 9,
  '4905': 34,
  '4906': 14,
  '4907': 25,
  '4908': 35,
  '4909': 27,
  '4910': 2,
  '5001': 2,
  '5002': 33,
  '5003': 3,
  '5004': 19,
  '5005': 33,
  '5006': 27,
  '5007': 37,
  '5008': 31,
  '5009': 2,
  '5201': 13,
  '5202': 23,
};
export const multnomahCodes = [...Object.keys(allocations), '4106', '4107', '4209'].sort();
export const multnomahCount = (code: string) => allocations[code] ?? null;
export function multnomahCode(key: string) {
  if (!key.startsWith(MULTNOMAH.prefix)) return null;
  const code = key.slice(MULTNOMAH.prefix.length);
  return multnomahCodes.includes(code) ? code : null;
}
export const precinctDistrictKey = (key: string) =>
  key.startsWith('tiger:vtd:') || multnomahCode(key) !== null;
export const multnomahTitle = (code: string) => 'Precinct ' + code + ' (2026 map)';

export function completeMultnomah(
  districts: readonly Pick<
    BDistrict,
    'source_key' | 'jurisdiction_key' | 'name' | 'level' | 'geometry_quality' | 'geom_hash'
  >[],
) {
  if (districts.length !== multnomahCodes.length) return false;
  const hashes: string[][] = [];
  for (const d of districts) {
    const code = multnomahCode(d.source_key);
    if (
      !code ||
      d.jurisdiction_key !== 'state:OR' ||
      d.name !== multnomahTitle(code) ||
      d.level !== 'special' ||
      d.geometry_quality !== 'exact'
    )
      return false;
    hashes.push([d.source_key, d.geom_hash]);
  }
  return (
    createHash('sha256').update(JSON.stringify(hashes.sort())).digest('hex') ===
    MULTNOMAH.lookupHash
  );
}
