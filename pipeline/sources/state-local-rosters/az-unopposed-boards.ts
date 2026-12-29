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
  name: 'Arizona County Board of Supervisors — Cancelled Election & Unopposed Board Appointments (Yavapai, Navajo, Graham)',
  publisher: 'Yavapai, Navajo, and Graham County Boards of Supervisors',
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
    'Reads official Board of Supervisors election-cancellation resolutions and unopposed appointment packets for Yavapai, Navajo, and Graham counties via AgendaQuick. Strips personal contact details at read time, rejects write-in labels, excludes ended 2024 two-year seats, and holds overfilled district lists.',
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

/**
 * Normalizes an Arizona district heading from county Board of Supervisors resolutions or school
 * superintendent letters into a canonical unit name, kind, office title, body name, and seat.
 */
export function normalizeAzDistrictUnit(
  rawOffice: string,
  explicitSeat: string | null,
  county: string,
): NormalizedAzUnit {
  const clean = words(rawOffice)
    .replace(/\bDistric\s+t\b/giu, 'District')
    .replace(/\bDist\.?$/iu, 'District')
    .replace(/\bDist\.?\s+/giu, 'District ');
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

  // Career & Technical Education Districts (CTEDs: MICTED, VACTE, NAVIT, NATIVE, GIFT)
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
      seat: explicitSeat ?? memberDistrict,
    };
  }

  // K-12 school districts (USD, ESD, JUSD, UHSD, SD, or known Yavapai school-letter short names)
  const schoolShortNames = new Set(['hillside', 'kirkland', 'seligman']);
  if (
    /\b(?:JUSD|UHSD|USD|ESD|School\s+District|SD)\b/iu.test(clean) ||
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
      seat: explicitSeat,
    };
  }

  // Special districts (Fire, DWID, DWWID, Sanitary, Road, Hospital)
  const specialName = clean
    .replace(/\bDWID$/u, 'Domestic Water Improvement District')
    .replace(/\bDWWID$/u, 'Domestic Wastewater Improvement District')
    .replace(/\bREMD$/u, 'Road Enhancement Maintenance District')
    .replace(/\bRIMD$/u, 'Road Improvement and Maintenance District')
    .replace(/^Safford\s+Rural\s+Fire$/iu, 'Safford Rural Fire District')
    .replace(/^Misty\s+Mountain$/iu, 'Misty Mountain Domestic Water Improvement District')
    .replace(/^Heber\s+Overgaard\s+Sanitary\s+District$/iu, 'Heber-Overgaard Sanitary District')
    .replace(/^Mt\.\s+Graham\s+Hospital\s+District$/iu, 'Mount Graham Hospital District');

  return {
    unitName: words(specialName),
    unitKind: 'special_district',
    officeTitle: 'Board Member',
    bodyName: 'Board of Directors',
    seat: explicitSeat,
  };
}

function computeTermDates(
  electionDate: string,
  termYears: number,
): { readonly termStart: string; readonly termEnd: string } {
  const electionYear = Number(electionDate.slice(0, 4));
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

    const termYears = winner.termYears ?? meta.defaultTermYears ?? 4;
    const { termStart, termEnd } = computeTermDates(meta.electionDate, termYears);
    if (!isActiveTermEnd(termEnd, meta.readOn)) {
      skippedExpired += 1;
      continue;
    }

    const unit = normalizeAzDistrictUnit(winner.officeTitle, winner.seat, meta.county);
    // Join/deduplicate by (county, body, seat, holder) so dual-board holders stay on both boards.
    const dedupKey = `${meta.county.toLowerCase()}|${unit.unitName.toLowerCase()}|${(unit.seat ?? '').toLowerCase()}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    const quoteParts = [
      `${meta.county} County`,
      unit.unitName,
      unit.seat === null ? unit.bodyName : `${unit.bodyName} (${unit.seat})`,
      holder.full,
      `Appointed as if elected (${String(termYears)}-year term through ${termEnd})`,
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
  readonly county: 'Yavapai' | 'Navajo' | 'Graham';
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
  return rows.filter((row) => row.termEnd !== null && isActiveTermEnd(row.termEnd, today));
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
