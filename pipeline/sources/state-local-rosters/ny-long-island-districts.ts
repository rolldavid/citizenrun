// Long Island, New York elected park and sanitary districts reader (`ny-long-island-districts`):
// reads all six Long Island elected special district boards strictly in memory
// (`transientStream: true`):
// 1. Mattituck Park District (Suffolk County)
// 2. Cutchogue-New Suffolk Park District (Suffolk County) — holds any member whose term ended in
//    2025 (e.g., `2022–2025`).
// 3. Orient-East Marion Park District (Suffolk County)
// 4. Great Neck Park District (Nassau County) — voted 8 December 2026; if page `asOf` is before
//    `2027-01-01` (or unprinted) and `readOn >= '2027-01-01'`, holds stale pre-turnover names and
//    flags the district for a post-January-1 re-read.
// 5. Manhasset Park District (Nassau County) — posts/titles stand apart from names; pairs posts
//    cleanly as `role` and never emits bare office titles as holder names.
// 6. Hempstead Sanitary District 2 (Nassau County) — total board size is not printed (`bodySize: null`).
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { isTermCurrentForElection } from '../../stages/local/roster-retention.ts';
import { isPdfBytes, pdfPageLines, streamTransient, type PdfLine } from './batch23-shared.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  hasUnsafeComma,
  holderName,
  isExplicitVacancyText,
  isNonPersonDirectoryPhrase,
  isTermEndBeyondReaderFloor,
  parseMonthDayYear,
  parseSlashDate,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ny-long-island-districts'] as const;

/** December 2025 election date for Cutchogue-New Suffolk Park District (holds 2022–2025 terms). */
export const CUTCHOGUE_HELD_TERM_END_YEAR = 2025;
export const CUTCHOGUE_LAST_ELECTION_DATE = '2025-12-09';

/** Great Neck Park District voted 8 December 2026; new terms take office 1 January 2027. */
export const GREAT_NECK_ELECTION_DATE = '2026-12-08';
export const GREAT_NECK_TURNOVER_DATE = '2027-01-01';

export type LongIslandDistrictKey =
  | 'mattituck'
  | 'cutchogue-new-suffolk'
  | 'orient-east-marion'
  | 'great-neck'
  | 'manhasset'
  | 'hempstead-sanitary-2';

export type LongIslandDistrictConfig = {
  readonly districtId: LongIslandDistrictKey;
  readonly name: string;
  readonly county: 'Suffolk County' | 'Nassau County';
  readonly url: string;
  readonly host: string;
  readonly defaultBodySize: number | null;
};

export const NY_LONG_ISLAND_DISTRICTS_SOURCES: readonly LongIslandDistrictConfig[] = [
  {
    districtId: 'mattituck',
    name: 'Mattituck Park District',
    county: 'Suffolk County',
    url: 'https://www.mattituckparks.gov/about-mattituck-park-district',
    host: 'www.mattituckparks.gov',
    defaultBodySize: 3,
  },
  {
    districtId: 'cutchogue-new-suffolk',
    name: 'Cutchogue-New Suffolk Park District',
    county: 'Suffolk County',
    url: 'https://cutchoguenewsuffolkparksny.gov/commission/',
    host: 'cutchoguenewsuffolkparksny.gov',
    defaultBodySize: 3,
  },
  {
    districtId: 'orient-east-marion',
    name: 'Orient-East Marion Park District',
    county: 'Suffolk County',
    url: 'https://www.orienteastmarionparks.gov/',
    host: 'www.orienteastmarionparks.gov',
    defaultBodySize: 3,
  },
  {
    districtId: 'great-neck',
    name: 'Great Neck Park District',
    county: 'Nassau County',
    url: 'https://www.gnparksny.gov/150/Board-of-Commissioners',
    host: 'www.gnparksny.gov',
    defaultBodySize: 3,
  },
  {
    districtId: 'manhasset',
    name: 'Manhasset Park District',
    county: 'Nassau County',
    url: 'https://manhassetparkdistrictny.gov/',
    host: 'manhassetparkdistrictny.gov',
    defaultBodySize: 3,
  },
  {
    districtId: 'hempstead-sanitary-2',
    name: 'Hempstead Sanitary District 2',
    county: 'Nassau County',
    url: 'https://sani2.com/document/78582',
    host: 'sani2.com',
    defaultBodySize: null,
  },
] as const;

export const NY_LONG_ISLAND_DISTRICTS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'NY',
  name: 'Long Island Elected Park & Sanitary Districts',
  publisher:
    'Mattituck, Cutchogue-New Suffolk, Orient-East Marion, Great Neck, Manhasset, and Hempstead Sanitary District 2',
  url: 'https://www.mattituckparks.gov/about-mattituck-park-district',
  hosts: [
    'www.mattituckparks.gov',
    'cutchoguenewsuffolkparksny.gov',
    'www.orienteastmarionparks.gov',
    'www.gnparksny.gov',
    'manhassetparkdistrictny.gov',
    'sani2.com',
  ],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-31',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'holder',
    'role',
    'termStart',
    'termEnd',
    'bodySize',
    'selection',
    'asOf',
  ],
  notes:
    'Streams all six Long Island elected park and sanitary district commissioner pages strictly in memory, holding Cutchogue-New Suffolk 2022–2025 ended terms, holding pre-2027-01-01 Great Neck names after its 8 December 2026 vote, separating standalone titles from names in Manhasset, and leaving Hempstead Sanitary District 2 bodySize null.',
};

const MAX_DOC_BYTES = 5_000_000;

const INLINE_CONTACT_RE =
  /(?:\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}|\b\d{3}[-.]\d{4}\b|\S+@\S+|\bP\.?\s*O\.?\s*Box\s+\d+[^|;]*|\b\d{1,6}\s+[A-Za-z0-9.'-]+\s+(?:Rd|Road|St|Street|Ave|Avenue|Ln|Lane|Dr|Drive|Way|Ct|Court|Blvd|Pkwy|Parkway|Pl|Place)\b\.?[^|;]*|\bNY\s+\d{5}(?:-\d{4})?\b)/giu;

const HONORIFIC_RE = /^(?:(?:Dr|Mr|Mrs|Ms|Miss|Hon|Rev)\.?\s+)+/iu;

const TERM_RANGE_RE =
  /(?:term(?:\s+(?:expires?|ends?|dates?|years?))?\s*[:#-]?\s*)?\b(20\d{2})\s*(?:[-–—]|to)\s*(20\d{2})\b/iu;
const TERM_SINGLE_END_RE =
  /\b(?:term\s*(?:expires?|ends?)?|exp(?:ires?)?\.?|ends?)\s*[:#-]?\s*(?:12\/31\/|dec(?:ember)?\.?\s+31,?\s+)?(20\d{2})\b/iu;

const STANDALONE_POST_RE =
  /^(?:board\s+of\s+commissioners|park\s+commissioners?|sanitary\s+commissioners?|commissioners?|chairman|chairwoman|chairperson|chair|vice[- ]?chair(?:man|woman|person)?|president|vice[- ]?president|secretary|treasurer|secretary\s*[/&-]\s*treasurer|park\s+district\s+commissioner|elected\s+commissioner)$/iu;

const PURE_ROLE_LABELS: ReadonlyMap<string, string> = new Map([
  ['chairman', 'Chairman'],
  ['chairwoman', 'Chairwoman'],
  ['chairperson', 'Chairperson'],
  ['chair', 'Chair'],
  ['vice chair', 'Vice Chair'],
  ['vice-chair', 'Vice Chair'],
  ['vice chairman', 'Vice Chairman'],
  ['vice chairperson', 'Vice Chairperson'],
  ['president', 'President'],
  ['vice president', 'Vice President'],
  ['vice-president', 'Vice President'],
  ['secretary', 'Secretary'],
  ['treasurer', 'Treasurer'],
  ['secretary/treasurer', 'Secretary/Treasurer'],
  ['secretary-treasurer', 'Secretary/Treasurer'],
]);

const HIRED_STAFF_LINE_RE =
  /\b(?:superintendent|general\s+manager|park\s+manager|district\s+manager|attorney|counsel|accountant|engineer|clerk\s+to\s+the\s+board|administrative\s+assistant|office\s+manager|recreation\s+director|maintenance|foreman|supervisor\s+of\s+parks)\b/iu;

const LEADING_COMMISSIONER_PREFIX_RE =
  /^(?:commissioner|chair(?:man|woman|person)?|vice[- ]?chair(?:man|woman|person)?|president|vice[- ]?president|secretary(?:\s*[/&-]\s*treasurer)?|treasurer)\s*[:–—-]\s*(.+)$/iu;

const TRAILING_ROLE_RE =
  /(?:\s*[,–—-]\s*|\s*\()(chair(?:man|woman|person)?|vice[- ]?chair(?:man|woman|person)?|president|vice[- ]?president|secretary(?:\s*[/&-]\s*treasurer)?|treasurer|commissioner)\)?$/iu;

const AS_OF_DATE_RE =
  /\b(?:as\s+of|updated|last\s+updated|effective|revised)\s*[:#-]?\s*([A-Za-z]+\s+\d{1,2},\s*20\d{2}|\d{1,2}\/\d{1,2}\/20\d{2}|20\d{2}-\d{2}-\d{2})\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function stripContact(raw: string): string {
  return words(
    raw
      .replace(INLINE_CONTACT_RE, ' ')
      .replace(/\(\s*\)/gu, ' ')
      .replace(/\s*[,;|•:–—-]+\s*$/u, '')
      .replace(/^\s*[,;|•:–—-]+\s*/u, ''),
  );
}

function extractLinesFromHtml(html: string): string[] {
  const $ = load(html);
  $('script, style, noscript, svg, nav, header, footer').remove();
  $('br').replaceWith('\n');
  $('h1, h2, h3, h4, h5, h6, p, li, tr, div, dt, dd, section, article').each((_idx, el) => {
    $(el).prepend('\n');
    $(el).append('\n');
  });
  $('td, th').each((_idx, el) => {
    $(el).append(' | ');
  });
  const root = $('main, article, #content, .content, body').first();
  const raw = root.length > 0 ? root.text() : $.root().text();
  return raw
    .split(/\r?\n/u)
    .map((line) =>
      words(line)
        .replace(/\|\s*$/u, '')
        .trim(),
    )
    .filter((line) => line !== '');
}

/** Extracts an `asOf` ISO date (`YYYY-MM-DD`) printed on a district page if present. */
export function extractLongIslandPageAsOf(text: string): string | null {
  const match = AS_OF_DATE_RE.exec(text);
  if (match?.[1] === undefined) return null;
  const raw = words(match[1]);
  if (/^\d{4}-\d{2}-\d{2}$/u.test(raw)) return raw;
  return parseMonthDayYear(raw) ?? parseSlashDate(raw);
}

function extractTermYears(raw: string): {
  readonly termStart: string | null;
  readonly termEnd: string | null;
  readonly endYear: number | null;
} {
  const range = TERM_RANGE_RE.exec(raw);
  if (range?.[1] !== undefined && range[2] !== undefined) {
    const start = Number(range[1]);
    const end = Number(range[2]);
    if (start >= 2015 && end >= start && end <= 2040) {
      return { termStart: String(start), termEnd: String(end), endYear: end };
    }
  }
  const single = TERM_SINGLE_END_RE.exec(raw);
  if (single?.[1] !== undefined) {
    const end = Number(single[1]);
    if (end >= 2015 && end <= 2040) {
      return { termStart: null, termEnd: String(end), endYear: end };
    }
  }
  return { termStart: null, termEnd: null, endYear: null };
}

function canonicalRoleLabel(raw: string): string | null {
  const norm = words(raw)
    .toLowerCase()
    .replace(/[:–—-]+$/u, '')
    .trim();
  return PURE_ROLE_LABELS.get(norm) ?? null;
}

type RawMember = {
  readonly name: string;
  role: string | null;
  termStart: string | null;
  termEnd: string | null;
  endYear: number | null;
};

function extractDistrictMembersFromLines(
  lines: readonly string[],
  opts: { readonly separatePostLines?: boolean } = {},
): { readonly members: readonly RawMember[]; readonly vacancies: number } {
  const members: RawMember[] = [];
  let vacancies = 0;
  let pendingRole: string | null = null;
  let activeMember: RawMember | null = null;
  let inStaffSection = false;

  for (const rawLine of lines) {
    const segments = rawLine
      .split('|')
      .map((s) => words(s))
      .filter((s) => s !== '');

    for (const seg of segments) {
      if (/^(?:staff|administration|employees|office\s+staff|management)$/iu.test(seg)) {
        inStaffSection = true;
        pendingRole = null;
        activeMember = null;
        continue;
      }
      if (
        /\bboard\s+of\s+commissioners\b|\bcommissioners?\b/iu.test(seg) &&
        STANDALONE_POST_RE.test(seg)
      ) {
        inStaffSection = false;
        continue;
      }
      if (inStaffSection) continue;
      if (HIRED_STAFF_LINE_RE.test(seg)) {
        pendingRole = null;
        continue;
      }

      const term = extractTermYears(seg);
      const withoutTerm = stripContact(
        seg
          .replace(TERM_RANGE_RE, ' ')
          .replace(TERM_SINGLE_END_RE, ' ')
          .replace(/\bterm\s*[:#-]?\s*$/iu, ' '),
      );

      // Pure term line attached to the preceding commissioner.
      if (withoutTerm === '' && term.termEnd !== null) {
        if (activeMember !== null && activeMember.termEnd === null) {
          activeMember.termStart = term.termStart;
          activeMember.termEnd = term.termEnd;
          activeMember.endYear = term.endYear;
        }
        continue;
      }

      if (withoutTerm === '') continue;

      if (isExplicitVacancyText(withoutTerm)) {
        vacancies += 1;
        pendingRole = null;
        activeMember = null;
        continue;
      }

      // Standalone post/title line (critical for Manhasset Park District where titles stand apart).
      const cleanProbe = withoutTerm.replace(/[:–—-]+$/u, '').trim();
      if (STANDALONE_POST_RE.test(cleanProbe)) {
        const mappedRole = canonicalRoleLabel(cleanProbe);
        if (mappedRole !== null) {
          if (
            opts.separatePostLines &&
            activeMember !== null &&
            activeMember.role === null &&
            pendingRole === null
          ) {
            activeMember.role = mappedRole;
          } else {
            pendingRole = mappedRole;
          }
        }
        continue;
      }

      // Inline `Role: Name` or `Commissioner: Name`
      let role: string | null = pendingRole;
      let candidate = withoutTerm;
      const leadingMatch = LEADING_COMMISSIONER_PREFIX_RE.exec(candidate);
      if (leadingMatch?.[1] !== undefined) {
        const prefix = words(candidate.slice(0, candidate.search(/[:–—-]/u)));
        role = canonicalRoleLabel(prefix) ?? role;
        candidate = words(leadingMatch[1]);
      } else {
        const trailingMatch = TRAILING_ROLE_RE.exec(candidate);
        if (trailingMatch?.[1] !== undefined) {
          role = canonicalRoleLabel(trailingMatch[1]) ?? role;
          candidate = words(candidate.slice(0, trailingMatch.index));
        }
      }

      candidate = words(candidate.replace(HONORIFIC_RE, ''));
      if (
        candidate === '' ||
        STANDALONE_POST_RE.test(candidate) ||
        isNonPersonDirectoryPhrase(candidate) ||
        looksPersonal(candidate)
      ) {
        continue;
      }

      const holder = holderName(candidate);
      if (
        holder === null ||
        holder.first === null ||
        holder.last === null ||
        hasUnsafeComma(candidate, holder)
      ) {
        continue;
      }

      const member: RawMember = {
        name: holder.full,
        role,
        termStart: term.termStart,
        termEnd: term.termEnd,
        endYear: term.endYear,
      };
      members.push(member);
      activeMember = member;
      pendingRole = null;
    }
  }

  return { members, vacancies };
}

export type ParseLongIslandDistrictResult = {
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
  readonly heldCount: number;
  readonly needsPostTurnoverReread: boolean;
  readonly droppedContact: number;
};

function buildDistrictRows(
  config: LongIslandDistrictConfig,
  members: readonly RawMember[],
  vacancies: number,
  opts: {
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly asOf: string | null;
    readonly holdEndedYearAtOrBefore?: number;
    readonly lastElectionDate?: string;
    readonly holdPreTurnoverDate?: string;
  },
): ParseLongIslandDistrictResult {
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let heldCount = 0;
  let needsPostTurnoverReread = false;

  if (vacancies > 0) {
    unread.push(`${config.name}: ${String(vacancies)} vacant seat${vacancies === 1 ? '' : 's'}`);
  }

  const preTurnoverHoldActive =
    opts.holdPreTurnoverDate !== undefined &&
    opts.readOn >= opts.holdPreTurnoverDate &&
    (opts.asOf === null || opts.asOf < opts.holdPreTurnoverDate);

  if (preTurnoverHoldActive) {
    needsPostTurnoverReread = true;
    unread.push(
      `${config.name}: held stale pre-${opts.holdPreTurnoverDate} names after ${GREAT_NECK_ELECTION_DATE} vote; re-read required after ${opts.holdPreTurnoverDate}`,
    );
  }

  for (const member of members) {
    // TRAP (Great Neck Park District): hold stale pre-2027-01-01 names once readOn >= 2027-01-01
    // unless the member carries an explicit post-2026 running term on a refreshed page.
    if (preTurnoverHoldActive) {
      heldCount += 1;
      continue;
    }

    // TRAP (Cutchogue-New Suffolk Park District): hold any member whose term ended in 2025 (e.g. 2022–2025).
    if (
      opts.holdEndedYearAtOrBefore !== undefined &&
      member.endYear !== null &&
      member.endYear <= opts.holdEndedYearAtOrBefore
    ) {
      heldCount += 1;
      unread.push(
        `${config.name}: held ended term ${member.termStart ?? '?'}-${member.termEnd ?? String(member.endYear)}`,
      );
      continue;
    }

    if (
      member.termEnd !== null &&
      (isTermEndBeyondReaderFloor(member.termEnd, opts.readOn) ||
        (opts.lastElectionDate !== undefined &&
          !isTermCurrentForElection(member.termEnd, opts.lastElectionDate, opts.readOn)))
    ) {
      heldCount += 1;
      unread.push(`${config.name}: held expired term ending ${member.termEnd}`);
      continue;
    }

    const holder = holderName(member.name);
    if (holder === null || holder.first === null || holder.last === null) continue;
    const personId = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
    if (seen.has(personId)) continue;
    seen.add(personId);

    const termLabel =
      member.termStart !== null && member.termEnd !== null
        ? `Term ${member.termStart}-${member.termEnd}`
        : member.termEnd !== null
          ? `Term ends ${member.termEnd}`
          : null;
    const quoteParts = [
      `${config.name} (${config.county})`,
      'Commissioner',
      member.role,
      holder.full,
      termLabel,
      opts.asOf !== null ? `as of ${opts.asOf}` : null,
    ].filter((part): part is string => part !== null && part !== '');

    rows.push(
      directoryRow({
        directory: NY_LONG_ISLAND_DISTRICTS.key,
        unit: {
          state: 'NY',
          name: config.name,
          kind: 'special_district',
          county: config.county,
        },
        officeTitle: 'Commissioner',
        bodyName: 'Board of Commissioners',
        holder,
        role: member.role,
        termStart: member.termStart,
        termEnd: member.termEnd,
        bodySize: config.defaultBodySize,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: words(quoteParts.join(' | ')),
        readOn: opts.readOn,
        asOf: opts.asOf,
      }),
    );
  }

  rows.sort((a, b) => byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''));
  const cleaned = cleanRows(rows);
  return {
    rows: cleaned.rows,
    unread: withoutContact(unread),
    heldCount,
    needsPostTurnoverReread,
    droppedContact: cleaned.droppedContact,
  };
}

function getConfig(districtId: LongIslandDistrictKey): LongIslandDistrictConfig {
  const found = NY_LONG_ISLAND_DISTRICTS_SOURCES.find((d) => d.districtId === districtId);
  if (found === undefined) {
    throw new Error(`Missing Long Island district config: ${districtId}`);
  }
  return found;
}

/** Parses Mattituck Park District (Suffolk County) HTML. */
export function parseMattituckParkDistrictHtml(
  html: string,
  opts: { readonly readOn: string; readonly sourceUrl?: string; readonly asOf?: string | null },
): ParseLongIslandDistrictResult {
  const cfg = getConfig('mattituck');
  const lines = extractLinesFromHtml(html);
  const asOf = opts.asOf ?? extractLongIslandPageAsOf(lines.join(' '));
  const { members, vacancies } = extractDistrictMembersFromLines(lines);
  return buildDistrictRows(cfg, members, vacancies, {
    sourceUrl: opts.sourceUrl ?? cfg.url,
    readOn: opts.readOn,
    asOf,
  });
}

/**
 * Parses Cutchogue-New Suffolk Park District (Suffolk County) HTML, holding any member whose
 * printed term ended in 2025 (such as `2022–2025`).
 */
export function parseCutchogueParkDistrictHtml(
  html: string,
  opts: { readonly readOn: string; readonly sourceUrl?: string; readonly asOf?: string | null },
): ParseLongIslandDistrictResult {
  const cfg = getConfig('cutchogue-new-suffolk');
  const lines = extractLinesFromHtml(html);
  const asOf = opts.asOf ?? extractLongIslandPageAsOf(lines.join(' '));
  const { members, vacancies } = extractDistrictMembersFromLines(lines);
  return buildDistrictRows(cfg, members, vacancies, {
    sourceUrl: opts.sourceUrl ?? cfg.url,
    readOn: opts.readOn,
    asOf,
    holdEndedYearAtOrBefore: CUTCHOGUE_HELD_TERM_END_YEAR,
    lastElectionDate: CUTCHOGUE_LAST_ELECTION_DATE,
  });
}

/** Parses Orient-East Marion Park District (Suffolk County) HTML. */
export function parseOrientEastMarionParkDistrictHtml(
  html: string,
  opts: { readonly readOn: string; readonly sourceUrl?: string; readonly asOf?: string | null },
): ParseLongIslandDistrictResult {
  const cfg = getConfig('orient-east-marion');
  const lines = extractLinesFromHtml(html);
  const asOf = opts.asOf ?? extractLongIslandPageAsOf(lines.join(' '));
  const { members, vacancies } = extractDistrictMembersFromLines(lines);
  return buildDistrictRows(cfg, members, vacancies, {
    sourceUrl: opts.sourceUrl ?? cfg.url,
    readOn: opts.readOn,
    asOf,
  });
}

/**
 * Parses Great Neck Park District (Nassau County) HTML. Because Great Neck voted on 8 December
 * 2026 for terms starting `2027-01-01`, holds stale pre-turnover names and flags for post-Jan-1
 * re-read whenever `readOn >= '2027-01-01'` and the page `asOf` is missing or `< '2027-01-01'`.
 */
export function parseGreatNeckParkDistrictHtml(
  html: string,
  opts: { readonly readOn: string; readonly sourceUrl?: string; readonly asOf?: string | null },
): ParseLongIslandDistrictResult {
  const cfg = getConfig('great-neck');
  const lines = extractLinesFromHtml(html);
  const asOf = opts.asOf !== undefined ? opts.asOf : extractLongIslandPageAsOf(lines.join(' '));
  const { members, vacancies } = extractDistrictMembersFromLines(lines);
  return buildDistrictRows(cfg, members, vacancies, {
    sourceUrl: opts.sourceUrl ?? cfg.url,
    readOn: opts.readOn,
    asOf,
    holdPreTurnoverDate: GREAT_NECK_TURNOVER_DATE,
  });
}

/**
 * Parses Manhasset Park District (Nassau County) HTML where office posts/titles stand apart from
 * names, ensuring standalone titles are paired as `role` and never emitted as holder names.
 */
export function parseManhassetParkDistrictHtml(
  html: string,
  opts: { readonly readOn: string; readonly sourceUrl?: string; readonly asOf?: string | null },
): ParseLongIslandDistrictResult {
  const cfg = getConfig('manhasset');
  const lines = extractLinesFromHtml(html);
  const asOf = opts.asOf ?? extractLongIslandPageAsOf(lines.join(' '));
  const { members, vacancies } = extractDistrictMembersFromLines(lines, {
    separatePostLines: true,
  });
  return buildDistrictRows(cfg, members, vacancies, {
    sourceUrl: opts.sourceUrl ?? cfg.url,
    readOn: opts.readOn,
    asOf,
  });
}

/**
 * Parses Hempstead Sanitary District 2 (Nassau County) HTML. Total board size is not printed on
 * the document, so `bodySize` is always `null`.
 */
export function parseHempsteadSanitaryDistrict2Html(
  html: string,
  opts: { readonly readOn: string; readonly sourceUrl?: string; readonly asOf?: string | null },
): ParseLongIslandDistrictResult {
  const cfg = getConfig('hempstead-sanitary-2');
  const lines = extractLinesFromHtml(html);
  const asOf = opts.asOf ?? extractLongIslandPageAsOf(lines.join(' '));
  const { members, vacancies } = extractDistrictMembersFromLines(lines);
  return buildDistrictRows(cfg, members, vacancies, {
    sourceUrl: opts.sourceUrl ?? cfg.url,
    readOn: opts.readOn,
    asOf,
  });
}

/**
 * Parses Hempstead Sanitary District 2 (Nassau County) PDF lines (`bodySize: null`).
 */
export function parseHempsteadSanitaryDistrict2PdfLines(
  pages: readonly (readonly PdfLine[])[],
  opts: { readonly readOn: string; readonly sourceUrl?: string; readonly asOf?: string | null },
): ParseLongIslandDistrictResult {
  const cfg = getConfig('hempstead-sanitary-2');
  const lines: string[] = [];
  for (const page of pages) {
    for (const row of page) {
      const joined = words(row.map((item) => item.str).join(' '));
      if (joined !== '') lines.push(joined);
    }
  }
  const asOf = opts.asOf ?? extractLongIslandPageAsOf(lines.join(' '));
  const { members, vacancies } = extractDistrictMembersFromLines(lines);
  return buildDistrictRows(cfg, members, vacancies, {
    sourceUrl: opts.sourceUrl ?? cfg.url,
    readOn: opts.readOn,
    asOf,
  });
}

/**
 * Reads all six Long Island elected park and sanitary districts strictly in memory
 * (`transientStream: true`).
 */
export async function readNyLongIslandDistricts(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NY_LONG_ISLAND_DISTRICTS.key;
  const allRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;
  let droppedContact = 0;

  for (const cfg of NY_LONG_ISLAND_DISTRICTS_SOURCES) {
    const res = await streamTransient(ctx, cfg.url, 'NY', MAX_DOC_BYTES);
    if (res.kind !== 'ok') {
      if (res.kind === 'refused') refused.push(cfg.url);
      else failed.push(cfg.url);
      continue;
    }
    documents += 1;

    let parsed: ParseLongIslandDistrictResult;
    if (cfg.districtId === 'hempstead-sanitary-2' && isPdfBytes(res.bytes)) {
      const pdfPages = await pdfPageLines(res.bytes);
      parsed = parseHempsteadSanitaryDistrict2PdfLines(pdfPages, {
        readOn: ctx.today,
        sourceUrl: res.finalUrl,
      });
    } else {
      const html = res.bytes.toString('utf8');
      switch (cfg.districtId) {
        case 'mattituck':
          parsed = parseMattituckParkDistrictHtml(html, {
            readOn: ctx.today,
            sourceUrl: res.finalUrl,
          });
          break;
        case 'cutchogue-new-suffolk':
          parsed = parseCutchogueParkDistrictHtml(html, {
            readOn: ctx.today,
            sourceUrl: res.finalUrl,
          });
          break;
        case 'orient-east-marion':
          parsed = parseOrientEastMarionParkDistrictHtml(html, {
            readOn: ctx.today,
            sourceUrl: res.finalUrl,
          });
          break;
        case 'great-neck':
          parsed = parseGreatNeckParkDistrictHtml(html, {
            readOn: ctx.today,
            sourceUrl: res.finalUrl,
          });
          break;
        case 'manhasset':
          parsed = parseManhassetParkDistrictHtml(html, {
            readOn: ctx.today,
            sourceUrl: res.finalUrl,
          });
          break;
        case 'hempstead-sanitary-2':
          parsed = parseHempsteadSanitaryDistrict2Html(html, {
            readOn: ctx.today,
            sourceUrl: res.finalUrl,
          });
          break;
      }
    }

    allRows.push(...parsed.rows);
    unread.push(...parsed.unread);
    droppedContact += parsed.droppedContact;
  }

  const cleaned = cleanRows(allRows);
  droppedContact += cleaned.droppedContact;
  if (cleaned.rows.length === 0) {
    if (refused.length > 0 && documents === 0) {
      return {
        kind: 'refused',
        directory,
        url: refused[0] ?? NY_LONG_ISLAND_DISTRICTS.url,
        status: 403,
      };
    }
    if (documents === 0) {
      return {
        kind: 'fetch_error',
        directory,
        url: failed[0] ?? NY_LONG_ISLAND_DISTRICTS.url,
      };
    }
    return { kind: 'format', directory, url: NY_LONG_ISLAND_DISTRICTS.url };
  }

  const cleanUnread = withoutContact(unread);
  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, droppedContact, cleanUnread.length),
    refused,
    failed,
    unreadLines: cleanUnread,
  };
}
