// Arizona county Board of Supervisors election-cancellation and unopposed-appointment boards
// reader for Yavapai, Navajo, and Graham counties via the official AgendaQuick portal
// (`public.destinyhosted.com`).
//
// Under A.R.S. §§ 16-410, 15-424, 15-1442, 48-802, 48-1012, 48-1908, and 48-2010, when the
// number of qualified filers for a special district, school district, or community college
// governing board does not exceed the number of open seats, the county Board of Supervisors
// cancels the election and appoints the filers "as if elected" for the full statutory term.
//
// Reads:
// - Yavapai County (id 92827): month list -> agendas 2038 & 2039 (2026) and 1932 (2024) -> items
//   -> PDF resolutions and superintendent letters (fire, water, wastewater, sanitary, road,
//   hospital, school, technical, and college districts).
// - Navajo County (id 62825): 2024 agenda 337 (items 4182, 4184, 4185, 4186, 4187) & item 4239,
//   plus 2026 cancellation resolutions via archive search (schools, fire, DWID, sanitary,
//   hospital, and Northland Pioneer College).
// - Graham County (id 47242): archive search items 508 (2024 cancelable districts), 1380/1396
//   (2026 uncontested districts), and 1453 (Safford Rural Fire appointments).
//
// Enforces strict data-hygiene guards:
// - Strips all personal contact data (addresses, phones, emails) in memory before row construction.
// - Rejects any "Write in" / "Write-In" label as a person name or office title.
// - Excludes all 2-year seats from 2024 (terms ending 2026-12-31) so every emitted row carries an
//   active term running through the end of 2028, 2030, or 2032.
// - Joins/deduplicates by (county, body, seat, holder) so individuals serving on two distinct
//   boards remain on both bodies.
// - Holds overfilled cancellation lists (e.g., 3 names for 2 seats) rather than over-seating.
import { load } from 'cheerio';
import { extractTextItems, getDocumentProxy } from 'unpdf';
import { z } from 'zod';
import { isHtmlAtPdfUrl } from '../../crawlers/text-pdf.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  withoutContact,
  words,
  isTermEndBeyondReaderFloor,
} from './types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  DirectoryUnitKind,
  FetchFailure,
} from './types.ts';
import { containsPii, parseCancellationNotice } from './unopposed-winners.ts';
import type { RejectedContest, VacancySignal } from './unopposed-winners.ts';

export const SOURCE_IDS = ['az-unopposed-boards'] as const;

export const AZ_DESTINY_HOST = 'public.destinyhosted.com';
export const AZ_DESTINY_BASE_URL = `https://${AZ_DESTINY_HOST}`;
export const AZ_UNOPPOSED_BOARDS_URL =
  'https://public.destinyhosted.com/agenda_publish.cfm?mt=ALL&id=92827&get_month=8&get_year=2026';

/** Terms ending on or before 2026-12-31 (such as 2024 two-year seats) must never load as current. */
export const AZ_UNOPPOSED_MIN_TERM_END = '2027-01-01';

/**
 * Computes the AgendaQuick numeric client ID from the first five letters of a county's document
 * folder typed on a standard telephone keypad (e.g. `GRAHA` -> `47242`, `YAVAP` -> `92827`).
 */
export function destinyHostedCountyId(prefix: string): string {
  const letters = prefix
    .replace(/[^A-Za-z]/gu, '')
    .toUpperCase()
    .slice(0, 5);
  const map = '22233344455566677778889999';
  let out = '';
  for (const ch of letters) {
    const idx = ch.charCodeAt(0) - 65;
    if (idx >= 0 && idx < map.length) {
      out += map[idx] ?? '';
    }
  }
  return out;
}

/** Verified Arizona county AgendaQuick client IDs on `public.destinyhosted.com`. */
export const AZ_DESTINY_COUNTY_IDS = Object.freeze({
  Cochise: destinyHostedCountyId('COCHI'), // 26244
  Gila: destinyHostedCountyId('GILAC'), // 44522
  Graham: destinyHostedCountyId('GRAHA'), // 47242
  Navajo: destinyHostedCountyId('NAVAJ'), // 62825
  Pinal: destinyHostedCountyId('PINAL'), // 74625
  Yavapai: destinyHostedCountyId('YAVAP'), // 92827
  Yuma: destinyHostedCountyId('YUMAC'), // 98622
});

export const AZ_UNOPPOSED_BOARDS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'AZ',
  name: 'Arizona County Board of Supervisors — Cancelled Election & Unopposed Board Appointments (Yavapai, Navajo, Graham, Cochise, Yuma, Pinal)',
  publisher: 'Yavapai, Navajo, Graham, Cochise, Yuma, and Pinal County Boards of Supervisors',
  url: AZ_UNOPPOSED_BOARDS_URL,
  hosts: [AZ_DESTINY_HOST],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-27',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'termStart',
    'termEnd',
    'termYears',
    'selection',
  ],
  notes:
    'Reads official Board of Supervisors election-cancellation resolutions and unopposed appointment packets for Yavapai, Navajo, Graham, Cochise, Yuma, and Pinal counties via AgendaQuick. Strips personal contact details at read time, rejects write-in labels, excludes ended 2024 two-year seats, records fire board terms starting December 1 under A.R.S. 48-803(G), leaves unprinted sanitary/road/hospital term starts open, and holds overfilled district lists.',
};

const MAX_HTML_BYTES = 2_000_000;
const MAX_PDF_BYTES = 10_000_000;
const MIN_READABLE_PDF_CHARS = 80;
const SNAPSHOT_KEY = 'state-local-rosters/az-unopposed-boards/last-good.json';
const IsoDateSchema = z.iso.date();

const SnapshotSchema = z.object({
  version: z.literal(1),
  savedAt: z.string(),
  rows: z.array(z.custom<DirectoryRow>((val) => typeof val === 'object' && val !== null)),
});

export type DestinyAgendaRef = {
  readonly seq: string;
  readonly href: string;
  readonly label: string;
};

export type DestinyAgendaItemRef = {
  readonly seq: string;
  readonly ag: string | null;
  readonly ln: string | null;
  readonly href: string;
  readonly title: string;
};

export type DestinySearchRow = {
  readonly meetingDate: string;
  readonly board: string;
  readonly title: string;
  readonly seq: number;
  readonly href: string;
};

export type AzPdfTextExtractor = (bytes: Uint8Array) => Promise<string>;

const WRITE_IN_GUARD_RE = /\bwrite[\s-]*in\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&#x([0-9a-f]+);/giu, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/gu, (_, dec: string) => String.fromCharCode(parseInt(dec, 10)))
    .replace(/&amp;/gu, '&')
    .replace(/&nbsp;/gu, ' ');
}

/** Resolves a relative DestinyHosted path into an absolute HTTPS URL on `public.destinyhosted.com`. */
export function resolveDestinyUrl(href: string): string {
  const decoded = decodeHtmlEntities(href).trim();
  if (decoded.startsWith('https://')) return decoded;
  if (decoded.startsWith('http://')) return `https://${decoded.slice('http://'.length)}`;
  return `${AZ_DESTINY_BASE_URL}${decoded.startsWith('/') ? '' : '/'}${decoded}`;
}

/** Extracts agenda links (`dsp=ag&...&seq=<N>`) from an AgendaQuick month listing page. */
export function parseDestinyMonthAgendaLinks(html: string): readonly DestinyAgendaRef[] {
  const $ = load(html);
  const out: DestinyAgendaRef[] = [];
  const seen = new Set<string>();
  for (const el of $('a[href]').toArray()) {
    const rawHref = $(el).attr('href') ?? '';
    const href = decodeHtmlEntities(rawHref);
    const seqMatch =
      /\bdsp=ag\b[^#]*?\bseq=(\d+)/iu.exec(href) ?? /\bseq=(\d+)[^#]*?\bdsp=ag\b/iu.exec(href);
    if (seqMatch?.[1] === undefined) continue;
    const seq = seqMatch[1];
    if (seen.has(seq)) continue;
    seen.add(seq);
    out.push({ seq, href: resolveDestinyUrl(href), label: words($(el).text()) });
  }
  return out;
}

/** Extracts agenda item links (`dsp=agm&...&seq=<N>`) from an AgendaQuick agenda page. */
export function parseDestinyAgendaItems(html: string): readonly DestinyAgendaItemRef[] {
  const $ = load(html);
  const out: DestinyAgendaItemRef[] = [];
  const seen = new Set<string>();
  for (const el of $('a[href]').toArray()) {
    const rawHref = $(el).attr('href') ?? '';
    const href = decodeHtmlEntities(rawHref);
    if (!/\bdsp=agm\b/iu.test(href)) continue;
    const seqMatch = /\bseq=(\d+)/iu.exec(href);
    if (seqMatch?.[1] === undefined) continue;
    const seq = seqMatch[1];
    if (seen.has(seq)) continue;
    seen.add(seq);
    const agMatch = /\bag=(\d+)/iu.exec(href);
    const lnMatch = /\bln=(\d+)/iu.exec(href);
    out.push({
      seq,
      ag: agMatch?.[1] ?? null,
      ln: lnMatch?.[1] ?? null,
      href: resolveDestinyUrl(href),
      title: words($(el).text()),
    });
  }
  return out;
}

/** Extracts attachment file URLs from `popupAttachments('...')` handlers on an AgendaQuick item page. */
export function parseDestinyAttachmentPaths(html: string): readonly string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const re = /popupAttachments\(\s*['"]([^'"]+)['"]/giu;
  let match = re.exec(html);
  while (match !== null) {
    if (match[1] !== undefined) {
      const url = resolveDestinyUrl(match[1]);
      if (!seen.has(url)) {
        seen.add(url);
        out.push(url);
      }
    }
    match = re.exec(html);
  }
  return out;
}

/**
 * Parses AgendaQuick archive search results (`adv_search_results.cfm?fp=ADVSRCH&id=<ID>`),
 * returning `(meetingDate, board, title, seq, href)` rows (up to 20 per page; follow `StartRow=21`
 * for subsequent pages).
 */
export function parseDestinyArchiveSearchHtml(html: string): readonly DestinySearchRow[] {
  const $ = load(html);
  const out: DestinySearchRow[] = [];
  let head: {
    readonly meetingDate: string;
    readonly board: string;
    readonly title: string;
  } | null = null;

  for (const tr of $('tr').toArray()) {
    const cells = $(tr)
      .find('td')
      .toArray()
      .map((td) => words($(td).text()));
    const dateMatch = /^(\d{2}\/\d{2}\/\d{4})\s*\/\s*(\w+)/u.exec(cells[0] ?? '');
    if (dateMatch?.[1] !== undefined && dateMatch[2] !== undefined) {
      head = {
        meetingDate: dateMatch[1],
        board: dateMatch[2],
        title: cells[1] ?? '',
      };
      continue;
    }
    if (head === null) continue;
    const link = $(tr)
      .find('a[href]')
      .toArray()
      .map((a) => decodeHtmlEntities($(a).attr('href') ?? ''))
      .find((href) => /\bdsp=agm\b/iu.test(href) && /\bseq=(\d+)/iu.test(href));
    if (link === undefined) continue;
    const seqMatch = /\bseq=(\d+)/iu.exec(link);
    if (seqMatch?.[1] === undefined) continue;
    out.push({
      meetingDate: head.meetingDate,
      board: head.board,
      title: head.title,
      seq: Number(seqMatch[1]),
      href: resolveDestinyUrl(link),
    });
    head = null;
  }

  return out;
}

/** Extracts clean text from an AgendaQuick item HTML page when resolutions appear inline in the memo body. */
export function extractDestinyMemoBodyText(html: string): string {
  const $ = load(html);
  $('script, style').remove();
  return words($.text());
}

/**
 * Extracts text lines from an Arizona resolution or superintendent letter PDF using positioned
 * PDF text items. Automatically splits two-column Exhibit A pages (such as Navajo 2026 school
 * resolutions) into left-then-right columns so independent district lists never interleave.
 */
export async function extractAzPdfLines(bytes: Uint8Array): Promise<string> {
  const pdf = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0 });
  const { items: pageArrays } = await extractTextItems(pdf);
  const out: string[] = [];

  const renderColumn = (items: readonly { x: number; y: number; text: string }[]): string[] => {
    const buckets: { y: number; items: { x: number; text: string }[] }[] = [];
    for (const item of items) {
      const bucket = buckets.find((b) => Math.abs(b.y - item.y) <= 3);
      if (bucket !== undefined) bucket.items.push({ x: item.x, text: item.text });
      else buckets.push({ y: item.y, items: [{ x: item.x, text: item.text }] });
    }
    buckets.sort((a, b) => b.y - a.y);
    const lines: string[] = [];
    for (const row of buckets) {
      row.items.sort((a, b) => a.x - b.x);
      let line = '';
      for (let i = 0; i < row.items.length; i++) {
        const cur = row.items[i];
        if (cur === undefined) continue;
        const prev = row.items[i - 1];
        if (prev !== undefined && cur.x - prev.x > 60 && line !== '') line += '\t';
        else if (line !== '' && !line.endsWith(' ')) line += ' ';
        line += cur.text.trim();
      }
      if (line.trim() !== '') lines.push(line.trim());
    }
    return lines;
  };

  for (let p = 0; p < pageArrays.length; p++) {
    out.push(`=== PAGE ${String(p + 1)} ===`);
    const pageItems = (pageArrays[p] ?? [])
      .filter((it) => typeof it.str === 'string' && it.str.trim() !== '')
      .map((it) => ({ x: it.x, y: it.y, text: it.str }));

    // Detect Yuma two-column full-term vs 2-year-term grid by header coordinates so plain text
    // never loses which column a candidate sits in.
    const fullTermHeader = pageItems.find((it) =>
      /\b(?:4[\s-]*year|6[\s-]*year|full)\s+term\b/iu.test(it.text),
    );
    const twoYearHeader = pageItems.find((it) => /\b2[\s-]*year\s+term\b/iu.test(it.text));
    if (
      fullTermHeader !== undefined &&
      twoYearHeader !== undefined &&
      twoYearHeader.x > fullTermHeader.x + 60
    ) {
      const splitFull = fullTermHeader.x - 15;
      const splitTwo = (fullTermHeader.x + twoYearHeader.x) / 2;
      const buckets: { y: number; items: { x: number; text: string }[] }[] = [];
      for (const item of pageItems) {
        const bucket = buckets.find((b) => Math.abs(b.y - item.y) <= 3);
        if (bucket !== undefined) bucket.items.push({ x: item.x, text: item.text });
        else buckets.push({ y: item.y, items: [{ x: item.x, text: item.text }] });
      }
      buckets.sort((a, b) => b.y - a.y);
      for (const row of buckets) {
        row.items.sort((a, b) => a.x - b.x);
        if (Math.abs(row.y - fullTermHeader.y) <= 4) {
          out.push(row.items.map((it) => it.text.trim()).join(' '));
          continue;
        }
        const left = row.items
          .filter((it) => it.x < splitFull)
          .map((it) => it.text.trim())
          .join(' ')
          .trim();
        const mid = row.items
          .filter((it) => it.x >= splitFull && it.x < splitTwo)
          .map((it) => it.text.trim())
          .join(' ')
          .trim();
        const right = row.items
          .filter((it) => it.x >= splitTwo)
          .map((it) => it.text.trim())
          .join(' ')
          .trim();
        if (mid === '' && right === '') {
          if (left !== '') out.push(left);
        } else {
          const parts: string[] = [];
          if (left !== '') parts.push(left);
          if (mid !== '') parts.push(`[FULL] ${mid}`);
          if (right !== '') parts.push(`[2-YEAR] ${right}`);
          out.push(parts.join(' '));
        }
      }
      continue;
    }

    // Detect two-column bulleted Exhibit A layouts (independent bullets on x < 280 and x >= 280).
    const leftBullets = pageItems.filter(
      (it) => it.x < 280 && /^[•*·]/u.test(it.text.trim()),
    ).length;
    const rightBullets = pageItems.filter(
      (it) => it.x >= 280 && /^[•*·]/u.test(it.text.trim()),
    ).length;
    if (leftBullets >= 2 && rightBullets >= 2) {
      const headerItems = pageItems.filter((it) => it.y > 700);
      const bodyItems = pageItems.filter((it) => it.y <= 700);
      out.push(...renderColumn(headerItems));
      out.push(...renderColumn(bodyItems.filter((it) => it.x < 280)));
      out.push(...renderColumn(bodyItems.filter((it) => it.x >= 280)));
    } else {
      out.push(...renderColumn(pageItems));
    }
  }

  return out.join('\n');
}

type NormalizedAzUnit = {
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly officeTitle: string;
  readonly bodyName: string;
  readonly seat: string | null;
};

const AZ_KEEP_UPPER_TOKENS = new Set([
  'USD',
  'ESD',
  'UHSD',
  'JUSD',
  'SD',
  'DWID',
  'DWWID',
  'WID',
  'RIMD',
  'REMD',
  'CAP',
  'JTED',
  'CTED',
  'CAVIT',
  'CVIT',
  'EVIT',
  'GIFT',
  'MICTED',
  'NAVIT',
  'NATIVE',
  'STEDY',
  'VACTE',
  'WAVE',
  'NPC',
  'EAC',
]);
const AZ_MINOR_WORDS = new Set(['of', 'and', 'for', 'the', 'in', 'at', 'to']);

function titleCaseAzUnitName(raw: string): string {
  if (raw !== raw.toUpperCase() || !/[A-Z]/u.test(raw)) return raw;
  return raw
    .split(/\s+/u)
    .map((tok, idx) => {
      const stripped = tok.replace(/[(),]/gu, '');
      if (AZ_KEEP_UPPER_TOKENS.has(stripped)) return tok;
      if (tok === '&' || tok === '-') return tok;
      const lower = tok.toLowerCase();
      if (idx > 0 && AZ_MINOR_WORDS.has(lower)) return lower;
      return tok
        .split('-')
        .map((part) => {
          if (part === '') return part;
          const pLower = part.toLowerCase();
          if (pLower.startsWith('mc') && pLower.length > 2) {
            return `Mc${pLower.charAt(2).toUpperCase()}${pLower.slice(3)}`;
          }
          return `${pLower.charAt(0).toUpperCase()}${pLower.slice(1)}`;
        })
        .join('-');
    })
    .join(' ');
}

/**
 * Normalizes an Arizona district heading from county Board of Supervisors resolutions or school
 * superintendent letters into a canonical unit name, kind, office title, body name, and seat.
 * Strips trailing `Governing Board` (and any following seat text) so Pinal and county resolutions
 * match modeled district units cleanly.
 */
export function normalizeAzDistrictUnit(
  rawOffice: string,
  explicitSeat: string | null,
  county: string,
): NormalizedAzUnit {
  const withoutBoardTail = words(rawOffice)
    .replace(/\s+Governing\s+Board\b.*$/iu, '')
    .replace(/\s+Board\s+of\s+Directors\b.*$/iu, '')
    .replace(/\bDUDDLYEVILLE\b/giu, 'Dudleyville')
    .replace(/\bVIILLA\s+GRANDE\b/giu, 'Villa Grande')
    .replace(/\bDistric\s+t\b/giu, 'District')
    .replace(/\bDist\.?$/iu, 'District')
    .replace(/\bDist\.?\s+/giu, 'District ');
  const clean = titleCaseAzUnitName(withoutBoardTail);
  const normalizedExplicitSeat =
    explicitSeat === null ? null : words(explicitSeat.replace(/\bDist\.?\s+/giu, 'District '));

  // Community colleges
  const ycMatch = /^Yavapai\s+College\s+District\s*#?\s*(\d+)$/iu.exec(clean);
  if (ycMatch?.[1] !== undefined) {
    return {
      unitName: 'Yavapai College',
      unitKind: 'school_district',
      officeTitle: 'Governing Board Member',
      bodyName: 'District Governing Board',
      seat: normalizedExplicitSeat ?? `District ${ycMatch[1]}`,
    };
  }
  const npcMatch =
    /^NPC(?:\s+Community\s+College\s+District\s+Board\s+Member\s*-\s*)?\s*District\s*#?\s*(\d+)$/iu.exec(
      clean,
    );
  if (npcMatch?.[1] !== undefined) {
    return {
      unitName: 'Northland Pioneer College',
      unitKind: 'school_district',
      officeTitle: 'Governing Board Member',
      bodyName: 'District Governing Board',
      seat: normalizedExplicitSeat ?? `District ${npcMatch[1]}`,
    };
  }
  const eacMatch = /^EAC\s+District\s*#?\s*(\d+)$/iu.exec(clean);
  if (eacMatch?.[1] !== undefined) {
    return {
      unitName: 'Eastern Arizona College',
      unitKind: 'school_district',
      officeTitle: 'Governing Board Member',
      bodyName: 'District Governing Board',
      seat: normalizedExplicitSeat ?? `District ${eacMatch[1]}`,
    };
  }
  const cochiseCollegeMatch =
    /^Cochise\s+(?:County\s+Community\s+)?College(?:\s+(?:District|Precinct)\s*#?\s*(\d+))?$/iu.exec(
      clean,
    );
  if (cochiseCollegeMatch !== null) {
    const rawSeat =
      normalizedExplicitSeat ??
      (cochiseCollegeMatch[1] !== undefined ? `Precinct ${cochiseCollegeMatch[1]}` : null);
    const precinctSeat =
      rawSeat !== null ? rawSeat.replace(/^District\s+(\d+)$/iu, 'Precinct $1') : null;
    return {
      unitName: 'Cochise County Community College District',
      unitKind: 'school_district',
      officeTitle: 'Governing Board Member',
      bodyName: 'District Governing Board',
      seat: precinctSeat,
    };
  }
  if (/\b(?:Community\s+College|Arizona\s+Western\s+College)\b/iu.test(clean)) {
    const seatMatch = /\s+(?:District|Precinct)\s*#?\s*(\d+)$/iu.exec(clean);
    const baseCollege = words(clean.replace(/\s+(?:District|Precinct)\s*#?\s*\d+$/iu, ''));
    return {
      unitName: baseCollege,
      unitKind: 'school_district',
      officeTitle: 'Governing Board Member',
      bodyName: 'District Governing Board',
      seat:
        normalizedExplicitSeat ??
        (seatMatch?.[1] !== undefined ? `Precinct ${seatMatch[1]}` : null),
    };
  }

  // Career & Technical Education Districts (CTEDs: MICTED, VACTE, NAVIT, NATIVE, GIFT, CAVIT, CVIT, EVIT, STEDY, WAVE)
  const ctedPrefix = /^(MICTED|VACTE|NAVIT|NATIVE|GIFT)\s*(?:[-–—]\s*)?(.+)$/iu.exec(clean);
  if (ctedPrefix?.[1] !== undefined && ctedPrefix[2] !== undefined) {
    const code = ctedPrefix[1].toUpperCase();
    const memberDistrict = words(ctedPrefix[2]);
    const ctedNames: Readonly<Record<string, string>> = {
      MICTED: 'Mountain Institute Career Technical Education District',
      VACTE: 'Valley Academy for Career and Technology Education',
      NAVIT: 'Northeast Arizona Technological Institute of Vocational Education',
      NATIVE: 'Northern Arizona Vocational Institute of Technology',
      GIFT: 'Gila Institute for Technology',
    };
    return {
      unitName: ctedNames[code] ?? code,
      unitKind: 'school_district',
      officeTitle: 'Governing Board Member',
      bodyName: 'Governing Board',
      seat: normalizedExplicitSeat ?? memberDistrict,
    };
  }
  if (
    /\b(?:Institute\s+of\s+Technology|Technical\s+Education\s+District|Technology\s+District|Vocational\s+Education|JTED|CTED)\b/iu.test(
      clean,
    )
  ) {
    return {
      unitName: words(clean),
      unitKind: 'school_district',
      officeTitle: 'Governing Board Member',
      bodyName: 'Governing Board',
      seat: normalizedExplicitSeat,
    };
  }

  // K-12 school districts (USD, ESD, JUSD, UHSD, SD, or known Yavapai school-letter short names)
  const schoolShortNames = new Set(['hillside', 'kirkland', 'seligman']);
  if (
    /\b(?:JUSD|UHSD|USD|ESD|School\s+District|Unified|Elementary|Union\s+High|SD)\b/iu.test(
      clean,
    ) ||
    (county === 'Yavapai' && schoolShortNames.has(clean.toLowerCase()))
  ) {
    let expanded = clean
      .replace(/\bJUSD\b/gu, 'Joint Unified School District')
      .replace(/\bUHSD\b/gu, 'Union High School District')
      .replace(/\bUSD\b/gu, 'Unified School District')
      .replace(/\bESD\b/gu, 'Elementary School District')
      .replace(/\bSD\b/gu, 'School District');
    if (schoolShortNames.has(clean.toLowerCase())) {
      expanded =
        clean.toLowerCase() === 'seligman'
          ? 'Seligman Unified School District'
          : `${clean} Elementary School District`;
    }
    return {
      unitName: words(expanded),
      unitKind: 'school_district',
      officeTitle: 'Governing Board Member',
      bodyName: 'Governing Board',
      seat: normalizedExplicitSeat,
    };
  }

  // Special districts (Fire, DWID, DWWID, Sanitary, Road, Hospital, Water, Pest)
  const specialName = clean
    .replace(/\bDWID$/u, 'Domestic Water Improvement District')
    .replace(/\bDWWID$/u, 'Domestic Wastewater Improvement District')
    .replace(/\bREMD$/u, 'Road Enhancement Maintenance District')
    .replace(/\bRIMD$/u, 'Road Improvement and Maintenance District')
    .replace(/\bSunsites\/Pearce\b/iu, 'Sunsites-Pearce')
    .replace(/\bRound\s+Valley\/Oxbow\s+Estates\b/iu, 'Round Valley-Oxbow Estates')
    .replace(/^Safford\s+Rural\s+Fire$/iu, 'Safford Rural Fire District')
    .replace(/^Misty\s+Mountain$/iu, 'Misty Mountain Domestic Water Improvement District')
    .replace(/^Heber\s+Overgaard\s+Sanitary\s+District$/iu, 'Heber-Overgaard Sanitary District')
    .replace(/^Mt\.\s+Graham\s+Hospital\s+District$/iu, 'Mount Graham Hospital District');

  return {
    unitName: words(specialName),
    unitKind: 'special_district',
    officeTitle: 'Board Member',
    bodyName: 'Board of Directors',
    seat: normalizedExplicitSeat,
  };
}

const AZ_MONTH_MAP: Readonly<Record<string, string>> = {
  january: '01',
  february: '02',
  march: '03',
  april: '04',
  may: '05',
  june: '06',
  july: '07',
  august: '08',
  september: '09',
  october: '10',
  november: '11',
  december: '12',
};

function parseAzMonthDayYear(month: string, day: string, year: string): string | null {
  const mm = AZ_MONTH_MAP[month.toLowerCase()];
  if (mm === undefined) return null;
  const iso = `${year}-${mm}-${day.padStart(2, '0')}`;
  return IsoDateSchema.safeParse(iso).success ? iso : null;
}

/**
 * Extracts explicit term start/end dates printed in a resolution (for sanitary, road, and hospital
 * districts whose statutory start date depends on declaration unless explicitly printed).
 */
export function extractPrintedAzTermDates(rawText: string): {
  readonly termStart: string | null;
  readonly termEnd: string | null;
} {
  const flat = words(rawText.replace(/\n/gu, ' '));
  const rangeRe =
    /\b(?:terms?\s+(?:beginning|commencing|starting|from)|from)\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),?\s+(\d{4})\s+(?:through|to|until|ending)\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),?\s+(\d{4})\b/iu;
  const rangeMatch = rangeRe.exec(flat);
  if (
    rangeMatch?.[1] &&
    rangeMatch[2] &&
    rangeMatch[3] &&
    rangeMatch[4] &&
    rangeMatch[5] &&
    rangeMatch[6]
  ) {
    return {
      termStart: parseAzMonthDayYear(rangeMatch[1], rangeMatch[2], rangeMatch[3]),
      termEnd: parseAzMonthDayYear(rangeMatch[4], rangeMatch[5], rangeMatch[6]),
    };
  }
  const startMatch =
    /\b(?:terms?\s+(?:beginning|commencing|starting)|takes?\s+office\s+on)\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),?\s+(\d{4})\b/iu.exec(
      flat,
    );
  const endMatch =
    /\b(?:terms?\s+(?:ending|expiring|through)|until)\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),?\s+(\d{4})\b/iu.exec(
      flat,
    );
  return {
    termStart:
      startMatch?.[1] && startMatch[2] && startMatch[3]
        ? parseAzMonthDayYear(startMatch[1], startMatch[2], startMatch[3])
        : null,
    termEnd:
      endMatch?.[1] && endMatch[2] && endMatch[3]
        ? parseAzMonthDayYear(endMatch[1], endMatch[2], endMatch[3])
        : null,
  };
}

/**
 * Computes statutory Arizona board term start/end dates by district type:
 * - Fire boards (A.R.S. § 48-803(G), § 48-852(E)): first day of the month next following election
 *   (December 1 of the election year -> November 30, N years later). Never January 1.
 * - Sanitary, road, and hospital boards: use the date printed on the paper; without one, leave
 *   the date open (`null`).
 * - School, CTED, and community college boards (A.R.S. §§ 15-424(B), 15-1441): January 1 next
 *   following election -> December 31, N years later.
 */
export function computeTermDates(
  electionDate: string,
  termYears: number,
  unit: Pick<NormalizedAzUnit, 'unitName' | 'unitKind'>,
  printed: { readonly termStart: string | null; readonly termEnd: string | null } = {
    termStart: null,
    termEnd: null,
  },
): { readonly termStart: string | null; readonly termEnd: string | null } {
  const electionYear = Number(electionDate.slice(0, 4));
  const electionMonth = Number(electionDate.slice(5, 7));

  if (unit.unitKind === 'special_district' && /\bfire\b/iu.test(unit.unitName)) {
    const startYear = electionMonth === 12 ? electionYear + 1 : electionYear;
    const startMonth = electionMonth === 12 ? 1 : electionMonth + 1;
    const startIso = `${String(startYear)}-${String(startMonth).padStart(2, '0')}-01`;
    const endDate = new Date(Date.UTC(startYear + termYears, startMonth - 1, 0));
    const endIso = endDate.toISOString().slice(0, 10);
    return { termStart: startIso, termEnd: endIso };
  }

  if (
    unit.unitKind === 'special_district' &&
    /\b(?:sanitary|road|rimd|remd|hospital|health\s+care)\b/iu.test(unit.unitName)
  ) {
    const validPrintedStart =
      printed.termStart !== null && printed.termStart >= electionDate ? printed.termStart : null;
    const validPrintedEnd =
      printed.termEnd !== null && printed.termEnd > electionDate ? printed.termEnd : null;
    return {
      termStart: validPrintedStart,
      termEnd: validPrintedEnd,
    };
  }

  return {
    termStart: `${String(electionYear + 1)}-01-01`,
    termEnd: `${String(electionYear + termYears)}-12-31`,
  };
}

function isActiveTermEnd(termEnd: string, readOn: string): boolean {
  return termEnd >= AZ_UNOPPOSED_MIN_TERM_END && !isTermEndBeyondReaderFloor(termEnd, readOn);
}

/**
 * Converts one Arizona cancellation resolution / appointment text into active `DirectoryRow`
 * entries, dropping expired 2024 two-year seats, write-in placeholders, and any PII.
 */
export function azUnopposedRowsFromNotice(
  rawText: string,
  meta: {
    readonly county: string;
    readonly electionDate: string;
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly defaultTermYears?: number;
  },
): {
  readonly rows: readonly DirectoryRow[];
  readonly vacancies: readonly VacancySignal[];
  readonly rejected: readonly RejectedContest[];
  readonly skippedExpired: number;
  readonly strippedPiiCount: number;
} {
  if (!IsoDateSchema.safeParse(meta.readOn).success) {
    return { rows: [], vacancies: [], rejected: [], skippedExpired: 0, strippedPiiCount: 0 };
  }

  const parsed = parseCancellationNotice('az-cancellation', rawText, {
    jurisdiction: `${meta.county} County`,
    electionDate: meta.electionDate,
    sourceUrl: meta.sourceUrl,
  });
  const printedDates = extractPrintedAzTermDates(rawText);
  const electionYear = Number(meta.electionDate.slice(0, 4));

  const rows: DirectoryRow[] = [];
  let skippedExpired = 0;
  const seen = new Set<string>();

  for (const winner of parsed.winners) {
    if (
      WRITE_IN_GUARD_RE.test(winner.candidateName) ||
      WRITE_IN_GUARD_RE.test(winner.officeTitle) ||
      containsPii(winner.candidateName) ||
      containsPii(winner.officeTitle) ||
      containsPii(winner.quote)
    ) {
      continue;
    }

    const holder = winner.holder ?? holderName(winner.candidateName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(winner.candidateName, holder)
    ) {
      continue;
    }

    const unit = normalizeAzDistrictUnit(winner.officeTitle, winner.seat, meta.county);
    const termYears = winner.termYears ?? meta.defaultTermYears ?? 4;
    const { termStart, termEnd } = computeTermDates(
      meta.electionDate,
      termYears,
      unit,
      printedDates,
    );
    const expiryCheckDate = termEnd ?? `${String(electionYear + termYears)}-12-31`;
    if (!isActiveTermEnd(expiryCheckDate, meta.readOn)) {
      skippedExpired += 1;
      continue;
    }

    // Join/deduplicate by (county, body, seat, holder) so dual-board holders stay on both boards.
    const dedupKey = `${meta.county.toLowerCase()}|${unit.unitName.toLowerCase()}|${(unit.seat ?? '').toLowerCase()}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    const quoteParts = [
      `${meta.county} County`,
      unit.unitName,
      unit.seat === null ? unit.bodyName : `${unit.bodyName} (${unit.seat})`,
      holder.full,
      termEnd !== null
        ? `Appointed as if elected (${String(termYears)}-year term through ${termEnd})`
        : `Appointed as if elected (${String(termYears)}-year term)`,
    ];

    rows.push(
      directoryRow({
        directory: AZ_UNOPPOSED_BOARDS.key,
        unit: {
          state: 'AZ',
          name: unit.unitName,
          kind: unit.unitKind,
          county: meta.county,
        },
        officeTitle: unit.officeTitle,
        bodyName: unit.bodyName,
        seat: unit.seat,
        holder,
        termStart,
        termEnd,
        termYears,
        selection: 'elected',
        sourceUrl: meta.sourceUrl,
        quote: quoteParts.join(' | '),
        readOn: meta.readOn,
      }),
    );
  }

  return {
    rows,
    vacancies: parsed.vacancies,
    rejected: parsed.rejected,
    skippedExpired,
    strippedPiiCount: parsed.strippedPiiCount,
  };
}

export type AzAgendaPlanItem = {
  readonly county: 'Yavapai' | 'Navajo' | 'Graham' | 'Cochise' | 'Yuma' | 'Pinal';
  readonly clientId: string;
  readonly electionDate: string;
  readonly agendaSeq: string | null;
  readonly itemSeq: string;
  readonly month: number;
  readonly year: number;
  readonly label: string;
  readonly allowMemoFallback?: boolean;
};

/**
 * Verified Board of Supervisors cancellation and appointment agenda items for Yavapai, Navajo,
 * and Graham counties across the 2024 and 2026 election cycles.
 * 2026 items appear before 2024 items so newer cycles take precedence when merging overlapping seats.
 */
export const AZ_UNOPPOSED_AGENDA_ITEMS: readonly AzAgendaPlanItem[] = [
  // Yavapai County (id 92827): 2026 agendas 2039 & 2038, 2024 agenda 1932
  {
    county: 'Yavapai',
    clientId: AZ_DESTINY_COUNTY_IDS.Yavapai,
    electionDate: '2026-11-03',
    agendaSeq: '2039',
    itemSeq: '20727',
    month: 8,
    year: 2026,
    label: 'Yavapai 2026 Resolutions 2178 and 2179 (Fire and Special Districts)',
  },
  {
    county: 'Yavapai',
    clientId: AZ_DESTINY_COUNTY_IDS.Yavapai,
    electionDate: '2026-11-03',
    agendaSeq: '2038',
    itemSeq: '20861',
    month: 8,
    year: 2026,
    label: 'Yavapai 2026 School Superintendent Cancellation Letter',
  },
  {
    county: 'Yavapai',
    clientId: AZ_DESTINY_COUNTY_IDS.Yavapai,
    electionDate: '2024-11-05',
    agendaSeq: '1932',
    itemSeq: '18576',
    month: 8,
    year: 2024,
    label: 'Yavapai 2024 Resolutions 2138 and 2139 (Fire and Special Districts)',
  },
  {
    county: 'Yavapai',
    clientId: AZ_DESTINY_COUNTY_IDS.Yavapai,
    electionDate: '2024-11-05',
    agendaSeq: '1932',
    itemSeq: '18587',
    month: 8,
    year: 2024,
    label: 'Yavapai 2024 School Superintendent Cancellation Letter',
  },

  // Navajo County (id 62825): 2026 cancellation resolutions & 2024 agenda 337 + CCD 4239
  {
    county: 'Navajo',
    clientId: AZ_DESTINY_COUNTY_IDS.Navajo,
    electionDate: '2026-11-03',
    agendaSeq: null,
    itemSeq: '1000884',
    month: 8,
    year: 2026,
    label: 'Navajo 2026 School Governing Board Cancellations',
  },
  {
    county: 'Navajo',
    clientId: AZ_DESTINY_COUNTY_IDS.Navajo,
    electionDate: '2026-11-03',
    agendaSeq: null,
    itemSeq: '1000894',
    month: 8,
    year: 2026,
    label: 'Navajo 2026 DWID Cancellations',
  },
  {
    county: 'Navajo',
    clientId: AZ_DESTINY_COUNTY_IDS.Navajo,
    electionDate: '2026-11-03',
    agendaSeq: null,
    itemSeq: '1000895',
    month: 8,
    year: 2026,
    label: 'Navajo 2026 Fire District Cancellations',
  },
  {
    county: 'Navajo',
    clientId: AZ_DESTINY_COUNTY_IDS.Navajo,
    electionDate: '2026-11-03',
    agendaSeq: null,
    itemSeq: '1000896',
    month: 8,
    year: 2026,
    label: 'Navajo 2026 Sanitary District Cancellations',
  },
  {
    county: 'Navajo',
    clientId: AZ_DESTINY_COUNTY_IDS.Navajo,
    electionDate: '2026-11-03',
    agendaSeq: null,
    itemSeq: '1000919',
    month: 8,
    year: 2026,
    label: 'Navajo 2026 Hospital and Community College District Cancellations',
  },
  {
    county: 'Navajo',
    clientId: AZ_DESTINY_COUNTY_IDS.Navajo,
    electionDate: '2026-11-03',
    agendaSeq: null,
    itemSeq: '1000968',
    month: 9,
    year: 2026,
    label: 'Navajo 2026 Blue Ridge USD Cancellation',
  },
  {
    county: 'Navajo',
    clientId: AZ_DESTINY_COUNTY_IDS.Navajo,
    electionDate: '2024-11-05',
    agendaSeq: '337',
    itemSeq: '4182',
    month: 8,
    year: 2024,
    label: 'Navajo 2024 Resolution 29-2024 Schools',
  },
  {
    county: 'Navajo',
    clientId: AZ_DESTINY_COUNTY_IDS.Navajo,
    electionDate: '2024-11-05',
    agendaSeq: '337',
    itemSeq: '4184',
    month: 8,
    year: 2024,
    label: 'Navajo 2024 Resolution 30-2024 Sanitary Districts',
  },
  {
    county: 'Navajo',
    clientId: AZ_DESTINY_COUNTY_IDS.Navajo,
    electionDate: '2024-11-05',
    agendaSeq: '337',
    itemSeq: '4185',
    month: 8,
    year: 2024,
    label: 'Navajo 2024 Resolution 31-2024 Fire Districts',
  },
  {
    county: 'Navajo',
    clientId: AZ_DESTINY_COUNTY_IDS.Navajo,
    electionDate: '2024-11-05',
    agendaSeq: '337',
    itemSeq: '4186',
    month: 8,
    year: 2024,
    label: 'Navajo 2024 Resolution 32-2024 DWID',
  },
  {
    county: 'Navajo',
    clientId: AZ_DESTINY_COUNTY_IDS.Navajo,
    electionDate: '2024-11-05',
    agendaSeq: '337',
    itemSeq: '4187',
    month: 8,
    year: 2024,
    label: 'Navajo 2024 Resolution 33-2024 Hospital District',
  },
  {
    county: 'Navajo',
    clientId: AZ_DESTINY_COUNTY_IDS.Navajo,
    electionDate: '2024-11-05',
    agendaSeq: null,
    itemSeq: '4239',
    month: 9,
    year: 2024,
    label: 'Navajo 2024 Northland Pioneer College Cancellation',
  },

  // Graham County (id 47242): 2026 memo/appointments & 2024 cancelable districts
  {
    county: 'Graham',
    clientId: AZ_DESTINY_COUNTY_IDS.Graham,
    electionDate: '2026-11-03',
    agendaSeq: null,
    itemSeq: '1396',
    month: 9,
    year: 2026,
    label: 'Graham 2026 Uncontested District Races Memo (EAC and Safford Rural Fire)',
    allowMemoFallback: true,
  },
  {
    county: 'Graham',
    clientId: AZ_DESTINY_COUNTY_IDS.Graham,
    electionDate: '2026-11-03',
    agendaSeq: null,
    itemSeq: '1453',
    month: 11,
    year: 2026,
    label: 'Graham 2026 Safford Rural Fire District Appointments',
  },
  {
    county: 'Graham',
    clientId: AZ_DESTINY_COUNTY_IDS.Graham,
    electionDate: '2026-11-03',
    agendaSeq: null,
    itemSeq: '1380',
    month: 9,
    year: 2026,
    label: 'Graham 2026 Uncontested Races List (scanned packet if image-only)',
  },
  {
    county: 'Graham',
    clientId: AZ_DESTINY_COUNTY_IDS.Graham,
    electionDate: '2024-11-05',
    agendaSeq: null,
    itemSeq: '508',
    month: 9,
    year: 2024,
    label: 'Graham 2024 Cancelable Special District Races',
  },

  // Cochise County (id 26244): 2026 & 2024 school and special taxing district cancellations
  {
    county: 'Cochise',
    clientId: AZ_DESTINY_COUNTY_IDS.Cochise,
    electionDate: '2026-11-03',
    agendaSeq: '3410',
    itemSeq: '9732',
    month: 8,
    year: 2026,
    label: 'Cochise 2026 Resolution 26-30 Cancelling School Board Elections',
  },
  {
    county: 'Cochise',
    clientId: AZ_DESTINY_COUNTY_IDS.Cochise,
    electionDate: '2026-11-03',
    agendaSeq: '3404',
    itemSeq: '9692',
    month: 8,
    year: 2026,
    label: 'Cochise 2026 Resolution 26-29 Cancelling Special Taxing District Elections',
  },
  {
    county: 'Cochise',
    clientId: AZ_DESTINY_COUNTY_IDS.Cochise,
    electionDate: '2024-11-05',
    agendaSeq: '2810',
    itemSeq: '7913',
    month: 9,
    year: 2024,
    label: 'Cochise 2024 Resolution 24-22 Cancelling Special District Elections',
  },
  {
    county: 'Cochise',
    clientId: AZ_DESTINY_COUNTY_IDS.Cochise,
    electionDate: '2024-11-05',
    agendaSeq: '2795',
    itemSeq: '7879',
    month: 8,
    year: 2024,
    label: 'Cochise 2024 Resolution 24-16 Cancelling School Board Elections',
  },

  // Yuma County (id 98622): 2026 & 2024 school, special district, and college cancellations
  {
    county: 'Yuma',
    clientId: AZ_DESTINY_COUNTY_IDS.Yuma,
    electionDate: '2026-11-03',
    agendaSeq: '1736',
    itemSeq: '14584',
    month: 9,
    year: 2026,
    label: 'Yuma 2026 Cancelled School Board and Special District Elections',
  },
  {
    county: 'Yuma',
    clientId: AZ_DESTINY_COUNTY_IDS.Yuma,
    electionDate: '2024-11-05',
    agendaSeq: '1579',
    itemSeq: '13176',
    month: 9,
    year: 2024,
    label: 'Yuma 2024 Exhibit A Supplemental School Board Cancellations',
  },
  {
    county: 'Yuma',
    clientId: AZ_DESTINY_COUNTY_IDS.Yuma,
    electionDate: '2024-11-05',
    agendaSeq: '1576',
    itemSeq: '13025',
    month: 8,
    year: 2024,
    label: 'Yuma 2024 Exhibits A and B School and College Cancellations',
  },

  // Pinal County (id 74625): 2026 Resolution 082626-ED-01 (all boards)
  {
    county: 'Pinal',
    clientId: AZ_DESTINY_COUNTY_IDS.Pinal,
    electionDate: '2026-11-03',
    agendaSeq: '233',
    itemSeq: '2300',
    month: 8,
    year: 2026,
    label: 'Pinal 2026 Resolution 082626-ED-01 Cancelling Political Subdivision Elections',
  },
];

/** Builds the canonical AgendaQuick agenda page URL (`dsp=ag`) for a county agenda `seq`. */
export function destinyAgendaUrl(clientId: string, year: number, agendaSeq: string): string {
  return `${AZ_DESTINY_BASE_URL}/agenda_publish.cfm?mt=ALL&id=${clientId}&dsp=ag&get_year=${String(year)}&seq=${agendaSeq}`;
}

/** Builds a direct AgendaQuick item URL (`dsp=agm`) compatible with archive-search links. */
export function destinyArchiveItemUrl(item: AzAgendaPlanItem): string {
  return `${AZ_DESTINY_BASE_URL}/agenda_publish.cfm?dsp=agm&seq=${item.itemSeq}&rev=0&id=${item.clientId}&form_type=AG_MEMO&beg_meetmth=1&beg_meetyr=${String(item.year)}&end_meetmth=12&end_meetyr=${String(item.year)}&mt=ALL&sstr=cancel&dept=ALL&hartkeywords=&sortby=f.form_num%2C+f.rev_num&fp=ADVSRCH&StartRow=1`;
}

function filterActiveSnapshotRows(
  rows: readonly DirectoryRow[],
  today: string,
): readonly DirectoryRow[] {
  return rows.filter((row) => row.termEnd === null || isActiveTermEnd(row.termEnd, today));
}

async function loadLastGoodRows(
  ctx: RunContext,
  explicit?: readonly DirectoryRow[],
): Promise<readonly DirectoryRow[] | null> {
  const raw =
    explicit !== undefined && explicit.length > 0
      ? explicit
      : await ctx.bucket
          .getJson(SNAPSHOT_KEY, SnapshotSchema)
          .then((saved) => (saved !== null && saved.rows.length > 0 ? saved.rows : null))
          .catch(() => null);
  if (raw === null) return null;
  const active = filterActiveSnapshotRows(raw, ctx.today);
  return active.length > 0 ? active : null;
}

async function saveLastGoodRows(ctx: RunContext, rows: readonly DirectoryRow[]): Promise<void> {
  if (rows.length === 0) return;
  try {
    await ctx.bucket.putJson(
      SNAPSHOT_KEY,
      { version: 1, savedAt: ctx.now.toISOString(), rows: [...rows] },
      SnapshotSchema,
    );
  } catch {
    // Non-fatal: snapshot persistence should never fail an otherwise valid read.
  }
}

function preservedRead(
  directory: string,
  previousRows: readonly DirectoryRow[],
  failedUrls: readonly string[],
): DirectoryRead {
  const clean = cleanRows(previousRows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 0, clean.droppedContact, 0),
    refused: [],
    failed: [...failedUrls],
    unreadLines: [],
  };
}

/**
 * Fetches and parses active Yavapai, Navajo, and Graham County Board of Supervisors unopposed
 * election-cancellation appointments via AgendaQuick (`public.destinyhosted.com`).
 */
async function streamTransientAz(
  ctx: RunContext,
  url: string,
  maxBytes: number,
): Promise<
  | {
      readonly kind: 'ok';
      readonly bytes: Buffer;
      readonly finalUrl: string;
      readonly contentType: string | null;
    }
  | FetchFailure
> {
  const parts: Uint8Array[] = [];
  let contentType: string | null = null;
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'AZ',
      class: 'adapter',
      transientStream: true,
      maxBytes,
    },
    async (body, meta) => {
      contentType = meta.contentType;
      for await (const part of body) {
        if (!(part instanceof Uint8Array)) return 'abort';
        parts.push(part);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return failureOf(url, result);
  if (result.status !== 200 || result.aborted) return { kind: 'fetch_error', url };
  return {
    kind: 'ok',
    bytes: Buffer.concat(parts),
    finalUrl: result.finalUrl || url,
    contentType,
  };
}

export async function readAzUnopposedBoards(
  ctx: RunContext,
  options: {
    readonly items?: readonly AzAgendaPlanItem[];
    readonly previousRows?: readonly DirectoryRow[];
    readonly extractPdf?: AzPdfTextExtractor;
  } = {},
): Promise<DirectoryRead> {
  const directory = AZ_UNOPPOSED_BOARDS.key;
  const plan = options.items ?? AZ_UNOPPOSED_AGENDA_ITEMS;
  const extractPdf = options.extractPdf ?? extractAzPdfLines;

  // Step 1: Fetch distinct agendas once to resolve exact item links (agenda -> item -> files).
  const itemHrefByKey = new Map<string, string>();
  const agendaKeys = new Map<
    string,
    { readonly clientId: string; readonly year: number; readonly agendaSeq: string }
  >();
  for (const item of plan) {
    if (item.agendaSeq !== null) {
      const aKey = `${item.clientId}:${String(item.year)}:${item.agendaSeq}`;
      if (!agendaKeys.has(aKey)) {
        agendaKeys.set(aKey, {
          clientId: item.clientId,
          year: item.year,
          agendaSeq: item.agendaSeq,
        });
      }
    }
  }

  let pagesFetched = 0;
  const failed: string[] = [];
  const refused: string[] = [];
  const unread: string[] = [];
  let firstFailure: FetchFailure | null = null;
  let firstRefusal: FetchFailure | null = null;

  for (const [aKey, spec] of agendaKeys) {
    const url = destinyAgendaUrl(spec.clientId, spec.year, spec.agendaSeq);
    const page = await streamTransientAz(ctx, url, MAX_HTML_BYTES);
    if (page.kind !== 'ok') {
      if (page.kind === 'refused') {
        refused.push(url);
        firstRefusal ??= page;
      } else {
        failed.push(url);
        firstFailure ??= page;
      }
      continue;
    }
    pagesFetched += 1;
    const html = new TextDecoder('utf-8').decode(page.bytes);
    for (const ref of parseDestinyAgendaItems(html)) {
      itemHrefByKey.set(`${aKey}:${ref.seq}`, ref.href);
    }
  }

  // Step 2: Fetch each agenda item page, discover PDF attachments (or inline memo body), and parse.
  const allRows: DirectoryRow[] = [];
  const seenKeys = new Set<string>();
  const decoder = new TextDecoder('utf-8');

  for (const item of plan) {
    const aKey =
      item.agendaSeq !== null ? `${item.clientId}:${String(item.year)}:${item.agendaSeq}` : null;
    const itemUrl =
      (aKey !== null ? itemHrefByKey.get(`${aKey}:${item.itemSeq}`) : undefined) ??
      destinyArchiveItemUrl(item);

    const itemPage = await streamTransientAz(ctx, itemUrl, MAX_HTML_BYTES);
    if (itemPage.kind !== 'ok') {
      if (itemPage.kind === 'refused') {
        refused.push(itemUrl);
        firstRefusal ??= itemPage;
      } else {
        failed.push(itemUrl);
        firstFailure ??= itemPage;
      }
      continue;
    }
    pagesFetched += 1;

    const itemHtml = decoder.decode(itemPage.bytes);
    const attachments = parseDestinyAttachmentPaths(itemHtml);

    if (attachments.length === 0 && item.allowMemoFallback === true) {
      const memoText = extractDestinyMemoBodyText(itemHtml);
      const parsed = azUnopposedRowsFromNotice(memoText, {
        county: item.county,
        electionDate: item.electionDate,
        sourceUrl: itemPage.finalUrl,
        readOn: ctx.today,
      });
      for (const row of parsed.rows) {
        const key = `${(row.unit.county ?? '').toLowerCase()}|${row.unit.name.toLowerCase()}|${(row.seat ?? '').toLowerCase()}|${(row.holder?.full ?? '').toLowerCase()}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        allRows.push(row);
      }
      continue;
    }

    for (const fileUrl of attachments) {
      const file = await streamTransientAz(ctx, fileUrl, MAX_PDF_BYTES);
      if (file.kind !== 'ok') {
        if (file.kind === 'refused') {
          refused.push(fileUrl);
          firstRefusal ??= file;
        } else {
          failed.push(fileUrl);
          firstFailure ??= file;
        }
        continue;
      }
      if (isHtmlAtPdfUrl(file.finalUrl, file.contentType, file.bytes, true)) {
        unread.push(`${item.label} | html_at_pdf`);
        continue;
      }
      pagesFetched += 1;

      let pdfText: string;
      try {
        pdfText = await extractPdf(file.bytes);
      } catch {
        unread.push(`${item.label} | pdf_extract_failed`);
        continue;
      }

      if (words(pdfText.replace(/===\s*PAGE\s+\d+\s*===/gu, '')).length < MIN_READABLE_PDF_CHARS) {
        unread.push(`${item.label} | scanned_image_pdf`);
        continue;
      }

      const parsed = azUnopposedRowsFromNotice(pdfText, {
        county: item.county,
        electionDate: item.electionDate,
        sourceUrl: file.finalUrl,
        readOn: ctx.today,
      });
      for (const rej of parsed.rejected) {
        unread.push(`${item.county} | ${rej.officeTitle} | ${rej.reason}`);
      }
      for (const row of parsed.rows) {
        const key = `${(row.unit.county ?? '').toLowerCase()}|${row.unit.name.toLowerCase()}|${(row.seat ?? '').toLowerCase()}|${(row.holder?.full ?? '').toLowerCase()}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        allRows.push(row);
      }
    }
  }

  const cleaned = cleanRows(allRows);
  if (cleaned.rows.length === 0) {
    const previous = await loadLastGoodRows(ctx, options.previousRows);
    if (previous !== null) return preservedRead(directory, previous, failed);
    if (firstRefusal !== null) return readFailure(directory, firstRefusal);
    if (firstFailure !== null) return readFailure(directory, firstFailure);
    return { kind: 'format', directory, url: AZ_UNOPPOSED_BOARDS_URL };
  }

  const sorted = [...cleaned.rows].sort((a, b) =>
    byteOrder(
      `${(a.unit.county ?? '').toLowerCase()}|${a.unit.name.toLowerCase()}|${(a.seat ?? '').toLowerCase()}|${(a.holder?.full ?? '').toLowerCase()}`,
      `${(b.unit.county ?? '').toLowerCase()}|${b.unit.name.toLowerCase()}|${(b.seat ?? '').toLowerCase()}|${(b.holder?.full ?? '').toLowerCase()}`,
    ),
  );

  await saveLastGoodRows(ctx, sorted);
  return {
    kind: 'ok',
    directory,
    rows: sorted,
    counts: countsOf(sorted, pagesFetched, cleaned.droppedContact, unread.length),
    refused,
    failed,
    unreadLines: withoutContact(unread),
  };
}
