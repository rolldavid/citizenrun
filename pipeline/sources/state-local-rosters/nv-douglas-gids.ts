// Douglas County, Nevada General Improvement District (GID) and sanitation/sewer/pool district
// boards of trustees from official Douglas County Election Office records and Kingsbury GID's
// official board roster:
//
// 1. `nv-douglas-unopposed-2026`: Douglas County 2026 Candidate Watch (Non-Judicial, March 13,
//    2026) paired with the official 2026 County Offices Up for Election table. Under NRS
//    318.09523, when no more candidates filed than seats are up for a GID board, those filers are
//    declared elected without appearing on the November ballot for terms beginning January 4, 2027.
//    Streams the PDF in memory and reads ONLY the left-hand candidate name column (`x < 200`),
//    strictly dropping phone numbers, email addresses, and websites at parse. Never reads Round
//    Hill GID's own page or retains private contact details.
// 2. `nv-douglas-oath-and-canvass`: Douglas County's January 2025 official swearing-in list
//    (four-year terms 2025-01-06 through 2029-01-01) combined with the certified November 3, 2026
//    General Election Canvass Abstract for the four contested GID boards (terms starting
//    2027-01-04). Settles Kingsbury GID against its official board roster page (`kgid.org/board-
//    members`, contact column dropped) before seating 2025 oath holders so departed trustees are
//    never seated. Explicitly holds all 2025 oath names for Elk Point Sanitation District, Skyland
//    GID, and Logan Creek Estates GID because those 2025 lists mix two-year terms ending January 4,
//    2027.
// 3. `nv-douglas-oath-2027`: Daily reader hook watching Douglas County's Oath of Office page and
//    county news index for the January 4, 2027 swearing-in list to confirm the unopposed-elected
//    trustees once posted. Returns cleanly with zero rows before publication.
import { load } from 'cheerio';
import { getDocumentProxy } from 'unpdf';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  DirectoryUnit,
  HolderName,
} from './types.ts';

export const SOURCE_IDS = [
  'nv-douglas-unopposed-2026',
  'nv-douglas-oath-and-canvass',
  'nv-douglas-oath-2027',
] as const;

export type NvDouglasGidSourceId = (typeof SOURCE_IDS)[number];

export const DOUGLAS_FILING_WATCH_2026_URL =
  'https://cdnsm5-hosted.civiclive.com/UserFiles/Servers/Server_18102038/File/031326%20Douglas%20County%20Election%20Watch-Non%20Judicial-Web.pdf';
export const DOUGLAS_OFFICES_UP_2026_URL =
  'https://cltr.douglascountynv.gov/elections/2026-election-information/2026-county-offices-up-for-election';
export const DOUGLAS_OATH_2025_URL =
  'https://www.douglascountynv.gov/news/recent-news/2025_douglas_county_official_swearing-_in_ceremony';
export const DOUGLAS_CANVASS_2026_URL =
  'https://cltr.douglascountynv.gov/UserFiles/Servers/Server_18102038/File/Elections/2026/26%20General%20Results/GE26%20Canvass%20Final%20Documents.pdf';
export const DOUGLAS_OATH_OF_OFFICE_URL =
  'https://cltr.douglascountynv.gov/elections/oath_of_office';
export const DOUGLAS_NEWS_URL = 'https://www.douglascountynv.gov/news';
export const KINGSBURY_BOARD_URL = 'https://www.kgid.org/board-members';

const DOUGLAS_TERM_START_2025 = '2025-01-06';
const DOUGLAS_TERM_END_2025 = '2029-01-01';
const DOUGLAS_TERM_START_2027 = '2027-01-04';
const DOUGLAS_TERM_END_2027_FOUR_YEAR = '2031-01-06';

const MAX_HTML_BYTES = 2_000_000;
const MAX_PDF_BYTES = 12_000_000;
const NAME_COLUMN_MAX_X = 200;
const SAME_LINE_Y_TOLERANCE = 2.5;

const IsoDateSchema = z.iso.date();

export const NV_DOUGLAS_UNOPPOSED_2026: DirectorySource = {
  key: 'nv-douglas-unopposed-2026',
  state: 'NV',
  name: 'Douglas County 2026 Candidate Watch (Unopposed-Elected GID Trustees)',
  publisher: 'Douglas County Clerk-Treasurer Elections Office',
  url: DOUGLAS_FILING_WATCH_2026_URL,
  hosts: ['cdnsm5-hosted.civiclive.com', 'cltr.douglascountynv.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-26',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'termStart', 'termEnd', 'termYears', 'selection'],
  notes:
    'Streams the March 13, 2026 Douglas County non-judicial filing list PDF and the 2026 offices-up table in memory; reads only the candidate name column (dropping all phone/email columns) and emits NRS 318.09523 unopposed-elected GID trustees for terms starting January 4, 2027.',
};

export const NV_DOUGLAS_OATH_AND_CANVASS: DirectorySource = {
  key: 'nv-douglas-oath-and-canvass',
  state: 'NV',
  name: 'Douglas County GID Swearing-In List (2025) and Certified Canvass (2026)',
  publisher: 'Douglas County, Nevada',
  url: DOUGLAS_OATH_2025_URL,
  hosts: ['www.douglascountynv.gov', 'cltr.douglascountynv.gov', 'www.kgid.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-26',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'termStart', 'termEnd', 'termYears', 'selection'],
  notes:
    'Combines the January 2025 Douglas County swearing-in list (settling Kingsbury GID from kgid.org/board-members and holding Elk Point, Skyland, and Logan Creek 2025 terms) with certified November 2026 canvass winners for contested GID boards; all contact fields are stripped in memory.',
};

export const NV_DOUGLAS_OATH_2027: DirectorySource = {
  key: 'nv-douglas-oath-2027',
  state: 'NV',
  name: 'Douglas County 2027 Oath of Office Swearing-In Roster',
  publisher: 'Douglas County Clerk-Treasurer Elections Office',
  url: DOUGLAS_OATH_OF_OFFICE_URL,
  hosts: ['cltr.douglascountynv.gov', 'www.douglascountynv.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-26',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'termStart', 'selection'],
  notes:
    'Watches the Douglas County Oath of Office page and recent news index for the January 4, 2027 swearing-in roster to confirm the 2026 unopposed-elected GID trustees; returns cleanly with zero rows until the 2027 list is posted.',
};

export const NV_DOUGLAS_GID_SOURCES: readonly DirectorySource[] = [
  NV_DOUGLAS_UNOPPOSED_2026,
  NV_DOUGLAS_OATH_AND_CANVASS,
  NV_DOUGLAS_OATH_2027,
];

/** Canonical Census unit names for the 19 Douglas County modeled GID / sanitation / sewer / pool districts. */
export const DOUGLAS_MODELED_GIDS: Readonly<Record<string, string>> = {
  'cave rock gid': 'Cave Rock Estates General Improvement District',
  'cave rock estates gid': 'Cave Rock Estates General Improvement District',
  'cave rock estates general improvement district':
    'Cave Rock Estates General Improvement District',
  'east fork swimming pool': 'East Fork Swimming Pool District',
  'east fork swimming pool district': 'East Fork Swimming Pool District',
  'elk point sanitation district': 'Elk Point Sanitation District',
  'gardnerville ranchos gid': 'Gardnerville Ranchos General Improvement District',
  'gardnerville ranchos general improvement district':
    'Gardnerville Ranchos General Improvement District',
  'indian hills gid': 'Indian Hills General Improvement District',
  'indian hills general improvement district': 'Indian Hills General Improvement District',
  'kingsbury gid': 'Kingsbury General Improvement District',
  'kingsbury general improvement district': 'Kingsbury General Improvement District',
  'lakeridge gid': 'Lakeridge General Improvement District',
  'lakeridge general improvement district': 'Lakeridge General Improvement District',
  'logan creek gid': 'Logan Creek Estates General Improvement District',
  'logan creek estates gid': 'Logan Creek Estates General Improvement District',
  'logan creek estates general improvement district':
    'Logan Creek Estates General Improvement District',
  'marla bay gid': 'Marla Bay General Improvement District',
  'marla bay general improvement district': 'Marla Bay General Improvement District',
  'minden-gardnerville sanitation district': 'Minden-Gardnerville Sanitation District',
  'minden gardnerville sanitation district': 'Minden-Gardnerville Sanitation District',
  'oliver park gid': 'Oliver Park General Improvement District',
  'oliver park general improvement district': 'Oliver Park General Improvement District',
  'round hill gid': 'Round Hill General Improvement District',
  'round hill general improvement district': 'Round Hill General Improvement District',
  'sierra estates gid': 'Sierra Estates General Improvement District',
  'sierra estates general improvement district': 'Sierra Estates General Improvement District',
  'skyland gid': 'Skyland General Improvement District',
  'skyland general improvement district': 'Skyland General Improvement District',
  'tahoe douglas sewer district': 'Tahoe Douglas Sewer District',
  'tahoe-douglas sewer district': 'Tahoe Douglas Sewer District',
  'tahoe-douglas district': 'Tahoe Douglas Sewer District',
  'tahoe douglas district': 'Tahoe Douglas Sewer District',
  'topaz ranch estates gid': 'Topaz Ranch Estates General Improvement District',
  'topaz ranch estates general improvement district':
    'Topaz Ranch Estates General Improvement District',
  'zephyr cove gid': 'Zephyr Cove General Improvement District',
  'zephyr cove general improvement district': 'Zephyr Cove General Improvement District',
  'zephyr heights gid': 'Zephyr Heights General Improvement District',
  'zephyr heights general improvement district': 'Zephyr Heights General Improvement District',
  'zephyr knolls gid': 'Zephyr Knolls General Improvement District',
  'zephyr knolls general improvement district': 'Zephyr Knolls General Improvement District',
};

/**
 * Districts whose January 2025 swearing-in list mixes two-year terms expiring January 4, 2027
 * without stating which trustees hold two-year vs. four-year terms (12 names total: Elk Point 5,
 * Skyland 5, Logan Creek 2). Never loaded from the 2025 swearing-in page.
 */
export const DOUGLAS_2025_HELD_GIDS: ReadonlySet<string> = new Set([
  'Elk Point Sanitation District',
  'Skyland General Improvement District',
  'Logan Creek Estates General Improvement District',
]);

/** Canonical Douglas County GID name for a heading or label, or null for non-modeled bodies. */
export function canonicalDouglasGidName(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s*\([^)]*\)\s*$/u, '')
    .replace(/\s+board\s+of\s+trustees$/iu, '')
    .trim()
    .toLowerCase();
  return DOUGLAS_MODELED_GIDS[cleaned] ?? null;
}

function douglasGidUnit(canonicalName: string): DirectoryUnit {
  return {
    state: 'NV',
    name: canonicalName,
    kind: 'special_district',
    county: 'Douglas',
  };
}

/** Converts Douglas County `"Last, First Middle"` / `"Last, Jr., First"` ballot names to First Last. */
export function flipDouglasLastFirst(raw: string): string {
  const cleaned = words(raw).replace(/[“”]/gu, '"').replace(/[‘’]/gu, "'").trim();
  const parts = cleaned
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 2) {
    const [last, first] = parts;
    if (last !== undefined && first !== undefined) {
      return words(`${first} ${last}`);
    }
  }
  if (parts.length === 3) {
    const [last, mid, first] = parts;
    if (
      last !== undefined &&
      mid !== undefined &&
      first !== undefined &&
      /^(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(mid)
    ) {
      return words(`${first} ${last}, ${mid}`);
    }
  }
  return cleaned;
}

function normalizeNameKey(name: string): string {
  return words(name)
    .toLowerCase()
    .replace(/["'“”‘’.,-]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

export type PdfGlyphItem = {
  readonly str: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
};

async function extractPdfPageGlyphs(
  raw: Uint8Array,
): Promise<readonly (readonly PdfGlyphItem[])[] | null> {
  if (raw.length < 5 || raw[0] !== 0x25 || raw[1] !== 0x50 || raw[2] !== 0x44 || raw[3] !== 0x46) {
    return null;
  }
  let doc: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    doc = await getDocumentProxy(new Uint8Array(raw), { verbosity: 0 });
  } catch {
    return null;
  }
  const pages: PdfGlyphItem[][] = [];
  for (let p = 1; p <= doc.numPages; p += 1) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const items: PdfGlyphItem[] = [];
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const str = words(item.str);
      if (str === '') continue;
      const transform = item.transform as readonly number[];
      items.push({
        str,
        x: transform[4] ?? 0,
        y: transform[5] ?? 0,
        width: item.width,
      });
    }
    pages.push(items);
  }
  return pages;
}

type GlyphLine = {
  readonly y: number;
  readonly items: readonly PdfGlyphItem[];
};

function groupGlyphLines(items: readonly PdfGlyphItem[]): readonly GlyphLine[] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: { y: number; items: PdfGlyphItem[] }[] = [];
  for (const item of sorted) {
    const prev = lines[lines.length - 1];
    if (prev !== undefined && Math.abs(prev.y - item.y) <= SAME_LINE_Y_TOLERANCE) {
      prev.items.push(item);
    } else {
      lines.push({ y: item.y, items: [item] });
    }
  }
  return lines.map((line) => ({
    y: line.y,
    items: [...line.items].sort((a, b) => a.x - b.x),
  }));
}

// ---------------------------------------------------------------------------------------------
// 1. 2026 County Offices Up for Election table + March 13, 2026 Unopposed Filing List

export type DouglasOfficeSeatsUp = {
  readonly seatsUp: number;
  readonly fourYearSeats: number;
  readonly twoYearSeats: number;
  readonly hasTwoYearSeat: boolean;
};

/**
 * Parses Douglas County's 2026 County Offices Up for Election HTML page, counting seats up and
 * term lengths for each modeled General Improvement District.
 */
export function parseDouglas2026OfficesUp(
  html: string,
): ReadonlyMap<string, DouglasOfficeSeatsUp> | null {
  const $ = load(html);
  const counts = new Map<string, { fourYear: number; twoYear: number }>();

  $('table tr').each((_, tr) => {
    const cells = $(tr)
      .find('td')
      .toArray()
      .map((td) => words($(td).text()));
    if (cells.length < 3) return;
    const rawOffice = cells[0] ?? '';
    const termLength = cells[2] ?? '';
    if (rawOffice === '' || !/\(Seat\s+\d+\)$/iu.test(rawOffice)) return;
    const district = canonicalDouglasGidName(rawOffice);
    if (district === null) return;

    const current = counts.get(district) ?? { fourYear: 0, twoYear: 0 };
    if (/two[- ]year/iu.test(termLength)) {
      current.twoYear += 1;
    } else if (/four[- ]year/iu.test(termLength)) {
      current.fourYear += 1;
    } else {
      return;
    }
    counts.set(district, current);
  });

  if (counts.size === 0) return null;
  const out = new Map<string, DouglasOfficeSeatsUp>();
  for (const [district, entry] of counts) {
    const seatsUp = entry.fourYear + entry.twoYear;
    if (seatsUp > 0) {
      out.set(district, {
        seatsUp,
        fourYearSeats: entry.fourYear,
        twoYearSeats: entry.twoYear,
        hasTwoYearSeat: entry.twoYear > 0,
      });
    }
  }
  return out;
}

const SECTION_HEADING_RE =
  /^(?:COUNTYWIDE OFFICES|SCHOOL BOARD OFFICES|FIRE DISTRICT OFFICES|GENERAL IMPROVEMENT DISTRICT OFFICES|TOWN ADVISORY BOARDS|JUDICIAL OFFICES)$/u;

const FILING_OFFICE_HEADING_RE =
  /^(?<name>.+?)\s+\((?:Non-Partisan|Partisan),\s*(?<terms>[^)]+)\)$/iu;

const FILING_STOP_LINE_RE = /^(?:\*{2,}.*|END OF REPORT)$/iu;

function isFilingTableHeader(lineText: string): boolean {
  return /^Candidate Name\b/iu.test(lineText);
}

/**
 * Parses the March 13, 2026 Douglas County Candidate Watch (Non-Judicial) PDF glyphs, reading ONLY
 * the left-hand candidate name column (`x < 200`) under `GENERAL IMPROVEMENT DISTRICT OFFICES` and
 * emitting NRS 318.09523 unopposed-elected trustees where `1 <= filers <= seatsUp`.
 *
 * Phone numbers (`x >= 200`) and email/website columns (`x >= 350`) are never read or retained.
 */
export function parseDouglasUnopposedFilingItems(
  pages: readonly (readonly PdfGlyphItem[])[],
  officesUp: ReadonlyMap<string, DouglasOfficeSeatsUp>,
  day: string,
  sourceUrl: string = DOUGLAS_FILING_WATCH_2026_URL,
): DirectoryRead {
  const directory = NV_DOUGLAS_UNOPPOSED_2026.key;
  const invalid = { kind: 'format', directory, url: sourceUrl } as const;
  if (!IsoDateSchema.safeParse(day).success || pages.length === 0 || officesUp.size === 0) {
    return invalid;
  }

  let sawWatchBanner = false;
  let inGidSection = false;
  let currentDistrict: string | null = null;
  let currentRawHeading: string | null = null;
  let currentHeadingHasTwoYear = false;
  let inTable = false;

  const filersByDistrict = new Map<
    string,
    { rawHeading: string; hasTwoYearFromHeading: boolean; rawNames: string[] }
  >();
  let totalDistrictHeadingsSeen = 0;

  for (const pageItems of pages) {
    const lines = groupGlyphLines(pageItems);
    for (const line of lines) {
      const fullText = words(line.items.map((item) => item.str).join(' '));
      if (fullText === '') continue;

      if (/Douglas County Candidate Watch/iu.test(fullText)) {
        sawWatchBanner = true;
        continue;
      }

      if (FILING_STOP_LINE_RE.test(fullText)) {
        inTable = false;
        currentDistrict = null;
        continue;
      }

      if (SECTION_HEADING_RE.test(fullText)) {
        inGidSection = fullText === 'GENERAL IMPROVEMENT DISTRICT OFFICES';
        currentDistrict = null;
        currentRawHeading = null;
        inTable = false;
        continue;
      }

      if (!inGidSection) continue;

      const headingMatch = FILING_OFFICE_HEADING_RE.exec(fullText);
      if (headingMatch?.groups !== undefined) {
        const rawName = headingMatch.groups['name'] ?? '';
        const termText = headingMatch.groups['terms'] ?? '';
        const canonical = canonicalDouglasGidName(rawName);
        currentDistrict = canonical;
        currentRawHeading = words(rawName);
        currentHeadingHasTwoYear = /two[- ]year/iu.test(termText);
        inTable = false;
        if (canonical !== null) {
          totalDistrictHeadingsSeen += 1;
          if (!filersByDistrict.has(canonical)) {
            filersByDistrict.set(canonical, {
              rawHeading: currentRawHeading,
              hasTwoYearFromHeading: currentHeadingHasTwoYear,
              rawNames: [],
            });
          }
        }
        continue;
      }

      if (isFilingTableHeader(fullText)) {
        inTable = true;
        continue;
      }

      if (!inTable || currentDistrict === null) continue;

      // Read ONLY the left-hand candidate name column; phone & email columns live at x >= 200.
      const leftText = words(
        line.items
          .filter((item) => item.x < NAME_COLUMN_MAX_X)
          .map((item) => item.str)
          .join(' '),
      );
      if (leftText === '') continue;

      const bucket = filersByDistrict.get(currentDistrict);
      if (bucket === undefined) continue;

      // Wrapped name continuation lines (e.g. "Andriacchi," + "Doreen", "Andrews, Edmund" + "L.",
      // "Gonzalez, Wynona" + "“Shelly”") carry no comma and append onto the previous candidate.
      if (!leftText.includes(',') && bucket.rawNames.length > 0) {
        const prevIdx = bucket.rawNames.length - 1;
        bucket.rawNames[prevIdx] = words(`${bucket.rawNames[prevIdx] ?? ''} ${leftText}`);
      } else {
        bucket.rawNames.push(leftText);
      }
    }
  }

  if (!sawWatchBanner || totalDistrictHeadingsSeen === 0) return invalid;

  const candidates: DirectoryRow[] = [];
  const unreadRaw: string[] = [];

  for (const [district, entry] of filersByDistrict) {
    const seatsInfo = officesUp.get(district);
    if (seatsInfo === undefined || seatsInfo.seatsUp < 1) continue;
    if (entry.rawNames.length === 0) continue;
    // Contested races (> seats up) go to the November ballot and are never seated from filings.
    if (entry.rawNames.length > seatsInfo.seatsUp) continue;

    const mixedTerms = seatsInfo.hasTwoYearSeat || entry.hasTwoYearFromHeading;
    const seenKeys = new Set<string>();
    for (const rawName of entry.rawNames) {
      const flipped = flipDouglasLastFirst(rawName);
      const holder = holderName(flipped);
      if (holder === null) {
        unreadRaw.push(`${district}: ${rawName}`);
        continue;
      }
      const nk = normalizeNameKey(holder.full);
      if (seenKeys.has(nk)) continue;
      seenKeys.add(nk);

      candidates.push(
        directoryRow({
          directory,
          unit: douglasGidUnit(district),
          officeTitle: 'Board of Trustees',
          bodyName: 'Board of Trustees',
          holder,
          termStart: DOUGLAS_TERM_START_2027,
          termEnd: mixedTerms ? null : DOUGLAS_TERM_END_2027_FOUR_YEAR,
          termYears: mixedTerms ? null : 4,
          selection: 'elected',
          sourceUrl,
          readOn: day,
          asOf: '2026-03-13',
          quote: `${holder.full} — ${entry.rawHeading} (${String(entry.rawNames.length)} filed for ${String(seatsInfo.seatsUp)} seats, declared elected under NRS 318.09523)`,
        }),
      );
    }
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (rows.length === 0) return invalid;
  const unreadLines = withoutContact(unreadRaw);
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 2, droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}

export async function parseDouglasUnopposedFilingPdf(
  raw: Uint8Array,
  officesUp: ReadonlyMap<string, DouglasOfficeSeatsUp>,
  day: string,
  sourceUrl: string = DOUGLAS_FILING_WATCH_2026_URL,
): Promise<DirectoryRead> {
  const pages = await extractPdfPageGlyphs(raw);
  if (pages === null) {
    return { kind: 'format', directory: NV_DOUGLAS_UNOPPOSED_2026.key, url: sourceUrl };
  }
  return parseDouglasUnopposedFilingItems(pages, officesUp, day, sourceUrl);
}

// ---------------------------------------------------------------------------------------------
// 2. Kingsbury GID board settlement + Jan 2025 swearing-in list + Nov 2026 certified canvass

export type KingsburyBoardMember = {
  readonly holder: HolderName;
  readonly role: string | null;
};

/**
 * Parses Kingsbury GID's official board members page (`https://www.kgid.org/board-members`),
 * reading ONLY Position and Name (`td:nth-child(1)` and `td:nth-child(2)`) and strictly dropping
 * the Contact email column.
 */
export function parseKingsburyBoardPage(html: string): readonly KingsburyBoardMember[] | null {
  const $ = load(html);
  const members: KingsburyBoardMember[] = [];
  const seen = new Set<string>();

  $('table tbody tr').each((_, tr) => {
    const cells = $(tr).find('td');
    if (cells.length < 2) return;
    const rawRole = words(cells.eq(0).text());
    const rawName = words(cells.eq(1).text());
    if (rawName === '' || /\b(?:vacant|vacancy|open|tbd)\b/iu.test(rawName)) return;
    const holder = holderName(rawName);
    if (holder === null) return;
    const nk = normalizeNameKey(holder.full);
    if (seen.has(nk)) return;
    seen.add(nk);
    const role = rawRole !== '' && !/^trustee$/iu.test(rawRole) ? rawRole : null;
    members.push({ holder, role });
  });

  return members.length > 0 ? members : null;
}

export type SwearingInParseOptions = {
  readonly directory: string;
  readonly cycle: '2025' | '2027';
  readonly day: string;
  readonly sourceUrl: string;
  /** Live Kingsbury GID sitting board members, required to settle Kingsbury for the 2025 list. */
  readonly kingsburyBoard?: readonly KingsburyBoardMember[] | null | undefined;
};

/**
 * Parses a Douglas County Official Swearing-In Ceremony HTML news page into modeled GID trustee
 * rows. Skips county commissioners, school board, towns, fire districts, and mosquito abatement.
 *
 * For the 2025 cycle:
 * - Explicitly holds all 12 names on Elk Point Sanitation District, Skyland GID, and Logan Creek
 *   Estates GID (mixed two-year terms ending January 4, 2027).
 * - Settles Kingsbury GID against `kingsburyBoard`, seating only 2025 trustees confirmed still
 *   sitting and holding Kingsbury if the board page is unavailable.
 */
export function parseDouglasSwearingInHtml(
  html: string,
  options: SwearingInParseOptions,
): {
  readonly ok: boolean;
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly heldCount: number;
  readonly unreadLines: readonly string[];
} {
  if (!IsoDateSchema.safeParse(options.day).success) {
    return { ok: false, rows: [], droppedContact: 0, heldCount: 0, unreadLines: [] };
  }

  const $ = load(html);
  const kingsburySittingKeys =
    options.kingsburyBoard != null && options.kingsburyBoard.length > 0
      ? new Set(options.kingsburyBoard.map((m) => normalizeNameKey(m.holder.full)))
      : null;

  let currentDistrict: string | null = null;
  let currentRawHeading: string | null = null;
  let sawAnySection = false;
  let heldCount = 0;

  const candidates: DirectoryRow[] = [];
  const unreadRaw: string[] = [];
  const seenPerDistrict = new Map<string, Set<string>>();

  for (const el of $('p, li').toArray()) {
    const $el = $(el);
    const text = words($el.text());
    if (text === '') continue;

    // A paragraph whose sole content is a bold/strong label is a district section heading.
    const strongText = words($el.children('b, strong').first().text());
    if (strongText !== '' && strongText === text && !text.includes(',')) {
      sawAnySection = true;
      currentDistrict = canonicalDouglasGidName(strongText);
      currentRawHeading = strongText;
      continue;
    }

    if (currentDistrict === null || currentRawHeading === null) continue;
    if (!text.includes(',')) {
      // Footnotes or closing sentences end the section.
      if (/sworn in|for more information|contact/iu.test(text)) {
        currentDistrict = null;
        currentRawHeading = null;
      }
      continue;
    }

    const commaIdx = text.lastIndexOf(',');
    const rawName = words(text.slice(0, commaIdx));
    const rawLabel = words(text.slice(commaIdx + 1));
    if (rawName === '' || rawLabel === '') continue;
    if (canonicalDouglasGidName(rawLabel) !== currentDistrict) continue;

    // Hold all 2025 oath names for Elk Point, Skyland, and Logan Creek (terms end Jan 4, 2027).
    if (options.cycle === '2025' && DOUGLAS_2025_HELD_GIDS.has(currentDistrict)) {
      heldCount += 1;
      continue;
    }

    const holder = holderName(rawName);
    if (holder === null) {
      unreadRaw.push(`${currentDistrict}: ${rawName}`);
      continue;
    }

    const nk = normalizeNameKey(holder.full);

    // Settle Kingsbury GID from its live board page before seating 2025 oath holders.
    if (options.cycle === '2025' && currentDistrict === 'Kingsbury General Improvement District') {
      if (kingsburySittingKeys === null || !kingsburySittingKeys.has(nk)) {
        heldCount += 1;
        continue;
      }
    }

    let seen = seenPerDistrict.get(currentDistrict);
    if (seen === undefined) {
      seen = new Set<string>();
      seenPerDistrict.set(currentDistrict, seen);
    }
    if (seen.has(nk)) continue;
    seen.add(nk);

    candidates.push(
      directoryRow({
        directory: options.directory,
        unit: douglasGidUnit(currentDistrict),
        officeTitle: 'Board of Trustees',
        bodyName: 'Board of Trustees',
        holder,
        termStart: options.cycle === '2025' ? DOUGLAS_TERM_START_2025 : DOUGLAS_TERM_START_2027,
        termEnd: options.cycle === '2025' ? DOUGLAS_TERM_END_2025 : null,
        termYears: options.cycle === '2025' ? 4 : null,
        selection: 'elected',
        sourceUrl: options.sourceUrl,
        readOn: options.day,
        asOf: options.cycle === '2025' ? '2024-12-30' : null,
        quote: `${holder.full}, ${currentRawHeading} (${options.cycle} Douglas County Official Swearing-In Ceremony)`,
      }),
    );
  }

  if (!sawAnySection) {
    return { ok: false, rows: [], droppedContact: 0, heldCount: 0, unreadLines: [] };
  }
  const { rows, droppedContact } = cleanRows(candidates);
  return {
    ok: rows.length > 0,
    rows,
    droppedContact,
    heldCount,
    unreadLines: withoutContact(unreadRaw),
  };
}

const CANVASS_CERTIFIED_RE = /\bABSTRACT\s+OF\s+VOTES\s+CAST\b/iu;
const CANVASS_CERTIFY_VERB_RE = /\bdo\s+hereby\s+certify\b/iu;
const CANVASS_UNOFFICIAL_RE = /\b(?:unofficial|preliminary|election\s+night)\b/iu;
const CANVASS_CONTEST_RE = /^(?<title>.+?)\s+\(Vote\s+for\s+(?<n>\d{1,2})\)$/iu;
const CANVASS_INTEGER_RE = /^\d{1,3}(?:,\d{3})*$|^\d+$/u;
const CANVASS_PERCENT_RE = /^\d{1,3}\.\d{2}%$/u;

/**
 * Contested Douglas County GIDs in November 2026 whose ballot combined regular four-year seats
 * with an unexpired vacancy remainder without distinguishing seat lengths per winner.
 */
const DOUGLAS_2026_CANVASS_MIXED_TERM_GIDS: ReadonlySet<string> = new Set([
  'Kingsbury General Improvement District',
]);

/**
 * Parses the Election Summary Report section of Douglas County's certified November 2026 General
 * Election Canvass PDF into trustee rows for contested modeled GID boards.
 *
 * Enforces certification verification (rejecting unofficial/preliminary exports), arithmetic total
 * checks, and cutoff tie refusal.
 */
export function parseDouglasCanvass2026Items(
  pages: readonly (readonly PdfGlyphItem[])[],
  day: string,
  sourceUrl: string = DOUGLAS_CANVASS_2026_URL,
  directory: string = NV_DOUGLAS_OATH_AND_CANVASS.key,
): {
  readonly ok: boolean;
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly unreadLines: readonly string[];
} {
  if (!IsoDateSchema.safeParse(day).success || pages.length === 0) {
    return { ok: false, rows: [], droppedContact: 0, unreadLines: [] };
  }

  const coverSample = pages
    .slice(0, 3)
    .flatMap((page) => page.map((item) => item.str))
    .join(' ');
  if (
    CANVASS_UNOFFICIAL_RE.test(coverSample) ||
    !CANVASS_CERTIFIED_RE.test(coverSample) ||
    !CANVASS_CERTIFY_VERB_RE.test(coverSample)
  ) {
    return { ok: false, rows: [], droppedContact: 0, unreadLines: [] };
  }

  type CanvassContest = {
    readonly district: string;
    readonly rawTitle: string;
    readonly voteFor: number;
    readonly candidates: { readonly name: string; readonly votes: number }[];
    printedTotal: number | null;
  };

  const contests: CanvassContest[] = [];
  let active: CanvassContest | null = null;
  let inSummaryReport = false;

  for (const pageItems of pages) {
    const lines = groupGlyphLines(pageItems);
    const pageJoined = lines.map((l) => l.items.map((i) => i.str).join(' ')).join(' ');
    if (/\bStatement\s+of\s+Votes\s+Cast\b/iu.test(pageJoined) && inSummaryReport) {
      break;
    }
    if (/\bElection\s+Summary\s+Report\b/iu.test(pageJoined)) {
      inSummaryReport = true;
    }
    if (!inSummaryReport) continue;

    for (const line of lines) {
      const fullText = words(line.items.map((i) => i.str).join(' '));
      if (fullText === '') continue;

      const contestMatch = CANVASS_CONTEST_RE.exec(fullText);
      if (contestMatch?.groups !== undefined) {
        const rawTitle = words(contestMatch.groups['title'] ?? '');
        const voteFor = Number(contestMatch.groups['n'] ?? '0');
        const canonical = canonicalDouglasGidName(rawTitle);
        if (canonical !== null && Number.isInteger(voteFor) && voteFor >= 1) {
          active = {
            district: canonical,
            rawTitle,
            voteFor,
            candidates: [],
            printedTotal: null,
          };
          contests.push(active);
        } else {
          active = null;
        }
        continue;
      }

      if (active === null) continue;

      const firstItem = line.items[0];
      if (firstItem === undefined) continue;
      if (/^Total\s+Votes$/iu.test(firstItem.str)) {
        const ints = line.items
          .slice(1)
          .filter((item) => CANVASS_INTEGER_RE.test(item.str))
          .map((item) => Number(item.str.replaceAll(',', '')));
        const lastTotal = ints[ints.length - 1];
        if (lastTotal !== undefined) active.printedTotal = lastTotal;
        active = null;
        continue;
      }

      if (
        /^(?:Precincts\s+Reported|Times\s+Cast|Undervotes|Overvotes|Candidate|Early\s+Vote|Day|Page:)/iu.test(
          firstItem.str,
        )
      ) {
        continue;
      }

      // Candidate lines carry name on the left, party token ("NP"), vote columns, total, and pct.
      const lastItem = line.items[line.items.length - 1];
      const totalItem = line.items[line.items.length - 2];
      if (
        lastItem === undefined ||
        totalItem === undefined ||
        !CANVASS_PERCENT_RE.test(lastItem.str) ||
        !CANVASS_INTEGER_RE.test(totalItem.str)
      ) {
        continue;
      }
      const totalVotes = Number(totalItem.str.replaceAll(',', ''));
      if (!Number.isSafeInteger(totalVotes)) continue;
      const rawCandidateName = firstItem.str;
      if (/^None\s+of\s+these\s+candidates$/iu.test(rawCandidateName)) continue;
      active.candidates.push({ name: rawCandidateName, votes: totalVotes });
    }
  }

  const rowsOut: DirectoryRow[] = [];
  const unreadRaw: string[] = [];

  for (const contest of contests) {
    if (contest.candidates.length === 0) continue;
    const computedSum = contest.candidates.reduce((sum, c) => sum + c.votes, 0);
    if (contest.printedTotal !== null && contest.printedTotal !== computedSum) {
      continue;
    }

    const sorted = [...contest.candidates].sort((a, b) => b.votes - a.votes);
    const winnersCount = Math.min(contest.voteFor, sorted.length);
    const cutoff = sorted[winnersCount - 1];
    const runnerUp = sorted[winnersCount];
    // Refuse tied seats at the cutoff rather than picking arbitrarily.
    if (cutoff === undefined || (runnerUp !== undefined && cutoff.votes === runnerUp.votes)) {
      continue;
    }

    const mixedTerms = DOUGLAS_2026_CANVASS_MIXED_TERM_GIDS.has(contest.district);
    for (const winner of sorted.slice(0, winnersCount)) {
      if (winner.votes <= 0) continue;
      const flipped = flipDouglasLastFirst(winner.name);
      const holder = holderName(flipped);
      if (holder === null) {
        unreadRaw.push(`${contest.district}: ${winner.name}`);
        continue;
      }
      rowsOut.push(
        directoryRow({
          directory,
          unit: douglasGidUnit(contest.district),
          officeTitle: 'Board of Trustees',
          bodyName: 'Board of Trustees',
          holder,
          termStart: DOUGLAS_TERM_START_2027,
          termEnd: mixedTerms ? null : DOUGLAS_TERM_END_2027_FOUR_YEAR,
          termYears: mixedTerms ? null : 4,
          selection: 'elected',
          sourceUrl,
          readOn: day,
          asOf: '2026-11-13',
          quote: `${holder.full} — ${contest.rawTitle} (${String(winner.votes)} votes, Vote for ${String(contest.voteFor)}, certified 2026 General Election Canvass)`,
        }),
      );
    }
  }

  const { rows, droppedContact } = cleanRows(rowsOut);
  return {
    ok: rows.length > 0,
    rows,
    droppedContact,
    unreadLines: withoutContact(unreadRaw),
  };
}

export async function parseDouglasCanvass2026Pdf(
  raw: Uint8Array,
  day: string,
  sourceUrl: string = DOUGLAS_CANVASS_2026_URL,
  directory: string = NV_DOUGLAS_OATH_AND_CANVASS.key,
): Promise<{
  readonly ok: boolean;
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly unreadLines: readonly string[];
}> {
  const pages = await extractPdfPageGlyphs(raw);
  if (pages === null) {
    return { ok: false, rows: [], droppedContact: 0, unreadLines: [] };
  }
  return parseDouglasCanvass2026Items(pages, day, sourceUrl, directory);
}

// ---------------------------------------------------------------------------------------------
// 3. 2027 Oath of Office page reader hook & confirmation helper

export type DouglasOath2027Discovery = {
  readonly ceremonyDate: string | null;
  readonly linkedRosterUrl: string | null;
  readonly hasInlineRoster: boolean;
};

const SWEARING_IN_2027_LINK_RE = /(?:2027.*(?:swear|oath)|(?:swear|oath).*2027)/iu;

/**
 * Inspects Douglas County's Oath of Office page (`cltr.douglascountynv.gov/elections/oath_of_office`)
 * for either an inline 2027 swearing-in list or a link to one, and notes the ceremony date.
 */
export function parseDouglasOathOfOfficePage(
  html: string,
  pageUrl: string = DOUGLAS_OATH_OF_OFFICE_URL,
): DouglasOath2027Discovery {
  const $ = load(html);
  const text = words($('body').text());
  const ceremonyDate = /January\s+4,\s*2027/iu.test(text) ? DOUGLAS_TERM_START_2027 : null;

  let linkedRosterUrl: string | null = null;
  $('a[href]').each((_, a) => {
    if (linkedRosterUrl !== null) return;
    const href = ($(a).attr('href') ?? '').trim();
    const label = words($(a).text());
    if (!SWEARING_IN_2027_LINK_RE.test(`${href} ${label}`)) return;
    try {
      const resolved = new URL(href, pageUrl);
      if (
        resolved.protocol === 'https:' &&
        (resolved.hostname === 'www.douglascountynv.gov' ||
          resolved.hostname === 'cltr.douglascountynv.gov')
      ) {
        linkedRosterUrl = resolved.toString();
      }
    } catch {
      // ignore malformed href
    }
  });

  // Check whether the oath page itself already embeds bold GID headings with "Name, GID" entries.
  const probe = parseDouglasSwearingInHtml(html, {
    directory: NV_DOUGLAS_OATH_2027.key,
    cycle: '2027',
    day: DOUGLAS_TERM_START_2027,
    sourceUrl: pageUrl,
  });

  return {
    ceremonyDate,
    linkedRosterUrl,
    hasInlineRoster: probe.ok && probe.rows.length > 0,
  };
}

/**
 * Searches Douglas County's news index (`https://www.douglascountynv.gov/news`) for a 2027
 * swearing-in ceremony news post URL. Returns null while no 2027 swearing-in article is posted.
 */
export function findDouglas2027SwearingInNewsUrl(
  html: string,
  pageUrl: string = DOUGLAS_NEWS_URL,
): string | null {
  const $ = load(html);
  let found: string | null = null;
  $('a[href]').each((_, a) => {
    if (found !== null) return;
    const href = ($(a).attr('href') ?? '').trim();
    const label = words($(a).text());
    if (!SWEARING_IN_2027_LINK_RE.test(`${href} ${label}`)) return;
    try {
      const resolved = new URL(href, pageUrl);
      if (resolved.protocol === 'https:' && resolved.hostname === 'www.douglascountynv.gov') {
        found = resolved.toString();
      }
    } catch {
      // ignore malformed href
    }
  });
  return found;
}

export type UnopposedOathConfirmation = {
  readonly confirmed: readonly DirectoryRow[];
  readonly unconfirmed: readonly DirectoryRow[];
  readonly additional: readonly DirectoryRow[];
};

/**
 * Cross-checks the March 13, 2026 unopposed-elected GID rows against a published 2027 oath list,
 * matching by canonical district name and normalized trustee name.
 */
export function confirmUnopposedWithOathList(
  unopposedRows: readonly DirectoryRow[],
  oath2027Rows: readonly DirectoryRow[],
): UnopposedOathConfirmation {
  const keyOf = (row: DirectoryRow): string =>
    `${row.unit.name.toLowerCase()}|${normalizeNameKey(row.holder?.full ?? '')}`;

  const oathKeys = new Set(oath2027Rows.map(keyOf));
  const unopposedKeys = new Set(unopposedRows.map(keyOf));

  const confirmed = unopposedRows.filter((row) => oathKeys.has(keyOf(row)));
  const unconfirmed = unopposedRows.filter((row) => !oathKeys.has(keyOf(row)));
  const additional = oath2027Rows.filter((row) => !unopposedKeys.has(keyOf(row)));

  return { confirmed, unconfirmed, additional };
}

// ---------------------------------------------------------------------------------------------
// Streaming fetch helper (never caches raw bytes containing phone numbers or emails to bucket)

type StreamedResult =
  | { readonly kind: 'ok'; readonly bytes: Uint8Array; readonly finalUrl: string }
  | { readonly kind: 'error'; readonly read: DirectoryRead };

async function streamDocument(
  ctx: RunContext,
  directory: string,
  url: string,
  expectedKind: 'html' | 'pdf',
  allowedHosts: readonly string[],
): Promise<StreamedResult> {
  const chunks: Uint8Array[] = [];
  const maxBytes = expectedKind === 'pdf' ? MAX_PDF_BYTES : MAX_HTML_BYTES;
  const hostSet = new Set(allowedHosts);
  const result = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'NV',
      maxBytes,
      followRedirect: (target) => {
        try {
          const parsed = new URL(target);
          return parsed.protocol === 'https:' && hostSet.has(parsed.hostname);
        } catch {
          return false;
        }
      },
    },
    async (stream, meta) => {
      const mime = meta.contentType?.split(';')[0]?.trim().toLowerCase() ?? '';
      if (expectedKind === 'html' && mime !== 'text/html') return 'abort';
      if (
        expectedKind === 'pdf' &&
        mime !== 'application/pdf' &&
        mime !== 'application/octet-stream'
      ) {
        return 'abort';
      }
      for await (const chunk of stream) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') {
    return { kind: 'error', read: readFailure(directory, failureOf(url, result)) };
  }
  if (result.status !== 200 || result.aborted) {
    return { kind: 'error', read: { kind: 'format', directory, url } };
  }
  return { kind: 'ok', bytes: Buffer.concat(chunks), finalUrl: result.finalUrl };
}

// ---------------------------------------------------------------------------------------------
// Live readers

export async function readDouglasUnopposed2026(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NV_DOUGLAS_UNOPPOSED_2026.key;
  const officesDoc = await streamDocument(ctx, directory, DOUGLAS_OFFICES_UP_2026_URL, 'html', [
    'cltr.douglascountynv.gov',
  ]);
  if (officesDoc.kind === 'error') return officesDoc.read;

  const officesUp = parseDouglas2026OfficesUp(new TextDecoder().decode(officesDoc.bytes));
  if (officesUp === null) {
    return { kind: 'format', directory, url: DOUGLAS_OFFICES_UP_2026_URL };
  }

  const filingDoc = await streamDocument(ctx, directory, DOUGLAS_FILING_WATCH_2026_URL, 'pdf', [
    'cdnsm5-hosted.civiclive.com',
    'cltr.douglascountynv.gov',
  ]);
  if (filingDoc.kind === 'error') return filingDoc.read;

  return parseDouglasUnopposedFilingPdf(
    filingDoc.bytes,
    officesUp,
    ctx.today,
    DOUGLAS_FILING_WATCH_2026_URL,
  );
}

export async function readDouglasOathAndCanvass(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NV_DOUGLAS_OATH_AND_CANVASS.key;

  // Settle Kingsbury GID from its live board page first (contact column ignored, never cached).
  const kgidDoc = await streamDocument(ctx, directory, KINGSBURY_BOARD_URL, 'html', [
    'www.kgid.org',
  ]);
  const kingsburyBoard =
    kgidDoc.kind === 'ok' ? parseKingsburyBoardPage(new TextDecoder().decode(kgidDoc.bytes)) : null;

  const oathDoc = await streamDocument(ctx, directory, DOUGLAS_OATH_2025_URL, 'html', [
    'www.douglascountynv.gov',
  ]);
  if (oathDoc.kind === 'error') return oathDoc.read;

  const oathParsed = parseDouglasSwearingInHtml(new TextDecoder().decode(oathDoc.bytes), {
    directory,
    cycle: '2025',
    day: ctx.today,
    sourceUrl: DOUGLAS_OATH_2025_URL,
    kingsburyBoard,
  });

  const canvassDoc = await streamDocument(ctx, directory, DOUGLAS_CANVASS_2026_URL, 'pdf', [
    'cltr.douglascountynv.gov',
    'cdnsm5-hosted.civiclive.com',
  ]);
  if (canvassDoc.kind === 'error') return canvassDoc.read;

  const canvassParsed = await parseDouglasCanvass2026Pdf(
    canvassDoc.bytes,
    ctx.today,
    DOUGLAS_CANVASS_2026_URL,
    directory,
  );

  if (!oathParsed.ok && !canvassParsed.ok) {
    return { kind: 'format', directory, url: DOUGLAS_OATH_2025_URL };
  }

  const combinedRows = [...oathParsed.rows, ...canvassParsed.rows];
  const { rows, droppedContact } = cleanRows(combinedRows);
  if (rows.length === 0) {
    return { kind: 'format', directory, url: DOUGLAS_OATH_2025_URL };
  }
  const unreadLines = [...oathParsed.unreadLines, ...canvassParsed.unreadLines];
  const documents = (kgidDoc.kind === 'ok' ? 1 : 0) + 2;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(
      rows,
      documents,
      droppedContact + oathParsed.droppedContact + canvassParsed.droppedContact,
      unreadLines.length,
    ),
    refused: kgidDoc.kind === 'error' ? [KINGSBURY_BOARD_URL] : [],
    failed: [],
    unreadLines,
  };
}

export async function readDouglasOath2027(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NV_DOUGLAS_OATH_2027.key;
  const oathPageDoc = await streamDocument(ctx, directory, DOUGLAS_OATH_OF_OFFICE_URL, 'html', [
    'cltr.douglascountynv.gov',
  ]);
  if (oathPageDoc.kind === 'error') return oathPageDoc.read;

  const oathHtml = new TextDecoder().decode(oathPageDoc.bytes);
  const discovery = parseDouglasOathOfOfficePage(oathHtml, DOUGLAS_OATH_OF_OFFICE_URL);

  if (discovery.hasInlineRoster) {
    const parsed = parseDouglasSwearingInHtml(oathHtml, {
      directory,
      cycle: '2027',
      day: ctx.today,
      sourceUrl: DOUGLAS_OATH_OF_OFFICE_URL,
    });
    return {
      kind: 'ok',
      directory,
      rows: parsed.rows,
      counts: countsOf(parsed.rows, 1, parsed.droppedContact, parsed.unreadLines.length),
      refused: [],
      failed: [],
      unreadLines: parsed.unreadLines,
    };
  }

  let rosterUrl = discovery.linkedRosterUrl;
  let documents = 1;
  if (rosterUrl === null) {
    const newsDoc = await streamDocument(ctx, directory, DOUGLAS_NEWS_URL, 'html', [
      'www.douglascountynv.gov',
    ]);
    if (newsDoc.kind === 'ok') {
      documents += 1;
      rosterUrl = findDouglas2027SwearingInNewsUrl(
        new TextDecoder().decode(newsDoc.bytes),
        DOUGLAS_NEWS_URL,
      );
    }
  }

  // Before the 2027 swearing-in list posts, succeed cleanly with zero rows.
  if (rosterUrl === null) {
    return {
      kind: 'ok',
      directory,
      rows: [],
      counts: countsOf([], documents, 0, 0),
      refused: [],
      failed: [],
      unreadLines: [],
    };
  }

  const rosterDoc = await streamDocument(ctx, directory, rosterUrl, 'html', [
    'www.douglascountynv.gov',
    'cltr.douglascountynv.gov',
  ]);
  if (rosterDoc.kind === 'error') return rosterDoc.read;
  documents += 1;

  const parsed = parseDouglasSwearingInHtml(new TextDecoder().decode(rosterDoc.bytes), {
    directory,
    cycle: '2027',
    day: ctx.today,
    sourceUrl: rosterUrl,
  });
  return {
    kind: 'ok',
    directory,
    rows: parsed.rows,
    counts: countsOf(parsed.rows, documents, parsed.droppedContact, parsed.unreadLines.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unreadLines,
  };
}

export const NV_DOUGLAS_GID_READERS: readonly (readonly [
  NvDouglasGidSourceId,
  (ctx: RunContext) => Promise<DirectoryRead>,
])[] = [
  [SOURCE_IDS[0], readDouglasUnopposed2026],
  [SOURCE_IDS[1], readDouglasOathAndCanvass],
  [SOURCE_IDS[2], readDouglasOath2027],
];
