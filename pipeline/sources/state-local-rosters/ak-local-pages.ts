// Official Alaska local governing-body pages covering four small city councils (Cold Bay,
// King Cove, Whale Pass, Kwethluk) and seven school boards (Northwest Arctic, Denali, Ketchikan,
// Kodiak, Sitka, Lake and Peninsula, and Bristol Bay).
//
// Streams each HTML page or PDF transiently in memory (`transientStream: true`), extracts ONLY
// seat/role, holder name, and term end year, strictly drops expired terms, vacant seats, clerks,
// superintendents, student representatives, and Coast Guard / military liaisons, and never retains
// home addresses, phone numbers, or email addresses.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { streamTransient } from './batch23-shared.ts';
import { akMinActiveTermYear } from './ak-councils.ts';
import { extractPdfLinesFromBytes } from './county-local-directories.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  holderName,
  rowCarriesContact,
  withoutContact,
  words,
} from './types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  DirectoryUnit,
  DirectoryUnitKind,
} from './types.ts';

export const SOURCE_IDS = ['ak-local-councils', 'ak-local-school-boards'] as const;

export type AkLocalPageKind = 'council' | 'school_board' | 'bristol_bay_results';

export type AkLocalPageTarget = {
  readonly id: string;
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly county: string | null;
  readonly officeTitle: 'City Council' | 'Mayor' | 'School Board';
  readonly bodyName: string;
  readonly url: string;
  readonly kind: AkLocalPageKind;
  readonly requiresTermEnd: boolean;
  readonly maxSeats: number;
};

export const AK_LOCAL_PAGE_TARGETS: readonly AkLocalPageTarget[] = [
  {
    id: 'ak-cold-bay-council',
    unitName: 'Cold Bay',
    unitKind: 'city',
    county: 'Aleutians East Borough',
    officeTitle: 'City Council',
    bodyName: 'City Council',
    url: 'https://www.coldbayak.org/mayor_council',
    kind: 'council',
    requiresTermEnd: true,
    maxSeats: 7,
  },
  {
    id: 'ak-king-cove-council',
    unitName: 'King Cove',
    unitKind: 'city',
    county: 'Aleutians East Borough',
    officeTitle: 'City Council',
    bodyName: 'City Council',
    url: 'https://cityofkingcove.com/city-government/',
    kind: 'council',
    requiresTermEnd: true,
    maxSeats: 7,
  },
  {
    id: 'ak-whale-pass-council',
    unitName: 'Whale Pass',
    unitKind: 'city',
    county: 'Prince of Wales-Hyder Census Area',
    officeTitle: 'City Council',
    bodyName: 'City Council',
    url: 'https://cityofwhalepass.com/council-1',
    kind: 'council',
    requiresTermEnd: true,
    maxSeats: 7,
  },
  {
    id: 'ak-kwethluk-council',
    unitName: 'Kwethluk',
    unitKind: 'city',
    county: 'Bethel Census Area',
    officeTitle: 'City Council',
    bodyName: 'City Council',
    url: 'https://cityofkwethluk.com/city-administration-and-council/',
    kind: 'council',
    requiresTermEnd: true,
    maxSeats: 7,
  },
  {
    id: 'ak-nwarctic-school-board',
    unitName: 'Northwest Arctic Borough School District',
    unitKind: 'school_district',
    county: 'Northwest Arctic Borough',
    officeTitle: 'School Board',
    bodyName: 'School Board',
    url: 'https://nwarctic.org/school_board/members',
    kind: 'school_board',
    requiresTermEnd: true,
    maxSeats: 11,
  },
  {
    id: 'ak-denali-school-board',
    unitName: 'Denali Borough School District',
    unitKind: 'school_district',
    county: 'Denali Borough',
    officeTitle: 'School Board',
    bodyName: 'School Board',
    url: 'https://www.denaliborough.org/index.asp?SEC=C1CC2BF1-5918-4DFA-8634-C6BDF5B5F156',
    kind: 'school_board',
    requiresTermEnd: true,
    maxSeats: 7,
  },
  {
    id: 'ak-ketchikan-school-board',
    unitName: 'Ketchikan Gateway Borough School District',
    unitKind: 'school_district',
    county: 'Ketchikan Gateway Borough',
    officeTitle: 'School Board',
    bodyName: 'Board of Education',
    url: 'https://www.kgbsd.org/en-US/pages/70075b95-31a3-418d-8e8f-7cf432732e73',
    kind: 'school_board',
    requiresTermEnd: true,
    maxSeats: 7,
  },
  {
    id: 'ak-kodiak-school-board',
    unitName: 'Kodiak Island Borough School District',
    unitKind: 'school_district',
    county: 'Kodiak Island Borough',
    officeTitle: 'School Board',
    bodyName: 'Board of Education',
    url: 'https://www.kibsd.org/board-of-education/',
    kind: 'school_board',
    requiresTermEnd: true,
    maxSeats: 5,
  },
  {
    id: 'ak-sitka-school-board',
    unitName: 'Sitka School District',
    unitKind: 'school_district',
    county: 'Sitka City and Borough',
    officeTitle: 'School Board',
    bodyName: 'School Board',
    url: 'https://www.sitkaschools.org/board-members-4293a577',
    kind: 'school_board',
    requiresTermEnd: true,
    maxSeats: 5,
  },
  {
    id: 'ak-lpsd-school-board',
    unitName: 'Lake and Peninsula Borough School District',
    unitKind: 'school_district',
    county: 'Lake and Peninsula Borough',
    officeTitle: 'School Board',
    bodyName: 'School Board',
    url: 'https://www.lpsd.com/our-board',
    kind: 'school_board',
    requiresTermEnd: false,
    maxSeats: 7,
  },
  {
    id: 'ak-bristol-bay-school-board',
    unitName: 'Bristol Bay Borough School District',
    unitKind: 'school_district',
    county: 'Bristol Bay Borough',
    officeTitle: 'School Board',
    bodyName: 'School Board',
    url: 'https://www.bristolbayboroughak.us/government/election_information.php',
    kind: 'bristol_bay_results',
    requiresTermEnd: false,
    maxSeats: 5,
  },
];

export const AK_LOCAL_COUNCIL_PAGES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'AK',
  name: 'Alaska Small City Council Official Pages',
  publisher: 'Alaska Municipalities',
  url: 'https://www.coldbayak.org/mayor_council',
  hosts: ['www.coldbayak.org', 'cityofkingcove.com', 'cityofwhalepass.com', 'cityofkwethluk.com'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'role', 'holder', 'termEnd', 'selection'],
  notes:
    'Reads verified Alaska city council pages (Cold Bay, King Cove, Whale Pass, Kwethluk); drops expired terms, vacant seats, and all contact fields.',
};

export const AK_LOCAL_SCHOOL_BOARD_PAGES: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'AK',
  name: 'Alaska Borough and City School Board Official Pages',
  publisher: 'Alaska School Districts',
  url: 'https://nwarctic.org/school_board/members',
  hosts: [
    'nwarctic.org',
    'www.denaliborough.org',
    'www.kgbsd.org',
    'www.kibsd.org',
    'www.sitkaschools.org',
    'www.lpsd.com',
    'www.bristolbayboroughak.us',
  ],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'role', 'holder', 'termEnd', 'selection'],
  notes:
    'Reads verified Alaska school board pages (Northwest Arctic, Denali, Ketchikan, Kodiak, Sitka, Lake and Peninsula, Bristol Bay); drops expired terms, clerks, student representatives, Coast Guard liaisons, and all contact fields.',
};

const MAX_HTML_BYTES = 2_000_000;
const MAX_PDF_BYTES = 8_000_000;
const IsoDateSchema = z.iso.date();

const VACANT_OR_PLACEHOLDER_RE =
  /\b(?:vacan\w*|open\s+seat|unfilled|tbd|to\s+be\s+determined|none|n\/a|pending|empty)\b/iu;

const NON_ELECTED_ROLE_RE =
  /\b(?:student\s+(?:rep(?:resentative)?|member|liaison|advisor)|coast\s+guard|uscg|military\s+(?:rep(?:resentative)?|liaison)|ex[-\s]?officio|clerk|board\s+clerk|secretary\s+to\s+the\s+board|recording\s+secretary|superintendent|administrator|city\s+clerk|city\s+manager|treasurer|attorney|staff|finance\s+director)\b/iu;

const CONTACT_LINE_RE =
  /(?:@|https?:\/\/|www\.|\(\d{3}\)|\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b|\bp\.?o\.?\s*box\b|\b(?:phone|fax|email|tel|address)\s*:)/iu;

const MONTH_NAME_RE =
  /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/iu;

function stripInlineContact(raw: string): string {
  return words(
    raw
      .replace(/\S+@\S+/gu, ' ')
      .replace(/https?:\/\/\S+/giu, ' ')
      .replace(/\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/gu, ' ')
      .replace(/\b(?:p\.?o\.?\s*box|box)\s+\d+\b.*/giu, ' '),
  );
}

function extractTermEndYear(raw: string): number | null {
  const rangeMatch = /\b20\d{2}\s*[-–—/]\s*(20\d{2})\b/u.exec(raw);
  if (rangeMatch?.[1] !== undefined) return Number(rangeMatch[1]);
  const explicitMatch =
    /\b(?:term\s+(?:ends?|exp(?:ires?)?\.?|ending)|exp(?:ires?)?\.?|ends?|through|thru|to)\s*:?\s*(?:[A-Za-z]+\.?\s+(?:\d{1,2},?\s+)?)?(20\d{2})\b/iu.exec(
      raw,
    );
  if (explicitMatch?.[1] !== undefined) return Number(explicitMatch[1]);
  const monthYear = new RegExp(
    `${MONTH_NAME_RE.source}\\.?\\s+(?:\\d{1,2},?\\s+)?(20\\d{2})\\b`,
    'iu',
  ).exec(raw);
  if (monthYear?.[2] !== undefined) return Number(monthYear[2]);
  const parensYear = /\(\s*(20\d{2})\s*\)/u.exec(raw);
  if (parensYear?.[1] !== undefined) return Number(parensYear[1]);
  const trailingYear = /(?:[-–—|,]\s*|\s+)(20\d{2})\s*$/u.exec(raw);
  if (trailingYear?.[1] !== undefined) return Number(trailingYear[1]);
  return null;
}

function extractSeatLabel(raw: string): string | null {
  const m = /\bseat\s+([A-K](?:-\d)?|\d{1,2})\b/iu.exec(raw);
  if (m?.[1] !== undefined) return `Seat ${m[1].toUpperCase()}`;
  return null;
}

function extractBoardRole(raw: string): string | null {
  if (/\bvice\s*[-]?\s*president\b/iu.test(raw)) return 'Vice President';
  if (/\bvice\s*[-]?\s*mayor\b/iu.test(raw)) return 'Vice Mayor';
  if (/\bpresident\b/iu.test(raw)) return 'President';
  if (/\bchair(?:man|woman|person)?\b/iu.test(raw)) return 'Chair';
  if (/\bclerk\b/iu.test(raw)) return null;
  if (/\btreasurer\b/iu.test(raw)) return 'Treasurer';
  if (/\bsecretary\b/iu.test(raw)) return 'Secretary';
  return null;
}

function cleanCandidateName(raw: string): string {
  const noContact = stripInlineContact(raw);
  const cleaned = noContact
    .replace(/\bseat\s+(?:[A-K](?:-\d)?|\d{1,2})\b(?:\s*\([^)]*\))?/giu, ' ')
    .replace(/\b(?:\d+\s*[- ]?year\s+term)\b/giu, ' ')
    .replace(
      /\b(?:term\s+(?:ends?|exp(?:ires?)?\.?|ending)|exp(?:ires?)?\.?|ends?)\s*:?\s*(?:[A-Za-z]+\.?\s+(?:\d{1,2},?\s+)?)?(?:20\d{2}(?:\s*[-–—]\s*20\d{2})?)?/giu,
      ' ',
    )
    .replace(
      new RegExp(`${MONTH_NAME_RE.source}\\.?\\s+(?:\\d{1,2},?\\s+)?20\\d{2}\\b`, 'giu'),
      ' ',
    )
    .replace(/\b20\d{2}\s*[-–—]\s*20\d{2}\b/gu, ' ')
    .replace(/\(\s*20\d{2}\s*\)/gu, ' ')
    .replace(/\b20\d{2}\b/gu, ' ')
    .replace(
      /\b(?:mayor|vice\s*[-]?\s*mayor|council\s*(?:member|person|man|woman)?|board\s+(?:member|president|vice\s*[-]?\s*president|secretary|treasurer)|school\s+board\s+member|vice\s*[-]?\s*president|president|chair(?:man|woman|person)?|member)\b/giu,
      ' ',
    )
    .replace(/\([^)]*\)/gu, ' ')
    .replace(/^[\s:–—|,.-]+|[\s:–—|,.-]+$/gu, '');
  return words(cleaned);
}

function extractLinesFromHtml(html: string): string[] {
  const $ = load(html);
  $('script, style, noscript, nav, footer, header').remove();
  const lines: string[] = [];

  const pushLines = (raw: string) => {
    for (const part of raw.split(/\r?\n/u)) {
      const clean = words(part);
      if (clean !== '') lines.push(clean);
    }
  };

  $('h1, h2, h3, h4, h5, h6, tr, li, p, dt, dd, div').each((_idx, el) => {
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
    if (
      tag === 'div' &&
      $(el).children('h1, h2, h3, h4, h5, h6, p, li, tr, table, div, ul, ol').length > 0
    ) {
      return;
    }
    if (tag === 'li' && $(el).children('ul, ol, table').length > 0) {
      return;
    }
    pushLines($(el).text());
  });
  return lines;
}

/**
 * Parses an official Alaska council or school board HTML page into verified `DirectoryRow` entries.
 * Enforces term-end freshness (`akMinActiveTermYear`), non-elected role exclusion (clerks, student
 * reps, Coast Guard/military liaisons, superintendents), vacancy skipping, and zero-PII stripping.
 */
export function parseAkLocalBodyHtml(
  target: AkLocalPageTarget,
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } {
  if (!IsoDateSchema.safeParse(source.readOn).success) {
    return { rows: [], unread: [] };
  }
  const minYear = akMinActiveTermYear(source.readOn);
  const lines = extractLinesFromHtml(html);
  const unit: DirectoryUnit = {
    state: 'AK',
    name: target.unitName,
    kind: target.unitKind,
    county: target.county,
  };

  type ParsedRecord = {
    readonly rawName: string;
    readonly officeTitle: 'City Council' | 'Mayor' | 'School Board';
    readonly seat: string | null;
    readonly role: string | null;
    readonly termEnd: number | null;
    readonly quote: string;
  };

  const records: ParsedRecord[] = [];
  const unread: string[] = [];
  let pendingSeat: string | null = null;
  let pendingTermEnd: number | null = null;
  let pendingMayor = false;
  let skipNextBecauseNonElected = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (line === '') continue;

    // Stop at historical/past member sections (e.g. Utqiagvik / older archive blocks).
    if (/^(?:past|former|previous|prior)\s+(?:board|council|members?)/iu.test(line)) {
      break;
    }

    // Skip pure contact/meeting/header lines.
    if (
      /^(?:seat|name|member|position|term(?:\s+ends?)?|title|role)\s*\|\s*(?:name|seat|member|term|role)/iu.test(
        line,
      )
    ) {
      continue;
    }

    const lineWithoutContact = stripInlineContact(line);
    if (
      lineWithoutContact === '' ||
      (CONTACT_LINE_RE.test(line) && lineWithoutContact.length < 4)
    ) {
      continue;
    }

    if (NON_ELECTED_ROLE_RE.test(lineWithoutContact)) {
      // If the previous emitted record had no role yet and this line labels it as clerk/student/Coast Guard, drop it.
      const prev = records.at(-1);
      const maybeName = cleanCandidateName(lineWithoutContact);
      if (maybeName === '' && prev !== undefined && i > 0) {
        records.pop();
      } else if (maybeName === '') {
        skipNextBecauseNonElected = true;
      }
      pendingSeat = null;
      pendingTermEnd = null;
      pendingMayor = false;
      continue;
    }

    if (VACANT_OR_PLACEHOLDER_RE.test(lineWithoutContact)) {
      pendingSeat = null;
      pendingTermEnd = null;
      pendingMayor = false;
      skipNextBecauseNonElected = false;
      continue;
    }

    const seat = extractSeatLabel(lineWithoutContact);
    const termEnd = extractTermEndYear(lineWithoutContact);
    const role = extractBoardRole(lineWithoutContact);
    const isMayorLine =
      target.kind === 'council' &&
      /\bmayor\b/iu.test(lineWithoutContact) &&
      !/\bvice\s*[-]?\s*mayor\b/iu.test(lineWithoutContact);
    const candidateName = cleanCandidateName(lineWithoutContact);

    // Line holds only a seat/term header (e.g. "Seat A (3 Year Term) 2026-2029") with name on next line.
    if (candidateName === '' && (seat !== null || termEnd !== null || isMayorLine)) {
      if (seat !== null) pendingSeat = seat;
      if (termEnd !== null) pendingTermEnd = termEnd;
      if (isMayorLine) pendingMayor = true;
      // Also check if a standalone term line follows a just-parsed member without a term yet.
      if (seat === null && termEnd !== null && !isMayorLine) {
        const last = records.at(-1);
        if (last !== undefined && last.termEnd === null) {
          records[records.length - 1] = {
            ...last,
            termEnd,
            quote: words(`${last.quote} | ${String(termEnd)}`),
          };
          pendingTermEnd = null;
        }
      }
      continue;
    }

    if (skipNextBecauseNonElected) {
      skipNextBecauseNonElected = false;
      continue;
    }

    const parsedHolder = holderName(candidateName);
    if (parsedHolder === null) {
      if (seat !== null) pendingSeat = seat;
      if (termEnd !== null) pendingTermEnd = termEnd;
      continue;
    }

    const resolvedSeat = seat ?? pendingSeat;
    const resolvedTerm = termEnd ?? pendingTermEnd;
    const resolvedOffice: 'City Council' | 'Mayor' | 'School Board' =
      target.kind === 'council' && (isMayorLine || pendingMayor) && resolvedSeat === null
        ? 'Mayor'
        : target.officeTitle;

    // Look ahead one line for a standalone term-end or non-elected role label (e.g. "Student Representative" or "Term Ends: Oct 2028").
    let finalTerm = resolvedTerm;
    let finalRole = role;
    let dropForLookahead = false;
    const nextLine = lines[i + 1] ?? '';
    if (nextLine !== '') {
      const nextClean = stripInlineContact(nextLine);
      if (NON_ELECTED_ROLE_RE.test(nextClean) && cleanCandidateName(nextClean) === '') {
        dropForLookahead = true;
        i += 1;
      } else if (finalTerm === null && cleanCandidateName(nextClean) === '') {
        const nextTerm = extractTermEndYear(nextClean);
        if (nextTerm !== null && extractSeatLabel(nextClean) === null) {
          finalTerm = nextTerm;
          i += 1;
        }
        if (finalRole === null) {
          finalRole = extractBoardRole(nextClean);
        }
      }
    }

    pendingSeat = null;
    pendingTermEnd = null;
    pendingMayor = false;

    if (dropForLookahead) continue;

    records.push({
      rawName: candidateName,
      officeTitle: resolvedOffice,
      seat: resolvedSeat,
      role: resolvedOffice === 'Mayor' ? null : finalRole,
      termEnd: finalTerm,
      quote: words(
        [resolvedSeat, resolvedOffice, candidateName, finalTerm !== null ? String(finalTerm) : null]
          .filter((p): p is string => p !== null && p !== '')
          .join(' — '),
      ),
    });
  }

  const rows: DirectoryRow[] = [];
  const seenKeys = new Set<string>();
  for (const rec of records) {
    if (target.requiresTermEnd) {
      if (rec.termEnd === null) {
        unread.push(`${target.unitName}: missing term end for ${rec.rawName}`);
        continue;
      }
      if (rec.termEnd < minYear || rec.termEnd > minYear + 6) {
        continue;
      }
    } else if (rec.termEnd !== null && (rec.termEnd < minYear || rec.termEnd > minYear + 6)) {
      continue;
    }

    const holder = holderName(rec.rawName);
    if (holder === null) continue;
    const dedup = `${rec.officeTitle}|${rec.seat ?? ''}|${holder.full.toLowerCase()}`;
    if (seenKeys.has(dedup)) continue;
    seenKeys.add(dedup);

    const row = directoryRow({
      directory:
        target.kind === 'council' ? AK_LOCAL_COUNCIL_PAGES.key : AK_LOCAL_SCHOOL_BOARD_PAGES.key,
      sourceUrl: source.sourceUrl,
      readOn: source.readOn,
      unit,
      officeTitle: rec.officeTitle,
      bodyName: rec.officeTitle === 'Mayor' ? null : target.bodyName,
      seat: rec.seat,
      role: rec.role,
      holder,
      termEnd: rec.termEnd !== null ? String(rec.termEnd) : null,
      selection: 'elected',
      quote: rec.quote,
    });
    if (!rowCarriesContact(row)) {
      rows.push(row);
    }
  }

  if (rows.length > target.maxSeats + 1) {
    // Guard against misparsed pages producing more names than legal seats + mayor.
    return {
      rows: [],
      unread: [
        `${target.unitName}: parsed ${String(rows.length)} > max ${String(target.maxSeats)}`,
      ],
    };
  }

  return { rows, unread };
}

/**
 * Discovers the latest October election results PDF link on Bristol Bay Borough's election
 * information page. Returns null if no results PDF link is found.
 */
export function findBristolBayResultPdfUrl(html: string, baseUrl: string): string | null {
  const $ = load(html);
  const candidates: { readonly year: number; readonly url: string }[] = [];
  $('a[href]').each((_idx, el) => {
    const href = $(el).attr('href')?.trim() ?? '';
    const text = words($(el).text());
    if (href === '') return;
    if (!/\.pdf(?:\?|$)/iu.test(href) && !/result|canvass|certif/iu.test(`${href} ${text}`)) {
      return;
    }
    const yearMatch = /\b(202[4-9]|203\d)\b/u.exec(`${href} ${text}`);
    if (yearMatch?.[1] === undefined) return;
    if (!/result|certif|official|canvass|election/iu.test(`${href} ${text}`)) return;
    try {
      const resolved = new URL(href, baseUrl).href;
      if (resolved.startsWith('https://')) {
        candidates.push({ year: Number(yearMatch[1]), url: resolved });
      }
    } catch {
      // ignore malformed href
    }
  });
  candidates.sort((a, b) => b.year - a.year);
  return candidates[0]?.url ?? null;
}

/** Parses Bristol Bay Borough certified election result PDF lines for School Board winners. */
export function parseBristolBaySchoolBoardLines(
  lines: readonly string[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): readonly DirectoryRow[] {
  if (!IsoDateSchema.safeParse(source.readOn).success) return [];
  const unit: DirectoryUnit = {
    state: 'AK',
    name: 'Bristol Bay Borough School District',
    kind: 'school_district',
    county: 'Bristol Bay Borough',
  };

  type CandidateVote = { readonly name: string; readonly votes: number };
  const contests: { seat: string | null; candidates: CandidateVote[] }[] = [];
  let current: { seat: string | null; candidates: CandidateVote[] } | null = null;

  for (const rawLine of lines) {
    const line = words(rawLine);
    if (line === '') continue;
    if (/school\s+board/iu.test(line)) {
      const seat = extractSeatLabel(line);
      current = { seat, candidates: [] };
      contests.push(current);
      continue;
    }
    if (/^(?:borough\s+assembly|assembly|mayor|proposition|ballot\s+measure)/iu.test(line)) {
      current = null;
      continue;
    }
    if (current === null) continue;
    if (
      /^(?:write[- ]?in|total\s+votes?|over\s*votes?|under\s*votes?|cast\s+votes?)/iu.test(line)
    ) {
      continue;
    }
    const m = /^([A-Za-z][A-Za-z .'-]{2,50}?)\s+(\d{1,5})(?:\s+\d{1,3}(?:\.\d+)?%)?$/u.exec(line);
    if (m?.[1] !== undefined && m[2] !== undefined) {
      const candidate = words(m[1]);
      if (holderName(candidate) !== null) {
        current.candidates.push({ name: candidate, votes: Number(m[2]) });
      }
    }
  }

  const rows: DirectoryRow[] = [];
  for (const contest of contests) {
    if (contest.candidates.length === 0) continue;
    const sorted = [...contest.candidates].sort((a, b) => b.votes - a.votes);
    const winner = sorted[0];
    const runnerUp = sorted[1];
    if (winner === undefined || winner.votes <= 0) continue;
    if (runnerUp !== undefined && runnerUp.votes === winner.votes) continue;
    const holder = holderName(winner.name);
    if (holder === null) continue;
    const row = directoryRow({
      directory: AK_LOCAL_SCHOOL_BOARD_PAGES.key,
      sourceUrl: source.sourceUrl,
      readOn: source.readOn,
      unit,
      officeTitle: 'School Board',
      bodyName: 'School Board',
      seat: contest.seat,
      holder,
      selection: 'elected',
      quote: words(`Bristol Bay Borough School Board ${contest.seat ?? ''} — ${holder.full}`),
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }
  return rows;
}

async function readAkTargetGroup(
  ctx: RunContext,
  directory: string,
  fallbackUrl: string,
  targets: readonly AkLocalPageTarget[],
): Promise<DirectoryRead> {
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;

  for (const target of targets) {
    const res = await streamTransient(ctx, target.url, 'AK', MAX_HTML_BYTES);
    if (res.kind !== 'ok') {
      if (res.kind === 'refused') refused.push(target.url);
      else failed.push(target.url);
      continue;
    }

    documents += 1;
    const html = res.bytes.toString('utf8');

    if (target.kind === 'bristol_bay_results') {
      const pdfUrl = findBristolBayResultPdfUrl(html, res.finalUrl);
      if (pdfUrl === null) continue;
      const pdfRes = await streamTransient(ctx, pdfUrl, 'AK', MAX_PDF_BYTES);
      if (pdfRes.kind !== 'ok') {
        if (pdfRes.kind === 'refused') refused.push(pdfUrl);
        else failed.push(pdfUrl);
        continue;
      }
      documents += 1;
      try {
        const pdfLines = await extractPdfLinesFromBytes(pdfRes.bytes, false, false);
        rows.push(
          ...parseBristolBaySchoolBoardLines(pdfLines, {
            sourceUrl: pdfRes.finalUrl,
            readOn: ctx.today,
          }),
        );
      } catch {
        failed.push(pdfUrl);
      }
      continue;
    }

    const parsed = parseAkLocalBodyHtml(target, html, {
      sourceUrl: res.finalUrl,
      readOn: ctx.today,
    });
    rows.push(...parsed.rows);
    unread.push(...parsed.unread);
  }

  if (rows.length === 0) {
    if (refused.length > 0 && failed.length === 0) {
      return { kind: 'refused', directory, url: refused[0] ?? fallbackUrl, status: 403 };
    }
    return { kind: 'format', directory, url: fallbackUrl };
  }

  const clean = cleanRows(rows);
  const safeUnread = withoutContact(unread);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, safeUnread.length),
    refused,
    failed,
    unreadLines: safeUnread,
  };
}

/** Fetches and parses the four Alaska small-city council pages (Cold Bay, King Cove, Whale Pass, Kwethluk). */
export function readAkLocalCouncilPages(ctx: RunContext): Promise<DirectoryRead> {
  return readAkTargetGroup(
    ctx,
    AK_LOCAL_COUNCIL_PAGES.key,
    AK_LOCAL_COUNCIL_PAGES.url,
    AK_LOCAL_PAGE_TARGETS.filter((t) => t.kind === 'council'),
  );
}

/** Fetches and parses the seven Alaska school board pages (Northwest Arctic through Bristol Bay). */
export function readAkLocalSchoolBoardPages(ctx: RunContext): Promise<DirectoryRead> {
  return readAkTargetGroup(
    ctx,
    AK_LOCAL_SCHOOL_BOARD_PAGES.key,
    AK_LOCAL_SCHOOL_BOARD_PAGES.url,
    AK_LOCAL_PAGE_TARGETS.filter((t) => t.kind !== 'council'),
  );
}
