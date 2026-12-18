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
import { SOURCE_URL_MAX, looksPersonal, parseSafeUrl } from '@citizenrun/shared';
import { isQuoteGrounded } from '../../../extract/grounding.ts';
import type { TextKeys } from '../../../extract/grounding.ts';
import { holderName, words } from '../../../sources/state-local-rosters/types.ts';
import type { HolderName } from '../../../sources/state-local-rosters/types.ts';
import { registrableDomain } from '../../discover.ts';
import { extractHtmlText } from '../../text-html.ts';
import { notAfter, termFromText, writtenDate, WRITTEN_DATE } from './terms.ts';
import type { WrittenTerm } from './terms.ts';

/** The page families a member list is read from, in the order they are tried. */
export const MEMBER_FAMILIES = [
  'finalsite',
  'hcard',
  'civicplus_directory',
  'legistar',
  'table',
  'council_roster',
] as const;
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
  /\b(?:council\s?(?:member|man|woman|person|lor|or)s?|councilmembers?|alder(?:man|woman|person)s?|alderm[ae]n|selectm[ae]n|select\s?board\s+members?|commissioners?|supervisors?|trustees?|directors?|board\s+members?|members?|legislators?|freeholders?|magistrates?|burgess(?:es)?|representatives?)\b/i;
/** Officers chosen from among the members. */
const OFFICER_WORDS =
  /\b(?:president|vice[- ]president|chair(?:man|woman|person)?|vice[- ]chair(?:man|woman|person)?|mayor\s+pro[- ]tem(?:pore)?|pro[- ]tem(?:pore)?|vice[- ]mayor|deputy\s+mayor|presiding\s+officer|speaker|majority\s+leader|minority\s+leader|reeve)\b/i;
const MAYOR = /^(?:the\s+)?(?:honorable\s+)?mayor$/i;
const EXECUTIVE = /^(?:county\s+(?:executive|mayor|judge(?:[- ]executive)?))$/i;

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
  /^(?:council\s?(?:member|man|woman|person|lor|or)|councilmember|alder(?:man|woman|person)|commissioner|supervisor|trustee|director|board\s+member|member|mayor(?:\s+pro[- ]tem(?:pore)?)?|vice[- ]mayor|deputy\s+mayor|(?:vice[- ])?president|(?:vice[- ])?chair(?:man|woman|person)?|selectm[ae]n|selectwoman|legislator|freeholder|judge|magistrate)\s+/i;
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
    /^(?:(?:person|full|member)\s+)?name$|^(?:board|council|commission|elected)?\s*(?:members?|officials?)$|^(?:council\s?members?|commissioners?|trustees?|directors?|supervisors?|alderm[ae]n|alderpersons|selectm[ae]n|legislators?|representatives?)$/i,
  ],
  ['title', /^(?:titles?|position|office|role|office\s+held|board\s+position)$/i],
  [
    'seat',
    /^(?:district|ward|precinct|zone|area|seat|division|subdistrict|post|place)(?:\s*(?:no\.?|#|number))?$/i,
  ],
  [
    'start',
    /^(?:start(?:\s+date)?|term\s+(?:start|begins|began)(?:\s+date)?|took\s+office|in\s+office\s+since|serving\s+since|sworn\s+in|date\s+appointed|appointed(?:\s+on)?)$/i,
  ],
  [
    'end',
    /^(?:end(?:\s+date)?|term\s+(?:ends?|expires?|expiration|expiring)(?:\s+date)?|expires|expiration(?:\s+date)?|term\s+end\s+date)$/i,
  ],
  ['term', /^(?:terms?|term\s+of\s+office|current\s+term|term\s+dates|years?\s+of\s+term)$/i],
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

function headerOf($: CheerioAPI, table: Selection): { cells: string[]; row: Selection } | null {
  const rows = table.find('tr').filter((_, tr) => $(tr).closest('table').is(table));
  for (const tr of rows.toArray().slice(0, 3)) {
    const row = $(tr);
    const ths = row.children('th');
    if (ths.length >= 2 && ths.length === row.children('th, td').length) {
      return { cells: ths.toArray().map((th) => oneLine($, $(th))), row };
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
    const header = headerOf($, table);
    if (header === null) return;
    const columns = new Map<Column, number>();
    header.cells.forEach((text, index) => {
      const column = columnOf(text);
      if (column !== null && column !== 'contact' && !columns.has(column))
        columns.set(column, index);
    });
    const contactColumns = new Set(
      header.cells.flatMap((text, index) => (columnOf(text) === 'contact' ? [index] : [])),
    );
    const nameColumn = columns.get('name');
    if (nameColumn === undefined || columns.size < 2) return;
    const rows = table
      .find('tr')
      .filter((__, tr) => $(tr).closest('table').is(table) && $(tr).children('td').length > 0);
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
      const headerTitle = MEMBER_WORDS.test(header.cells[nameColumn] ?? '')
        ? words(header.cells[nameColumn] ?? '')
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
              ? `${words(seatHeader).replace(/\s*(?:no\.?|#|number)$/i, '')} ${seatCell}`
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
// A council page with repeated, self-contained labels. Never join a name in one
// record to a title in the next, or infer membership from a bare link or a seat map.
const COUNCIL_HEADING =
  /^(?:(?:current|meet (?:the|your)) )?(?:(?:city|village|town) )?council(?: members| roster)?:?$/iu;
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
  /^((?:council )?(?:ward [1-9]\d?|at[- ]large)|(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth) ward(?: council(?:lor|or|man|woman|member)| representative| member)?)(?:[:,] | [-–—] |\n)(.+)$/iu;
const LABEL_LAST = /^(.+)(?: [-–—] |\n)(ward [1-9]\d?|(?:member )?at[- ]large)$/iu;
const COUNCIL_TITLE = /^(council(?:man|woman| ?member))[ \n](.+)$/iu;
const TRAILING_COUNCIL_TITLE = /^(.+)[ \n]((?:at[- ]large )?council(?:man|woman| ?member))$/iu;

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
const TITLED_COUNCIL_MEMBER = /^(.+?), (Mayor|(?:District|Ward) [1-9]\d? Council Member)$/iu;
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

// A municipal directory may use plain sibling cards instead of h-card markup.
// The heading and adjacent line must identify one person and one council role.
const CARD_HEADING = /^mayor (?:and|&) (?:(?:city|village|town) )?council(?: members)?:?$/iu;
const CARD_SEAT = String.raw`(?:(?:ward|district|place|position|seat) (?:# ?)?[1-9]\d?|at[- ]large)`;
const CARD_ROLE = String.raw`(?:(?:(?:city|town|village) )?council(?:man|woman| ?member|lor|or| president)|alder(?:man|woman|person)|mayor pro[- ]tem(?:pore)?|vice[- ]mayor|deputy mayor)`;
const CARD_TITLE = new RegExp(
  `^(?:mayor|${CARD_ROLE}(?:(?: |, | [-–—] )${CARD_SEAT})?|${CARD_SEAT} ${CARD_ROLE})$`,
  'iu',
);
const SEPARATE_SEAT = new RegExp(`^${CARD_SEAT}$`, 'iu');
const CARD_TERM = new RegExp(
  String.raw`^(?:(?:current )?term(?: of office)? (?:ends|expires):? ${WRITTEN_DATE}|(?:(?:current )?term(?: of office)?:? )?${WRITTEN_DATE} *(?:[-–—]|to|through) *${WRITTEN_DATE})$`,
  'iu',
);

function councilCards($: CheerioAPI, root: Selection, pageUrl: string, keys: TextKeys): Found[] {
  const excluded = 'nav,header,footer,aside,[role=navigation],[hidden],[aria-hidden="true"],del,s';
  const h1 = root.find('h1').filter((_, h) => !$(h).closest(excluded).length);
  const location = h1[0]?.sourceCodeLocation;
  const label = words(h1.text());
  if (
    h1.length !== 1 ||
    !location?.endTag ||
    !(COUNCIL_HEADING.test(label) || CARD_HEADING.test(label)) ||
    !isQuoteGrounded(label, keys)
  )
    return [];
  const headings = root.find('h2,h3,h4,h5,h6').filter((_, h) => !$(h).closest(excluded).length);
  if (
    headings
      .toArray()
      .some((h) =>
        /\b(?:(?:19|20)\d{2}|committees?|commissions?|boards?|candidates?|history|past|former|archives?|staff|employees?|departments?)\b/iu.test(
          words($(h).text()),
        ),
      )
  )
    return [];
  const out: Found[] = [];
  const names = new Set<string>();
  const seats = new Set<string>();
  let group: Selection | null = null;
  // Include simple rich-text editor entries, but never pair two loose siblings
  // across cards. A containing block must have its own explicit role line.
  const blocks = root.find('div,article,section,li,p');
  for (const el of blocks.toArray()) {
    const card = $(el);
    const heading = card.children('h2,h3,h4,h5,h6').first();
    const children = card.children('div,p');
    const inline =
      !heading.length && !children.length && (card.children('strong,b').length > 0 || card.is('p'));
    if (
      !heading.length &&
      !inline &&
      !(
        children.length >= 2 &&
        children
          .slice(0, 2)
          .toArray()
          .some((child) => CARD_TITLE.test(words($(child).text())))
      )
    )
      continue;
    if (
      !el.sourceCodeLocation?.endTag ||
      card.closest(excluded).length ||
      el.sourceCodeLocation.startOffset < location.endOffset ||
      card.find(excluded).length ||
      card.find('article,section,li,table').length ||
      card
        .parents('main,article,section,ul,ol,div')
        .toArray()
        .some((p) => !p.sourceCodeLocation?.endTag) ||
      card
        .find('a,p,div,h2,h3,h4,h5,h6,b,strong')
        .toArray()
        .some((p) => !p.sourceCodeLocation?.endTag)
    )
      continue;
    const text = words(card.text());
    if (text.length > 500 || !/council|mayor|alder/iu.test(text)) continue;
    const lines = linesOf($, card).map(words).filter(Boolean);
    const lead = lines[0] ?? '';
    if ((heading.length && words(heading.text()) !== lead) || lead.length > 140) continue;
    const pair =
      inline && !CARD_TITLE.test(lead) ? /^(.+?)(?:, |: | [-–—] )(.+)$/u.exec(lead) : null;
    const first = pair?.[1] ?? lead;
    const second = pair?.[2] ?? lines[1] ?? '';
    if (first.length > 100 || second.length > 100) continue;
    const titleFirst = CARD_TITLE.test(first);
    const title = titleFirst ? first : second;
    const name = titleFirst ? second : first;
    if (!CARD_TITLE.test(title) || !singleCouncilName(name) || STAFF.test(name)) continue;
    const next = pair ? 1 : 2;
    const seatLine = lines[next] ?? '';
    const separate = SEPARATE_SEAT.test(seatLine);
    if (separate && (MAYOR.test(title) || seatLabelOf(title) !== null)) return [];
    const seat = seatLabelOf(separate ? seatLine : title);
    const end = separate ? next + 1 : next;
    const quote = lines.slice(0, end).join(' ');
    if (looksPersonal(quote) || !isQuoteGrounded(quote, keys)) continue;
    const id = MAYOR.test(title)
      ? 'mayor'
      : seat === null || seat === AT_LARGE_LABEL
        ? null
        : seatKey(seat);
    if (
      (group && !card.parent().is(group)) ||
      names.has(name.toLowerCase()) ||
      (id && seats.has(id))
    )
      return [];
    group = card.parent();
    names.add(name.toLowerCase());
    if (id) seats.add(id);

    // Only an explicit term and trailing contact fields may follow. A malformed
    // date must never turn an expired holding into an undated one.
    const tail = lines.slice(end);
    const termQuote = CARD_TERM.test(tail[0] ?? '') ? (tail.shift() ?? null) : null;
    const term = termQuote ? termFromText(termQuote) : null;
    if (
      (termQuote && (!term || !isQuoteGrounded(termQuote, keys) || looksPersonal(termQuote))) ||
      tail.some(
        (line) =>
          !/^(?:e-?mail|(?:e-?mail:? )?[^ @]+@[^ @]+\.[^ @]+|(?:(?:phone|tel|office|cell):? )?(?:\+?1[ .-]?)?\(?[2-9]\d{2}\)?[ .-]?\d{3}[ .-]?\d{4})$/iu.test(
            line,
          ),
      )
    )
      continue;
    const link = card.find('a').filter((_, a) => words($(a).text()) === name);
    out.push({
      family: 'council_roster',
      nameText: name,
      titleText: title,
      seatText: seat,
      term,
      memberPage: link.length === 1 ? memberPageOf(link, pageUrl) : null,
      quote,
      termQuote,
    });
  }
  return out.length >= 2 ? out : [];
}

function councilRoster($: CheerioAPI, pageUrl: string, keys: TextKeys): Found[] {
  if (!keys.tight.includes('council')) return [];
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
    if (!heading && !/ward|at[- ]large|council(?:man|woman| ?member)/iu.test(text)) continue;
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
      (!memberHeadings && requireCouncilTitle && !/\bcouncil/iu.test(label.title)) ||
      !isQuoteGrounded(quote, keys)
    )
      continue;
    const key = label.name.toLowerCase();
    const ordinal = ORDINAL_WARDS.findIndex((word) =>
      label.title.toLowerCase().startsWith(word + ' ward'),
    );
    const seat = ordinal < 0 ? seatLabelOf(label.title) : 'Ward ' + String(ordinal + 1);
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
  return out.length >= 2 ? out : councilCards($, root, pageUrl, keys);
}

// A page's member list

function emptySkips(): Record<MemberSkip, number> {
  return Object.fromEntries(MEMBER_SKIPS.map((skip) => [skip, 0])) as Record<MemberSkip, number>;
}

function foundBy($: CheerioAPI, family: MemberFamily, pageUrl: string, keys: TextKeys): Found[] {
  switch (family) {
    case 'finalsite':
    case 'hcard': {
      const spec = CARD_SPECS.find((s) => s.family === family);
      return spec === undefined ? [] : cardMembers($, spec, pageUrl);
    }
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
export function readMembers(html: string, pageUrl: string, keys: TextKeys): MemberList {
  const $ = load(html, { sourceCodeLocationInfo: keys.tight.includes('council') });
  $('script, style, noscript, template').remove();
  const skippedAll = emptySkips();
  for (const family of MEMBER_FAMILIES) {
    const skipped = emptySkips();
    const members: BodyMember[] = [];
    const seen = new Set<string>();
    for (const found of foundBy($, family, pageUrl, keys)) {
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
