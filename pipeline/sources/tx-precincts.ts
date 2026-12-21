// Texas Legislative Council, 2026 primary. PCTKEY = the numeric county
// FIPS component followed by the full four-character PREC label. The
// county remains explicit. No aliases, suffix matches or 2020 map claims.
import { createHash } from 'node:crypto';
import type { BDistrict } from '@citizenrun/shared';
export const TX_26P = {
  prefix: 'precinct:TX:',
  count: 6284,
  dataset: 'tx-tlc-precincts',
  edition: '2026-03-03',
  lookupHash: '87acf21bbc40b9023e2d7f2c36b3727c03623a03037ddaa1ed23d45e0a433459',
  codesHash: 'bf0e85cb6eea7b8bef5b17d531a868dff6fe4733281449affc95426e2ada1a3b',
  source: 'https://data.capitol.texas.gov/dataset/precincts',
  shape:
    'https://data.capitol.texas.gov/dataset/d04c72b9-16c4-4ab2-8c6d-c666d41e04b7/resource/33ec5b30-ee4d-424f-9769-57b87cb5e311/download/precincts26p.zip',
  shapeHash: '70a67743d55a218ba5ce6057816563376f61cf0bc531a77d1edc98644c310107',
  workbook:
    'https://data.capitol.texas.gov/dataset/d04c72b9-16c4-4ab2-8c6d-c666d41e04b7/resource/58899c7b-a3ba-4cea-b70c-524fbd3920af/download/precincts26p_districts.xls',
  workbookHash: '3eddce7d46e5d998d1507b8497c6e1ca46fe9fdb9296b6dc409070a2a55ee15e',
} as const;

// Entire counties only. Require a replayed filing, numeric precincts, and
// zero unresolved filings in either party, including every runoff.
export const texasCounties: ReadonlySet<string> = new Set([
  '48001',
  '48007',
  '48009',
  '48011',
  '48013',
  '48015',
  '48019',
  '48021',
  '48025',
  '48027',
  '48029',
  '48031',
  '48035',
  '48039',
  '48041',
  '48043',
  '48049',
  '48051',
  '48053',
  '48055',
  '48057',
  '48059',
  '48061',
  '48063',
  '48071',
  '48073',
  '48077',
  '48079',
  '48085',
  '48089',
  '48091',
  '48093',
  '48103',
  '48121',
  '48123',
  '48125',
  '48127',
  '48129',
  '48131',
  '48133',
  '48135',
  '48139',
  '48141',
  '48143',
  '48145',
  '48147',
  '48149',
  '48151',
  '48159',
  '48161',
  '48171',
  '48175',
  '48177',
  '48179',
  '48181',
  '48183',
  '48185',
  '48187',
  '48189',
  '48195',
  '48199',
  '48201',
  '48203',
  '48215',
  '48217',
  '48219',
  '48221',
  '48237',
  '48239',
  '48241',
  '48243',
  '48245',
  '48247',
  '48249',
  '48251',
  '48255',
  '48257',
  '48259',
  '48265',
  '48267',
  '48273',
  '48275',
  '48281',
  '48285',
  '48287',
  '48289',
  '48291',
  '48293',
  '48295',
  '48297',
  '48299',
  '48303',
  '48307',
  '48309',
  '48311',
  '48315',
  '48319',
  '48327',
  '48331',
  '48333',
  '48337',
  '48339',
  '48343',
  '48347',
  '48349',
  '48351',
  '48355',
  '48361',
  '48363',
  '48365',
  '48367',
  '48369',
  '48371',
  '48373',
  '48375',
  '48377',
  '48379',
  '48381',
  '48383',
  '48385',
  '48395',
  '48399',
  '48401',
  '48403',
  '48407',
  '48409',
  '48415',
  '48421',
  '48423',
  '48427',
  '48435',
  '48441',
  '48443',
  '48449',
  '48451',
  '48455',
  '48457',
  '48459',
  '48463',
  '48465',
  '48469',
  '48471',
  '48473',
  '48477',
  '48479',
  '48481',
  '48485',
  '48493',
  '48497',
  '48499',
  '48503',
]);
export function texasKey(fips: string, code: string) {
  if (!texasCounties.has(fips) || !/^\d{4}$/u.test(code) || code === '0000') return null;
  return TX_26P.prefix + fips + ':' + String(Number(fips.slice(2))) + code;
}
export function texasPrecinct(key: string) {
  if (!key.startsWith(TX_26P.prefix)) return null;
  const county = key.slice(TX_26P.prefix.length, TX_26P.prefix.length + 5),
    code = key.slice(-4);
  return texasKey(county, code) === key ? { county, code } : null;
}
export const texasTitle = (code: string) => 'Precinct ' + code + ' (2026 primary map)';
export function completeTexasCodes(keys: readonly string[]) {
  if (
    keys.length !== TX_26P.count ||
    new Set(keys).size !== keys.length ||
    keys.some((k) => texasPrecinct(k) === null)
  )
    return false;
  return (
    createHash('sha256')
      .update([...keys].sort().join('\n'))
      .digest('hex') === TX_26P.codesHash
  );
}

type District = Pick<
  BDistrict,
  'source_key' | 'name' | 'level' | 'jurisdiction_key' | 'geometry_quality' | 'geom_hash'
>;
export function completeTexas(districts: readonly District[]) {
  if (!completeTexasCodes(districts.map((d) => d.source_key))) return false;
  const entries: string[][] = [];
  for (const d of districts) {
    const id = texasPrecinct(d.source_key);
    if (
      !id ||
      d.jurisdiction_key !== 'state:TX' ||
      d.name !== texasTitle(id.code) ||
      d.level !== 'special' ||
      d.geometry_quality !== 'exact'
    )
      return false;
    entries.push([d.source_key, d.geom_hash]);
  }
  return (
    createHash('sha256').update(JSON.stringify(entries.sort())).digest('hex') === TX_26P.lookupHash
  );
}
