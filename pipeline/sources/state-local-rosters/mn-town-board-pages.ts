// Checked Minnesota township board-page reader covering 37 verified township websites (including
// the 5 standalone townships Castle Rock, Marshan, Eureka, Waterford, and Ida).
//
// Uses directory key `mn-town-board-pages` (outside `mn-NNNNN-townships`) so supervisors and
// clerks/treasurers place directly through the general local placement path. Enforces strict
// guards:
// - Takes a name ONLY beside Supervisor, Chair/Chairman/Chairperson, Vice Chair, Clerk, or
//   Treasurer;
// - Skips deputy, planning, zoning, road, maintenance, interim, acting, appointed, staff,
//   assessor, attorney, engineer, building, fire, weed, and inspector roles;
// - Skips Clerk/Treasurer whenever the township's office is appointed or not proved elected;
// - Skips ended terms (e.g. 2023-2026 or ended before March 10, 2026) and impossible March terms
//   such as March 2030 on a three-year board;
// - Preserves Eureka's December 2028 / 2030 terms and never applies 2027-03-09 to Eureka;
// - Excludes out-of-state namesake domains (such as OH Ravenna or PA Franconia).
import { load } from 'cheerio';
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
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['mn-town-board-pages'] as const;

export type MnCheckedTownPage = {
  readonly county: string;
  readonly town: string;
  readonly censusKey: string;
  readonly url: string;
  readonly boardSeats: 3 | 5;
  readonly electedClerk: boolean;
  readonly electedTreasurer: boolean;
  readonly electionSchedule: 'march' | 'november';
  /** True for the 5 standalone towns not already held by another town-site list. */
  readonly standalone: boolean;
  /** True when the page heading reflects a pre-March-2026 year (e.g. 2025-2026) so clerk must be held. */
  readonly holdStaleClerkHeading?: boolean;
};

/** All 37 verified Minnesota township official board pages. */
export const MN_CHECKED_TOWN_PAGES: readonly MnCheckedTownPage[] = Object.freeze([
  // 5 standalone towns (23 elected seats: Castle Rock 5, Marshan 5, Eureka 5, Waterford 5, Ida 3)
  {
    county: 'Dakota',
    town: 'Castle Rock',
    censusKey: 'census:106996',
    url: 'https://www.castlerocktownship.com/township-officials',
    boardSeats: 5,
    electedClerk: false,
    electedTreasurer: false,
    electionSchedule: 'march',
    standalone: true,
  },
  {
    county: 'Dakota',
    town: 'Marshan',
    censusKey: 'census:167893',
    url: 'https://www.marshantownship.com/services/contact.php',
    boardSeats: 3,
    electedClerk: true,
    electedTreasurer: true,
    electionSchedule: 'march',
    standalone: true,
  },
  {
    county: 'Dakota',
    town: 'Eureka',
    censusKey: 'census:167892',
    url: 'https://eurekamn.gov/board-of-supervisors/',
    boardSeats: 5,
    electedClerk: false,
    electedTreasurer: false,
    electionSchedule: 'november',
    standalone: true,
  },
  {
    county: 'Dakota',
    town: 'Waterford',
    censusKey: 'census:167897',
    url: 'https://waterfordtownshipmn.gov/contact',
    boardSeats: 3,
    electedClerk: true,
    electedTreasurer: true,
    electionSchedule: 'march',
    standalone: true,
  },
  {
    county: 'Douglas',
    town: 'Ida',
    censusKey: 'census:128872',
    url: 'https://idatownshipmn.gov/',
    boardSeats: 3,
    electedClerk: false,
    electedTreasurer: false,
    electionSchedule: 'march',
    standalone: true,
  },
  // 32 additional checked Minnesota township board pages
  {
    county: 'Dakota',
    town: 'Greenvale',
    censusKey: 'census:106997',
    url: 'https://www.greenvaletwp.org/board-of-supervisors',
    boardSeats: 3,
    electedClerk: true,
    electedTreasurer: true,
    electionSchedule: 'march',
    standalone: false,
  },
  {
    county: 'Dakota',
    town: 'Vermillion',
    censusKey: 'census:106998',
    url: 'https://vermilliontownshipmn.com/contacts',
    boardSeats: 3,
    electedClerk: true,
    electedTreasurer: true,
    electionSchedule: 'march',
    standalone: false,
  },
  {
    county: 'Dakota',
    town: 'Douglas',
    censusKey: 'census:190568',
    url: 'https://douglastownshipmn.com/boardofsupervisors',
    boardSeats: 3,
    electedClerk: false,
    electedTreasurer: false,
    electionSchedule: 'march',
    standalone: false,
  },
  {
    county: 'Dakota',
    town: 'Hampton',
    censusKey: 'census:204780',
    url: 'https://www.hamptontwp.com/town_officials.html',
    boardSeats: 3,
    electedClerk: false,
    electedTreasurer: false,
    electionSchedule: 'march',
    standalone: false,
  },
  {
    county: 'Wright',
    town: 'Victor',
    censusKey: 'census:168552',
    url: 'https://www.victortownship.org/contact-us',
    boardSeats: 3,
    electedClerk: true,
    electedTreasurer: true,
    electionSchedule: 'march',
    standalone: false,
  },
  {
    county: 'Chisago',
    town: 'Chisago Lake',
    censusKey: 'census:167834',
    url: 'https://www.chisagolaketownship.com/contacts-1',
    boardSeats: 3,
    electedClerk: true,
    electedTreasurer: true,
    electionSchedule: 'march',
    standalone: false,
  },
  {
    county: 'Chisago',
    town: 'Shafer',
    censusKey: 'census:128850',
    url: 'https://www.shafertownship.org/our-elected-officials',
    boardSeats: 3,
    electedClerk: true,
    electedTreasurer: true,
    electionSchedule: 'march',
    standalone: true,
  },
  {
    county: 'Washington',
    town: 'May',
    censusKey: 'census:129115',
    url: 'https://www.townofmay.org/index.asp?SEC=AD1FB25B-2FC7-40A2-AE3F-83B655F9EB57',
    boardSeats: 3,
    electedClerk: false,
    electedTreasurer: false,
    electionSchedule: 'march',
    standalone: false,
  },
  {
    county: 'Douglas',
    town: 'Lund',
    censusKey: 'census:128873',
    url: 'https://lundtownshipmn.us/board',
    boardSeats: 3,
    electedClerk: true,
    electedTreasurer: true,
    electionSchedule: 'march',
    standalone: false,
  },
  {
    county: 'Houston',
    town: 'Money Creek',
    censusKey: 'census:193573',
    url: 'https://moneycreektwpmn.com/officers',
    boardSeats: 3,
    electedClerk: true,
    electedTreasurer: true,
    electionSchedule: 'march',
    standalone: false,
    holdStaleClerkHeading: true,
  },
  {
    county: 'Blue Earth',
    town: 'Le Ray',
    censusKey: 'census:167778',
    url: 'https://leraytownshipmn.com/',
    boardSeats: 3,
    electedClerk: true,
    electedTreasurer: true,
    electionSchedule: 'march',
    standalone: false,
  },
  {
    county: 'Redwood',
    town: 'New Avon',
    censusKey: 'census:168327',
    url: 'https://newavontownship.gov/',
    boardSeats: 3,
    electedClerk: true,
    electedTreasurer: true,
    electionSchedule: 'march',
    standalone: false,
  },
  {
    county: 'Isanti',
    town: 'Bradford',
    censusKey: 'census:107027',
    url: 'https://bradfordtownship.org/Officers',
    boardSeats: 3,
    electedClerk: true,
    electedTreasurer: true,
    electionSchedule: 'march',
    standalone: false,
  },
  {
    county: 'Isanti',
    town: 'Spencer Brook',
    censusKey: 'census:107028',
    url: 'https://spencerbrooktwp.org/',
    boardSeats: 3,
    electedClerk: true,
    electedTreasurer: true,
    electionSchedule: 'march',
    standalone: false,
  },
  {
    county: 'Isanti',
    town: 'Cambridge',
    censusKey: 'census:128903',
    url: 'https://cambridgetownship.us/contacts/',
    boardSeats: 3,
    electedClerk: false,
    electedTreasurer: false,
    electionSchedule: 'march',
    standalone: false,
  },
  {
    county: 'Isanti',
    town: 'North Branch',
    censusKey: 'census:167982',
    url: 'https://twp.northbranch.mn.us/officers/index.php',
    boardSeats: 3,
    electedClerk: false,
    electedTreasurer: false,
    electionSchedule: 'march',
    standalone: false,
  },
  {
    county: 'Olmsted',
    town: 'Eyota',
    censusKey: 'census:128996',
    url: 'https://www.eyotatownship.com/index.html',
    boardSeats: 3,
    electedClerk: true,
    electedTreasurer: true,
    electionSchedule: 'march',
    standalone: false,
  },
  {
    county: 'Olmsted',
    town: 'New Haven',
    censusKey: 'census:128998',
    url: 'https://newhaventownship.org/',
    boardSeats: 3,
    electedClerk: true,
    electedTreasurer: true,
    electionSchedule: 'march',
    standalone: false,
  },
  {
    county: 'Olmsted',
    town: 'High Forest',
    censusKey: 'census:208551',
    url: 'https://highforesttownshipmn.gov/contact-us',
    boardSeats: 3,
    electedClerk: true,
    electedTreasurer: true,
    electionSchedule: 'march',
    standalone: false,
  },
  {
    county: 'St. Louis',
    town: 'Biwabik',
    censusKey: 'census:129067',
    url: 'https://www.biwabiktownship.gov/',
    boardSeats: 3,
    electedClerk: true,
    electedTreasurer: true,
    electionSchedule: 'march',
    standalone: false,
  },
  {
    county: 'St. Louis',
    town: 'Clinton',
    censusKey: 'census:168382',
    url: 'https://clintontownshipslcmn.gov/departments/board-members/',
    boardSeats: 3,
    electedClerk: true,
    electedTreasurer: true,
    electionSchedule: 'march',
    standalone: false,
  },
  {
    county: 'St. Louis',
    town: 'Great Scott',
    censusKey: 'census:168390',
    url: 'https://www.greatscotttownship.org/contact',
    boardSeats: 3,
    electedClerk: true,
    electedTreasurer: true,
    electionSchedule: 'march',
    standalone: false,
  },
  {
    county: 'St. Louis',
    town: 'Morse',
    censusKey: 'census:168398',
    url: 'https://www.morsemnslc.gov/government',
    boardSeats: 3,
    electedClerk: false,
    electedTreasurer: false,
    electionSchedule: 'march',
    standalone: false,
  },
  {
    county: 'St. Louis',
    town: 'North Star',
    censusKey: 'census:168408',
    url: 'https://northstarmn.net/contact',
    boardSeats: 3,
    electedClerk: true,
    electedTreasurer: true,
    electionSchedule: 'march',
    standalone: false,
  },
  {
    county: 'St. Louis',
    town: 'Field',
    censusKey: 'census:190601',
    url: 'https://www.fieldtownship.com/meetings',
    boardSeats: 3,
    electedClerk: true,
    electedTreasurer: true,
    electionSchedule: 'march',
    standalone: false,
    holdStaleClerkHeading: true,
  },
  {
    county: 'St. Louis',
    town: 'Breitung',
    censusKey: 'census:107155',
    url: 'https://breitungtownshipmn.gov/',
    boardSeats: 3,
    electedClerk: true,
    electedTreasurer: true,
    electionSchedule: 'march',
    standalone: false,
  },
  {
    county: 'St. Louis',
    town: 'Goodwill',
    censusKey: 'census:252970',
    url: 'https://goodwilltownshipmn.gov/town-board',
    boardSeats: 3,
    electedClerk: true,
    electedTreasurer: false,
    electionSchedule: 'march',
    standalone: false,
  },
  {
    county: 'St. Louis',
    town: 'Lakewood',
    censusKey: 'census:168393',
    url: 'https://lakewoodtownshipmn.gov/board-of-supervisors',
    boardSeats: 5,
    electedClerk: false,
    electedTreasurer: false,
    electionSchedule: 'march',
    standalone: false,
  },
  {
    county: 'St. Louis',
    town: 'Greenwood',
    censusKey: 'census:168409',
    url: 'https://greenwoodslcmn.gov/town-board/town-board-members-directory/',
    boardSeats: 5,
    electedClerk: false,
    electedTreasurer: false,
    electionSchedule: 'march',
    standalone: false,
  },
  {
    county: 'St. Louis',
    town: 'Pequaywan',
    censusKey: 'census:129075',
    url: 'https://pequaywantownship.gov/contact-us/',
    boardSeats: 3,
    electedClerk: false,
    electedTreasurer: false,
    electionSchedule: 'march',
    standalone: false,
  },
  {
    county: 'St. Louis',
    town: 'Balkan',
    censusKey: 'census:211367',
    url: 'https://balkantownshipmn.gov/township/board-meetings/',
    boardSeats: 3,
    electedClerk: true,
    electedTreasurer: true,
    electionSchedule: 'march',
    standalone: false,
  },
  {
    county: 'St. Louis',
    town: 'Duluth',
    censusKey: 'census:168383',
    url: 'https://www.duluthtownship.gov/about-the-town-board/',
    boardSeats: 5,
    electedClerk: false,
    electedTreasurer: false,
    electionSchedule: 'march',
    standalone: false,
  },
  // Additional verified St. Louis County & Pine County township board pages
  {
    county: 'St. Louis',
    town: 'Canosia',
    censusKey: 'census:168380',
    url: 'https://townofcanosiamn.gov/',
    boardSeats: 3,
    electedClerk: true,
    electedTreasurer: true,
    electionSchedule: 'march',
    standalone: true,
  },
  {
    county: 'St. Louis',
    town: 'Solway',
    censusKey: 'census:208565',
    url: 'https://www.solwaytownship-mn.gov/index.asp?Type=B_BASIC&SEC={2C8E8493-CF00-4422-840E-61D88B374520}',
    boardSeats: 3,
    electedClerk: true,
    electedTreasurer: false,
    electionSchedule: 'march',
    standalone: true,
  },
  {
    county: 'St. Louis',
    town: 'Midway',
    censusKey: 'census:168396',
    url: 'https://mnmidwaytownshipslc.gov/town-officers',
    boardSeats: 3,
    electedClerk: true,
    electedTreasurer: true,
    electionSchedule: 'march',
    standalone: true,
  },
  {
    county: 'St. Louis',
    town: 'Cherry',
    censusKey: 'census:168381',
    url: 'https://cherrytownshipmn.gov/about-us/',
    boardSeats: 3,
    electedClerk: true,
    electedTreasurer: true,
    electionSchedule: 'march',
    standalone: true,
  },
  {
    county: 'St. Louis',
    town: 'McDavitt',
    censusKey: 'census:208563',
    url: 'https://mcdavitttownship.org/contact/',
    boardSeats: 3,
    electedClerk: true,
    electedTreasurer: true,
    electionSchedule: 'march',
    standalone: true,
  },
  {
    county: 'St. Louis',
    town: 'Ellsburg',
    censusKey: 'census:129070',
    url: 'https://ellsburgtownshipmn.gov/contact-us',
    boardSeats: 3,
    electedClerk: true,
    electedTreasurer: true,
    electionSchedule: 'march',
    standalone: true,
  },
  {
    county: 'St. Louis',
    town: 'Gnesen',
    censusKey: 'census:168389',
    url: 'https://gnesen.org/town-board/',
    boardSeats: 3,
    electedClerk: false,
    electedTreasurer: false,
    electionSchedule: 'march',
    standalone: true,
  },
  {
    county: 'Pine',
    town: 'Pokegama',
    censusKey: 'census:129022',
    url: 'https://pokegamatownship.gov/contact-us',
    boardSeats: 5,
    electedClerk: false,
    electedTreasurer: false,
    electionSchedule: 'march',
    standalone: true,
  },
]);

export const MN_STANDALONE_TOWN_PAGES: readonly MnCheckedTownPage[] = Object.freeze(
  MN_CHECKED_TOWN_PAGES.filter((page) => page.standalone),
);

export const MN_TOWN_BOARD_PAGES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MN',
  name: 'Minnesota Checked Township Official Board Pages',
  publisher: 'Minnesota townships',
  url: 'https://www.castlerocktownship.com/township-officials',
  hosts: MN_STANDALONE_TOWN_PAGES.map((p) => new URL(p.url).hostname),
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-26' },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'termEnd', 'selection'],
  notes:
    'Reads verified Minnesota township official board pages (Castle Rock, Marshan, Eureka, Waterford, Ida, and checked March-election town pages). Skips deputies, planning/road/maintenance staff, interim/appointed officers, and expired terms; preserves Eureka December terms.',
};

const SKIP_ROLE_RE =
  /\b(?:deputy|assistant|planning|zoning|road|maintenance|interim|acting|appointed|staff|employee|assessor|attorney|lawyer|engineer|building\s+official|inspector|fire\s+warden|weed\s+inspector|animal\s+control|cemetery|constable|moderator|administrator|manager|secretary)\b/iu;

const UNSAFE_NAME_RE =
  /\b(?:unknown|vacant|vacancy|none|open|unfilled|pending|tbd|appointed|interim|acting|deputy|planning|road|maintenance|township|board|supervisors?|clerk|treasurer|chair(?:man|woman|person)?|contact|email|phone|office|hours|town\s+hall|city\s+hall|meetings?)\b/iu;

const MARCH_TERM_END_BY_YEAR: Readonly<Record<number, string>> = Object.freeze({
  2026: '2026-03-10',
  2027: '2027-03-09',
  2028: '2028-03-14',
  2029: '2029-03-13',
  2030: '2030-03-12',
});

type ParsedRole = {
  readonly officeTitle: 'Supervisor' | 'Clerk' | 'Treasurer' | 'Clerk-Treasurer';
  readonly role: 'Chair' | 'Vice Chair' | null;
  readonly seat: string | null;
};

const BOARD_SEAT_RE =
  /\b(?:(?:supervisor|seat|position|pos\.?|district)\s+(?:seat\s+)?([A-E]|[1-5])|(?:seat|position|pos\.?)\s*#?\s*([A-E]|[1-5]))\b/iu;

const EXCLUDED_SECTION_HEADING_RE =
  /\b(?:committees?|subcommittees?|planning|zoning|deput(?:y|ies)|road\s+(?:supervis\w*|maintenance|department|overseer|committee)|staff|employees?|hall\s+rental|cemetery|fire\s+department|assessor|weed\s+inspector)\b/iu;

const BOARD_SECTION_HEADING_RE =
  /\b(?:town(?:ship)?\s+board|board\s+of\s+supervisors|supervisors?|elected\s+officials?|town(?:ship)?\s+officers?|town(?:ship)?\s+officials?)\b/iu;

const GENERIC_IMAGE_ALT_RE =
  /^(?:board\s+photo|town(?:ship)?\s+board(?:\s+photo)?|board\s+of\s+supervisors(?:\s+photo)?|group\s+photo|town\s+hall|logo|banner|header|photo|image|picture|seal|emblem|map|building)$/iu;

function extractSeatLabel(cleaned: string): string | null {
  const m = BOARD_SEAT_RE.exec(cleaned);
  const raw = m?.[1] ?? m?.[2];
  if (raw === undefined) return null;
  return `Seat ${raw.toUpperCase()}`;
}

function classifyBoardPageRole(rawRole: string): ParsedRole | null {
  const cleaned = words(rawRole);
  if (cleaned === '' || SKIP_ROLE_RE.test(cleaned)) return null;
  const seat = extractSeatLabel(cleaned);
  if (/\bvice\s*chair(?:man|woman|person)?\b/iu.test(cleaned)) {
    return { officeTitle: 'Supervisor', role: 'Vice Chair', seat };
  }
  if (/\bchair(?:man|woman|person)?\b/iu.test(cleaned)) {
    return { officeTitle: 'Supervisor', role: 'Chair', seat };
  }
  if (/\bsupervisor\b/iu.test(cleaned)) {
    return { officeTitle: 'Supervisor', role: null, seat };
  }
  if (
    /\bclerk\s*(?:[-/&]|and)\s*treasurer\b/iu.test(cleaned) ||
    /\btreasurer\s*(?:[-/&]|and)\s*clerk\b/iu.test(cleaned)
  ) {
    return { officeTitle: 'Clerk-Treasurer', role: null, seat: null };
  }
  if (/\bclerk\b/iu.test(cleaned) && !/\btreasurer\b/iu.test(cleaned)) {
    return { officeTitle: 'Clerk', role: null, seat: null };
  }
  if (/\btreasurer\b/iu.test(cleaned) && !/\bclerk\b/iu.test(cleaned)) {
    return { officeTitle: 'Treasurer', role: null, seat: null };
  }
  return null;
}

type ParsedBoardTerm =
  { readonly kind: 'ok'; readonly value: string | null } | { readonly kind: 'skip' };

/**
 * Extracts and validates a term-end date from a board-page line.
 * Returns `{ kind: 'skip' }` when the printed term has already ended or is statutorily impossible
 * (such as March 2030 on a three-year March board in 2026), or `{ kind: 'ok', value: null }` when
 * no term is printed.
 */
function parseBoardPageTermEnd(
  text: string,
  schedule: 'march' | 'november',
  readOn: string,
): ParsedBoardTerm {
  const readYear = Number(readOn.slice(0, 4));
  // Explicit range (`2023-2026`, `2024 - 2027`) or `ends/expires [Month] YYYY` or standalone `2027..2032`
  const rangeMatch = /\b(20\d{2})\s*[-–—]\s*(20\d{2})\b/u.exec(text);
  const expiresMatch =
    /\b(?:term\s+(?:ends?|expires?|exp\.?|through|until)|expires?|exp\.?|ends?)\s*:?\s*(?:(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|dec(?:ember)?)\s*(?:\d{1,2},?\s*)?)?(20\d{2})\b/iu.exec(
      text,
    );
  const monthYearMatch = /\b(mar(?:ch)?|dec(?:ember)?)\s+(20\d{2})\b/iu.exec(text);

  const endYearStr = rangeMatch?.[2] ?? expiresMatch?.[2] ?? monthYearMatch?.[2] ?? null;
  if (endYearStr === null) return { kind: 'ok', value: null };

  const endYear = Number(endYearStr);
  if (!Number.isFinite(endYear) || endYear < 2000 || endYear > 2040) return { kind: 'skip' };

  const explicitMonth = (expiresMatch?.[1] ?? monthYearMatch?.[1] ?? '').toLowerCase();

  // For March-schedule towns, a three-year term elected in March cannot end more than 3 years
  // ahead of the current election year (e.g. "March 2030" in 2026 is invalid).
  if (schedule === 'march') {
    if (explicitMonth.startsWith('mar') && endYear > readYear + 3) {
      return { kind: 'skip' };
    }
    const iso = MARCH_TERM_END_BY_YEAR[endYear] ?? `${String(endYear)}-03-10`;
    if (iso < readOn) return { kind: 'skip' };
    return { kind: 'ok', value: iso };
  }

  // November-schedule towns (e.g. Eureka: terms end December 2028 / December 2030) NEVER get
  // March 9, 2027. Preserve December year-end dates.
  const iso = `${String(endYear)}-12-31`;
  if (iso < readOn) return { kind: 'skip' };
  return { kind: 'ok', value: iso };
}

function cleanPagePerson(raw: string) {
  const cleaned = words(raw)
    .replace(/\s*\([^)]*\)\s*/gu, ' ')
    .replace(/\b(?:term\s+(?:ends?|expires?|through)|expires?|exp\.?|20\d{2}).*$/iu, '')
    .replace(/\s*(?:\(\d{3}\)|\d{3})[-.\s]?\d{3}[-.\s]?\d{4}.*$/u, '')
    .replace(/\s+\S+@\S+.*$/u, '')
    .replace(/^[,:\-–—\s]+|[,:\-–—\s]+$/gu, '')
    .trim();
  const holder = holderName(cleaned);
  if (holder === null || holder.full !== cleaned) return null;
  if (UNSAFE_NAME_RE.test(cleaned) || hasUnsafeComma(cleaned, holder)) return null;
  return holder;
}

/**
 * Parses one verified Minnesota township board HTML page into `DirectoryRow` records.
 */
export function parseMnTownBoardPage(
  html: string,
  page: MnCheckedTownPage,
  readOn: string,
): DirectoryRow[] {
  const $ = load(html);
  $('script, style, noscript, nav, footer').remove();

  const pageHeadingText = words($('h1, h2').first().text());
  const staleClerkHeading =
    page.holdStaleClerkHeading === true &&
    /\b2025(?:\s*[-–—]\s*2026)?\b/u.test(pageHeadingText) &&
    readOn >= '2026-03-10';

  type RawEntry = {
    readonly roleText: string;
    readonly nameText: string;
    readonly fullLine: string;
  };
  const entries: RawEntry[] = [];

  const ROLE_TOKEN_PATTERN = String.raw`(?:town(?:ship)?\s+)?(?:vice\s*chair(?:man|woman|person)?|chair(?:man|woman|person)?(?:\s*(?:[-–—,/]\s*)?(?:seat\s+)?[A-E1-5])?|supervisor(?:\s*(?:[-–—,/]\s*)?(?:seat\s+|position\s+)?[A-E1-5])?|clerk\s*(?:[-/&]|and)\s*treasurer|treasurer\s*(?:[-/&]|and)\s*clerk|clerk|treasurer)(?:\s*\/\s*(?:chair(?:man|woman|person)?|vice\s*chair(?:man|woman|person)?|supervisor))?`;
  const ROLE_FIRST_RE = new RegExp(`^(${ROLE_TOKEN_PATTERN})\\s*[:\\-–—,]\\s*(.+)$`, 'iu');
  const NAME_FIRST_RE = new RegExp(
    `^([A-Z][A-Za-z'.-]+(?:\\s+[A-Z]\\.?)?(?:\\s+[A-Z][A-Za-z'.-]+){1,3})\\s*[:\\-–—,]\\s*(${ROLE_TOKEN_PATTERN}.*)$`,
    'iu',
  );
  const ROLE_SPACE_NAME_RE = new RegExp(
    `^(${ROLE_TOKEN_PATTERN})\\s+([A-Z][A-Za-z'.-]+(?:\\s+[A-Z]\\.?)?(?:\\s+[A-Z][A-Za-z'.-]+){1,3})$`,
    'iu',
  );

  // Track section headings in DOM order so committees, deputies, road supervision, and staff
  // sections are excluded while board sections are tracked for scoped `<img alt>` fallback.
  const excludedEls = new Set<unknown>();
  const boardSectionImgs: { readonly alt: string }[] = [];
  let inExcludedSection = false;
  let inBoardSection =
    BOARD_SECTION_HEADING_RE.test(words($('title').first().text())) ||
    BOARD_SECTION_HEADING_RE.test(pageHeadingText);

  $('h1, h2, h3, h4, h5, table, dl, p, li, div.official, div.member, img[alt]').each((_, el) => {
    const tag = el.tagName.toLowerCase();
    if (/^h[1-5]$/.test(tag)) {
      const heading = words($(el).text());
      if (EXCLUDED_SECTION_HEADING_RE.test(heading)) {
        inExcludedSection = true;
        inBoardSection = false;
      } else if (BOARD_SECTION_HEADING_RE.test(heading)) {
        inExcludedSection = false;
        inBoardSection = true;
      } else if (tag === 'h1' || tag === 'h2') {
        inExcludedSection = false;
      }
      return;
    }
    if (inExcludedSection) {
      excludedEls.add(el);
      return;
    }
    if (tag === 'img' && inBoardSection) {
      const alt = words($(el).attr('alt') ?? '');
      if (alt !== '' && !GENERIC_IMAGE_ALT_RE.test(alt)) {
        boardSectionImgs.push({ alt });
      }
    }
  });

  const isInExcludedSection = (el: unknown): boolean => {
    if (excludedEls.has(el)) return true;
    const $el = $(el as Parameters<typeof $>[0]);
    for (const anc of $el.parents().toArray()) {
      if (excludedEls.has(anc)) return true;
    }
    const secHeading = words(
      $el.closest('section, article, div.section').children('h2, h3, h4').first().text(),
    );
    return secHeading !== '' && EXCLUDED_SECTION_HEADING_RE.test(secHeading);
  };

  // 1. Table rows (`<td>Supervisor Seat A</td><td>Jane Doe</td><td>2027</td>` or Name | Role)
  $('tr').each((_, tr) => {
    if (isInExcludedSection(tr)) return;
    const cells = $(tr)
      .children('td, th')
      .toArray()
      .map((c) => words($(c).text()))
      .filter((t) => t !== '');
    if (cells.length < 2) return;
    const joined = cells.join(' | ');
    const c0 = cells[0] ?? '';
    const c1 = cells[1] ?? '';
    if (classifyBoardPageRole(c0) !== null) {
      entries.push({ roleText: c0, nameText: c1, fullLine: joined });
    } else if (classifyBoardPageRole(c1) !== null) {
      entries.push({ roleText: c1, nameText: c0, fullLine: joined });
    }
  });

  // 2. Definition lists (`<dt>Supervisor Seat B</dt><dd>Jane Doe (2024-2027)</dd>`)
  $('dt').each((_, dt) => {
    if (isInExcludedSection(dt)) return;
    const term = words($(dt).text());
    const dd = words($(dt).next('dd').text());
    if (term === '' || dd === '') return;
    const joined = `${term}: ${dd}`;
    if (classifyBoardPageRole(term) !== null) {
      entries.push({ roleText: term, nameText: dd, fullLine: joined });
    } else if (classifyBoardPageRole(dd) !== null) {
      entries.push({ roleText: dd, nameText: term, fullLine: joined });
    }
  });

  // 3. Paragraph / list-item lines (`Supervisor Seat A: Jane Doe (Term ends 2027)` or `Jane Doe - Clerk/Treasurer`)
  $('p, li, div.official, div.member').each((_, el) => {
    if (isInExcludedSection(el)) return;
    if ($(el).find('tr, dt, p, li').length > 0) return;
    const line = words($(el).text());
    if (line === '' || line.length > 240) return;

    const roleFirst = ROLE_FIRST_RE.exec(line);
    if (roleFirst?.[1] !== undefined && roleFirst[2] !== undefined) {
      entries.push({ roleText: roleFirst[1], nameText: roleFirst[2], fullLine: line });
      return;
    }

    const nameFirst = NAME_FIRST_RE.exec(line);
    if (nameFirst?.[1] !== undefined && nameFirst[2] !== undefined) {
      entries.push({ roleText: nameFirst[2], nameText: nameFirst[1], fullLine: line });
    }
  });

  // 4. Scoped `<img alt="...">` fallback ONLY inside board sections when visible text yielded
  //    zero candidate names and explicit role text appears in `alt` (e.g. Miltona Township).
  //    Never fetches image bytes; ignores generic captions like "Board photo".
  if (entries.length === 0 && boardSectionImgs.length > 0) {
    for (const { alt } of boardSectionImgs) {
      const roleFirst = ROLE_FIRST_RE.exec(alt);
      if (roleFirst?.[1] !== undefined && roleFirst[2] !== undefined) {
        entries.push({ roleText: roleFirst[1], nameText: roleFirst[2], fullLine: alt });
        continue;
      }
      const nameFirst = NAME_FIRST_RE.exec(alt);
      if (nameFirst?.[1] !== undefined && nameFirst[2] !== undefined) {
        entries.push({ roleText: nameFirst[2], nameText: nameFirst[1], fullLine: alt });
        continue;
      }
      const roleSpace = ROLE_SPACE_NAME_RE.exec(alt);
      if (roleSpace?.[1] !== undefined && roleSpace[2] !== undefined) {
        entries.push({ roleText: roleSpace[1], nameText: roleSpace[2], fullLine: alt });
      }
    }
  }

  const rows: DirectoryRow[] = [];
  const seenPersonOffice = new Set<string>();
  const seenCombinedClerkTreasurer = new Set<string>();
  let supervisorCount = 0;

  for (const entry of entries) {
    if (
      SKIP_ROLE_RE.test(entry.roleText) ||
      SKIP_ROLE_RE.test(entry.fullLine.split('|')[0] ?? '')
    ) {
      continue;
    }
    const classified = classifyBoardPageRole(entry.roleText);
    if (classified === null) continue;

    if (classified.officeTitle === 'Clerk' && (!page.electedClerk || staleClerkHeading)) continue;
    if (classified.officeTitle === 'Treasurer' && !page.electedTreasurer) continue;
    if (
      classified.officeTitle === 'Clerk-Treasurer' &&
      ((!page.electedClerk && !page.electedTreasurer) || staleClerkHeading)
    ) {
      continue;
    }

    const holder = cleanPagePerson(entry.nameText);
    if (holder === null) continue;

    const parsedTerm = parseBoardPageTermEnd(entry.fullLine, page.electionSchedule, readOn);
    if (parsedTerm.kind === 'skip') continue;
    const termEnd = parsedTerm.value;

    const personKey = holder.full.toLowerCase();
    // Never double-count a combined Clerk/Treasurer into separate obsolete Clerk / Treasurer rows.
    if (
      (classified.officeTitle === 'Clerk' || classified.officeTitle === 'Treasurer') &&
      seenCombinedClerkTreasurer.has(personKey)
    ) {
      continue;
    }
    const dedupeKey = `${classified.officeTitle}|${personKey}`;
    if (seenPersonOffice.has(dedupeKey)) continue;

    if (classified.officeTitle === 'Supervisor') {
      if (supervisorCount >= page.boardSeats) continue;
      supervisorCount += 1;
    }

    seenPersonOffice.add(dedupeKey);
    if (classified.officeTitle === 'Clerk-Treasurer') {
      seenCombinedClerkTreasurer.add(personKey);
    }
    rows.push(
      directoryRow({
        directory: SOURCE_IDS[0],
        unit: {
          state: 'MN',
          county: page.county,
          kind: 'township',
          name: page.town,
        },
        officeTitle: classified.officeTitle,
        bodyName: classified.officeTitle === 'Supervisor' ? 'Board of Supervisors' : null,
        seat: classified.seat,
        holder,
        role: classified.role,
        termEnd,
        selection: 'elected',
        readOn,
        sourceUrl: page.url,
        quote: `${page.town} Township (${page.county} County) | ${classified.officeTitle}${classified.seat ? ` (${classified.seat})` : ''} | ${holder.full}${termEnd ? ` | term to ${termEnd}` : ''}`,
      }),
    );
  }

  return cleanRows(rows).rows;
}

/** Reads checked Minnesota township official board pages (standalone priority towns by default). */
export async function readMnTownBoardPages(
  ctx: RunContext,
  pages: readonly MnCheckedTownPage[] = MN_STANDALONE_TOWN_PAGES,
): Promise<DirectoryRead> {
  const allRows: DirectoryRow[] = [];
  const failed: string[] = [];
  const decoder = new TextDecoder('utf-8');
  let pagesRead = 0;

  for (const page of pages) {
    const response = await fetchBody(ctx, page.url, {
      class: 'adapter',
      maxBytes: 4_000_000,
      state: 'MN',
    });
    if (response.kind !== 'ok') {
      failed.push(page.url);
      continue;
    }
    pagesRead += 1;
    allRows.push(...parseMnTownBoardPage(decoder.decode(response.bytes), page, ctx.today));
  }

  if (pagesRead === 0 && failed.length > 0) {
    return readFailure(SOURCE_IDS[0], {
      kind: 'fetch_error',
      url: pages[0]?.url ?? MN_TOWN_BOARD_PAGES.url,
    });
  }

  const cleaned = cleanRows(allRows);
  return {
    kind: 'ok',
    directory: SOURCE_IDS[0],
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, pagesRead, cleaned.droppedContact, 0),
    refused: [],
    failed,
    unreadLines: [],
  };
}
