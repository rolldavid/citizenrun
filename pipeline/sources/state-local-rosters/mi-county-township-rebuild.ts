// Michigan public county directory and state GIS readers rebuilding local township,
// municipal, and county commissioner rosters from official county clerk publications
// and Michigan Open Data without logins or CAPTCHAs.
//
// Every PDF and JSON response is streamed in memory (`transientStream: true`) and all
// street addresses, mailing boxes, phone numbers, and email addresses are stripped at
// parse time so no personal contact data is cached or retained.
import type { BJurisdiction } from '@citizenrun/shared';
import { z } from 'zod';
import type { CountyLocalDirectoryEntry } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import { finalizeDirectoryRead } from './batch23-shared.ts';
import {
  countyLocalDirectories,
  extractPdfTextLines,
  parseCountyLocalDirectory,
  readCountyLocalDirectory,
} from './county-local-directories.ts';
import { parseMiMenomineeBookPages } from './mi-wi-county-books.ts';
import {
  byteOrder,
  groupPdfLines,
  parseRosterPerson,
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
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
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
    url: 'https://www.co.marquette.mi.us/county_government/county_directory/2026Directory.pdf?t=20260511110545727',
    hosts: ['www.co.marquette.mi.us'],
    maxBytes: 8_000_000,
    layout: 'auto',
    notes:
      'Streams the 2026 Marquette County Directory PDF in memory via the shared table-driven county local directory reader to extract sitting township and city elected officers across 19 Marquette County townships and cities while stripping contact PII.',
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

// --- Table-Driven Michigan County Directory Profiles & Parser ---

const MI_COUNTY_GEOID: Readonly<Record<string, string>> = {
  Alcona: '26001',
  Barry: '26015',
  Benzie: '26019',
  Cass: '26027',
  Eaton: '26045',
  Gratiot: '26057',
  Lenawee: '26091',
  Manistee: '26101',
  Marquette: '26103',
  Menominee: '26109',
  Newaygo: '26123',
  Oakland: '26125',
  Oceana: '26127',
  Roscommon: '26143',
  Shiawassee: '26155',
  Tuscola: '26157',
  Wexford: '26165',
};

const MI_DEFAULT_SKIP_WORDS: readonly string[] = [
  'federal',
  'state',
  'congress',
  'state senate',
  'state representative',
  'circuit court',
  'district court',
  'probate court',
  'judge',
  'assessor',
  'appointed',
  'planning commission',
  'zoning',
  'board of review',
  'superintendent',
  'general manager',
  'library board',
  'advisory',
];

/**
 * Resolves the verified `data/county-local-directories.yaml` profile for a Michigan county key,
 * falling back to a table-driven default profile when a county is not yet registered in the YAML.
 */
export function miCountyDirectoryProfile(
  config: Pick<MiCountyDirectoryConfig, 'key' | 'county' | 'layout'> & {
    readonly publisher?: string;
    readonly url?: string;
    readonly maxBytes?: number;
  },
): CountyLocalDirectoryEntry {
  const registered = countyLocalDirectories('MI').find((entry) => entry.directory === config.key);
  if (registered !== undefined) return registered;

  const fallbackUrl =
    config.url ??
    MI_COUNTY_DIRECTORY_CONFIGS.find((c) => c.key === config.key)?.url ??
    'https://www.michigan.gov/';
  const fallbackPublisher =
    config.publisher ??
    MI_COUNTY_DIRECTORY_CONFIGS.find((c) => c.key === config.key)?.publisher ??
    `${config.county} County Clerk`;
  const shape =
    config.layout === 'tabular' ? 'table' : config.layout === 'labeled' ? 'block' : 'inline';

  return {
    directory: config.key,
    state: 'MI',
    county: config.county,
    county_geoid: MI_COUNTY_GEOID[config.county] ?? '26000',
    publisher: fallbackPublisher,
    landing_url: fallbackUrl,
    edition_link: {
      href_pattern: null,
      text_pattern: null,
      direct_url: fallbackUrl,
      pick: 'direct',
    },
    format: 'pdf',
    shape,
    voter_report_kind: null,
    term_date_order: 'same_line',
    term_end_day: null,
    skip_words: [...MI_DEFAULT_SKIP_WORDS],
    expected_refresh_by: '2027-01-31',
    turnover_hold_on: null,
    edition_date: null,
    last_election_date: '2024-11-05',
    effective_from: null,
    expected_kinds: ['township', 'city', 'village'],
    county_board: null,
    column_split: false,
    title_after_name: false,
    name_order: 'first_last',
    max_bytes: config.maxBytes ?? null,
    notes: null,
  };
}

/**
 * Parses a Michigan county clerk local-officials directory PDF through the shared table-driven
 * county directory reader (with two-column splitting, tabular column preservation, Census place
 * refusal, statutory board-size limits, `MM/YYYY` expiration, and pre-election edition checks).
 */
export function parseMiCountyDirectoryPdf(
  pages: readonly (readonly PdfItem[])[],
  config: Pick<MiCountyDirectoryConfig, 'key' | 'county' | 'layout'>,
  source: { readonly sourceUrl: string; readonly readOn: string },
  options: {
    readonly units?: readonly BJurisdiction[];
    readonly seatLimits?: ReadonlyMap<string, number>;
  } = {},
): DirectoryRead {
  const directory = config.key;
  if (!IsoDateSchema.safeParse(source.readOn).success || pages.length === 0) {
    return { kind: 'format', directory, url: source.sourceUrl };
  }

  const profile = miCountyDirectoryProfile(config);
  const groupedPages = pages.map((page) => groupPdfLines(page, 2));
  if (profile.shape === 'mi_wi_county_book' && profile.directory === 'mi-menominee-directory') {
    const parsedBook = parseMiMenomineeBookPages(
      groupedPages,
      profile,
      source.sourceUrl,
      source.readOn,
    );
    if (parsedBook.rows.length === 0) {
      return { kind: 'format', directory, url: source.sourceUrl };
    }
    const sortedBookRows = [...parsedBook.rows].sort(
      (a, b) =>
        byteOrder(a.unit.kind ?? '', b.unit.kind ?? '') ||
        byteOrder(a.unit.name, b.unit.name) ||
        byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
        byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
    );
    return finalizeDirectoryRead(
      directory,
      source.sourceUrl,
      sortedBookRows,
      1,
      parsedBook.unreadLines,
    );
  }
  const lines = extractPdfTextLines(groupedPages, profile.column_split, profile.shape === 'table');
  const dropOverSeatBodiesOnly = config.key === 'mi-barry-directory';
  const parsed = parseCountyLocalDirectory({
    entry: profile,
    lines,
    sourceUrl: source.sourceUrl,
    readOn: source.readOn,
    ...(options.units !== undefined ? { units: options.units } : {}),
    ...(options.seatLimits !== undefined ? { seatLimits: options.seatLimits } : {}),
    ...(dropOverSeatBodiesOnly ? { dropOverSeatBodiesOnly: true } : {}),
  });

  if (parsed.diagnostics.guardFailed || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: source.sourceUrl };
  }

  const sortedRows = [...parsed.rows].sort(
    (a, b) =>
      byteOrder(a.unit.kind ?? '', b.unit.kind ?? '') ||
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );

  return finalizeDirectoryRead(directory, source.sourceUrl, sortedRows, 1, parsed.unreadLines);
}

/** Streams one configured Michigan county directory PDF via the shared table-driven reader. */
export async function readMiCountyDirectory(
  ctx: RunContext,
  config: MiCountyDirectoryConfig,
  units?: readonly BJurisdiction[],
): Promise<DirectoryRead> {
  const profile = miCountyDirectoryProfile(config);
  const dropOverSeatBodiesOnly = config.key === 'mi-barry-directory';
  return readCountyLocalDirectory(ctx, profile, {
    ...(units !== undefined ? { units } : {}),
    ...(dropOverSeatBodiesOnly ? { dropOverSeatBodiesOnly: true } : {}),
  });
}

/** Reader tuples for wiring every Michigan county/GIS rebuild source into stage 9. */
export const MI_TOWNSHIP_REBUILD_READERS: readonly (readonly [
  MiTownshipRebuildSourceId,
  (ctx: RunContext, browser?: unknown, units?: readonly BJurisdiction[]) => Promise<DirectoryRead>,
])[] = [
  [SOURCE_IDS[0], readMiGisCountyCommissioners],
  ...MI_COUNTY_DIRECTORY_CONFIGS.map(
    (cfg) =>
      [
        cfg.key,
        (ctx: RunContext, _browser?: unknown, units?: readonly BJurisdiction[]) =>
          readMiCountyDirectory(ctx, cfg, units),
      ] as const,
  ),
];
