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
import {
  AT_LARGE,
  SEAT_KINDS,
  SEAT_KIND_ALIAS,
  SEAT_NUMBER_WORDS as NUMBER_WORDS,
  SOURCE_URL_MAX,
  looksPersonal,
  nameKey,
  parseSafeUrl,
  seatKey,
} from '@citizenrun/shared';
import { readParentSquareFoundMembers } from '../../../crawl/parentsquare-boards.ts';
import { readRuralWaterImpactFoundMembers } from '../../../crawl/ruralwaterimpact-boards.ts';
import { isQuoteGrounded } from '../../../extract/grounding.ts';
import type { TextKeys } from '../../../extract/grounding.ts';
import { holderName, words } from '../../../sources/state-local-rosters/types.ts';
import type { HolderName } from '../../../sources/state-local-rosters/types.ts';
import { registrableDomain } from '../../discover.ts';
import { streamlineCards, streamlineSpecialDistrictCards } from '../../streamline.ts';
import { extractHtmlText } from '../../text-html.ts';
import { readDistrictCmsMembers } from './district-cms.ts';
import {
  readWebsiteBuilderFoundMembers,
  stripWebsiteBuilderAddressSuffix,
} from './websitebuilder.ts';
import { notAfter, termFromText, writtenDate, WRITTEN_DATE } from './terms.ts';
import type { WrittenTerm } from './terms.ts';
import {
  parseCmsDirectoryCards,
  parseDrupalViewsCards,
  parseDrupalViewsTable,
  splitInlineMeta,
} from './directory-cards.ts';
import type { DirectoryCardDeps } from './directory-cards.ts';

/** The page families a member list is read from, in the order they are tried. */
const GENERIC_FAMILIES = [
  'finalsite',
  'hcard',
  'civicplus_directory',
  'parentsquare',
  'ruralwaterimpact',
  'websitebuilder',
  'legistar',
  'table',
  'council_roster',
  'streamline',
  'district_cms',
] as const;
export const MEMBER_FAMILIES = [
  ...GENERIC_FAMILIES,
  'school_board',
  'winner_key',
  'minutes_rollcall',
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
  /** True when a printed term field held digits that yielded no parsed date (list, do not place). */
  readonly unparsedTerm?: true;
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
  /\b(?:clerk|staff|admin|manager|administrator|attorney|counsel|solicitor|superintendent|(?:administrative|executive|office|staff|legal|board|council|committee|mayor'?s?)\s+assistant|assistant\s+to|assistant(?!\s+(?:secretary|treasurer|sec\.?|treas\.?)\b)|aide|coordinator|specialist|analyst|engineer|liaison|student|ex[- ]?officio|non-?voting|recording|executive\s+(?:director|secretary|assistant)|(?:administrative|office|legal|committee|department|staff|city|town|village|borough|township|county|parish|municipal)\s+secretary|(?:city|town|village|borough|county|parish|municipal|deputy|chief|finance|school\s+district)\s+treasurer|secretary\s+to|director\s+of(?!\s+(?:(?:the\s+)?board\b|(?:district|dist\.?|division|div\.?|ward|precinct|pct\.?|zone|area|seat|sub-?district|region)\b))|(?:managing|associate|finance)\s+director|deputy\s+(?:clerk|director)|chief\s+(?:of\s+staff|executive|financial|operating|administrative)|accountant|auditor|bookkeeper|consultant|receptionist|inspector|planner|assessor|collector|emerit(?:us|a)|former|retired|candidate|elect|interim|acting|vacan(?:t|cy)|zba|bor\s+(?:member|chair|alternate)|pc\s+board)\b/i;
/** Words that name a seat on a governing body. */
const MEMBER_WORDS =
  /\b(?:council[- ]?(?:members?|m[ae]n|wom[ae]n|persons?|lors?|ors?|rep(?:resentative)?s?\.?)|councilmembers?|alder(?:m[ae]n|wom[ae]n|persons?)?|select(?:m[ae]n|wom[ae]n|persons?)|select\s?board(?:\s+members?)?|assembly[- ]?(?:members?|m[ae]n|wom[ae]n|persons?)|police\s+jurors?|commissioners?|supervisors?|trustees?|directors?|board\s+members?|members?|legislators?|freeholders?|judges?|justices?|magistrates?|burgess(?:es)?|representatives?|regents?|committee(?:m[ae]n|wom[ae]n|persons?)|(?:ward|district|precinct)\s+rep\.?)\b/i;
/** Officers chosen from among the members. */
const OFFICER_WORDS =
  /\b(?:(?:(?:1st|2nd|first|second)\s+)?(?:vice[- ]?|deputy[- ]?)?(?:president|pres\.)(?:\s+pro[- ]?tem(?:pore)?)?|v\.p\.|council\s+vice[- ]?president|(?:(?:1st|2nd|first|second)\s+)?(?:vice[- ]?|deputy[- ]?|co[- ]?)?chair(?:man|woman|person)?(?:\s+pro[- ]?tem(?:pore)?)?|mayor\s+pro[- ]?tem(?:pore)?|pro[- ]?tem(?:pore)?|vice[- ]?mayor|deputy[- ]?mayor|presiding\s+(?:officer|commissioner|judge)|speaker|majority\s+leader|minority\s+leader|reeve|(?:assistant|asst\.?)\s+(?:secretary|treasurer|sec\.?|treas\.?)|(?:(?:city|town|village|municipal)\s+)?recorder(?:\s*[-/&]\s*treasurer|\s+and\s+treasurer)|secretary(?:\s*[-/&]\s*treasurer|\s+and\s+treasurer)?|treasurer|sec\.?\s*[-/&]\s*treas\.?|parliamentarian|moderator|intendant)(?![a-z0-9])/i;
const COMBINED_RECORDER_TREASURER =
  /\b(?:(?:city|town|village|municipal)\s+)?recorder(?:\s*[-/&]\s*treasurer|\s+and\s+treasurer)\b/i;
const VICE_MAYOR_OR_COUNCIL_VP =
  /\b(?:vice[- ]?mayor|deputy[- ]?mayor|mayor\s*[-–—]?\s*pro[- ]?tem(?:pore)?|council\s+vice[- ]?president)\b/i;
/** Standalone governing-body names used as a directory title cell (`City Council`, `Township Committee`). */
const BODY_TITLE =
  /^(?:(?:city|town|village|borough|township|county|common|municipal|metro(?:politan)?|parish|fire(?:\s+protection)?|water(?:\s+(?:and|&)\s+sanitation)?|sanitation|sewer|hospital|healthcare|park(?:\s+(?:and|&)\s+recreation)?|recreation(?:\s+(?:and|&)\s+park)?|conservation|irrigation|community\s+services|public\s+utility|utility|special|district)\s+)?(?:council|board\s+of\s+(?:(?:county|township|school|fire|water|park|library)\s+)?(?:commissioners|supervisors|trustees|directors|education|alder(?:m[ae]n|persons?)|select(?:m[ae]n|persons?)|legislators|freeholders|regents|governors|school\s+(?:directors|trustees|commissioners|committee))|commissioners'?\s+court|(?:city|town|village|county)\s+commission|county\s+legislature|borough\s+assembly|township\s+committee|school\s+committee|school\s+board|governing\s+body|mayor\s*(?:&|and|\/)\s*(?:(?:city|town|village)\s+)?council|(?:town|village|township|county|district|school\s+district)\s+board|select\s?board|fiscal\s+court|police\s+jury)$/i;
const MAYOR =
  /^(?:the\s+)?(?:hon(?:orable)?\.?\s+)?(?:(?:city|town|village|township|municipal)\s+)?mayor(?!\s*[-–—]?\s*pro[- ]?tem\b)(?:\s*(?:,|[-–—/]|of\b|\().*)?$/i;
const EXECUTIVE =
  /^(?:the\s+)?(?:hon(?:orable)?\.?\s+)?(?:(?:county|parish|borough)\s+(?:executive|mayor|president|judge(?:[- ]executive)?)|mayor[- ]president)(?:\s*(?:,|[-–—/]|of\b|\().*)?$/i;

const SEAT =
  /\b(district|dist\.?|ward|wd\.?|position|pos\.?|seat|precinct|pct\.?|zone|area|sub-?dist(?:rict)?\.?|division|div\.?|post|place|pl\.?|region|group)\s*(?:no\.?|number|#|[:–—-])?\s*([0-9A-Za-z]{1,6})\b/gi;
const ORDINAL_SEAT =
  /\b(1st|2nd|3rd|4th|5th|6th|7th|8th|9th|10th|11th|12th|13th|14th|15th|16th|17th|18th|19th|20th|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth)\s+(district|dist\.?|ward|wd\.?|position|pos\.?|seat|precinct|pct\.?|zone|area|sub-?dist(?:rict)?\.?|division|div\.?|post|place|pl\.?|region|group)\b/gi;
const ORDINAL_NUMBERS: Readonly<Record<string, string>> = {
  '1st': '1',
  '2nd': '2',
  '3rd': '3',
  '4th': '4',
  '5th': '5',
  '6th': '6',
  '7th': '7',
  '8th': '8',
  '9th': '9',
  '10th': '10',
  '11th': '11',
  '12th': '12',
  '13th': '13',
  '14th': '14',
  '15th': '15',
  '16th': '16',
  '17th': '17',
  '18th': '18',
  '19th': '19',
  '20th': '20',
  first: '1',
  second: '2',
  third: '3',
  fourth: '4',
  fifth: '5',
  sixth: '6',
  seventh: '7',
  eighth: '8',
  ninth: '9',
  tenth: '10',
  eleventh: '11',
  twelfth: '12',
  thirteenth: '13',
  fourteenth: '14',
  fifteenth: '15',
  sixteenth: '16',
  seventeenth: '17',
  eighteenth: '18',
  nineteenth: '19',
  twentieth: '20',
};
export { seatKey };
export const AT_LARGE_LABEL = 'At Large';

function capitalised(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

function normaliseSeatKind(raw: string): string | null {
  const clean = raw.toLowerCase().replace(/\.$/, '');
  const kind = SEAT_KIND_ALIAS[clean] ?? clean;
  return SEAT_KINDS.has(kind) ? kind : null;
}

function seatId(raw: string): string | null {
  if (/^\d{1,3}[A-Z]?$/.test(raw)) return raw;
  if (/^[A-Z]$/.test(raw)) return raw;
  if (/^(?:II|III|IV|VI|VII|VIII|IX|XI|XII|XIII|XIV|XV|XVI|XVII|XVIII|XIX|XX)$/.test(raw)) {
    return raw;
  }
  const word = NUMBER_WORDS.indexOf(raw.toLowerCase());
  return word === -1 ? null : capitalised(raw);
}

const NUMBERED_MEMBER_SEAT =
  /\b(?:council[- ]?(?:member|man|woman|person|lor|or)|councilmember|alder(?:man|woman|person)|trustee|commissioner|supervisor|select(?:man|woman|person)|board\s+member|director)\s*(?:#|no\.?)\s*([0-9]{1,3}[A-Z]?)\b/i;

const DIRECTIONAL_WARD = /\b(north|south|east|west|central)\s+ward\b/i;

/**
 * The seat label a text states: `District 3`, `Ward 2`, `Position 8`, `Seat A` (a number, a
 * capital letter, a multi-character Roman numeral, an ordinal or a number word up to twenty with a
 * seat word), directional wards (`North Ward`), else `At Large`; null when it states neither.
 */
export function seatLabelOf(text: string | null): string | null {
  if (text === null) return null;
  for (const match of text.matchAll(SEAT)) {
    const kind = normaliseSeatKind(match[1] ?? '');
    const id = seatId(match[2] ?? '');
    if (kind !== null && id !== null) return `${capitalised(kind)} ${id}`;
  }
  for (const match of text.matchAll(ORDINAL_SEAT)) {
    const id = ORDINAL_NUMBERS[(match[1] ?? '').toLowerCase()];
    const kind = normaliseSeatKind(match[2] ?? '');
    if (kind !== null && id !== undefined) return `${capitalised(kind)} ${id}`;
  }
  const directionalWard = DIRECTIONAL_WARD.exec(text);
  if (directionalWard?.[1] !== undefined) {
    return `${capitalised(directionalWard[1])} Ward`;
  }
  const numberedMember = NUMBERED_MEMBER_SEAT.exec(text);
  if (numberedMember !== null) {
    const id = seatId(numberedMember[1] ?? '');
    if (id !== null) return `Position ${id}`;
  }
  return AT_LARGE.test(text) ? AT_LARGE_LABEL : null;
}

/** What a title makes its holder, or null when it names no seat (staff, a blank title). */
export function roleOfTitle(title: string | null, seat: string | null): MemberRole | null {
  const text = words(title ?? '');
  if (COMBINED_RECORDER_TREASURER.test(text)) return 'member';
  if (STAFF.test(text)) return null;
  if (VICE_MAYOR_OR_COUNCIL_VP.test(text)) return 'member';
  if (MAYOR.test(text)) return 'mayor';
  if (EXECUTIVE.test(text)) return 'executive';
  if (
    MEMBER_WORDS.test(text) ||
    OFFICER_WORDS.test(text) ||
    BODY_TITLE.test(text) ||
    seat !== null
  ) {
    return 'member';
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Names

const TITLE_PREFIX =
  /^(?:(?:(?:city|town|village|borough|township|county|parish|common|municipal|metro(?:politan)?|school|governing|board|council|district|circuit|superior|probate|municipal\s+court|chief|associate|presiding|at[- ]large|first|second|third|1st|2nd)\s+){0,2}(?:council\s+vice[- ]?president|council[- ]?(?:member|man|woman|person|lor|or)|councilmember|alder(?:man|woman|person)|assembly[- ]?(?:member|man|woman|person)|police\s+juror|commissioner|supervisor|trustee|director|board\s+member|member|mayor(?:\s+pro[- ]?tem(?:pore)?)?|vice[- ]?mayor|deputy[- ]?mayor|deputy[- ]?supervisor|(?:(?:first|second|1st|2nd)\s+)?(?:vice[- ]?)?president(?:\s+pro[- ]?tem(?:pore)?|\s+of\s+(?:the\s+)?(?:council|board))?|(?:vice[- ]?|co[- ]?|deputy[- ]?)?chair(?:man|woman|person)?(?:\s+pro[- ]?tem(?:pore)?)?|recorder(?:\s*[-/&]\s*treasurer|\s+and\s+treasurer)|(?:(?:assistant|asst\.?)\s+)?(?:secretary(?:\s*[-/&]\s*treasurer|\s+and\s+treasurer)?|treasurer)|select(?:m[ae]n|wom[ae]n|person)|select\s?board\s+member|legislator|freeholder|judge|justice|magistrate|committeem(?:an|en)|committeewom(?:an|en)|committeeperson|executive)(?:\s+(?:(?:district|dist\.?|ward|place|position|pos\.?|seat|precinct|pct\.?|zone|area|sub-?district|sub-?dist\.?|division|div\.?|post|region|group)\s+(?:no\.?\s*|#\s*)?(?:\d{1,3}[A-Z]?|[A-Z])|at[- ]large))?|(?:(?:1st|2nd|3rd|4th|5th|6th|7th|8th|9th|10th|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)\s+(?:ward|district|precinct)|(?:trustee\s+area|district|dist\.?|ward|place|position|pos\.?|seat|precinct|pct\.?|zone|area|sub-?district|sub-?dist\.?|division|div\.?|post|region|group)\s+(?:no\.?\s*|#\s*)?(?:\d{1,3}[A-Z]?|[A-Z]))\s+(?:council[- ]?(?:member|man|woman|person|lor|or)|councilmember|alder(?:man|woman|person)?|assembly[- ]?(?:member|man|woman|person)|police\s+juror|select(?:m[ae]n|wom[ae]n|person)|commissioner|supervisor|trustee|director|board\s+member|member|representative|judge|justice))\s+/i;
const HONORIFIC =
  /^(?:the\s+)?(?:hon(?:orable)?\.?|dr\.?|doctor|mr\.?|mrs\.?|ms\.?|mx\.?|miss|rev(?:erend)?\.?|prof(?:essor)?\.?|pastor|rabbi|fr\.?|father|bishop|deacon|elder|msgr\.?|lt\.?(?:\s+col\.?)?|col\.?|capt\.?|maj\.?|gen\.?|sgt\.?|cmdr\.?|adm\.?)\s+/i;
const SUFFIX_PART = /^(?:jr|sr|ii|iii|iv|v|vi)\.?$/i;
const VALID_MULTI_CHAR_SUFFIX = /^(?:jr|sr|ii|iii|iv|vi)\.?$/i;

/**
 * True when a parsed person name's last whitespace-separated token is a single letter (with or
 * without a trailing period, e.g. `"Jordan K"` or `"Jordan K."`), or when the token before a
 * generational suffix (`Jr.`, `Sr.`, `II`, `III`, `IV`, `VI`) is a single letter.
 */
export function hasTrailingSingleLetterToken(full: string): boolean {
  const tokens = words(full).split(' ').filter(Boolean);
  if (tokens.length === 0) return true;
  const last = tokens.at(-1) ?? '';
  if (/^\p{L}\.?$/u.test(last)) return true;
  let end = tokens.length - 1;
  while (end > 0 && VALID_MULTI_CHAR_SUFFIX.test(tokens[end] ?? '')) {
    end -= 1;
  }
  return /^\p{L}\.?$/u.test(tokens[end] ?? '');
}

const SPLIT_FIRST_BOX =
  /^(?:[\p{Lu}][\p{L}'’-]+(?:\s+[\p{Lu}]\.?)?|[\p{Lu}]\.(?:\s*[\p{Lu}]\.?)?)$/u;
const CREDENTIAL_PART =
  /^(?:ph\.?\s*d\.?|m\.?\s*d\.?|ed\.?\s*d\.?|j\.?\s*d\.?|d\.?\s*d\.?\s*s\.?|d\.?\s*v\.?\s*m\.?|d\.?\s*o\.?|d\.?\s*min\.?|d\.?\s*p\.?\s*t\.?|d\.?\s*n\.?\s*p\.?|d\.?\s*c\.?|d\.?\s*p\.?\s*m\.?|o\.?\s*d\.?|pharm\.?\s*d\.?|esq\.?|c\.?p\.?a\.?|r\.?n\.?|p\.?e\.?|m\.?b\.?a\.?|m\.?p\.?a\.?|m\.?p\.?p\.?|m\.?s\.?w\.?|m\.?ed\.?|l\.?c\.?s\.?w\.?|p\.?m\.?p\.?|c\.?f\.?a\.?|a\.?i\.?c\.?p\.?|f?a\.?i\.?a\.?|c\.?f\.?p\.?|m\.s\.|m\.a\.|b\.s\.|b\.a\.|ret\.?)$/i;
const TRAILING_CREDENTIAL =
  /\s+(?:ph\.?\s*d\.?|m\.?\s*d\.?|ed\.?\s*d\.?|j\.?\s*d\.?|d\.?\s*d\.?\s*s\.?|d\.?\s*v\.?\s*m\.?|d\.?\s*o\.?|d\.?\s*min\.?|pharm\.?\s*d\.?|esq\.?|c\.?p\.?a\.?|r\.?n\.?|p\.?e\.?|m\.?b\.?a\.?|m\.?p\.?a\.?|m\.?p\.?p\.?|m\.?s\.?w\.?|a\.?i\.?c\.?p\.?|f?a\.?i\.?a\.?|c\.?f\.?p\.?)$/i;
/** Words of link and heading text that are never part of a person's name. */
const NOT_A_NAME =
  /\b(?:contact|us|email|e-mail|about|board|council|members?|meetings?|agendas?|minutes|directory|staff|department|office|county|district|school|profile|biography|calendar|committee|commission|government|services?|click|here)\b/i;
const TITLE_ONLY_NAME =
  /^(?:(?:(?:vice|deputy|assistant|asst\.?|city|town|village|county|borough|township|parish|board|council|school|district|first|second|third|acting|interim)\s+)+(?:mayor|clerk|president|chair(?:man|woman|person)?|manager|attorney|counsel|treasurer|secretary|administrator|superintendent|director|supervisor|commissioner|trustee|member|judge|executive|select(?:man|woman|person)|alder(?:man|woman|person))|(?:(?:mayor|president|chair(?:man|woman|person)?)\s+)?pro[- ]?tem(?:pore)?)$/i;
const NAME_SPLIT =
  /\s*(?:,|\s[-–]\s|\s*—\s*|(?<!\b(?:recorder|secretary|clerk))\s+\/\s+|\||•|·|:|\s\((?=[^)]*\)(?:\s*(?:[,|•·:]|[-–—]\s)|\s*$)))\s*/i;
const SURNAME_PARTICLES = String.raw`(?:de|del|della|der|di|du|da|das|dos|el|la|las|le|los|van|von|st\.?|ter|ten|y|bin|ibn|al|mac|san|santa)`;
const LAST_FIRST_PARTICLES = String.raw`(?:[Dd][Ee]|[Dd][Ee][Ll]|[Dd][Ee][Ll][Ll][Aa]|[Dd][Ee][Rr]|[Dd][Ii]|[Dd][Uu]|[Dd][Aa]|[Dd][Aa][Ss]|[Dd][Oo][Ss]|[Ee][Ll]|[Ll][Aa]|[Ll][Aa][Ss]|[Ll][Ee]|[Ll][Oo][Ss]|[Vv][Aa][Nn]|[Vv][Oo][Nn]|[Ss][Tt]\.?|[Tt][Ee][Rr]|[Tt][Ee][Nn]|[Yy]|[Bb][Ii][Nn]|[Ii][Bb][Nn]|[Aa][Ll]|[Mm][Aa][Cc]|[Ss][Aa][Nn]|[Ss][Aa][Nn][Tt][Aa])`;
const LAST_FIRST = new RegExp(
  String.raw`^((?:(?:${LAST_FIRST_PARTICLES}|[DdLl]['’])[\s']?)*[\p{Lu}][\p{L}'’-]+(?: (?:Jr|Sr|JR|SR|II|III|IV|V|VI)\.?)?),\s+((?:[\p{Lu}][\p{L}.'’"-]*|\([\p{L}'’-]+\)|["“‘'][\p{L}'’-]+["”’'])(?:\s+(?:[\p{Lu}][\p{L}.'’"-]*|\([\p{L}'’-]+\)|["“‘'][\p{L}'’-]+["”’']))*)(?:,\s+(Jr\.?|Sr\.?|JR\.?|SR\.?|II|III|IV|V|VI))?(?:(?:,\s+|\s+(?:[-–—|•·/])\s+)([^,()]+))?(?:\s*\(([^)]+)\))?$`,
  'u',
);

function normaliseNickQuotes(s: string): string {
  return s.replace(/(?<=^|\s)[‘']([\p{L}'’-]+)[’'](?=\s|$)/gu, "'$1'");
}

function stripTrailingCredentials(s: string): string {
  let out = s.trim();
  for (let i = 0; i < 3; i += 1) {
    const next = out.replace(TRAILING_CREDENTIAL, '').trim();
    if (next === out) break;
    out = next;
  }
  return out;
}

function isTitleOrSeatPiece(piece: string): boolean {
  const clean = words(piece).replace(/[)\s]+$/u, '');
  if (clean === '' || looksPersonal(clean)) return false;
  return roleOfTitle(clean, seatLabelOf(clean)) !== null;
}

/** A member's name and any title written with it (`Mayor Jane Doe`, `Jane Doe, Chair`). */
export function memberName(
  raw: string,
): { readonly name: HolderName; readonly titles: readonly string[] } | null {
  let text = normaliseNickQuotes(words(raw))
    .replace(/^[*†‡•·▪▸►»›\s]+|[*†‡\s]+$/gu, '')
    .replace(/\s+\[(?:D|R|I|NP|U|Dem|Rep|Ind)\](?=\s*(?:[,|•·:]|[-–—]\s|$))/giu, '')
    .trim();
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
    text = text.slice(prefix[0].length).replace(/^[-–—:•·/|,\s]+/u, '');
  }
  // `Doe, Jane` (a directory's last-first order) when neither side is a title or seat.
  const lastFirst = LAST_FIRST.exec(text);
  if (
    lastFirst !== null &&
    !isTitleOrSeatPiece(lastFirst[1] ?? '') &&
    !SUFFIX_PART.test(lastFirst[2] ?? '') &&
    !CREDENTIAL_PART.test(lastFirst[2] ?? '') &&
    !MEMBER_WORDS.test(lastFirst[2] ?? '') &&
    !OFFICER_WORDS.test(lastFirst[2] ?? '') &&
    !MAYOR.test(lastFirst[2] ?? '') &&
    !EXECUTIVE.test(lastFirst[2] ?? '') &&
    seatLabelOf(lastFirst[2] ?? '') === null
  ) {
    let rawLast = lastFirst[1] ?? '';
    let rawFirst = lastFirst[2] ?? '';
    let suffix = lastFirst[3] ?? '';
    const lastSuffix = /\s+(Jr\.?|Sr\.?|II|III|IV|V|VI)$/i.exec(rawLast);
    if (lastSuffix !== null) {
      rawLast = rawLast.slice(0, lastSuffix.index);
      if (suffix === '') suffix = lastSuffix[1] ?? '';
    }
    const firstSuffix = /\s+(Jr\.?|Sr\.?|II|III|IV|V|VI)$/i.exec(rawFirst);
    if (firstSuffix !== null) {
      rawFirst = rawFirst.slice(0, firstSuffix.index);
      if (suffix === '') suffix = firstSuffix[1] ?? '';
    }
    const combined = stripTrailingCredentials(
      `${rawFirst} ${rawLast}${suffix !== '' ? ` ${suffix}` : ''}`,
    );
    const name = holderName(combined);
    if (
      name === null ||
      hasTrailingSingleLetterToken(name.full) ||
      NOT_A_NAME.test(name.full) ||
      TITLE_ONLY_NAME.test(name.full)
    ) {
      return null;
    }
    const extraComma = (lastFirst[4] ?? '').trim();
    if (extraComma !== '' && !CREDENTIAL_PART.test(extraComma) && !looksPersonal(extraComma)) {
      if (isTitleOrSeatPiece(extraComma)) titles.push(extraComma);
      else return null;
    }
    const paren = (lastFirst[5] ?? '').trim();
    if (paren !== '' && !looksPersonal(paren)) titles.push(paren);
    return { name, titles };
  }
  const pieces = text.split(NAME_SPLIT);
  let head = pieces[0] ?? '';
  let rest = pieces.slice(1);
  // Leading title/seat pieces separated by punctuation (`District 1: Jane Doe`, `Director - Seat 1: Jane Doe`).
  for (let i = 0; i < 3 && rest.length >= 1 && isTitleOrSeatPiece(head); i += 1) {
    const cleanHead = head.replace(/[)\s]+$/u, '').trim();
    if (cleanHead !== '' && !looksPersonal(cleanHead)) titles.push(cleanHead);
    head = rest[0] ?? '';
    rest = rest.slice(1);
    for (let j = 0; j < 2; j += 1) {
      const honorific = HONORIFIC.exec(head);
      if (honorific === null) break;
      head = head.slice(honorific[0].length);
    }
  }
  while (rest.length > 0) {
    const next = (rest[0] ?? '').replace(/[)\s]+$/u, '').trim();
    if (SUFFIX_PART.test(next)) {
      head = `${head} ${next}`;
      rest = rest.slice(1);
    } else if (CREDENTIAL_PART.test(next)) {
      rest = rest.slice(1);
    } else {
      break;
    }
  }
  const cleanHead = stripTrailingCredentials(head.replace(/[)\s]+$/u, ''));
  const name = holderName(cleanHead);
  if (
    name === null ||
    hasTrailingSingleLetterToken(name.full) ||
    NOT_A_NAME.test(name.full) ||
    TITLE_ONLY_NAME.test(name.full)
  ) {
    return null;
  }
  for (const piece of rest) {
    const value = piece.replace(/[)\s]+$/u, '').trim();
    if (value !== '' && !CREDENTIAL_PART.test(value) && !looksPersonal(value)) titles.push(value);
  }
  return { name, titles };
}

const SPLIT_LAST_BOX = new RegExp(
  String.raw`^(?:(?:${LAST_FIRST_PARTICLES}|[DdLl]['’])[\s']?){0,2}[\p{Lu}][\p{L}'’-]{1,}(?:-[\p{Lu}]?[\p{L}'’-]+)?(?:\s+(?:Jr|Sr|II|III|IV|VI)\.?)?$`,
  'u',
);

/**
 * Joins adjacent split first-name (optionally with a middle initial) and last-name boxes into one
 * full name, returning null if either piece is not a clean name box or fails `memberName`.
 */
export function joinSplitNameBoxes(firstRaw: string, lastRaw: string): string | null {
  const first = words(firstRaw).replace(/^[*†‡•·\s]+|[,;\s]+$/gu, '');
  const last = words(lastRaw).replace(/^[*†‡•·\s]+|[,;\s]+$/gu, '');
  if (first === '' || last === '' || looksPersonal(first) || looksPersonal(last)) return null;
  if (
    STAFF.test(first) ||
    STAFF.test(last) ||
    NOT_A_NAME.test(first) ||
    NOT_A_NAME.test(last) ||
    isTitleOrSeatPiece(first) ||
    isTitleOrSeatPiece(last) ||
    termFromText(first) !== null ||
    termFromText(last) !== null
  ) {
    return null;
  }
  if (!SPLIT_FIRST_BOX.test(first) || !SPLIT_LAST_BOX.test(last)) return null;
  const combined = `${first} ${last}`;
  const parsed = memberName(combined);
  if (parsed === null || parsed.titles.length > 0) return null;
  return combined;
}

// ---------------------------------------------------------------------------------------------
// Text and links

type Selection = ReturnType<CheerioAPI>;

/** The lines the page text has for this element: the text extraction run on its markup alone. */
function linesOf($: CheerioAPI, el: Selection): string[] {
  const inner = el.html() ?? '';
  const wrapped = el.is('tr')
    ? `<main><table><tbody><tr>${inner}</tr></tbody></table></main>`
    : el.is('table')
      ? `<main><table>${inner}</table></main>`
      : el.is('tbody, thead, tfoot')
        ? `<main><table><tbody>${inner}</tbody></table></main>`
        : `<main><div>${inner}</div></main>`;
  return extractHtmlText(wrapped)
    .split('\n')
    .filter((line) => line !== '');
}

/** The page's main content root, matching `extractHtmlText` (main, role=main vs lone article, body). */
function mainContentRoot($: CheerioAPI): Selection {
  const main = $('main').first();
  if (main.length > 0) return main;
  const region = $('[role=main]').first();
  const articles = $('article');
  const article = articles.length === 1 ? articles.first() : null;
  const regionLen = region.length > 0 ? linesOf($, region).join('\n').length : -1;
  const articleLen = article !== null ? linesOf($, article).join('\n').length : -1;
  if (regionLen >= 0 && (articleLen < 0 || regionLen >= articleLen)) return region;
  if (article !== null) return article;
  const body = $('body').first();
  return body.length > 0 ? body : $.root();
}

/** Direct table cells not removed by `extractHtmlText` (`[aria-hidden="true"]` is stripped before joining). */
function visibleRowCells($: CheerioAPI, row: Selection): Selection {
  return row.children('td, th').filter((_, el) => !$(el).is('[aria-hidden="true"]'));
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
  readonly unparsedTerm?: true;
};

type Outcome = { readonly member: BodyMember } | { readonly skip: MemberSkip };

function finish(found: Found, keys: TextKeys): Outcome {
  const named = memberName(found.nameText);
  if (named === null) return { skip: 'unreadable_name' };
  const inlineMeta = splitInlineMeta(named.titles, { roleOfTitle, seatLabelOf });
  const titleParts: string[] = [];
  for (const part of [
    ...inlineMeta.titles,
    ...(found.titleText === null ? [] : [found.titleText]),
  ]) {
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
  const resolvedTerm = found.term ?? inlineMeta.term;
  const rawTermQuote =
    found.term !== null ? found.termQuote : inlineMeta.term !== null ? quote : null;
  const statedTerm = rawTermQuote === null ? null : words(rawTermQuote);
  const termQuote =
    resolvedTerm !== null &&
    statedTerm !== null &&
    !looksPersonal(statedTerm) &&
    isQuoteGrounded(statedTerm, keys)
      ? statedTerm
      : null;
  const term = termQuote === null ? null : resolvedTerm;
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
      ...(found.unparsedTerm === true ? { unparsedTerm: true as const } : {}),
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
  const root = mainContentRoot($);
  const cards = root.is(spec.card) ? root : root.find(spec.card);
  cards.each((_, node) => {
    const card = $(node);
    if (card.parents(spec.card).length > 0) return;
    if (card.closest(ROSTER_EXCLUDED).length > 0) return;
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
    let titleLine = titleText === null ? -1 : lineIndex(lines, titleText);
    let named = titleLine === -1 ? null : span(lines, nameLine, titleLine);
    if (named === null && titleEl.length > 0) {
      const titleLines = linesOf($, titleEl)
        .map((l) => l.replace(/^titles?\s*:\s*/i, '').trim())
        .filter(Boolean);
      const lastPart = titleLines.at(-1);
      if (lastPart !== undefined) {
        titleLine = lineIndex(lines, lastPart);
        named = titleLine === -1 ? null : span(lines, nameLine, titleLine);
      }
    }
    // A title the card's text does not show, or one a contact line separates from the name, is
    // not read: the quote must state it.
    let quote = named ?? lines[nameLine] ?? '';
    let seatText: string | null = null;
    if (named !== null && seatLabelOf(titleText) === null && seatLabelOf(nameText) === null) {
      for (const [index, line] of lines.entries()) {
        if (index === nameLine || index === titleLine || looksPersonal(line)) continue;
        if (termFromText(line) !== null || STAFF.test(line)) continue;
        const candidateSeat = seatLabelOf(line);
        if (candidateSeat === null) continue;
        const expanded = span(
          lines,
          Math.min(nameLine, titleLine === -1 ? nameLine : titleLine, index),
          Math.max(nameLine, titleLine === -1 ? nameLine : titleLine, index),
        );
        if (expanded !== null && expanded.length <= 240) {
          seatText = line;
          quote = expanded;
          break;
        }
      }
    }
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
      seatText,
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

type Column =
  'name' | 'first_name' | 'last_name' | 'title' | 'seat' | 'start' | 'end' | 'term' | 'contact';

const HEADER_RULES: readonly (readonly [Column, RegExp])[] = [
  [
    'first_name',
    /^(?:(?:member|official|legislator|commissioner|council\s?(?:member|man|woman|person|lor|or)|councilmember|trustee|supervisor|director|alder(?:man|woman|person)|select(?:man|woman|person)|representative)\s+)?(?:first|given)(?:\s+name)?$/i,
  ],
  [
    'last_name',
    /^(?:(?:member|official|legislator|commissioner|council\s?(?:member|man|woman|person|lor|or)|councilmember|trustee|supervisor|director|alder(?:man|woman|person)|select(?:man|woman|person)|representative)\s+)?(?:last|family|sur)(?:\s+name)?$/i,
  ],
  [
    'name',
    /^(?:(?:(?:person|full|board\s+member|member|commissioner|council\s?(?:member|man|woman|person|lor|or)|councilmember|trustee|supervisor|director|alder(?:man|woman|person)|select(?:man|woman|person)|official|elected\s+official|representative)\s+)?name|(?:(?:school\s+)?board|council|commission|elected)?\s*(?:members?|officials?)|council\s?(?:member|man|woman|person|lor|or)s?|councilmembers?|commissioners?|trustees?|directors?|supervisors?)\s*(?:(?:&|and|\/)\s*(?:e-?mail|contact|phone)|\((?:e-?mail|contact|click\s+to\s+e-?mail)\))$/i,
  ],
  ['contact', /phone|e-?mail|fax|address|contact|web\s?site|social/i],
  [
    'name',
    /^(?:(?:person|full|board\s+member|member|commissioner|council\s?(?:member|man|woman|person|lor|or)|councilmember|trustee|supervisor|director|alder(?:man|woman|person)|select(?:man|woman|person)|official|elected\s+official|representative|legislator|judge|justice|magistrate)\s+)?name$|^(?:(?:school\s+)?board|council|commission|elected)?\s*(?:members?|officials?)$|^board\s+of\s+directors$|^(?:incumbents?|council\s?(?:member|man|woman|person|lor|or)s?|councilmembers?|commissioners?|trustees?|directors?|supervisors?|alder(?:man|woman|person)s?|alderm[ae]n|select(?:man|woman|person)s?|selectm[ae]n|selectwom[ae]n|select\s?board(?:\s+members?)?|legislators?|representatives?|judges?|justices?|magistrates?|mayor\s*(?:\/|&|and)\s*council(?:\s*members?)?)$/i,
  ],
  [
    'title',
    /^(?:(?:job|official|member|board|council|commission|trustee|supervisor|seat|district|director|officer)\s+)?(?:titles?|positions?|offices?|roles?)$|^(?:(?:board|district)\s+)?officers?$|^(?:office\s+(?:held|title)|elected\s+office|position\s+held|(?:office|title|position|role|seat|district|ward|place|precinct)\s*\/\s*(?:title|district|ward|seat|position|role|office|place|precinct))$/i,
  ],
  [
    'seat',
    /^(?:representing|represents|(?:(?:trustee|board|council|commission(?:er)?|supervisor(?:ial)?|school\s+board|electoral|voting)\s+)?(?:district|dist\.?|ward|precinct|pct\.?|zone|area|seat|division|subdistrict|post|place|region|group)(?:\s*(?:represented|no\.?|#|number))?|position\s*(?:represented|no\.?|#|number)|(?:district|ward|precinct|zone|area|seat|division|place|region|group)\s*\/\s*(?:district|ward|precinct|zone|area|seat|division|place|region|group))$/i,
  ],
  [
    'start',
    /^(?:start(?:\s+date)?|start\s+of\s+term|term\s+(?:start(?:ed|s)?|begins?|began)(?:\s+date)?|took\s+office|assumed\s+office|in\s+office\s+since|serving\s+since|(?:date\s+)?sworn\s+in(?:\s+on)?|date\s+appointed|appointed(?:\s+on)?|(?:(?:first|date)\s+)?elected(?:\s+on)?)$/i,
  ],
  [
    'end',
    /^(?:end(?:\s+date)?|end\s+of\s+term|(?:current\s+)?term\s+(?:ends?|ending|expires?|expiration|expiring|exp\.?)(?:\s+date)?|expires?(?:\s+on)?|expiration(?:\s+date)?|term\s+end\s+date)$/i,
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

const EXPLICIT_MEMBER_COLUMN_HEADER =
  /^(?:(?:school\s+)?board\s+members?|board\s+of\s+directors|council[- ]?(?:members?|m[ae]n|wom[ae]n|persons?|lors?|ors?)|councilmembers?|alder(?:m[ae]n|wom[ae]n|persons?)|commissioners?|supervisors?|trustees?|directors?|select(?:m[ae]n|wom[ae]n|persons?)|select\s?board(?:\s+members?)?|legislators?|freeholders?|judges?|justices?|magistrates?|elected\s+officials?|committee(?:m[ae]n|wom[ae]n|persons?)|mayor\s*(?:\/|&|and)\s*council(?:\s*members?)?)(?:\s+name)?$/i;
const SAFE_EXTRA_TABLE_HEADER =
  /^(?:photo|image|picture|headshot|portrait|bio(?:graphy)?|profile|more\s+info(?:rmation)?|party|political\s+party|affiliation|committee(?:s)?|assignment(?:s)?|court|branch|county|municipality|city|town|notes?)$/i;

function headerOf(
  $: CheerioAPI,
  table: Selection,
  allRows: Selection,
): { cells: string[]; row: Selection; index: number; fromTh: boolean } | null {
  const rowsArr = allRows.toArray();
  // First pass: standard <th>-only header row in the first 3 rows.
  for (let i = 0; i < Math.min(3, rowsArr.length); i += 1) {
    const row = $(rowsArr[i]);
    const visible = visibleRowCells($, row);
    const ths = visible.filter('th');
    if (ths.length >= 2 && ths.length === visible.length) {
      return { cells: ths.toArray().map((th) => oneLine($, $(th))), row, index: i, fromTh: true };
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
    const cellEls = visibleRowCells($, row);
    if (cellEls.length < 2) continue;
    const cells = cellEls.toArray().map((el) => oneLine($, $(el)));
    if (cells.some((c) => looksPersonal(c))) continue;
    const cols = headerColumns(cells);
    const hasNameCols = cols.has('name') || (cols.has('first_name') && cols.has('last_name'));
    const nonNameCount =
      cols.size -
      (cols.has('name') ? 1 : 0) -
      (cols.has('first_name') ? 1 : 0) -
      (cols.has('last_name') ? 1 : 0);
    if (hasNameCols && nonNameCount >= 1) {
      return { cells, row, index: idx, fromTh: false };
    }
  }
  return null;
}

function directoryCardDeps(): DirectoryCardDeps {
  return {
    memberName,
    joinSplitNameBoxes,
    roleOfTitle,
    seatLabelOf,
    seatKey,
    linesOf,
    oneLine,
    mainContentRoot,
    memberPageOf,
    atLargeLabel: AT_LARGE_LABEL,
  };
}

const ACTION_WORD_NAME_PREFIX_RE = /^(?:send\s+(?:an?\s+)?e-?mail\s+to|e-?mail|contact)\s+/iu;
const ACTION_WORD_NAME_SUFFIX_RE = /\s*(?:[-–—|:]\s*)?(?:e-?mail(?:\s+me)?|contact(?:\s+me)?)$/iu;

function stripNameActionWords(raw: string): { readonly text: string; readonly stripped: boolean } {
  const clean = words(raw);
  const next = words(
    clean.replace(ACTION_WORD_NAME_PREFIX_RE, '').replace(ACTION_WORD_NAME_SUFFIX_RE, ''),
  );
  if (next === '' || next === clean) return { text: clean, stripped: false };
  return { text: next, stripped: true };
}

const COMMITTEE_TABLE_HEADING_RE =
  /(?:^|\b)(?:standing\s+|board\s+|council\s+)?(?:sub)?committees?(?:\s+(?:assignments?|roster|members?|list))?$/iu;

function isPrecededByCommitteeHeading($: CheerioAPI, table: Selection): boolean {
  const caption = words(table.children('caption').first().text());
  if (
    caption !== '' &&
    !/\b(?:township|school)\s+committee\b/iu.test(caption) &&
    !/\bcouncil\s+members\s+and\s+committees\b/iu.test(caption) &&
    COMMITTEE_TABLE_HEADING_RE.test(caption)
  ) {
    return true;
  }
  let prev = table.prev();
  for (let steps = 0; steps < 2 && prev.length === 1; steps += 1) {
    if (prev.is('h1,h2,h3,h4,h5,h6,p')) {
      const text = words(prev.text());
      if (
        text !== '' &&
        text.length <= 80 &&
        !/\b(?:township|school)\s+committee\b/iu.test(text) &&
        !/\bcouncil\s+members\s+and\s+committees\b/iu.test(text) &&
        COMMITTEE_TABLE_HEADING_RE.test(text)
      ) {
        return true;
      }
      if (prev.is('h1,h2,h3,h4,h5,h6')) break;
    }
    prev = prev.prev();
  }
  return false;
}

function tableMembers($: CheerioAPI, pageUrl: string, keys: TextKeys): Found[] {
  const legistar = /(?:^|\.)legistar\.com$/i.test(new URL(pageUrl).hostname);
  const out: Found[] = [];
  const root = mainContentRoot($);
  root.find('table').each((_, node) => {
    const table = $(node);
    if (table.find('table').length > 0 || table.closest(ROSTER_EXCLUDED).length > 0) return;
    if (isPrecededByCommitteeHeading($, table)) return;
    const allRows = table.find('tr').filter((__, tr) => $(tr).closest('table').is(table));
    const header = headerOf($, table, allRows);
    if (header === null) return;
    const columns = headerColumns(header.cells);
    const contactColumns = new Set(
      header.cells.flatMap((text, index) => (columnOf(text) === 'contact' ? [index] : [])),
    );
    const firstNameColumn = columns.get('first_name');
    const lastNameColumn = columns.get('last_name');
    const hasSplitNameColumns =
      firstNameColumn !== undefined &&
      lastNameColumn !== undefined &&
      columns.get('name') === undefined;
    const nameColumn = columns.get('name') ?? (hasSplitNameColumns ? firstNameColumn : undefined);
    if (nameColumn === undefined) return;
    const extraNameColumn = hasSplitNameColumns ? lastNameColumn : undefined;
    const nonNameColumnsCount = columns.size - (hasSplitNameColumns ? 2 : 1);
    if (nonNameColumnsCount < 1) {
      const nameHeader = words(header.cells[nameColumn] ?? '').replace(/[:*]+$/, '');
      const singleRoleTable =
        header.fromTh &&
        EXPLICIT_MEMBER_COLUMN_HEADER.test(nameHeader) &&
        contactColumns.size >= 1 &&
        header.cells.every((cell, index) => {
          if (index === nameColumn || index === extraNameColumn || contactColumns.has(index)) {
            return true;
          }
          const cleaned = words(cell).replace(/[:*]+$/, '');
          return cleaned === '' || SAFE_EXTRA_TABLE_HEADER.test(cleaned);
        });
      if (!singleRoleTable) return;
    }
    const rows = allRows.filter((index, tr) => {
      if (index === header.index) return false;
      if (header.index <= 2 && index < header.index) return false;
      if ($(tr).closest(ROSTER_EXCLUDED).length > 0) return false;
      return visibleRowCells($, $(tr)).filter('td').length > 0;
    });
    rows.each((__, tr) => {
      const cellEls = visibleRowCells($, $(tr))
        .toArray()
        .map((el) => $(el));
      if (cellEls.length === 1 && cellEls[0]?.attr('colspan') !== undefined) return;
      const cells = cellEls.map((el) => oneLine($, el));
      const rawNameCell =
        extraNameColumn !== undefined
          ? words(`${cells[nameColumn] ?? ''} ${cells[extraNameColumn] ?? ''}`)
          : (cells[nameColumn] ?? '');
      if (
        rawNameCell === '' ||
        /^[-–—.*•]+$|^n\/?a$|^none$|^tbd$|^to\s+be\s+(?:determined|announced|filled)$|^(?:seat\s+)?(?:vacant|vacancy|open(?:\s+seat)?|unfilled)$/i.test(
          rawNameCell,
        )
      ) {
        return;
      }
      let nameText = rawNameCell;
      let strippedActionWord = false;
      if (memberName(nameText) === null) {
        const cleanedAction = stripNameActionWords(nameText);
        if (cleanedAction.stripped && memberName(cleanedAction.text) !== null) {
          nameText = cleanedAction.text;
          strippedActionWord = true;
        }
      }
      let joinedNextNameCol: number | null = extraNameColumn ?? null;
      if (
        extraNameColumn === undefined &&
        memberName(nameText) === null &&
        nameColumn + 1 < cells.length &&
        !contactColumns.has(nameColumn + 1)
      ) {
        const joined = joinSplitNameBoxes(rawNameCell, cells[nameColumn + 1] ?? '');
        if (joined !== null) {
          nameText = joined;
          joinedNextNameCol = nameColumn + 1;
        }
      }
      let cellExtraTitle: string | null = null;
      let cellExtraTerm: WrittenTerm | null = null;
      if (memberName(nameText) === null && !looksPersonal(rawNameCell)) {
        const nameEl = cellEls[nameColumn];
        const cellLines = nameEl === undefined ? [] : linesOf($, nameEl).map(words).filter(Boolean);
        if (cellLines.length >= 2 && !cellLines.some((line) => looksPersonal(line))) {
          if (memberName(cellLines[0] ?? '') !== null) {
            nameText = cellLines[0] ?? rawNameCell;
            for (const line of cellLines.slice(1)) {
              if (cellExtraTerm === null) {
                const parsedTerm = termFromText(line);
                if (parsedTerm !== null) {
                  cellExtraTerm = parsedTerm;
                  continue;
                }
              }
              if (cellExtraTitle === null && isTitleOrSeatPiece(line)) {
                cellExtraTitle = line;
              }
            }
          } else if (
            isTitleOrSeatPiece(cellLines[0] ?? '') &&
            memberName(cellLines[1] ?? '') !== null
          ) {
            cellExtraTitle = cellLines[0] ?? null;
            nameText = cellLines[1] ?? rawNameCell;
            for (const line of cellLines.slice(2)) {
              const parsedTerm = termFromText(line);
              if (parsedTerm !== null) {
                cellExtraTerm = parsedTerm;
                break;
              }
            }
          }
        }
      }
      const contact = new Set(contactColumns);
      cells.forEach((text, index) => {
        if (looksPersonal(text)) contact.add(index);
      });
      const indexOf = (column: Column): number | null => {
        const index = columns.get(column);
        return index === undefined || (cells[index] ?? '') === '' ? null : index;
      };
      const identity = [joinedNextNameCol, indexOf('title'), indexOf('seat')].filter(
        (i): i is number => i !== null,
      );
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
      const rawTitleCell =
        titleIndex !== null && member.kept.has(titleIndex) ? (cells[titleIndex] ?? null) : null;
      const cleanTitleCell =
        rawTitleCell !== null && !/^(?:[-–—]+|n\/?a|none)$/i.test(rawTitleCell)
          ? rawTitleCell
          : null;
      const seatIsStaff =
        seatCell !== null && seatLabelOf(seatCell) === null && STAFF.test(seatCell);
      const seatIsTitle =
        seatCell !== null && seatLabelOf(seatCell) === null && roleOfTitle(seatCell, null) !== null;
      const seatHeaderKind = words(seatHeader)
        .replace(/\s*(?:represented|no\.?|#|number)$/i, '')
        .replace(/\bdist\.?$/i, 'District')
        .replace(/\bpct\.?$/i, 'Precinct')
        .replace(/\bpos\.?$/i, 'Position');
      const seatValue = (() => {
        if (seatCell === null || seatIsTitle) return null;
        if (seatLabelOf(seatCell) !== null) return seatCell;
        const cleanSeatId = seatCell.replace(/^(?:no\.?|#)\s*/i, '').trim();
        const ordinal = ORDINAL_NUMBERS[cleanSeatId.toLowerCase()];
        if (ordinal !== undefined) return `${seatHeaderKind} ${ordinal}`;
        return seatId(cleanSeatId) !== null ? `${seatHeaderKind} ${cleanSeatId}` : seatCell;
      })();
      const rowParsedTerm = termKept.length === 0 ? null : rowTerm(cells, columns);
      const term = rowParsedTerm ?? cellExtraTerm;
      out.push({
        family: legistar ? 'legistar' : 'table',
        nameText,
        titleText:
          cleanTitleCell ??
          cellExtraTitle ??
          (seatIsStaff || seatIsTitle ? seatCell : null) ??
          headerTitle,
        // A seat cell holding only an identifier (`3`, `1st`, `One`) takes its kind from the header.
        seatText: seatValue,
        term,
        memberPage: strippedActionWord
          ? null
          : memberPageOf(cellEls[nameColumn] ?? $('nothing'), pageUrl),
        quote: member.quote,
        termQuote:
          rowParsedTerm !== null ? withTerm.quote : cellExtraTerm !== null ? member.quote : null,
      });
    });
  });
  if (out.length === 0 && !legistar) {
    return parseDrupalViewsTable($, pageUrl, keys, directoryCardDeps());
  }
  return out;
}

function isContactActionCell(cell: Selection, text: string): boolean {
  if (looksPersonal(text)) return true;
  if (/^(?:\(?\d{3}\)?[-.\s]?)?\d{3}[-.\s]\d{4}(?:\s*(?:ext\.?|x)\s*\d{1,5})?$/i.test(text)) {
    return true;
  }
  if (/^(?:e-?mail|contact|phone|call|website|bio|profile)(?:\s+.+)?$/i.test(text)) {
    if (cell.find('a[href^="mailto:"], a[href^="tel:"], a[href^="sms:"]').length > 0) return true;
    if (/^(?:e-?mail|contact|phone|call)$/i.test(text)) return true;
  }
  return false;
}

const CIVICPLUS_EID_HREF = /directory\.aspx\?(?:[^#]*&)?eid=\d+/i;

function findCivicPlusEidLinks($: CheerioAPI, container: Selection): Selection {
  return container
    .find('a[href*="directory.aspx" i]')
    .filter((_, el) => CIVICPLUS_EID_HREF.test($(el).attr('href') ?? ''));
}

/** CivicPlus directory rows (and non-table EID item cards): a link to `Directory.aspx?...EID=` with an adjacent plain title. */
function civicplusDirectoryMembers($: CheerioAPI, pageUrl: string): Found[] {
  const out: Found[] = [];
  const root = mainContentRoot($);
  root.find('tr').each((_, tr) => {
    const row = $(tr);
    if (row.closest(ROSTER_EXCLUDED).length > 0 || row.find('table').length > 0) return;
    const cellEls = visibleRowCells($, row)
      .toArray()
      .map((el) => $(el));
    const nameColumn = cellEls.findIndex((cell) => findCivicPlusEidLinks($, cell).length > 0);
    if (nameColumn === -1) return;
    const cells = cellEls.map((el) => oneLine($, el));
    let titleColumn = cells.findIndex(
      (text, index) =>
        index > nameColumn &&
        text !== '' &&
        !isContactActionCell(cellEls[index] ?? $('nothing'), text),
    );
    let from = nameColumn;
    let to = nameColumn;
    if (titleColumn !== -1) {
      const contactBetween = cells
        .slice(nameColumn + 1, titleColumn)
        .some((text) => text !== '' && looksPersonal(text));
      if (!contactBetween) {
        to = titleColumn;
      } else {
        titleColumn = -1;
      }
    }
    if (titleColumn === -1 && nameColumn > 0) {
      const prevIndex = nameColumn - 1;
      const prevText = cells[prevIndex] ?? '';
      if (prevText !== '' && !isContactActionCell(cellEls[prevIndex] ?? $('nothing'), prevText)) {
        titleColumn = prevIndex;
        from = prevIndex;
      }
    }
    let nameText = cells[nameColumn] ?? '';
    let resolvedTitle: string | null = titleColumn === -1 ? null : (cells[titleColumn] ?? null);
    let seatText: string | null = null;
    let cellTitle: string | null = null;
    let cellTerm: WrittenTerm | null = null;
    // Handle reversed CivicPlus directory rows where the EID link wraps the role/seat and the
    // adjacent plain cell holds the person's name.
    if (
      resolvedTitle !== null &&
      memberName(nameText) === null &&
      isTitleOrSeatPiece(nameText) &&
      memberName(resolvedTitle) !== null
    ) {
      const swappedName = resolvedTitle;
      resolvedTitle = nameText;
      nameText = swappedName;
    } else if (!looksPersonal(nameText) && cellEls[nameColumn] !== undefined) {
      const cellLines = linesOf($, cellEls[nameColumn]).map(words).filter(Boolean);
      if (cellLines.length >= 2 && !cellLines.some((line) => looksPersonal(line))) {
        if (memberName(cellLines[0] ?? '') !== null) {
          nameText = cellLines[0] ?? nameText;
          for (const line of cellLines.slice(1)) {
            if (cellTerm === null) {
              const parsedTerm = termFromText(line);
              if (parsedTerm !== null) {
                cellTerm = parsedTerm;
                continue;
              }
            }
            if (cellTitle === null && isTitleOrSeatPiece(line)) {
              cellTitle = line;
            }
          }
          if (cellTitle === null && titleColumn === -1) {
            const fallbackTitle = cellLines[1] ?? null;
            if (fallbackTitle !== null && termFromText(fallbackTitle) === null) {
              cellTitle = fallbackTitle;
            }
          }
        } else if (
          isTitleOrSeatPiece(cellLines[0] ?? '') &&
          memberName(cellLines[1] ?? '') !== null
        ) {
          cellTitle = cellLines[0] ?? null;
          nameText = cellLines[1] ?? nameText;
          for (const line of cellLines.slice(2)) {
            const parsedTerm = termFromText(line);
            if (parsedTerm !== null) {
              cellTerm = parsedTerm;
              break;
            }
          }
        }
      }
    }
    // Check an immediately adjacent non-contact column for an extra seat or term cell.
    let termTo = to;
    for (let extraIdx = to + 1; extraIdx < cells.length; extraIdx += 1) {
      const extraText = cells[extraIdx] ?? '';
      if (extraText === '') continue;
      if (isContactActionCell(cellEls[extraIdx] ?? $('nothing'), extraText)) break;
      if (
        seatText === null &&
        seatLabelOf(resolvedTitle ?? cellTitle) === null &&
        seatLabelOf(extraText) !== null &&
        !STAFF.test(extraText)
      ) {
        seatText = extraText;
        to = extraIdx;
        termTo = Math.max(termTo, extraIdx);
        continue;
      }
      if (cellTerm === null) {
        const parsedTerm = termFromText(extraText);
        if (parsedTerm !== null) {
          cellTerm = parsedTerm;
          termTo = extraIdx;
          break;
        }
      }
      break;
    }
    const quote = cells.slice(from, to + 1).join(' | ');
    const termQuote =
      cellTerm !== null ? cells.slice(from, Math.max(to, termTo) + 1).join(' | ') : null;
    out.push({
      family: 'civicplus_directory',
      nameText,
      titleText: resolvedTitle ?? cellTitle,
      seatText,
      term: cellTerm,
      memberPage: memberPageOf(
        findCivicPlusEidLinks($, cellEls[nameColumn] ?? $('nothing')).first(),
        pageUrl,
      ),
      quote,
      termQuote,
    });
  });
  if (out.length > 0) return out;
  // Non-table CivicPlus EID item cards (`.directory-item`, `.staff-member`, `.bio-card`, `li`, `div`, `article`).
  const seenItems = new Set<unknown>();
  findCivicPlusEidLinks($, root).each((_, a) => {
    const link = $(a);
    if (link.closest(ROSTER_EXCLUDED).length > 0) return;
    const nameText = oneLine($, link);
    if (nameText === '') return;
    const cleanName = words(nameText);
    const parsedLinkName = memberName(cleanName);
    const linkHasInlineRole =
      parsedLinkName !== null &&
      parsedLinkName.titles.length > 0 &&
      roleOfTitle(parsedLinkName.titles.join(', '), seatLabelOf(cleanName)) !== null;
    const container = link
      .parents('li,article,div')
      .filter((__, el) => findCivicPlusEidLinks($, $(el)).length === 1)
      .filter((__, el) => {
        const ls = linesOf($, $(el));
        return (
          (ls.length >= 2 && ls.length <= 10) ||
          (ls.length === 1 && (words(ls[0] ?? '').length > cleanName.length || linkHasInlineRole))
        );
      })
      .first();
    const rawNode = container.get(0);
    if (rawNode === undefined || seenItems.has(rawNode)) return;
    seenItems.add(rawNode);
    const lines = linesOf($, container);
    const nameLine = lineIndex(lines, nameText);
    if (nameLine === -1) return;
    const lineText = words(lines[nameLine] ?? '');
    if (lineText !== cleanName && !lineText.startsWith(`${cleanName} `)) return;
    const sameLineTail =
      lineText.length > cleanName.length ? lineText.slice(cleanName.length).trim() : '';
    const isSafeCardLine = (idx: number): boolean => {
      if (idx < 0 || idx >= lines.length || idx === nameLine) return false;
      const candidate = lines[idx] ?? '';
      if (looksPersonal(candidate) || /^(?:e-?mail|contact|phone)\b/i.test(candidate)) return false;
      return span(lines, nameLine, idx) !== null;
    };
    const nextLine = nameLine + 1 < lines.length ? nameLine + 1 : -1;
    const prevLine = nameLine - 1 >= 0 ? nameLine - 1 : -1;
    const next2Line = nameLine + 2 < lines.length ? nameLine + 2 : -1;
    const preferredOrder = [nextLine, prevLine, next2Line];
    let titleText: string | null = null;
    let quote = '';
    if (sameLineTail !== '' && !looksPersonal(sameLineTail) && isTitleOrSeatPiece(sameLineTail)) {
      titleText = sameLineTail;
      quote = lines[nameLine] ?? '';
    } else if (linkHasInlineRole && sameLineTail === '') {
      const seatIdx =
        seatLabelOf(cleanName) === null
          ? (preferredOrder.find(
              (idx) =>
                isSafeCardLine(idx) &&
                seatLabelOf(lines[idx] ?? '') !== null &&
                !STAFF.test(lines[idx] ?? ''),
            ) ?? -1)
          : -1;
      titleText = seatIdx !== -1 ? (lines[seatIdx] ?? null) : null;
      quote = seatIdx === -1 ? (lines[nameLine] ?? '') : (span(lines, nameLine, seatIdx) ?? '');
    } else {
      let candidateIdx =
        preferredOrder.find((idx) => isSafeCardLine(idx) && isTitleOrSeatPiece(lines[idx] ?? '')) ??
        -1;
      if (candidateIdx === -1) {
        candidateIdx = [nextLine, prevLine].find((idx) => isSafeCardLine(idx)) ?? -1;
      }
      titleText =
        candidateIdx !== -1
          ? (lines[candidateIdx] ?? null)
          : sameLineTail !== '' && !looksPersonal(sameLineTail)
            ? sameLineTail
            : null;
      quote =
        candidateIdx === -1 ? (lines[nameLine] ?? '') : (span(lines, nameLine, candidateIdx) ?? '');
    }
    if (quote === '') return;
    let term: WrittenTerm | null = null;
    let termQuote: string | null = null;
    for (const [index, line] of lines.entries()) {
      const found = termFromText(line);
      if (found === null) continue;
      term = found;
      termQuote = span(lines, nameLine, index) ?? line;
      break;
    }
    out.push({
      family: 'civicplus_directory',
      nameText,
      titleText,
      seatText: null,
      term,
      memberPage: memberPageOf(link, pageUrl),
      quote,
      termQuote,
    });
  });
  return out;
}

// ---------------------------------------------------------------------------------------------
// A governing body page with repeated, self-contained labels. Never join a name in one
// record to a title in the next, or infer membership from a bare link or a seat map.
const ROSTER_FAST_GATE =
  /(?:council|commissioner|supervisor|trustee|alder(?:m|person)|select(?:m[ae]n|wom[ae]n|persons?| ?board)|board of directors|borough assembly|assembly[- ]?member|township board|township committee|town board|village board|county board|governing body|(?:city|town|village|county) commission|commissioners'? court|fiscal court|police jury|legislat(?:or|ure)|freeholder|mayor|elected officials|judge|justice|(?:water|fire|metropolitan|special|sanitation|hospital|park) district)/u;
const COUNCIL_HEADING =
  /^(?:(?:current|meet (?:the|your|our)) )?(?:(?:(?:city|town|village|borough|township|county|parish) of )?(?:(?:[\p{Lu}][\p{L}'’-]+|&|and) ){1,5})?(?:(?:mayor|(?:village )?president|(?:town )?supervisor) (?:&|and|\/) )?(?:(?:(?:city|village|town|borough|township|county|common|municipal|metro(?:politan)?|parish|district) )?(?:council(?:members)?|board of (?:(?:county|township) )?(?:commissioners|supervisors|trustees|directors|alder(?:m[ae]n|persons?)|select(?:m[ae]n|persons?)|legislators|(?:chosen )?freeholders)|(?:county|city) commissioners|commissioners'? court|county supervisors|(?:town|village|township) trustees|board of mayor (?:&|and) alder(?:m[ae]n|persons?)|select ?board|township board|township committee|town board|village board|county board|governing body|borough assembly|elected officials)|(?:city|town|village|county) commission|fiscal court|(?:parish )?police jury|county legislature)(?: (?:&|and|\/) mayor)?(?: (?:members|roster|directory|bios|biographies|profiles|& bios|and bios))?(?: of (?:the )?(?:(?:city|town|village|borough|township|county|parish) of )?(?:[\p{Lu}][\p{L}'’-]+(?: [\p{Lu}][\p{L}'’-]+){0,3}))?:?$/iu;
const COUNCIL_HEADING_REJECT =
  /\b(?:youth|student|advisory|junior|shadow|planning|zoning|historic(?:al)?|ethics|appeals?|adjustment|redevelopment|chamber|foundation|nonprofit|association|friends|alumni|booster|pta|pto|museum|board\s+of\s+review)\b|\b(?:parks?(?:\s+(?:and|&)\s+recreation)?|library|arts?|housing|transit|airport|cemetery)\s+(?:advisory\s+)?(?:board|commission|committee|council|department|authority)\b/iu;
const ROSTER_SUBHEADING =
  /^(?:(?:current|meet (?:the|your|our)) )?(?:(?:city|village|town|borough|township|county|board|council) )?(?:members?|officials?|elected officials?|commissioners?|supervisors?|trustees?|directors?|alder(?:m[ae]n|persons?)|select(?:m[ae]n|persons?)|select ?board|roster|bios|biographies|mayor (?:&|and|\/) council(?: members)?):?$/iu;
const STOP_SECTION_HEADING =
  /\b(?:staff|employees?|offices?|departments?|(?<!township\s)(?<!school\s)committees?|subcommittees?|boards?|commissions?|board\s+of\s+review|advisory|task\s+force|panels?|youth|student|foundation|authority|agency|bureau|past|archives?|meetings?|agendas?|minutes|contact|news|events?|calendar|documents?|resources?|forms?|services?|faq|about|history|overview|policies|budget|ordinances?|resolutions?|related|links?)\b/iu;
const NON_TITLE_WORDS =
  /\b(?:information|details|maps?|links?|meetings?|agendas?|minutes|policies|polic\w+|news|events?|calendar|schedule|overview|about|contact|services?|resources?|documents?|forms?|reports?|projects?|updates?|notices?|boundaries|boundary|bio|biography|profile|directory|faq|budget|ordinances?|resolutions?|packets?|videos?|livestream|office of|department|(?<!township\s)(?<!school\s)committee|subcommittee|advisory)\b/iu;
const PLURAL_ROLE_HEADING =
  /^(?:(?:city|town|village|county|borough|township|board|council|school board|elected) )?(?:members|commissioners|supervisors|trustees|directors|council[- ]?(?:members|lors|ors|men|women|persons)|alder(?:men|women|persons)|select(?:men|women|persons)|officials|representatives|legislators)$/iu;
const ROSTER_EXCLUDED =
  'nav,header,footer,aside,[role=navigation],[hidden],[aria-hidden="true"],del,s';
const OTHER_ROSTER =
  /\b(?:former|past|previous|retired|candidates?|elections?|nominees?|vacanc(?:y|ies)|vacant|archives?|history|historical|applicants?|deceased|elect|alumni|foundation|booster(?:s|\s+club)?|non[- ]?profit|advisory|pta\b|pto\b)\b/iu;
const ROSTER_CAPTION_STOP =
  /\b(?:former|past|previous|retired|candidates?|nominees?|applicants?|deceased|alumni|historical|archive[ds]?|foundation|booster(?:s|\s+club)?|non[- ]?profit|advisory|pta\b|pto\b)\b/iu;
const NON_GOVERNING_PAGE_CONTEXT_RE =
  /\b(?:foundation|booster(?:s|\s+club)?|non[- ]?profit|advisory(?:\s+(?:board|committee|council))?|pta\b|pto\b|parent[- ]teacher\s+(?:association|organization))\b/iu;

function spacedElementText($: CheerioAPI, el: Selection): string {
  const clone = el.clone();
  clone.find('li, a, span, div, p, h1, h2, h3, h4, h5, h6').each((_, child) => {
    $(child).prepend(' ').append(' ');
  });
  return words(clone.text());
}

function hasNonGoverningPageOrNavContext($: CheerioAPI, pageUrl: string): boolean {
  try {
    const path = new URL(pageUrl).pathname;
    if (
      /\/(?:[a-z0-9_-]*foundation[a-z0-9_-]*|booster[a-z0-9_-]*|pta|pto|nonprofit)\b/iu.test(path)
    ) {
      return true;
    }
  } catch {
    // Ignore malformed URL.
  }
  const titleText = words($('title').first().text());
  if (NON_GOVERNING_PAGE_CONTEXT_RE.test(titleText)) return true;
  for (const el of $(
    'h1, .breadcrumb, .breadcrumbs, [itemtype*="BreadcrumbList"], nav [aria-current="page"], nav .active > a, nav .current-menu-item > a, header .page-title',
  ).toArray()) {
    const text = spacedElementText($, $(el));
    if (text !== '' && NON_GOVERNING_PAGE_CONTEXT_RE.test(text)) return true;
  }
  for (const el of $('[aria-label]').toArray()) {
    const aria = $(el).attr('aria-label') ?? '';
    if (!/breadcrumb/i.test(aria)) continue;
    const text = spacedElementText($, $(el));
    if (text !== '' && NON_GOVERNING_PAGE_CONTEXT_RE.test(text)) return true;
  }
  return false;
}

function isCouncilHeading(text: string): boolean {
  const clean = words(text)
    .replace(/^[-–—•·:\s]+/u, '')
    .trim();
  if (
    clean === '' ||
    OTHER_ROSTER.test(clean) ||
    STAFF.test(clean) ||
    COUNCIL_HEADING_REJECT.test(clean) ||
    /\b(?:19|20)\d{2}\b/u.test(clean)
  ) {
    return false;
  }
  if (COUNCIL_HEADING.test(clean)) return true;
  // Support site-suffixed headings (`City Council | City of Fixture`, `Board of Commissioners - Fixture County`).
  const segments = clean
    .split(/\s*(?:\||•|·|\s[-–—]\s)\s*/u)
    .map((s) => s.trim())
    .filter(Boolean);
  return segments.length > 1 && segments.some((seg) => COUNCIL_HEADING.test(seg));
}

function initialRosterScope($: CheerioAPI): ScopeState {
  const titleText = words($('title').first().text());
  if (
    titleText === '' ||
    OTHER_ROSTER.test(titleText) ||
    COUNCIL_HEADING_REJECT.test(titleText) ||
    /\b(?:19|20)\d{2}\b/u.test(titleText)
  ) {
    return { councilPage: false, councilLevel: 0, inRoster: false };
  }
  const segments = titleText
    .split(/\s*(?:\||•|·|\s[-–—]\s)\s*/u)
    .map((s) => s.trim())
    .filter(Boolean);
  const hasGoverningSegment = segments.some((seg) => COUNCIL_HEADING.test(seg) && !STAFF.test(seg));
  if (!hasGoverningSegment) {
    return { councilPage: false, councilLevel: 0, inRoster: false };
  }
  return { councilPage: true, councilLevel: 0, inRoster: true };
}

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
  /^((?:(?:council|commissioner|supervisor|trustee|alder(?:man|woman|person)) )?(?:(?:ward|district|place|position|seat|precinct|zone) [1-9]\d?|at[- ]large)|(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|1st|2nd|3rd|4th|5th|6th|7th|8th|9th|10th) (?:ward|district|precinct)(?: council(?:lor|or|man|woman|person|member)| commissioner| supervisor| alder(?:man|woman|person)| representative| member)?)(?:[:,] | [-–—] |\n)(.+)$/iu;
const LABEL_LAST =
  /^(.+?)(?: [-–—] |\n|(?<![-–—]) )((?:ward|district|place|position|seat|precinct|zone) [1-9]\d?|(?:member )?at[- ]large)$/iu;
const COUNCIL_TITLE =
  /^(mayor(?:\s+pro[- ]?tem(?:pore)?)?|vice[- ]?mayor|deputy[- ]?mayor|council\s+vice[- ]?president|council(?:man|woman|person|lor|or|[- ]?member)|alder(?:man|woman|person)|commissioner|supervisor|trustee|select(?:man|woman|person)|committeem(?:an|en)|committeewom(?:an|en)|committeeperson|(?:(?:city|town|village|municipal)\s+)?recorder(?:\s*[-/&]\s*treasurer|\s+and\s+treasurer))[ \n](.+)$/iu;
const TRAILING_COUNCIL_TITLE =
  /^(.+)[ \n]((?:at[- ]large )?(?:mayor(?:\s+pro[- ]?tem(?:pore)?)?|vice[- ]?mayor|deputy[- ]?mayor|council\s+vice[- ]?president|council(?:man|woman|person|lor|or|[- ]?member)|alder(?:man|woman|person)|commissioner|supervisor|trustee|select(?:man|woman|person)|committeem(?:an|en)|committeewom(?:an|en)|committeeperson|(?:(?:city|town|village|municipal)\s+)?recorder(?:\s*[-/&]\s*treasurer|\s+and\s+treasurer)))$/iu;

const PROSE_BIO_PLACEHOLDER_PATTERNS: readonly RegExp[] = [
  /^(?<role>(?:(?:ward\s+\d+|district\s+\d+|at[- ]large)\s+)?(?:vice[- ]?mayor|mayor|council\s+vice[- ]?president|council[- ]?(?:member|man|woman|person|lor|or)|councilmember|(?:town\s+|city\s+)?recorder(?:\s*[-/&]\s*treasurer|\s+and\s+treasurer)?)(?:\s*,?\s*(?:ward\s+\d+|district\s+\d+|at[- ]large))?)\s+(?<name>[A-Z][A-Za-z'.-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z'.-]+){1,3})(?:\s*[-–—:,]\s*|\s+)(?:bio(?:graphy)?\s+(?:coming\s+soon|to\s+be\s+added|pending|placeholder|unavailable)|more\s+info(?:rmation)?\s+coming\s+soon).*$/iu,
  /^(?:bio(?:graphy)?\s+for|more\s+info(?:rmation)?\s+(?:about|for|on))\s+(?<role>(?:(?:ward\s+\d+|district\s+\d+|at[- ]large)\s+)?(?:vice[- ]?mayor|mayor|council\s+vice[- ]?president|council[- ]?(?:member|man|woman|person|lor|or)|councilmember|(?:town\s+|city\s+)?recorder(?:\s*[-/&]\s*treasurer|\s+and\s+treasurer)?)(?:\s*,?\s*(?:ward\s+\d+|district\s+\d+|at[- ]large))?)\s+(?<name>[A-Z][A-Za-z'.-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z'.-]+){1,3})\b.*$/iu,
  /^(?<name>[A-Z][A-Za-z'.-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z'.-]+){1,3})\s+(?:is\s+(?:the\s+|a\s+|an\s+|our\s+)?|serves?\s+as\s+(?:the\s+|a\s+|our\s+)?)(?<role>(?:vice[- ]?mayor|mayor|council\s+vice[- ]?president|council[- ]?(?:member|man|woman|person|lor|or)|councilmember|(?:town\s+|city\s+)?recorder(?:\s*[-/&]\s*treasurer|\s+and\s+treasurer)?)(?:\s+(?:for\s+|of\s+)?(?:ward\s+\d+|district\s+\d+|at[- ]large)|\s*\((?:ward\s+\d+|district\s+\d+|at[- ]large)\))?)(?:\.|,|;|\s+[-–—]|\s+bio\b|$).*$/iu,
];

function extractProseBioPlaceholder(
  raw: string,
): { readonly name: string; readonly title: string; readonly quote: string } | null {
  if (/(?:\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}|\S+@\S+)/u.test(raw)) {
    return null;
  }
  const cleaned = stripWebsiteBuilderAddressSuffix(raw);
  if (
    cleaned === '' ||
    cleaned.length > 260 ||
    looksPersonal(cleaned) ||
    OTHER_ROSTER.test(cleaned)
  ) {
    return null;
  }
  for (const re of PROSE_BIO_PLACEHOLDER_PATTERNS) {
    const m = re.exec(cleaned);
    if (!m?.groups?.['name'] || !m.groups['role']) continue;
    const role = words(m.groups['role']);
    const parsed = memberName(m.groups['name']);
    if (
      parsed === null ||
      parsed.titles.length > 0 ||
      !singleCouncilName(parsed.name.full) ||
      roleOfTitle(role, seatLabelOf(role)) === null
    ) {
      continue;
    }
    // Use the exact matched span before bio-placeholder tail so it grounds directly in page text.
    const bioCut =
      /\s*(?:[-–—:,]\s*|\.\s+)(?:bio(?:graphy)?\s+(?:coming\s+soon|to\s+be\s+added|pending|placeholder|unavailable)|more\s+info(?:rmation)?\s+coming\s+soon).*$/iu;
    const groundedQuote = words(cleaned.replace(bioCut, ''));
    return {
      name: parsed.name.full,
      title: COMBINED_RECORDER_TREASURER.test(role) ? 'Recorder / Treasurer' : role,
      quote: groundedQuote !== '' && !looksPersonal(groundedQuote) ? groundedQuote : cleaned,
    };
  }
  return null;
}

const TRAILING_TERM_CLAUSE =
  /\s*(?:[-–—]\s*)?(?:(?:current\s+)?term(?:\s+of\s+office)?\s*(?:expires?|expiration(?:\s+date)?|exp\.?|ends?|ending)\s*:?\s*[^|\n]+)$/iu;

function stripInlineRosterSuffixes(raw: string): {
  readonly core: string;
  readonly extraTitles: readonly string[];
  readonly term: WrittenTerm | null;
} {
  let core = raw.trim();
  const extraTitles: string[] = [];
  let term: WrittenTerm | null = null;
  for (let i = 0; i < 3; i += 1) {
    const paren = /\s*\(([^()]{2,80})\)\s*$/u.exec(core);
    if (paren !== null) {
      const inner = words(paren[1] ?? '');
      const parsedTerm = termFromText(inner);
      if (
        parsedTerm !== null ||
        /^(?:appointed|elected|re-?elected)\b/iu.test(inner) ||
        /\bterm\s*(?:exp\.?|expires?|ends?)\b/iu.test(inner)
      ) {
        term ??= parsedTerm;
        core = core.slice(0, paren.index).trim();
        continue;
      }
      if (isRosterTitleOrSeat(inner)) {
        const before = core.slice(0, paren.index).trim();
        // Keep a single parenthetical role when it is the ONLY role on the line (`Jane Doe (District 2)`).
        if (before.includes(':') || before.includes(',') || /\s+[-–—]\s+/u.test(before)) {
          extraTitles.push(inner);
          core = before;
          continue;
        }
      }
    }
    const trailingTerm = TRAILING_TERM_CLAUSE.exec(core);
    if (trailingTerm !== null) {
      const clause = words(trailingTerm[0]);
      term ??= termFromText(clause);
      core = core
        .slice(0, trailingTerm.index)
        .replace(/[-–—,\s]+$/u, '')
        .trim();
      continue;
    }
    break;
  }
  return { core, extraTitles, term };
}

function councilLabel(
  text: string,
): { name: string; title: string; term: WrittenTerm | null } | null {
  if (
    text.length > 160 ||
    looksPersonal(text) ||
    STAFF.test(text) ||
    OTHER_ROSTER.test(text) ||
    /\bterm\s+ended\b/iu.test(text)
  )
    return null;
  // Support 2-line entries where line 2 is a term (`Jane Doe, Chair\nTerm Expires: 3/2029`)
  // or a seat label (`Jane Doe, Vice Chairman\nDistrict 3`).
  const rawLines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  let target = text;
  let lineTerm: WrittenTerm | null = null;
  let lineSeatTitle: string | null = null;
  if (rawLines.length === 2) {
    const secondLine = rawLines[1] ?? '';
    const parsedSecond = termFromText(secondLine);
    if (parsedSecond !== null && !isRosterTitleOrSeat(secondLine)) {
      target = rawLines[0] ?? '';
      lineTerm = parsedSecond;
    } else if (seatOfRosterTitle(secondLine) !== null && isRosterTitleOrSeat(secondLine)) {
      const firstLine = rawLines[0] ?? '';
      if (firstLine.includes(',') || firstLine.includes(':') || /\s+[-–—]\s+/u.test(firstLine)) {
        target = firstLine;
        lineSeatTitle = secondLine;
      }
    }
  }
  const stripped = stripInlineRosterSuffixes(target);
  const work = stripped.core;
  const term = lineTerm ?? stripped.term;
  const joinTitle = (base: string): string => {
    const parts = [
      base,
      ...stripped.extraTitles,
      ...(lineSeatTitle !== null ? [lineSeatTitle] : []),
    ];
    return parts.join(', ');
  };

  const first = LABEL_FIRST.exec(work) ?? COUNCIL_TITLE.exec(work);
  const last = LABEL_LAST.exec(work) ?? TRAILING_COUNCIL_TITLE.exec(work);
  const name = first?.[2] ?? last?.[1];
  const title = first?.[1] ?? last?.[2];
  if (name && title) {
    const parsed = memberName(name);
    if (parsed !== null && parsed.titles.length === 0 && singleCouncilName(parsed.name.full)) {
      return { name: parsed.name.full, title: joinTitle(title), term };
    }
  }
  // Delimited single-line or two-line roster entry (`Avery Quill, Mayor`,
  // `Avery Quill - Council Member, District 1`, `Mayor: Avery Quill`, `Avery Quill (District 2)`).
  const delimited =
    /^([^,:\n()|–—]+?)\s*(?:,\s+|\s+[-–—|]\s+|:\s+|\n)([^\n()]+)$|^([^,:\n()|–—]+?)\s+\(([^()]+)\)$/u.exec(
      work,
    );
  if (delimited !== null) {
    const left = words(delimited[1] ?? delimited[3] ?? '');
    const right = words(delimited[2] ?? delimited[4] ?? '');
    if (left !== '' && right !== '') {
      const leftPerson = parseRosterPersonName(left);
      if (
        leftPerson !== null &&
        leftPerson.extraTitles.length === 0 &&
        isRosterTitleOrSeat(right)
      ) {
        return { name: leftPerson.name, title: joinTitle(right), term };
      }
      const rightPerson = parseRosterPersonName(right);
      if (
        delimited[3] === undefined &&
        rightPerson !== null &&
        rightPerson.extraTitles.length === 0 &&
        isRosterTitleOrSeat(left)
      ) {
        return { name: rightPerson.name, title: joinTitle(left), term };
      }
    }
  }
  return null;
}

const SINGLE_NAME_TOKEN = String.raw`(?:\p{Lu}\.?(?:\p{Lu}\.)?|[\p{Lu}][\p{L}'’-]+|["“‘'][\p{L}'’-]+["”’']|\([\p{L}'’-]+\)|${SURNAME_PARTICLES}|(?:d|l)['’][\p{Lu}][\p{L}'’-]+)`;
const SINGLE_SURNAME = String.raw`(?:(?:${SURNAME_PARTICLES}|(?:d|l)['’])[\s']?)*\p{Lu}[\p{L}'’-]+`;
const SINGLE_COUNCIL_NAME = new RegExp(
  String.raw`^(?:\p{Lu}\.(?:\p{Lu}\.)?|\p{Lu}[\p{L}'’-]+)(?: ${SINGLE_NAME_TOKEN}){0,3} ${SINGLE_SURNAME}(?:,? (?:Jr\.?|Sr\.?|II|III|IV|V|VI))?$`,
  'u',
);

function singleCouncilName(name: string): boolean {
  if (MEMBER_WORDS.test(name) || OFFICER_WORDS.test(name) || seatLabelOf(name) !== null)
    return false;
  // Do not let a trailing role, two people or an abbreviated surname become a name.
  const normalised = normaliseNickQuotes(name);
  const parsed = memberName(normalised);
  if (
    !SINGLE_COUNCIL_NAME.test(normalised) ||
    /\b(?:maps?|links?|information|details|read|more|vacated|and|mayor|ward|district|seat|term|city|village|town|vacancy|phone|fax|public|records|pdf|open|vacant|address|website|staff|number)\b/iu.test(
      normalised,
    ) ||
    parsed === null ||
    parsed.name.full.replace(/,/g, '') !== normalised.replace(/,/g, '')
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

function titledCouncil(
  $: CheerioAPI,
  pageUrl: string,
  keys: TextKeys,
): { readonly matched: boolean; readonly members: Found[] } {
  const root = mainContentRoot($);
  const excluded = 'nav,header,footer,aside,[role=navigation],[hidden],[aria-hidden="true"],del,s';
  const heading = root.find('h1').filter((_, h) => !$(h).closest(excluded).length);
  if (
    heading.length !== 1 ||
    !isCouncilHeading(words(heading.text())) ||
    !heading[0]?.sourceCodeLocation?.endTag ||
    !isQuoteGrounded(words(heading.text()), keys)
  )
    return { matched: false, members: [] };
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
    return { matched: false, members: [] };
  const list = sections.next();
  if (!list.is('ol,ul') || list.closest(excluded).length) return { matched: false, members: [] };
  const rawItems = list.children('li').toArray();
  const isTitledMemberList = rawItems.some((el) => {
    const firstLine = linesOf($, $(el)).map(words).filter(Boolean)[0] ?? '';
    return TITLED_COUNCIL_MEMBER.test(firstLine) && seatLabelOf(firstLine) !== null;
  });
  if (!isTitledMemberList) return { matched: false, members: [] };
  // A dated section or an archived list is not a current directory.
  if (
    root
      .find('h2,h3,h4')
      .toArray()
      .some((el) => /\b(?:19|20)\d{2}\b/u.test(words($(el).text())))
  )
    return { matched: true, members: [] };
  if (
    !list[0]?.sourceCodeLocation?.endTag ||
    list
      .parents('main,section,article,ul,ol')
      .toArray()
      .some((el) => !el.sourceCodeLocation?.endTag) ||
    list.find(excluded).length ||
    list.find('li li').length
  )
    return { matched: true, members: [] };
  const names = new Set<string>();
  const seats = new Map<string, number>();
  const out: Found[] = [];
  let mayors = 0;
  for (const el of rawItems) {
    if (!el.sourceCodeLocation?.endTag) return { matched: true, members: [] };
    const row = $(el);
    const lines = linesOf($, row).map(words).filter(Boolean);
    const quote = lines[0] ?? '';
    if (quote.length > 120 || OTHER_ROSTER.test(quote) || STAFF.test(quote) || looksPersonal(quote))
      return { matched: true, members: [] };
    const match = TITLED_COUNCIL_MEMBER.exec(quote);
    const name = match?.[1],
      title = match?.[2];
    if (!name || !title || !isQuoteGrounded(quote, keys) || names.has(name.toLowerCase()))
      return { matched: true, members: [] };
    // Reuse the strict single-name guard for both the mayor and council members.
    if (!singleCouncilName(name)) return { matched: true, members: [] };
    names.add(name.toLowerCase());
    const seat = seatLabelOf(title);
    if (MAYOR.test(title)) mayors++;
    else if (seat) {
      const key = seatKey(seat);
      if (!key) return { matched: true, members: [] };
      seats.set(key, (seats.get(key) ?? 0) + 1);
    } else return { matched: true, members: [] };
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
    return { matched: true, members: [] };
  return {
    matched: true,
    members: out.filter((r) => r.seatText === null || seats.get(seatKey(r.seatText) ?? '') === 1),
  };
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
  const text = stripTrailingCredentials(words(raw));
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
  thirdLine: string | null,
  firstEl: Selection,
  secondEl: Selection,
  pageUrl: string,
  keys: TextKeys,
  fourthLine: string | null = null,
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

  let quote = words(`${firstText} ${secondText}`);
  if (quote.length > 180 || looksPersonal(quote) || !isQuoteGrounded(quote, keys)) return false;

  let seat = seatOfRosterTitle(cleanTitle);
  if (seat === null) {
    for (const extra of person.extraTitles) {
      seat = seatOfRosterTitle(extra);
      if (seat !== null) break;
    }
  }
  let termLine = thirdLine;
  if (
    seat === null &&
    thirdLine !== null &&
    thirdLine.length <= 80 &&
    !looksPersonal(thirdLine) &&
    !STAFF.test(thirdLine) &&
    !OTHER_ROSTER.test(thirdLine) &&
    termFromText(thirdLine) === null
  ) {
    const extraSeat = seatOfRosterTitle(thirdLine);
    if (extraSeat !== null) {
      const extended = words(`${firstText} ${secondText} ${thirdLine}`);
      if (extended.length <= 180 && !looksPersonal(extended) && isQuoteGrounded(extended, keys)) {
        seat = extraSeat;
        quote = extended;
        termLine = fourthLine;
      }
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
      const candidate = words(`${quote} ${termLine}`);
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
  if (term === null) {
    const inlineTerm = termFromText(cleanTitle);
    if (inlineTerm !== null) {
      term = inlineTerm;
      termQuote = quote;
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
  if (isCouncilHeading(text)) {
    if (grounded) {
      if (level === 1 || !state.councilPage) state.councilPage = true;
      state.councilLevel = level;
      state.inRoster = true;
    } else if (level <= state.councilLevel) {
      state.inRoster = false;
    }
    return;
  }
  if (
    level <= state.councilLevel ||
    (level === 1 && state.councilLevel === 0 && !ROSTER_SUBHEADING.test(text))
  ) {
    state.inRoster = false;
    if (level === 1) state.councilPage = false;
  }
  if (
    state.councilPage &&
    ROSTER_SUBHEADING.test(text) &&
    !STAFF.test(text) &&
    !OTHER_ROSTER.test(text) &&
    !/\b(?:19|20)\d{2}\b/u.test(text) &&
    grounded
  ) {
    state.councilLevel = level;
    state.inRoster = true;
    return;
  }
  if (
    state.inRoster &&
    (STAFF.test(text) ||
      OTHER_ROSTER.test(text) ||
      /\b(?:19|20)\d{2}\b/u.test(text) ||
      STOP_SECTION_HEADING.test(text))
  ) {
    state.inRoster = false;
  }
}

function hasUnsafeRosterCaption($: CheerioAPI, el: Selection): boolean {
  const prev = el.prev();
  if (prev.length !== 1 || !prev.is('p,div,span')) return false;
  const text = words(prev.text());
  if (text === '' || text.length > 100) return false;
  if (/\b(?:agendas?|minutes|meetings?|videos?|packets?)\b/iu.test(text)) return false;
  return ROSTER_CAPTION_STOP.test(text);
}

/** Definition-list rosters (`<dl><dt>District 1</dt><dd>Name</dd></dl>` or vice versa). */
function definitionListRoster(
  $: CheerioAPI,
  root: Selection,
  pageUrl: string,
  keys: TextKeys,
): Found[] {
  const scope: ScopeState = initialRosterScope($);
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
      hasUnsafeRosterCaption($, el) ||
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
      const thirdLine = ddLines[1] ?? null;
      const fourthLine = ddLines[2] ?? null;
      tryAddPair($, acc, dtText, ddFirst, thirdLine, dt, firstDd, pageUrl, keys, fourthLine);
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
  const scope: ScopeState = initialRosterScope($);
  const byTag = new Map<string, RosterAccumulator>();
  const ALLOWED_NEXT = 'p,div,span,small,strong,em,h3,h4,h5,h6';
  const consumed = new Set<unknown>();

  for (const node of root.find('h1,h2,h3,h4,h5,h6').toArray()) {
    if (consumed.has(node)) continue;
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
      !isCouncilHeading(hText) &&
      !ROSTER_SUBHEADING.test(hText) &&
      h.find(ROSTER_EXCLUDED).length === 0 &&
      hasClosedMarkup(h)
    ) {
      let anchor: Selection = h;
      let next = anchor.next();
      for (
        let depth = 0;
        depth < 4 &&
        next.length === 0 &&
        anchor.parent().is('div,span,header,figure') &&
        oneLine($, anchor.parent()) === hText;
        depth += 1
      ) {
        anchor = anchor.parent();
        next = anchor.next();
      }
      for (
        let emptySkipped = 0;
        emptySkipped < 2 &&
        next.length === 1 &&
        oneLine($, next) === '' &&
        next.find('table,ul,ol,dl').length === 0;
        emptySkipped += 1
      ) {
        next = next.next();
      }
      const nextTag = next[0]?.tagName.toLowerCase() ?? '';
      const nextLevel = /^h[3-6]$/.test(nextTag) ? Number(nextTag.slice(1)) : 99;
      const nextHeadingAllowed =
        nextLevel > level ||
        (nextLevel === level &&
          next.parent().is(anchor.parent()) &&
          !isCouncilHeading(oneLine($, next)) &&
          !ROSTER_SUBHEADING.test(oneLine($, next)) &&
          !STOP_SECTION_HEADING.test(oneLine($, next)));
      if (
        next.length === 1 &&
        next.is(ALLOWED_NEXT) &&
        nextHeadingAllowed &&
        next.closest(ROSTER_EXCLUDED).length === 0 &&
        next.find(ROSTER_EXCLUDED).length === 0 &&
        next.find('table,ul,ol,dl').length === 0 &&
        hasClosedMarkup(next)
      ) {
        const nextLines = linesOf($, next).map(words).filter(Boolean);
        if (nextLines.length >= 1) {
          const valText = nextLines[0] ?? '';
          let thirdLine: string | null = nextLines[1] ?? null;
          let fourthLine: string | null = nextLines[2] ?? null;
          let afterNode: unknown = null;
          if (thirdLine === null || fourthLine === null) {
            const after = next.next();
            const afterTag = after[0]?.tagName.toLowerCase() ?? '';
            const afterIsHeading = /^h[3-6]$/.test(afterTag);
            const afterHeadingAllowed =
              !afterIsHeading ||
              (Number(afterTag.slice(1)) >= level &&
                !isCouncilHeading(oneLine($, after)) &&
                !ROSTER_SUBHEADING.test(oneLine($, after)));
            if (
              after.length === 1 &&
              after.is('p,div,span,small,h3,h4,h5,h6') &&
              afterHeadingAllowed &&
              after.closest(ROSTER_EXCLUDED).length === 0 &&
              after.find(ROSTER_EXCLUDED).length === 0 &&
              hasClosedMarkup(after)
            ) {
              const afterLines = linesOf($, after).map(words).filter(Boolean);
              if (thirdLine === null) {
                thirdLine = afterLines[0] ?? null;
                fourthLine = afterLines[1] ?? null;
                if (afterIsHeading) afterNode = after.get(0);
              } else {
                fourthLine = afterLines[0] ?? null;
                if (afterIsHeading) afterNode = after.get(0);
              }
            }
          }
          const acc = byTag.get(tag) ?? newRosterAccumulator();
          byTag.set(tag, acc);
          if (tryAddPair($, acc, hText, valText, thirdLine, h, next, pageUrl, keys, fourthLine)) {
            if (nextLevel === level) consumed.add(next.get(0));
            if (afterNode !== null) consumed.add(afterNode);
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
  const scope: ScopeState = initialRosterScope($);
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
    const thirdLine = lines[2] ?? null;
    const fourthLine = lines[3] ?? null;
    const fifthLine = lines[4] ?? null;
    const joinedFirstTwo = joinSplitNameBoxes(firstText, secondText);
    const joinedSecondThird = thirdLine !== null ? joinSplitNameBoxes(secondText, thirdLine) : null;
    if (
      (joinedFirstTwo !== null &&
        thirdLine !== null &&
        tryAddPair(
          $,
          acc,
          joinedFirstTwo,
          thirdLine,
          fourthLine,
          el,
          el,
          pageUrl,
          keys,
          fifthLine,
        )) ||
      (joinedSecondThird !== null &&
        tryAddPair(
          $,
          acc,
          firstText,
          joinedSecondThird,
          fourthLine,
          el,
          el,
          pageUrl,
          keys,
          fifthLine,
        )) ||
      tryAddPair($, acc, firstText, secondText, thirdLine, el, el, pageUrl, keys, fourthLine)
    ) {
      matched.add(node);
    }
  }

  return !acc.aborted && acc.out.length >= 2 ? acc.out : [];
}

/**
 * Repeated multi-line `<p>` or leaf `<li>` member blocks (`<p><strong>Jane Doe</strong><br>
 * Council Member, District 2<br>Term Expires: December 2028</p>`) under a governing-body heading.
 */
function multiLineBlockRoster(
  $: CheerioAPI,
  root: Selection,
  pageUrl: string,
  keys: TextKeys,
): Found[] {
  const scope: ScopeState = initialRosterScope($);
  const acc = newRosterAccumulator();

  for (const node of root.find('h1,h2,h3,h4,h5,h6,p,li').toArray()) {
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
      el.find(ROSTER_EXCLUDED).length > 0 ||
      el.find('table,ul,ol,dl,h1,h2,h3,h4,h5,h6,p,li').length > 0 ||
      !hasClosedMarkup(el)
    ) {
      continue;
    }
    if (tag === 'li' && hasUnsafeRosterCaption($, el.parent())) continue;
    const lines = linesOf($, el).map(words).filter(Boolean);
    if (lines.length < 2 || lines.length > 8) continue;
    if (lines.some((l) => /\bterm\s+ended\b/iu.test(l))) continue;
    const firstText = lines[0] ?? '';
    const secondText = lines[1] ?? '';
    const thirdLine = lines[2] ?? null;
    const fourthLine = lines[3] ?? null;
    const fifthLine = lines[4] ?? null;
    const joinedFirstTwo = joinSplitNameBoxes(firstText, secondText);
    const joinedSecondThird = thirdLine !== null ? joinSplitNameBoxes(secondText, thirdLine) : null;
    if (
      !(
        joinedFirstTwo !== null &&
        thirdLine !== null &&
        tryAddPair($, acc, joinedFirstTwo, thirdLine, fourthLine, el, el, pageUrl, keys, fifthLine)
      ) &&
      !(
        joinedSecondThird !== null &&
        tryAddPair(
          $,
          acc,
          firstText,
          joinedSecondThird,
          fourthLine,
          el,
          el,
          pageUrl,
          keys,
          fifthLine,
        )
      )
    ) {
      tryAddPair($, acc, firstText, secondText, thirdLine, el, el, pageUrl, keys, fourthLine);
    }
  }

  return !acc.aborted && acc.out.length >= 2 ? acc.out : [];
}

/**
 * Accordion `<details><summary>` rosters under a governing-body heading, where each `<summary>`
 * states a member's name and title/seat (`District 1 - Jane Doe`, `Mayor Jane Doe`,
 * `Jane Doe, Council Member - Ward 2`), or `<summary>` states the title/seat and the first body
 * line states the name.
 */
function detailsAccordionRoster(
  $: CheerioAPI,
  root: Selection,
  pageUrl: string,
  keys: TextKeys,
): Found[] {
  const scope: ScopeState = initialRosterScope($);
  const out: Found[] = [];
  const names = new Set<string>();
  const seats = new Set<string>();
  const pairAcc = newRosterAccumulator();

  for (const node of root.find('h1,h2,h3,h4,h5,h6,details').toArray()) {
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
      el.find('details').length > 0 ||
      el.find(ROSTER_EXCLUDED).length > 0 ||
      !hasClosedMarkup(el)
    ) {
      continue;
    }
    const summary = el.children('summary').first();
    if (summary.length !== 1 || !hasEndTag(summary)) continue;
    const summaryText = oneLine($, summary);
    if (
      summaryText === '' ||
      summaryText.length > 120 ||
      looksPersonal(summaryText) ||
      STAFF.test(summaryText) ||
      OTHER_ROSTER.test(summaryText)
    ) {
      continue;
    }
    // Case 1: self-contained `<summary>` with both name and title/seat.
    const named = memberName(summaryText);
    if (
      named !== null &&
      named.titles.length > 0 &&
      singleCouncilName(named.name.full) &&
      named.titles.every((t) => isRosterTitleOrSeat(t)) &&
      isQuoteGrounded(summaryText, keys)
    ) {
      const titleJoined = named.titles.join(', ');
      const seat = seatOfRosterTitle(titleJoined);
      const role = roleOfTitle(titleJoined, seat);
      if (role !== null) {
        const key = named.name.full.toLowerCase();
        if (names.has(key) || (seat !== null && seat !== AT_LARGE_LABEL && seats.has(seat))) {
          return [];
        }
        names.add(key);
        if (seat !== null && seat !== AT_LARGE_LABEL) seats.add(seat);
        out.push({
          family: 'council_roster',
          nameText: summaryText,
          titleText: null,
          seatText: seat,
          term: null,
          memberPage: nameLinkPage($, el, named.name.full, summaryText, pageUrl),
          quote: summaryText,
          termQuote: null,
        });
        continue;
      }
    }
    // Case 2: `<summary>` holds title/seat (or name) and the first body block holds the other.
    const bodyEl = el
      .children()
      .filter((__, child) => child.tagName.toLowerCase() !== 'summary')
      .first();
    if (bodyEl.length === 1 && hasEndTag(bodyEl)) {
      const bodyLines = linesOf($, bodyEl).map(words).filter(Boolean);
      const bodyFirst = bodyLines[0] ?? '';
      const termLine = bodyLines[1] ?? null;
      if (bodyFirst !== '') {
        tryAddPair($, pairAcc, summaryText, bodyFirst, termLine, summary, bodyEl, pageUrl, keys);
      }
    }
  }

  if (out.length >= 2) return out;
  return !pairAcc.aborted && pairAcc.out.length >= 2 ? pairAcc.out : [];
}

/**
 * Headerless 2-to-4 column member tables (`<tr><td>Mayor</td><td>Avery Quill</td></tr>` or
 * `<tr><td>Avery Quill</td><td>Council Member, District 1</td><td>Term: 2024-2028</td></tr>`)
 * under a governing-body heading, requiring consistent orientation and zero contact-crossed quotes.
 */
function headerlessTableRoster(
  $: CheerioAPI,
  root: Selection,
  pageUrl: string,
  keys: TextKeys,
): Found[] {
  const scope: ScopeState = initialRosterScope($);
  for (const node of root.find('h1,h2,h3,h4,h5,h6,table').toArray()) {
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
      el.find('table').length > 0 ||
      el.find(ROSTER_EXCLUDED).length > 0 ||
      hasUnsafeRosterCaption($, el) ||
      !hasClosedMarkup(el)
    ) {
      continue;
    }
    const allRows = el.find('tr').filter((__, tr) => $(tr).closest('table').is(el));
    if (headerOf($, el, allRows) !== null) continue;
    let orientation: RosterOrientation | null = null;
    const out: Found[] = [];
    const names = new Set<string>();
    const seats = new Set<string>();
    let aborted = false;

    for (const tr of allRows.toArray()) {
      const row = $(tr);
      if (row.closest(ROSTER_EXCLUDED).length > 0 || !hasEndTag(row)) continue;
      const cellEls = visibleRowCells($, row)
        .toArray()
        .map((c) => $(c));
      if (cellEls.length < 2 || cellEls.length > 5) continue;
      if (cellEls.length === 1 && cellEls[0]?.attr('colspan') !== undefined) continue;
      const cells = cellEls.map((c) => oneLine($, c));
      // Pick the first adjacent run of non-empty, non-contact cells matching name + title/seat
      // (checking 3-cell split first/last boxes before 2-cell pairs so split names never truncate).
      let matchedPair: {
        firstIdx: number;
        secondIdx: number;
        titleIdx: number;
        nameIdx: number;
        rawName: string;
        pairOrientation: RosterOrientation;
      } | null = null;
      for (let idx = 0; idx + 2 < cells.length; idx += 1) {
        const a = cells[idx] ?? '';
        const b = cells[idx + 1] ?? '';
        const c = cells[idx + 2] ?? '';
        if (
          a === '' ||
          b === '' ||
          c === '' ||
          looksPersonal(a) ||
          looksPersonal(b) ||
          looksPersonal(c)
        ) {
          continue;
        }
        const bcJoined = joinSplitNameBoxes(b, c);
        if (
          isRosterTitleOrSeat(a) &&
          bcJoined !== null &&
          parseRosterPersonName(bcJoined) !== null
        ) {
          matchedPair = {
            firstIdx: idx,
            secondIdx: idx + 2,
            titleIdx: idx,
            nameIdx: idx + 1,
            rawName: bcJoined,
            pairOrientation: 'title_first',
          };
          break;
        }
        const abJoined = joinSplitNameBoxes(a, b);
        if (
          abJoined !== null &&
          parseRosterPersonName(abJoined) !== null &&
          isRosterTitleOrSeat(c)
        ) {
          matchedPair = {
            firstIdx: idx,
            secondIdx: idx + 2,
            titleIdx: idx + 2,
            nameIdx: idx,
            rawName: abJoined,
            pairOrientation: 'name_first',
          };
          break;
        }
      }
      if (matchedPair === null) {
        for (let idx = 0; idx + 1 < cells.length; idx += 1) {
          const left = cells[idx] ?? '';
          const right = cells[idx + 1] ?? '';
          if (left === '' || right === '' || looksPersonal(left) || looksPersonal(right)) continue;
          if (isRosterTitleOrSeat(left) && parseRosterPersonName(right) !== null) {
            matchedPair = {
              firstIdx: idx,
              secondIdx: idx + 1,
              titleIdx: idx,
              nameIdx: idx + 1,
              rawName: right,
              pairOrientation: 'title_first',
            };
            break;
          }
          if (parseRosterPersonName(left) !== null && isRosterTitleOrSeat(right)) {
            matchedPair = {
              firstIdx: idx,
              secondIdx: idx + 1,
              titleIdx: idx + 1,
              nameIdx: idx,
              rawName: left,
              pairOrientation: 'name_first',
            };
            break;
          }
        }
      }
      if (matchedPair === null) continue;
      if (orientation !== null && orientation !== matchedPair.pairOrientation) continue;
      const titleIdx = matchedPair.titleIdx;
      const nameIdx = matchedPair.nameIdx;
      const rawTitle = cells[titleIdx] ?? '';
      const rawName = matchedPair.rawName;
      const cleanTitle = words(rawTitle).replace(/:$/, '').trim();
      const person = parseRosterPersonName(rawName);
      if (person === null) continue;

      const quote = cells.slice(matchedPair.firstIdx, matchedPair.secondIdx + 1).join(' | ');
      if (quote.length > 180 || looksPersonal(quote) || !isQuoteGrounded(quote, keys)) continue;

      let seat = seatOfRosterTitle(cleanTitle);
      if (seat === null) {
        for (const extra of person.extraTitles) {
          seat = seatOfRosterTitle(extra);
          if (seat !== null) break;
        }
      }
      const key = person.name.toLowerCase();
      if (names.has(key) || (seat !== null && seat !== AT_LARGE_LABEL && seats.has(seat))) {
        aborted = true;
        break;
      }

      let term: WrittenTerm | null = null;
      let termQuote: string | null = null;
      const nextIdx = matchedPair.secondIdx + 1;
      if (nextIdx < cells.length) {
        const termCell = cells[nextIdx] ?? '';
        if (termCell !== '' && !looksPersonal(termCell)) {
          const parsedTerm = termFromText(termCell);
          if (parsedTerm !== null) {
            const candidate = cells.slice(matchedPair.firstIdx, nextIdx + 1).join(' | ');
            if (
              candidate.length <= 240 &&
              !looksPersonal(candidate) &&
              isQuoteGrounded(candidate, keys)
            ) {
              term = parsedTerm;
              termQuote = candidate;
            }
          }
        }
      }

      orientation = matchedPair.pairOrientation;
      names.add(key);
      if (seat !== null && seat !== AT_LARGE_LABEL) seats.add(seat);
      out.push({
        family: 'council_roster',
        nameText: rawName,
        titleText: cleanTitle,
        seatText: seat,
        term,
        memberPage: nameLinkPage(
          $,
          cellEls[nameIdx] ?? $('nothing'),
          person.name,
          rawName,
          pageUrl,
        ),
        quote,
        termQuote,
      });
    }
    if (!aborted && out.length >= 2) return out;
  }
  return [];
}

/**
 * Multi-column layout-table member card grids (common in CivicPlus `fr-view`, WordPress, Revize,
 * and TownWeb pages) where each `<td>` is an independent multi-line member card under a
 * governing-body heading.
 */
function cardGridTableRoster(
  $: CheerioAPI,
  root: Selection,
  pageUrl: string,
  keys: TextKeys,
): Found[] {
  const scope: ScopeState = initialRosterScope($);
  for (const node of root.find('h1,h2,h3,h4,h5,h6,table').toArray()) {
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
      el.find('table').length > 0 ||
      el.find(ROSTER_EXCLUDED).length > 0 ||
      hasUnsafeRosterCaption($, el) ||
      !hasClosedMarkup(el)
    ) {
      continue;
    }
    const allRows = el.find('tr').filter((__, tr) => $(tr).closest('table').is(el));
    if (headerOf($, el, allRows) !== null) continue;
    const acc = newRosterAccumulator();
    const inlineOut: Found[] = [];
    const inlineNames = new Set<string>();
    const inlineSeats = new Set<string>();
    let inlineAborted = false;
    for (const tr of allRows.toArray()) {
      const row = $(tr);
      if (row.closest(ROSTER_EXCLUDED).length > 0 || !hasEndTag(row)) continue;
      for (const tdNode of visibleRowCells($, row).filter('td').toArray()) {
        const td = $(tdNode);
        if (!hasEndTag(td)) continue;
        const lines = linesOf($, td).map(words).filter(Boolean);
        if (lines.length < 1 || lines.length > 10) continue;
        if (lines.some((line) => /\bterm\s+ended\b/iu.test(line))) continue;
        const firstText = lines[0] ?? '';
        const secondText = lines[1] ?? '';
        const thirdLine = lines[2] ?? null;
        const fourthLine = lines[3] ?? null;
        const fifthLine = lines[4] ?? null;
        const joinedFirstTwo = joinSplitNameBoxes(firstText, secondText);
        const joinedSecondThird =
          thirdLine !== null ? joinSplitNameBoxes(secondText, thirdLine) : null;
        if (
          (joinedFirstTwo !== null &&
            thirdLine !== null &&
            tryAddPair(
              $,
              acc,
              joinedFirstTwo,
              thirdLine,
              fourthLine,
              td,
              td,
              pageUrl,
              keys,
              fifthLine,
            )) ||
          (joinedSecondThird !== null &&
            tryAddPair(
              $,
              acc,
              firstText,
              joinedSecondThird,
              fourthLine,
              td,
              td,
              pageUrl,
              keys,
              fifthLine,
            )) ||
          (lines.length >= 2 &&
            tryAddPair($, acc, firstText, secondText, thirdLine, td, td, pageUrl, keys, fourthLine))
        ) {
          continue;
        }
        if (acc.aborted) break;
        // Also support layout-table member cells where line 0 is a self-contained title+name
        // (`Deputy Mayor Avery Quill`, `Committeewoman Blake Marrow`) followed by bio/committee lines.
        const label = councilLabel(firstText);
        if (
          !inlineAborted &&
          label !== null &&
          !looksPersonal(firstText) &&
          isQuoteGrounded(firstText, keys)
        ) {
          const seat = seatOfRosterTitle(label.title);
          const key = label.name.toLowerCase();
          if (
            inlineNames.has(key) ||
            (seat !== null && seat !== AT_LARGE_LABEL && inlineSeats.has(seat))
          ) {
            inlineAborted = true;
            continue;
          }
          let term = label.term;
          let termQuote: string | null = term !== null ? firstText : null;
          if (term === null) {
            for (const extraLine of lines.slice(1, 4)) {
              if (looksPersonal(extraLine)) continue;
              const parsedTerm = termFromText(extraLine);
              if (parsedTerm !== null && isQuoteGrounded(extraLine, keys)) {
                term = parsedTerm;
                termQuote = extraLine;
                break;
              }
            }
          }
          inlineNames.add(key);
          if (seat !== null && seat !== AT_LARGE_LABEL) inlineSeats.add(seat);
          inlineOut.push({
            family: 'council_roster',
            nameText: label.name,
            titleText: label.title,
            seatText: seat,
            term,
            memberPage: nameLinkPage($, td, label.name, firstText, pageUrl),
            quote: firstText,
            termQuote,
          });
        }
      }
      if (acc.aborted) break;
    }
    if (!acc.aborted && acc.out.length >= 2) return acc.out;
    if (!inlineAborted && inlineOut.length >= 2) return inlineOut;
  }
  return [];
}

/**
 * Freeform `<br>`-separated member lines inside a content block (`div`, `article`, `section`)
 * under a governing-body page or inline subheading (e.g. Revize / TownWeb `<div id="post">`).
 * Skips contact lines (`mailto:` / emails / phones) and non-member lines while grounding each
 * emitted line directly against the page text.
 */
function freeformBreakRoster(
  $: CheerioAPI,
  root: Selection,
  pageUrl: string,
  keys: TextKeys,
): Found[] {
  const scope: ScopeState = initialRosterScope($);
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
    if (!scope.inRoster || el.find('table,ul,ol,dl').length > 0) continue;
    if (el.children('br').length < 3 || !hasClosedMarkup(el)) continue;
    const lines = linesOf($, el).map(words).filter(Boolean);
    if (lines.length < 3 || lines.length > 60) continue;
    const out: Found[] = [];
    const names = new Set<string>();
    const seats = new Set<string>();
    let aborted = false;
    let active = true;
    for (const line of lines) {
      if (
        (ROSTER_SUBHEADING.test(line) || isCouncilHeading(line)) &&
        !STAFF.test(line) &&
        !OTHER_ROSTER.test(line)
      ) {
        active = true;
        continue;
      }
      if (
        STOP_SECTION_HEADING.test(line) &&
        !COUNCIL_HEADING.test(line) &&
        line.split(' ').length <= 6
      ) {
        if (out.length >= 2) break;
        active = false;
        continue;
      }
      if (!active || looksPersonal(line)) continue;
      const label = councilLabel(line);
      if (label === null || !isQuoteGrounded(line, keys)) continue;
      const seat = seatOfRosterTitle(label.title);
      const key = label.name.toLowerCase();
      if (names.has(key) || (seat !== null && seat !== AT_LARGE_LABEL && seats.has(seat))) {
        aborted = true;
        break;
      }
      names.add(key);
      if (seat !== null && seat !== AT_LARGE_LABEL) seats.add(seat);
      out.push({
        family: 'council_roster',
        nameText: label.name,
        titleText: label.title,
        seatText: seat,
        term: label.term,
        memberPage: null,
        quote: line,
        termQuote: label.term !== null ? line : null,
      });
    }
    if (!aborted && out.length >= 2) return out;
  }
  return [];
}

function councilRoster($: CheerioAPI, pageUrl: string, keys: TextKeys): Found[] {
  if (!ROSTER_FAST_GATE.test(keys.tight)) return [];
  if (hasNonGoverningPageOrNavContext($, pageUrl)) return [];
  const root = mainContentRoot($);
  const excluded = 'nav,header,footer,aside,[role=navigation],[hidden],[aria-hidden="true"]';
  const pageTitle = $('title').text();
  if (OTHER_ROSTER.test(pageTitle) || /\b(?:19|20)\d{2}\b/u.test(pageTitle)) return [];
  const titled = titledCouncil($, pageUrl, keys);
  if (titled.matched) return titled.members;
  const initialScope = initialRosterScope($);
  let councilPage = initialScope.councilPage;
  let memberHeadings = false;
  let councilLevel = 0;
  let inTitleRoster = initialScope.inRoster;
  let requireCouncilTitle = false;
  const out: Found[] = [];
  const names = new Set<string>();
  const wards = new Set<string>();
  for (const node of root.find('li,p,h1,h2,h3,h4,h5,h6').toArray()) {
    const row = $(node);
    if (row.closest(excluded).length || row.find('li,p').length) continue;
    const text = words(row.text());
    const heading = /^h[1-6]$/u.test(node.tagName) ? Number(node.tagName.slice(1)) : 0;
    if (heading === 1) {
      councilPage =
        isCouncilHeading(text) &&
        isQuoteGrounded(text, keys) &&
        Boolean(node.sourceCodeLocation?.endTag);
      inTitleRoster = false;
    }
    // In a combined directory each h3 identifies a single office. A clerk's h3 is
    // one non-member record, not a section that governs subsequent sibling h3s.
    if (heading === 1 || heading === 2) {
      memberHeadings =
        councilPage &&
        heading === 2 &&
        /\bcouncil members and committees:?$/iu.test(text) &&
        !STAFF.test(text) &&
        !OTHER_ROSTER.test(text) &&
        isQuoteGrounded(text, keys) &&
        Boolean(node.sourceCodeLocation?.endTag);
    }
    if (memberHeadings && heading !== 3) continue;
    if (heading && isCouncilHeading(text)) {
      councilLevel = node.sourceCodeLocation?.endTag && isQuoteGrounded(text, keys) ? heading : 0;
      if (councilLevel > 0) councilPage = true;
      inTitleRoster = false;
      requireCouncilTitle = false;
      continue;
    }
    if (
      heading &&
      councilPage &&
      ROSTER_SUBHEADING.test(text) &&
      !STAFF.test(text) &&
      !OTHER_ROSTER.test(text) &&
      !/\b(?:19|20)\d{2}\b/u.test(text) &&
      node.sourceCodeLocation?.endTag &&
      isQuoteGrounded(text, keys)
    ) {
      councilLevel = heading;
      inTitleRoster = false;
      requireCouncilTitle = false;
      continue;
    }
    if (!memberHeadings && !councilLevel && !inTitleRoster) continue;
    const rowLines = linesOf($, row);
    const rawQuote = rowLines.join('\n');
    const rowWords = words(rowLines.join(' '));
    // Bare ward labels stop at the next heading. A subordinate heading can still
    // introduce explicit council titles, unless it identifies a different roster.
    if (
      !heading &&
      !/ward|district|place|position|seat|precinct|zone|at[- ]large|mayor|president|chair(?:man|woman|person)?|director|\bmembers?\b|council(?:man|woman|person|lor|or|[- ]?member)|alder(?:man|woman|person)|commissioner|supervisor|trustee|select(?:man|woman|person)|committeem(?:an|en)|committeewom(?:an|en)|committeeperson|recorder/iu.test(
        rowWords,
      )
    )
      continue;
    let quote = rawQuote;
    let label = councilLabel(quote);
    if (label === null && !heading) {
      // Never strip inline email or phone PII from general HTML roster lines: reject contact blocks.
      if (!/(?:\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}|\S+@\S+)/u.test(rowWords)) {
        const addressTrimmed = stripWebsiteBuilderAddressSuffix(rowWords);
        if (
          addressTrimmed !== '' &&
          addressTrimmed !== rowWords &&
          !looksPersonal(addressTrimmed)
        ) {
          const trimmedLabel = councilLabel(addressTrimmed);
          if (trimmedLabel !== null) {
            label = trimmedLabel;
            quote = addressTrimmed;
          }
        }
      }
    }
    if (label === null && !heading) {
      const prose = extractProseBioPlaceholder(rowWords);
      if (prose !== null) {
        label = { name: prose.name, title: prose.title, term: null };
        quote = prose.quote;
      }
    }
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
        OTHER_ROSTER.test(text) ||
        /\b(?:19|20)\d{2}\b/u.test(text) ||
        /\b(?:staff|employees?|offices?|departments?|committees?|boards?|commissions?|board\s+of\s+review|past|archives?)\b/iu.test(
          text,
        )
      ) {
        councilLevel = 0;
        inTitleRoster = false;
      }
      requireCouncilTitle = true;
      continue;
    }
    const visibleLinks = row.find('a').filter((_, a) => words($(a).text()) !== '');
    if (
      row.find('[hidden],[aria-hidden="true"],del,s').length ||
      visibleLinks.length > 1 ||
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
        !/\b(?:council|alder|commissioner|supervisor|trustee|select|committee|mayor)/iu.test(
          label.title,
        )) ||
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
      term: label.term,
      memberPage: words(row.find('a').text()).includes(label.name)
        ? memberPageOf(row, pageUrl)
        : null,
      quote,
      termQuote: label.term !== null ? quote : null,
    });
  }
  const cardDeps = directoryCardDeps();
  if (out.length >= 2) {
    if (out.every((row) => row.seatText === null && row.term === null)) {
      const richerCards = parseCmsDirectoryCards($, pageUrl, keys, cardDeps);
      if (
        richerCards.length >= out.length &&
        richerCards.some((row) => row.seatText !== null || row.term !== null)
      ) {
        return richerCards;
      }
    }
    return out;
  }
  const dl = definitionListRoster($, root, pageUrl, keys);
  if (dl.length >= 2) return dl;
  const headingPairs = headingPairRoster($, root, pageUrl, keys);
  if (headingPairs.length >= 2) return headingPairs;
  const cards = profileCardRoster($, root, pageUrl, keys);
  if (cards.length >= 2) return cards;
  const blocks = multiLineBlockRoster($, root, pageUrl, keys);
  if (blocks.length >= 2) return blocks;
  const accordions = detailsAccordionRoster($, root, pageUrl, keys);
  if (accordions.length >= 2) return accordions;
  const drupalCards = parseDrupalViewsCards($, pageUrl, keys, cardDeps);
  if (drupalCards.length >= 2) return drupalCards;
  const cmsCards = parseCmsDirectoryCards($, pageUrl, keys, cardDeps);
  if (cmsCards.length >= 2) return cmsCards;
  const headerless = headerlessTableRoster($, root, pageUrl, keys);
  if (headerless.length >= 2) return headerless;
  const gridCards = cardGridTableRoster($, root, pageUrl, keys);
  if (gridCards.length >= 2) return gridCards;
  return freeformBreakRoster($, root, pageUrl, keys);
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

const STREAMLINE_NEXT_ELECTION_TERM = /^\s*next\s+election(?:\s+date)?\b/iu;
const STREAMLINE_DURATION_ONLY_TERM =
  /^(?:(?:term(?:\s+of\s+office)?\s*[:–—-]?\s*)?\d{1,2}\s*[- ]?years?(?:\s+term)?|term\s+\d{1,2}\s*[- ]?years?)$/iu;
const STREAMLINE_NON_EXPIRY_PHRASE =
  /\b(?:since|began|begins|start(?:s|ed)?|elected|appointed|sworn|took\s+office|assumed\s+office|commencing|present|current|ongoing)\b|(?:-|–|—)\s*$/iu;

/**
 * Parses the value printed beside a Streamline card's `Term:` label without losing bare dates.
 * Reads `Next election date ...` and `Term N Years` / `N years` as no term end, and flags any
 * term value that holds digits yet yields no parsed date so callers list rather than seat it.
 */
export function parseStreamlineCardTerm(raw: string): {
  readonly term: WrittenTerm | null;
  readonly unparsedTerm: boolean;
} {
  const cleaned = words(raw);
  if (cleaned === '') return { term: null, unparsedTerm: false };
  const hasDigits = /\d/.test(cleaned);
  if (STREAMLINE_NEXT_ELECTION_TERM.test(cleaned) || STREAMLINE_DURATION_ONLY_TERM.test(cleaned)) {
    return { term: null, unparsedTerm: hasDigits };
  }
  const normalized = cleaned.replace(
    /\b(\d{1,2})\s*\/\s*(\d{1,2})\s*\/\s*(\d{2,4})\b/gu,
    '$1/$2/$3',
  );
  const direct = termFromText(normalized) ?? termFromText(`Term ${normalized}`);
  if (direct !== null) {
    return { term: direct, unparsedTerm: false };
  }
  if (!STREAMLINE_NON_EXPIRY_PHRASE.test(normalized)) {
    const withExpiry = termFromText(`Term expires ${normalized}`);
    if (withExpiry !== null) {
      return { term: withExpiry, unparsedTerm: false };
    }
  }
  return { term: null, unparsedTerm: hasDigits };
}

const STREAMLINE_VACANCY_NAME =
  /\b(?:open\s+(?:seat|position|spot)|vacan(?:t|cy)|unfilled|tbd|to\s+be\s+(?:announced|determined|elected|filled))\b/iu;

function specialDistrictStreamlineMembers($: CheerioAPI, pageUrl: string, keys: TextKeys): Found[] {
  const group = streamlineSpecialDistrictCards($);
  if (!group) return [];
  const seen = new Set<string>();
  const seenSeats = new Set<string>();
  const out: Found[] = [];
  for (const card of group.cards) {
    if (
      looksPersonal(card.name) ||
      looksPersonal(card.position) ||
      STREAMLINE_VACANCY_NAME.test(card.name) ||
      STAFF.test(card.name) ||
      STAFF.test(card.position) ||
      OTHER_ROSTER.test(card.name) ||
      OTHER_ROSTER.test(card.position)
    ) {
      continue;
    }
    const named = memberName(card.name);
    if (named === null || !named.name.first || !named.name.last) continue;
    const key = nameKey(named.name.first, named.name.last);
    if (!key) continue;
    if (seen.has(key)) return [];
    const seat = seatLabelOf(card.seat) ?? seatLabelOf(card.position);
    if (roleOfTitle(card.position, seat) === null) continue;
    if (seat !== null && seat !== AT_LARGE_LABEL) {
      const seatIdKey = seatKey(seat);
      if (seatIdKey !== null && seenSeats.has(seatIdKey)) return [];
      if (seatIdKey !== null) seenSeats.add(seatIdKey);
    }
    const quote = words(`${card.name} ${card.positionLabel} ${card.position}`);
    if (looksPersonal(quote) || !isQuoteGrounded(quote, keys)) continue;
    let term: WrittenTerm | null = null;
    let termQuote: string | null = null;
    let unparsedTerm = false;
    if (card.term !== null && card.termLabel !== null && !looksPersonal(card.term)) {
      const parsed = parseStreamlineCardTerm(card.term);
      if (parsed.term !== null) {
        const candidateTermQuote = words(`${quote} ${card.termLabel} ${card.term}`);
        if (!looksPersonal(candidateTermQuote) && isQuoteGrounded(candidateTermQuote, keys)) {
          term = parsed.term;
          termQuote = candidateTermQuote;
        } else if (/\d/.test(card.term)) {
          unparsedTerm = true;
        }
      } else if (parsed.unparsedTerm) {
        unparsedTerm = true;
      }
    }
    seen.add(key);
    out.push({
      family: 'streamline',
      nameText: card.name,
      titleText: card.position,
      seatText: seat,
      term,
      memberPage: memberPageOf(card.header.parent('a[href]'), pageUrl),
      quote,
      termQuote,
      ...(unparsedTerm ? { unparsedTerm: true as const } : {}),
    });
  }
  return out.length >= 2 ? out : [];
}

function foundBy(
  $: CheerioAPI,
  rawHtml: string,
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
    case 'streamline': {
      const metro = board ? districtMembers($, board) : [];
      return metro.length > 0 ? metro : specialDistrictStreamlineMembers($, pageUrl, keys);
    }
    case 'council_roster':
      return councilRoster($, pageUrl, keys);
    case 'civicplus_directory':
      return civicplusDirectoryMembers($, pageUrl);
    case 'legistar':
    case 'table':
      return tableMembers($, pageUrl, keys).filter((found) => found.family === family);
    case 'parentsquare':
      return readParentSquareFoundMembers(rawHtml, pageUrl, keys);
    case 'ruralwaterimpact':
      return readRuralWaterImpactFoundMembers(rawHtml, pageUrl, keys);
    case 'websitebuilder':
      return readWebsiteBuilderFoundMembers(rawHtml, keys);
    case 'district_cms':
      return readDistrictCmsMembers($, pageUrl, keys, {
        memberName,
        seatLabelOf,
        roleOfTitle,
        atLargeLabel: AT_LARGE_LABEL,
      });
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
  // Check page-level, nav/breadcrumb, and URL disqualifiers (foundation/booster/nonprofit/pta/pto)
  // BEFORE stripping nav/header/script elements.
  const nonGoverningContext = hasNonGoverningPageOrNavContext($, pageUrl);
  $('script, style, noscript, template').remove();
  const skippedAll = emptySkips();
  if (nonGoverningContext) {
    return { family: null, members: [], skipped: skippedAll, tooMany: false };
  }
  for (const family of GENERIC_FAMILIES) {
    const skipped = emptySkips();
    const members: BodyMember[] = [];
    const seen = new Set<string>();
    for (const found of foundBy($, html, family, pageUrl, keys, board)) {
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

const PRIOR_YEAR_BOARD_HEADING_RE =
  /\b(?:201\d[-–—/]20[12]\d|202[0-4][-–—/]202[1-5]|past\s+boards?|previous\s+boards?|former\s+members?|archived?\s+boards?)\b/iu;

/**
 * Isolates the HTML section belonging to a specific named board on a multi-board page (such as a
 * New England supervisory union site listing 4-9 member districts on one page), stripping soft
 * hyphens and stopping at the next board heading or any prior-year board archive heading.
 */
export function extractNamedBoardSectionHtml(
  html: string,
  boardHeading: RegExp,
  stopHeading?: RegExp,
): string | null {
  const cleanedHtml = html
    .replace(/[\u00ad\u200b-\u200d\ufeff]/gu, '')
    .replace(/\b(202)\s+([5-9])\b/gu, '$1$2')
    .replace(/\b(203)\s+([0-5])\b/gu, '$1$2');
  const $ = load(cleanedHtml);
  const headings = $('h1, h2, h3, h4, h5, strong, b').toArray();
  const start = headings.find((el) => {
    const text = words($(el).text());
    return text.length > 0 && text.length <= 120 && boardHeading.test(text);
  });
  if (start === undefined) return null;

  const chunks: string[] = [];
  let cursor = $(start).next();
  while (cursor.length > 0) {
    const text = words(cursor.text());
    const tag = cursor.prop('tagName')?.toLowerCase() ?? '';
    const isHeading =
      /^h[1-5]$/.test(tag) || (tag === 'p' && cursor.children('strong, b').length > 0);
    if (isHeading && text.length <= 120) {
      if (PRIOR_YEAR_BOARD_HEADING_RE.test(text)) break;
      if (stopHeading !== undefined && stopHeading.test(text) && !boardHeading.test(text)) break;
    }
    const outer = $.html(cursor);
    if (outer) chunks.push(outer);
    cursor = cursor.next();
  }
  return chunks.length > 0 ? chunks.join('\n') : null;
}
