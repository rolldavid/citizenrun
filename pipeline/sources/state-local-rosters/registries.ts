// The rosters the data registers list: every `data/registries.yaml` entry that `provides: rosters`
// and every `roster` page of `data/crawl-registries/other-public.yaml`. Each is matched to the
// reader that reads it; one not read by another directory reader is read here. Today that is South
// Carolina's Special Purpose Districts Biennial Directory (the Secretary of State's PDF of every
// special purpose district by county, with each board's selection method and each member's term
// end and title). The Texas Comptroller's special-district database has its own reader, and the
// Maryland Manual's roster pages are read by the Maryland directory reader. An entry no reader
// reads is reported, never skipped silently. Each district's address and contact block is never
// read (D-084).
import { loadCrawlRegistries } from '../../crawl/registry-schema.ts';
import type { CrawlRegistries } from '../../crawl/registry-schema.ts';
import { loadRegistries } from '../../lib/data-files.ts';
import type { RegistryEntry } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import { MD_COUNTY_INDEX, MD_MANUAL, MD_MUNICIPAL_INDEX } from './md.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  isTermEndBeyondReaderFloor,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, SelectionMethod } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem, PdfItemsReader } from './va.ts';

export const SC_SPD_DIRECTORY_URL =
  'https://sos.sc.gov/sites/sos/files/Documents/Mail%20In%20Service/Municipalities/2024%20SPD%20Directory.pdf';

export const SC_SPD_DIRECTORY: DirectorySource = {
  key: 'sc-sos-spd-directory',
  state: 'SC',
  name: 'Special Purpose Districts Biennial Directory',
  publisher: 'South Carolina Secretary of State',
  url: SC_SPD_DIRECTORY_URL,
  hosts: ['sos.sc.gov'],
  form: 'pdf',
  cadence: 'on_publication',
  terms: {
    decision: 'allow',
    url: 'https://sos.sc.gov/privacy-policy',
    sentence:
      'A person or private entity shall not knowingly obtain or use personal information obtained from the South Carolina Secretary of State’s Office for commercial solicitation directed to any person in this state.',
    readOn: '2026-12-14',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'termEnd', 'selection'],
  notes:
    "Every special purpose district by county with its board's selection method and each member's term end and title; the contact block of each district is not read.",
};

/** Roster entries another directory reader reads, by URL, with that reader's directory key. */
export const READ_ELSEWHERE: Readonly<Record<string, string>> = {
  'https://spdpid.comptroller.texas.gov/': 'the Texas Comptroller special-district reader',
  [MD_COUNTY_INDEX]: MD_MANUAL.key,
  [MD_MUNICIPAL_INDEX]: MD_MANUAL.key,
};

/** Roster entries read here, by URL. */
export const READ_HERE: Readonly<Record<string, DirectorySource>> = {
  [SC_SPD_DIRECTORY_URL]: SC_SPD_DIRECTORY,
};

/** One roster a register lists. */
export type RosterEntry = {
  readonly state: string;
  readonly name: string;
  readonly url: string;
  readonly listedIn: 'registries.yaml' | 'other-public.yaml';
};

/** Every roster the registers list, in file order. */
export function rosterEntries(
  registries: readonly RegistryEntry[],
  crawl: CrawlRegistries,
): RosterEntry[] {
  const fromRegistries = registries
    .filter((entry) => entry.provides.includes('rosters'))
    .map((entry) => ({
      state: entry.state,
      name: entry.name,
      url: entry.url,
      listedIn: 'registries.yaml' as const,
    }));
  const fromOtherPublic = crawl.entries
    .filter(({ category }) => category === 'other_public')
    .flatMap(({ entry }) =>
      entry.pages
        .filter((page) => page.page_kind === 'roster')
        .map((page) => ({
          state: entry.state,
          name: entry.name,
          url: page.url,
          listedIn: 'other-public.yaml' as const,
        })),
    );
  return [...fromRegistries, ...fromOtherPublic];
}

/** Which reader reads each roster: here, another reader, or none (reported). */
export function planRosters(entries: readonly RosterEntry[]): {
  readonly here: readonly { readonly entry: RosterEntry; readonly source: DirectorySource }[];
  readonly elsewhere: readonly { readonly entry: RosterEntry; readonly reader: string }[];
  readonly noReader: readonly RosterEntry[];
} {
  const here: { entry: RosterEntry; source: DirectorySource }[] = [];
  const elsewhere: { entry: RosterEntry; reader: string }[] = [];
  const noReader: RosterEntry[] = [];
  for (const entry of entries) {
    const source = READ_HERE[entry.url];
    const reader = READ_ELSEWHERE[entry.url];
    if (source !== undefined) here.push({ entry, source });
    else if (reader !== undefined) elsewhere.push({ entry, reader });
    else noReader.push(entry);
  }
  return { here, elsewhere, noReader };
}

const SAME_LINE = 3;
/** Page furniture: the page number below this baseline. */
const FOOTER_Y = 40;
const PAGE_HEADING = 'Special Purpose Districts by County';
/** County and district headings start left of every other line (the contact lines included). */
const HEADING_X_MAX = 70;
const DISTRICT = /^(.+), SPD # (\d+)$/u;
const COUNTY = /^(.+) County$/u;
const TERM = /^(\d{2})\/(\d{2})\/(\d{4})$/u;

/** The items of a page as lines, top first, each line left to right. */
function linesOf(items: readonly PdfItem[]): PdfItem[][] {
  const lines: PdfItem[][] = [];
  for (const item of [...items].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const line = lines.find((l) => Math.abs((l[0]?.y ?? 0) - item.y) <= SAME_LINE);
    if (line === undefined) lines.push([item]);
    else line.push(item);
  }
  return lines.map((line) => line.sort((a, b) => a.x - b.x));
}

/** The method as written, read as elected or appointed only when it says so plainly. */
export function selectionOf(method: string): SelectionMethod | null {
  if (/^Appointed\b/iu.test(method)) return 'appointed';
  if (/^(?:Elected by Residents|General Election)$/iu.test(method)) return 'elected';
  return null;
}

function termEndOf(value: string): string | null {
  const match = TERM.exec(value);
  if (match === null) return null;
  const [, month = '', day = '', year = ''] = match;
  const iso = `${year}-${month}-${day}`;
  const parsed = new Date(`${iso}T00:00:00.000Z`);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== iso ? null : iso;
}

type Columns = { readonly term: number; readonly title: number };

/** The printed board member counts accepted as verified SC SPD board sizes (never even counts). */
export const SC_SPD_VERIFIED_BOARD_SIZES: ReadonlySet<number> = new Set([3, 5, 7, 9]);

export type ScSpdDistrictSummary = {
  readonly county: string | null;
  readonly name: string;
  readonly heading: string;
  readonly spdNumber: string;
  readonly selectionMethodRaw: string;
  readonly selection: SelectionMethod | null;
  readonly memberCount: number;
  readonly verifiedBoardSize: number | null;
};

/**
 * Maps South Carolina Secretary of State SPD Directory district names onto canonical Census unit
 * spellings so elected boards with alternate punctuation or suffix wording resolve cleanly.
 */
export const SC_SPD_NAME_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  'hilton head no. 1 public service district': 'Hilton Head Public Service District 1',
  'hilton head public service district no. 1': 'Hilton Head Public Service District 1',
  'st. andrew public service district': 'St. Andrews Public Service District',
  "st. andrew's parish parks and playground commission":
    "St. Andrew's Parish Parks and Playground Commission",
  'dalzell rural community water district': 'Dalzell Water District',
  'bethlehem - roanoke rural community water district':
    'Bethlehem-Roanoke Rural Community Water District',
  'santuck-carlisle fire district': 'Santuck Fire District',
  'piedmont public service district': 'Piedmont Public Service District',
  'piedmont public service area commission': 'Piedmont Public Service District',
  'homeland park water and sewer public service district': 'Homeland Park Water and Sewer District',
  'gowensville fire department': 'Gowensville Fire District',
  'lake cunningham fire department': 'Lake Cunningham Fire District',
  'parker sewer and fire sub-district': 'Parker Sewer and Fire Subdistrict',
  'cherokee springs fire district': 'Cherokee Springs Fire District Board of Fire Control',
  'hilltop fire district commission': 'Hilltop Area Fire District',
  'spartanburg metropolitan subdistrict b water, sewer, fire and rescue district':
    'Metropolitan Subdistrict B Water and Sewer',
});

/** Normalizes an SC SPD Directory district name using verified alternate-spelling mappings. */
export function normalizeScSpdDistrictName(raw: string): string {
  const cleaned = words(raw);
  const aliased = SC_SPD_NAME_ALIASES[cleaned.toLowerCase()];
  return aliased ?? cleaned;
}

/**
 * The directory's pages: one row per active board member of an elected special purpose district,
 * under the district and county headings that precede it, plus one summary per district carrying
 * its `Selection Method:` and verified odd board size (3, 5, 7, or 9) when elected. Appointed
 * boards and members whose printed term has already ended before `source.readOn` are omitted from
 * emitted rows while still counted in `districts`. The member table runs from its
 * `Board Member | Term | Title` heading to the district's address and contact block, which is
 * skipped whole.
 */
export function parseScSpdDistricts(
  pages: readonly (readonly PdfItem[])[],
  source: {
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly includeAppointedAndExpired?: boolean;
  },
): { rows: DirectoryRow[]; unread: string[]; districts: ScSpdDistrictSummary[] } {
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const districts: ScSpdDistrictSummary[] = [];
  let county: string | null = null;
  let district: { name: string; heading: string; spdNumber: string } | null = null;
  let method = '';
  let columns: Columns | null = null;
  type PendingMember = {
    readonly holder: NonNullable<ReturnType<typeof holderName>>;
    readonly name: string;
    readonly term: string;
    readonly role: string;
  };
  let pending: PendingMember[] = [];
  let districtUnreadCount = 0;

  const flushDistrict = (): void => {
    if (district === null) return;
    const selection = selectionOf(method);
    const memberCount = pending.length + districtUnreadCount;
    const verifiedBoardSize =
      selection === 'elected' &&
      districtUnreadCount === 0 &&
      SC_SPD_VERIFIED_BOARD_SIZES.has(memberCount)
        ? memberCount
        : null;
    const canonicalName = normalizeScSpdDistrictName(district.name);
    districts.push({
      county,
      name: district.name,
      heading: district.heading,
      spdNumber: district.spdNumber,
      selectionMethodRaw: method,
      selection,
      memberCount,
      verifiedBoardSize,
    });
    const includeAll = source.includeAppointedAndExpired === true;
    if (!includeAll && selection !== 'elected') {
      pending = [];
      districtUnreadCount = 0;
      return;
    }
    for (const member of pending) {
      const termEnd = termEndOf(member.term);
      if (!includeAll && isTermEndBeyondReaderFloor(termEnd, source.readOn)) {
        continue;
      }
      rows.push(
        directoryRow({
          directory: SC_SPD_DIRECTORY.key,
          unit: { state: 'SC', name: canonicalName, kind: 'special_district', county },
          officeTitle: 'Board of Directors',
          bodyName: 'Board of Directors',
          holder: member.holder,
          role: member.role === '' ? null : member.role,
          termEnd,
          bodySize: verifiedBoardSize,
          selection,
          sourceUrl: source.sourceUrl,
          quote: words(
            `${district.heading} | Selection Method: ${method} | ${member.name} | ${member.term} | ${member.role}`,
          ),
          readOn: source.readOn,
        }),
      );
    }
    pending = [];
    districtUnreadCount = 0;
  };

  for (const page of pages) {
    for (const line of linesOf(page)) {
      const texts = line.map((item) => item.str);
      const first = texts[0] ?? '';
      if ((line[0]?.y ?? 0) < FOOTER_Y || first === PAGE_HEADING) continue;
      const heading = texts.length === 1 && (line[0]?.x ?? 0) < HEADING_X_MAX;
      const districtMatch = heading ? DISTRICT.exec(first) : null;
      if (districtMatch !== null) {
        flushDistrict();
        district = {
          name: words(districtMatch[1] ?? ''),
          heading: first,
          spdNumber: districtMatch[2] ?? '',
        };
        method = '';
        columns = null;
        continue;
      }
      const countyMatch = heading ? COUNTY.exec(first) : null;
      if (countyMatch !== null) {
        flushDistrict();
        county = words(countyMatch[1] ?? '');
        district = null;
        columns = null;
        continue;
      }
      if (first === 'Address and Contact Information:') {
        flushDistrict();
        columns = null;
        district = null;
        continue;
      }
      if (district === null) continue;
      if (first === 'Board of Directors:' || first === 'Selection Method:') {
        const at = texts.indexOf('Selection Method:');
        method = words(texts.slice(at + 1).join(' '));
        continue;
      }
      if (first === 'Board Member' && texts.includes('Term') && texts.includes('Title')) {
        const term = line.find((item) => item.str === 'Term');
        const title = line.find((item) => item.str === 'Title');
        columns =
          term === undefined || title === undefined ? null : { term: term.x, title: title.x };
        continue;
      }
      if (columns === null) continue;
      const cols = columns;
      const name = words(
        line
          .filter((item) => item.x < cols.term - 10)
          .map((item) => item.str)
          .join(' '),
      );
      const term = words(
        line
          .filter((item) => item.x >= cols.term - 10 && item.x < cols.title - 10)
          .map((item) => item.str)
          .join(' '),
      );
      const role = words(
        line
          .filter((item) => item.x >= cols.title - 10)
          .map((item) => item.str)
          .join(' '),
      );
      const holder = holderName(name);
      if (holder === null) {
        districtUnreadCount += 1;
        unread.push(`${district.heading}: ${words(texts.join(' '))}`);
        continue;
      }
      pending.push({ holder, name, term, role });
    }
  }
  flushDistrict();
  return { rows, unread, districts };
}

/**
 * The directory's pages: one row per board member, under the district and county headings that
 * precede it. The member table runs from its `Board Member | Term | Title` heading to the
 * district's address and contact block, which is skipped whole.
 */
export function parseScSpdDirectory(
  pages: readonly (readonly PdfItem[])[],
  source: {
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly includeAppointedAndExpired?: boolean;
  },
): { rows: DirectoryRow[]; unread: string[] } {
  const { rows, unread } = parseScSpdDistricts(pages, source);
  return { rows, unread };
}

const PDF_MAX_BYTES = 40_000_000;

/** Reads the directory PDF through the fetcher. */
export async function readScSpdDirectory(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const key = SC_SPD_DIRECTORY.key;
  const file = await fetchBody(ctx, SC_SPD_DIRECTORY_URL, {
    class: 'adapter',
    maxBytes: PDF_MAX_BYTES,
    state: 'SC',
  });
  if (file.kind !== 'ok') return readFailure(key, file);
  let pages: PdfItem[][];
  try {
    pages = await (deps.pdfItems ?? pdfItems)(file.bytes);
  } catch {
    return { kind: 'fetch_error', directory: key, url: SC_SPD_DIRECTORY_URL };
  }
  const parsed = parseScSpdDirectory(pages, { sourceUrl: file.finalUrl, readOn: ctx.today });
  if (parsed.rows.length === 0) return { kind: 'not_found', directory: key, url: file.finalUrl };
  const clean = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory: key,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}

/** The readers of the rosters read here, by directory key. */
const READERS: Readonly<
  Record<
    string,
    (ctx: RunContext, deps: { readonly pdfItems?: PdfItemsReader }) => Promise<DirectoryRead>
  >
> = {
  [SC_SPD_DIRECTORY.key]: readScSpdDirectory,
};

/**
 * Reads every register roster of the states in scope that is read here, and reports those another
 * reader reads and those no reader reads.
 */
export async function readRegistryRosters(
  ctx: RunContext,
  opts: {
    readonly states: readonly string[] | 'all';
    readonly skip?: ReadonlySet<string>;
    readonly registries?: readonly RegistryEntry[];
    readonly crawl?: CrawlRegistries;
    readonly pdfItems?: PdfItemsReader;
  },
): Promise<{
  readonly reads: readonly DirectoryRead[];
  readonly elsewhere: readonly { readonly entry: RosterEntry; readonly reader: string }[];
  readonly noReader: readonly RosterEntry[];
}> {
  const entries = rosterEntries(
    opts.registries ?? (await loadRegistries()),
    opts.crawl ?? (await loadCrawlRegistries()),
  ).filter((entry) => opts.states === 'all' || opts.states.includes(entry.state));
  const plan = planRosters(entries);
  const reads: DirectoryRead[] = [];
  const done = new Set<string>();
  for (const { source } of plan.here) {
    const read = READERS[source.key];
    if (read === undefined || done.has(source.key) || opts.skip?.has(source.key)) continue;
    done.add(source.key);
    reads.push(await read(ctx, opts.pdfItems === undefined ? {} : { pdfItems: opts.pdfItems }));
  }
  return { reads, elsewhere: plan.elsewhere, noReader: plan.noReader };
}
