// Texas sitting elected County Attorneys and Criminal District Attorneys from the Texas Office
// of Court Administration (OCA) Judicial Directory (`www.txcourts.gov/judicial-data/judicial-directory/`,
// "District & County Attorneys" PDF). Under Tex. Const. art. V, § 21 and Tex. Gov't Code § 44.001,
// Texas counties elect either a Criminal District Attorney (50 statutory counties) or a County
// Attorney for four-year terms.
//
// Discovers the current `district-county-attorneys.pdf` link from the OCA Judicial Directory page,
// parses only the `Attorney` and `Title, County` columns (the `Phone` column is never parsed or
// retained), and maps each single-county prosecutor to its canonical county office title.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = ['tx-oca-county-attorneys'] as const;

export const TX_OCA_DIRECTORY_INDEX_URL =
  'https://www.txcourts.gov/judicial-data/judicial-directory/';
export const TX_OCA_ATTORNEYS_PDF_URL =
  'https://www.txcourts.gov/media/1462762/district-county-attorneys.pdf';
export const TX_OCA_HOST = 'www.txcourts.gov';

export const TX_OCA_ATTORNEYS: DirectorySource = {
  key: 'tx-oca-county-attorneys',
  state: 'TX',
  name: 'Texas Judicial Directory: District & County Attorneys',
  publisher: 'Texas Office of Court Administration',
  url: TX_OCA_DIRECTORY_INDEX_URL,
  hosts: [TX_OCA_HOST],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.txcourts.gov/site-policies/',
    sentence:
      'Texas Judicial Branch site policies state no limit on automated reading or reuse of published judicial directory listings.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'selection', 'asOf'],
  notes:
    'Official Texas Office of Court Administration PDF of sitting County Attorneys and Criminal District Attorneys across Texas counties. Parses only Attorney and Title/County columns; phone numbers are never parsed or retained.',
};

const MAX_HTML_BYTES = 500_000;
const MAX_PDF_BYTES = 2_000_000;
const MIN_EXPECTED_ATTORNEYS = 180;

/** The 50 Texas counties that elect a Criminal District Attorney under Tex. Gov't Code § 44.001. */
export const TX_CRIMINAL_DA_COUNTIES: ReadonlySet<string> = new Set([
  'Anderson',
  'Austin',
  'Bastrop',
  'Bexar',
  'Bowie',
  'Brazoria',
  'Caldwell',
  'Calhoun',
  'Cass',
  'Collin',
  'Comal',
  'Dallas',
  'Deaf Smith',
  'Denton',
  'Eastland',
  'Fannin',
  'Galveston',
  'Grayson',
  'Gregg',
  'Harrison',
  'Hays',
  'Hidalgo',
  'Jackson',
  'Jasper',
  'Jefferson',
  'Kaufman',
  'Kendall',
  'Lubbock',
  'McLennan',
  'Madison',
  'Medina',
  'Navarro',
  'Newton',
  'Panola',
  'Polk',
  'Randall',
  'Rockwall',
  'San Jacinto',
  'Smith',
  'Tarrant',
  'Taylor',
  'Tyler',
  'Upshur',
  'Van Zandt',
  'Victoria',
  'Walker',
  'Waller',
  'Wichita',
  'Wood',
  'Yoakum',
]);

/** Judicial districts excluded from District Attorney matching (31st, 112th, 268th). */
export const TX_EXCLUDED_DA_DISTRICTS: ReadonlySet<string> = new Set(['31', '112', '268']);

export type TxDaDistrictSpec = {
  readonly id: string;
  readonly title: string;
  readonly counties: readonly string[];
};

/**
 * The 79 statutory Texas judicial-district District Attorney offices outside Criminal District
 * Attorney counties (excluding the 31st, 112th, and 268th judicial districts).
 */
export const TX_DISTRICT_ATTORNEY_DISTRICTS: readonly TxDaDistrictSpec[] = [
  {
    id: '1',
    title: 'District Attorney, 1st Judicial District',
    counties: ['Sabine', 'San Augustine'],
  },
  { id: '2', title: 'District Attorney, 2nd Judicial District', counties: ['Cherokee'] },
  {
    id: '8',
    title: 'District Attorney, 8th Judicial District',
    counties: ['Delta', 'Franklin', 'Hopkins'],
  },
  { id: '9', title: 'District Attorney, 9th Judicial District', counties: ['Montgomery'] },
  {
    id: '18',
    title: 'District Attorney, 18th Judicial District',
    counties: ['Johnson', 'Somervell'],
  },
  { id: '21', title: 'District Attorney, 21st Judicial District', counties: ['Washington'] },
  { id: '23', title: 'District Attorney, 23rd Judicial District', counties: ['Matagorda'] },
  {
    id: '24',
    title: 'District Attorney, 24th Judicial District',
    counties: ['DeWitt', 'Goliad', 'Refugio'],
  },
  { id: '26', title: 'District Attorney, 26th Judicial District', counties: ['Williamson'] },
  { id: '27', title: 'District Attorney, 27th Judicial District', counties: ['Bell'] },
  { id: '29', title: 'District Attorney, 29th Judicial District', counties: ['Palo Pinto'] },
  {
    id: '32',
    title: 'District Attorney, 32nd Judicial District',
    counties: ['Fisher', 'Mitchell', 'Nolan'],
  },
  {
    id: '33',
    title: 'District Attorney, 33rd and 424th Judicial Districts',
    counties: ['Blanco', 'Burnet', 'Llano', 'San Saba'],
  },
  {
    id: '34',
    title: 'District Attorney, 34th Judicial District',
    counties: ['Culberson', 'Hudspeth', 'El Paso'],
  },
  { id: '35', title: 'District Attorney, 35th Judicial District', counties: ['Brown', 'Mills'] },
  { id: '36', title: 'District Attorney, 36th Judicial District', counties: ['San Patricio'] },
  { id: '38', title: 'District Attorney, 38th Judicial District', counties: ['Real', 'Uvalde'] },
  {
    id: '39',
    title: 'District Attorney, 39th Judicial District',
    counties: ['Haskell', 'Kent', 'Stonewall', 'Throckmorton'],
  },
  { id: '42', title: 'District Attorney, 42nd Judicial District', counties: ['Coleman'] },
  { id: '43', title: 'District Attorney, 43rd Judicial District', counties: ['Parker'] },
  {
    id: '46',
    title: 'District Attorney, 46th Judicial District',
    counties: ['Foard', 'Hardeman', 'Wilbarger'],
  },
  {
    id: '47',
    title: 'District Attorney, 47th Judicial District',
    counties: ['Armstrong', 'Potter'],
  },
  { id: '49', title: 'District Attorney, 49th Judicial District', counties: ['Webb', 'Zapata'] },
  {
    id: '50',
    title: 'District Attorney, 50th Judicial District',
    counties: ['Baylor', 'Cottle', 'King', 'Knox'],
  },
  {
    id: '51',
    title: 'District Attorney, 51st Judicial District',
    counties: ['Coke', 'Irion', 'Schleicher', 'Sterling', 'Tom Green'],
  },
  { id: '52', title: 'District Attorney, 52nd Judicial District', counties: ['Coryell'] },
  { id: '53', title: 'District Attorney, 53rd Judicial District', counties: ['Travis'] },
  {
    id: '63',
    title: 'District Attorney, 63rd Judicial District',
    counties: ['Kinney', 'Terrell', 'Val Verde'],
  },
  { id: '64', title: 'District Attorney, 64th Judicial District', counties: ['Hale'] },
  { id: '66', title: 'District Attorney, 66th Judicial District', counties: ['Hill'] },
  {
    id: '69',
    title: 'District Attorney, 69th Judicial District',
    counties: ['Dallam', 'Hartley', 'Moore', 'Sherman'],
  },
  { id: '70', title: 'District Attorney, 70th Judicial District', counties: ['Ector'] },
  { id: '76', title: 'District Attorney, 76th Judicial District', counties: ['Titus', 'Camp'] },
  {
    id: '79',
    title: 'District Attorney, 79th Judicial District',
    counties: ['Brooks', 'Jim Wells'],
  },
  {
    id: '81',
    title: 'District Attorney, 81st Judicial District',
    counties: ['Atascosa', 'Frio', 'Karnes', 'La Salle', 'Wilson'],
  },
  {
    id: '83',
    title: 'District Attorney, 83rd Judicial District',
    counties: ['Brewster', 'Jeff Davis', 'Pecos', 'Presidio'],
  },
  {
    id: '84',
    title: 'District Attorney, 84th Judicial District',
    counties: ['Hansford', 'Hutchinson'],
  },
  { id: '85', title: 'District Attorney, 85th Judicial District', counties: ['Brazos'] },
  { id: '88', title: 'District Attorney, 88th Judicial District', counties: ['Hardin'] },
  { id: '90', title: 'District Attorney, 90th Judicial District', counties: ['Stephens', 'Young'] },
  {
    id: '97',
    title: 'District Attorney, 97th Judicial District',
    counties: ['Archer', 'Clay', 'Montague'],
  },
  {
    id: '100',
    title: 'District Attorney, 100th Judicial District',
    counties: ['Carson', 'Childress', 'Collingsworth', 'Donley', 'Hall'],
  },
  { id: '105', title: 'District Attorney, 105th Judicial District', counties: ['Nueces'] },
  {
    id: '106',
    title: 'District Attorney, 106th Judicial District',
    counties: ['Dawson', 'Gaines', 'Garza', 'Lynn'],
  },
  {
    id: '109',
    title: 'District Attorney, 109th Judicial District',
    counties: ['Crane', 'Winkler'],
  },
  {
    id: '110',
    title: 'District Attorney, 110th Judicial District',
    counties: ['Briscoe', 'Dickens', 'Floyd', 'Motley'],
  },
  {
    id: '118',
    title: 'District Attorney, 118th Judicial District',
    counties: ['Glasscock', 'Howard', 'Martin'],
  },
  {
    id: '119',
    title: 'District Attorney, 119th Judicial District',
    counties: ['Concho', 'Runnels', 'Tom Green'],
  },
  { id: '123', title: 'District Attorney, 123rd Judicial District', counties: ['Shelby'] },
  {
    id: '132',
    title: 'District Attorney, 132nd Judicial District',
    counties: ['Borden', 'Scurry'],
  },
  { id: '142', title: 'District Attorney, 142nd Judicial District', counties: ['Midland'] },
  {
    id: '143',
    title: 'District Attorney, 143rd Judicial District',
    counties: ['Loving', 'Reeves', 'Ward'],
  },
  { id: '145', title: 'District Attorney, 145th Judicial District', counties: ['Nacogdoches'] },
  {
    id: '156',
    title: 'District Attorney, 156th Judicial District',
    counties: ['Bee', 'Live Oak', 'McMullen'],
  },
  { id: '159', title: 'District Attorney, 159th Judicial District', counties: ['Angelina'] },
  { id: '173', title: 'District Attorney, 173rd Judicial District', counties: ['Henderson'] },
  { id: '196', title: 'District Attorney, 196th Judicial District', counties: ['Hunt'] },
  { id: '198', title: 'District Attorney, 198th Judicial District', counties: ['Bandera', 'Kerr'] },
  {
    id: '216',
    title: 'District Attorney, 216th Judicial District',
    counties: ['Gillespie', 'Kerr'],
  },
  {
    id: '220',
    title: 'District Attorney, 220th Judicial District',
    counties: ['Bosque', 'Comanche', 'Hamilton'],
  },
  {
    id: '229',
    title: 'District Attorney, 229th Judicial District',
    counties: ['Duval', 'Jim Hogg', 'Starr'],
  },
  { id: '235', title: 'District Attorney, 235th Judicial District', counties: ['Cooke'] },
  { id: '253', title: 'District Attorney, 253rd Judicial District', counties: ['Liberty'] },
  { id: '258', title: 'District Attorney, 258th Judicial District', counties: ['Trinity'] },
  {
    id: '259',
    title: 'District Attorney, 259th Judicial District',
    counties: ['Jones', 'Shackelford'],
  },
  { id: '266', title: 'District Attorney, 266th Judicial District', counties: ['Erath'] },
  { id: '271', title: 'District Attorney, 271st Judicial District', counties: ['Jack', 'Wise'] },
  {
    id: '286',
    title: 'District Attorney, 286th Judicial District',
    counties: ['Cochran', 'Hockley'],
  },
  {
    id: '287',
    title: 'District Attorney, 287th Judicial District',
    counties: ['Bailey', 'Parmer'],
  },
  {
    id: '293',
    title: 'District Attorney, 293rd Judicial District',
    counties: ['Dimmit', 'Maverick', 'Zavala'],
  },
  { id: '329', title: 'District Attorney, 329th Judicial District', counties: ['Wharton'] },
  { id: '344', title: 'District Attorney, 344th Judicial District', counties: ['Chambers'] },
  { id: '349', title: 'District Attorney, 349th Judicial District', counties: ['Houston'] },
  { id: '355', title: 'District Attorney, 355th Judicial District', counties: ['Hood'] },
  { id: 'harris', title: 'Harris County District Attorney', counties: ['Harris'] },
  { id: '369', title: 'District Attorney, 369th Judicial District', counties: ['Leon'] },
  {
    id: 'kleberg-kenedy',
    title: 'District Attorney for Kleberg and Kenedy Counties',
    counties: ['Kleberg', 'Kenedy'],
  },
  { id: '506', title: 'District Attorney, 506th Judicial District', counties: ['Grimes'] },
  {
    id: '452',
    title: 'District Attorney, 452nd Judicial District',
    counties: ['Edwards', 'Kimble', 'McCulloch', 'Mason', 'Menard'],
  },
];

const EXCLUDED_DA_COUNTY_SETS: readonly (readonly string[])[] = [
  // 31st Judicial District
  ['Gray', 'Hemphill', 'Lipscomb', 'Roberts', 'Wheeler'],
  // 112th Judicial District
  ['Crockett', 'Pecos', 'Reagan', 'Sutton', 'Upton'],
  // 268th Judicial District
  ['Fort Bend'],
];

const VALID_DA_TITLES: ReadonlySet<string> = new Set(
  TX_DISTRICT_ATTORNEY_DISTRICTS.map((d) => d.title),
);

function normCountyKey(county: string): string {
  return county.toLowerCase().replace(/[^a-z]+/gu, '');
}

function matchTxDaDistrict(counties: ReadonlySet<string>): TxDaDistrictSpec | null {
  const normSet = new Set([...counties].map(normCountyKey));
  if (normSet.size === 0) return null;
  for (const excluded of EXCLUDED_DA_COUNTY_SETS) {
    const excludedNorm = new Set(excluded.map(normCountyKey));
    if (excludedNorm.size === normSet.size && [...normSet].every((c) => excludedNorm.has(c))) {
      return null;
    }
  }
  const exact: TxDaDistrictSpec[] = [];
  const partial: TxDaDistrictSpec[] = [];
  for (const spec of TX_DISTRICT_ATTORNEY_DISTRICTS) {
    if (TX_EXCLUDED_DA_DISTRICTS.has(spec.id)) continue;
    const specNorm = new Set(spec.counties.map(normCountyKey));
    if (specNorm.size === normSet.size && [...normSet].every((c) => specNorm.has(c))) {
      exact.push(spec);
    } else if ([...normSet].every((c) => specNorm.has(c))) {
      partial.push(spec);
    }
  }
  if (exact.length === 1) return exact[0] ?? null;
  if (exact.length === 0 && partial.length === 1) return partial[0] ?? null;
  return null;
}

const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|attorney|county)\b/iu;

const IsoDateSchema = z.iso.date();

/** Maps a Texas OCA County, Criminal District, or Judicial District Attorney row to its canonical TX template title. */
export function txOcaAttorneyTitle(unitName: string, role: string): string | null {
  if (VALID_DA_TITLES.has(role)) return role;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  if (role === 'County Attorney') return `${unitName} Attorney`;
  if (role === 'Criminal District Attorney') return `${unitName} Criminal District Attorney`;
  return null;
}

/** Discovers the live `district-county-attorneys.pdf` link on the Texas OCA Judicial Directory page. */
export function findTxOcaAttorneysPdfUrl(html: string, pageUrl: string): string | null {
  const $ = load(html);
  for (const el of $('a[href]').toArray()) {
    const href = ($(el).attr('href') ?? '').trim();
    if (!/district-county-attorneys\.pdf(?:$|\?)/iu.test(href)) continue;
    let resolved: URL;
    try {
      resolved = new URL(href, pageUrl);
    } catch {
      continue;
    }
    if (resolved.protocol !== 'https:' || resolved.hostname.toLowerCase() !== TX_OCA_HOST) {
      continue;
    }
    return resolved.href;
  }
  return null;
}

/** Converts OCA's `Last[ Suffix], First [Middle]` format into first-last order. */
export function flipOcaAttorneyName(raw: string): string {
  const text = words(raw);
  const commaSuffix = /^([^,]+),\s*(Jr\.?|Sr\.?|II|III|IV|V|VI),\s*(.+)$/u.exec(text);
  if (commaSuffix !== null) {
    const last = commaSuffix[1] ?? '';
    const suffix = commaSuffix[2] ?? '';
    const given = commaSuffix[3] ?? '';
    return words(`${given} ${last}, ${suffix}`);
  }
  const spaceSuffix = /^([^,]+?)\s+(Jr\.?|Sr\.?|II|III|IV|V|VI),\s*(.+)$/u.exec(text);
  if (spaceSuffix !== null) {
    const last = spaceSuffix[1] ?? '';
    const suffix = spaceSuffix[2] ?? '';
    const given = spaceSuffix[3] ?? '';
    return words(`${given} ${last} ${suffix}`);
  }
  const comma = text.indexOf(',');
  if (comma > 0) {
    return words(`${text.slice(comma + 1)} ${text.slice(0, comma)}`);
  }
  return text;
}

function parseFooterDate(pages: readonly (readonly PdfItem[])[]): string | null {
  for (const items of pages) {
    for (const item of items) {
      if (item.y > 40) continue;
      const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(words(item.str));
      if (m === null) continue;
      const year = m[3] ?? '';
      const month = (m[1] ?? '').padStart(2, '0');
      const day = (m[2] ?? '').padStart(2, '0');
      const candidate = `${year}-${month}-${day}`;
      if (IsoDateSchema.safeParse(candidate).success) return candidate;
    }
  }
  return null;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses text items extracted from the Texas OCA District & County Attorneys PDF into sitting
 * County Attorney and Criminal District Attorney `DirectoryRow` entries.
 */
export function parseTxOcaAttorneysItems(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  if (pages.length === 0) return null;

  const hasTitleHeader = pages[0]?.some((it) => /District and County Attorneys/iu.test(it.str));
  if (!hasTitleHeader) return null;

  const asOf = parseFooterDate(pages);

  type RawEntry = { readonly name: string; readonly title: string; readonly county: string };
  const rawEntries: RawEntry[] = [];

  for (const items of pages) {
    // Two side-by-side columns: Attorney (x~54 / 342) and Title, County (x~150 / 438).
    // Phone columns (x~240 and x~528) are excluded by the x upper bounds and never read.
    for (const [colMin, colMax, nameMax] of [
      [40, 230, 145],
      [330, 520, 430],
    ] as const) {
      const col = items.filter((it) => it.x >= colMin && it.x < colMax && it.y < 735 && it.y > 35);
      const bands: { y: number; name: string[]; tc: string[] }[] = [];
      for (const it of col) {
        let band = bands.find((b) => Math.abs(b.y - it.y) <= 2);
        if (band === undefined) {
          band = { y: it.y, name: [], tc: [] };
          bands.push(band);
        }
        if (it.x < nameMax) band.name.push(it.str);
        else band.tc.push(it.str);
      }
      for (const band of bands) {
        const name = words(band.name.join(' '));
        const tc = words(band.tc.join(' '));
        const comma = tc.indexOf(',');
        if (name === '' || comma <= 0) continue;
        const title = words(tc.slice(0, comma));
        const county = words(tc.slice(comma + 1));
        if (title === '' || county === '') continue;
        rawEntries.push({ name, title, county });
      }
    }
  }

  if (rawEntries.length === 0) return null;

  // Group counties served per Dist Atty name for statutory judicial-district DA matching.
  const daCountiesByName = new Map<string, Set<string>>();
  for (const entry of rawEntries) {
    if (entry.title !== 'Dist Atty') continue;
    const set = daCountiesByName.get(entry.name) ?? new Set<string>();
    set.add(entry.county);
    daCountiesByName.set(entry.name, set);
  }

  const byOffice = new Map<string, DirectoryRow | null>();
  const unread: string[] = [];

  for (const entry of rawEntries) {
    let officeTitle: 'County Attorney' | 'Criminal District Attorney' | null = null;
    if (entry.title === 'Co Atty') {
      if (TX_CRIMINAL_DA_COUNTIES.has(entry.county)) {
        // Statutory Criminal District Attorney counties hold that office in place of a separate County Attorney.
        continue;
      }
      officeTitle = 'County Attorney';
    } else if (entry.title === 'Crim Dist Atty') {
      if (!TX_CRIMINAL_DA_COUNTIES.has(entry.county)) continue;
      officeTitle = 'Criminal District Attorney';
    } else if (entry.title === 'Dist Atty') {
      if (
        TX_CRIMINAL_DA_COUNTIES.has(entry.county) &&
        (daCountiesByName.get(entry.name)?.size ?? 0) === 1
      ) {
        officeTitle = 'Criminal District Attorney';
      } else {
        continue;
      }
    } else {
      continue;
    }

    if (!/^[A-Za-z][A-Za-z .'-]{1,40}$/u.test(entry.county)) {
      unread.push(`invalid_county:${entry.county}`);
      continue;
    }
    const countyName = `${entry.county} County`;
    const flipped = flipOcaAttorneyName(entry.name);
    if (flipped === '' || BLOCKED_NAME.test(flipped)) {
      unread.push(`${countyName} | ${entry.title} | ${entry.name}`);
      continue;
    }
    const holder = holderName(flipped);
    if (holder === null || hasUnsafeComma(flipped, holder)) {
      unread.push(`${countyName} | ${entry.title} | ${entry.name}`);
      continue;
    }

    const key = `${countyName.toLowerCase()}|${officeTitle}`;
    if (byOffice.has(key)) {
      const existing = byOffice.get(key);
      if (existing !== null && existing !== undefined && existing.holder?.full === holder.full) {
        continue;
      }
      // Conflicting names for the same county prosecutor office fail closed by dropping that seat.
      byOffice.set(key, null);
      continue;
    }

    byOffice.set(
      key,
      directoryRow({
        directory: TX_OCA_ATTORNEYS.key,
        unit: { state: 'TX', name: countyName, kind: 'county', county: null },
        officeTitle,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${entry.name} | ${entry.title}, ${entry.county}`,
        readOn: source.readOn,
        asOf,
      }),
    );
  }

  // Emit judicial-district District Attorneys (excluding 31st, 112th, and 268th districts and
  // single-county statutory Criminal District Attorney counties already handled above).
  for (const [rawName, counties] of daCountiesByName) {
    const countyList = [...counties];
    if (countyList.length === 1 && TX_CRIMINAL_DA_COUNTIES.has(countyList[0] ?? '')) continue;
    const district = matchTxDaDistrict(counties);
    if (district === null) continue;

    const flipped = flipOcaAttorneyName(rawName);
    if (flipped === '' || BLOCKED_NAME.test(flipped)) {
      unread.push(`${district.title} | Dist Atty | ${rawName}`);
      continue;
    }
    const holder = holderName(flipped);
    if (holder === null || hasUnsafeComma(flipped, holder)) {
      unread.push(`${district.title} | Dist Atty | ${rawName}`);
      continue;
    }

    const key = `state:tx|${district.title.toLowerCase()}`;
    if (byOffice.has(key)) {
      const existing = byOffice.get(key);
      if (existing !== null && existing !== undefined && existing.holder?.full === holder.full) {
        continue;
      }
      byOffice.set(key, null);
      continue;
    }

    const sortedCounties = [...counties].sort(byteOrder);
    byOffice.set(
      key,
      directoryRow({
        directory: TX_OCA_ATTORNEYS.key,
        unit: { state: 'TX', name: district.title, kind: 'special_district', county: null },
        officeTitle: district.title,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${rawName} | Dist Atty, ${sortedCounties.join(', ')}`,
        readOn: source.readOn,
        asOf,
      }),
    );
  }

  const rows = [...byOffice.values()]
    .filter((row): row is DirectoryRow => row !== null)
    .sort((a, b) =>
      byteOrder(
        `${a.unit.name.toLowerCase()}|${a.officeTitle ?? ''}`,
        `${b.unit.name.toLowerCase()}|${b.officeTitle ?? ''}`,
      ),
    );

  return { rows, unread };
}

/** Reads the Texas OCA Judicial Directory page and parses the District & County Attorneys PDF. */
export async function readTxOcaAttorneys(ctx: RunContext): Promise<DirectoryRead> {
  const directory = TX_OCA_ATTORNEYS.key;
  const indexFile = await fetchBody(ctx, TX_OCA_DIRECTORY_INDEX_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'TX',
  });
  if (indexFile.kind !== 'ok') return readFailure(directory, indexFile);

  const indexHtml = new TextDecoder('utf-8').decode(indexFile.bytes);
  const pdfUrl = findTxOcaAttorneysPdfUrl(indexHtml, indexFile.finalUrl);
  if (pdfUrl === null) {
    return { kind: 'format', directory, url: indexFile.finalUrl };
  }

  const pdfFile = await fetchBody(ctx, pdfUrl, {
    class: 'adapter',
    maxBytes: MAX_PDF_BYTES,
    state: 'TX',
  });
  if (pdfFile.kind !== 'ok') return readFailure(directory, pdfFile);

  let pages: readonly (readonly PdfItem[])[];
  try {
    pages = await pdfItems(pdfFile.bytes);
  } catch {
    return { kind: 'format', directory, url: pdfFile.finalUrl };
  }

  const parsed = parseTxOcaAttorneysItems(pages, {
    sourceUrl: pdfFile.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < MIN_EXPECTED_ATTORNEYS) {
    return { kind: 'format', directory, url: pdfFile.finalUrl };
  }

  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 2, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
