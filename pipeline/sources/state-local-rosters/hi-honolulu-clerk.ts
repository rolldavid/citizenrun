// City and County of Honolulu Office of the City Clerk official registers:
// - Mayors (`https://www.honolulu.gov/clerk/clk-mayors-of-cc/`)
// - Prosecuting Attorneys (`https://www.honolulu.gov/clerk/clk-prosecuting-attorneys/`)
// - City Councilmembers (`https://www.honolulu.gov/clerk/council-members/`)
//
// Under the Revised Charter of Honolulu (§§ 3-102, 5-101, 8-102), regular terms for Mayor,
// Prosecuting Attorney, and all nine City Councilmembers run four years beginning at noon on
// January 2 following the election. Reads only names, districts, Chair roles, and term years;
// zero contact details are parsed or retained.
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
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnit } from './types.ts';

export const SOURCE_IDS = ['hi-honolulu-clerk'] as const;

export const HI_HONOLULU_CLERK_MAYORS_URL = 'https://www.honolulu.gov/clerk/clk-mayors-of-cc/';
export const HI_HONOLULU_CLERK_PROSECUTORS_URL =
  'https://www.honolulu.gov/clerk/clk-prosecuting-attorneys/';
export const HI_HONOLULU_CLERK_COUNCIL_URL = 'https://www.honolulu.gov/clerk/council-members/';

export const HI_HONOLULU_CLERK: DirectorySource = {
  key: 'hi-honolulu-clerk',
  state: 'HI',
  name: 'Honolulu Office of the City Clerk Elected Officials Registers',
  publisher: 'City and County of Honolulu, Office of the City Clerk',
  url: HI_HONOLULU_CLERK_COUNCIL_URL,
  hosts: ['www.honolulu.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.honolulu.gov/policy',
    sentence:
      'Anyone may view, copy or distribute information found here without obligation to the City, unless otherwise stated on particular materials.',
    readOn: '2026-12-09',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'role',
    'selection',
    'termYears',
    'termStart',
    'termEnd',
  ],
  notes:
    'Official City Clerk registers for the Mayor, Prosecuting Attorney, and nine City Councilmembers of the City and County of Honolulu, carrying exact January 2 term start and end years. Zero contact data retained.',
};

const HONOLULU_UNIT: DirectoryUnit = {
  state: 'HI',
  name: 'Honolulu',
  kind: 'city',
  county: 'Honolulu',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();
const TERM_YEARS_RE = /\b(19\d{2}|20\d{2})\s*[–—-]\s*(19\d{2}|20\d{2})\b/u;
const ROMAN_DISTRICTS: ReadonlySet<string> = new Set([
  'I',
  'II',
  'III',
  'IV',
  'V',
  'VI',
  'VII',
  'VIII',
  'IX',
]);
const ARABIC_TO_ROMAN: Readonly<Record<string, string>> = Object.freeze({
  '1': 'I',
  '2': 'II',
  '3': 'III',
  '4': 'IV',
  '5': 'V',
  '6': 'VI',
  '7': 'VII',
  '8': 'VIII',
  '9': 'IX',
});
const BLOCKED_NAME_RE =
  /\b(?:vacan(?:t|cy)|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|deceased)\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Converts `Last, First [Middle]` register entries to `First [Middle] Last`. */
function flipLastFirst(raw: string): string {
  const cleaned = words(raw);
  const comma = cleaned.indexOf(',');
  if (comma === -1) return cleaned;
  const last = words(cleaned.slice(0, comma));
  const rest = words(cleaned.slice(comma + 1));
  if (last === '' || rest === '') return cleaned;
  // Preserve generational suffixes such as "Jr." / "Sr." / "III" at the end of the name.
  const suffixMatch = /^(.+?)\s+(Jr\.?|Sr\.?|II|III|IV)$/iu.exec(rest);
  if (suffixMatch?.[1] !== undefined && suffixMatch[2] !== undefined) {
    return words(`${suffixMatch[1]} ${last} ${suffixMatch[2]}`);
  }
  return words(`${rest} ${last}`);
}

function parseTermYears(
  raw: string,
): { readonly startYear: number; readonly endYear: number } | null {
  const match = TERM_YEARS_RE.exec(raw);
  if (match?.[1] === undefined || match[2] === undefined) return null;
  const startYear = Number(match[1]);
  const endYear = Number(match[2]);
  if (!Number.isSafeInteger(startYear) || !Number.isSafeInteger(endYear) || endYear <= startYear) {
    return null;
  }
  return { startYear, endYear };
}

/**
 * Exact office-title resolver for `s09-local` (`exactTitles`), mapping Honolulu City Clerk
 * register rows for Mayor, Prosecuting Attorney, and Council Districts I–IX.
 */
export function hiHonoluluClerkTitle(
  _unitName: string,
  role: string,
  seat: string | null,
): string | null {
  const normRole = words(role).toLowerCase();
  if (normRole === 'mayor') return 'Mayor of the City and County of Honolulu';
  if (normRole === 'prosecuting attorney') {
    return 'Prosecuting Attorney of the City and County of Honolulu';
  }
  if (normRole === 'city councilmember' && seat !== null) {
    const match = /^District\s+(VIII|VII|III|IV|IX|VI|II|I|V|[1-9])$/iu.exec(words(seat));
    if (match?.[1] === undefined) return null;
    const token = match[1].toUpperCase();
    const roman = ARABIC_TO_ROMAN[token] ?? (ROMAN_DISTRICTS.has(token) ? token : null);
    return roman === null ? null : `Honolulu City Council Member, District ${roman}`;
  }
  return null;
}

/**
 * Parses the Honolulu City Clerk Mayors register (`clk-mayors-of-cc/`) and returns the current
 * sitting Mayor (highest ending term year >= current year).
 */
export function parseHonoluluClerkMayorHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): DirectoryRow | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const entries: { startYear: number; endYear: number; rawName: string; rawTerm: string }[] = [];

  $('table tr').each((_, tr) => {
    const cells = $(tr)
      .find('td')
      .map((__, td) => words($(td).text()))
      .get();
    if (cells.length < 2) return;
    const term = parseTermYears(cells[0] ?? '');
    const rawName = cells[1] ?? '';
    if (term === null || rawName === '' || /^mayor$/iu.test(rawName)) return;
    entries.push({ ...term, rawName, rawTerm: cells[0] ?? '' });
  });

  if (entries.length === 0) return null;
  entries.sort((a, b) => b.endYear - a.endYear || b.startYear - a.startYear);
  const current = entries[0];
  if (current === undefined || BLOCKED_NAME_RE.test(current.rawName)) return null;

  const holder = holderName(current.rawName);
  if (holder === null || hasUnsafeComma(current.rawName, holder)) return null;

  return directoryRow({
    directory: HI_HONOLULU_CLERK.key,
    unit: HONOLULU_UNIT,
    officeTitle: 'Mayor',
    bodyName: 'City and County of Honolulu',
    holder,
    selection: 'elected',
    termYears: 4,
    termStart: `${String(current.startYear)}-01-02`,
    termEnd: `${String(current.endYear)}-01-02`,
    sourceUrl: source.sourceUrl,
    quote: `${current.rawTerm} | ${holder.full}`,
    readOn: source.readOn,
  });
}

/**
 * Parses the Honolulu City Clerk Prosecuting Attorneys register (`clk-prosecuting-attorneys/`),
 * supporting both HTML tables and stacked block rows, and returns the current sitting officer.
 */
export function parseHonoluluClerkProsecutorHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): DirectoryRow | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  $('script, style, noscript, header, footer, nav').remove();

  const entries: { startYear: number; endYear: number; rawName: string; rawTerm: string }[] = [];

  $('table tr').each((_, tr) => {
    const cells = $(tr)
      .find('td')
      .map((__, td) => words($(td).text()))
      .get();
    if (cells.length < 2) return;
    const term = parseTermYears(cells[0] ?? '');
    const rawName = cells[1] ?? '';
    if (term === null || rawName === '' || /^prosecuting\s+attorney$/iu.test(rawName)) return;
    entries.push({ ...term, rawName, rawTerm: cells[0] ?? '' });
  });

  if (entries.length === 0) {
    const rawHtml = $('body').html() ?? html;
    const withBreaks = rawHtml.replace(/<\/(?:p|div|li|tr|td|th|br|h[1-6])\s*>/giu, '\n');
    const lines = load(`<div>${withBreaks}</div>`)
      .text()
      .replace(/\u00a0/gu, ' ')
      .split('\n')
      .map((l) => words(l))
      .filter((l) => l !== '');

    for (let i = 0; i < lines.length - 1; i += 1) {
      const line = lines[i] ?? '';
      if (!/^\d{4}\s*[–—-]\s*\d{4}$/u.test(line)) continue;
      const term = parseTermYears(line);
      const next = lines[i + 1] ?? '';
      if (
        term === null ||
        next === '' ||
        /\d/u.test(next) ||
        /^prosecuting\s+attorney$/iu.test(next)
      ) {
        continue;
      }
      entries.push({ ...term, rawName: next, rawTerm: line });
    }
  }

  if (entries.length === 0) return null;
  entries.sort((a, b) => b.endYear - a.endYear || b.startYear - a.startYear);
  const current = entries[0];
  if (current === undefined || BLOCKED_NAME_RE.test(current.rawName)) return null;

  const holder = holderName(current.rawName);
  if (holder === null || hasUnsafeComma(current.rawName, holder)) return null;

  return directoryRow({
    directory: HI_HONOLULU_CLERK.key,
    unit: HONOLULU_UNIT,
    officeTitle: 'Prosecuting Attorney',
    bodyName: 'Department of the Prosecuting Attorney',
    holder,
    selection: 'elected',
    termYears: 4,
    termStart: `${String(current.startYear)}-01-02`,
    termEnd: `${String(current.endYear)}-01-02`,
    sourceUrl: source.sourceUrl,
    quote: `${current.rawTerm} | ${holder.full}`,
    readOn: source.readOn,
  });
}

/**
 * Parses the latest council term table from the Honolulu City Clerk Councilmembers register
 * (`council-members/`) into `DirectoryRow` entries carrying exact January 2 term start and end
 * dates for Districts I–IX.
 */
export function parseHonoluluClerkCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = 9,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const tables = $('table').toArray();
  if (tables.length === 0) return null;

  // Locate the table with the highest ending term year that includes a DISTRICT column.
  let bestTable: (typeof tables)[number] | null = null;
  let bestMaxEndYear = 0;

  for (const table of tables) {
    const headerText = words($(table).find('tr').first().text()).toUpperCase();
    if (!headerText.includes('COUNCILMEMBER') || !headerText.includes('DISTRICT')) continue;
    let maxEnd = 0;
    $(table)
      .find('tr')
      .slice(1)
      .each((_, tr) => {
        const firstCell = words($(tr).find('td').first().text());
        const term = parseTermYears(firstCell);
        if (term !== null && term.endYear > maxEnd) maxEnd = term.endYear;
      });
    if (maxEnd >= bestMaxEndYear && maxEnd > 0) {
      bestMaxEndYear = maxEnd;
      bestTable = table;
    }
  }

  if (bestTable === null) return null;

  const seenDistricts = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  $(bestTable)
    .find('tr')
    .slice(1)
    .each((_, tr) => {
      const cells = $(tr)
        .find('td')
        .map((__, td) => words($(td).text()))
        .get();
      if (cells.length < 3) return;
      const rawTerm = cells[0] ?? '';
      const rawName = cells[1] ?? '';
      const rawDistrict = (cells[2] ?? '').toUpperCase();
      const notes = cells[3] ?? '';

      if (!ROMAN_DISTRICTS.has(rawDistrict)) return;
      const term = parseTermYears(rawTerm);
      if (term === null || rawName === '') {
        unread.push(`${rawDistrict} | ${rawName}`);
        return;
      }
      if (seenDistricts.has(rawDistrict)) return;
      seenDistricts.add(rawDistrict);

      const flipped = flipLastFirst(rawName);
      if (BLOCKED_NAME_RE.test(flipped)) {
        unread.push(`District ${rawDistrict} | ${rawName}`);
        return;
      }
      const holder = holderName(flipped);
      if (holder === null || hasUnsafeComma(flipped, holder)) {
        unread.push(`District ${rawDistrict} | ${rawName}`);
        return;
      }

      const role = /\bChair\b[^\n]*\bPresent\b/iu.test(notes) ? 'Chair' : null;
      const seat = `District ${rawDistrict}`;
      const quote =
        role !== null
          ? `${rawTerm} | ${holder.full} | ${seat} | ${role}`
          : `${rawTerm} | ${holder.full} | ${seat}`;

      rows.push(
        directoryRow({
          directory: HI_HONOLULU_CLERK.key,
          unit: HONOLULU_UNIT,
          officeTitle: 'City Councilmember',
          bodyName: 'City Council',
          seat,
          holder,
          role,
          selection: 'elected',
          termYears: 4,
          termStart: `${String(term.startYear)}-01-02`,
          termEnd: `${String(term.endYear)}-01-02`,
          sourceUrl: source.sourceUrl,
          quote,
          readOn: source.readOn,
        }),
      );
    });

  if (expectedCount !== null && seenDistricts.size !== expectedCount) return null;
  rows.sort((a, b) =>
    byteOrder(
      `${a.seat ?? ''}|${a.holder?.full ?? ''}`.toLowerCase(),
      `${b.seat ?? ''}|${b.holder?.full ?? ''}`.toLowerCase(),
    ),
  );
  return { rows, unread };
}

/** Fetches and parses the Honolulu City Clerk Mayor, Prosecuting Attorney, and Council registers. */
export async function readHonoluluClerk(ctx: RunContext): Promise<DirectoryRead> {
  const directory = HI_HONOLULU_CLERK.key;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let pages = 0;

  const [mayorFile, prosFile, councilFile] = await Promise.all([
    fetchBody(ctx, HI_HONOLULU_CLERK_MAYORS_URL, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'HI',
    }),
    fetchBody(ctx, HI_HONOLULU_CLERK_PROSECUTORS_URL, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'HI',
    }),
    fetchBody(ctx, HI_HONOLULU_CLERK_COUNCIL_URL, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'HI',
    }),
  ]);

  const recordOutcome = (
    file: Awaited<ReturnType<typeof fetchBody>>,
    url: string,
  ): string | null => {
    if (file.kind === 'ok') {
      pages += 1;
      return new TextDecoder('utf-8').decode(file.bytes);
    }
    if (file.kind === 'refused') refused.push(url);
    else failed.push(url);
    return null;
  };

  const mayorHtml = recordOutcome(mayorFile, HI_HONOLULU_CLERK_MAYORS_URL);
  if (mayorHtml !== null && mayorFile.kind === 'ok') {
    const mayor = parseHonoluluClerkMayorHtml(mayorHtml, {
      sourceUrl: mayorFile.finalUrl,
      readOn: ctx.today,
    });
    if (mayor !== null) rows.push(mayor);
  }

  const prosHtml = recordOutcome(prosFile, HI_HONOLULU_CLERK_PROSECUTORS_URL);
  if (prosHtml !== null && prosFile.kind === 'ok') {
    const prosecutor = parseHonoluluClerkProsecutorHtml(prosHtml, {
      sourceUrl: prosFile.finalUrl,
      readOn: ctx.today,
    });
    if (prosecutor !== null) rows.push(prosecutor);
  }

  const councilHtml = recordOutcome(councilFile, HI_HONOLULU_CLERK_COUNCIL_URL);
  if (councilHtml !== null && councilFile.kind === 'ok') {
    const council = parseHonoluluClerkCouncilHtml(councilHtml, {
      sourceUrl: councilFile.finalUrl,
      readOn: ctx.today,
    });
    if (council !== null) {
      rows.push(...council.rows);
      unread.push(...council.unread);
    }
  }

  if (pages === 0) {
    if (mayorFile.kind !== 'ok') return readFailure(directory, mayorFile);
    return { kind: 'format', directory, url: HI_HONOLULU_CLERK_COUNCIL_URL };
  }
  if (rows.length === 0) {
    return { kind: 'format', directory, url: HI_HONOLULU_CLERK_COUNCIL_URL };
  }

  const clean = cleanRows(rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, pages, clean.droppedContact, unread.length),
    refused,
    failed,
    unreadLines: unread,
  };
}
