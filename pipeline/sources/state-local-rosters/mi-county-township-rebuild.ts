// Michigan public county directory and state GIS readers rebuilding local township,
// municipal, and county commissioner rosters from official county clerk publications
// and Michigan Open Data without logins or CAPTCHAs.
//
// Every PDF and JSON response is streamed in memory (`transientStream: true`) and all
// street addresses, mailing boxes, phone numbers, and email addresses are stripped at
// parse time so no personal contact data is cached or retained.
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  byteOrder,
  groupPdfLines,
  lineSlice,
  parseRosterPerson,
  streamPdfPages,
  titleCasePlace,
} from './pdf-roster-helpers.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnitKind } from './types.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = [
  'mi-gis-county-commissioners',
  'mi-wexford-townships',
  'mi-oakland-county-directory',
  'mi-eaton-directory',
  'mi-tuscola-directory',
  'mi-shiawassee-directory',
  'mi-newaygo-directory',
  'mi-marquette-directory',
  'mi-roscommon-directory',
  'mi-gratiot-directory',
  'mi-oceana-directory',
  'mi-manistee-directory',
  'mi-barry-directory',
  'mi-lenawee-directory',
  'mi-alcona-directory',
  'mi-cass-directory',
  'mi-menominee-directory',
  'mi-benzie-directory',
] as const;

export type MiTownshipRebuildSourceId = (typeof SOURCE_IDS)[number];

export const MI_GIS_COMMISSIONERS_URL =
  'https://gisagocss.state.mi.us/arcgis/rest/services/OpenData/boundaries/MapServer/10/query?where=1=1&outFields=County,CountyFIPS,DistrictCode,DistrictName,Commissioner,Party&returnGeometry=false&f=json';

export const MI_GIS_COUNTY_COMMISSIONERS: DirectorySource = {
  key: 'mi-gis-county-commissioners',
  state: 'MI',
  name: 'Michigan Open Data — County Commissioner Districts and Commissioners',
  publisher: 'State of Michigan DTMB Center for Shared Solutions',
  url: MI_GIS_COMMISSIONERS_URL,
  hosts: ['gisagocss.state.mi.us'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://gis-michigan.opendata.arcgis.com/',
    sentence:
      'State of Michigan Open Data public GIS layer published for unrestricted civic reuse.',
    readOn: '2026-12-24',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'party', 'selection'],
  notes:
    'Queries the State of Michigan Open Data ArcGIS MapServer layer 10 without geometry to read sitting county commissioners and district identifiers across all 83 Michigan counties.',
};

export type MiCountyDirectoryConfig = {
  readonly key: Exclude<MiTownshipRebuildSourceId, 'mi-gis-county-commissioners'>;
  readonly county: string;
  readonly name: string;
  readonly publisher: string;
  readonly url: string;
  readonly hosts: readonly string[];
  readonly maxBytes: number;
  readonly layout: 'auto' | 'labeled' | 'tabular';
  readonly notes: string;
};

export const MI_COUNTY_DIRECTORY_CONFIGS: readonly MiCountyDirectoryConfig[] = [
  {
    key: 'mi-wexford-townships',
    county: 'Wexford',
    name: 'Wexford County — 2025 Township Officials Spreadsheet',
    publisher: 'Wexford County Clerk',
    url: 'https://wexfordcounty.org/wp-content/uploads/2025/06/Township-Officials-Spreadsheet-2025.pdf',
    hosts: ['wexfordcounty.org'],
    maxBytes: 4_000_000,
    layout: 'tabular',
    notes:
      'Streams the Wexford County Township Officials Spreadsheet PDF in memory to extract sitting Supervisors, Clerks, Treasurers, and Trustees across all 16 Wexford County townships while discarding addresses, phones, and emails.',
  },
  {
    key: 'mi-oakland-county-directory',
    county: 'Oakland',
    name: 'Oakland County — 2026 County Directory',
    publisher: 'Oakland County Executive',
    url: 'https://cdn.oaklandcountymi.gov/oakland-sitefinity-prod/docs/default-source/county-executive/county-executive/2026-oakland-county-directory-web-optimized.pdf',
    hosts: ['cdn.oaklandcountymi.gov'],
    maxBytes: 12_000_000,
    layout: 'labeled',
    notes:
      'Streams the 2026 Oakland County Directory PDF in memory to extract sitting township, city, and village elected officials across 21 townships, 31 cities, and 10 villages while stripping all contact information.',
  },
  {
    key: 'mi-eaton-directory',
    county: 'Eaton',
    name: 'Eaton County — Official County Directory',
    publisher: 'Eaton County Clerk',
    url: 'https://www.eatoncounty.org/DocumentCenter/View/219/County-Directory-PDF',
    hosts: ['www.eatoncounty.org'],
    maxBytes: 8_000_000,
    layout: 'auto',
    notes:
      'Streams the Eaton County Directory PDF in memory to extract sitting township, city, and village elected officers across 16 Eaton County townships and municipalities while stripping all contact PII.',
  },
  {
    key: 'mi-tuscola-directory',
    county: 'Tuscola',
    name: 'Tuscola County — Local Unit Contact List',
    publisher: 'Tuscola County Clerk',
    url: 'https://www.tuscolacounty.org/localgov/doc/Local%20Unit%20Contact%20List%2012092026.pdf',
    hosts: ['www.tuscolacounty.org'],
    maxBytes: 6_000_000,
    layout: 'auto',
    notes:
      'Streams the Tuscola County Local Unit Contact List PDF in memory to extract sitting township, city, and village officials across 23 Tuscola County townships and municipalities while discarding addresses, phones, and emails.',
  },
  {
    key: 'mi-shiawassee-directory',
    county: 'Shiawassee',
    name: 'Shiawassee County — 2026 County Directory',
    publisher: 'Shiawassee County Clerk',
    url: 'https://shiawassee.net/wp-content/uploads/2026/06/2026-Directory-6-30-2026.pdf',
    hosts: ['shiawassee.net'],
    maxBytes: 8_000_000,
    layout: 'auto',
    notes:
      'Streams the 2026 Shiawassee County Directory PDF in memory to extract sitting township, city, and village officials across 16 Shiawassee County townships and municipalities while stripping contact PII.',
  },
  {
    key: 'mi-newaygo-directory',
    county: 'Newaygo',
    name: 'Newaygo County — 2026 County Directory',
    publisher: 'Newaygo County Clerk',
    url: 'https://www.newaygocountymi.gov/download/2026-newaygo-county-directory/?wpdmdl=13681',
    hosts: ['www.newaygocountymi.gov'],
    maxBytes: 8_000_000,
    layout: 'auto',
    notes:
      'Streams the 2026 Newaygo County Directory PDF in memory to extract sitting township, city, and village officials across 24 Newaygo County townships and municipalities while stripping contact PII.',
  },
  {
    key: 'mi-marquette-directory',
    county: 'Marquette',
    name: 'Marquette County — 2026 County Directory (Local Units)',
    publisher: 'Marquette County Clerk',
    url: 'https://cms4files.revize.com/marquettemi/county_government/county_directory/DirPart52026.pdf',
    hosts: ['cms4files.revize.com'],
    maxBytes: 6_000_000,
    layout: 'auto',
    notes:
      'Streams the 2026 Marquette County Directory Part 5 PDF in memory to extract sitting township and city elected officers across 19 Marquette County townships and cities while stripping contact PII.',
  },
  {
    key: 'mi-roscommon-directory',
    county: 'Roscommon',
    name: 'Roscommon County — 2026-2027 County Directory',
    publisher: 'Roscommon County Clerk',
    url: 'https://roscommoncounty.net/DocumentCenter/View/2856/2026-2027-Directory',
    hosts: ['roscommoncounty.net'],
    maxBytes: 8_000_000,
    layout: 'auto',
    notes:
      'Streams the 2026-2027 Roscommon County Directory PDF in memory to extract sitting township and village elected officers across 11 Roscommon County townships while stripping contact PII.',
  },
  {
    key: 'mi-gratiot-directory',
    county: 'Gratiot',
    name: 'Gratiot County — Local Government Directory',
    publisher: 'Gratiot County Clerk',
    url: 'https://www.gratiotmi.com/DocumentCenter/View/136/Local-Government-Directory-PDF',
    hosts: ['www.gratiotmi.com'],
    maxBytes: 6_000_000,
    layout: 'auto',
    notes:
      'Streams the Gratiot County Local Government Directory PDF in memory to extract sitting township, city, and village officials across 16 Gratiot County townships and municipalities while stripping contact PII.',
  },
  {
    key: 'mi-oceana-directory',
    county: 'Oceana',
    name: 'Oceana County — 2025-2026 Official Directory',
    publisher: 'Oceana County Clerk',
    url: 'https://oceana.mi.us/wp-content/uploads/2025/11/2025-2026-Directory-11-17-25.pdf',
    hosts: ['oceana.mi.us'],
    maxBytes: 8_000_000,
    layout: 'auto',
    notes:
      'Streams the 2025-2026 Oceana County Directory PDF in memory to extract sitting township, city, and village officials across 16 Oceana County townships and municipalities while stripping contact PII.',
  },
  {
    key: 'mi-manistee-directory',
    county: 'Manistee',
    name: 'Manistee County — 2025-26 Official Directory',
    publisher: 'Manistee County Clerk',
    url: 'https://www.manisteecountymi.gov/DocumentCenter/View/2734/2025-26-Official-Directory',
    hosts: ['www.manisteecountymi.gov'],
    maxBytes: 8_000_000,
    layout: 'auto',
    notes:
      'Streams the 2025-26 Manistee County Official Directory PDF in memory to extract sitting township, city, and village officials across 14 Manistee County townships and municipalities while stripping contact PII.',
  },
  {
    key: 'mi-barry-directory',
    county: 'Barry',
    name: 'Barry County — 2025-2026 County Directory',
    publisher: 'Barry County Clerk',
    url: 'https://cms5.revize.com/revize/barry/Public%20Information/FINAL%20DRAFT%202025%20-%202026%20Directory.pdf',
    hosts: ['cms5.revize.com'],
    maxBytes: 8_000_000,
    layout: 'auto',
    notes:
      'Streams the 2025-2026 Barry County Directory PDF in memory to extract sitting township, city, and village officials across 16 Barry County townships and municipalities while stripping contact PII.',
  },
  {
    key: 'mi-lenawee-directory',
    county: 'Lenawee',
    name: 'Lenawee County — 2025 Government Directory',
    publisher: 'Lenawee County Clerk',
    url: 'https://lenawee.mi.us/DocumentCenter/View/3884/2025-Lenawee-County-Government-Directory-pdf',
    hosts: ['lenawee.mi.us'],
    maxBytes: 8_000_000,
    layout: 'auto',
    notes:
      'Streams the 2025 Lenawee County Government Directory PDF in memory to extract sitting township, city, and village officials across 22 Lenawee County townships and municipalities while stripping contact PII.',
  },
  {
    key: 'mi-alcona-directory',
    county: 'Alcona',
    name: 'Alcona County — 2025 County Directory',
    publisher: 'Alcona County Clerk',
    url: 'https://alconacountymi.com/wp-content/uploads/2025/09/County-Directory-2025.pdf',
    hosts: ['alconacountymi.com'],
    maxBytes: 6_000_000,
    layout: 'auto',
    notes:
      'Streams the 2025 Alcona County Directory PDF in memory to extract sitting township, city, and village officials across 11 Alcona County townships and municipalities while stripping contact PII.',
  },
  {
    key: 'mi-cass-directory',
    county: 'Cass',
    name: 'Cass County — 2025 County Directory',
    publisher: 'Cass County Clerk',
    url: 'https://www.casscountymi.org/DocumentCenter/View/4685/County-Telephone-Directory-2025',
    hosts: ['www.casscountymi.org'],
    maxBytes: 6_000_000,
    layout: 'auto',
    notes:
      'Streams the 2025 Cass County Directory PDF in memory to extract sitting township, city, and village officials across 15 Cass County townships and municipalities while discarding telephone and address columns.',
  },
  {
    key: 'mi-menominee-directory',
    county: 'Menominee',
    name: 'Menominee County — 2025 County Directory',
    publisher: 'Menominee County Clerk',
    url: 'https://www.ingallstonmi.gov/download/13592/2025-menominee-county-directory.pdf',
    hosts: ['www.ingallstonmi.gov'],
    maxBytes: 6_000_000,
    layout: 'auto',
    notes:
      'Streams the 2025 Menominee County Directory PDF in memory to extract sitting township, city, and village officials across 14 Menominee County townships and municipalities while stripping contact PII.',
  },
  {
    key: 'mi-benzie-directory',
    county: 'Benzie',
    name: 'Benzie County — Local Officials Directory',
    publisher: 'Benzie County Clerk',
    url: 'https://irp.cdn-website.com/d4f60923/files/uploaded/Directory.pdf',
    hosts: ['irp.cdn-website.com'],
    maxBytes: 6_000_000,
    layout: 'auto',
    notes:
      'Streams the Benzie County Local Officials Directory PDF in memory to extract sitting township, city, and village officials across 12 Benzie County townships and municipalities while stripping contact PII.',
  },
];

function directorySourceOf(cfg: MiCountyDirectoryConfig): DirectorySource {
  return {
    key: cfg.key,
    state: 'MI',
    name: cfg.name,
    publisher: cfg.publisher,
    url: cfg.url,
    hosts: cfg.hosts,
    form: 'pdf',
    cadence: 'weekly',
    terms: {
      decision: 'no_terms_found',
      url: null,
      sentence: null,
      readOn: '2026-12-24',
    },
    fields: ['officeTitle', 'bodyName', 'holder', 'party', 'termEnd', 'selection'],
    notes: cfg.notes,
  };
}

export const MI_COUNTY_DIRECTORY_SOURCES: readonly DirectorySource[] =
  MI_COUNTY_DIRECTORY_CONFIGS.map(directorySourceOf);

export const MI_TOWNSHIP_REBUILD_SOURCES: readonly DirectorySource[] = [
  MI_GIS_COUNTY_COMMISSIONERS,
  ...MI_COUNTY_DIRECTORY_SOURCES,
];

const IsoDateSchema = z.iso.date();

const ArcGisCommissionerFeatureSchema = z.object({
  attributes: z.object({
    County: z.string().nullable().optional(),
    CountyFIPS: z.union([z.string(), z.number()]).nullable().optional(),
    DistrictCode: z.union([z.string(), z.number()]).nullable().optional(),
    DistrictName: z.string().nullable().optional(),
    Commissioner: z.string().nullable().optional(),
    Party: z.string().nullable().optional(),
  }),
});

const ArcGisResponseSchema = z.object({
  features: z.array(ArcGisCommissionerFeatureSchema),
});

function normalizeParty(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const cleaned = words(raw)
    .replace(/^[([{\s]+|[)\]}\s]+$/gu, '')
    .toUpperCase();
  if (cleaned === 'R' || cleaned === 'REP' || cleaned === 'REPUBLICAN') return 'Republican';
  if (cleaned === 'D' || cleaned === 'DEM' || cleaned === 'DEMOCRAT' || cleaned === 'DEMOCRATIC') {
    return 'Democratic';
  }
  return null;
}

function normalizeCountyName(raw: string): string {
  const cleaned = words(raw).replace(/\s+County$/iu, '');
  return titleCasePlace(cleaned);
}

function formatDistrictSeat(
  districtName: string | null | undefined,
  districtCode: string | number | null | undefined,
): string | null {
  const name = districtName !== null && districtName !== undefined ? words(districtName) : '';
  if (name !== '') {
    const match = /\bDistrict\s+([A-Za-z0-9-]+)\b/iu.exec(name);
    if (match?.[1] !== undefined) return `District ${match[1]}`;
    if (/^\d+[A-Za-z]?$/u.test(name)) return `District ${name}`;
    return name;
  }
  const code =
    districtCode !== null && districtCode !== undefined ? words(String(districtCode)) : '';
  if (code === '') return null;
  const digits = code.replace(/^0+(?=\d)/u, '');
  return `District ${digits}`;
}

/**
 * Parses the State of Michigan Open Data ArcGIS county commissioners JSON response
 * into sitting `DirectoryRow` records across all 83 Michigan counties.
 */
export function parseMiGisCommissionersJson(
  payload: unknown,
  source: { readonly sourceUrl: string; readonly readOn: string },
): DirectoryRead {
  const directory = MI_GIS_COUNTY_COMMISSIONERS.key;
  if (!IsoDateSchema.safeParse(source.readOn).success) {
    return { kind: 'format', directory, url: source.sourceUrl };
  }
  const parsed = ArcGisResponseSchema.safeParse(payload);
  if (!parsed.success || parsed.data.features.length === 0) {
    return { kind: 'format', directory, url: source.sourceUrl };
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const feature of parsed.data.features) {
    const attr = feature.attributes;
    const rawCounty = attr.County ? words(attr.County) : '';
    const rawName = attr.Commissioner ? words(attr.Commissioner) : '';
    if (rawCounty === '') continue;
    const county = normalizeCountyName(rawCounty);
    const seat = formatDistrictSeat(attr.DistrictName, attr.DistrictCode);
    if (rawName === '' || /^(?:vacant|open|tbd|none|n\/a)$/iu.test(rawName)) {
      unread.push(`${county} County | ${seat ?? 'Unknown District'} | ${rawName || 'blank'}`);
      continue;
    }

    const holder = parseRosterPerson(rawName);
    if (holder === null) {
      unread.push(`${county} County | ${seat ?? 'Unknown District'} | ${rawName}`);
      continue;
    }
    const key = `${county.toLowerCase()}|${(seat ?? '').toLowerCase()}|${holder.full.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const party = normalizeParty(attr.Party);
    const partyLabel = party !== null ? ` (${party})` : '';
    rows.push(
      directoryRow({
        directory,
        unit: { state: 'MI', name: county, kind: 'county', county },
        officeTitle: 'County Commissioner',
        bodyName: 'Board of Commissioners',
        seat,
        holder,
        party,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(
          `${county} County | Board of Commissioners${seat ? ` | ${seat}` : ''} | ${holder.full}${partyLabel}`,
        ),
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0) {
    return { kind: 'format', directory, url: source.sourceUrl };
  }
  rows.sort(
    (a, b) =>
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.seat ?? '', b.seat ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  const clean = cleanRows(rows);
  const safeUnread = withoutContact(unread);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, safeUnread.length),
    refused: [],
    failed: [],
    unreadLines: safeUnread,
  };
}

/** Streams Michigan Open Data county commissioners JSON in memory. */
export async function readMiGisCountyCommissioners(ctx: RunContext): Promise<DirectoryRead> {
  const chunks: Uint8Array[] = [];
  const streamed = await ctx.fetcher.stream(
    {
      url: MI_GIS_COMMISSIONERS_URL,
      class: 'api',
      state: 'MI',
      maxBytes: 4_000_000,
      transientStream: true,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (streamed.kind !== 'streamed') {
    return readFailure(
      MI_GIS_COUNTY_COMMISSIONERS.key,
      failureOf(MI_GIS_COMMISSIONERS_URL, streamed),
    );
  }
  if (streamed.aborted || streamed.status !== 200) {
    return {
      kind: 'fetch_error',
      directory: MI_GIS_COUNTY_COMMISSIONERS.key,
      url: streamed.finalUrl,
    };
  }
  let json: unknown;
  try {
    json = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return { kind: 'format', directory: MI_GIS_COUNTY_COMMISSIONERS.key, url: streamed.finalUrl };
  }
  return parseMiGisCommissionersJson(json, {
    sourceUrl: streamed.finalUrl,
    readOn: ctx.today,
  });
}

// --- Shared Michigan County Directory PDF Parser ---

type UnitHeader = {
  readonly name: string;
  readonly kind: Extract<DirectoryUnitKind, 'township' | 'city' | 'village'>;
};

type OfficeSpec = {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly allowedKinds: readonly UnitHeader['kind'][];
};

const TOWNSHIP_OFFICE_MAP: ReadonlyMap<string, OfficeSpec> = new Map([
  ['supervisor', { officeTitle: 'Supervisor', bodyName: null, allowedKinds: ['township'] }],
  [
    'township supervisor',
    { officeTitle: 'Supervisor', bodyName: null, allowedKinds: ['township'] },
  ],
  [
    'clerk',
    { officeTitle: 'Clerk', bodyName: null, allowedKinds: ['township', 'city', 'village'] },
  ],
  ['township clerk', { officeTitle: 'Clerk', bodyName: null, allowedKinds: ['township'] }],
  ['city clerk', { officeTitle: 'Clerk', bodyName: null, allowedKinds: ['city'] }],
  ['village clerk', { officeTitle: 'Clerk', bodyName: null, allowedKinds: ['village'] }],
  [
    'treasurer',
    { officeTitle: 'Treasurer', bodyName: null, allowedKinds: ['township', 'city', 'village'] },
  ],
  ['township treasurer', { officeTitle: 'Treasurer', bodyName: null, allowedKinds: ['township'] }],
  ['city treasurer', { officeTitle: 'Treasurer', bodyName: null, allowedKinds: ['city'] }],
  ['village treasurer', { officeTitle: 'Treasurer', bodyName: null, allowedKinds: ['village'] }],
  [
    'trustee',
    { officeTitle: 'Trustee', bodyName: 'Township Board', allowedKinds: ['township', 'village'] },
  ],
  [
    'trustees',
    { officeTitle: 'Trustee', bodyName: 'Township Board', allowedKinds: ['township', 'village'] },
  ],
  [
    'township trustee',
    { officeTitle: 'Trustee', bodyName: 'Township Board', allowedKinds: ['township'] },
  ],
  [
    'township trustees',
    { officeTitle: 'Trustee', bodyName: 'Township Board', allowedKinds: ['township'] },
  ],
  [
    'village trustee',
    { officeTitle: 'Trustee', bodyName: 'Village Council', allowedKinds: ['village'] },
  ],
  [
    'village trustees',
    { officeTitle: 'Trustee', bodyName: 'Village Council', allowedKinds: ['village'] },
  ],
  ['mayor', { officeTitle: 'Mayor', bodyName: null, allowedKinds: ['city'] }],
  ['president', { officeTitle: 'President', bodyName: null, allowedKinds: ['village'] }],
  ['village president', { officeTitle: 'President', bodyName: null, allowedKinds: ['village'] }],
  ['council', { officeTitle: 'Council Member', bodyName: 'City Council', allowedKinds: ['city'] }],
  [
    'council member',
    { officeTitle: 'Council Member', bodyName: 'City Council', allowedKinds: ['city'] },
  ],
  [
    'council members',
    { officeTitle: 'Council Member', bodyName: 'City Council', allowedKinds: ['city'] },
  ],
  [
    'councilperson',
    { officeTitle: 'Council Member', bodyName: 'City Council', allowedKinds: ['city'] },
  ],
  [
    'councilmember',
    { officeTitle: 'Council Member', bodyName: 'City Council', allowedKinds: ['city'] },
  ],
  [
    'city council',
    { officeTitle: 'Council Member', bodyName: 'City Council', allowedKinds: ['city'] },
  ],
  [
    'city council member',
    { officeTitle: 'Council Member', bodyName: 'City Council', allowedKinds: ['city'] },
  ],
  [
    'city council members',
    { officeTitle: 'Council Member', bodyName: 'City Council', allowedKinds: ['city'] },
  ],
  [
    'commissioner',
    { officeTitle: 'Commissioner', bodyName: 'City Commission', allowedKinds: ['city'] },
  ],
  [
    'commissioners',
    { officeTitle: 'Commissioner', bodyName: 'City Commission', allowedKinds: ['city'] },
  ],
  [
    'city commissioner',
    { officeTitle: 'Commissioner', bodyName: 'City Commission', allowedKinds: ['city'] },
  ],
  [
    'city commissioners',
    { officeTitle: 'Commissioner', bodyName: 'City Commission', allowedKinds: ['city'] },
  ],
]);

const NON_UNIT_HEADING_RE =
  /\b(?:hall|meeting|meetings|office|hours|phone|fax|email|website|address|directory|officials|officers|contact|list|board of review|planning|zoning|assessor|fire|police|library|school|district|county)\b/iu;

const INLINE_CONTACT_RE =
  /(?:[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|\bhttps?:\/\/\S+|\bwww\.\S+|\(?\d{3}\)?[\s.-]*\d{3}[\s.-]*\d{4}(?:\s*(?:ext\.?|x)\s*\d+)?|\bP\.?\s*O\.?\s*Box\s+\d+.*$|\b\d{2,6}\s+[A-Za-z0-9.'-]+(?:\s+[A-Za-z0-9.'-]+){0,4}\s+(?:St|Street|Rd|Road|Ave|Avenue|Dr|Drive|Ln|Lane|Ct|Court|Blvd|Boulevard|Hwy|Highway|Way|Pkwy|Parkway|Cir|Circle|Trl|Trail|Pl|Place|M-\d+|US-\d+)\b.*$)/giu;

const NON_ELECTED_LABEL_RE =
  /\b(?:deputy|assistant|interim|acting|assessor|zoning|manager|administrator|superintendent|attorney|engineer|chief|inspector|sexton|constable|director|coordinator|planner|secretary)\b/iu;

function parseUnitHeader(raw: string): UnitHeader | null {
  const text = words(raw).replace(/\s*[-–—:]\s*$/u, '');
  if (text.length < 4 || text.length > 72 || /\d/u.test(text) || text.includes('@')) return null;
  if (NON_UNIT_HEADING_RE.test(text)) return null;

  let m = /^CHARTER\s+TOWNSHIP\s+OF\s+([A-Za-z][A-Za-z .'-]+)$/iu.exec(text);
  if (m?.[1]) return { name: titleCasePlace(m[1]), kind: 'township' };

  m = /^TOWNSHIP\s+OF\s+([A-Za-z][A-Za-z .'-]+)$/iu.exec(text);
  if (m?.[1]) return { name: titleCasePlace(m[1]), kind: 'township' };

  m = /^([A-Za-z][A-Za-z .'-]+?)(?:\s+CHARTER)?\s+(?:TOWNSHIP|TWP\.?)$/iu.exec(text);
  if (m?.[1]) {
    const candidate = titleCasePlace(m[1]);
    if (candidate.split(' ').length <= 4) return { name: candidate, kind: 'township' };
  }

  m = /^CITY\s+OF\s+([A-Za-z][A-Za-z .'-]+)$/iu.exec(text);
  if (m?.[1]) return { name: titleCasePlace(m[1]), kind: 'city' };

  m = /^([A-Za-z][A-Za-z .'-]+?)\s+CITY$/iu.exec(text);
  if (m?.[1]) {
    const candidate = titleCasePlace(m[1]);
    if (candidate.split(' ').length <= 4) return { name: candidate, kind: 'city' };
  }

  m = /^VILLAGE\s+OF\s+([A-Za-z][A-Za-z .'-]+)$/iu.exec(text);
  if (m?.[1]) return { name: titleCasePlace(m[1]), kind: 'village' };

  m = /^([A-Za-z][A-Za-z .'-]+?)\s+VILLAGE$/iu.exec(text);
  if (m?.[1]) {
    const candidate = titleCasePlace(m[1]);
    if (candidate.split(' ').length <= 4) return { name: candidate, kind: 'village' };
  }

  return null;
}

function matchOfficeSpec(rawLabel: string, kind: UnitHeader['kind']): OfficeSpec | null {
  const cleaned = words(rawLabel)
    .replace(/[:\-–—]+$/u, '')
    .replace(/\s*\([^)]*\)\s*/gu, ' ')
    .trim();
  if (cleaned === '' || NON_ELECTED_LABEL_RE.test(cleaned)) return null;
  const spec = TOWNSHIP_OFFICE_MAP.get(cleaned.toLowerCase());
  if (spec === undefined || !spec.allowedKinds.includes(kind)) return null;
  if (spec.officeTitle === 'Trustee' && kind === 'village') {
    return { officeTitle: 'Trustee', bodyName: 'Village Council', allowedKinds: ['village'] };
  }
  return spec;
}

function extractTermEnd(raw: string): string | null {
  // Ignore appointment/election/start dates (e.g. `Appt 03/2026`) so they are never misread as term ends.
  const withoutStartDates = raw.replace(
    /\b(?:appt(?:'?d)?|appointed|elected|sworn|since)\s+(?:on\s+)?(?:\d{1,2}\/\d{1,2}\/20\d\d|\d{1,2}\/20\d\d|20\d\d)\b/giu,
    ' ',
  );
  const slash =
    /(?:term\s+(?:ends?|ending|exp(?:ires?)?\.?)?\s*:?\s*)?(\d{1,2})\/(\d{1,2})\/(20\d\d)/iu.exec(
      withoutStartDates,
    );
  if (slash !== null) {
    const [, mo = '', day = '', yr = ''] = slash;
    const monthNum = Number(mo);
    const dayNum = Number(day);
    if (monthNum >= 1 && monthNum <= 12 && dayNum >= 1 && dayNum <= 31) {
      return `${yr}-${mo.padStart(2, '0')}-${day.padStart(2, '0')}`;
    }
  }
  const monthYear =
    /(?:term\s+(?:ends?|ending|exp(?:ires?)?\.?)?\s*:?\s*)?\b(0?[1-9]|1[0-2])\/(20\d\d)\b/iu.exec(
      withoutStartDates,
    );
  if (monthYear !== null) {
    const [, mo = '', yr = ''] = monthYear;
    return `${yr}-${mo.padStart(2, '0')}`;
  }
  const range = /\b20\d\d\s*[-–]\s*(20\d\d)\b/u.exec(withoutStartDates);
  if (range?.[1] !== undefined) return range[1];
  const explicit = /\bterm\s+(?:ends?|ending|exp(?:ires?)?\.?)\s*:?\s*(20\d\d)\b/iu.exec(
    withoutStartDates,
  );
  if (explicit?.[1] !== undefined) return explicit[1];
  return null;
}

function isExpiredTerm(termEnd: string | null, readOn: string): boolean {
  if (termEnd === null) return false;
  if (termEnd.length === 4) return termEnd < readOn.slice(0, 4);
  if (termEnd.length === 7) return termEnd < readOn.slice(0, 7);
  return termEnd < readOn;
}

function stripInlineContactAndMeta(raw: string): {
  readonly nameText: string;
  readonly party: string | null;
  readonly termEnd: string | null;
  readonly selection: 'elected' | 'appointed';
} {
  const partyMatch = /\(\s*([RD])\s*\)|\b(Republican|Democratic|Democrat)\b/iu.exec(raw);
  const party = normalizeParty(partyMatch?.[1] ?? partyMatch?.[2] ?? null);
  const termEnd = extractTermEnd(raw);
  const selection: 'elected' | 'appointed' = /\bappt(?:'?d)?\b|\bappointed\b/iu.test(raw)
    ? 'appointed'
    : 'elected';

  let cleaned = raw
    .replace(INLINE_CONTACT_RE, ' ')
    .replace(
      /\bterm\s+(?:ends?|ending|exp(?:ires?)?\.?)\s*:?\s*(?:\d{1,2}\/\d{1,2}\/20\d\d|\d{1,2}\/20\d\d|20\d\d)/giu,
      ' ',
    )
    .replace(/\b20\d\d\s*[-–]\s*20\d\d\b/gu, ' ')
    .replace(/\b\d{1,2}\/\d{1,2}\/20\d\d\b/gu, ' ')
    .replace(/\b(?:0?[1-9]|1[0-2])\/20\d\d\b/gu, ' ')
    .replace(/\bappt(?:'?d)?(?:\s+\d{1,2}\/\d{2,4})?\b|\bappointed\b/giu, ' ')
    .replace(/\(\s*[RDINPU]\s*\)/giu, ' ')
    .replace(/\b(?:Republican|Democratic|Democrat|Nonpartisan|NPA)\b/giu, ' ')
    .replace(/\b(?:cell|home|office|work|tel|phone|fax|email)\s*:?.*$/iu, ' ');

  cleaned = words(cleaned).replace(/^[-–—:•*,\s]+|[-–—:•*,\s]+$/gu, '');
  return { nameText: cleaned, party, termEnd, selection };
}

type ColumnBounds = {
  readonly unitMinX: number;
  readonly unitMaxX: number;
  readonly officeMinX: number;
  readonly officeMaxX: number;
  readonly nameMinX: number;
  readonly nameMaxX: number;
};

function detectTabularHeader(line: readonly PdfItem[]): ColumnBounds | null {
  const cells = [...line].sort((a, b) => a.x - b.x);
  let unitCell: PdfItem | undefined;
  let officeCell: PdfItem | undefined;
  let nameCell: PdfItem | undefined;
  const stops: number[] = [];

  for (const cell of cells) {
    const label = words(cell.str).toLowerCase();
    if (
      unitCell === undefined &&
      /^(?:township|municipality|local unit|unit|jurisdiction|city\/village\/township)$/iu.test(
        label,
      )
    ) {
      unitCell = cell;
    } else if (
      officeCell === undefined &&
      /^(?:office|title|position|role|board position)$/iu.test(label)
    ) {
      officeCell = cell;
    } else if (
      nameCell === undefined &&
      /^(?:name|official|officer|official name|incumbent|member)$/iu.test(label)
    ) {
      nameCell = cell;
    } else if (
      /^(?:address|mailing|street|city|zip|phone|telephone|fax|email|e-mail|website|contact|party|term)$/iu.test(
        label,
      )
    ) {
      stops.push(cell.x);
    }
  }

  if (unitCell === undefined || officeCell === undefined || nameCell === undefined) return null;
  const allX = [unitCell.x, officeCell.x, nameCell.x, ...stops].sort((a, b) => a - b);
  const nextStop = (x: number): number => {
    const found = allX.find((candidate) => candidate > x + 8);
    return found === undefined ? x + 180 : found - 4;
  };
  return {
    unitMinX: Math.max(0, unitCell.x - 10),
    unitMaxX: nextStop(unitCell.x),
    officeMinX: Math.max(0, officeCell.x - 10),
    officeMaxX: nextStop(officeCell.x),
    nameMinX: Math.max(0, nameCell.x - 10),
    nameMaxX: nextStop(nameCell.x),
  };
}

/**
 * Parses a Michigan county clerk local-officials directory PDF (supporting both
 * labeled per-municipality layouts and tabular township spreadsheets) into clean,
 * PII-free `DirectoryRow` records.
 */
export function parseMiCountyDirectoryPdf(
  pages: readonly (readonly PdfItem[])[],
  config: Pick<MiCountyDirectoryConfig, 'key' | 'county' | 'layout'>,
  source: { readonly sourceUrl: string; readonly readOn: string },
): DirectoryRead {
  const directory = config.key;
  if (!IsoDateSchema.safeParse(source.readOn).success || pages.length === 0) {
    return { kind: 'format', directory, url: source.sourceUrl };
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  let currentUnit: UnitHeader | null = null;
  let currentOffice: OfficeSpec | null = null;
  let columns: ColumnBounds | null = null;

  const pushCandidate = (
    unit: UnitHeader,
    spec: OfficeSpec,
    rawNameAndMeta: string,
    extraMeta = '',
  ) => {
    const combined = extraMeta ? `${rawNameAndMeta} ${extraMeta}` : rawNameAndMeta;
    const { nameText, party, termEnd, selection } = stripInlineContactAndMeta(combined);
    if (nameText === '') return;
    if (/^(?:vacant|open|none|n\/a|tbd|unfilled)$/iu.test(nameText)) {
      unread.push(`${unit.name} | ${spec.officeTitle} | ${nameText}`);
      return;
    }
    if (isExpiredTerm(termEnd, source.readOn)) return;

    const parts = nameText
      .split(/\s*(?:;|\/|&|\band\b)\s*/iu)
      .map((s) => words(s))
      .filter((s) => s !== '');

    for (const part of parts) {
      const holder = parseRosterPerson(part);
      if (holder === null) {
        unread.push(`${unit.name} | ${spec.officeTitle} | ${part}`);
        continue;
      }
      const key = `${unit.kind}|${unit.name.toLowerCase()}|${spec.officeTitle}|${holder.full.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const unitLabel =
        unit.kind === 'township'
          ? `${unit.name} Township`
          : unit.kind === 'city'
            ? `City of ${unit.name}`
            : `Village of ${unit.name}`;
      rows.push(
        directoryRow({
          directory,
          unit: { state: 'MI', name: unit.name, kind: unit.kind, county: config.county },
          officeTitle: spec.officeTitle,
          bodyName: spec.bodyName,
          holder,
          party,
          termEnd,
          selection,
          sourceUrl: source.sourceUrl,
          quote: words(
            `${unitLabel} | ${spec.officeTitle} | ${holder.full}${termEnd ? ` | term ending ${termEnd}` : ''}`,
          ),
          readOn: source.readOn,
        }),
      );
    }
  };

  for (const page of pages) {
    const lines = groupPdfLines(page, 2);
    for (const line of lines) {
      const fullLine = lineSlice(line, 0, 800);
      if (fullLine === '') continue;

      if (config.layout !== 'labeled') {
        const detected = detectTabularHeader(line);
        if (detected !== null) {
          columns = detected;
          continue;
        }
      }

      if (columns !== null) {
        const unitRaw = lineSlice(line, columns.unitMinX, columns.unitMaxX);
        const officeRaw = lineSlice(line, columns.officeMinX, columns.officeMaxX);
        const nameRaw = lineSlice(line, columns.nameMinX, columns.nameMaxX);

        if (unitRaw !== '') {
          const parsedUnit =
            parseUnitHeader(unitRaw) ??
            (/^[A-Za-z][A-Za-z .'-]{1,40}$/u.test(unitRaw) && !NON_UNIT_HEADING_RE.test(unitRaw)
              ? { name: titleCasePlace(unitRaw), kind: 'township' as const }
              : null);
          if (parsedUnit !== null) {
            currentUnit = parsedUnit;
            currentOffice = null;
          }
        }
        if (currentUnit !== null && officeRaw !== '') {
          currentOffice = matchOfficeSpec(officeRaw, currentUnit.kind);
        }
        if (currentUnit !== null && currentOffice !== null && nameRaw !== '') {
          const tailMeta = lineSlice(line, columns.nameMaxX + 1, 800);
          const safeMeta = extractTermEnd(tailMeta) ? tailMeta : '';
          pushCandidate(currentUnit, currentOffice, nameRaw, safeMeta);
          continue;
        }
      }

      // Labeled / per-municipality block parsing.
      const header = parseUnitHeader(fullLine);
      if (header !== null) {
        currentUnit = header;
        currentOffice = null;
        continue;
      }
      if (currentUnit === null) continue;

      // Match explicit `Label: Name` or `Label - Name` patterns.
      const labelMatch =
        /^((?:Township|City|Village)?\s*(?:Supervisor|Clerk|Treasurer|Trustees?|Mayor|President|Council\s*Members?|Councilperson|Councilmember|City\s+Council|City\s+Commissioners?|Commissioners?))\s*[:\-–—]\s*(.*)$/iu.exec(
          fullLine,
        );
      if (labelMatch !== null) {
        const spec = matchOfficeSpec(labelMatch[1] ?? '', currentUnit.kind);
        currentOffice = spec;
        const remainder = words(labelMatch[2] ?? '');
        if (spec !== null && remainder !== '') {
          pushCandidate(currentUnit, spec, remainder);
        }
        continue;
      }

      // Match two-column label + name layout (e.g., label on left, name to its right, contact far right).
      const leftLabel = lineSlice(line, 0, 175);
      const rightBody = lineSlice(line, 176, 460);
      if (leftLabel !== '' && rightBody !== '') {
        const spec = matchOfficeSpec(leftLabel, currentUnit.kind);
        if (spec !== null) {
          currentOffice = spec;
          pushCandidate(currentUnit, spec, rightBody);
          continue;
        }
      }

      // Reset office context on unrelated staff/department labels.
      if (/^[A-Za-z][A-Za-z /&.-]{2,35}:\s*/u.test(fullLine)) {
        currentOffice = null;
        continue;
      }

      // Continuation lines under multi-seat offices (Trustees / Council Members / Commissioners).
      if (
        currentOffice !== null &&
        (currentOffice.officeTitle === 'Trustee' ||
          currentOffice.officeTitle === 'Council Member' ||
          currentOffice.officeTitle === 'Commissioner')
      ) {
        const candidateSlice = lineSlice(line, 0, 420);
        const { nameText } = stripInlineContactAndMeta(candidateSlice);
        if (nameText !== '' && parseRosterPerson(nameText) !== null) {
          pushCandidate(currentUnit, currentOffice, candidateSlice);
        }
      }
    }
  }

  if (rows.length === 0) {
    return { kind: 'format', directory, url: source.sourceUrl };
  }
  rows.sort(
    (a, b) =>
      byteOrder(a.unit.kind ?? '', b.unit.kind ?? '') ||
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  const clean = cleanRows(rows);
  const safeUnread = withoutContact(unread);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, safeUnread.length),
    refused: [],
    failed: [],
    unreadLines: safeUnread,
  };
}

/** Streams one configured Michigan county directory PDF in memory and parses elected officers. */
export async function readMiCountyDirectory(
  ctx: RunContext,
  config: MiCountyDirectoryConfig,
): Promise<DirectoryRead> {
  const fetched = await streamPdfPages(ctx, {
    url: config.url,
    state: 'MI',
    maxBytes: config.maxBytes,
  });
  if (fetched.kind !== 'ok') {
    return readFailure(config.key, fetched.failure);
  }
  return parseMiCountyDirectoryPdf(fetched.pages, config, {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
  });
}

/** Reader tuples for wiring every Michigan county/GIS rebuild source into stage 9. */
export const MI_TOWNSHIP_REBUILD_READERS: readonly (readonly [
  MiTownshipRebuildSourceId,
  (ctx: RunContext) => Promise<DirectoryRead>,
])[] = [
  [SOURCE_IDS[0], readMiGisCountyCommissioners],
  ...MI_COUNTY_DIRECTORY_CONFIGS.map(
    (cfg) => [cfg.key, (ctx: RunContext) => readMiCountyDirectory(ctx, cfg)] as const,
  ),
];
