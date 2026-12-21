// Code parsers for the member lists of governing-body pages (T:1031, code first), one per page
// family whose markup is regular: a Finalsite school site's constituent directory, an h-card list
// (CivicPlus staff widgets and other sites that mark people up as microformats), a CivicPlus
// directory listing, and a table with a header row (a Legistar body's member grid and any table
// headed Name, Title, District, Term ...), or repeated council roster labels. Each member gives the name,
// its title, the seat label, the term dates as written and the member's own page on the site, with
// the run of text that names them as its quote. A phone, an email address or a street address is
// never read, never part of a quote and never part of a member page link (D-084). Pure.
import { load } from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import { SOURCE_URL_MAX, looksPersonal, nameKey, parseSafeUrl } from '@citizenrun/shared';
import { isQuoteGrounded } from '../../../extract/grounding.ts';
import type { TextKeys } from '../../../extract/grounding.ts';
import { holderName, words } from '../../../sources/state-local-rosters/types.ts';
import type { HolderName } from '../../../sources/state-local-rosters/types.ts';
import { registrableDomain } from '../../discover.ts';
import { streamlineCards } from '../../streamline.ts';
import { extractHtmlText } from '../../text-html.ts';
import { notAfter, termFromText, writtenDate, WRITTEN_DATE } from './terms.ts';
import type { WrittenTerm } from './terms.ts';

/** The page families a member list is read from, in the order they are tried. */
const GENERIC_FAMILIES = [
  'finalsite',
  'hcard',
  'civicplus_directory',
  'legistar',
  'table',
  'council_roster',
  'streamline',
] as const;
export const MEMBER_FAMILIES = [...GENERIC_FAMILIES, 'school_board'] as const;
export type MemberFamily = (typeof MEMBER_FAMILIES)[number];

/** What a member's title makes them: a seat on the body, the mayor, or the county executive. */
export type MemberRole = 'member' | 'mayor' | 'executive';

/** A member of a governing body as its page states them. */
export type BodyMember = {
  readonly family: MemberFamily;
  readonly name: HolderName;
  readonly role: MemberRole;
  /** The title as written (`Council Member, District 3`, `Board President`); null when none. */
  readonly title: string | null;
  /** `District 3`, `Ward 2`, `Position 8`, `Seat A` or `At Large`; null when the page states none. */
  readonly seat: string | null;
  /** `YYYY`, `YYYY-MM` or `YYYY-MM-DD`, as precise as written. */
  readonly termStart: string | null;
  readonly termEnd: string | null;
  /** The member's own page on the body's site (https); null when the name links nowhere there. */
  readonly memberPage: string | null;
  /** The text that names the member with the title and seat it states, as the page text has it. */
  readonly quote: string;
  /** The text that states the term dates; null when no term is stated. */
  readonly termQuote: string | null;
};

/** Why a member-like entry was not read, for the counts. */
export const MEMBER_SKIPS = [
  'unreadable_name',
  'not_a_member',
  'ungrounded',
  'contact_in_quote',
  'duplicate',
] as const;
export type MemberSkip = (typeof MEMBER_SKIPS)[number];

/** More members than this on one page is a staff directory, not a body: none is read. */
export const MAX_MEMBERS_PER_PAGE = 75;

/** The members a page's markup gives, the family they came from and what was skipped. */
export type MemberList = {
  readonly family: MemberFamily | null;
  readonly members: readonly BodyMember[];
  readonly skipped: Readonly<Record<MemberSkip, number>>;
  /** True when a family read more than MAX_MEMBERS_PER_PAGE members and the page was left unread. */
  readonly tooMany: boolean;
};

// ---------------------------------------------------------------------------------------------
// Titles, roles and seats

/** Titles of people who serve the body without a seat on it. */
const STAFF =
  /\b(?:clerk|staff|manager|administrator|attorney|counsel|solicitor|superintendent|assistant|aide|coordinator|specialist|analyst|engineer|liaison|student|ex[- ]?officio|non-?voting|recording|executive\s+(?:director|secretary|assistant)|secretary\s+to|director\s+of|deputy\s+(?:clerk|director)|chief\s+of\s+staff|emerit(?:us|a)|former|retired|candidate|elect)\b/i;
/** Words that name a seat on a governing body. */
const MEMBER_WORDS =
  /\b(?:council\s?(?:member|man|woman|person|lor|or)s?|councilmembers?|alder(?:man|woman|person)s?|alderm[ae]n|select(?:m[ae]n|wom[ae]n|persons?)|select\s?board(?:\s+members?)?|commissioners?|supervisors?|trustees?|directors?|board\s+members?|members?|legislators?|freeholders?|magistrates?|burgess(?:es)?|representatives?|committee(?:man|woman|person)s?|committeem[ae]n)\b/i;
/** Officers chosen from among the members. */
const OFFICER_WORDS =
  /\b(?:president|vice[- ]president|chair(?:man|woman|person)?|vice[- ]chair(?:man|woman|person)?|mayor\s+pro[- ]tem(?:pore)?|pro[- ]tem(?:pore)?|vice[- ]mayor|deputy[- ]mayor|presiding\s+officer|speaker|majority\s+leader|minority\s+leader|reeve)\b/i;
const MAYOR = /^(?:the\s+)?(?:honorable\s+)?mayor$/i;
const EXECUTIVE =
  /^(?:(?:county|parish|borough)\s+(?:executive|mayor|president|judge(?:[- ]executive)?)|mayor[- ]president)$/i;

const SEAT_KINDS: ReadonlySet<string> = new Set([
  'district',
  'ward',
  'position',
  'seat',
  'precinct',
  'zone',
  'area',
  'subdistrict',
  'division',
  'post',
  'place',
]);
const SEAT =
  /\b(district|ward|position|seat|precinct|zone|area|subdistrict|division|post|place)\s*(?:no\.?|number|#)?\s*([0-9A-Za-z]{1,6})\b/gi;
const NUMBER_WORDS: readonly string[] = [
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
];
const AT_LARGE = /\bat[- ]large\b/i;
export const AT_LARGE_LABEL = 'At Large';

function capitalised(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

function seatId(raw: string): string | null {
  if (/^\d{1,3}[A-Z]?$/.test(raw)) return raw;
  if (/^[A-Z]$/.test(raw)) return raw;
  const word = NUMBER_WORDS.indexOf(raw.toLowerCase());
  return word === -1 ? null : capitalised(raw);
}

/**
 * The seat label a text states: `District 3`, `Ward 2`, `Position 8`, `Seat A` (a number, a
 * capital letter or a number word up to twelve after a seat word), else `At Large`; null when it
 * states neither.
 */
export function seatLabelOf(text: string | null): string | null {
  if (text === null) return null;
  for (const match of text.matchAll(SEAT)) {
    const kind = (match[1] ?? '').toLowerCase();
    const id = seatId(match[2] ?? '');
    if (SEAT_KINDS.has(kind) && id !== null) return `${capitalised(kind)} ${id}`;
  }
  return AT_LARGE.test(text) ? AT_LARGE_LABEL : null;
}

/** The key two seat labels are compared by: the identifier, number words as digits, lower case. */
export function seatKey(label: string): string | null {
  if (AT_LARGE.test(label)) return 'at-large';
  const text = label.trim();
  const parts = /^(?:([a-z]+)\s*(?:no\.?|number|#)?\s*)?([0-9a-z]{1,6})$/i.exec(text);
  if (parts === null) return null;
  const kind = (parts[1] ?? '').toLowerCase();
  if (kind !== '' && !SEAT_KINDS.has(kind)) return null;
  const id = (parts[2] ?? '').toLowerCase();
  const word = NUMBER_WORDS.indexOf(id);
  const normal = word === -1 ? id.replace(/^0+(?=\d)/, '') : String(word + 1);
  return /^\d{1,3}[a-z]?$|^[a-z]$/.test(normal) ? normal : null;
}

/** What a title makes its holder, or null when it names no seat (staff, a blank title). */
export function roleOfTitle(title: string | null, seat: string | null): MemberRole | null {
  const text = words(title ?? '');
  if (MAYOR.test(text)) return 'mayor';
  if (EXECUTIVE.test(text)) return 'executive';
  if (STAFF.test(text)) return null;
  if (MEMBER_WORDS.test(text) || OFFICER_WORDS.test(text) || seat !== null) return 'member';
  return null;
}

// ---------------------------------------------------------------------------------------------
// Names

const TITLE_PREFIX =
  /^(?:council\s?(?:member|man|woman|person|lor|or)|councilmember|alder(?:man|woman|person)|commissioner|supervisor|trustee|director|board\s+member|member|mayor(?:\s+pro[- ]tem(?:pore)?)?|vice[- ]mayor|deputy\s+mayor|(?:vice[- ])?president|(?:vice[- ])?chair(?:man|woman|person)?|select(?:m[ae]n|wom[ae]n|person)|select\s?board\s+member|legislator|freeholder|judge|magistrate)\s+/i;
const HONORIFIC = /^(?:the\s+)?(?:hon(?:orable)?\.?|dr\.?|mr\.?|mrs\.?|ms\.?|mx\.?|rev\.?)\s+/i;
const SUFFIX_PART = /^(?:jr|sr|ii|iii|iv|v|vi)\.?$/i;
/** Words of link and heading text that are never part of a person's name. */
const NOT_A_NAME =
  /\b(?:contact|us|email|e-mail|about|board|council|members?|meetings?|agendas?|minutes|directory|staff|department|office|county|district|school|profile|biography|calendar|committee|commission|government|services?|click|here)\b/i;
const NAME_SPLIT = /\s*(?:,|\s[-–—]\s|\||\(|:)\s*/;

/** A member's name and any title written with it (`Mayor Jane Doe`, `Jane Doe, Chair`). */
export function memberName(
  raw: string,
): { readonly name: HolderName; readonly titles: readonly string[] } | null {
  let text = words(raw);
  const titles: string[] = [];
  for (let i = 0; i < 4; i += 1) {
    const honorific = HONORIFIC.exec(text);
    if (honorific !== null) {
      text = text.slice(honorific[0].length);
      continue;
    }
    const prefix = TITLE_PREFIX.exec(text);
    if (prefix === null) break;
    titles.push(prefix[0].trim());
    text = text.slice(prefix[0].length);
  }
  // `Doe, Jane` (a directory's last-first order) when the part after the comma is not a title.
  const lastFirst = /^([\p{Lu}][\p{L}'’-]+),\s+([\p{Lu}][\p{L}.'’ -]+)$/u.exec(text);
  if (
    lastFirst !== null &&
    !SUFFIX_PART.test(lastFirst[2] ?? '') &&
    !MEMBER_WORDS.test(lastFirst[2] ?? '') &&
    !OFFICER_WORDS.test(lastFirst[2] ?? '') &&
    seatLabelOf(lastFirst[2] ?? '') === null
  ) {
    const name = holderName(`${lastFirst[2] ?? ''} ${lastFirst[1] ?? ''}`);
    return name === null ? null : { name, titles };
  }
  const pieces = text.split(NAME_SPLIT);
  let head = pieces[0] ?? '';
  let rest = pieces.slice(1);
  const suffix = rest[0];
  if (suffix !== undefined && SUFFIX_PART.test(suffix)) {
    head = `${head} ${suffix}`;
    rest = rest.slice(1);
  }
  const name = holderName(head.replace(/[)\s]+$/u, ''));
  if (name === null || NOT_A_NAME.test(name.full)) return null;
  for (const piece of rest) {
    const value = piece.replace(/[)\s]+$/u, '').trim();
    if (value !== '' && !looksPersonal(value)) titles.push(value);
  }
  return { name, titles };
}

// ---------------------------------------------------------------------------------------------
// Text and links

type Selection = ReturnType<CheerioAPI>;

/** The lines the page text has for this element: the text extraction run on its markup alone. */
function linesOf($: CheerioAPI, el: Selection): string[] {
  const inner = el.html() ?? '';
  return extractHtmlText(`<main><div>${inner}</div></main>`)
    .split('\n')
    .filter((line) => line !== '');
}

/** An element's text as one line, as the page text writes a table cell. */
function oneLine($: CheerioAPI, el: Selection): string {
  return linesOf($, el).join(' ').replace(/\s+/g, ' ').trim();
}

/**
 * The member's page: the first link of the element, made absolute and https, on the same
 * registrable domain as the page; null for any other link, a mail or phone link, or a link that
 * holds contact data.
 */
function memberPageOf(el: Selection, pageUrl: string): string | null {
  const href = (el.is('a[href]') ? el : el.find('a[href]').first()).attr('href');
  if (href === undefined || /^(?:mailto|tel|sms|javascript|fax):/i.test(href.trim())) return null;
  let url: URL;
  try {
    url = new URL(href.trim(), pageUrl);
  } catch {
    return null;
  }
  if (url.protocol === 'http:') url.protocol = 'https:';
  if (url.protocol !== 'https:') return null;
  url.hash = '';
  const page = new URL(pageUrl);
  if (registrableDomain(url.hostname) !== registrableDomain(page.hostname)) return null;
  const out = parseSafeUrl(url.href, SOURCE_URL_MAX)?.url ?? null;
  if (out === null || looksPersonal(decodeURIComponentSafe(out)) || out === page.href) return null;
  return out;
}

function decodeURIComponentSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

// ---------------------------------------------------------------------------------------------
// One member, from what a family found

type Found = {
  readonly family: MemberFamily;
  readonly nameText: string;
  readonly titleText: string | null;
  readonly seatText: string | null;
  readonly term: WrittenTerm | null;
  readonly memberPage: string | null;
  readonly quote: string;
  readonly termQuote: string | null;
};

type Outcome = { readonly member: BodyMember } | { readonly skip: MemberSkip };

function finish(found: Found, keys: TextKeys): Outcome {
  const named = memberName(found.nameText);
  if (named === null) return { skip: 'unreadable_name' };
  const titleParts: string[] = [];
  for (const part of [...named.titles, ...(found.titleText === null ? [] : [found.titleText])]) {
    const value = words(part);
    if (value !== '' && !titleParts.some((p) => p.toLowerCase() === value.toLowerCase())) {
      titleParts.push(value);
    }
  }
  const title = titleParts.length === 0 ? null : titleParts.join(', ').slice(0, 200);
  const seat = seatLabelOf(found.seatText) ?? seatLabelOf(title);
  const role = roleOfTitle(title, seat);
  if (role === null) return { skip: 'not_a_member' };
  const quote = words(found.quote);
  if (looksPersonal(quote)) return { skip: 'contact_in_quote' };
  if (!isQuoteGrounded(quote, keys)) return { skip: 'ungrounded' };
  const statedTerm = found.termQuote === null ? null : words(found.termQuote);
  const termQuote =
    found.term !== null &&
    statedTerm !== null &&
    !looksPersonal(statedTerm) &&
    isQuoteGrounded(statedTerm, keys)
      ? statedTerm
      : null;
  const term = termQuote === null ? null : found.term;
  return {
    member: {
      family: found.family,
      name: named.name,
      role,
      title,
      seat,
      termStart: term?.start ?? null,
      termEnd: term?.end ?? null,
      memberPage: found.memberPage,
      quote,
      termQuote,
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Card families: Finalsite constituents and h-cards

type CardSpec = {
  readonly family: MemberFamily;
  readonly card: string;
  readonly name: string;
  readonly title: string;
  readonly link: string;
};

const CARD_SPECS: readonly CardSpec[] = [
  {
    family: 'finalsite',
    card: '.fsConstituentItem',
    name: '.fsFullName',
    title: '.fsTitles',
    link: 'a.fsConstituentProfileLink',
  },
  {
    family: 'hcard',
    card: '.h-card, .vcard',
    name: '.p-name, .fn',
    title: '.p-job-title, .p-role, .role, .job-title, .title',
    link: 'a.u-url',
  },
];

/** The index of the first line holding `needle` (whitespace collapsed), or -1. */
function lineIndex(lines: readonly string[], needle: string, from = 0): number {
  const want = needle.replace(/\s+/g, ' ').trim();
  if (want === '') return -1;
  for (let i = from; i < lines.length; i += 1) {
    if ((lines[i] ?? '').includes(want)) return i;
  }
  return -1;
}

/** Lines `from` to `to` joined, or null when one of them holds contact data. */
function span(lines: readonly string[], from: number, to: number): string | null {
  const part = lines.slice(Math.min(from, to), Math.max(from, to) + 1);
  return part.some((line) => looksPersonal(line)) ? null : part.join(' ');
}

function cardMembers($: CheerioAPI, spec: CardSpec, pageUrl: string): Found[] {
  const out: Found[] = [];
  $(spec.card).each((_, node) => {
    const card = $(node);
    if (card.parents(spec.card).length > 0) return;
    const nameEl = card.find(spec.name).first();
    if (nameEl.length === 0) return;
    const nameText = oneLine($, nameEl);
    const titleEl = card
      .find(spec.title)
      .filter((__, el) => $(el).closest(spec.name).length === 0)
      .first();
    const titleText =
      titleEl.length === 0 ? null : oneLine($, titleEl).replace(/^titles?\s*:\s*/i, '');
    const lines = linesOf($, card);
    const nameLine = lineIndex(lines, nameText);
    if (nameLine === -1) return;
    const titleLine = titleText === null ? -1 : lineIndex(lines, titleText);
    // A title the card's text does not show, or one a contact line separates from the name, is
    // not read: the quote must state it.
    const named = titleLine === -1 ? null : span(lines, nameLine, titleLine);
    const quote = named ?? lines[nameLine] ?? '';
    let term: WrittenTerm | null = null;
    let termQuote: string | null = null;
    for (const [index, line] of lines.entries()) {
      const found = termFromText(line);
      if (found === null) continue;
      term = found;
      termQuote = span(lines, nameLine, index) ?? line;
      break;
    }
    const linkEl = card.find(spec.link).first();
    out.push({
      family: spec.family,
      nameText,
      titleText: named === null ? null : titleText,
      seatText: null,
      term,
      memberPage: memberPageOf(linkEl.length > 0 ? linkEl : nameEl, pageUrl),
      quote,
      termQuote,
    });
  });
  return out;
}

// ---------------------------------------------------------------------------------------------
// Table families: a CivicPlus directory listing, a Legistar grid and any headed member table

type Column = 'name' | 'title' | 'seat' | 'start' | 'end' | 'term' | 'contact';

const HEADER_RULES: readonly (readonly [Column, RegExp])[] = [
  ['contact', /phone|e-?mail|fax|address|contact|web\s?site|social/i],
  [
    'name',
    /^(?:(?:person|full|member|commissioner|council\s?(?:member|man|woman|person|lor|or)|trustee|supervisor|director|alder(?:man|woman|person)|select(?:man|woman|person)|official|representative|legislator)\s+)?name$|^(?:(?:school\s+)?board|council|commission|elected)?\s*(?:members?|officials?)$|^(?:incumbents?|council\s?(?:member|man|woman|person|lor|or)s?|commissioners?|trustees?|directors?|supervisors?|alder(?:man|woman|person)s?|alderm[ae]n|select(?:man|woman|person)s?|selectm[ae]n|selectwom[ae]n|select\s?board(?:\s+members?)?|legislators?|representatives?|mayor\s*(?:\/|&|and)\s*council(?:\s*members?)?)$/i,
  ],
  [
    'title',
    /^(?:titles?|positions?|offices?|roles?|office\s+(?:held|title)|board\s+(?:position|role|office|title)|council\s+(?:position|role|office|title)|position\s+held|seat\s+title|(?:office|title|position|role|seat)\s*\/\s*(?:title|district|ward|seat|position|role|office))$/i,
  ],
  [
    'seat',
    /^(?:representing|represents|(?:(?:trustee|board|council|commission(?:er)?|supervisor(?:ial)?|school\s+board|electoral|voting)\s+)?(?:district|ward|precinct|zone|area|seat|division|subdistrict|post|place)(?:\s*(?:represented|no\.?|#|number))?|position\s*(?:represented|no\.?|#|number))$/i,
  ],
  [
    'start',
    /^(?:start(?:\s+date)?|start\s+of\s+term|term\s+(?:start(?:ed|s)?|begins?|began)(?:\s+date)?|took\s+office|assumed\s+office|in\s+office\s+since|serving\s+since|(?:date\s+)?sworn\s+in(?:\s+on)?|date\s+appointed|appointed(?:\s+on)?|(?:(?:first|date)\s+)?elected(?:\s+on)?)$/i,
  ],
  [
    'end',
    /^(?:end(?:\s+date)?|end\s+of\s+term|(?:current\s+)?term\s+(?:ends?|ending|expires?|expiration|expiring)(?:\s+date)?|expires?(?:\s+on)?|expiration(?:\s+date)?|term\s+end\s+date)$/i,
  ],
  [
    'term',
    /^(?:terms?|term\s+of\s+(?:office|service)|current\s+term(?:\s+dates?)?|term\s+dates?|term\s+years?|years?\s+of\s+term|service\s+dates?)$/i,
  ],
];

function columnOf(header: string): Column | null {
  const text = words(header).replace(/[:*]+$/, '');
  if (text === '') return null;
  return HEADER_RULES.find(([, pattern]) => pattern.test(text))?.[0] ?? null;
}

/** The term a row's date cells state, read as written. */
function rowTerm(
  cells: readonly string[],
  columns: ReadonlyMap<Column, number>,
): WrittenTerm | null {
  const at = (column: Column): string => cells[columns.get(column) ?? -1] ?? '';
  let start = columns.has('start') ? writtenDate(at('start')) : null;
  let end = columns.has('end') ? writtenDate(at('end')) : null;
  if (columns.has('term')) {
    const stated = termFromText(at('term'));
    start ??= stated?.start ?? null;
    end ??= stated?.end ?? null;
  }
  if (start === null && end === null) return null;
  if (start !== null && end !== null && !notAfter(start, end)) return null;
  return { start, end };
}

/** The cells from `name` out to the wanted cells without crossing a contact cell, joined as the page text joins them. */
function cellSpan(
  cells: readonly string[],
  contact: ReadonlySet<number>,
  name: number,
  wanted: readonly number[],
): { readonly quote: string; readonly kept: ReadonlySet<number> } {
  let low = name;
  let high = name;
  for (const index of [...wanted].sort((a, b) => Math.abs(a - name) - Math.abs(b - name))) {
    const from = Math.min(index, low);
    const to = Math.max(index, high);
    let clear = true;
    for (let i = from; i <= to; i += 1) if (contact.has(i)) clear = false;
    if (clear) {
      low = from;
      high = to;
    }
  }
  const kept = new Set<number>();
  for (let i = low; i <= high; i += 1) kept.add(i);
  return { quote: cells.slice(low, high + 1).join(' | '), kept };
}

function headerColumns(cells: readonly string[]): Map<Column, number> {
  const columns = new Map<Column, number>();
  cells.forEach((text, index) => {
    const column = columnOf(text);
    if (column !== null && column !== 'contact' && !columns.has(column)) {
      columns.set(column, index);
    }
  });
  return columns;
}

function headerOf(
  $: CheerioAPI,
  table: Selection,
  allRows: Selection,
): { cells: string[]; row: Selection; index: number } | null {
  const rowsArr = allRows.toArray();
  // First pass: standard <th>-only header row in the first 3 rows.
  for (let i = 0; i < Math.min(3, rowsArr.length); i += 1) {
    const row = $(rowsArr[i]);
    const ths = row.children('th');
    if (ths.length >= 2 && ths.length === row.children('th, td').length) {
      return { cells: ths.toArray().map((th) => oneLine($, $(th))), row, index: i };
    }
  }
  // Second pass: <td> (or mixed <th>/<td>) header row in <thead>'s first row or the first two
  // rows, strictly requiring 'name' plus at least one of 'title' | 'seat' | 'start' | 'end' | 'term'.
  const candidates: number[] = [];
  const theadFirst = table.children('thead').first().children('tr').first().get(0);
  if (theadFirst !== undefined) {
    const idx = rowsArr.indexOf(theadFirst);
    if (idx !== -1) candidates.push(idx);
  }
  for (let i = 0; i < Math.min(2, rowsArr.length); i += 1) {
    if (!candidates.includes(i)) candidates.push(i);
  }
  for (const idx of candidates) {
    const row = $(rowsArr[idx]);
    const cellEls = row.children('td, th');
    if (cellEls.length < 2) continue;
    const cells = cellEls.toArray().map((el) => oneLine($, $(el)));
    if (cells.some((c) => looksPersonal(c))) continue;
    const cols = headerColumns(cells);
    if (cols.has('name') && cols.size >= 2) {
      return { cells, row, index: idx };
    }
  }
  return null;
}

function tableMembers($: CheerioAPI, pageUrl: string): Found[] {
  const legistar = /(?:^|\.)legistar\.com$/i.test(new URL(pageUrl).hostname);
  const out: Found[] = [];
  $('table').each((_, node) => {
    const table = $(node);
    if (table.find('table').length > 0) return;
    const allRows = table.find('tr').filter((__, tr) => $(tr).closest('table').is(table));
    const header = headerOf($, table, allRows);
    if (header === null) return;
    const columns = headerColumns(header.cells);
    const contactColumns = new Set(
      header.cells.flatMap((text, index) => (columnOf(text) === 'contact' ? [index] : [])),
    );
    const nameColumn = columns.get('name');
    if (nameColumn === undefined || columns.size < 2) return;
    const rows = allRows.filter((index, tr) => {
      if (index === header.index) return false;
      if (header.index <= 2 && index < header.index) return false;
      return $(tr).children('td').length > 0;
    });
    rows.each((__, tr) => {
      const cellEls = $(tr)
        .children('td, th')
        .toArray()
        .map((el) => $(el));
      const cells = cellEls.map((el) => oneLine($, el));
      const nameText = cells[nameColumn] ?? '';
      if (nameText === '') return;
      const contact = new Set(contactColumns);
      cells.forEach((text, index) => {
        if (looksPersonal(text)) contact.add(index);
      });
      const indexOf = (column: Column): number | null => {
        const index = columns.get(column);
        return index === undefined || (cells[index] ?? '') === '' ? null : index;
      };
      const identity = [indexOf('title'), indexOf('seat')].filter((i): i is number => i !== null);
      const termCells = [indexOf('start'), indexOf('end'), indexOf('term')].filter(
        (i): i is number => i !== null,
      );
      const member = cellSpan(cells, contact, nameColumn, identity);
      const withTerm = cellSpan(cells, contact, nameColumn, [...identity, ...termCells]);
      const termKept = termCells.filter((i) => withTerm.kept.has(i));
      const titleIndex = indexOf('title');
      // A name column headed by the members' title (`Director`, `Trustees`) states their title.
      const rawNameHeader = words(header.cells[nameColumn] ?? '');
      const headerTitle = MEMBER_WORDS.test(rawNameHeader)
        ? rawNameHeader.replace(/\s+name$/i, '')
        : null;
      const seatIndex = indexOf('seat');
      const seatCell =
        seatIndex !== null && member.kept.has(seatIndex) ? (cells[seatIndex] ?? '') : null;
      const seatHeader = seatIndex === null ? '' : (header.cells[seatIndex] ?? '');
      const term = termKept.length === 0 ? null : rowTerm(cells, columns);
      out.push({
        family: legistar ? 'legistar' : 'table',
        nameText,
        titleText:
          titleIndex !== null && member.kept.has(titleIndex)
            ? (cells[titleIndex] ?? null)
            : headerTitle,
        // A seat cell holding only an identifier (`3`) takes its kind from the header (`District`).
        seatText:
          seatCell === null
            ? null
            : seatLabelOf(seatCell) === null && /^[0-9A-Z]{1,4}$/.test(seatCell)
              ? `${words(seatHeader).replace(/\s*(?:represented|no\.?|#|number)$/i, '')} ${seatCell}`
              : seatCell,
        term,
        memberPage: memberPageOf(cellEls[nameColumn] ?? $('nothing'), pageUrl),
        quote: member.quote,
        termQuote: term === null ? null : withTerm.quote,
      });
    });
  });
  return out;
}

/** CivicPlus directory rows: a cell linking to `Directory.aspx?EID=`, the title in the next plain cell. */
function civicplusDirectoryMembers($: CheerioAPI, pageUrl: string): Found[] {
  const out: Found[] = [];
  $('tr').each((_, tr) => {
    const row = $(tr);
    const cellEls = row
      .children('td, th')
      .toArray()
      .map((el) => $(el));
    const nameColumn = cellEls.findIndex(
      (cell) => cell.find('a[href*="directory.aspx?eid=" i]').length > 0,
    );
    if (nameColumn === -1) return;
    const cells = cellEls.map((el) => oneLine($, el));
    const titleColumn = cells.findIndex(
      (text, index) => index > nameColumn && text !== '' && !looksPersonal(text),
    );
    const contactBetween =
      titleColumn !== -1 &&
      cells.slice(nameColumn + 1, titleColumn).some((text) => text !== '' && looksPersonal(text));
    const end = titleColumn === -1 || contactBetween ? nameColumn : titleColumn;
    out.push({
      family: 'civicplus_directory',
      nameText: cells[nameColumn] ?? '',
      titleText: end === nameColumn ? null : (cells[titleColumn] ?? null),
      seatText: null,
      term: null,
      memberPage: memberPageOf(
        cellEls[nameColumn]?.find('a[href*="directory.aspx?eid=" i]').first() ?? $('nothing'),
        pageUrl,
      ),
      quote: cells.slice(nameColumn, end + 1).join(' | '),
      termQuote: null,
    });
  });
  return out;
}

// ---------------------------------------------------------------------------------------------
// A governing body page with repeated, self-contained labels. Never join a name in one
// record to a title in the next, or infer membership from a bare link or a seat map.
const ROSTER_FAST_GATE =
  /(?:council|commissioner|supervisor|trustee|alder(?:m|person)|select(?:m[ae]n|wom[ae]n|persons?| ?board)|township board|(?:city|town|village|county) commission|fiscal court|police jury|legislat(?:or|ure)|freeholder)/u;
const COUNCIL_HEADING =
  /^(?:(?:current|meet (?:the|your|our)) )?(?:mayor (?:&|and) )?(?:(?:(?:city|village|town|borough|township|county|common|municipal|metro(?:politan)?|parish) )?(?:council|board of (?:county )?commissioners|county commissioners|board of (?:county )?supervisors|county supervisors|board of trustees|board of alder(?:m[ae]n|persons?)|board of select(?:m[ae]n|persons?)|select ?board|township board|board of legislators|board of (?:chosen )?freeholders)|(?:city|town|village|county) commission|fiscal court|(?:parish )?police jury|county legislature)(?: members| roster)?:?$/iu;
const ROSTER_SUBHEADING =
  /^(?:(?:current|meet (?:the|your|our)) )?(?:(?:city|village|town|borough|township|county|board|council) )?(?:members?|officials?|elected officials?|commissioners?|supervisors?|trustees?|alder(?:m[ae]n|persons?)|select(?:m[ae]n|persons?)|select ?board|roster|mayor (?:&|and) council(?: members)?):?$/iu;
const STOP_SECTION_HEADING =
  /\b(?:staff|employees?|offices?|departments?|committees?|subcommittees?|boards?|commissions?|advisory|task\s+force|panels?|youth|student|foundation|authority|agency|bureau|past|archives?|meetings?|agendas?|minutes|contact|news|events?|calendar|documents?|resources?|forms?|services?|faq|about|history|overview|policies|budget|ordinances?|resolutions?|related|links?)\b/iu;
const NON_TITLE_WORDS =
  /\b(?:information|details|maps?|links?|meetings?|agendas?|minutes|policies|polic\w+|news|events?|calendar|schedule|overview|about|contact|services?|resources?|documents?|forms?|reports?|projects?|updates?|notices?|boundaries|boundary|bio|biography|profile|directory|faq|budget|ordinances?|resolutions?|packets?|videos?|livestream|office of|department|committee|subcommittee|advisory)\b/iu;
const PLURAL_ROLE_HEADING =
  /^(?:(?:city|town|village|county|borough|township|board|council|school board|elected) )?(?:members|commissioners|supervisors|trustees|directors|council\s?(?:members|lors|ors|men|women|persons)|alder(?:men|women|persons)|select(?:men|women|persons)|officials|representatives|legislators)$/iu;
const ROSTER_EXCLUDED =
  'nav,header,footer,aside,[role=navigation],[hidden],[aria-hidden="true"],del,s';
const OTHER_ROSTER =
  /\b(?:former|past|previous|retired|candidates?|elections?|nominees?|vacanc(?:y|ies)|vacant|archives?|history|historical|applicants?|deceased|elect|alumni)\b/iu;
const ORDINAL_WARDS = [
  'first',
  'second',
  'third',
  'fourth',
  'fifth',
  'sixth',
  'seventh',
  'eighth',
  'ninth',
  'tenth',
];
const LABEL_FIRST =
  /^((?:(?:council|commissioner|supervisor|trustee|alder(?:man|woman|person)) )?(?:(?:ward|district|place|position|seat|precinct|zone) [1-9]\d?|at[- ]large)|(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth) (?:ward|district)(?: council(?:lor|or|man|woman|person|member)| commissioner| supervisor| alder(?:man|woman|person)| representative| member)?)(?:[:,] | [-–—] |\n)(.+)$/iu;
const LABEL_LAST =
  /^(.+)(?: [-–—] |\n)((?:ward|district|place|position|seat|precinct|zone) [1-9]\d?|(?:member )?at[- ]large)$/iu;
const COUNCIL_TITLE =
  /^(council(?:man|woman|person|lor|or| ?member)|alder(?:man|woman|person)|commissioner|supervisor|trustee|select(?:man|woman))[ \n](.+)$/iu;
const TRAILING_COUNCIL_TITLE =
  /^(.+)[ \n]((?:at[- ]large )?(?:council(?:man|woman|person|lor|or| ?member)|alder(?:man|woman|person)|commissioner|supervisor|trustee|select(?:man|woman)))$/iu;

function councilLabel(text: string): { name: string; title: string } | null {
  if (text.length > 120 || looksPersonal(text) || STAFF.test(text) || OTHER_ROSTER.test(text))
    return null;
  const first = LABEL_FIRST.exec(text) ?? COUNCIL_TITLE.exec(text);
  const last = LABEL_LAST.exec(text) ?? TRAILING_COUNCIL_TITLE.exec(text);
  const name = first?.[2] ?? last?.[1];
  const title = first?.[1] ?? last?.[2];
  if (!name || !title || !singleCouncilName(name)) return null;
  return { name, title };
}

function singleCouncilName(name: string): boolean {
  if (MEMBER_WORDS.test(name) || OFFICER_WORDS.test(name) || seatLabelOf(name) !== null)
    return false;
  // Do not let a trailing role, two people or an abbreviated surname become a name.
  if (
    !/^\p{Lu}[\p{L}'’-]+(?: (?:\p{Lu}\.|\p{Lu}[\p{L}'’-]+)){0,2} \p{Lu}[\p{L}'’-]+(?: (?:Jr|Sr)\.)?$/u.test(
      name,
    ) ||
    /\b(?:maps?|links?|information|details|read|more|vacated|and|mayor|ward|district|seat|term|city|village|town|vacancy|phone|fax|public|records|pdf|open|vacant|address|website|staff|number)\b/iu.test(
      name,
    ) ||
    memberName(name)?.name.full !== name
  )
    return false;
  return true;
}

// Some municipal rosters place a term under each name in the same list item.
// Only read a delimited current member list. Never join adjacent entries or treat
// a shared ward number as an individual seat.
const TITLED_COUNCIL_MEMBER =
  /^(.+?), (Mayor|(?:District|Ward|Place|Position|Seat|Precinct|Zone) [1-9]\d? (?:Council ?Member|Councilor|Councillor|Alder(?:man|woman|person)|Commissioner|Supervisor|Trustee))$/iu;
const LISTED_EXPIRY = new RegExp('^Term expires: (' + WRITTEN_DATE + ')$', 'iu');

function titledCouncil($: CheerioAPI, pageUrl: string, keys: TextKeys): Found[] {
  const main = $('main').first();
  const root = main.length ? main : $('body');
  const excluded = 'nav,header,footer,aside,[role=navigation],[hidden],[aria-hidden="true"],del,s';
  const heading = root.find('h1').filter((_, h) => !$(h).closest(excluded).length);
  if (
    heading.length !== 1 ||
    !COUNCIL_HEADING.test(words(heading.text())) ||
    !heading[0]?.sourceCodeLocation?.endTag ||
    !isQuoteGrounded(words(heading.text()), keys)
  )
    return [];
  const sections = root
    .find('h2')
    .filter((_, h) => /^(?:council )?members:?$/iu.test(words($(h).text())));
  if (
    sections.length !== 1 ||
    !sections[0]?.sourceCodeLocation?.endTag ||
    sections.closest(excluded).length ||
    !isQuoteGrounded(words(sections.text()), keys) ||
    sections[0].sourceCodeLocation.startOffset < heading[0].sourceCodeLocation.endOffset
  )
    return [];
  // A dated section or an archived list is not a current directory.
  if (
    root
      .find('h2,h3,h4')
      .toArray()
      .some((el) => /\b(?:19|20)\d{2}\b/u.test(words($(el).text())))
  )
    return [];
  const list = sections.next();
  if (
    !list.is('ol,ul') ||
    list.closest(excluded).length ||
    !list[0]?.sourceCodeLocation?.endTag ||
    list
      .parents('main,section,article,ul,ol')
      .toArray()
      .some((el) => !el.sourceCodeLocation?.endTag) ||
    list.find(excluded).length ||
    list.find('li li').length
  )
    return [];
  const names = new Set<string>();
  const seats = new Map<string, number>();
  const out: Found[] = [];
  let mayors = 0;
  for (const el of list.children('li').toArray()) {
    if (!el.sourceCodeLocation?.endTag) return [];
    const row = $(el);
    const lines = linesOf($, row).map(words).filter(Boolean);
    const quote = lines[0] ?? '';
    if (quote.length > 120 || OTHER_ROSTER.test(quote) || STAFF.test(quote) || looksPersonal(quote))
      return [];
    const match = TITLED_COUNCIL_MEMBER.exec(quote);
    const name = match?.[1],
      title = match?.[2];
    if (!name || !title || !isQuoteGrounded(quote, keys) || names.has(name.toLowerCase()))
      return [];
    // Reuse the strict single-name guard for both the mayor and council members.
    if (!singleCouncilName(name)) return [];
    names.add(name.toLowerCase());
    const seat = seatLabelOf(title);
    if (MAYOR.test(title)) mayors++;
    else if (seat) {
      const key = seatKey(seat);
      if (!key) return [];
      seats.set(key, (seats.get(key) ?? 0) + 1);
    } else return [];
    const termLines = lines.slice(1).filter((l) => /^Term expires:/iu.test(l));
    const termQuote = termLines[0] ?? null;
    // An unrelated line, conflicting dates or a missing quote makes this entry unsafe.
    if (
      lines.length > 2 ||
      (lines.length === 2 && !termQuote) ||
      (termQuote && (!LISTED_EXPIRY.test(termQuote) || !isQuoteGrounded(termQuote, keys)))
    )
      continue;
    const term = termQuote ? termFromText(termQuote) : null;
    if (termQuote && !term?.end) continue;
    out.push({
      family: 'council_roster',
      nameText: name,
      titleText: title,
      seatText: seat,
      term,
      memberPage:
        row.find('a').length === 1 && words(row.find('a').text()) === name
          ? memberPageOf(row, pageUrl)
          : null,
      quote,
      termQuote,
    });
  }
  if (
    mayors !== 1 ||
    !out.some((r) => r.seatText === null) ||
    seats.size < 2 ||
    out.filter((r) => r.seatText !== null).length < 2
  )
    return [];
  return out.filter((r) => r.seatText === null || seats.get(seatKey(r.seatText) ?? '') === 1);
}

function seatOfRosterTitle(title: string): string | null {
  const lower = title.toLowerCase();
  const ordinalWard = ORDINAL_WARDS.findIndex((word) => lower.includes(word + ' ward'));
  if (ordinalWard >= 0) return 'Ward ' + String(ordinalWard + 1);
  const ordinalDistrict = ORDINAL_WARDS.findIndex((word) => lower.includes(word + ' district'));
  if (ordinalDistrict >= 0) return 'District ' + String(ordinalDistrict + 1);
  return seatLabelOf(title);
}

function isRosterTitleOrSeat(raw: string): boolean {
  const text = words(raw).replace(/:$/, '').trim();
  if (
    text === '' ||
    text.length > 80 ||
    text.split(' ').length > 8 ||
    looksPersonal(text) ||
    STAFF.test(text) ||
    OTHER_ROSTER.test(text) ||
    NON_TITLE_WORDS.test(text) ||
    PLURAL_ROLE_HEADING.test(text)
  ) {
    return false;
  }
  const parsed = memberName(text);
  if (parsed !== null && singleCouncilName(parsed.name.full)) return false;
  return roleOfTitle(text, seatOfRosterTitle(text)) !== null;
}

function parseRosterPersonName(
  raw: string,
): { name: string; extraTitles: readonly string[] } | null {
  const text = words(raw);
  if (
    text === '' ||
    text.length > 90 ||
    looksPersonal(text) ||
    STAFF.test(text) ||
    OTHER_ROSTER.test(text)
  ) {
    return null;
  }
  const named = memberName(text);
  if (named === null || !singleCouncilName(named.name.full)) return null;
  if (named.titles.some((t) => !isRosterTitleOrSeat(t))) return null;
  return { name: named.name.full, extraTitles: named.titles };
}

function hasEndTag(el: Selection): boolean {
  const loc = el[0]?.sourceCodeLocation;
  return loc !== null && loc !== undefined && 'endTag' in loc && Boolean(loc.endTag);
}

function hasClosedMarkup(el: Selection): boolean {
  if (!hasEndTag(el)) return false;
  return el
    .parents('main,section,article,ul,ol,dl')
    .toArray()
    .every((p) => Boolean(p.sourceCodeLocation?.endTag));
}

function nameLinkPage(
  $: CheerioAPI,
  el: Selection,
  personName: string,
  rawName: string,
  pageUrl: string,
): string | null {
  const links = el.is('a[href]') ? el : el.find('a[href]');
  const matching = links.toArray().filter((a) => {
    const href = ($(a).attr('href') ?? '').trim();
    if (/^(?:mailto|tel|sms|javascript|fax):/i.test(href)) return false;
    const label = words($(a).text());
    if (looksPersonal(label) || /^e-?mail\b/i.test(label)) return false;
    return label.includes(personName) || label === rawName;
  });
  return matching.length === 1 ? memberPageOf($(matching[0]), pageUrl) : null;
}

type RosterOrientation = 'title_first' | 'name_first';

type RosterAccumulator = {
  orientation: RosterOrientation | null;
  readonly out: Found[];
  readonly names: Set<string>;
  readonly seats: Set<string>;
  aborted: boolean;
};

function newRosterAccumulator(): RosterAccumulator {
  return {
    orientation: null,
    out: [],
    names: new Set<string>(),
    seats: new Set<string>(),
    aborted: false,
  };
}

function tryAddPair(
  $: CheerioAPI,
  acc: RosterAccumulator,
  firstText: string,
  secondText: string,
  termLine: string | null,
  firstEl: Selection,
  secondEl: Selection,
  pageUrl: string,
  keys: TextKeys,
): boolean {
  if (acc.aborted) return false;
  let orientation: RosterOrientation | null = null;
  if (isRosterTitleOrSeat(firstText) && parseRosterPersonName(secondText) !== null) {
    orientation = 'title_first';
  } else if (parseRosterPersonName(firstText) !== null && isRosterTitleOrSeat(secondText)) {
    orientation = 'name_first';
  }
  if (orientation === null) return false;
  if (acc.orientation !== null && acc.orientation !== orientation) return false;

  const rawTitle = orientation === 'title_first' ? firstText : secondText;
  const rawName = orientation === 'title_first' ? secondText : firstText;
  const nameEl = orientation === 'title_first' ? secondEl : firstEl;
  const cleanTitle = words(rawTitle).replace(/:$/, '').trim();
  const person = parseRosterPersonName(rawName);
  if (person === null) return false;

  const quote = words(`${firstText} ${secondText}`);
  if (quote.length > 180 || looksPersonal(quote) || !isQuoteGrounded(quote, keys)) return false;

  let seat = seatOfRosterTitle(cleanTitle);
  if (seat === null) {
    for (const extra of person.extraTitles) {
      seat = seatOfRosterTitle(extra);
      if (seat !== null) break;
    }
  }
  const key = person.name.toLowerCase();
  if (acc.names.has(key) || (seat !== null && seat !== AT_LARGE_LABEL && acc.seats.has(seat))) {
    acc.aborted = true;
    return false;
  }

  let term: WrittenTerm | null = null;
  let termQuote: string | null = null;
  if (termLine !== null && !looksPersonal(termLine)) {
    const parsed = termFromText(termLine);
    if (parsed !== null) {
      const candidate = words(`${firstText} ${secondText} ${termLine}`);
      if (
        candidate.length <= 240 &&
        !looksPersonal(candidate) &&
        isQuoteGrounded(candidate, keys)
      ) {
        term = parsed;
        termQuote = candidate;
      }
    }
  }

  acc.orientation = orientation;
  acc.names.add(key);
  if (seat !== null && seat !== AT_LARGE_LABEL) acc.seats.add(seat);
  acc.out.push({
    family: 'council_roster',
    nameText: rawName,
    titleText: cleanTitle,
    seatText: seat,
    term,
    memberPage: nameLinkPage($, nameEl, person.name, rawName, pageUrl),
    quote,
    termQuote,
  });
  return true;
}

type ScopeState = {
  councilPage: boolean;
  councilLevel: number;
  inRoster: boolean;
};

function updateRosterScope(
  state: ScopeState,
  level: number,
  text: string,
  hasEndTag: boolean,
  keys: TextKeys,
): void {
  const grounded = hasEndTag && isQuoteGrounded(text, keys);
  if (COUNCIL_HEADING.test(text)) {
    if (grounded) {
      if (level === 1 || !state.councilPage) state.councilPage = true;
      state.councilLevel = level;
      state.inRoster = true;
    } else if (level <= state.councilLevel) {
      state.inRoster = false;
    }
    return;
  }
  if (level <= state.councilLevel) {
    state.inRoster = false;
    if (level === 1) state.councilPage = false;
  }
  if (
    state.councilPage &&
    ROSTER_SUBHEADING.test(text) &&
    !STAFF.test(text) &&
    !/\b(?:19|20)\d{2}\b/u.test(text) &&
    grounded
  ) {
    state.councilLevel = level;
    state.inRoster = true;
    return;
  }
  if (
    state.inRoster &&
    (STAFF.test(text) || /\b(?:19|20)\d{2}\b/u.test(text) || STOP_SECTION_HEADING.test(text))
  ) {
    state.inRoster = false;
  }
}

/** Definition-list rosters (`<dl><dt>District 1</dt><dd>Name</dd></dl>` or vice versa). */
function definitionListRoster(
  $: CheerioAPI,
  root: Selection,
  pageUrl: string,
  keys: TextKeys,
): Found[] {
  const scope: ScopeState = { councilPage: false, councilLevel: 0, inRoster: false };
  for (const node of root.find('h1,h2,h3,h4,h5,h6,dl').toArray()) {
    const el = $(node);
    if (el.closest(ROSTER_EXCLUDED).length) continue;
    const tag = node.tagName.toLowerCase();
    if (/^h[1-6]$/.test(tag)) {
      updateRosterScope(
        scope,
        Number(tag.slice(1)),
        words(el.text()),
        Boolean(node.sourceCodeLocation?.endTag),
        keys,
      );
      continue;
    }
    if (
      !scope.inRoster ||
      el.find('dl').length > 0 ||
      el.find(ROSTER_EXCLUDED).length > 0 ||
      !hasClosedMarkup(el)
    ) {
      continue;
    }
    const groups: { dt: Selection; dds: Selection[] }[] = [];
    const directChildren = el.children().toArray();
    if (directChildren.every((c) => c.tagName.toLowerCase() === 'div')) {
      for (const div of directChildren) {
        const wrapper = $(div);
        const dt = wrapper.children('dt');
        const dds = wrapper.children('dd');
        if (dt.length === 1 && dds.length >= 1) {
          groups.push({ dt: dt.first(), dds: dds.toArray().map((d) => $(d)) });
        }
      }
    } else {
      let current: { dt: Selection; dds: Selection[] } | null = null;
      for (const child of directChildren) {
        const cTag = child.tagName.toLowerCase();
        if (cTag === 'dt') {
          current = { dt: $(child), dds: [] };
          groups.push(current);
        } else if (cTag === 'dd' && current !== null) {
          current.dds.push($(child));
        }
      }
    }
    const acc = newRosterAccumulator();
    for (const { dt, dds } of groups) {
      if (dds.length === 0) continue;
      const firstDd = dds[0];
      if (!firstDd || !hasEndTag(dt) || !hasEndTag(firstDd)) {
        acc.aborted = true;
        break;
      }
      const dtLines = linesOf($, dt).map(words).filter(Boolean);
      const ddLines = dds.flatMap((dd) => linesOf($, dd).map(words).filter(Boolean));
      if (dtLines.length !== 1 || ddLines.length === 0) continue;
      const dtText = dtLines[0] ?? '';
      const ddFirst = ddLines[0] ?? '';
      const termLine = ddLines[1] ?? null;
      tryAddPair($, acc, dtText, ddFirst, termLine, dt, firstDd, pageUrl, keys);
      if (acc.aborted) break;
    }
    if (!acc.aborted && acc.out.length >= 2) return acc.out;
  }
  return [];
}

/**
 * Heading + immediately adjacent element pairs (`<h3>District 1</h3><p>Name</p>` or
 * `<h3>Name</h3><p>Council Member, District 1</p>`), including card-wrapped headers.
 */
function headingPairRoster(
  $: CheerioAPI,
  root: Selection,
  pageUrl: string,
  keys: TextKeys,
): Found[] {
  const scope: ScopeState = { councilPage: false, councilLevel: 0, inRoster: false };
  const byTag = new Map<string, RosterAccumulator>();
  const ALLOWED_NEXT = 'p,div,span,small,strong,em,h3,h4,h5,h6';

  for (const node of root.find('h1,h2,h3,h4,h5,h6').toArray()) {
    const h = $(node);
    if (h.closest(ROSTER_EXCLUDED).length) continue;
    const tag = node.tagName.toLowerCase();
    const level = Number(tag.slice(1));
    const hText = words(h.text());
    const hasEnd = Boolean(node.sourceCodeLocation?.endTag);

    if (
      scope.inRoster &&
      level >= 2 &&
      level <= 5 &&
      level > scope.councilLevel &&
      !COUNCIL_HEADING.test(hText) &&
      h.find(ROSTER_EXCLUDED).length === 0 &&
      hasClosedMarkup(h)
    ) {
      let next = h.next();
      if (next.length === 0 && h.parent().is('div,span') && oneLine($, h.parent()) === hText) {
        next = h.parent().next();
      }
      if (next.is('img,hr,figure') && oneLine($, next) === '') {
        next = next.next();
      }
      const nextTag = next[0]?.tagName.toLowerCase() ?? '';
      const nextLevel = /^h[3-6]$/.test(nextTag) ? Number(nextTag.slice(1)) : 99;
      if (
        next.length === 1 &&
        next.is(ALLOWED_NEXT) &&
        nextLevel > level &&
        next.closest(ROSTER_EXCLUDED).length === 0 &&
        next.find(ROSTER_EXCLUDED).length === 0 &&
        next.find('table,ul,ol,dl').length === 0 &&
        hasClosedMarkup(next)
      ) {
        const nextLines = linesOf($, next).map(words).filter(Boolean);
        if (nextLines.length >= 1) {
          const valText = nextLines[0] ?? '';
          let termLine: string | null = nextLines[1] ?? null;
          if (termLine === null) {
            const after = next.next();
            if (
              after.length === 1 &&
              after.is('p,div,span,small') &&
              after.closest(ROSTER_EXCLUDED).length === 0 &&
              after.find(ROSTER_EXCLUDED).length === 0 &&
              hasClosedMarkup(after)
            ) {
              const afterLines = linesOf($, after).map(words).filter(Boolean);
              termLine = afterLines[0] ?? null;
            }
          }
          const acc = byTag.get(tag) ?? newRosterAccumulator();
          byTag.set(tag, acc);
          if (tryAddPair($, acc, hText, valText, termLine, h, next, pageUrl, keys)) {
            continue;
          }
          if (acc.aborted) continue;
        }
      }
    }

    updateRosterScope(scope, level, hText, hasEnd, keys);
  }

  const valid = [...byTag.values()].filter((acc) => !acc.aborted && acc.out.length >= 2);
  if (valid.length !== 1) return [];
  return valid[0]?.out ?? [];
}

/**
 * Repeated heading-less card containers (`div`/`article`/`section`) under a governing-body heading,
 * where each card states a person's name and valid title/seat on its first two lines.
 */
function profileCardRoster(
  $: CheerioAPI,
  root: Selection,
  pageUrl: string,
  keys: TextKeys,
): Found[] {
  const scope: ScopeState = { councilPage: false, councilLevel: 0, inRoster: false };
  const acc = newRosterAccumulator();
  const matched = new Set<unknown>();

  for (const node of root.find('h1,h2,h3,h4,h5,h6,div,article,section').toArray()) {
    const el = $(node);
    if (el.closest(ROSTER_EXCLUDED).length) continue;
    const tag = node.tagName.toLowerCase();
    if (/^h[1-6]$/.test(tag)) {
      updateRosterScope(
        scope,
        Number(tag.slice(1)),
        words(el.text()),
        Boolean(node.sourceCodeLocation?.endTag),
        keys,
      );
      continue;
    }
    if (!scope.inRoster || acc.aborted) continue;
    if (
      el
        .parents()
        .toArray()
        .some((p) => matched.has(p))
    )
      continue;
    if (
      el.find(ROSTER_EXCLUDED).length > 0 ||
      el.find('table,ul,ol,dl,h1,h2,h3,h4,h5,h6').length > 0 ||
      !hasClosedMarkup(el)
    ) {
      continue;
    }
    // Skip container wrappers that hold multi-line sub-cards; inspect leaf cards only.
    const hasMultiLineChildCard = el
      .children('div,article,section')
      .toArray()
      .some((child) => linesOf($, $(child)).map(words).filter(Boolean).length >= 2);
    if (hasMultiLineChildCard) continue;

    const lines = linesOf($, el).map(words).filter(Boolean);
    if (lines.length < 2 || lines.length > 10) continue;
    const firstText = lines[0] ?? '';
    const secondText = lines[1] ?? '';
    const termLine = lines[2] ?? null;
    if (tryAddPair($, acc, firstText, secondText, termLine, el, el, pageUrl, keys)) {
      matched.add(node);
    }
  }

  return !acc.aborted && acc.out.length >= 2 ? acc.out : [];
}

function councilRoster($: CheerioAPI, pageUrl: string, keys: TextKeys): Found[] {
  if (!ROSTER_FAST_GATE.test(keys.tight)) return [];
  const main = $('main').first();
  const root = main.length ? main : $('body');
  const excluded = 'nav,header,footer,aside,[role=navigation],[hidden],[aria-hidden="true"]';
  const pageTitle = $('title').text();
  if (
    OTHER_ROSTER.test(pageTitle) ||
    OTHER_ROSTER.test(keys.tight) ||
    /\b(?:19|20)\d{2}\b/u.test(pageTitle)
  )
    return [];
  const titled = titledCouncil($, pageUrl, keys);
  if (titled.length) return titled;
  let councilPage = false;
  let memberHeadings = false;
  let councilLevel = 0;
  let requireCouncilTitle = false;
  const out: Found[] = [];
  const names = new Set<string>();
  const wards = new Set<string>();
  for (const node of root.find('li,p,h1,h2,h3,h4,h5,h6').toArray()) {
    const row = $(node);
    if (row.closest(excluded).length || row.find('li,p').length) continue;
    const text = words(row.text());
    const heading = /^h[1-6]$/u.test(node.tagName) ? Number(node.tagName.slice(1)) : 0;
    if (heading === 1)
      councilPage =
        COUNCIL_HEADING.test(text) &&
        isQuoteGrounded(text, keys) &&
        Boolean(node.sourceCodeLocation?.endTag);
    // In a combined directory each h3 identifies a single office. A clerk's h3 is
    // one non-member record, not a section that governs subsequent sibling h3s.
    if (heading === 1 || heading === 2) {
      memberHeadings =
        councilPage &&
        heading === 2 &&
        /\bcouncil members and committees:?$/iu.test(text) &&
        !STAFF.test(text) &&
        isQuoteGrounded(text, keys) &&
        Boolean(node.sourceCodeLocation?.endTag);
    }
    if (memberHeadings && heading !== 3) continue;
    if (heading && COUNCIL_HEADING.test(text)) {
      councilLevel = node.sourceCodeLocation?.endTag && isQuoteGrounded(text, keys) ? heading : 0;
      requireCouncilTitle = false;
      continue;
    }
    if (!memberHeadings && !councilLevel) continue;
    // Bare ward labels stop at the next heading. A subordinate heading can still
    // introduce explicit council titles, unless it identifies a different roster.
    if (
      !heading &&
      !/ward|district|place|position|seat|precinct|zone|at[- ]large|council(?:man|woman|person|lor|or| ?member)|alder(?:man|woman|person)|commissioner|supervisor|trustee|select(?:man|woman|person)/iu.test(
        text,
      )
    )
      continue;
    const quote = linesOf($, row).join('\n');
    const label = councilLabel(quote);
    if (
      memberHeadings &&
      (!label ||
        !/^(?:council at[- ]large|[a-z]+ ward(?: [a-z]+)?|ward [1-9]\d?)$/iu.test(label.title))
    )
      continue;
    if (heading && !label) {
      if (
        heading <= councilLevel ||
        STAFF.test(text) ||
        /\b(?:19|20)\d{2}\b/u.test(text) ||
        /\b(?:staff|employees?|offices?|departments?|committees?|boards?|commissions?|past|archives?)\b/iu.test(
          text,
        )
      )
        councilLevel = 0;
      requireCouncilTitle = true;
      continue;
    }
    if (
      row.find('[hidden],[aria-hidden="true"],del,s').length ||
      row.find('a').length > 1 ||
      !node.sourceCodeLocation?.endTag
    )
      continue;
    if (
      row
        .parents('main,section,article,ul,ol')
        .toArray()
        .some((p) => !p.sourceCodeLocation?.endTag)
    )
      continue;
    if (
      !label ||
      (!memberHeadings &&
        requireCouncilTitle &&
        !/\b(?:council|alder|commissioner|supervisor|trustee|select)/iu.test(label.title)) ||
      !isQuoteGrounded(quote, keys)
    )
      continue;
    const key = label.name.toLowerCase();
    const lowerTitle = label.title.toLowerCase();
    const ordinalWard = ORDINAL_WARDS.findIndex((word) => lowerTitle.startsWith(word + ' ward'));
    const ordinalDistrict = ORDINAL_WARDS.findIndex((word) =>
      lowerTitle.startsWith(word + ' district'),
    );
    const seat =
      ordinalWard >= 0
        ? 'Ward ' + String(ordinalWard + 1)
        : ordinalDistrict >= 0
          ? 'District ' + String(ordinalDistrict + 1)
          : seatLabelOf(label.title);
    if (names.has(key) || (seat !== null && wards.has(seat))) return [];
    names.add(key);
    if (seat !== null && seat !== AT_LARGE_LABEL) wards.add(seat);
    out.push({
      family: 'council_roster',
      nameText: label.name,
      titleText: label.title,
      seatText: seat,
      term: null,
      memberPage: words(row.find('a').text()).includes(label.name)
        ? memberPageOf(row, pageUrl)
        : null,
      quote,
      termQuote: null,
    });
  }
  if (out.length >= 2) return out;
  const dl = definitionListRoster($, root, pageUrl, keys);
  if (dl.length >= 2) return dl;
  const headingPairs = headingPairRoster($, root, pageUrl, keys);
  if (headingPairs.length >= 2) return headingPairs;
  return profileCardRoster($, root, pageUrl, keys);
}

// A page's member list

function emptySkips(): Record<MemberSkip, number> {
  return Object.fromEntries(MEMBER_SKIPS.map((skip) => [skip, 0])) as Record<MemberSkip, number>;
}

type DistrictBoard = {
  readonly district: string;
  readonly today: string;
  readonly recent: boolean;
};
const BOARD_POSITION =
  /^(?:director|board member|(?:vice[- ])?(?:president|chair(?:man|woman|person)?))(?: (?:&|and) (?:director|secretary|treasurer))?$/i;
const BOARD_TERM =
  /^(?:(?:term )?(?:expires|ends):? (?:May,? )?20\d{2}|(?:May,? )?20\d{2}\s*[-–—]\s*(?:May,? )?20\d{2})$/i;

// On a current board list, “Term: May 2029” does not tell us whether this
// date starts or ends a term. Use only the roster observation, and only when
// the entire group shows two consistent staggered cohorts still in the future.
function observedBoard(board: DistrictBoard, terms: readonly string[]): boolean {
  if (!board.recent || terms.length < 3) return false;
  const year = Number(board.today.slice(0, 4));
  const labels = new Set<number>();
  for (const text of terms) {
    const match = /^(?:may,? )?(20\d{2})$/i.exec(text);
    if (!match) return false;
    const label = Number(match[1]);
    if (label % 2 !== 1 || label <= year || label > year + 4) return false;
    labels.add(label);
  }
  return labels.size === 2;
}

function districtMembers($: CheerioAPI, board: DistrictBoard): Found[] {
  const group = streamlineCards($);
  if (
    !group ||
    group.district.toLowerCase() !== board.district.toLowerCase() ||
    group.cards.length < 2 ||
    group.cards.length > 5
  )
    return [];
  const observed = observedBoard(
    board,
    group.cards.map((card) => card.term),
  );
  const seen = new Set<string>();
  const out: Found[] = [];
  for (const card of group.cards) {
    if (
      !/^[\p{L}.'’ -]+$/u.test(card.name) ||
      /\b(?:vacant|vacancy|former|interim|resigned|elect|appointed|staff|manager|open)\b/i.test(
        card.name,
      )
    )
      continue;
    const named = memberName(card.name);
    if (
      !named?.name.first ||
      !named.name.last ||
      named.titles.length ||
      named.name.full !== card.name
    )
      continue;
    const key = nameKey(named.name.first, named.name.last);
    if (!key) continue;
    if (seen.has(key)) return [];
    seen.add(key);
    if (!BOARD_POSITION.test(card.position) || (!observed && !BOARD_TERM.test(card.term))) continue;
    // Use only explicit expirations or complete ranges. The annual or monthly
    // precision cannot establish service during that turnover year or month.
    const term = observed ? null : termFromText(card.term.replace(/^ends /i, 'Term ends '));
    const endYear = Number(term?.end?.slice(0, 4));
    if (
      !observed &&
      (!term?.end ||
        term.end <= board.today.slice(0, term.end.length) ||
        (term.start && term.start >= board.today.slice(0, term.start.length)) ||
        endYear % 2 !== 1 ||
        endYear > Number(board.today.slice(0, 4)) + 4 ||
        (term.start && endYear - Number(term.start.slice(0, 4)) > 4))
    )
      continue;
    const quote = card.name + ' Position: ' + card.position + ' Term: ' + card.term;
    out.push({
      family: 'streamline',
      nameText: card.name,
      titleText: card.position,
      seatText: null,
      term,
      memberPage: null,
      quote,
      termQuote: term ? quote : null,
    });
  }
  return out;
}

function foundBy(
  $: CheerioAPI,
  family: (typeof GENERIC_FAMILIES)[number],
  pageUrl: string,
  keys: TextKeys,
  board?: DistrictBoard,
): Found[] {
  switch (family) {
    case 'finalsite':
    case 'hcard': {
      const spec = CARD_SPECS.find((s) => s.family === family);
      return spec === undefined ? [] : cardMembers($, spec, pageUrl);
    }
    case 'streamline':
      return board ? districtMembers($, board) : [];
    case 'council_roster':
      return councilRoster($, pageUrl, keys);
    case 'civicplus_directory':
      return civicplusDirectoryMembers($, pageUrl);
    case 'legistar':
    case 'table':
      return tableMembers($, pageUrl).filter((found) => found.family === family);
  }
}

/**
 * The members a page's markup lists: the families are tried in order and the first that reads at
 * least one member gives the list. A name read twice on the page keeps its first reading. `keys`
 * are the keys of the page's main text, which every quote must be found in (PIPE-grounding).
 */
export function readMembers(
  html: string,
  pageUrl: string,
  keys: TextKeys,
  board?: DistrictBoard,
): MemberList {
  const $ = load(html, { sourceCodeLocationInfo: ROSTER_FAST_GATE.test(keys.tight) });
  $('script, style, noscript, template').remove();
  const skippedAll = emptySkips();
  for (const family of GENERIC_FAMILIES) {
    const skipped = emptySkips();
    const members: BodyMember[] = [];
    const seen = new Set<string>();
    for (const found of foundBy($, family, pageUrl, keys, board)) {
      const outcome = finish(found, keys);
      if ('skip' in outcome) {
        skipped[outcome.skip] += 1;
        continue;
      }
      const key = outcome.member.name.full.toLowerCase();
      if (seen.has(key)) {
        skipped.duplicate += 1;
        continue;
      }
      seen.add(key);
      members.push(outcome.member);
    }
    if (members.length > MAX_MEMBERS_PER_PAGE) {
      return { family, members: [], skipped, tooMany: true };
    }
    if (members.length > 0) return { family, members, skipped, tooMany: false };
    for (const skip of MEMBER_SKIPS) skippedAll[skip] += skipped[skip];
  }
  return { family: null, members: [], skipped: skippedAll, tooMany: false };
}
