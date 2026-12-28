// Texas Legislative Council, November 2026 general map (Precincts26G). PCTKEY = the numeric county
// FIPS component followed by the full four-character PREC label (numeric, alphanumeric, or
// hyphenated). The county remains explicit. No aliases, suffix matches or 2020 map claims.
import { createHash } from 'node:crypto';
import type { BDistrict } from '@citizenrun/shared';
export const TX_26P = {
  prefix: 'precinct:TX:',
  count: 8348,
  dataset: 'tx-tlc-precincts',
  edition: '2026-11-03',
  lookupHash: '97cf66c3daee2a9e008cfa338671063f3bf2805cd468f9f145064c37fe10d706',
  codesHash: '5623551499bb9e5e5262c21103842d6f4a512a3d1acde8cbcee81e5c2d616167',
  source: 'https://data.capitol.texas.gov/dataset/precincts',
  shape:
    'https://data.capitol.texas.gov/dataset/d04c72b9-16c4-4ab2-8c6d-c666d41e04b7/resource/b4d259ec-2842-401b-9160-2c1f8ad62c38/download/precincts26g.zip',
  shapeHash: '5f94652248c6679cbc96cb7ee02b993f506ba5d3478cad6604a4a2511d93e134',
  workbook:
    'https://data.capitol.texas.gov/dataset/d04c72b9-16c4-4ab2-8c6d-c666d41e04b7/resource/b3e46750-f3ae-47d3-b722-0a98e2dcf54d/download/precincts26g_districts.xls',
  workbookHash: '35481c5dd386cf15239485209eba0aa92c17cb7fd2dbdd15765319dfd4bd442e',
} as const;

/** Exact four-character TLC PREC code: numeric, alphanumeric (e.g. `001A`, `214B`, `2GBN`), or hyphenated (`01-1`). */
export const TX_PRECINCT_CODE_RE = /^(?!0000$)(?!.*--)(?=.*[0-9])[0-9A-Z][0-9A-Z-]{2}[0-9A-Z]$/u;

// Reviewed whole counties on the November 2026 general precinct map (180 counties: original 151
// plus 29 verified counties including Tarrant, Travis, Williamson, Fort Bend, Hays, Galveston, and
// alphanumeric-label counties). Unverified or renumbered counties remain on county stand-ins.
export const texasCounties: ReadonlySet<string> = new Set([
  '48001',
  '48005',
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
  '48037',
  '48039',
  '48041',
  '48043',
  '48047',
  '48049',
  '48051',
  '48053',
  '48055',
  '48057',
  '48059',
  '48061',
  '48063',
  '48067',
  '48071',
  '48073',
  '48077',
  '48079',
  '48085',
  '48089',
  '48091',
  '48093',
  '48097',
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
  '48157',
  '48159',
  '48161',
  '48167',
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
  '48209',
  '48213',
  '48215',
  '48217',
  '48219',
  '48221',
  '48223',
  '48227',
  '48229',
  '48231',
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
  '48277',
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
  '48321',
  '48323',
  '48325',
  '48327',
  '48329',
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
  '48387',
  '48391',
  '48395',
  '48397',
  '48399',
  '48401',
  '48403',
  '48407',
  '48409',
  '48411',
  '48415',
  '48419',
  '48421',
  '48423',
  '48427',
  '48435',
  '48439',
  '48441',
  '48443',
  '48449',
  '48451',
  '48453',
  '48455',
  '48457',
  '48459',
  '48461',
  '48463',
  '48465',
  '48467',
  '48469',
  '48471',
  '48473',
  '48477',
  '48479',
  '48481',
  '48485',
  '48491',
  '48493',
  '48497',
  '48499',
  '48503',
  '48505',
]);
export function texasKey(fips: string, code: string) {
  if (!texasCounties.has(fips) || !TX_PRECINCT_CODE_RE.test(code)) return null;
  return TX_26P.prefix + fips + ':' + String(Number(fips.slice(2))) + code;
}
export function texasPrecinct(key: string) {
  if (!key.startsWith(TX_26P.prefix)) return null;
  const county = key.slice(TX_26P.prefix.length, TX_26P.prefix.length + 5),
    code = key.slice(-4);
  return texasKey(county, code) === key ? { county, code } : null;
}
export const texasTitle = (code: string) => 'Precinct ' + code + ' (2026 general map)';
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
