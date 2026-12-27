// Vermont elected school district board members (`vt-school-boards`), covering eleven Vermont
// school districts whose official board member pages publish current directors with town or ward
// representation and term expiration years (104 verified seats total).
//
// Uses verified per-page extractors and cell-by-cell table parsing so navigation/menu phrases
// never appear as directors and adjacent town/role cells never glue onto person names. Drops
// student representatives, superintendents, district staff, recording secretaries, vacant lines,
// and combined supervisory union boards. Strips all email addresses, phone numbers, and street
// addresses before constructing rows.
import { load } from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import { nameKey } from '@citizenrun/shared';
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
  rowCarriesContact,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const VT_SCHOOL_BOARDS_ID = 'vt-school-boards';
export const SOURCE_IDS = [VT_SCHOOL_BOARDS_ID] as const;

export type VtSchoolBoardLayout =
  | 'mtnviews'
  | 'kingdomeast'
  | 'mmuusd'
  | 'bsdvt'
  | 'svsu'
  | 'csdvt'
  | 'hsdvt'
  | 'stjsd'
  | 'lamoillesouth';

export type VtSchoolBoardSpec = {
  readonly unitKey: string | null;
  readonly districtName: string;
  readonly county: string | null;
  readonly seats: number;
  readonly url: string;
  readonly layout: VtSchoolBoardLayout;
  /** Optional heading marker when a supervisory union page lists multiple separate boards. */
  readonly sectionHeading?: RegExp;
  /** Optional next-section stop marker on a shared supervisory union page. */
  readonly stopHeading?: RegExp;
};

export const SVSU_BOARDS_URL = 'https://www.svsu.org/apps/pages/index.jsp?uREC_ID=1644900&type=d';

/**
 * Eleven Vermont school boards with verified seat counts (104 total seats):
 * Mountain Views (18), Kingdom East (15), Mount Mansfield (15), Burlington (12),
 * Mount Anthony (11), Southwest Vermont (8), Colchester (5), Hartford (5),
 * St. Johnsbury (5), Stowe (5), and Elmore-Morristown (5).
 */
export const VT_SCHOOL_BOARD_SPECS: readonly VtSchoolBoardSpec[] = [
  {
    unitKey: 'census:247510',
    districtName: 'Mountain Views Unified Union School District',
    county: 'Windsor',
    seats: 18,
    url: 'https://mtnviews.org/school-board-members',
    layout: 'mtnviews',
  },
  {
    unitKey: 'census:247501',
    districtName: 'Kingdom East Unified Union School District',
    county: 'Caledonia',
    seats: 15,
    url: 'https://www.kingdomeast.org/school-board',
    layout: 'kingdomeast',
  },
  {
    unitKey: 'census:114467',
    districtName: 'Mount Mansfield Unified Union School District 401',
    county: 'Chittenden',
    seats: 15,
    url: 'https://www.mmuusd.org/school_board/board_members',
    layout: 'mmuusd',
  },
  {
    unitKey: 'census:118907',
    districtName: 'Burlington School District',
    county: 'Chittenden',
    seats: 12,
    url: 'https://www.bsdvt.org/school-board/members/',
    layout: 'bsdvt',
  },
  {
    unitKey: 'census:118900',
    districtName: 'Mount Anthony UHSD 14',
    county: 'Bennington',
    seats: 11,
    url: SVSU_BOARDS_URL,
    layout: 'svsu',
    sectionHeading: /\bMount Anthony\b/iu,
    stopHeading:
      /\b(?:Southwest Vermont|Supervisory Union|Arlington|North Bennington|Sandgate)\b/iu,
  },
  {
    unitKey: 'census:248828',
    districtName: 'Southwest Vermont Union Elementary School District 87',
    county: 'Bennington',
    seats: 8,
    url: SVSU_BOARDS_URL,
    layout: 'svsu',
    sectionHeading: /\bSouthwest Vermont Union Elementary\b|\bSVUESD\b/iu,
    stopHeading: /\b(?:Mount Anthony|Supervisory Union|Arlington|North Bennington|Sandgate)\b/iu,
  },
  {
    unitKey: 'census:213218',
    districtName: 'Colchester School District',
    county: 'Chittenden',
    seats: 5,
    url: 'https://www.csdvt.org/district/schoolboard/members.php',
    layout: 'csdvt',
  },
  {
    unitKey: 'census:183337',
    districtName: 'Hartford School District',
    county: 'Windsor',
    seats: 5,
    url: 'https://www.hsdvt.com/page/school-board',
    layout: 'hsdvt',
  },
  {
    unitKey: 'census:183228',
    districtName: 'St. Johnsbury School District',
    county: 'Caledonia',
    seats: 5,
    url: 'https://www.stjsd.org/en-US/school-board',
    layout: 'stjsd',
  },
  {
    unitKey: 'census:249462',
    districtName: 'Elmore-Morristown Unified Union School District 90',
    county: 'Lamoille',
    seats: 5,
    url: 'https://www.lamoillesouth.org/lamoille-south-board',
    layout: 'lamoillesouth',
    sectionHeading: /\bElmore[- ]Morristown\b/iu,
    stopHeading: /\b(?:Stowe|Lamoille South Supervisory Union|LSSU Board)\b/iu,
  },
  {
    unitKey: null,
    districtName: 'Stowe School District',
    county: 'Lamoille',
    seats: 5,
    url: 'https://www.lamoillesouth.org/lamoille-south-board',
    layout: 'lamoillesouth',
    sectionHeading: /\bStowe(?:\s+School)?\s+Board\b/iu,
    stopHeading: /\b(?:Elmore[- ]Morristown|Lamoille South Supervisory Union|LSSU Board)\b/iu,
  },
];

export const VT_SCHOOL_BOARDS: DirectorySource = {
  key: VT_SCHOOL_BOARDS_ID,
  state: 'VT',
  name: 'Vermont School District Board Member Pages',
  publisher: 'Vermont Local School Districts',
  url: 'https://www.mmuusd.org/school_board/board_members',
  hosts: [
    'mtnviews.org',
    'www.kingdomeast.org',
    'www.mmuusd.org',
    'www.bsdvt.org',
    'www.svsu.org',
    'www.csdvt.org',
    'www.hsdvt.com',
    'www.stjsd.org',
    'www.lamoillesouth.org',
  ],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-26',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'termEnd', 'bodySize', 'selection'],
  notes:
    'Reads eleven Vermont school district board pages (104 verified seats) using verified per-page extractors and cell-by-cell table parsing. Extracts director names, town or ward seats, board officer roles, and term expiration years while dropping student representatives, staff, navigation/menu words, and supervisory union boards.',
};

const MAX_BYTES = 2_000_000;
const IsoDateSchema = z.iso.date();

const EXCLUDED_LINE_RE =
  /\b(?:student\s+(?:rep(?:resentative)?s?|member|liaison)|high\s+school\s+student|superintendent|assistant\s+superintendent|business\s+manager|recording\s+secretary|administrative\s+assistant|executive\s+assistant|staff|director\s+of\s+finance|human\s+resources|supervisory\s+union\s+board|vacant|vacancy|open\s+seat|to\s+be\s+filled|unfilled|district\s+(?:moderator|treasurer|clerk))\b/iu;

const BLOCKED_NAME_RE =
  /\b(?:vacan\w*|student|superintendent|secretary|staff|board|committee|district|school|preschool|union|chair|member|director|representative|commissioner|open|seat|term|expires|ends|email|phone|contact|meeting|policy|minutes|agenda|facebook|youtube|twitter|instagram|linkedin|channel|page|accessibility|toolbar|language|translate|original|spanish|french|german|italian|russian|vietnamese|korean|hindi|cantonese|tagalog|menu|navigation|search|calendar|portal|login|home|map|resources|skip|copyright|privacy|cookies|subscribe|follow|download|click|here|learn|more|about|overview|news|events|careers|employment|directory|department|departments|schools|families|students|community|documents|archives|reports|budget|policies|warrant|authority)\b/iu;

const ROLE_RE =
  /\b(Board\s+Chair|Board\s+Vice[- ]Chair|Vice[- ]Chair|Co[- ]Chair|Board\s+Clerk|Chair|Clerk|Treasurer)\b/iu;
const SEAT_RE =
  /\b((?:Ward\s+\d+(?:\s*&\s*\d+)?|District\s+(?:Central|East|North|South)|Central\s+District|East\s+District|North\s+District|South\s+District|At[- ]Large))\b/iu;
const MARCH_TERM_RE = /\b(?:term\s+(?:expires?|ends?)[:\s-]*)?March\s+(202[6-9]|203[0-5])\b/iu;
const RANGE_TERM_RE = /\b20[1-3]\d\s*[-–—]\s*(202[6-9]|203[0-5])\b/u;
const YEAR_TERM_RE =
  /\b(?:term\s+(?:expires?|ends?)[:\s-]*|expires?[:\s-]*|ends?[:\s-]*)(202[6-9]|203[0-5])\b/iu;
const PAREN_TERM_RE = /\(\s*(202[6-9]|203[0-5])\s*\)/u;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/gu;
const PHONE_RE = /(?:\+?1[-.\s]?)?\(?\b\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b/gu;

type ExtractedEntry = {
  readonly rawName: string;
  readonly role: string | null;
  readonly seat: string | null;
  readonly termEnd: string | null;
  readonly contextText: string;
};

function stripContacts(text: string): string {
  return words(text.replace(EMAIL_RE, ' ').replace(PHONE_RE, ' '));
}

function parseTermEnd(text: string): string | null {
  const march = MARCH_TERM_RE.exec(text);
  if (march?.[1]) return `${march[1]}-03`;
  const range = RANGE_TERM_RE.exec(text);
  if (range?.[1]) return range[1];
  const year = YEAR_TERM_RE.exec(text);
  if (year?.[1]) return year[1];
  const paren = PAREN_TERM_RE.exec(text);
  if (paren?.[1]) return paren[1];
  return null;
}

function parseRole(text: string): string | null {
  const match = ROLE_RE.exec(text);
  if (!match?.[1]) return null;
  const normalized = words(match[1]).toLowerCase();
  if (normalized === 'board chair' || normalized === 'chair') return 'Chair';
  if (
    normalized === 'board vice chair' ||
    normalized === 'board vice-chair' ||
    normalized === 'vice chair' ||
    normalized === 'vice-chair'
  ) {
    return 'Vice Chair';
  }
  if (normalized === 'co chair' || normalized === 'co-chair') return 'Co-Chair';
  if (normalized === 'board clerk' || normalized === 'clerk') return 'Clerk';
  if (normalized === 'treasurer') return 'Treasurer';
  return null;
}

function parseSeat(text: string): string | null {
  const match = SEAT_RE.exec(text);
  return match?.[1] ? words(match[1]) : null;
}

function cleanPersonName(raw: string): string | null {
  const stripped = stripContacts(raw)
    .replace(/\([^)]*\)/gu, ' ')
    .replace(/,\s*(?:M\.?D\.?|Ph\.?D\.?|Ed\.?D\.?|J\.?D\.?|R\.?N\.?|Esq\.?|CPA)\b/giu, '')
    .replace(/\b(?:term\s+(?:expires?|ends?)|expires?|ends?|telephone|tel|e-?mail)\b.*$/iu, '')
    .replace(
      /\s*[-–—|,]\s*(?:Board\s+Chair|Board\s+Vice[- ]Chair|Vice[- ]Chair|Co[- ]Chair|Board\s+Clerk|Chair|Clerk|Board\s+Member|Member|Director|Commissioner|Representative|SVSU\s+Rep\.?|Committee:).*$/iu,
      '',
    )
    .replace(
      /^(?:Ward\s+\d+(?:\s*&\s*\d+)?|District\s+(?:Central|East|North|South)|Central\s+District|East\s+District|North\s+District|South\s+District)\s*[:-]\s*/iu,
      '',
    )
    .replace(/^(?:Dr|Mr|Ms|Mrs|Rev)\.?\s+/iu, '')
    .replace(/["“”][^"“”]{1,24}["“”]/gu, ' ');
  const candidate = words(stripped)
    .replace(/^[-–—•·|:,]+|[-–—•·|:,]+$/gu, '')
    .trim();
  if (candidate === '' || candidate.length > 60 || BLOCKED_NAME_RE.test(candidate)) return null;
  if (/\d/u.test(candidate)) return null;
  const parts = candidate.split(' ').filter(Boolean);
  if (parts.length < 2 || parts.length > 4) return null;
  return candidate;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Minimum plausible number of extracted directors for a board of `seats` seats. */
export function vtSchoolBoardMinNames(seats: number): number {
  return Math.max(2, Math.ceil(seats / 3));
}

function extractMmuusd($: CheerioAPI): ExtractedEntry[] {
  const entries: ExtractedEntry[] = [];
  $('.member-card').each((_, card) => {
    const $card = $(card);
    // Read direct/own children only because an unclosed div in live HTML nests subsequent cards.
    const header = words($card.children('.member-header').first().text());
    const info = $card.children('.member-body').first().children('.member-info').first();
    const nameText = words(info.children('.member-name').first().text());
    const termText = words(info.children('.member-term').first().text());
    if (nameText === '') return;
    const context = `${header} ${nameText} ${termText}`;
    if (EXCLUDED_LINE_RE.test(context)) return;
    const townSeat = header.replace(/\s+Representative$/iu, '').trim();
    entries.push({
      rawName: nameText,
      role: parseRole(nameText),
      seat: townSeat !== '' ? townSeat : null,
      termEnd: parseTermEnd(termText),
      contextText: context,
    });
  });
  return entries;
}

function extractLamoilleSouth($: CheerioAPI, board: VtSchoolBoardSpec): ExtractedEntry[] {
  const entries: ExtractedEntry[] = [];
  const townStripRe = /\b(?:Elmore[- ]Morristown|Stowe)\b.*$/iu;
  const headings = $('h2, h3, h4').toArray();
  const target = headings.find((el) => board.sectionHeading?.test(words($(el).text())) === true);
  if (target === undefined) return entries;

  const list = $(target).nextAll('ul').first();
  if (list.length === 0) return entries;
  list.children('li').each((_, li) => {
    const $li = $(li);
    const fullText = words($li.text());
    if (fullText === '' || EXCLUDED_LINE_RE.test(fullText)) return;
    // Prefer the explicit anchor text (never gluing the adjacent town column onto the last name).
    const linkName = words($li.find('a').first().text());
    const rawName = linkName !== '' ? linkName : words(fullText.replace(townStripRe, ''));
    const termEnd = parseTermEnd(fullText);
    const role = parseRole(fullText);
    if (termEnd === null && role === null) return;
    const seat = /\bElmore[- ]Morristown\b/iu.test(fullText)
      ? 'Elmore-Morristown'
      : /\bStowe\b/iu.test(fullText)
        ? 'Stowe'
        : null;
    entries.push({
      rawName,
      role,
      seat,
      termEnd,
      contextText: fullText,
    });
  });
  return entries;
}

function extractMountainViews($: CheerioAPI): ExtractedEntry[] {
  const entries: ExtractedEntry[] = [];
  let inBoardSection = false;
  let currentTown: string | null = null;
  let stop = false;

  $('h2, h3, p').each((_, el) => {
    if (stop) return;
    const tag = el.tagName.toLowerCase();
    const text = words($(el).text());
    if (text === '') return;

    if (tag === 'h2') {
      if (/\bMVSD\s+Board\s+of\s+Directors\b/iu.test(text)) {
        inBoardSection = true;
        currentTown = null;
        return;
      }
      if (inBoardSection) {
        stop = true;
        return;
      }
      return;
    }
    if (!inBoardSection) return;
    if (tag === 'h3') {
      if (/\bStudent\s+Representatives?\b/iu.test(text)) {
        currentTown = null;
        stop = true;
        return;
      }
      const townMatch = /^([A-Za-z][A-Za-z\s-]+?)\s+Representatives?$/iu.exec(text);
      currentTown = townMatch?.[1] ? words(townMatch[1]) : null;
      return;
    }
    if (tag === 'p' && currentTown !== null) {
      const strongText = words($(el).find('strong').first().text());
      const sourceText = strongText !== '' ? strongText : text;
      const termEnd = parseTermEnd(sourceText) ?? parseTermEnd(text);
      if (termEnd === null) return;
      entries.push({
        rawName: sourceText,
        role: parseRole(sourceText),
        seat: currentTown,
        termEnd,
        contextText: `${currentTown} ${sourceText}`,
      });
    }
  });
  return entries;
}

function extractKingdomEast($: CheerioAPI): ExtractedEntry[] {
  const entries: ExtractedEntry[] = [];
  const fullBoardItem = $('li.accordion-item')
    .toArray()
    .find((el) => /\bFULL\s+SCHOOL\s+BOARD\b/iu.test(words($(el).find('.accordion-title').text())));
  if (fullBoardItem === undefined) return entries;

  const paragraphs = $(fullBoardItem)
    .find('.accordion-description p')
    .toArray()
    .map((p) => ({
      text: words($(p).text()),
      strong: words($(p).find('strong').first().text()),
    }))
    .filter((p) => p.text !== '');

  for (let i = 0; i < paragraphs.length; i += 1) {
    const p = paragraphs[i];
    if (p === undefined) continue;
    if (!/\b(?:Board\s+Member|Board\s+Chair|Vice\s+Chair|Chair|Clerk)\b/iu.test(p.text)) continue;
    if (EXCLUDED_LINE_RE.test(p.text)) continue;
    const townMatch = /\(([A-Za-z\s-]+)\)/u.exec(p.text);
    const seat = townMatch?.[1] ? words(townMatch[1]) : null;
    let termEnd = parseTermEnd(p.text);
    for (let j = i + 1; j <= i + 2 && j < paragraphs.length && termEnd === null; j += 1) {
      const nextText = paragraphs[j]?.text ?? '';
      if (/\bTerm\s+Expires\b/iu.test(nextText)) {
        termEnd = parseTermEnd(nextText);
      }
    }
    const rawName = p.strong !== '' ? p.strong : p.text;
    entries.push({
      rawName,
      role: parseRole(p.text),
      seat,
      termEnd,
      contextText: p.text,
    });
  }
  return entries;
}

function extractBurlington($: CheerioAPI): ExtractedEntry[] {
  const entries: ExtractedEntry[] = [];
  $('h3').each((_, el) => {
    const heading = words($(el).text());
    if (heading === '' || EXCLUDED_LINE_RE.test(heading)) return;
    const seat = parseSeat(heading);
    if (seat === null) return;
    const firstPNode = $(el).nextAll('p').first();
    if (firstPNode.length === 0) return;
    // Separate `<br>` elements with spaces so `Name<br>Term Ends: 2028` does not glue together.
    const firstP = words(
      load(`<div>${(firstPNode.html() ?? '').replace(/<br\s*\/?>/giu, ' ')}</div>`)('div').text(),
    );
    if (firstP === '' || EXCLUDED_LINE_RE.test(firstP)) return;
    const termEnd = parseTermEnd(firstP);
    if (termEnd === null) return;
    // Member name stands at the start before `, Committee:` / `Term Ends:` / role marker.
    const lead = firstP
      .replace(/\bTerm\s+Ends?.*$/iu, '')
      .replace(/,?\s*Committee:.*$/iu, '')
      .trim();
    entries.push({
      rawName: lead,
      role: parseRole(lead),
      seat,
      termEnd,
      contextText: `${heading} ${firstP}`,
    });
  });
  return entries;
}

function extractSvsu($: CheerioAPI, board: VtSchoolBoardSpec): ExtractedEntry[] {
  const entries: ExtractedEntry[] = [];
  const header = $('.collapsible-header')
    .toArray()
    .find((el) => board.sectionHeading?.test(words($(el).text())) === true);
  if (header === undefined) return entries;

  const content = $(header).next('.collapsible-content');
  if (content.length === 0) return entries;

  const lines: string[] = [];
  content.find('div, p, li').each((_, el) => {
    if ($(el).children('div, p, li').length > 0) return;
    const htmlFrag = $(el).html() ?? '';
    for (const piece of htmlFrag.split(/<br\s*\/?>/giu)) {
      const text = words(load(`<div>${piece}</div>`)('div').text());
      if (text !== '') lines.push(text);
    }
  });

  let inMembers = false;
  const memberPattern =
    /([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){1,3})(?:,\s*(Chair|Vice[- ]Chair|Clerk))?\s*[-–—]\s*\((202[6-9]|203[0-5])\)/gu;

  for (const line of lines) {
    if (/\bBoard\s+Members\s*\(Term\s+Expires\)/iu.test(line)) {
      inMembers = true;
      continue;
    }
    if (!inMembers) continue;
    if (
      /\b(?:Committee\s+Assignments|Chair\s+and\s+Vice\s+Chair\s+have|Treasurer:)\b/iu.test(line)
    ) {
      break;
    }
    if (EXCLUDED_LINE_RE.test(line)) continue;
    for (const match of line.matchAll(memberPattern)) {
      const rawName = match[1] ?? '';
      const role = match[2] ? parseRole(match[2]) : null;
      const termEnd = match[3] ?? null;
      if (rawName === '' || termEnd === null) continue;
      entries.push({
        rawName,
        role,
        seat: null,
        termEnd,
        contextText: line,
      });
    }
  }
  return entries;
}

/**
 * Extracts directors from HTML tables cell by cell so adjacent columns (such as town, role, or
 * term) are NEVER glued onto person names.
 */
function extractTableCellByCell($: CheerioAPI): ExtractedEntry[] {
  const entries: ExtractedEntry[] = [];
  $('table tr').each((_, tr) => {
    const cells = $(tr)
      .children('td, th')
      .toArray()
      .map((cell) => words($(cell).text()))
      .filter((cell) => cell !== '');
    if (cells.length === 0) return;
    const joined = cells.join(' | ');
    if (EXCLUDED_LINE_RE.test(joined)) return;
    const termEnd = parseTermEnd(joined);
    const role = parseRole(joined);
    const seat = parseSeat(joined);
    // Require a verified structural board cue (term, seat, or explicit board role) in the row.
    if (termEnd === null && seat === null && role === null) return;

    // Pick the cell that contains the person's name rather than concatenating adjacent cells.
    for (const cell of cells) {
      if (EXCLUDED_LINE_RE.test(cell)) continue;
      const cleaned = cleanPersonName(cell);
      if (cleaned !== null) {
        entries.push({
          rawName: cleaned,
          role: role ?? parseRole(cell),
          seat: seat ?? parseSeat(cell),
          termEnd: termEnd ?? parseTermEnd(cell),
          contextText: joined,
        });
        break;
      }
    }
  });
  return entries;
}

function extractHartford($: CheerioAPI): ExtractedEntry[] {
  const entries: ExtractedEntry[] = [];
  let inMembers = false;
  $('h2, h3').each((_, el) => {
    const tag = el.tagName.toLowerCase();
    const text = words($(el).text());
    if (tag === 'h2') {
      if (/\bSchool\s+Board\s+Members\b/iu.test(text)) {
        inMembers = true;
      } else if (inMembers) {
        inMembers = false;
      }
      return;
    }
    if (!inMembers || tag !== 'h3') return;
    const cardText = words($(el).parent().text());
    if (EXCLUDED_LINE_RE.test(cardText)) return;
    const termEnd = parseTermEnd(cardText);
    if (termEnd === null) return;
    entries.push({
      rawName: text,
      role: parseRole(cardText),
      seat: null,
      termEnd,
      contextText: cardText,
    });
  });
  return entries;
}

function extractStJohnsbury($: CheerioAPI): ExtractedEntry[] {
  const entries: ExtractedEntry[] = [];
  $('[aria-label="Meet Our Board"] ul.staff-members > li').each((_, li) => {
    const $li = $(li);
    const titleSpan = words(
      $li.find('.sb-staff-name-with-title > span.notranslate').first().text(),
    );
    const raw = titleSpan !== '' ? titleSpan : words($li.attr('title') ?? '');
    if (raw === '' || EXCLUDED_LINE_RE.test(raw)) return;
    entries.push({
      rawName: raw,
      role: parseRole(raw),
      seat: null,
      termEnd: parseTermEnd(raw),
      contextText: raw,
    });
  });
  return entries;
}

/**
 * Strict structured-list fallback for synthetic or simplified board HTML: accepts ONLY list items
 * (`li`) that explicitly state a term expiration or ward/district seat beside the name (never bare
 * links, menu items, or unlabelled text).
 */
function extractStructuredListFallback($: CheerioAPI, board: VtSchoolBoardSpec): ExtractedEntry[] {
  const entries: ExtractedEntry[] = [];
  const items: { readonly heading: boolean; readonly text: string; readonly linkName: string }[] =
    [];
  $('h1, h2, h3, h4, li').each((_, el) => {
    const tag = el.tagName.toLowerCase();
    const text = words($(el).text());
    if (text === '' || text.length > 240) return;
    const linkName = tag === 'li' ? words($(el).children('a, p').find('a').first().text()) : '';
    items.push({ heading: tag.startsWith('h'), text, linkName });
  });

  let scoped = items;
  if (board.sectionHeading !== undefined) {
    const startIdx = items.findIndex(
      (item) => item.heading && board.sectionHeading?.test(item.text) === true,
    );
    if (startIdx < 0) return entries;
    const collected: typeof items = [];
    for (const item of items.slice(startIdx + 1)) {
      if (item.heading && board.stopHeading?.test(item.text) === true) break;
      if (!item.heading) collected.push(item);
    }
    scoped = collected;
  }

  for (const item of scoped) {
    if (item.heading || EXCLUDED_LINE_RE.test(item.text)) continue;
    const termEnd = parseTermEnd(item.text);
    const seat = parseSeat(item.text);
    // Require an explicit term expiration or ward/district seat on every fallback entry.
    if (termEnd === null && seat === null) continue;
    entries.push({
      rawName: item.linkName !== '' ? item.linkName : item.text,
      role: parseRole(item.text),
      seat,
      termEnd,
      contextText: item.text,
    });
  }
  return entries;
}

function extractEntriesForBoard($: CheerioAPI, board: VtSchoolBoardSpec): ExtractedEntry[] {
  let entries: ExtractedEntry[];
  switch (board.layout) {
    case 'mmuusd':
      entries = extractMmuusd($);
      break;
    case 'lamoillesouth':
      entries = extractLamoilleSouth($, board);
      break;
    case 'mtnviews':
      entries = extractMountainViews($);
      break;
    case 'kingdomeast':
      entries = extractKingdomEast($);
      break;
    case 'bsdvt':
      entries = extractBurlington($);
      break;
    case 'svsu':
      entries = extractSvsu($, board);
      break;
    case 'csdvt':
      entries = extractTableCellByCell($);
      break;
    case 'hsdvt':
      entries = extractHartford($);
      break;
    case 'stjsd':
      entries = extractStJohnsbury($);
      break;
  }
  if (entries.length > 0) return entries;
  const fromTables = extractTableCellByCell($);
  if (fromTables.length > 0) return fromTables;
  return extractStructuredListFallback($, board);
}

/**
 * Parses one Vermont school district board HTML page into `DirectoryRow[]`.
 * - Uses verified per-page extractors and cell-by-cell table reading so menu/social text is never
 *   emitted and town/role columns never glue onto person names.
 * - Drops student members, district staff, vacant placeholders, and supervisory union sections.
 * - Drops expired terms (`termEnd < today`) so a term that ended in March never stays seated.
 * - Enforces both a minimum-name sanity floor and `rows.length <= board.seats` with zero contact data.
 */
export function parseVtSchoolBoardHtml(
  html: string,
  board: VtSchoolBoardSpec,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } {
  if (!IsoDateSchema.safeParse(source.readOn).success) return { rows: [], unread: [] };

  const $ = load(html);
  $('script, style, noscript, nav, footer, header, svg').remove();

  const rawEntries = extractEntriesForBoard($, board);

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  const currentYear = source.readOn.slice(0, 4);
  const currentMonth = source.readOn.slice(0, 7);

  for (const entry of rawEntries) {
    if (EXCLUDED_LINE_RE.test(entry.contextText) || EXCLUDED_LINE_RE.test(entry.rawName)) continue;

    if (entry.termEnd !== null) {
      const expired =
        entry.termEnd.length === 7 ? entry.termEnd < currentMonth : entry.termEnd < currentYear;
      if (expired) continue;
    }

    const candidateText = cleanPersonName(entry.rawName);
    if (candidateText === null) continue;
    const holder = holderName(candidateText);
    if (holder === null || hasUnsafeComma(candidateText, holder)) continue;

    const key = nameKey(holder.first, holder.last);
    if (key === null || seen.has(key)) continue;
    seen.add(key);

    const row = directoryRow({
      directory: VT_SCHOOL_BOARDS_ID,
      unit: {
        state: 'VT',
        name: board.districtName,
        kind: 'school_district',
        county: board.county,
      },
      officeTitle: 'School Director',
      bodyName: `${board.districtName} Board of School Directors`,
      seat: entry.seat,
      holder,
      role: entry.role,
      termEnd: entry.termEnd,
      bodySize: board.seats,
      selection: 'elected',
      sourceUrl: source.sourceUrl,
      readOn: source.readOn,
      quote: [
        board.districtName,
        holder.full,
        entry.seat,
        entry.role,
        entry.termEnd ? `Term ends ${entry.termEnd}` : null,
      ]
        .filter((part): part is string => part !== null)
        .join(' | '),
    });
    if (!rowCarriesContact(row)) {
      rows.push(row);
    }
  }

  // Never publish an over-parsed page whose extracted names exceed the board's verified seat count.
  if (rows.length > board.seats) {
    return {
      rows: [],
      unread: withoutContact([
        `${board.districtName}: extracted ${String(rows.length)} names exceeding verified board size ${String(board.seats)}`,
      ]),
    };
  }

  // Enforce a minimum-name sanity floor so partial/broken extractions are refused cleanly.
  const minNames = vtSchoolBoardMinNames(board.seats);
  if (rows.length > 0 && rows.length < minNames) {
    return {
      rows: [],
      unread: withoutContact([
        `${board.districtName}: extracted ${String(rows.length)} names below minimum floor ${String(minNames)}`,
      ]),
    };
  }

  return { rows, unread: withoutContact(unread) };
}

/** Fetches and parses all eleven Vermont school district board pages. */
export async function readVtSchoolBoards(ctx: RunContext): Promise<DirectoryRead> {
  const directory = VT_SCHOOL_BOARDS_ID;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const htmlByUrl = new Map<string, { readonly html: string; readonly finalUrl: string }>();
  let documents = 0;

  for (const board of VT_SCHOOL_BOARD_SPECS) {
    let fetched = htmlByUrl.get(board.url);
    if (fetched === undefined) {
      const res = await fetchBody(ctx, board.url, {
        class: 'adapter',
        maxBytes: MAX_BYTES,
        state: 'VT',
      });
      if (res.kind !== 'ok') {
        if (documents === 0 && res.kind === 'deferred') return readFailure(directory, res);
        if (res.kind === 'refused') refused.push(board.url);
        else failed.push(board.url);
        continue;
      }
      documents += 1;
      fetched = {
        html: new TextDecoder('utf-8').decode(res.bytes),
        finalUrl: res.finalUrl,
      };
      htmlByUrl.set(board.url, fetched);
    }

    const parsed = parseVtSchoolBoardHtml(fetched.html, board, {
      sourceUrl: fetched.finalUrl,
      readOn: ctx.today,
    });
    rows.push(...parsed.rows);
    unread.push(...parsed.unread);
  }

  if (documents === 0) {
    return { kind: 'fetch_error', directory, url: VT_SCHOOL_BOARDS.url };
  }
  const clean = cleanRows(rows);
  clean.rows.sort((a, b) =>
    byteOrder(
      `${a.unit.name}|${a.holder?.full ?? ''}`.toLowerCase(),
      `${b.unit.name}|${b.holder?.full ?? ''}`.toLowerCase(),
    ),
  );
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, unread.length),
    refused,
    failed,
    unreadLines: unread,
  };
}
