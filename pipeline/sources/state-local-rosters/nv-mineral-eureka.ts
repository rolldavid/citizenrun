// Official Nevada special-district rosters for Mineral County and Eureka County:
//
// 1. `nv-mineral-district-results`: Mineral County Clerk-Treasurer official election results page
//    (`mineralcountynv.us/government/clerk_treasurer/election.php`) for Mineral Television District
//    No. 1 (3 elected seats) and Walker Lake General Improvement District (2 elected seats).
//    Requires explicit official/certified results wording before seating winners and never retains
//    contact information.
// 2. `nv-eureka-districts`: Eureka County Television District page (`eurekacountynv.gov/
//    departments/tv-district/`, 5 seats) paired with the Eureka County Boards PDF
//    (`euco-boards-updated-01-14-25.pdf`, Eureka Conservation District active supervisors with terms
//    ending 2027 or later; drops expired 2026 terms, skips ex-officio Devil's Gate GID, and reads
//    ONLY board name, member name, and term year while strictly stripping private email addresses,
//    phone numbers, and street addresses in memory).
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { streamTransient } from './batch23-shared.ts';
import { extractPdfLinesFromBytes } from './county-local-directories.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnit } from './types.ts';

export const SOURCE_IDS = ['nv-mineral-district-results', 'nv-eureka-districts'] as const;

export const NV_MINERAL_ELECTION_URL =
  'https://www.mineralcountynv.us/government/clerk_treasurer/election.php';
export const NV_EUREKA_TV_URL = 'https://www.eurekacountynv.gov/departments/tv-district/';
export const NV_EUREKA_BOARDS_PDF_URL =
  'https://www.eurekacountynv.gov/media/v24fotim/euco-boards-updated-01-14-25.pdf';

export const NV_MINERAL_DISTRICT_RESULTS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'NV',
  name: 'Mineral County Clerk-Treasurer Election Results (TV and Water Districts)',
  publisher: 'Mineral County Clerk-Treasurer',
  url: NV_MINERAL_ELECTION_URL,
  hosts: ['www.mineralcountynv.us'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'termStart', 'termEnd', 'selection'],
  notes:
    'Streams the Mineral County Clerk-Treasurer official election results page in memory to extract elected trustees for Mineral Television District 1 (3 seats) and Walker Lake General Improvement District (2 seats).',
};

export const NV_EUREKA_DISTRICTS: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'NV',
  name: 'Eureka County Television and Conservation District Boards',
  publisher: 'Eureka County, Nevada',
  url: NV_EUREKA_TV_URL,
  hosts: ['www.eurekacountynv.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'termEnd', 'selection'],
  notes:
    'Reads Eureka County Television District trustees from the official county page and active Eureka Conservation District supervisors (terms ending 2027+) from the county boards list PDF; strips all private emails, phones, and addresses at parse and skips ex-officio Devil’s Gate GID.',
};

const MAX_HTML_BYTES = 2_000_000;
const MAX_PDF_BYTES = 8_000_000;
const IsoDateSchema = z.iso.date();

const MINERAL_TV_UNIT: DirectoryUnit = {
  state: 'NV',
  name: 'Mineral Television District 1',
  kind: 'special_district',
  county: 'Mineral County',
};

const WALKER_LAKE_UNIT: DirectoryUnit = {
  state: 'NV',
  name: 'Walker Lake (Water) General Improvement District',
  kind: 'special_district',
  county: 'Mineral County',
};

const EUREKA_TV_UNIT: DirectoryUnit = {
  state: 'NV',
  name: 'Eureka County Television District',
  kind: 'special_district',
  county: 'Eureka County',
};

const EUREKA_CONSERVATION_UNIT: DirectoryUnit = {
  state: 'NV',
  name: 'Eureka Conservation District',
  kind: 'special_district',
  county: 'Eureka County',
};

const SKIP_STAFF_RE =
  /\b(?:secretary|clerk|manager|director\s+of|coordinator|staff|engineer|attorney|technician|administrator|vacant|open|tbd|none|county\s+commissioner|ex[-\s]?officio)\b/iu;

function stripPii(raw: string): string {
  return words(
    raw
      .replace(/\S+@\S+/gu, ' ')
      .replace(/https?:\/\/\S+/giu, ' ')
      .replace(/\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/gu, ' ')
      .replace(/\b(?:p\.?o\.?\s*box|box)\s+\d+\b.*/giu, ' ')
      .replace(
        /\b\d{1,5}\s+[A-Za-z0-9 .'-]+\b(?:st|street|rd|road|ave|avenue|dr|drive|ln|lane|way|hwy|highway|blvd)\b.*/giu,
        ' ',
      ),
  );
}

/**
 * Parses the Mineral County Clerk-Treasurer November 2026 election results page HTML for
 * Mineral Television District 1 (3 seats) and Walker Lake General Improvement District (2 seats).
 */
export function parseMineralDistrictResultsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): DirectoryRead {
  const directory = NV_MINERAL_DISTRICT_RESULTS.key;
  if (!IsoDateSchema.safeParse(source.readOn).success) {
    return { kind: 'format', directory, url: source.sourceUrl };
  }

  const $ = load(html);
  $('script, style, noscript, nav, footer, header').remove();
  const lines: string[] = [];
  $('h1, h2, h3, h4, h5, p, li, tr, div').each((_idx, el) => {
    const tag = el.tagName.toLowerCase();
    if (tag === 'tr') {
      const cells = $(el)
        .children('th, td')
        .toArray()
        .map((c) => words($(c).text()))
        .filter((c) => c !== '');
      if (cells.length >= 2) lines.push(cells.join(' | '));
      else if (cells.length === 1 && cells[0] !== undefined) lines.push(cells[0]);
      return;
    }
    if (tag === 'div' && $(el).children('h1, h2, h3, h4, h5, p, li, tr, table, div').length > 0) {
      return;
    }
    for (const part of $(el).text().split(/\r?\n/u)) {
      const clean = words(part);
      if (clean !== '') lines.push(clean);
    }
  });

  const fullText = lines.join('\n');
  // Refuse pages that carry no official/certified general election result marker.
  if (!/\b(?:official|certified|final)\b/iu.test(fullText)) {
    return { kind: 'format', directory, url: source.sourceUrl };
  }

  type ContestBucket = {
    readonly unit: DirectoryUnit;
    readonly officeTitle: string;
    readonly bodyName: string;
    readonly seats: number;
    readonly candidates: { readonly name: string; readonly votes: number }[];
  };

  let active: ContestBucket | null = null;
  const buckets: ContestBucket[] = [];

  for (const line of lines) {
    if (
      /mineral\s+(?:county\s+)?(?:tv|television)\s+(?:board|district)\s*(?:no\.?\s*#?\s*1|#?\s*1)?/iu.test(
        line,
      )
    ) {
      active = {
        unit: MINERAL_TV_UNIT,
        officeTitle: 'Board of Trustees',
        bodyName: 'Board of Trustees',
        seats: 3,
        candidates: [],
      };
      buckets.push(active);
      continue;
    }
    if (
      /walker\s+lake\s+(?:water\s+)?(?:general\s+improvement\s+district|gid|water\s+board)/iu.test(
        line,
      )
    ) {
      active = {
        unit: WALKER_LAKE_UNIT,
        officeTitle: 'Board of Trustees',
        bodyName: 'Board of Trustees',
        seats: 2,
        candidates: [],
      };
      buckets.push(active);
      continue;
    }
    // Exit active district contest at any other race header.
    if (
      /^(?:county\s+commissioner|school\s+(?:board|trustee)|justice\s+of\s+the\s+peace|hospital\s+trustee|question\s+\d|state\s+|u\.?s\.?\s+)/iu.test(
        line,
      )
    ) {
      active = null;
      continue;
    }
    if (active === null) continue;
    if (
      /^(?:vote\s+for|total\s+votes?|ballots\s+cast|over\s*votes?|under\s*votes?|precincts)/iu.test(
        line,
      )
    ) {
      const voteFor = /\bvote\s+for\s+(\d)\b/iu.exec(line);
      if (voteFor?.[1] !== undefined) {
        // Guard seat count from printed Vote For instruction (capped to verified contest size).
        const parsedSeats = Number(voteFor[1]);
        if (parsedSeats >= 1 && parsedSeats <= 5) {
          (active as { seats: number }).seats = parsedSeats;
        }
      }
      continue;
    }

    const stripped = stripPii(line);
    const m =
      /^([A-Za-z][A-Za-z .,'-]{2,60}?)\s*(?:\|\s*|\s+)(\d{1,6})(?:\s*(?:\|\s*|\s+)\d{1,3}(?:\.\d+)?%)?$/u.exec(
        stripped,
      );
    if (m?.[1] !== undefined && m[2] !== undefined) {
      const rawName = words(m[1]).replace(/\s*\((?:NP|NON|W|INC)\)\s*$/iu, '');
      if (holderName(rawName) !== null) {
        active.candidates.push({ name: rawName, votes: Number(m[2]) });
      }
    }
  }

  const rows: DirectoryRow[] = [];
  for (const bucket of buckets) {
    const sorted = [...bucket.candidates].sort((a, b) => b.votes - a.votes);
    if (sorted.length === 0) continue;
    const cutoff = sorted[bucket.seats - 1];
    const nextAfterCutoff = sorted[bucket.seats];
    // Hold entire contest if there is an unresolved tie at the cutoff boundary.
    if (
      cutoff !== undefined &&
      nextAfterCutoff !== undefined &&
      cutoff.votes === nextAfterCutoff.votes
    ) {
      continue;
    }
    const winners = sorted.slice(0, bucket.seats).filter((c) => c.votes > 0);
    for (const winner of winners) {
      const holder = holderName(winner.name);
      if (holder === null) continue;
      const row = directoryRow({
        directory,
        sourceUrl: source.sourceUrl,
        readOn: source.readOn,
        unit: bucket.unit,
        officeTitle: bucket.officeTitle,
        bodyName: bucket.bodyName,
        holder,
        termStart: '2027-01-04',
        termEnd: '2031-01-06',
        selection: 'elected',
        quote: words(`${bucket.unit.name} — ${holder.full}`),
      });
      if (!rowCarriesContact(row)) rows.push(row);
    }
  }

  if (rows.length === 0) return { kind: 'format', directory, url: source.sourceUrl };
  const clean = cleanRows(rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, 0),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

/**
 * Parses Eureka County Television District's official page HTML (5 seats; strips all contact data
 * and skips staff/non-trustee lines) and merges any verified term-end years from the county boards
 * PDF.
 */
export function parseEurekaTvDistrictHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  termYearsByName: ReadonlyMap<string, string> = new Map(),
): readonly DirectoryRow[] {
  if (!IsoDateSchema.safeParse(source.readOn).success) return [];
  const $ = load(html);
  $('script, style, noscript, nav, footer, header').remove();
  const lines: string[] = [];
  $('h1, h2, h3, h4, p, li, tr, td').each((_idx, el) => {
    const tag = el.tagName.toLowerCase();
    if (tag === 'tr') {
      const cells = $(el)
        .children('th, td')
        .toArray()
        .map((c) => words($(c).text()))
        .filter((c) => c !== '');
      if (cells.length >= 1) lines.push(cells.join(' | '));
      return;
    }
    if (tag === 'td') return;
    for (const part of $(el).text().split(/\r?\n/u)) {
      const clean = words(part);
      if (clean !== '') lines.push(clean);
    }
  });

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let inBoardSection = false;

  for (const rawLine of lines) {
    if (
      /(?:board\s+(?:members?|of\s+trustees)|television\s+district\s+board|trustees|members)/iu.test(
        rawLine,
      )
    ) {
      inBoardSection = true;
      continue;
    }
    if (!inBoardSection) continue;
    if (/^(?:meetings?|agendas?|minutes|contact|channels?|translators?)/iu.test(rawLine)) {
      if (rows.length > 0) break;
      continue;
    }

    const stripped = stripPii(rawLine);
    if (stripped === '' || SKIP_STAFF_RE.test(stripped)) continue;
    const candidate = words(
      stripped
        .replace(/\|.*$/u, ' ')
        .replace(
          /\b(?:chair(?:man|woman|person)?|vice\s*[-]?\s*chair(?:man|woman|person)?|president|trustee|member|board\s+member)\b/giu,
          ' ',
        )
        .replace(/\b(?:term\s+(?:ends?|expires?)\s*:?\s*)?20\d{2}\b/giu, ' ')
        .replace(/^[\s:–—|,.-]+|[\s:–—|,.-]+$/gu, ''),
    );
    const holder = holderName(candidate);
    if (holder === null) continue;
    const key = holder.full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const role = /\bvice\s*[-]?\s*chair/iu.test(stripped)
      ? 'Vice Chair'
      : /\bchair/iu.test(stripped)
        ? 'Chair'
        : null;
    const inlineYear = /\b(202[7-9]|203\d)\b/u.exec(stripped)?.[1] ?? null;
    const termEnd = inlineYear ?? termYearsByName.get(key) ?? null;

    const row = directoryRow({
      directory: NV_EUREKA_DISTRICTS.key,
      sourceUrl: source.sourceUrl,
      readOn: source.readOn,
      unit: EUREKA_TV_UNIT,
      officeTitle: 'Board of Trustees',
      bodyName: 'Board of Trustees',
      role,
      holder,
      termEnd,
      selection: 'elected',
      quote: words(`Eureka County Television District — ${holder.full}`),
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }

  return rows.length <= 5 ? rows : [];
}

/**
 * Parses Eureka County Boards PDF lines (`euco-boards-updated-01-14-25.pdf`), extracting ONLY:
 * - active Eureka Conservation District supervisors whose term ends in 2027 or later (dropping
 *   expired 2026 terms), and
 * - active term-end years for Eureka County Television District trustees (to enrich the TV page).
 * Strictly strips all private email addresses, phone numbers, and street addresses, and skips
 * Devil's Gate GID (ex officio county commissioners).
 */
export function parseEurekaBoardsPdfLines(
  lines: readonly string[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): {
  readonly conservationRows: readonly DirectoryRow[];
  readonly tvTermYears: ReadonlyMap<string, string>;
} {
  if (!IsoDateSchema.safeParse(source.readOn).success) {
    return { conservationRows: [], tvTermYears: new Map() };
  }
  const minYear = Number(source.readOn.slice(0, 4)) + (source.readOn.slice(5) >= '11-01' ? 1 : 0);
  let section: 'conservation' | 'tv' | 'other' = 'other';
  const conservationRows: DirectoryRow[] = [];
  const tvTermYears = new Map<string, string>();
  const seenConservation = new Set<string>();

  for (const rawLine of lines) {
    const line = words(rawLine);
    if (line === '') continue;

    if (/eureka\s+conservation\s+district/iu.test(line)) {
      section = 'conservation';
      continue;
    }
    if (/eureka\s+(?:county\s+)?(?:tv|television)\s+district/iu.test(line)) {
      section = 'tv';
      continue;
    }
    if (
      /devil'?s\s+gate|planning\s+commission|library\s+board|hospital|fair\s+board|advisory\s+board|natural\s+resources|airport|cemetery|water\s+advisory|board\s+of\s+county\s+commissioners/iu.test(
        line,
      )
    ) {
      section = 'other';
      continue;
    }

    if (section === 'other') continue;

    const stripped = stripPii(line);
    if (stripped === '' || SKIP_STAFF_RE.test(stripped)) continue;

    const yearMatch = /\b(20\d{2})\b/u.exec(stripped);
    if (yearMatch?.[1] === undefined) continue;
    const termYear = Number(yearMatch[1]);
    if (termYear < minYear || termYear > minYear + 6) continue;

    const beforeYear = stripped.slice(0, yearMatch.index);
    const candidate = words(
      beforeYear
        .replace(/\|/gu, ' ')
        .replace(
          /\b(?:supervisor|trustee|member|chair(?:man|woman|person)?|vice\s*[-]?\s*chair(?:man|woman|person)?|term\s*(?:ends?|expires?)?|exp(?:ires?)?\.?|appointed)\b/giu,
          ' ',
        )
        .replace(/\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/gu, ' ')
        .replace(
          /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s*\d{0,2},?\s*$/iu,
          ' ',
        )
        .replace(/^[\s:–—|,.-]+|[\s:–—|,.-]+$/gu, ''),
    );
    const holder = holderName(candidate);
    if (holder === null) continue;
    const key = holder.full.toLowerCase();

    if (section === 'tv') {
      tvTermYears.set(key, String(termYear));
      continue;
    }

    if (/\bappointed\b/iu.test(stripped)) continue;
    if (seenConservation.has(key)) continue;
    seenConservation.add(key);

    const row = directoryRow({
      directory: NV_EUREKA_DISTRICTS.key,
      sourceUrl: source.sourceUrl,
      readOn: source.readOn,
      unit: EUREKA_CONSERVATION_UNIT,
      officeTitle: 'Board of Supervisors',
      bodyName: 'Board of Supervisors',
      holder,
      termEnd: String(termYear),
      selection: 'elected',
      quote: words(`Eureka Conservation District — ${holder.full} (${String(termYear)})`),
    });
    if (!rowCarriesContact(row)) {
      conservationRows.push(row);
    }
  }

  return { conservationRows, tvTermYears };
}

/** Fetches and parses the Mineral County election results page for TV and Walker Lake water boards. */
export async function readNvMineralDistrictResults(ctx: RunContext): Promise<DirectoryRead> {
  const res = await streamTransient(ctx, NV_MINERAL_ELECTION_URL, 'NV', MAX_HTML_BYTES);
  if (res.kind !== 'ok') {
    return readFailure(NV_MINERAL_DISTRICT_RESULTS.key, res);
  }
  const html = res.bytes.toString('utf8');
  return parseMineralDistrictResultsHtml(html, {
    sourceUrl: res.finalUrl,
    readOn: ctx.today,
  });
}

/** Fetches and parses Eureka County Television District and Eureka Conservation District boards. */
export async function readNvEurekaDistricts(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NV_EUREKA_DISTRICTS.key;
  const rows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;

  let tvTermYears: ReadonlyMap<string, string> = new Map();

  const pdfRes = await streamTransient(ctx, NV_EUREKA_BOARDS_PDF_URL, 'NV', MAX_PDF_BYTES);
  if (pdfRes.kind === 'ok') {
    documents += 1;
    try {
      const pdfLines = await extractPdfLinesFromBytes(pdfRes.bytes, false, false);
      const parsedPdf = parseEurekaBoardsPdfLines(pdfLines, {
        sourceUrl: pdfRes.finalUrl,
        readOn: ctx.today,
      });
      rows.push(...parsedPdf.conservationRows);
      tvTermYears = parsedPdf.tvTermYears;
    } catch {
      failed.push(NV_EUREKA_BOARDS_PDF_URL);
    }
  } else if (pdfRes.kind === 'refused') {
    refused.push(NV_EUREKA_BOARDS_PDF_URL);
  } else {
    failed.push(NV_EUREKA_BOARDS_PDF_URL);
  }

  const tvRes = await streamTransient(ctx, NV_EUREKA_TV_URL, 'NV', MAX_HTML_BYTES);
  if (tvRes.kind === 'ok') {
    documents += 1;
    const html = tvRes.bytes.toString('utf8');
    rows.push(
      ...parseEurekaTvDistrictHtml(
        html,
        { sourceUrl: tvRes.finalUrl, readOn: ctx.today },
        tvTermYears,
      ),
    );
  } else if (tvRes.kind === 'refused') {
    refused.push(NV_EUREKA_TV_URL);
  } else {
    failed.push(NV_EUREKA_TV_URL);
  }

  if (rows.length === 0) {
    if (refused.length > 0 && failed.length === 0) {
      return { kind: 'refused', directory, url: refused[0] ?? NV_EUREKA_TV_URL, status: 403 };
    }
    return { kind: 'format', directory, url: NV_EUREKA_TV_URL };
  }

  const clean = cleanRows(rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, 0),
    refused,
    failed,
    unreadLines: [],
  };
}
