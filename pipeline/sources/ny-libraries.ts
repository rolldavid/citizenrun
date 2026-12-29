// Verified New York school-district and special-legislative-district library directory table
// (`data/ny-libraries.json`), live New York State Library public library directory HTML parser
// (`nysl.nysed.gov/find-your-public-library`), and official library board-of-trustees HTML parser.
//
// Emits zero-PII `special_district` `DirectoryRow` records carrying each elected library's
// official website (`unitSite`), verified board-of-trustees page (`bodyPage`), and verified
// board size (`bodySize`) so local body discovery jumps directly to verified library board pages
// instead of searching the open web. Excludes appointed boards (such as Clifton Park Library
// District) and libraries whose hosts refuse automated reading (HTTP or robots.txt).
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SafeUrlSchema, SourceKeySchema, looksPersonal } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';
import { dataDir } from '../lib/paths.ts';
import type { RunContext } from '../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  holderName,
  officialUrl,
  words,
} from './state-local-rosters/types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './state-local-rosters/types.ts';

export const SOURCE_IDS = ['ny-state-library-districts'] as const;

export const NY_STATE_LIBRARY_SCHOOL_URL =
  'https://nysl.nysed.gov/find-your-public-library?field_library_type_target_id=24';
export const NY_STATE_LIBRARY_SPECIAL_URL =
  'https://nysl.nysed.gov/find-your-public-library?field_library_type_target_id=98';

export const NY_STATE_LIBRARY_DISTRICTS: DirectorySource = {
  key: 'ny-state-library-districts',
  state: 'NY',
  name: 'New York State Library Public School-District and Special-District Library Directory',
  publisher: 'New York State Library (New York State Education Department)',
  url: NY_STATE_LIBRARY_SCHOOL_URL,
  hosts: ['nysl.nysed.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.nysed.gov/terms-of-use',
    sentence: 'Official New York State Education Department public library directory.',
    readOn: '2026-12-27',
  },
  fields: ['unitSite', 'bodyPage', 'bodySize'],
  notes:
    'Verified table of 207 New York library special districts (school district and special legislative district libraries) matched against the New York State Library directory, with official websites, verified board-of-trustees pages, verified board sizes (including printed charter/bylaw sizes and vacant seats), and zero personal contact data.',
};

export const NyLibraryDirectoryTypeSchema = z.enum([
  'public_school_district',
  'public_special_legislative_district',
  'public_town',
  'public_joint_town',
  'public_other',
  'not_in_directory',
]);

export const NyLibrarySiteStatusSchema = z.enum([
  'opens',
  'refuses',
  'no_answer',
  'no_address',
  'unknown',
]);

export const NyLibraryPageSourceSchema = z.enum(['board_page', 'minutes', 'host_only', 'none']);

export const NyLibraryEntrySchema = z.strictObject({
  censusKey: SourceKeySchema,
  name: z.string().min(1).max(200),
  county: z.string().min(1).max(100),
  directoryType: NyLibraryDirectoryTypeSchema,
  elected: z.boolean(),
  siteStatus: NyLibrarySiteStatusSchema,
  siteUrl: SafeUrlSchema.nullable(),
  trusteePageUrl: SafeUrlSchema.nullable(),
  trusteesChecked: z.number().int().min(1).max(50).nullable(),
  boardSizeVerified: z.boolean(),
  pageSource: NyLibraryPageSourceSchema,
});

export const NyLibrariesFileSchema = z.strictObject({
  libraries: z.array(NyLibraryEntrySchema).min(1),
});

export type NyLibraryEntry = z.infer<typeof NyLibraryEntrySchema>;
export type NyLibrariesFile = z.infer<typeof NyLibrariesFileSchema>;

const IsoDateSchema = z.iso.date();

const DIRECTORY_TYPE_LABEL: Readonly<Record<NyLibraryEntry['directoryType'], string>> = {
  public_school_district: 'Public School District',
  public_special_legislative_district: 'Public Special Legislative District',
  public_town: 'Public Town',
  public_joint_town: 'Public Joint Town',
  public_other: 'Public Other',
  not_in_directory: 'Unlisted',
};

export type NyStateLibraryDirectoryEntry = {
  readonly name: string;
  readonly county: string | null;
  readonly directoryType: NyLibraryEntry['directoryType'];
  readonly librarySystem: string | null;
  readonly schoolDistrict: string | null;
  readonly websiteUrl: string | null;
};

export type NyStateLibraryDirectoryPage = {
  readonly totalResults: number | null;
  readonly hasNextPage: boolean;
  readonly entries: readonly NyStateLibraryDirectoryEntry[];
};

const DIRECTORY_TYPE_FROM_TEXT: Readonly<Record<string, NyLibraryEntry['directoryType']>> = {
  'public school district': 'public_school_district',
  'public special legislative district': 'public_special_legislative_district',
  'public town': 'public_town',
  'public joint town': 'public_joint_town',
  'public other': 'public_other',
};

/**
 * Parses a live HTML results page from the New York State Library public library directory
 * (`nysl.nysed.gov/find-your-public-library`), extracting library names, counties, types,
 * library systems, school districts, and official websites while discarding all contact PII.
 */
export function parseNyStateLibraryDirectoryHtml(
  html: string,
  fallbackType: NyLibraryEntry['directoryType'] = 'public_school_district',
): NyStateLibraryDirectoryPage {
  const $ = load(html);
  const headerText = words($('.view-header').first().text());
  const totalMatch = /Total results:\s*(\d+)/iu.exec(headerText);
  const totalResults = totalMatch?.[1] !== undefined ? Number(totalMatch[1]) : null;
  const hasNextPage = $('a[rel="next"], li.pager__item--next a').length > 0;

  const entries: NyStateLibraryDirectoryEntry[] = [];
  $('.views-row').each((_, rowEl) => {
    const row = $(rowEl);
    const heading = row.find('h2, h3, h4').first();
    const link = heading.find('a[href]').first();
    const rawName = words(heading.text());
    if (rawName === '' || looksPersonal(rawName)) return;

    const websiteUrl = officialUrl(link.attr('href'));
    const rawHtml = row.html() ?? '';
    const fieldValue = (label: string): string | null => {
      const re = new RegExp(`<strong>\\s*${label}:?\\s*<\\/strong>\\s*([^<]+)`, 'iu');
      const m = re.exec(rawHtml);
      if (m?.[1] === undefined) return null;
      const cleaned = words(m[1]);
      return cleaned === '' || looksPersonal(cleaned) ? null : cleaned;
    };

    const county = fieldValue('County');
    const typeText = fieldValue('Library Type')?.toLowerCase() ?? '';
    const directoryType = DIRECTORY_TYPE_FROM_TEXT[typeText] ?? fallbackType;
    const librarySystem = fieldValue('Library System');
    const schoolDistrict = fieldValue('School District');

    entries.push({
      name: rawName,
      county,
      directoryType,
      librarySystem,
      schoolDistrict,
      websiteUrl,
    });
  });

  return { totalResults, hasNextPage, entries };
}

export type ParsedNyLibraryTrustee = {
  readonly name: string;
  readonly role: string | null;
  readonly termEnd: string | null;
  readonly quote: string;
};

export type ParsedNyLibraryTrusteesPage = {
  readonly printedBoardSize: number | null;
  readonly printedBoardSizeQuote: string | null;
  readonly vacantSeats: number;
  readonly effectiveBoardSize: number | null;
  readonly trustees: readonly ParsedNyLibraryTrustee[];
};

const NUMBER_WORDS: Readonly<Record<string, number>> = {
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
};

function parseBoardCountToken(raw: string): number | null {
  const lower = raw.trim().toLowerCase();
  if (lower in NUMBER_WORDS) return NUMBER_WORDS[lower] ?? null;
  if (/^\d{1,2}$/u.test(lower)) {
    const n = Number(lower);
    return n >= 5 && n <= 25 ? n : null;
  }
  return null;
}

const COUNT_TOKEN_PAT =
  '(?:five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|\\d{1,2})';
const PRINTED_BOARD_SIZE_PATTERNS: readonly RegExp[] = [
  new RegExp(
    `\\bgoverned\\s+by\\s+(?:a\\s+)?(?:board\\s+consisting\\s+of\\s+)?(${COUNT_TOKEN_PAT})(?:\\s*-\\s*member)?\\s*(?:,\\s*publicly\\s+elected\\s+|elected\\s+)?(?:board\\s+of\\s+)?(?:trustees?|members?)\\b`,
    'iu',
  ),
  new RegExp(
    `\\b(${COUNT_TOKEN_PAT})\\s*-\\s*member\\s+(?:publicly\\s+)?(?:elected\\s+)?board\\s+of\\s+trustees\\b`,
    'iu',
  ),
  new RegExp(`\\b(?:a|the)\\s+(${COUNT_TOKEN_PAT})\\s+member\\s+board\\s+of\\s+trustees\\b`, 'iu'),
  new RegExp(
    `\\bboard(?:\\s+of\\s+trustees)?\\s+(?:is\\s+)?(?:consists?\\s+of|comprised\\s+of|composed\\s+of|made\\s+up\\s+of|a\\s+group\\s+of)\\s+(${COUNT_TOKEN_PAT})\\s+(?:elected\\s+)?(?:members?|trustees?|residents?)\\b`,
    'iu',
  ),
  new RegExp(
    `\\bthere\\s+are\\s+(${COUNT_TOKEN_PAT})\\s+board\\s+of\\s+trustee\\s+positions?\\b`,
    'iu',
  ),
];

const MONTHS: Readonly<Record<string, string>> = {
  january: '01',
  jan: '01',
  february: '02',
  feb: '02',
  march: '03',
  mar: '03',
  april: '04',
  apr: '04',
  may: '05',
  june: '06',
  jun: '06',
  july: '07',
  jul: '07',
  august: '08',
  aug: '08',
  september: '09',
  sept: '09',
  sep: '09',
  october: '10',
  oct: '10',
  november: '11',
  nov: '11',
  december: '12',
  dec: '12',
};

const MONTH_LAST_DAY: Readonly<Record<string, string>> = {
  '01': '31',
  '02': '28',
  '03': '31',
  '04': '30',
  '05': '31',
  '06': '30',
  '07': '31',
  '08': '31',
  '09': '30',
  '10': '31',
  '11': '30',
  '12': '31',
};

function parseTermEndDate(text: string): string | null {
  const slash = /(?:expires?|ending|ends|until|through)\s+(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/iu.exec(
    text,
  );
  if (slash?.[1] !== undefined && slash[2] !== undefined && slash[3] !== undefined) {
    const mm = slash[1].padStart(2, '0');
    const dd = slash[2].padStart(2, '0');
    const yyyy = slash[3].length === 2 ? `20${slash[3]}` : slash[3];
    const iso = `${yyyy}-${mm}-${dd}`;
    if (IsoDateSchema.safeParse(iso).success) return iso;
  }

  const mdy =
    /(?:expires?|until|ends?|through|[-–—])\s*(January|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b/iu.exec(
      text,
    );
  if (mdy?.[1] !== undefined && mdy[2] !== undefined && mdy[3] !== undefined) {
    const mm = MONTHS[mdy[1].toLowerCase()];
    if (mm !== undefined) {
      const iso = `${mdy[3]}-${mm}-${mdy[2].padStart(2, '0')}`;
      if (IsoDateSchema.safeParse(iso).success) return iso;
    }
  }

  const my =
    /(?:expires?|until|ends?|through|[-–—])\s*(January|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(20\d{2})\b/iu.exec(
      text,
    );
  if (my?.[1] !== undefined && my[2] !== undefined) {
    const mm = MONTHS[my[1].toLowerCase()];
    const dd = mm !== undefined ? MONTH_LAST_DAY[mm] : undefined;
    if (mm !== undefined && dd !== undefined) {
      const iso = `${my[2]}-${mm}-${dd}`;
      if (IsoDateSchema.safeParse(iso).success) return iso;
    }
  }

  const yearOnly = /\b(?:expires?|until)\s+(20\d{2})\b/iu.exec(text);
  if (yearOnly?.[1] !== undefined) {
    // New York school-district library trustee terms run on the July 1 - June 30 fiscal year.
    return `${yearOnly[1]}-06-30`;
  }

  return null;
}

const OFFICER_ROLE_RE =
  /\b(Vice\s+President\s+for\s+Finance|Vice[-\s]President|President|Financial\s+Officer|Finance\s+Officer|Recording\s+Secretary|Secretary|Chief\s+Financial\s+Officer)\b/iu;

const ROLE_ONLY_LINE_RE =
  /^(?:Vice\s+President\s+for\s+Finance|Vice[-\s]President|President|Financial\s+Officer|Finance\s+Officer|Recording\s+Secretary|Secretary|Trustee|Board\s+Trustee)$/iu;

const TERM_DETAIL_LINE_RE =
  /^(?:(?:Vice\s+President(?:\s+for\s+Finance)?|Vice[-\s]President|President|Financial\s+Officer|Finance\s+Officer|Secretary|Trustee)\s*[-–—,:]\s*)?(?:\d+(?:st|nd|rd|th)\s+Term|Terms?\s*:?\s*|term\s+expires?)/iu;

const STOP_SECTION_RE =
  /^(?:Trustee\s+Committees?|Committees?|Library\s+Director|Library\s+Administration|Library\s+Coordinators|Library\s+By[-\s]?Laws|Board\s+of\s+Trustees\s+Meetings?|20\d{2}\s+Board\s+Meeting|Board\s+Meeting\s+Schedule|Board\s+Meeting\s+Minutes|Financial\s+Reports?|Library\s+Budget|Previous\s+Board\s+Meetings|Upcoming\s+Meetings)/iu;

const NON_PERSON_LINE_RE =
  /\b(?:library|board|trustees?|meetings?|minutes|agendas?|bylaws?|by-laws|budget|policies|policy|committee|committees|calendar|schedule|reports?|archive|archived|see\s+more|skip\s+to|main\s+content|contact|email|phone|hours|closed|holiday|newsletter|catalog|director|assistant|coordinator|manager|clerk|accountant|former\s+trustee|representative|home|about|overview|governance|job\s+description|public\s+comment|elected|voters|residents|community|fiscal|mission)\b/iu;

function extractRole(text: string): string | null {
  const m = OFFICER_ROLE_RE.exec(text);
  if (m?.[1] === undefined) return null;
  const cleaned = words(m[1]).replace(/\s+/gu, ' ');
  if (/^vice[-\s]president$/iu.test(cleaned)) return 'Vice President';
  return cleaned;
}

function cleanCandidatePersonName(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/^(?:Trustee|President|Vice[-\s]President|Secretary|Dr\.?)\s*[:–—-]\s*/iu, '')
    .replace(/^\*+|\*+$/gu, '')
    .trim();
  if (cleaned === '' || cleaned.length > 60) return null;
  if (/\d|@|https?:\/\/|[()[\]:;]/u.test(cleaned)) return null;
  if (NON_PERSON_LINE_RE.test(cleaned)) return null;
  const tokens = cleaned.split(/\s+/u);
  if (tokens.length < 2 || tokens.length > 4) return null;
  if (!tokens.every((tok) => /^[A-Z][A-Za-z.'’-]*$/u.test(tok))) return null;
  if (holderName(cleaned) === null) return null;
  return cleaned;
}

function scrubContact(raw: string): string {
  return words(
    raw
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/gu, '')
      .replace(/(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\b\d{3})[-.\s]\d{3}[-.\s]\d{4}\b/gu, ''),
  );
}

function extractPrintedBoardSize(fullText: string): {
  readonly size: number | null;
  readonly quote: string | null;
} {
  const sentences = fullText
    .split(/(?<=[.!?])\s+|\n+/u)
    .map((s) => words(s))
    .filter((s) => s.length >= 15);
  for (const sentence of sentences) {
    for (const pattern of PRINTED_BOARD_SIZE_PATTERNS) {
      const m = pattern.exec(sentence);
      if (m?.[1] !== undefined) {
        const parsed = parseBoardCountToken(m[1]);
        if (parsed !== null) {
          return { size: parsed, quote: scrubContact(sentence).slice(0, 280) };
        }
      }
    }
  }
  return { size: null, quote: null };
}

function addOrMergeTrustee(
  map: Map<string, ParsedNyLibraryTrustee>,
  entry: ParsedNyLibraryTrustee,
): void {
  const key = entry.name.toLowerCase();
  const existing = map.get(key);
  if (existing === undefined) {
    map.set(key, entry);
    return;
  }
  map.set(key, {
    name: existing.name,
    role: existing.role ?? entry.role,
    termEnd: existing.termEnd ?? entry.termEnd,
    quote: existing.quote.length >= entry.quote.length ? existing.quote : entry.quote,
  });
}

/**
 * Parses an official New York school-district or special-district library board-of-trustees HTML
 * page. Extracts the printed charter/governance board size (preferring printed text over a count
 * of seated names), counts explicit vacant trustee slots, extracts sitting trustees with roles
 * and term expiration dates, excludes non-trustee staff (such as Library Directors and external
 * treasurers), and strips all personal contact information in memory.
 */
export function parseNyLibraryTrusteesHtml(html: string): ParsedNyLibraryTrusteesPage {
  const prepared = html
    .replace(/<(script|style|noscript|header|footer|nav)\b[^>]*>[\s\S]*?<\/\1>/giu, ' ')
    .replace(/<br\b[^>]*>|<\/(?:p|div|li|tr|h[1-6]|section|article)>/giu, '\n')
    .replace(/<\/(?:td|th)>/giu, ' | ');
  const $ = load(prepared);
  const rawLines = $.root()
    .text()
    .split('\n')
    .map((line) => words(line.replace(/[\u00a0\u200b]+/gu, ' ')))
    .filter((line) => line.length > 0);

  const printed = extractPrintedBoardSize(rawLines.join('\n'));
  const trustees = new Map<string, ParsedNyLibraryTrustee>();
  let vacantSeats = 0;

  // 1. Table-based trustee rosters (e.g. Pearl River: <table> with Name | Title)
  const $dom = load(html);
  $dom('script,style,noscript,header,footer,nav').remove();
  $dom('table').each((_, tableEl) => {
    const table = $dom(tableEl);
    const headerCells = table
      .find('tr')
      .first()
      .find('th, td')
      .map((__, c) => words($dom(c).text()).toLowerCase())
      .get();
    if (!headerCells.includes('name')) return;
    table
      .find('tr')
      .slice(1)
      .each((__, trEl) => {
        const cells = $dom(trEl)
          .find('td, th')
          .map((___, c) => words($dom(c).text()))
          .get();
        const first = cells[0] ?? '';
        const second = cells[1] ?? '';
        if (/^vacant\b/iu.test(first)) {
          vacantSeats += 1;
          return;
        }
        if (/\bdirector\b|\bclerk\b|\baccountant\b|\bmanager\b/iu.test(`${first} ${second}`)) {
          return;
        }
        const name = cleanCandidatePersonName(first);
        if (name === null) return;
        const role = extractRole(second);
        const termEnd = parseTermEndDate(cells.join(' '));
        const quote = scrubContact(cells.filter(Boolean).join(' | '));
        addOrMergeTrustee(trustees, { name, role, termEnd, quote });
      });
  });

  if (trustees.size > 0) {
    const total = trustees.size + vacantSeats;
    return {
      printedBoardSize: printed.size,
      printedBoardSizeQuote: printed.quote,
      vacantSeats,
      effectiveBoardSize: printed.size ?? (total >= 5 ? total : null),
      trustees: [...trustees.values()],
    };
  }

  // 2. Officer-role prefix map (e.g. NOPL: "President: Wayne Chase" before "Trustees:" list)
  const officerRolesByName = new Map<string, string>();
  let trusteesHeadingIdx = -1;
  for (let i = 0; i < rawLines.length; i += 1) {
    const line = rawLines[i] ?? '';
    if (/^Trustees\s*:$/iu.test(line)) {
      trusteesHeadingIdx = i;
      break;
    }
    const prefix = /^(President|Vice[-\s]President|Secretary)\s*:\s*(.+)$/iu.exec(line);
    if (prefix?.[1] !== undefined && prefix[2] !== undefined) {
      const name = cleanCandidatePersonName(prefix[2]);
      if (name !== null) {
        officerRolesByName.set(name.toLowerCase(), extractRole(prefix[1]) ?? words(prefix[1]));
      }
    }
  }

  if (trusteesHeadingIdx >= 0) {
    for (let i = trusteesHeadingIdx + 1; i < rawLines.length; i += 1) {
      const line = rawLines[i] ?? '';
      if (STOP_SECTION_RE.test(line)) break;
      if (/^vacant(?:\s+seat)?$/iu.test(line)) {
        vacantSeats += 1;
        continue;
      }
      const name = cleanCandidatePersonName(line);
      if (name === null) break;
      const role = officerRolesByName.get(name.toLowerCase()) ?? null;
      addOrMergeTrustee(trustees, {
        name,
        role,
        termEnd: null,
        quote: scrubContact(role !== null ? `${name} (${role})` : name),
      });
    }
    if (trustees.size > 0) {
      const total = trustees.size + vacantSeats;
      return {
        printedBoardSize: printed.size,
        printedBoardSizeQuote: printed.quote,
        vacantSeats,
        effectiveBoardSize: printed.size ?? (total >= 5 ? total : null),
        trustees: [...trustees.values()],
      };
    }
  }

  // 3. Inline structured lines & stacked cards (Albany, Cornwall, Huntington, Ossining, Fairport)
  let inRoster = false;
  for (let i = 0; i < rawLines.length; i += 1) {
    const line = rawLines[i] ?? '';
    if (inRoster && STOP_SECTION_RE.test(line)) break;

    // Skip photo captions, treasurer-only lines, and committee lists
    if (/^(?:Seated|Standing)\s+/iu.test(line)) continue;
    if (/^Treasurer\s*:/iu.test(line)) continue;

    // Explicit vacant row (e.g. "Vacant | Trustee | Term Ends June 2030" or standalone "Vacant")
    if (/^Vacant(?:\s*\|.*|\s+Seat)?$/iu.test(line)) {
      vacantSeats += 1;
      inRoster = true;
      continue;
    }

    // Pipe-delimited line (e.g. Albany: "Paige Allen | President, 2026 – 2027 | Term: July 2024 – June 2029 |")
    if (line.includes('|')) {
      const parts = line
        .split('|')
        .map((p) => words(p))
        .filter((p) => p.length > 0);
      const first = parts[0] ?? '';
      const rest = parts.slice(1).join(' | ');
      if (/\b(?:Trustee|President|Secretary|Term)\b/iu.test(rest)) {
        const name = cleanCandidatePersonName(first);
        if (name !== null) {
          inRoster = true;
          addOrMergeTrustee(trustees, {
            name,
            role: extractRole(rest),
            termEnd: parseTermEndDate(rest),
            quote: scrubContact(parts.join(' | ')),
          });
          continue;
        }
      }
    }

    // Inline line with term bracket or hyphen-separated role + term (Cornwall, Huntington)
    if (/(?:\[terms?\s+expires?|\bTerm\s*:\s*)/iu.test(line)) {
      const termEnd = parseTermEndDate(line);
      const beforeTerm = line
        .replace(/\[[^\]]*\]/gu, '')
        .replace(/\bTerm\s*:.*$/iu, '')
        .trim();
      const splitMatch = /^([^,–—-]+?)\s*(?:,|[-–—])\s*(.+)$/u.exec(beforeTerm);
      const nameRaw = splitMatch?.[1] ?? beforeTerm;
      const roleRaw = splitMatch?.[2] ?? '';
      const name = cleanCandidatePersonName(nameRaw);
      if (name !== null) {
        inRoster = true;
        addOrMergeTrustee(trustees, {
          name,
          role: extractRole(roleRaw),
          termEnd,
          quote: scrubContact(line),
        });
        continue;
      }
    }

    // Stacked card layout (Ossining, Fairport): Person Name followed by Role and/or Term line
    const next1 = rawLines[i + 1] ?? '';
    const next2 = rawLines[i + 2] ?? '';
    const hasCardDetail =
      TERM_DETAIL_LINE_RE.test(next1) ||
      (ROLE_ONLY_LINE_RE.test(next1) && TERM_DETAIL_LINE_RE.test(next2));
    if (hasCardDetail) {
      const name = cleanCandidatePersonName(line);
      if (name !== null) {
        inRoster = true;
        const detailParts = [next1];
        let skip = 1;
        if (ROLE_ONLY_LINE_RE.test(next1) && TERM_DETAIL_LINE_RE.test(next2)) {
          detailParts.push(next2);
          skip = 2;
        }
        const detail = detailParts.join(' | ');
        addOrMergeTrustee(trustees, {
          name,
          role: extractRole(detail),
          termEnd: parseTermEndDate(detail),
          quote: scrubContact(`${name} | ${detail}`),
        });
        i += skip;
      }
    }
  }

  const total = trustees.size + vacantSeats;
  return {
    printedBoardSize: printed.size,
    printedBoardSizeQuote: printed.quote,
    vacantSeats,
    effectiveBoardSize: printed.size ?? (total >= 5 ? total : null),
    trustees: [...trustees.values()],
  };
}

/**
 * Converts parsed sitting trustees from an official New York library board-of-trustees page into
 * zero-PII `DirectoryRow` records carrying each trustee's name, role, term end, and grounded board
 * size.
 */
export function buildNyLibraryTrusteeRows(
  parsed: ParsedNyLibraryTrusteesPage,
  entry: Pick<NyLibraryEntry, 'name' | 'county' | 'siteUrl' | 'trusteePageUrl' | 'elected'>,
  readOn: string,
): readonly DirectoryRow[] {
  if (!entry.elected || !IsoDateSchema.safeParse(readOn).success) return [];
  const sourceUrl = officialUrl(entry.trusteePageUrl ?? entry.siteUrl);
  if (sourceUrl === null) return [];
  const site = entry.siteUrl === null ? null : officialUrl(entry.siteUrl);
  const bodyPage =
    entry.trusteePageUrl !== null && (site === null || sameHost(site, entry.trusteePageUrl))
      ? officialUrl(entry.trusteePageUrl)
      : null;

  const rows: DirectoryRow[] = [];
  for (const trustee of parsed.trustees) {
    const holder = holderName(trustee.name);
    if (holder === null) continue;
    rows.push(
      directoryRow({
        directory: NY_STATE_LIBRARY_DISTRICTS.key,
        unit: {
          state: 'NY',
          name: entry.name,
          kind: 'special_district',
          county: entry.county,
        },
        officeTitle: 'Library Trustee',
        bodyName: `${entry.name} Board of Trustees`,
        holder,
        role: trustee.role,
        selection: 'elected',
        termEnd: trustee.termEnd,
        bodySize: parsed.effectiveBoardSize,
        unitSite: site,
        bodyPage,
        sourceUrl,
        quote: scrubContact(trustee.quote),
        readOn,
      }),
    );
  }
  return rows;
}

/** Loads and validates the 207-row New York library table from `data/ny-libraries.json`. */
export async function loadNyLibraries(dir: string = dataDir()): Promise<readonly NyLibraryEntry[]> {
  const raw = await readFile(join(dir, 'ny-libraries.json'), 'utf8');
  const parsed = NyLibrariesFileSchema.parse(JSON.parse(raw));
  const seen = new Set<string>();
  for (const entry of parsed.libraries) {
    if (seen.has(entry.censusKey)) {
      throw new Error(`data/ny-libraries.json: duplicate censusKey ${entry.censusKey}`);
    }
    seen.add(entry.censusKey);
  }
  return parsed.libraries;
}

function sameHost(a: string, b: string): boolean {
  try {
    return (
      new URL(a).hostname.toLowerCase().replace(/^www\./u, '') ===
      new URL(b).hostname.toLowerCase().replace(/^www\./u, '')
    );
  } catch {
    return false;
  }
}

/**
 * Converts verified New York library entries into zero-PII `DirectoryRow` discovery/size records.
 * Skips appointed boards (`elected: false`), hosts that refuse automated reading, and rows with
 * neither a verified site nor a verified board size.
 */
export function buildNyLibraryDirectoryRows(
  entries: readonly NyLibraryEntry[],
  readOn: string,
): readonly DirectoryRow[] {
  if (!IsoDateSchema.safeParse(readOn).success) return [];
  const rows: DirectoryRow[] = [];

  for (const entry of entries) {
    if (!entry.elected) continue;
    if (entry.siteStatus === 'refuses') continue;

    const site = entry.siteUrl === null ? null : officialUrl(entry.siteUrl);
    const page = entry.trusteePageUrl === null ? null : officialUrl(entry.trusteePageUrl);
    const bodyPage = page !== null && (site === null || sameHost(site, page)) ? page : null;
    const bodySize = entry.boardSizeVerified ? entry.trusteesChecked : null;

    if (site === null && bodyPage === null && bodySize === null) continue;

    const sourceUrl =
      bodyPage ??
      site ??
      (entry.directoryType === 'public_special_legislative_district'
        ? NY_STATE_LIBRARY_SPECIAL_URL
        : NY_STATE_LIBRARY_SCHOOL_URL);
    const quoteParts = [
      entry.name,
      entry.county,
      DIRECTORY_TYPE_LABEL[entry.directoryType],
      bodySize !== null ? `${String(bodySize)} trustees` : null,
      bodyPage ?? site,
    ].filter((part): part is string => part !== null && part.trim() !== '');

    rows.push(
      directoryRow({
        directory: NY_STATE_LIBRARY_DISTRICTS.key,
        unit: {
          state: 'NY',
          name: entry.name,
          kind: 'special_district',
          county: entry.county,
        },
        selection: 'elected',
        bodySize,
        unitSite: site,
        bodyPage,
        sourceUrl,
        quote: words(quoteParts.join(' | ')),
        readOn,
      }),
    );
  }

  return rows;
}

/** Reads the verified New York library discovery/size table into Stage 9 local directories. */
export async function readNyStateLibraryDistricts(
  ctx: Pick<RunContext, 'today'>,
  dir: string = dataDir(),
): Promise<DirectoryRead> {
  const entries = await loadNyLibraries(dir);
  const rawRows = buildNyLibraryDirectoryRows(entries, ctx.today);
  const clean = cleanRows(rawRows);
  return {
    kind: 'ok',
    directory: NY_STATE_LIBRARY_DISTRICTS.key,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, 0),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
