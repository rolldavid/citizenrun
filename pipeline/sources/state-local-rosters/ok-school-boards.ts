// Oklahoma public school board page reader and state filing join (`ok-school-boards`).
//
// Joins each district's public board page against the Oklahoma State Election Board filing extract
// (`filings.okelections.gov`, 26 O.S. §§ 13A-103, 13A-105, 13A-106, 13A-110; 70 O.S. § 5-107A):
// - Contested chairs: when exactly one candidate from a seat's completed filing window stands on
//   the district's current board page, that candidate is settled with seat number and term end;
//   when two or more candidates from the same contest appear on the page, the chair is left
//   unsettled rather than guessed.
// - Sole filers: a verified full board page overrides an older sole filing when the sole filer is
//   no longer listed (the member was replaced), while bot-challenged, stale, or incomplete pages
//   never drop an otherwise valid sole filer.
// - Replaced members (unexpired-term filings): when another person files for the unexpired
//   remainder of a running term, the prior sole filer is held even if an outdated board page still
//   names them; the new unexpired-term filer is seated early only when the current board page
//   confirms them as sitting (appointed until the upcoming election).
//
// Strict privacy and crawl rules:
// - Bot-check / CAPTCHA challenge pages are returned as `bot_challenge` and left untouched.
// - Smart Sites pages with long navigation menus are trimmed at the `skiptocontent` anchor.
// - All emails, phone/fax numbers, and street/mailing addresses are stripped in memory and verified
//   through `cleanRows` so zero contact details enter emitted rows or quotes.
import { load } from 'cheerio';
import { looksPersonal } from '@citizenrun/shared';
import type { BJurisdiction } from '@citizenrun/shared';
import { guardBoardPage } from '../../crawlers/parsers/bodies/board-guard.ts';
import { buildBoardPage } from '../../crawlers/parsers/bodies/winner-key.ts';
import {
  extractNameCandidates,
  parsePersonNameParts,
} from '../../crawlers/parsers/bodies/winner-key-names.ts';
import {
  OK_FILINGS_ALLOWED_COLUMNS,
  OK_FILINGS_SOURCE_ID,
  OK_FILINGS_STATE,
  extractOkSchoolContests,
  extractOkUnopposedOfficials,
} from '../../filings/adapters/ok-filings/adapter.ts';
import type {
  OkSchoolContest,
  OkUnopposedOfficial,
} from '../../filings/adapters/ok-filings/adapter.ts';
import { newestArchivedSnapshot } from '../../filings/raw-snapshot.ts';
import type { RunContext } from '../../lib/runner.ts';
import { parseSchoolBoardLines } from './school-board-lines.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';
import { containsPii, scrubPiiText } from './unopposed-winners.ts';

export const SOURCE_IDS = ['ok-school-boards'] as const;

export const OK_SCHOOL_BOARDS_URL =
  'https://oklahoma.gov/education/services/school-governance.html';

export const OK_SCHOOL_BOARDS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'OK',
  name: 'Oklahoma School District Board Pages Joined With State Election Board Filings',
  publisher: 'Oklahoma Public School Districts; Oklahoma State Election Board',
  url: OK_SCHOOL_BOARDS_URL,
  hosts: [],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-26',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'termEnd', 'selection'],
  notes:
    'Reads public Oklahoma school district board pages (skipping bot-challenged sites and stripping all personal contact fields) and joins them by county and district against Oklahoma State Election Board filing extracts to settle contested seats, verify sole filers, and hold replaced members whose chairs have an unexpired-term filing.',
};

const MAX_PAGE_BYTES = 2_000_000;

const BOT_CHALLENGE_RE =
  /(?:<title>\s*(?:just a moment|attention required|access denied|ddos-guard|verify you are human|one more step|robot or human)\b|cf-browser-verification|cf_chl_opt|challenges\.cloudflare\.com\/turnstile|incapsula incident id|_incapsula_resource|sucuri website firewall|enable javascript and cookies to continue|verify you are human|checking your browser before accessing|class=["'][^"']*(?:g-recaptcha|h-captcha|cf-turnstile)[^"']*["'])/iu;

const STALE_HEADING_RE =
  /\b(?:former|previous|past|historical|archived?|emerit(?:us|a)|candidate\s+list|sample\s+ballot)\b/iu;

const ACADEMIC_YEAR_SPAN_RE = /\b(20\d{2})\s*[-–—/]\s*(?:20)?(\d{2})\b/gu;
const STANDALONE_YEAR_RE = /\b(20\d{2})\b/gu;
const SINCE_OR_TERM_CONTEXT_RE =
  /\b(?:since|term|expires?|elected|appointed|served|serving|through|thru|est\.?|established|founded|copyright|©)\b/iu;

const DISTRICT_CODE_SUFFIX_RE =
  /\b(?:(?:i|c|d|t|tc)[-\s]?0*\d{1,3}|(?:isd|csd|esd)\s*#?\s*0*\d{1,3}|no\.?\s*0*\d{1,3})\b/giu;
const DISTRICT_GENERIC_WORDS_RE =
  /\b(?:public\s+schools?|school\s+districts?|schools?|districts?|independent|elementary|dependent|consolidated|technology\s+center|tech\s+center|career\s+tech|board\s+of\s+education)\b/giu;

const SEAT_FROM_ROLE_RE =
  /\b(?:office|seat|position|pos\.?|district|dist\.?|ward|zone|post)\s*(?:no\.?\s*|#\s*)?0?([1-9]\d?)\b/iu;

// Curated given-name nickname groups used carefully for Oklahoma board-page-to-filing matching
// (for example, "Bill" on a district page matching "William" in the state filing extract).
const OK_NICKNAME_GROUPS: readonly (readonly string[])[] = [
  ['william', 'bill', 'billy', 'will', 'willie', 'liam'],
  ['robert', 'bob', 'bobby', 'rob', 'robbie', 'bert'],
  ['james', 'jim', 'jimmy', 'jamie'],
  ['john', 'jack', 'johnny', 'jon'],
  ['richard', 'rick', 'ricky', 'rich', 'dick'],
  ['charles', 'charlie', 'chuck', 'chas'],
  ['thomas', 'tom', 'tommy'],
  ['michael', 'mike', 'mickey'],
  ['david', 'dave', 'davey'],
  ['daniel', 'dan', 'danny'],
  ['joseph', 'joe', 'joey'],
  ['edward', 'ed', 'eddie', 'ted', 'ned'],
  ['kenneth', 'ken', 'kenny'],
  ['donald', 'don', 'donnie'],
  ['ronald', 'ron', 'ronnie'],
  ['stephen', 'steven', 'steve'],
  ['timothy', 'tim', 'timmy'],
  ['anthony', 'tony'],
  ['gregory', 'greg'],
  ['jeffrey', 'geoffrey', 'jeff'],
  ['matthew', 'matt'],
  ['christopher', 'chris'],
  ['nicholas', 'nick'],
  ['patrick', 'pat'],
  ['patricia', 'pat', 'patty', 'trish', 'tricia'],
  ['elizabeth', 'liz', 'beth', 'betty', 'betsy', 'lisa', 'eliza'],
  ['margaret', 'maggie', 'peggy', 'meg', 'marge'],
  ['katherine', 'catherine', 'kathryn', 'kathleen', 'kathy', 'kate', 'katie', 'cathy'],
  ['deborah', 'debra', 'deb', 'debbie'],
  ['susan', 'suzanne', 'sue', 'susie'],
  ['jennifer', 'jen', 'jenny'],
  ['rebecca', 'becky', 'becca'],
  ['barbara', 'barb'],
  ['cynthia', 'cindy'],
  ['pamela', 'pam'],
  ['sandra', 'sandy'],
  ['victoria', 'vicky', 'vicki', 'tori'],
  ['samuel', 'sam', 'sammy'],
  ['benjamin', 'ben', 'benny'],
  ['alexander', 'alex'],
  ['andrew', 'andy', 'drew'],
  ['lawrence', 'larry'],
  ['gerald', 'jerry', 'gerry'],
  ['leonard', 'len', 'lenny'],
  ['frederick', 'fred', 'freddy'],
  ['raymond', 'ray'],
  ['walter', 'walt'],
  ['philip', 'phillip', 'phil'],
  ['theodore', 'ted', 'theo'],
  ['eugene', 'gene'],
  ['douglas', 'doug'],
  ['nathaniel', 'nathan', 'nate'],
  ['joshua', 'josh'],
  ['zachary', 'zach', 'zack'],
  ['jacqueline', 'jackie'],
  ['judith', 'judy'],
  ['virginia', 'ginny'],
  ['dorothy', 'dot', 'dottie'],
  ['francis', 'franklin', 'frank'],
  ['frances', 'fran'],
  ['arthur', 'art'],
  ['harold', 'hal', 'harry'],
  ['henry', 'hank'],
  ['melissa', 'missy', 'mel'],
  ['amanda', 'mandy'],
  ['angela', 'angie'],
  ['jonathan', 'jon'],
  ['peter', 'pete'],
  ['russell', 'russ'],
  ['stanley', 'stan'],
  ['vincent', 'vince'],
  ['clifford', 'cliff'],
  ['clinton', 'clint'],
  ['bradley', 'brad'],
  ['randall', 'randolph', 'randy'],
  ['wesley', 'wes'],
  ['martin', 'marty'],
  ['mitchell', 'mitch'],
  ['jessica', 'jess', 'jessie'],
  ['kimberly', 'kim'],
  ['carolyn', 'caroline', 'carol'],
  ['janet', 'janice', 'jan'],
  ['abigail', 'abby'],
  ['gabriel', 'gabe'],
  ['maxwell', 'max'],
  ['curtis', 'curt'],
  ['dennis', 'denny'],
  ['constance', 'connie'],
  ['terrence', 'terrance', 'terry'],
  ['teresa', 'theresa', 'terri', 'terry'],
  ['albert', 'alfred', 'al'],
];

const OK_NICKNAME_MAP: ReadonlyMap<string, ReadonlySet<string>> = (() => {
  const map = new Map<string, Set<string>>();
  for (const group of OK_NICKNAME_GROUPS) {
    for (const name of group) {
      let peers = map.get(name);
      if (peers === undefined) {
        peers = new Set<string>();
        map.set(name, peers);
      }
      for (const other of group) {
        peers.add(other);
      }
    }
  }
  return map;
})();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Normalizes an Oklahoma county name for county-disambiguated district join keys. */
export function normalizeOkCountyKey(raw: string | null | undefined): string {
  if (raw === null || raw === undefined) return '';
  return words(raw)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toLowerCase()
    .replace(/\bcounty\b/gu, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

/**
 * Normalizes an Oklahoma school district name for joining board pages to state filings
 * (stripping district number suffixes like `I-12`, `C-04`, and generic words like `Public Schools`).
 */
export function normalizeOkSchoolDistrictKey(raw: string): string {
  const cleaned = words(raw)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/gu, '')
    .replace(DISTRICT_CODE_SUFFIX_RE, ' ')
    .replace(DISTRICT_GENERIC_WORDS_RE, ' ')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
  if (cleaned !== '') return cleaned;
  return words(raw)
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

/** Composite `(county, district)` join key that separates duplicate district names such as the two Wilson districts. */
export function okDistrictCountyKey(county: string, districtName: string): string {
  return `${normalizeOkCountyKey(county)}|${normalizeOkSchoolDistrictKey(districtName)}`;
}

function editDistanceAtMostOne(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i += 1;
      j += 1;
      continue;
    }
    edits += 1;
    if (edits > 1) return false;
    if (a.length > b.length) {
      i += 1;
    } else if (b.length > a.length) {
      j += 1;
    } else {
      i += 1;
      j += 1;
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

/**
 * Careful person-name match between a state filing candidate and a school board page member.
 * Handles comma-flipped `Last, First Middle Suffix`, quoted nicknames, curated nickname pairs
 * (such as `Bill` for `William`), single-letter initials, and minor 1-character surname spelling
 * slips when the given name matches — while refusing surname-only matches or conflicting first names.
 */
export function okBoardPersonMatches(filingName: string, boardName: string): boolean {
  const pa = parsePersonNameParts(filingName);
  const pb = parsePersonNameParts(boardName);
  if (pa.tokens.length < 2 || pb.tokens.length < 2) return false;

  const la = pa.tokens.at(-1) ?? '';
  const lb = pb.tokens.at(-1) ?? '';
  if (la === '' || lb === '') return false;

  const aRest = pa.tokens.slice(1);
  const bRest = pb.tokens.slice(1);
  const exactOrCompoundSurname =
    la === lb || bRest.includes(la) || aRest.includes(lb) || aRest.join('') === bRest.join('');
  const nearSurname =
    !exactOrCompoundSurname && la.length >= 5 && lb.length >= 5 && editDistanceAtMostOne(la, lb);
  if (!exactOrCompoundSurname && !nearSurname) return false;

  const firstsA = new Set<string>([...pa.tokens.slice(0, -1), ...pa.nicknames]);
  const firstsB = new Set<string>([...pb.tokens.slice(0, -1), ...pb.nicknames]);
  if (firstsA.size === 0 || firstsB.size === 0) return false;

  for (const x of firstsA) {
    const nickPeers = OK_NICKNAME_MAP.get(x);
    for (const y of firstsB) {
      if (x === y) return true;
      if (nickPeers !== undefined && nickPeers.has(y)) return true;
      if (
        !nearSurname &&
        ((x.length === 1 && y.startsWith(x)) || (y.length === 1 && x.startsWith(y)))
      ) {
        return true;
      }
      if (!nearSurname && x.length >= 5 && y.length >= 5 && editDistanceAtMostOne(x, y)) {
        return true;
      }
    }
  }
  return false;
}

/** True when an HTML response is a bot-verification or CAPTCHA challenge page that must be left alone. */
export function isBotChallengeHtml(html: string): boolean {
  return BOT_CHALLENGE_RE.test(html);
}

/**
 * Trims Smart Sites navigation menus that precede a `skiptocontent` anchor or container,
 * preserving the page `<title>` so downstream board guards retain government-name context.
 */
export function trimSmartSitesMenu(html: string): {
  readonly html: string;
  readonly trimmedAtSkipToContent: boolean;
} {
  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/iu.exec(html);
  const titleTag = titleMatch === null ? '' : `<title>${titleMatch[1] ?? ''}</title>`;
  const $ = load(html);
  const marker = $('[id="skiptocontent" i], [name="skiptocontent" i]').first();
  if (marker.length === 0) {
    return { html, trimmedAtSkipToContent: false };
  }

  const markerText = words(marker.text());
  if (markerText.length >= 40) {
    const inner = marker.html() ?? '';
    return {
      html: `<html><head>${titleTag}</head><body><main>${inner}</main></body></html>`,
      trimmedAtSkipToContent: true,
    };
  }

  const anchorRe = /<([a-z0-9]+)\b[^>]*(?:\bid|\bname)\s*=\s*["']?skiptocontent["']?[^>]*>/iu;
  const match = anchorRe.exec(html);
  if (match === null) {
    return { html, trimmedAtSkipToContent: false };
  }
  const afterOpen = html.slice(match.index + match[0].length);
  const tagName = match[1] ?? '';
  const closeRe = new RegExp(`^\\s*</${tagName}>`, 'iu');
  const sliced = afterOpen.replace(closeRe, '');
  return {
    html: `<html><head>${titleTag}</head><body><main>${sliced}</main></body></html>`,
    trimmedAtSkipToContent: true,
  };
}

function currentSchoolYearEnd(readOn: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(readOn)) return null;
  const year = Number(readOn.slice(0, 4));
  const month = Number(readOn.slice(5, 7));
  return month >= 7 ? year + 1 : year;
}

/**
 * Detects whether a school board page heading explicitly describes a past school year (such as
 * `2024-25` or `2025-26` during the `2026-27` school year) or an archived/former board list.
 */
export function isStaleSchoolBoardPage(html: string, readOn: string): boolean {
  const schoolEndYear = currentSchoolYearEnd(readOn);
  const readYear = /^\d{4}-\d{2}-\d{2}$/u.test(readOn) ? Number(readOn.slice(0, 4)) : null;
  const $ = load(html);
  const headings = $('title, h1, h2, h3, h4, h5, h6')
    .toArray()
    .map((el) => words($(el).text()))
    .filter((t) => t !== '');

  for (const heading of headings) {
    if (STALE_HEADING_RE.test(heading)) return true;

    let sawAcademicSpan = false;
    for (const match of heading.matchAll(ACADEMIC_YEAR_SPAN_RE)) {
      sawAcademicSpan = true;
      const startYear = Number(match[1]);
      const endShort = Number(match[2]);
      const endYear = endShort < 100 ? Math.floor(startYear / 100) * 100 + endShort : endShort;
      if (schoolEndYear !== null && endYear < schoolEndYear) {
        return true;
      }
    }

    if (!sawAcademicSpan && readYear !== null && !SINCE_OR_TERM_CONTEXT_RE.test(heading)) {
      for (const match of heading.matchAll(STANDALONE_YEAR_RE)) {
        const year = Number(match[1]);
        if (year < readYear && schoolEndYear !== null && year + 1 < schoolEndYear) {
          return true;
        }
      }
    }
  }
  return false;
}

function neutralizeCurrentSchoolYearHeading(html: string, readOn: string): string {
  const schoolEndYear = currentSchoolYearEnd(readOn);
  if (schoolEndYear === null) return html;
  const startYear = schoolEndYear - 1;
  const shortEnd = String(schoolEndYear).slice(-2);
  const currentSpanRe = new RegExp(
    `\\b${String(startYear)}\\s*[-–—/]\\s*(?:${String(schoolEndYear)}|${shortEnd})\\b`,
    'gu',
  );
  return html.replace(currentSpanRe, '');
}

export type OkSchoolBoardPageStatus =
  'ok' | 'bot_challenge' | 'stale_page' | 'not_board_page' | 'too_few' | 'mixed_page';

export type OkExtractedBoardMember = {
  readonly name: string;
  readonly holder: HolderName;
  readonly role: string | null;
  readonly seat: string | null;
};

export type OkSchoolBoardPageExtraction = {
  readonly status: OkSchoolBoardPageStatus;
  readonly trimmedAtSkipToContent: boolean;
  readonly isFullBoard: boolean;
  readonly members: readonly OkExtractedBoardMember[];
  readonly scrubbedLines: readonly string[];
};

export type OkSchoolBoardPageInput = {
  readonly districtName: string;
  readonly county: string;
  readonly officeType?: 'SBI' | 'SBD' | 'TBD';
  /** Expected elected board size (5 for most independent districts, 3 for elementary districts). */
  readonly expectedSeats?: number;
  readonly html: string;
  readonly sourceUrl: string;
  readonly readOn: string;
};

function cleanBoardMemberName(raw: string): HolderName | null {
  const scrubbed = scrubPiiText(raw).text;
  const cleaned = words(scrubbed)
    .replace(/^(?:(?:Dr|Mr|Ms|Mrs|Miss|Rev|Hon)\.?\s+)+/iu, '')
    .replace(/,?\s+(?:Ed\.?D\.?|Ph\.?D\.?|M\.?D\.?|J\.?D\.?|D\.?O\.?|Esq\.?|CPA|RN)$/iu, '')
    .trim();
  if (cleaned === '' || containsPii(cleaned) || looksPersonal(cleaned)) return null;
  const holder = holderName(cleaned);
  if (
    holder === null ||
    holder.first === null ||
    holder.last === null ||
    hasUnsafeComma(cleaned, holder)
  ) {
    return null;
  }
  return holder;
}

/**
 * Extracts sitting board members from an Oklahoma school district's HTML board page:
 * refuses bot checks and stale past-year pages, trims Smart Sites menus at `skiptocontent`,
 * strips all personal contact strings, and validates the governing-body context via
 * `parseSchoolBoardLines` and `guardBoardPage`.
 */
export function extractOkSchoolBoardPage(
  input: OkSchoolBoardPageInput,
): OkSchoolBoardPageExtraction {
  if (isBotChallengeHtml(input.html)) {
    return {
      status: 'bot_challenge',
      trimmedAtSkipToContent: false,
      isFullBoard: false,
      members: [],
      scrubbedLines: [],
    };
  }

  const trimmed = trimSmartSitesMenu(input.html);
  if (isStaleSchoolBoardPage(trimmed.html, input.readOn)) {
    return {
      status: 'stale_page',
      trimmedAtSkipToContent: trimmed.trimmedAtSkipToContent,
      isFullBoard: false,
      members: [],
      scrubbedLines: [],
    };
  }

  // Strip contact info and hidden/nav elements to build clean visible text lines.
  const $ = load(trimmed.html);
  $(
    'script, style, noscript, svg, nav, footer, header, select, del, s, strike, [hidden], [aria-hidden="true"], .hidden, .d-none',
  ).remove();
  const scrubbedLines = scrubPiiText($.root().text())
    .text.split('\n')
    .map((line) => words(line))
    .filter((line) => line !== '' && !containsPii(line) && !looksPersonal(line));

  const minFullSeats = input.expectedSeats ?? (input.officeType === 'SBD' ? 3 : 5);

  // Path 1: Winner-free structured visible-line parser (`school-board-lines`).
  const normalizedForLineParser = neutralizeCurrentSchoolYearHeading(trimmed.html, input.readOn);
  const lineParsed = parseSchoolBoardLines(normalizedForLineParser, { today: input.readOn });
  if (lineParsed.status === 'ok') {
    const members: OkExtractedBoardMember[] = [];
    for (const member of lineParsed.members) {
      const holder = cleanBoardMemberName(member.name);
      if (holder === null) continue;
      const seatMatch = SEAT_FROM_ROLE_RE.exec(member.roleLine);
      const seat =
        member.seat ?? (seatMatch?.[1] !== undefined ? `Office No. ${seatMatch[1]}` : null);
      const role = containsPii(member.roleLine) ? null : words(member.roleLine);
      members.push({ name: holder.full, holder, role, seat });
    }
    if (members.length >= 3) {
      const isFullBoard =
        input.expectedSeats !== undefined
          ? members.length === input.expectedSeats
          : members.length >= minFullSeats && members.length <= 7;
      return {
        status: 'ok',
        trimmedAtSkipToContent: trimmed.trimmedAtSkipToContent,
        isFullBoard,
        members,
        scrubbedLines,
      };
    }
  }

  // Path 2: DOM segment name extraction verified by `guardBoardPage` (handles plain tables/cards
  // where role words do not sit at a fixed offset from each member name).
  const parsedPage = buildBoardPage({
    url: input.sourceUrl,
    html: trimmed.html,
    kind: 'school',
  });
  const rawCandidates = extractNameCandidates(parsedPage.segments);
  const guarded = guardBoardPage({
    unit: {
      name: input.districtName,
      kind: 'school',
      state: 'OK',
      website: input.sourceUrl,
      county: input.county,
      provenElected: true,
    },
    page: parsedPage,
    rows: rawCandidates.map((cand) => ({
      name: cand.name,
      nameKey: cand.key,
      segmentIndex: cand.segmentIndex,
      charStart: cand.charStart,
      charEnd: cand.charEnd,
    })),
    minRows: 3,
  });

  if (!guarded.accepted) {
    if (
      guarded.reason === 'page_does_not_name_board_kind' ||
      guarded.reason === 'another_board' ||
      guarded.reason === 'page_says_appointed' ||
      guarded.reason === 'page_does_not_name_government' ||
      guarded.reason === 'site_belongs_to_another_government'
    ) {
      return {
        status: 'not_board_page',
        trimmedAtSkipToContent: trimmed.trimmedAtSkipToContent,
        isFullBoard: false,
        members: [],
        scrubbedLines,
      };
    }
    return {
      status: lineParsed.status === 'mixed_page' ? 'mixed_page' : 'too_few',
      trimmedAtSkipToContent: trimmed.trimmedAtSkipToContent,
      isFullBoard: false,
      members: [],
      scrubbedLines,
    };
  }

  const seen = new Set<string>();
  const members: OkExtractedBoardMember[] = [];
  for (const row of guarded.keptRows) {
    const holder = cleanBoardMemberName(row.name);
    if (holder === null) continue;
    const key = holder.full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const segText = parsedPage.segments[row.segmentIndex]?.text ?? '';
    const seatMatch = SEAT_FROM_ROLE_RE.exec(segText);
    const seat = seatMatch?.[1] !== undefined ? `Office No. ${seatMatch[1]}` : null;
    members.push({
      name: holder.full,
      holder,
      role: null,
      seat,
    });
  }

  if (members.length < 3 || members.length > 13) {
    return {
      status: members.length > 13 ? 'mixed_page' : 'too_few',
      trimmedAtSkipToContent: trimmed.trimmedAtSkipToContent,
      isFullBoard: false,
      members: [],
      scrubbedLines,
    };
  }

  const isFullBoard =
    input.expectedSeats !== undefined
      ? members.length === input.expectedSeats
      : members.length >= minFullSeats && members.length <= 7;

  return {
    status: 'ok',
    trimmedAtSkipToContent: trimmed.trimmedAtSkipToContent,
    isFullBoard,
    members,
    scrubbedLines,
  };
}

export type OkSettledContest = {
  readonly filingCounty: string;
  readonly entityName: string;
  readonly officeType: 'SBI' | 'SBD' | 'TBD';
  readonly seatLabel: string;
  readonly seatNumber: number | null;
  readonly candidateName: string;
  readonly matchedBoardName: string;
  readonly electionDate: string | null;
  readonly electionYear: number;
  readonly termEndDate: string | null;
  readonly unexpired: boolean;
  readonly alreadyShownAsPresident: boolean;
};

export type OkAmbiguousContest = {
  readonly filingCounty: string;
  readonly entityName: string;
  readonly seatLabel: string;
  readonly matchedCandidates: readonly string[];
};

export type OkConfirmedSoleFiler = {
  readonly filingCounty: string;
  readonly entityName: string;
  readonly officeType: 'SBI' | 'SBD' | 'TBD';
  readonly seatLabel: string;
  readonly seatNumber: number | null;
  readonly candidateName: string;
  readonly matchedBoardName: string;
  readonly electionDate: string | null;
  readonly termEndDate: string | null;
  readonly alreadyShownAsPresident: boolean;
};

export type OkHeldSoleFilerReason =
  | 'unexpired_term_replacement_filed'
  | 'missing_from_full_board_page'
  | 'missing_board_roster'
  | 'partial_board_roster'
  | 'stale_board_roster';

export type OkHeldSoleFiler = {
  readonly filingCounty: string;
  readonly entityName: string;
  readonly officeType: 'SBI' | 'SBD' | 'TBD';
  readonly seatLabel: string;
  readonly seatNumber: number | null;
  readonly candidateName: string;
  readonly filingDate?: string | null;
  readonly electionDate: string | null;
  readonly primaryElectionDate?: string | null;
  readonly reason: OkHeldSoleFilerReason;
  readonly note: string;
};

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

function formatBallotDate(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(isoDate);
  if (m === null) return isoDate;
  const monthName = MONTH_NAMES[Number(m[2]) - 1];
  if (monthName === undefined) return isoDate;
  return `${String(Number(m[3]))} ${monthName} ${m[1] ?? ''}`;
}

function replacementHeldNote(ballotDate: string | null, primaryDate?: string | null): string {
  if (ballotDate !== null) {
    return `filled by appointment, on the ballot ${formatBallotDate(ballotDate)}`;
  }
  if (primaryDate !== undefined && primaryDate !== null) {
    return `filled by appointment, primary scheduled ${formatBallotDate(primaryDate)}`;
  }
  return 'filled by appointment, pending election/certificate';
}

function missingFromBoardNote(electionDate: string | null, electionYear?: number): string {
  const year = electionDate !== null ? electionDate.slice(0, 4) : String(electionYear ?? '');
  return year !== ''
    ? `elected in ${year}, no longer on the board page`
    : 'sole filer no longer on the board page';
}

function unverifiedRosterHoldNote(
  reason: 'missing_board_roster' | 'partial_board_roster' | 'stale_board_roster',
  filingDate: string,
): string {
  switch (reason) {
    case 'missing_board_roster':
      return `sole filer (${filingDate}) held pending official declaration, certificate, or full board roster`;
    case 'partial_board_roster':
      return `sole filer (${filingDate}) held: board roster is partial and cannot verify seating without declaration or certificate`;
    case 'stale_board_roster':
      return `sole filer (${filingDate}) held: board roster is stale and cannot verify seating without declaration, certificate, or successor roster`;
  }
}

function normalizedSeatHoldToken(seatOrDesc: string, seatNumber?: number | null): string {
  if (seatNumber !== undefined && seatNumber !== null) {
    return `seat:${String(seatNumber)}`;
  }
  const match = SEAT_FROM_ROLE_RE.exec(seatOrDesc);
  if (match?.[1] !== undefined) {
    return `seat:${String(Number(match[1]))}`;
  }
  return words(seatOrDesc).toLowerCase();
}

function normalizedPersonHoldToken(name: string): string {
  const parts = parsePersonNameParts(name);
  if (parts.tokens.length >= 2) {
    return parts.tokens.join(' ');
  }
  return words(name).toLowerCase();
}

export type OkConfirmedUnexpiredReplacement = {
  readonly filingCounty: string;
  readonly entityName: string;
  readonly officeType: 'SBI' | 'SBD' | 'TBD';
  readonly seatLabel: string;
  readonly seatNumber: number | null;
  readonly candidateName: string;
  readonly matchedBoardName: string;
  readonly unexpiredElectionDate: string | null;
  readonly priorDepartedName: string | null;
  readonly alreadyShownAsPresident: boolean;
};

export type OkSchoolBoardJoinResult = {
  readonly districtName: string;
  readonly county: string;
  readonly pageStatus: OkSchoolBoardPageStatus;
  readonly isFullBoard: boolean;
  readonly boardMembers: readonly OkExtractedBoardMember[];
  readonly settledContests: readonly OkSettledContest[];
  readonly ambiguousContests: readonly OkAmbiguousContest[];
  readonly confirmedSoleFilers: readonly OkConfirmedSoleFiler[];
  readonly heldSoleFilers: readonly OkHeldSoleFiler[];
  readonly unverifiedSoleFilers: readonly OkSchoolContest[];
  readonly confirmedUnexpiredReplacements: readonly OkConfirmedUnexpiredReplacement[];
  readonly unmatchedPageMembers: readonly OkExtractedBoardMember[];
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
};

function matchesAnyName(candidate: string, names: readonly string[]): boolean {
  return names.some((name) => okBoardPersonMatches(candidate, name));
}

function formatCountyLabel(rawCounty: string): string {
  const cleaned = words(rawCounty)
    .replace(/\s+county$/iu, '')
    .trim();
  if (cleaned === '') return 'Oklahoma';
  const titled = cleaned
    .split(' ')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(' ')
    .replace(/\bMc([a-z])/gu, (_, ch: string) => `Mc${ch.toUpperCase()}`);
  return `${titled} County`;
}

/**
 * Joins one Oklahoma school district's public board page with Oklahoma State Election Board
 * filing contests keyed by `(county, district)`:
 * - Settles contested seats when exactly one filed candidate stands on the board page.
 * - Verifies sole filers against full board pages (holding sole filers absent from a full board).
 * - Holds any prior sole filer whose seat has a pending unexpired-term replacement filing, and
 *   seats a pending unexpired-term filer early only when the current board page confirms them.
 */
export function joinOkSchoolBoardWithFilings(
  page: OkSchoolBoardPageInput,
  filings: Uint8Array | readonly OkSchoolContest[],
  options: {
    readonly asOf: string;
    readonly upcomingCutoffDate?: string;
    readonly existingPresidentNames?: readonly string[];
    readonly directory?: string;
  },
): OkSchoolBoardJoinResult {
  const directory = options.directory ?? OK_SCHOOL_BOARDS.key;
  const contests =
    filings instanceof Uint8Array
      ? extractOkSchoolContests(filings, {
          asOf: options.asOf,
          ...(options.upcomingCutoffDate === undefined
            ? {}
            : { upcomingCutoffDate: options.upcomingCutoffDate }),
        })
      : filings;

  const targetKey = okDistrictCountyKey(page.county, page.districtName);
  const districtContests = contests.filter(
    (c) => okDistrictCountyKey(c.filingCounty, c.entityName) === targetKey,
  );

  const extracted = extractOkSchoolBoardPage(page);
  const presidents = options.existingPresidentNames ?? [];

  const settledContests: OkSettledContest[] = [];
  const ambiguousContests: OkAmbiguousContest[] = [];
  const confirmedSoleFilers: OkConfirmedSoleFiler[] = [];
  const heldSoleFilers: OkHeldSoleFiler[] = [];
  const unverifiedSoleFilers: OkSchoolContest[] = [];
  const confirmedUnexpiredReplacements: OkConfirmedUnexpiredReplacement[] = [];

  const matchedBoardIndices = new Set<number>();
  const rawRows: DirectoryRow[] = [];
  const countyLabel = formatCountyLabel(page.county);

  const findBoardMatches = (
    candidateName: string,
  ): readonly { readonly index: number; readonly member: OkExtractedBoardMember }[] => {
    const hits: { readonly index: number; readonly member: OkExtractedBoardMember }[] = [];
    for (let i = 0; i < extracted.members.length; i += 1) {
      const member = extracted.members[i];
      if (member !== undefined && okBoardPersonMatches(candidateName, member.name)) {
        hits.push({ index: i, member });
      }
    }
    return hits;
  };

  for (const contest of districtContests) {
    const completed = contest.latestCompleted;

    // 1. Replaced-member unexpired-term guard: hold any prior sole filer when another person has
    //    filed for the unexpired remainder of the same running term.
    if (contest.hasReplacedMember) {
      let priorDepartedName: string | null = null;
      const oldHitIndices = new Set<number>();
      const ballotDate = contest.pendingUnexpired?.electionDate ?? completed?.electionDate ?? null;
      const primaryDate = contest.pendingUnexpired?.primaryElectionDate ?? null;
      if (completed !== null && !completed.contested && completed.filers[0] !== undefined) {
        priorDepartedName = completed.filers[0];
        heldSoleFilers.push({
          filingCounty: contest.filingCounty,
          entityName: contest.entityName,
          officeType: contest.officeType,
          seatLabel: contest.seatLabel,
          seatNumber: contest.seatNumber,
          candidateName: priorDepartedName,
          filingDate: completed.filingDate,
          electionDate: completed.electionDate,
          primaryElectionDate: primaryDate,
          reason: 'unexpired_term_replacement_filed',
          note: replacementHeldNote(ballotDate, primaryDate),
        });
        if (extracted.status === 'ok') {
          const oldHits = findBoardMatches(priorDepartedName);
          for (const hit of oldHits) {
            oldHitIndices.add(hit.index);
            matchedBoardIndices.add(hit.index);
          }
        }
      }

      if (extracted.status === 'ok' && contest.pendingUnexpired !== null) {
        const matchedNew: {
          readonly candidateName: string;
          readonly index: number;
          readonly member: OkExtractedBoardMember;
        }[] = [];
        for (const filer of contest.pendingUnexpired.filers) {
          const hits = findBoardMatches(filer);
          if (hits.length === 1 && hits[0] !== undefined) {
            matchedNew.push({
              candidateName: filer,
              index: hits[0].index,
              member: hits[0].member,
            });
          }
        }
        // Seat the new unexpired-term filer only when the current board page confirms exactly one
        // replacement filer and the departed member is not still sitting in a different slot
        // (allowing a replaced or renamed member whose hyphenated surname matches the same slot).
        const hit = matchedNew.length === 1 ? matchedNew[0] : undefined;
        const oldMemberInOtherSlot =
          hit === undefined
            ? oldHitIndices.size > 0
            : [...oldHitIndices].some((idx) => idx !== hit.index);
        if (hit !== undefined && !oldMemberInOtherSlot) {
          matchedBoardIndices.add(hit.index);
          const alreadyShownAsPresident = matchesAnyName(hit.member.name, presidents);
          confirmedUnexpiredReplacements.push({
            filingCounty: contest.filingCounty,
            entityName: contest.entityName,
            officeType: contest.officeType,
            seatLabel: contest.seatLabel,
            seatNumber: contest.seatNumber,
            candidateName: hit.candidateName,
            matchedBoardName: hit.member.name,
            unexpiredElectionDate: contest.pendingUnexpired.electionDate,
            priorDepartedName,
            alreadyShownAsPresident,
          });
          rawRows.push(
            directoryRow({
              directory,
              unit: {
                state: 'OK',
                name: page.districtName,
                kind: 'school_district',
                county: countyLabel,
              },
              officeTitle: contest.officeLabel,
              bodyName: 'Board of Education',
              seat: contest.seatLabel,
              holder: hit.member.holder,
              role: hit.member.role,
              termEnd: contest.pendingUnexpired.electionDate,
              selection: 'appointed',
              sourceUrl: page.sourceUrl,
              quote: words(
                `${page.districtName} (${countyLabel}) | ${contest.seatLabel} | ${hit.member.name} | unexpired term filing confirmed on board page`,
              ),
              readOn: page.readOn,
            }),
          );
        }
      }
      continue;
    }

    if (completed === null) continue;

    // 2. Contested completed chair: settled when exactly one filed candidate stands on the page.
    if (completed.contested) {
      if (extracted.status !== 'ok') continue;
      const matched: {
        readonly candidateName: string;
        readonly index: number;
        readonly member: OkExtractedBoardMember;
      }[] = [];
      for (const filer of completed.filers) {
        const hits = findBoardMatches(filer);
        if (hits.length >= 1 && hits[0] !== undefined) {
          matched.push({ candidateName: filer, index: hits[0].index, member: hits[0].member });
        }
      }
      if (matched.length === 1 && matched[0] !== undefined) {
        const winner = matched[0];
        matchedBoardIndices.add(winner.index);
        const alreadyShownAsPresident = matchesAnyName(winner.member.name, presidents);
        settledContests.push({
          filingCounty: contest.filingCounty,
          entityName: contest.entityName,
          officeType: contest.officeType,
          seatLabel: contest.seatLabel,
          seatNumber: contest.seatNumber,
          candidateName: winner.candidateName,
          matchedBoardName: winner.member.name,
          electionDate: completed.electionDate,
          electionYear: completed.electionYear,
          termEndDate: completed.termEndDate,
          unexpired: completed.unexpired,
          alreadyShownAsPresident,
        });
        rawRows.push(
          directoryRow({
            directory,
            unit: {
              state: 'OK',
              name: page.districtName,
              kind: 'school_district',
              county: countyLabel,
            },
            officeTitle: contest.officeLabel,
            bodyName: 'Board of Education',
            seat: contest.seatLabel,
            holder: winner.member.holder,
            role: winner.member.role,
            termEnd: completed.termEndDate,
            selection: 'elected',
            sourceUrl: page.sourceUrl,
            quote: words(
              `${page.districtName} (${countyLabel}) | ${contest.seatLabel} | ${winner.member.name} | settled from ${String(completed.electionYear)} state filing`,
            ),
            readOn: page.readOn,
          }),
        );
      } else if (matched.length >= 2) {
        ambiguousContests.push({
          filingCounty: contest.filingCounty,
          entityName: contest.entityName,
          seatLabel: contest.seatLabel,
          matchedCandidates: matched.map((m) => m.candidateName),
        });
      }
      continue;
    }

    // 3. Unopposed completed chair (sole filer): verify against full board page.
    const soleFiler = completed.filers[0];
    if (soleFiler === undefined) continue;
    if (extracted.status === 'ok') {
      const hits = findBoardMatches(soleFiler);
      if (hits.length >= 1 && hits[0] !== undefined) {
        const hit = hits[0];
        matchedBoardIndices.add(hit.index);
        const alreadyShownAsPresident = matchesAnyName(hit.member.name, presidents);
        confirmedSoleFilers.push({
          filingCounty: contest.filingCounty,
          entityName: contest.entityName,
          officeType: contest.officeType,
          seatLabel: contest.seatLabel,
          seatNumber: contest.seatNumber,
          candidateName: soleFiler,
          matchedBoardName: hit.member.name,
          electionDate: completed.electionDate,
          termEndDate: completed.termEndDate,
          alreadyShownAsPresident,
        });
        rawRows.push(
          directoryRow({
            directory,
            unit: {
              state: 'OK',
              name: page.districtName,
              kind: 'school_district',
              county: countyLabel,
            },
            officeTitle: contest.officeLabel,
            bodyName: 'Board of Education',
            seat: contest.seatLabel,
            holder: hit.member.holder,
            role: hit.member.role,
            termEnd: completed.termEndDate,
            selection: 'elected',
            sourceUrl: page.sourceUrl,
            quote: words(
              `${page.districtName} (${countyLabel}) | ${contest.seatLabel} | ${hit.member.name} | sole filer confirmed on board page`,
            ),
            readOn: page.readOn,
          }),
        );
      } else if (extracted.isFullBoard) {
        // Full board page does not list the prior sole filer: the current board page wins.
        heldSoleFilers.push({
          filingCounty: contest.filingCounty,
          entityName: contest.entityName,
          officeType: contest.officeType,
          seatLabel: contest.seatLabel,
          seatNumber: contest.seatNumber,
          candidateName: soleFiler,
          filingDate: completed.filingDate,
          electionDate: completed.electionDate,
          primaryElectionDate: completed.primaryElectionDate,
          reason: 'missing_from_full_board_page',
          note: missingFromBoardNote(completed.electionDate, completed.electionYear),
        });
      } else {
        unverifiedSoleFilers.push(contest);
      }
    } else {
      unverifiedSoleFilers.push(contest);
    }
  }

  // Remaining board members on a verified page whose seats had no matching older filing in the
  // extract (for example, seats elected prior to the filing window or filled by appointment).
  const unmatchedPageMembers: OkExtractedBoardMember[] = [];
  if (extracted.status === 'ok') {
    for (let i = 0; i < extracted.members.length; i += 1) {
      if (matchedBoardIndices.has(i)) continue;
      const member = extracted.members[i];
      if (member === undefined) continue;
      unmatchedPageMembers.push(member);
      rawRows.push(
        directoryRow({
          directory,
          unit: {
            state: 'OK',
            name: page.districtName,
            kind: 'school_district',
            county: countyLabel,
          },
          officeTitle:
            page.officeType === 'SBD'
              ? 'Elementary School Board Member'
              : page.officeType === 'TBD'
                ? 'Technology Center Board Member'
                : 'School Board Member',
          bodyName: 'Board of Education',
          seat: member.seat,
          holder: member.holder,
          role: member.role,
          selection: 'elected',
          sourceUrl: page.sourceUrl,
          quote: words(
            `${page.districtName} (${countyLabel}) | ${member.role ?? 'Board Member'} | ${member.name}`,
          ),
          readOn: page.readOn,
        }),
      );
    }
  }

  rawRows.sort(
    (a, b) =>
      byteOrder(a.unit.county ?? '', b.unit.county ?? '') ||
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.seat ?? '', b.seat ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  const cleaned = cleanRows(rawRows);

  return {
    districtName: page.districtName,
    county: page.county,
    pageStatus: extracted.status,
    isFullBoard: extracted.isFullBoard,
    boardMembers: extracted.members,
    settledContests,
    ambiguousContests,
    confirmedSoleFilers,
    heldSoleFilers,
    unverifiedSoleFilers,
    confirmedUnexpiredReplacements,
    unmatchedPageMembers,
    rows: cleaned.rows,
    droppedContact: cleaned.droppedContact,
  };
}

export type OkGuardedBatchResult = {
  readonly retainedSoleFilers: readonly OkUnopposedOfficial[];
  readonly heldSoleFilers: readonly OkHeldSoleFiler[];
  readonly settledContests: readonly OkSettledContest[];
  readonly ambiguousContests: readonly OkAmbiguousContest[];
  readonly confirmedUnexpiredReplacements: readonly OkConfirmedUnexpiredReplacement[];
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
};

/**
 * Applies both the unexpired-term replacement guard and full board-page verification across an
 * Oklahoma filing extract and a batch of district board pages.
 */
export function guardOkUnopposedWithBoardPages(
  filingsRaw: Uint8Array,
  pages: readonly OkSchoolBoardPageInput[],
  options: {
    readonly asOf: string;
    readonly upcomingCutoffDate?: string;
    readonly directory?: string;
  },
): OkGuardedBatchResult {
  const unopposed = extractOkUnopposedOfficials(filingsRaw, options);
  const contests = extractOkSchoolContests(filingsRaw, options);

  const heldSoleFilers: OkHeldSoleFiler[] = [];
  const settledContests: OkSettledContest[] = [];
  const ambiguousContests: OkAmbiguousContest[] = [];
  const confirmedUnexpiredReplacements: OkConfirmedUnexpiredReplacement[] = [];
  const allRows: DirectoryRow[] = [];
  let droppedContact = 0;

  const heldKeySet = new Set<string>();
  const seatHoldKey = (
    county: string,
    entity: string,
    seatOrDesc: string,
    name: string,
    seatNumber?: number | null,
  ): string =>
    `${okDistrictCountyKey(county, entity)}|${normalizedSeatHoldToken(seatOrDesc, seatNumber)}|${normalizedPersonHoldToken(name)}`;

  // Seed with every prior sole filer held by an unexpired-term replacement filing, even for
  // districts whose board page was not fetched.
  for (const held of unopposed.heldReplacedOfficials) {
    const key = seatHoldKey(
      held.filingCounty,
      held.entityName,
      held.officeDescription,
      held.priorCandidateName,
    );
    heldKeySet.add(key);
    heldSoleFilers.push({
      filingCounty: held.filingCounty,
      entityName: held.entityName,
      officeType: held.officeType === 'SBD' || held.officeType === 'TBD' ? held.officeType : 'SBI',
      seatLabel: held.officeDescription,
      seatNumber: null,
      candidateName: held.priorCandidateName,
      filingDate: held.priorFilingDate,
      electionDate: null,
      primaryElectionDate: held.primaryElectionDate,
      reason: 'unexpired_term_replacement_filed',
      note: replacementHeldNote(held.generalElectionDate, held.primaryElectionDate),
    });
  }

  for (const page of pages) {
    const joined = joinOkSchoolBoardWithFilings(page, contests, options);
    settledContests.push(...joined.settledContests);
    ambiguousContests.push(...joined.ambiguousContests);
    confirmedUnexpiredReplacements.push(...joined.confirmedUnexpiredReplacements);
    allRows.push(...joined.rows);
    droppedContact += joined.droppedContact;

    for (const held of joined.heldSoleFilers) {
      const key = seatHoldKey(
        held.filingCounty,
        held.entityName,
        held.seatLabel,
        held.candidateName,
        held.seatNumber,
      );
      if (!heldKeySet.has(key)) {
        heldKeySet.add(key);
        heldSoleFilers.push(held);
      }
    }
  }

  const retainedSoleFilers = unopposed.officials.filter((official) => {
    const key = seatHoldKey(
      official.filingCounty,
      official.entityName,
      official.officeDescription,
      official.candidateName,
    );
    return !heldKeySet.has(key);
  });

  allRows.sort(
    (a, b) =>
      byteOrder(a.unit.county ?? '', b.unit.county ?? '') ||
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.seat ?? '', b.seat ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );

  return {
    retainedSoleFilers,
    heldSoleFilers,
    settledContests,
    ambiguousContests,
    confirmedUnexpiredReplacements,
    rows: allRows,
    droppedContact,
  };
}

export type OkSchoolBoardPageTarget = {
  readonly districtName: string;
  readonly county: string;
  readonly officeType?: 'SBI' | 'SBD' | 'TBD';
  readonly expectedSeats?: number;
  readonly url: string;
};

/** Pre-extracted current board roster for one Oklahoma school district (keyed by county and district). */
export type OkDistrictBoardRoster = {
  readonly members: readonly string[];
  readonly isFullBoard: boolean;
  /** True when the board roster is known to be stale (prior school year / archived). */
  readonly isStale?: boolean;
  readonly sourceUrl?: string | null;
};

export type OkVerifiedSoleFilersResult = {
  readonly retainedOfficials: readonly OkUnopposedOfficial[];
  readonly heldSoleFilers: readonly OkHeldSoleFiler[];
  readonly confirmedUnexpiredReplacements: readonly OkConfirmedUnexpiredReplacement[];
};

/**
 * Verifies Oklahoma sole filers against already-extracted district board rosters (for example,
 * from stage 9 school-board readers), failing closed when roster verification is unavailable:
 * - Always holds prior sole filers whose chair has an unexpired-term replacement filing.
 * - Confirms a pending unexpired-term filer only when a non-stale district board roster prints
 *   the name (allowing a renamed/hyphenated surname on the same slot while rejecting outdated rosters).
 * - Holds any school sole filer when the district board roster is missing, partial
 *   (`!roster.isFullBoard`), or stale (`roster.isStale === true`) — never retaining unverified
 *   filing-subtraction sole filers as confirmed seated officials.
 * - Holds any school sole filer absent from a verified full board roster (contradictory full roster).
 */
export function verifyOkSoleFilersWithBoardRoster(
  filingsRaw: Uint8Array,
  boardRosters: ReadonlyMap<string, OkDistrictBoardRoster>,
  options: {
    readonly asOf: string;
    readonly upcomingCutoffDate?: string;
    readonly includeSenate?: boolean;
  },
): OkVerifiedSoleFilersResult {
  const unopposed = extractOkUnopposedOfficials(filingsRaw, {
    asOf: options.asOf,
    ...(options.upcomingCutoffDate === undefined
      ? {}
      : { upcomingCutoffDate: options.upcomingCutoffDate }),
    ...(options.includeSenate === undefined ? {} : { includeSenate: options.includeSenate }),
  });
  const contests = extractOkSchoolContests(filingsRaw, {
    asOf: options.asOf,
    ...(options.upcomingCutoffDate === undefined
      ? {}
      : { upcomingCutoffDate: options.upcomingCutoffDate }),
  });

  const heldSoleFilers: OkHeldSoleFiler[] = [];
  const confirmedUnexpiredReplacements: OkConfirmedUnexpiredReplacement[] = [];
  const heldKeySet = new Set<string>();
  const seatHoldKey = (
    county: string,
    entity: string,
    seatOrDesc: string,
    name: string,
    seatNumber?: number | null,
  ): string =>
    `${okDistrictCountyKey(county, entity)}|${normalizedSeatHoldToken(seatOrDesc, seatNumber)}|${normalizedPersonHoldToken(name)}`;

  for (const held of unopposed.heldReplacedOfficials) {
    const key = seatHoldKey(
      held.filingCounty,
      held.entityName,
      held.officeDescription,
      held.priorCandidateName,
    );
    heldKeySet.add(key);
    heldSoleFilers.push({
      filingCounty: held.filingCounty,
      entityName: held.entityName,
      officeType: held.officeType === 'SBD' || held.officeType === 'TBD' ? held.officeType : 'SBI',
      seatLabel: held.officeDescription,
      seatNumber: null,
      candidateName: held.priorCandidateName,
      filingDate: held.priorFilingDate,
      electionDate: null,
      primaryElectionDate: held.primaryElectionDate,
      reason: 'unexpired_term_replacement_filed',
      note: replacementHeldNote(held.generalElectionDate, held.primaryElectionDate),
    });
  }

  for (const contest of contests) {
    const roster = boardRosters.get(okDistrictCountyKey(contest.filingCounty, contest.entityName));
    const completed = contest.latestCompleted;

    if (contest.hasReplacedMember) {
      const priorDepartedName =
        completed !== null && !completed.contested ? (completed.filers[0] ?? null) : null;
      if (roster !== undefined && roster.isStale !== true && contest.pendingUnexpired !== null) {
        const oldIndices = new Set<number>();
        if (priorDepartedName !== null) {
          for (let i = 0; i < roster.members.length; i += 1) {
            const name = roster.members[i];
            if (name !== undefined && okBoardPersonMatches(priorDepartedName, name)) {
              oldIndices.add(i);
            }
          }
        }
        const matchedNew: {
          readonly candidateName: string;
          readonly index: number;
          readonly matchedBoardName: string;
        }[] = [];
        for (const filer of contest.pendingUnexpired.filers) {
          const hits: { readonly index: number; readonly name: string }[] = [];
          for (let i = 0; i < roster.members.length; i += 1) {
            const name = roster.members[i];
            if (name !== undefined && okBoardPersonMatches(filer, name)) {
              hits.push({ index: i, name });
            }
          }
          if (hits.length === 1 && hits[0] !== undefined) {
            matchedNew.push({
              candidateName: filer,
              index: hits[0].index,
              matchedBoardName: hits[0].name,
            });
          }
        }
        const hit = matchedNew.length === 1 ? matchedNew[0] : undefined;
        const oldInOtherSlot =
          hit === undefined
            ? oldIndices.size > 0
            : [...oldIndices].some((idx) => idx !== hit.index);
        if (hit !== undefined && !oldInOtherSlot) {
          confirmedUnexpiredReplacements.push({
            filingCounty: contest.filingCounty,
            entityName: contest.entityName,
            officeType: contest.officeType,
            seatLabel: contest.seatLabel,
            seatNumber: contest.seatNumber,
            candidateName: hit.candidateName,
            matchedBoardName: hit.matchedBoardName,
            unexpiredElectionDate: contest.pendingUnexpired.electionDate,
            priorDepartedName,
            alreadyShownAsPresident: false,
          });
        }
      }
      continue;
    }

    if (completed === null || completed.contested) continue;
    const soleFiler = completed.filers[0];
    if (soleFiler === undefined) continue;

    // Fail closed: when the sole evidence is filing subtraction and the board roster is missing,
    // stale, or partial, hold the sole filer for review instead of retaining as confirmed seated.
    if (roster === undefined || roster.isStale === true || !roster.isFullBoard) {
      const reason: 'missing_board_roster' | 'partial_board_roster' | 'stale_board_roster' =
        roster === undefined
          ? 'missing_board_roster'
          : roster.isStale === true
            ? 'stale_board_roster'
            : 'partial_board_roster';
      const key = seatHoldKey(
        contest.filingCounty,
        contest.entityName,
        contest.seatLabel,
        soleFiler,
        contest.seatNumber,
      );
      if (!heldKeySet.has(key)) {
        heldKeySet.add(key);
        heldSoleFilers.push({
          filingCounty: contest.filingCounty,
          entityName: contest.entityName,
          officeType: contest.officeType,
          seatLabel: contest.seatLabel,
          seatNumber: contest.seatNumber,
          candidateName: soleFiler,
          filingDate: completed.filingDate,
          electionDate: completed.electionDate,
          primaryElectionDate: completed.primaryElectionDate,
          reason,
          note: unverifiedRosterHoldNote(reason, completed.filingDate),
        });
      }
      continue;
    }

    const listedOnBoard = roster.members.some((name) => okBoardPersonMatches(soleFiler, name));
    if (!listedOnBoard) {
      const key = seatHoldKey(
        contest.filingCounty,
        contest.entityName,
        contest.seatLabel,
        soleFiler,
        contest.seatNumber,
      );
      if (!heldKeySet.has(key)) {
        heldKeySet.add(key);
        heldSoleFilers.push({
          filingCounty: contest.filingCounty,
          entityName: contest.entityName,
          officeType: contest.officeType,
          seatLabel: contest.seatLabel,
          seatNumber: contest.seatNumber,
          candidateName: soleFiler,
          filingDate: completed.filingDate,
          electionDate: completed.electionDate,
          primaryElectionDate: completed.primaryElectionDate,
          reason: 'missing_from_full_board_page',
          note: missingFromBoardNote(completed.electionDate, completed.electionYear),
        });
      }
    }
  }

  const retainedOfficials = unopposed.officials.filter((official) => {
    const key = seatHoldKey(
      official.filingCounty,
      official.entityName,
      official.officeDescription,
      official.candidateName,
    );
    return !heldKeySet.has(key);
  });

  return {
    retainedOfficials,
    heldSoleFilers,
    confirmedUnexpiredReplacements,
  };
}

const BOARD_PAGE_PATH_RE = /\/(?:board(?:-of-education)?|school-board|boe|trustees)(?:\/|$|\?)/iu;

/**
 * Derives Oklahoma school board page targets from Stage 1 `school_district` jurisdictions whose
 * verified URL points directly to a board-of-education page, merged with any explicit targets.
 */
export function okSchoolBoardTargetsFromUnits(
  units: readonly BJurisdiction[] | undefined,
  extraTargets: readonly OkSchoolBoardPageTarget[] = [],
): readonly OkSchoolBoardPageTarget[] {
  const byKey = new Map<string, OkSchoolBoardPageTarget>();
  for (const target of extraTargets) {
    byKey.set(okDistrictCountyKey(target.county, target.districtName), target);
  }
  if (units === undefined || units.length === 0) {
    return [...byKey.values()];
  }
  const countyByKey = new Map<string, string>();
  for (const unit of units) {
    if (unit.state === 'OK' && unit.kind === 'county') {
      countyByKey.set(unit.source_key, unit.name);
    }
  }
  for (const unit of units) {
    if (unit.state !== 'OK' || unit.kind !== 'school_district' || unit.website === null) continue;
    if (!BOARD_PAGE_PATH_RE.test(unit.website)) continue;
    const county = unit.parent_key === null ? '' : (countyByKey.get(unit.parent_key) ?? '');
    if (county === '') continue;
    const key = okDistrictCountyKey(county, unit.name);
    if (!byKey.has(key)) {
      byKey.set(key, {
        districtName: unit.name,
        county,
        url: unit.website,
      });
    }
  }
  return [...byKey.values()].sort(
    (a, b) =>
      byteOrder(a.county.toLowerCase(), b.county.toLowerCase()) ||
      byteOrder(a.districtName.toLowerCase(), b.districtName.toLowerCase()),
  );
}

const EMPTY_OK_FILINGS_CSV = new TextEncoder().encode(
  `${OK_FILINGS_ALLOWED_COLUMNS.join(',')}\r\n`,
);

/**
 * Live Stage 9 directory reader for `ok-school-boards`: loads the newest archived Oklahoma state
 * filing extract from `ctx.bucket`, collects Oklahoma school board page targets from supplied
 * targets and stage 1 jurisdictions, and runs `readOkSchoolBoards` without bypassing bot checks.
 */
export async function readOkSchoolBoardsForState(
  ctx: RunContext,
  units?: readonly BJurisdiction[],
  options?: {
    readonly targets?: readonly OkSchoolBoardPageTarget[];
    readonly filingsRaw?: Uint8Array;
  },
): Promise<DirectoryRead> {
  const targets = okSchoolBoardTargetsFromUnits(units, options?.targets ?? []);
  if (targets.length === 0) {
    return {
      kind: 'not_found',
      directory: OK_SCHOOL_BOARDS.key,
      url: OK_SCHOOL_BOARDS_URL,
    };
  }
  let filingsRaw = options?.filingsRaw ?? null;
  if (filingsRaw === null) {
    const snapshot = await newestArchivedSnapshot(
      ctx.bucket,
      OK_FILINGS_STATE,
      OK_FILINGS_SOURCE_ID,
    );
    if (snapshot !== null) {
      filingsRaw = await ctx.bucket.getBytes(snapshot.bodyKey);
    }
  }
  return readOkSchoolBoards(ctx, targets, filingsRaw ?? EMPTY_OK_FILINGS_CSV);
}

/**
 * Fetches public Oklahoma school district board pages, skips bot-challenged sites without
 * attempting to bypass them, joins each readable page against the Oklahoma State Election Board
 * filing extract, and returns PII-scrubbed `DirectoryRead` rows.
 */
export async function readOkSchoolBoards(
  ctx: RunContext,
  targets: readonly OkSchoolBoardPageTarget[],
  filingsRaw: Uint8Array,
): Promise<DirectoryRead> {
  const directory = OK_SCHOOL_BOARDS.key;
  const contests = extractOkSchoolContests(filingsRaw, { asOf: ctx.today });
  const rows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let pagesRead = 0;
  let droppedContact = 0;
  let unread = 0;

  for (const target of targets) {
    const chunks: Uint8Array[] = [];
    const streamed = await ctx.fetcher.stream(
      {
        url: target.url,
        class: 'crawl',
        maxBytes: MAX_PAGE_BYTES,
        state: 'OK',
        transientStream: true,
      },
      async (body) => {
        for await (const chunk of body) {
          if (!(chunk instanceof Uint8Array)) return 'abort';
          chunks.push(chunk);
        }
        return 'done';
      },
    );
    if (streamed.kind !== 'streamed') {
      const failure = failureOf(target.url, streamed);
      if (failure.kind === 'refused' || streamed.kind === 'challenge') {
        refused.push(target.url);
      } else {
        failed.push(target.url);
      }
      continue;
    }
    if (streamed.aborted || streamed.status !== 200) {
      failed.push(streamed.finalUrl);
      continue;
    }

    pagesRead += 1;
    const html = Buffer.concat(chunks).toString('utf8');
    const joined = joinOkSchoolBoardWithFilings(
      {
        districtName: target.districtName,
        county: target.county,
        ...(target.officeType === undefined ? {} : { officeType: target.officeType }),
        ...(target.expectedSeats === undefined ? {} : { expectedSeats: target.expectedSeats }),
        html,
        sourceUrl: streamed.finalUrl,
        readOn: ctx.today,
      },
      contests,
      { asOf: ctx.today, directory },
    );

    if (joined.pageStatus === 'bot_challenge') {
      refused.push(streamed.finalUrl);
      continue;
    }
    if (joined.pageStatus !== 'ok') {
      unread += 1;
      continue;
    }
    rows.push(...joined.rows);
    droppedContact += joined.droppedContact;
  }

  rows.sort(
    (a, b) =>
      byteOrder(a.unit.county ?? '', b.unit.county ?? '') ||
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.seat ?? '', b.seat ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  const cleaned = cleanRows(rows);
  const totalDropped = droppedContact + cleaned.droppedContact;

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, pagesRead, totalDropped, unread),
    refused,
    failed,
    unreadLines: [],
  };
}
