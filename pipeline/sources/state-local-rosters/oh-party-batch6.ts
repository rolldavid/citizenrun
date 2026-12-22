// Official Lake County Board of Elections sitting Central Committee rosters
// (Ohio R.C. § 3517.03, 2026-2028 term). Reads only precinct labels, sitting
// member names, and appointed flags; drops all street addresses and ZIP codes
// by x-coordinate at parse time.
import { nameKey } from '@citizenrun/shared';
import type { BJurisdiction } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import type { DirectoryHolder } from '../../stages/local/state.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = [
  'oh-lake-democratic-central-committee',
  'oh-lake-republican-central-committee',
] as const;

const INDEX_URL = 'https://www.lakecountyohio.gov/boe/elected-officials/';
const ASSET_PREFIX = 'https://wpassets.lakecountyohio.gov/wp-content/uploads/sites/12/';
const ROLE_PREFIX = 'County Central Committee Member, Precinct ';
const SEP = ' … ';
const COUNTY_FIPS = '39085';

export const OH_LAKE_DEMOCRATIC_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'OH',
  name: 'Lake County Democratic Central Committee (2026-2028)',
  publisher: 'Lake County Board of Elections',
  url: INDEX_URL,
  hosts: ['www.lakecountyohio.gov', 'wpassets.lakecountyohio.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.lakecountyohio.gov/terms-of-use/',
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle', 'selection', 'asOf'],
  notes:
    'Official Lake County Board of Elections PDF of sitting Democratic central committee members (elected and appointed). Drops address, city, and ZIP columns by x-coordinate at parse time.',
};

export const OH_LAKE_REPUBLICAN_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'OH',
  name: 'Lake County Republican Central Committee (2026-2028)',
  publisher: 'Lake County Board of Elections',
  url: INDEX_URL,
  hosts: ['www.lakecountyohio.gov', 'wpassets.lakecountyohio.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.lakecountyohio.gov/terms-of-use/',
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle', 'asOf'],
  notes:
    'Official Lake County Board of Elections PDF of sitting 2026-2028 Republican central committee members. Skips countywide officer headings and drops all address columns by x-coordinate at parse time.',
};

export const OH_PARTY_BATCH6_SOURCES: readonly DirectorySource[] = [
  OH_LAKE_DEMOCRATIC_COMMITTEE,
  OH_LAKE_REPUBLICAN_COMMITTEE,
] as const;

// Complete 163 actual 2020 voting districts for Lake County, Ohio (39085).
const LAKE_VTDS = new Map<string, string>([
  ['CONCORD TWP A', '043AFJ'],
  ['CONCORD TWP B', '043AFK'],
  ['CONCORD TWP C', '043AFL'],
  ['CONCORD TWP D', '043AFM'],
  ['CONCORD TWP E', '043AFN'],
  ['CONCORD TWP F', '043AFO'],
  ['CONCORD TWP G', '043AFP'],
  ['CONCORD TWP H', '043AFQ'],
  ['CONCORD TWP I', '043AFR'],
  ['CONCORD TWP J', '043AFS'],
  ['CONCORD TWP K', '043AHX'],
  ['CONCORD TWP L', '043AHY'],
  ['CONCORD TWP M', '043AHZ'],
  ['CONCORD TWP N', '043AIA'],
  ['CONCORD TWP O', '043AIW'],
  ['EASTLAKE CITY 1A', '043AAA'],
  ['EASTLAKE CITY 1B', '043AAB'],
  ['EASTLAKE CITY 1C', '043AAC'],
  ['EASTLAKE CITY 2A', '043AAE'],
  ['EASTLAKE CITY 2B', '043AAF'],
  ['EASTLAKE CITY 2C', '043AAG'],
  ['EASTLAKE CITY 3A', '043AAI'],
  ['EASTLAKE CITY 3B', '043AAJ'],
  ['EASTLAKE CITY 3C', '043AAK'],
  ['EASTLAKE CITY 4A', '043AAN'],
  ['EASTLAKE CITY 4B', '043AAO'],
  ['EASTLAKE CITY 4C', '043AAP'],
  ['FAIRPORT HBR AA', '043AGT'],
  ['FAIRPORT HBR BB', '043AGU'],
  ['GRAND RIVER AA', '043AGY'],
  ['KIRTLAND 1A', '043AAS'],
  ['KIRTLAND 2A', '043AAT'],
  ['KIRTLAND 3A', '043AAU'],
  ['KIRTLAND 4A', '043AAV'],
  ['KIRTLAND HILLS AA', '043AFT'],
  ['LAKELINE VILLAGE AA', '043AFU'],
  ['LEROY TWP A', '043AFV'],
  ['LEROY TWP B', '043AFW'],
  ['MADISON TWP A', '043AFX'],
  ['MADISON TWP B', '043AFY'],
  ['MADISON TWP C', '043AFZ'],
  ['MADISON TWP D', '043AGA'],
  ['MADISON TWP E', '043AGB'],
  ['MADISON TWP F', '043AGC'],
  ['MADISON TWP G', '043AGD'],
  ['MADISON TWP H', '043AGE'],
  ['MADISON TWP I', '043AGF'],
  ['MADISON TWP J', '043AGG'],
  ['MADISON VILLAGE AA', '043AGH'],
  ['MADISON VILLAGE BB', '043AGI'],
  ['MENTOR CITY 1A', '043AAW'],
  ['MENTOR CITY 1B', '043AAX'],
  ['MENTOR CITY 1C', '043AAY'],
  ['MENTOR CITY 1D', '043AHK'],
  ['MENTOR CITY 1E', '043AAZ'],
  ['MENTOR CITY 1F', '043ABA'],
  ['MENTOR CITY 1G', '043ABB'],
  ['MENTOR CITY 1H', '043ABC'],
  ['MENTOR CITY 1I', '043ABD'],
  ['MENTOR CITY 2A', '043ABF'],
  ['MENTOR CITY 2B', '043ABG'],
  ['MENTOR CITY 2C', '043ABH'],
  ['MENTOR CITY 2D', '043ABI'],
  ['MENTOR CITY 2E', '043ABJ'],
  ['MENTOR CITY 2F', '043ABK'],
  ['MENTOR CITY 2G', '043ABL'],
  ['MENTOR CITY 2H', '043ABM'],
  ['MENTOR CITY 2I', '043AIU'],
  ['MENTOR CITY 3A', '043ABQ'],
  ['MENTOR CITY 3B', '043ABR'],
  ['MENTOR CITY 3C', '043ABS'],
  ['MENTOR CITY 3D', '043ABT'],
  ['MENTOR CITY 3E', '043ABU'],
  ['MENTOR CITY 3F', '043ABV'],
  ['MENTOR CITY 3G', '043ABW'],
  ['MENTOR CITY 3H', '043ABX'],
  ['MENTOR CITY 4A', '043ABY'],
  ['MENTOR CITY 4B', '043ABZ'],
  ['MENTOR CITY 4C', '043ACA'],
  ['MENTOR CITY 4D', '043ACB'],
  ['MENTOR CITY 4E', '043ACC'],
  ['MENTOR CITY 4F', '043ACD'],
  ['MENTOR CITY 4G', '043ACE'],
  ['MENTOR CITY 4H', '043ACF'],
  ['MENTOR CITY 4I', '043AHR'],
  ['MENTOR-ON-THE-LAKE 1A', '043ACG'],
  ['MENTOR-ON-THE-LAKE 2A', '043ACH'],
  ['MENTOR-ON-THE-LAKE 3A', '043ACI'],
  ['MENTOR-ON-THE-LAKE 4A', '043ACJ'],
  ['NORTH PERRY AA', '043AHC'],
  ['PAINESVILLE CITY 1A', '043ACL'],
  ['PAINESVILLE CITY 1B', '043ACM'],
  ['PAINESVILLE CITY 2A', '043ACP'],
  ['PAINESVILLE CITY 2B', '043ACQ'],
  ['PAINESVILLE CITY 3A', '043ACT'],
  ['PAINESVILLE CITY 3B', '043ACU'],
  ['PAINESVILLE CITY 3C', '043ACV'],
  ['PAINESVILLE CITY 4A', '043ACX'],
  ['PAINESVILLE CITY 4B', '043ACY'],
  ['PAINESVILLE CITY 4C', '043ACZ'],
  ['PAINESVILLE CITY 4D', '043AIV'],
  ['PAINESVILLE TWP A', '043AGJ'],
  ['PAINESVILLE TWP B', '043AGK'],
  ['PAINESVILLE TWP C', '043AGL'],
  ['PAINESVILLE TWP D', '043AGM'],
  ['PAINESVILLE TWP E', '043AGN'],
  ['PAINESVILLE TWP F', '043AGO'],
  ['PAINESVILLE TWP G', '043AGP'],
  ['PAINESVILLE TWP H', '043AGQ'],
  ['PAINESVILLE TWP I', '043AGR'],
  ['PAINESVILLE TWP J', '043AGS'],
  ['PAINESVILLE TWP K', '043AIG'],
  ['PAINESVILLE TWP L', '043AIT'],
  ['PERRY TWP A', '043AGZ'],
  ['PERRY TWP B', '043AHA'],
  ['PERRY TWP C', '043AHB'],
  ['PERRY TWP D', '043AIL'],
  ['PERRY VILLAGE AA', '043AHD'],
  ['TIMBERLAKE VILLAGE AA', '043AHE'],
  ['WAITE HILL VLG AA', '043AHF'],
  ['WICKLIFFE CITY 1A', '043ADB'],
  ['WICKLIFFE CITY 1B', '043ADC'],
  ['WICKLIFFE CITY 2A', '043ADF'],
  ['WICKLIFFE CITY 2B', '043ADG'],
  ['WICKLIFFE CITY 2C', '043ADH'],
  ['WICKLIFFE CITY 3A', '043ADJ'],
  ['WICKLIFFE CITY 3B', '043ADK'],
  ['WICKLIFFE CITY 4A', '043ADN'],
  ['WICKLIFFE CITY 4B', '043ADO'],
  ['WILLOUGHBY CITY 1A', '043ADR'],
  ['WILLOUGHBY CITY 1B', '043ADS'],
  ['WILLOUGHBY CITY 1C', '043ADT'],
  ['WILLOUGHBY CITY 2A', '043ADU'],
  ['WILLOUGHBY CITY 2B', '043AIO'],
  ['WILLOUGHBY CITY 2C', '043AIP'],
  ['WILLOUGHBY CITY 3A', '043ADX'],
  ['WILLOUGHBY CITY 3B', '043ADY'],
  ['WILLOUGHBY CITY 3C', '043AIQ'],
  ['WILLOUGHBY CITY 4A', '043AEB'],
  ['WILLOUGHBY CITY 4B', '043AEC'],
  ['WILLOUGHBY CITY 4C', '043AED'],
  ['WILLOUGHBY CITY 5A', '043AEE'],
  ['WILLOUGHBY CITY 5B', '043AEF'],
  ['WILLOUGHBY CITY 5C', '043AIR'],
  ['WILLOUGHBY CITY 6A', '043AEI'],
  ['WILLOUGHBY CITY 6B', '043AEJ'],
  ['WILLOUGHBY CITY 6C', '043AIS'],
  ['WILLOUGHBY HILLS CITY AA', '043AEL'],
  ['WILLOUGHBY HILLS CITY BB', '043AEM'],
  ['WILLOUGHBY HILLS CITY CC', '043AEN'],
  ['WILLOUGHBY HILLS CITY DD', '043AEO'],
  ['WILLOUGHBY HILLS CITY EE', '043AEP'],
  ['WILLOUGHBY HILLS CITY FF', '043AEQ'],
  ['WILLOUGHBY HILLS CITY GG', '043AER'],
  ['WILLOWICK CITY 1A', '043AET'],
  ['WILLOWICK CITY 1B', '043AEU'],
  ['WILLOWICK CITY 1C', '043AEV'],
  ['WILLOWICK CITY 2A', '043AEY'],
  ['WILLOWICK CITY 2B', '043AEZ'],
  ['WILLOWICK CITY 2C', '043AFA'],
  ['WILLOWICK CITY 3A', '043AFD'],
  ['WILLOWICK CITY 3B', '043AFE'],
  ['WILLOWICK CITY 3C', '043AFF'],
]);

const MUNICIPALITY_ALIASES = new Map<string, string>([
  ['CONCORD TOWNSHIP', 'CONCORD TWP'],
  ['CONCORD TWP', 'CONCORD TWP'],
  ['EASTLAKE CITY', 'EASTLAKE CITY'],
  ['FAIRPORT HARBOR VILLAGE', 'FAIRPORT HBR'],
  ['FAIRPORT HARBOR', 'FAIRPORT HBR'],
  ['GRAND RIVER VILLAGE', 'GRAND RIVER'],
  ['GRAND RIVER', 'GRAND RIVER'],
  ['KIRTLAND CITY', 'KIRTLAND'],
  ['KIRTLAND', 'KIRTLAND'],
  ['KIRTLAND HILLS VILLAGE', 'KIRTLAND HILLS'],
  ['KIRTLAND HILLS', 'KIRTLAND HILLS'],
  ['LAKELINE VILLAGE', 'LAKELINE VILLAGE'],
  ['LEROY TOWNSHIP', 'LEROY TWP'],
  ['LEROY TWP', 'LEROY TWP'],
  ['MADISON TOWNSHIP', 'MADISON TWP'],
  ['MADISON TWP', 'MADISON TWP'],
  ['MADISON VILLAGE', 'MADISON VILLAGE'],
  ['MENTOR CITY', 'MENTOR CITY'],
  ['MENTOR-ON-THE-LAKE CITY', 'MENTOR-ON-THE-LAKE'],
  ['MENTOR-ON-THE-LAKE', 'MENTOR-ON-THE-LAKE'],
  ['MENTOR ON THE LAKE CITY', 'MENTOR-ON-THE-LAKE'],
  ['MENTOR ON THE LAKE', 'MENTOR-ON-THE-LAKE'],
  ['NORTH PERRY VILLAGE', 'NORTH PERRY'],
  ['NORTH PERRY', 'NORTH PERRY'],
  ['PAINESVILLE CITY', 'PAINESVILLE CITY'],
  ['PAINESVILLE TOWNSHIP', 'PAINESVILLE TWP'],
  ['PAINESVILLE TWP', 'PAINESVILLE TWP'],
  ['PERRY TOWNSHIP', 'PERRY TWP'],
  ['PERRY TWP', 'PERRY TWP'],
  ['PERRY VILLAGE', 'PERRY VILLAGE'],
  ['TIMBERLAKE VILLAGE', 'TIMBERLAKE VILLAGE'],
  ['WAITE HILL VILLAGE', 'WAITE HILL VLG'],
  ['WAITE HILL VLG', 'WAITE HILL VLG'],
  ['WICKLIFFE CITY', 'WICKLIFFE CITY'],
  ['WILLOUGHBY CITY', 'WILLOUGHBY CITY'],
  ['WILLOUGHBY HILLS CITY', 'WILLOUGHBY HILLS CITY'],
  ['WILLOWICK CITY', 'WILLOWICK CITY'],
]);

const MUNICIPALITY_COMPACT = new Map<string, string>(
  (
    [
      ...MUNICIPALITY_ALIASES.entries(),
      ['WILLOUGHBY HILLS', 'WILLOUGHBY HILLS CITY'],
      ['MENTOR-ON-THE-LAKE', 'MENTOR-ON-THE-LAKE'],
    ] as readonly (readonly [string, string])[]
  ).map(([k, v]): readonly [string, string] => [k.replace(/[^A-Z]/gu, ''), v]),
);

const NON_INCUMBENT =
  /\b(?:vacan\w*|open|unfilled|unknown|pending|resigned|deceased|interim|acting|former|removed|tbd|none|private)\b/iu;

function normalizeMunicipalityHeading(items: readonly PdfItem[]): string | null {
  const joined = words(items.map((i) => i.str).join(' ')).toUpperCase();
  if (!joined || /\d/u.test(joined)) return null;
  const compact = joined.replace(/[^A-Z]/gu, '');
  return MUNICIPALITY_COMPACT.get(compact) ?? null;
}

function cleanMember(raw: string): HolderName | null {
  const cleaned = words(raw.replaceAll('\u00a0', ' ').replace(/^\*+\s*/u, ''));
  if (!cleaned || NON_INCUMBENT.test(cleaned)) return null;
  const holder = holderName(cleaned);
  if (!holder || holder.full !== cleaned || !holder.first || !holder.last) return null;
  if (hasUnsafeComma(cleaned, holder)) return null;
  return holder;
}

function personId(holder: HolderName): string {
  return (
    nameKey(holder.first, holder.last) ??
    holder.full
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}]/gu, '')
  );
}

function parseSlashDate(raw: string): string | null {
  const m = /(\d{1,2})\/(\d{1,2})\/(202[6-8])/u.exec(raw);
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const iso = m[3] + '-' + m[1].padStart(2, '0') + '-' + m[2].padStart(2, '0');
  const t = Date.parse(iso);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === iso ? iso : null;
}

function groupPdfRows(items: readonly PdfItem[]): PdfItem[][] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: PdfItem[][] = [];
  for (const item of sorted) {
    if (!words(item.str)) continue;
    const last = rows.at(-1);
    if (last?.[0] && Math.abs(last[0].y - item.y) <= 3) last.push(item);
    else rows.push([item]);
  }
  for (const row of rows) row.sort((a, b) => a.x - b.x);
  return rows;
}

export function ohLakePeriod(day: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/u.test(day) && day >= '2026-05-06' && day < '2028-05-06';
}

export function ohLakeTitle(unitName: string, title: string, seat: string | null): string | null {
  if (!seat || !LAKE_VTDS.has(seat) || title !== ROLE_PREFIX + seat) return null;
  return unitName + ' ' + title;
}

export function ohLakeDistrict(row: DirectoryHolder): string | null {
  const vtd = row.seat ? LAKE_VTDS.get(row.seat) : null;
  return vtd ? 'tiger:vtd:' + COUNTY_FIPS + vtd : null;
}

export function ohLakeUnit(
  row: DirectoryHolder,
  units: readonly Pick<BJurisdiction, 'kind' | 'name' | 'source_key' | 'state'>[],
  today: string,
): string | null {
  const party =
    row.directory === SOURCE_IDS[0]
      ? 'democratic'
      : row.directory === SOURCE_IDS[1]
        ? 'republican'
        : null;
  if (!party) return null;
  const expectedUnit =
    'Lake County ' + (party === 'democratic' ? 'Democratic' : 'Republican') + ' Party';
  if (
    !row.name ||
    !cleanMember(row.name) ||
    !row.seat ||
    !ohLakeDistrict(row) ||
    row.unit_kind !== null ||
    row.unit_name !== expectedUnit ||
    row.office_title !== ROLE_PREFIX + row.seat ||
    row.roster_party !== party ||
    row.term_start !== null ||
    row.term_end !== null ||
    !ohLakePeriod(today) ||
    !ohLakePeriod(row.read_on) ||
    row.read_on > today ||
    !(Date.parse(today) - Date.parse(row.read_on) <= 7 * 86_400_000)
  )
    return null;

  const key = 'party:OH:' + COUNTY_FIPS + ':' + party;
  const found = units.filter(
    (u) =>
      u.kind === 'party' && u.state === 'OH' && u.source_key === key && u.name === expectedUnit,
  );
  return found.length === 1 ? key : null;
}

export function lakeOhPdfLinks(
  html: string,
): { readonly democratic: string; readonly republican: string } | null {
  const $ = load(html);
  const hrefs = $('a[href]')
    .toArray()
    .map((a) => $(a).attr('href') ?? '')
    .filter((h) => h.startsWith(ASSET_PREFIX) && h.endsWith('.pdf'));
  const dem = [...new Set(hrefs.filter((h) => /Democratic-.*Central-Committee.*\.pdf$/iu.test(h)))];
  const rep = [...new Set(hrefs.filter((h) => /REP-COMMITTEEMEN.*\.pdf$/iu.test(h)))];
  if (dem.length !== 1 || rep.length !== 1 || !dem[0] || !rep[0]) return null;
  return { democratic: dem[0], republican: rep[0] };
}

function finalizeLakeRows(input: {
  readonly key: (typeof SOURCE_IDS)[number];
  readonly party: 'democratic' | 'republican';
  readonly pdfUrl: string;
  readonly entries: readonly {
    readonly seat: string;
    readonly holder: HolderName;
    readonly selection: 'elected' | 'appointed' | null;
    readonly quote: string;
  }[];
  readonly asOf: string;
  readonly pagesRead: number;
  readonly totalRecords: number;
  readonly today: string;
}): DirectoryRead {
  const { key, party, pdfUrl, entries, asOf, pagesRead, totalRecords, today } = input;
  const invalid = { kind: 'format', directory: key, url: INDEX_URL } as const;
  if (!ohLakePeriod(today)) return invalid;

  const seenSeats = new Set<string>();
  const ambiguousSeats = new Set<string>();
  const seenPeople = new Set<string>();
  const ambiguousPeople = new Set<string>();

  for (const e of entries) {
    if (seenSeats.has(e.seat)) ambiguousSeats.add(e.seat);
    seenSeats.add(e.seat);
    const pk = personId(e.holder);
    if (seenPeople.has(pk)) ambiguousPeople.add(pk);
    seenPeople.add(pk);
  }

  const unitName =
    'Lake County ' + (party === 'democratic' ? 'Democratic' : 'Republican') + ' Party';
  const candidates: DirectoryRow[] = [];
  for (const e of entries) {
    if (ambiguousSeats.has(e.seat) || ambiguousPeople.has(personId(e.holder))) continue;
    const row = directoryRow({
      directory: key,
      unit: { state: 'OH', kind: null, name: unitName, county: null },
      officeTitle: ROLE_PREFIX + e.seat,
      seat: e.seat,
      holder: e.holder,
      party,
      selection: e.selection,
      sourceUrl: pdfUrl,
      quote: e.quote,
      readOn: today,
      asOf,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory: key,
    rows,
    counts: countsOf(rows, pagesRead, droppedContact, Math.max(0, totalRecords - rows.length)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export function parseLakeDemocraticPdf(
  pages: readonly (readonly PdfItem[])[],
  pdfUrl: string,
  today: string,
): DirectoryRead {
  const invalid = { kind: 'format', directory: SOURCE_IDS[0], url: INDEX_URL } as const;
  if (!ohLakePeriod(today) || pages.length < 1 || pages.length > 12) return invalid;

  let sawBanner = false;
  let asOf: string | null = null;
  let currentMuni: string | null = null;
  let totalRecords = 0;
  const entries: {
    readonly seat: string;
    readonly holder: HolderName;
    readonly selection: 'elected' | 'appointed';
    readonly quote: string;
  }[] = [];

  for (const page of pages) {
    for (const row of groupPdfRows(page)) {
      const line = words(row.map((i) => i.str).join(' '));
      if (line === 'LAKE COUNTY DEMOCRATIC CENTRAL COMMITTEE - ELECTED') {
        sawBanner = true;
        continue;
      }
      if (line.startsWith('As of ')) {
        asOf = parseSlashDate(line);
        continue;
      }
      if (line.includes('WARD/PCT') && line.includes('NAME')) continue;
      if (/^(?:S U M M A R Y|ELECTED|\*APPOINTED|VACANCIES|\d+)$/u.test(line)) continue;
      if (line.includes('Updated ')) continue;

      const muni = normalizeMunicipalityHeading(row);
      if (muni) {
        currentMuni = muni;
        continue;
      }
      if (!currentMuni) continue;

      // Columns: WARD/PCT (x < 105), NAME (105 <= x < 255), ADDRESS/CITY/ZIP (x >= 255 dropped).
      const pctRaw = words(
        row
          .filter((i) => i.x < 105)
          .map((i) => i.str)
          .join(' '),
      ).toUpperCase();
      if (!/^(?:\d?[A-Z]|[A-Z]{2})$/u.test(pctRaw)) continue;
      totalRecords++;

      const seat = currentMuni + ' ' + pctRaw;
      if (!LAKE_VTDS.has(seat)) continue;

      const nameRaw = words(
        row
          .filter((i) => i.x >= 105 && i.x < 255)
          .map((i) => i.str)
          .join(' '),
      );
      if (!nameRaw) continue;

      const appointed = nameRaw.startsWith('*');
      const holder = cleanMember(nameRaw);
      if (!holder) continue;

      entries.push({
        seat,
        holder,
        selection: appointed ? 'appointed' : 'elected',
        quote: [
          'LAKE COUNTY DEMOCRATIC CENTRAL COMMITTEE - ELECTED',
          seat,
          holder.full,
          appointed ? 'Appointed' : 'Elected',
        ].join(SEP),
      });
    }
  }

  if (!sawBanner || !asOf || totalRecords < 100) return invalid;
  return finalizeLakeRows({
    key: SOURCE_IDS[0],
    party: 'democratic',
    pdfUrl,
    entries,
    asOf,
    pagesRead: pages.length,
    totalRecords,
    today,
  });
}

export function parseLakeRepublicanPdf(
  pages: readonly (readonly PdfItem[])[],
  pdfUrl: string,
  today: string,
): DirectoryRead {
  const invalid = { kind: 'format', directory: SOURCE_IDS[1], url: INDEX_URL } as const;
  if (!ohLakePeriod(today) || pages.length < 1 || pages.length > 20) return invalid;

  let sawBanner = false;
  let inDistricts = false;
  let asOf: string | null = null;
  let currentMuni: string | null = null;
  let totalRecords = 0;
  const entries: {
    readonly seat: string;
    readonly holder: HolderName;
    readonly selection: null;
    readonly quote: string;
  }[] = [];

  for (const page of pages) {
    for (const row of groupPdfRows(page)) {
      const line = words(row.map((i) => i.str).join(' '));
      if (line.startsWith('2026 - 2028 LAKE COUNTY REPUBLICAN CENTRAL COMMITTEE')) {
        sawBanner = true;
        asOf = parseSlashDate(line);
        continue;
      }
      if (/^DISTRICT [A-Z-]+$/u.test(line)) {
        inDistricts = true;
        continue;
      }
      if (!inDistricts) continue;
      if (
        line.startsWith('EXECUTIVE MEMBER:') ||
        line.startsWith('Total Members:') ||
        /^\d{1,2}$/u.test(line)
      )
        continue;

      const muni = normalizeMunicipalityHeading(row);
      if (muni) {
        currentMuni = muni;
        continue;
      }
      if (!currentMuni) continue;

      // Columns: WARD/PCT (120 <= x < 165), NAME (165 <= x < 290), ADDRESS (x >= 290 dropped).
      const pctRaw = words(
        row
          .filter((i) => i.x >= 120 && i.x < 165)
          .map((i) => i.str)
          .join(' '),
      ).toUpperCase();
      if (!/^(?:\d?[A-Z]|[A-Z]{2})$/u.test(pctRaw)) continue;
      totalRecords++;

      const seat = currentMuni + ' ' + pctRaw;
      if (!LAKE_VTDS.has(seat)) continue;

      const nameRaw = words(
        row
          .filter((i) => i.x >= 165 && i.x < 290)
          .map((i) => i.str)
          .join(' '),
      );
      if (!nameRaw) continue;

      const holder = cleanMember(nameRaw);
      if (!holder) continue;

      entries.push({
        seat,
        holder,
        selection: null,
        quote: ['2026 - 2028 LAKE COUNTY REPUBLICAN CENTRAL COMMITTEE', seat, holder.full].join(
          SEP,
        ),
      });
    }
  }

  if (!sawBanner || !asOf || totalRecords < 100) return invalid;
  return finalizeLakeRows({
    key: SOURCE_IDS[1],
    party: 'republican',
    pdfUrl,
    entries,
    asOf,
    pagesRead: pages.length,
    totalRecords,
    today,
  });
}

async function fetchBytes(
  ctx: RunContext,
  directory: string,
  url: string,
  maxBytes: number,
): Promise<Buffer | DirectoryRead> {
  const parts: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'OH',
      class: 'adapter',
      transientStream: true,
      maxBytes,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        total += chunk.byteLength;
        if (total > maxBytes) return 'abort';
        parts.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return readFailure(directory, failureOf(url, result));
  if (result.aborted || result.status !== 200 || result.finalUrl !== url) {
    return { kind: 'fetch_error', directory, url };
  }
  return Buffer.concat(parts);
}

async function readLakeParty(
  ctx: RunContext,
  party: 'democratic' | 'republican',
): Promise<DirectoryRead> {
  const key = party === 'democratic' ? SOURCE_IDS[0] : SOURCE_IDS[1];
  if (!ohLakePeriod(ctx.today)) return { kind: 'not_found', directory: key, url: INDEX_URL };
  const indexBytes = await fetchBytes(ctx, key, INDEX_URL, 1_000_000);
  if (!Buffer.isBuffer(indexBytes)) return indexBytes;
  const links = lakeOhPdfLinks(indexBytes.toString('utf8'));
  if (!links) return { kind: 'format', directory: key, url: INDEX_URL };
  const pdfUrl = party === 'democratic' ? links.democratic : links.republican;
  const pdfBytes = await fetchBytes(ctx, key, pdfUrl, 3_000_000);
  if (!Buffer.isBuffer(pdfBytes)) return pdfBytes;
  try {
    const pages = await pdfItems(pdfBytes);
    return party === 'democratic'
      ? parseLakeDemocraticPdf(pages, pdfUrl, ctx.today)
      : parseLakeRepublicanPdf(pages, pdfUrl, ctx.today);
  } catch {
    return { kind: 'format', directory: key, url: INDEX_URL };
  }
}

export function readLakeDemocraticCommittee(ctx: RunContext): Promise<DirectoryRead> {
  return readLakeParty(ctx, 'democratic');
}

export function readLakeRepublicanCommittee(ctx: RunContext): Promise<DirectoryRead> {
  return readLakeParty(ctx, 'republican');
}
