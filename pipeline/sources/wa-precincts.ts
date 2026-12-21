// Washington Secretary of State precinct identifiers in the two reviewed
// 2026 election shapefiles. These are not equivalent to the 2020 VTD IDs.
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
