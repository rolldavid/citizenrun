// Vermont elected school district board members (`vt-school-boards`), covering eleven Vermont
// school districts whose official board member pages publish current directors with town or ward
// representation and term expiration years (104 verified seats total).
//
// Drops student representatives, superintendents, district staff, recording secretaries, vacant
// lines, and combined supervisory union boards (which are composed of members from member district
// boards rather than separately elected). Strips all email addresses, phone numbers, and street
// addresses before constructing rows.
import { load } from 'cheerio';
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

export type VtSchoolBoardSpec = {
  readonly unitKey: string | null;
  readonly districtName: string;
  readonly county: string | null;
  readonly seats: number;
  readonly url: string;
  /** Optional heading marker when a supervisory union page lists multiple separate boards. */
  readonly sectionHeading?: RegExp;
  /** Optional next-section stop marker on a shared supervisory union page. */
  readonly stopHeading?: RegExp;
};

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
  },
  {
    unitKey: 'census:247501',
    districtName: 'Kingdom East Unified Union School District',
    county: 'Caledonia',
    seats: 15,
    url: 'https://www.kingdomeast.org/school-board',
  },
  {
    unitKey: 'census:114467',
    districtName: 'Mount Mansfield Unified Union School District 401',
    county: 'Chittenden',
    seats: 15,
    url: 'https://www.mmuusd.org/school_board/board_members',
  },
  {
    unitKey: 'census:118907',
    districtName: 'Burlington School District',
    county: 'Chittenden',
    seats: 12,
    url: 'https://www.bsdvt.org/school-board/members/',
  },
  {
    unitKey: 'census:118900',
    districtName: 'Mount Anthony UHSD 14',
    county: 'Bennington',
    seats: 11,
    url: 'https://www.svsu.org/',
    sectionHeading: /\bMount Anthony\b/iu,
    stopHeading:
      /\b(?:Southwest Vermont|Supervisory Union|Arlington|North Bennington|Sandgate)\b/iu,
  },
  {
    unitKey: 'census:248828',
    districtName: 'Southwest Vermont Union Elementary School District 87',
    county: 'Bennington',
    seats: 8,
    url: 'https://www.svsu.org/',
    sectionHeading: /\bSouthwest Vermont Union Elementary\b|\bSVUESD\b/iu,
    stopHeading: /\b(?:Mount Anthony|Supervisory Union|Arlington|North Bennington|Sandgate)\b/iu,
  },
  {
    unitKey: 'census:213218',
    districtName: 'Colchester School District',
    county: 'Chittenden',
    seats: 5,
    url: 'https://www.csdvt.org/district/schoolboard/members.php',
  },
  {
    unitKey: 'census:183337',
    districtName: 'Hartford School District',
    county: 'Windsor',
    seats: 5,
    url: 'https://www.hsdvt.com/page/school-board',
  },
  {
    unitKey: 'census:183228',
    districtName: 'St. Johnsbury School District',
    county: 'Caledonia',
    seats: 5,
    url: 'https://www.stjsd.org/en-US/school-board',
  },
  {
    unitKey: 'census:249462',
    districtName: 'Elmore-Morristown Unified Union School District 90',
    county: 'Lamoille',
    seats: 5,
    url: 'https://www.lamoillesouth.org/lamoille-south-board',
    sectionHeading: /\bElmore[- ]Morristown\b/iu,
    stopHeading: /\b(?:Stowe|Lamoille South Supervisory Union|LSSU Board)\b/iu,
  },
  {
    unitKey: null,
    districtName: 'Stowe School District',
    county: 'Lamoille',
    seats: 5,
    url: 'https://www.lamoillesouth.org/lamoille-south-board',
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
    'Reads eleven Vermont school district board pages (104 verified seats). Extracts director names, town or ward seats, board officer roles, and term expiration years while dropping student representatives, staff, and supervisory union boards.',
};

const MAX_BYTES = 2_000_000;
const IsoDateSchema = z.iso.date();

const EXCLUDED_LINE_RE =
  /\b(?:student\s+(?:rep(?:resentative)?|member|liaison)|high\s+school\s+student|superintendent|assistant\s+superintendent|business\s+manager|recording\s+secretary|administrative\s+assistant|executive\s+assistant|staff|director\s+of\s+finance|human\s+resources|supervisory\s+union\s+board|vacant|vacancy|open\s+seat|to\s+be\s+filled|tbd|unfilled)\b/iu;

const BLOCKED_NAME_RE =
  /\b(?:vacan\w*|student|superintendent|secretary|staff|board|committee|district|school|union|chair|member|director|representative|commissioner|open|seat|term|expires|ends|email|phone|contact|meeting|policy|minutes|agenda)\b/iu;

const ROLE_RE =
  /\b(Board\s+Chair|Vice[- ]Chair|Co[- ]Chair|Board\s+Clerk|Chair|Clerk|Treasurer)\b/iu;
const SEAT_RE =
  /\b((?:Ward\s+\d+(?:\s*&\s*\d+)?|Central\s+District|East\s+District|North\s+District|South\s+District|At[- ]Large))\b/iu;
const MARCH_TERM_RE = /\b(?:term\s+(?:expires?|ends?)[:\s-]*)?March\s+(202[6-9]|203[0-5])\b/iu;
const YEAR_TERM_RE =
  /\b(?:term\s+(?:expires?|ends?)[:\s-]*|expires?[:\s-]*|ends?[:\s-]*)(202[6-9]|203[0-5])\b/iu;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/gu;
const PHONE_RE = /\(?\b\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b/gu;

function stripContacts(text: string): string {
  return words(text.replace(EMAIL_RE, ' ').replace(PHONE_RE, ' '));
}

function parseTermEnd(text: string): string | null {
  const march = MARCH_TERM_RE.exec(text);
  if (march?.[1]) return `${march[1]}-03`;
  const year = YEAR_TERM_RE.exec(text);
  if (year?.[1]) return year[1];
  return null;
}

function parseRole(text: string): string | null {
  const match = ROLE_RE.exec(text);
  if (!match?.[1]) return null;
  const normalized = words(match[1]).toLowerCase();
  if (normalized === 'board chair' || normalized === 'chair') return 'Chair';
  if (normalized === 'vice chair' || normalized === 'vice-chair') return 'Vice Chair';
  if (normalized === 'co chair' || normalized === 'co-chair') return 'Co-Chair';
  if (normalized === 'board clerk' || normalized === 'clerk') return 'Clerk';
  if (normalized === 'treasurer') return 'Treasurer';
  return null;
}

function parseSeat(text: string): string | null {
  const match = SEAT_RE.exec(text);
  return match?.[1] ? words(match[1]) : null;
}

function extractCandidateName(rawLine: string): string | null {
  const stripped = stripContacts(rawLine)
    .replace(/\([^)]*\)/gu, ' ')
    .replace(/\b(?:term\s+(?:expires?|ends?)|expires?|ends?)\b.*$/iu, '')
    .replace(
      /\s*[-–—|,]\s*(?:Board\s+Chair|Vice[- ]Chair|Co[- ]Chair|Board\s+Clerk|Chair|Clerk|Member|Director|Commissioner|Representative|SVSU\s+Rep).*$/iu,
      '',
    )
    .replace(
      /^(?:Ward\s+\d+(?:\s*&\s*\d+)?|Central\s+District|East\s+District|North\s+District|South\s+District)\s*[:-]\s*/iu,
      '',
    )
    .replace(/^(?:Dr|Mr|Ms|Mrs|Rev)\.?\s+/iu, '');
  const candidate = words(stripped)
    .replace(/^[-–—•·|:,]+|[-–—•·|:,]+$/gu, '')
    .trim();
  if (candidate === '' || BLOCKED_NAME_RE.test(candidate)) return null;
  return candidate;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses one Vermont school district board HTML page into `DirectoryRow[]`.
 * - Drops student members, district staff, vacant placeholders, and supervisory union sections.
 * - Drops expired terms (`termEnd < today`) so a term that ended in March never stays seated.
 * - Enforces `rows.length <= board.seats` and zero contact data.
 */
export function parseVtSchoolBoardHtml(
  html: string,
  board: VtSchoolBoardSpec,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } {
  if (!IsoDateSchema.safeParse(source.readOn).success) return { rows: [], unread: [] };

  const $ = load(html);
  $('script, style, noscript, nav, footer, header').remove();

  const blocks: string[] = [];
  $('h1, h2, h3, h4, tr, li, p, div.board-member, article').each((_, el) => {
    const node = $(el);
    // Avoid duplicating outer container text when child items carry the structured entries.
    if (el.tagName === 'div' || el.tagName === 'article') {
      if (node.find('tr, li, p, h2, h3, h4').length > 0) return;
    }
    const text = words(node.text());
    if (text !== '' && text.length <= 240) {
      blocks.push(text);
    }
  });

  // Scope to the named board section when multiple boards share a supervisory union page.
  let scoped = blocks;
  if (board.sectionHeading !== undefined) {
    const startIdx = blocks.findIndex((line) => board.sectionHeading?.test(line) === true);
    if (startIdx < 0) return { rows: [], unread: [] };
    const collected: string[] = [];
    for (const line of blocks.slice(startIdx + 1)) {
      if (board.stopHeading?.test(line) === true) break;
      collected.push(line);
    }
    scoped = collected;
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  const currentYear = source.readOn.slice(0, 4);
  const currentMonth = source.readOn.slice(0, 7);

  for (const rawBlock of scoped) {
    if (EXCLUDED_LINE_RE.test(rawBlock)) continue;
    const cleanLine = stripContacts(rawBlock);
    if (cleanLine === '') continue;

    const termEnd = parseTermEnd(cleanLine);
    if (termEnd !== null) {
      const expired = termEnd.length === 7 ? termEnd < currentMonth : termEnd < currentYear;
      if (expired) continue;
    }

    const candidateText = extractCandidateName(cleanLine);
    if (candidateText === null) continue;
    const holder = holderName(candidateText);
    if (holder === null || hasUnsafeComma(candidateText, holder)) continue;

    const key = nameKey(holder.first, holder.last);
    if (key === null || seen.has(key)) continue;
    seen.add(key);

    const role = parseRole(cleanLine);
    const seat = parseSeat(cleanLine);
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
      seat,
      holder,
      role,
      termEnd,
      bodySize: board.seats,
      selection: 'elected',
      sourceUrl: source.sourceUrl,
      readOn: source.readOn,
      quote: [board.districtName, holder.full, seat, role, termEnd ? `Term ends ${termEnd}` : null]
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
