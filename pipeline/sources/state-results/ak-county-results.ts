// Alaska local borough and municipal official election canvass PDF reader (`ak-county-results`):
// reads certified local canvass PDFs from Matanuska-Susitna Borough, Fairbanks North Star Borough,
// Kodiak Island Borough, City of Cordova, and City and Borough of Wrangell, delegating standard
// Dominion summary reports to `county-canvass-pdf.ts` and parsing municipal/borough clerk
// certificates with strict certification and winner-sanity guards.
import { load } from 'cheerio';
import type { ParseContext } from '../../filings/types.ts';
import { ForbiddenHostError } from '../../lib/fetch/errors.ts';
import { FetcherUnavailableError } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import { foldUnitName } from '../../stages/contests/resolve.ts';
import { kindFromSource } from './contest.ts';
import type {
  InventoryResolveContext,
  ResolvedResultContest,
  ResultContestSource,
} from './contest.ts';
import {
  cleanCanvassContestTitle,
  evaluateCanvassCertification,
  extractCanvassPdfLines,
  extractContestFlags,
  extractTermYears,
  parseCountyCanvassLines,
} from './county-canvass-pdf.ts';
import type { CanvassCertificationCheck, CountyCanvassParseResult } from './county-canvass-pdf.ts';
import { ContestAccumulator, cleanCell, decodeText, fetchPage, sortTallies } from './read.ts';
import { downloadExport, listStoredExports } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';
import { suspiciousWinnerReason } from './winner-guard.ts';

export const SOURCE_IDS = ['ak-county-results'] as const;
export const AK_COUNTY_SOURCE_ID = 'ak-county-results' as const;

export type AkLocalSiteKey =
  'matanuska-susitna' | 'fairbanks-north-star' | 'kodiak-island' | 'cordova' | 'wrangell';

export type AkCanvassFormat =
  | 'matsu_matrix'
  | 'dominion_summary'
  | 'kodiak_certificate'
  | 'cordova_two_col'
  | 'wrangell_resolution';

export type AkLocalCanvassSite = {
  readonly key: AkLocalSiteKey;
  readonly jurisdiction: string;
  readonly countyFips: string;
  readonly host: string;
  readonly format: AkCanvassFormat;
  readonly indexUrl: string | null;
  readonly directUrls: Readonly<Record<string, string>>;
};

/** Official Alaska borough and municipal local canvass certificate sites. */
export const AK_LOCAL_CANVASS_SITES: readonly AkLocalCanvassSite[] = Object.freeze([
  {
    key: 'matanuska-susitna',
    jurisdiction: 'Matanuska-Susitna Borough',
    countyFips: '02170',
    host: 'matsugov.us',
    format: 'matsu_matrix',
    indexUrl: null,
    directUrls: Object.freeze({
      '2026-11-03': 'https://matsugov.us/data/elections/results.pdf',
    }),
  },
  {
    key: 'fairbanks-north-star',
    jurisdiction: 'Fairbanks North Star Borough',
    countyFips: '02090',
    host: 'www.fnsb.gov',
    format: 'dominion_summary',
    indexUrl: 'https://www.fnsb.gov/Archive.aspx?AMID=38',
    directUrls: Object.freeze({
      '2026-10-06': 'https://www.fnsb.gov/Archive.aspx?ADID=444',
    }),
  },
  {
    key: 'kodiak-island',
    jurisdiction: 'Kodiak Island Borough',
    countyFips: '02150',
    host: 'www.kodiakak.us',
    format: 'kodiak_certificate',
    indexUrl: null,
    directUrls: Object.freeze({
      '2026-10-06': 'https://www.kodiakak.us/DocumentCenter/View/12413',
    }),
  },
  {
    key: 'cordova',
    jurisdiction: 'Cordova city',
    countyFips: '02063',
    host: 'www.cityofcordova.net',
    format: 'cordova_two_col',
    indexUrl: 'https://www.cityofcordova.net/about-cordova/election-information/',
    directUrls: Object.freeze({
      '2024-03-05':
        'https://www.cityofcordova.net/wp-content/uploads/2024/07/March-5-2024-Election-Returns-of-All-Ballots-Cast.pdf',
      '2026-03-03':
        'https://www.cityofcordova.net/wp-content/uploads/2026/04/March-3-2026-Regular-City-Election-Returns-of-All-Ballots-Cast.pdf',
    }),
  },
  {
    key: 'wrangell',
    jurisdiction: 'Wrangell city and borough',
    countyFips: '02275',
    host: 'www.wrangell.com',
    format: 'wrangell_resolution',
    indexUrl: 'https://www.wrangell.com/administration/borough-local-election-information',
    directUrls: Object.freeze({
      '2026-10-06':
        'https://www.wrangell.com/sites/default/files/fileattachments/administration/page/3375/20261008_res_10-26-2027.pdf',
    }),
  },
]);

const SITE_BY_KEY: ReadonlyMap<AkLocalSiteKey, AkLocalCanvassSite> = new Map(
  AK_LOCAL_CANVASS_SITES.map((site) => [site.key, site]),
);

const SITE_BY_HOST: ReadonlyMap<string, AkLocalCanvassSite> = new Map(
  AK_LOCAL_CANVASS_SITES.map((site) => [site.host.toLowerCase(), site]),
);

const MONTHS: readonly string[] = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];

const SEAT_WORDS: Readonly<Record<string, number>> = Object.freeze({
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
});

const MONTH_DATE_RE =
  /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),?\s+(20\d{2})\b/iu;

const QUESTION_CHOICES: ReadonlySet<string> = new Set([
  'YES',
  'NO',
  'FOR',
  'AGAINST',
  'APPROVE',
  'REJECT',
]);

const PROPOSITION_TITLE_RE = /\b(?:proposition|ballot\s+measure|referendum|bond)\b/iu;

const ELECTION_PREFIXED_DATE_RE =
  /\b(?:(?:Regular|General|Special|Municipal|Borough|City)\s+)?Election(?:\s+(?:of|held(?:\s+on)?|on))?\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),?\s+(20\d{2})\b/iu;

/** Extracts an ISO election date (`YYYY-MM-DD`) from an Alaska certificate header or filename. */
export function extractAkElectionDate(text: string): string | null {
  const normalized = text.replace(/[-_]+/gu, ' ');
  const match = ELECTION_PREFIXED_DATE_RE.exec(normalized) ?? MONTH_DATE_RE.exec(normalized);
  if (match?.[1] === undefined || match[2] === undefined || match[3] === undefined) return null;
  const monthIdx = MONTHS.indexOf(match[1].toLowerCase());
  if (monthIdx < 0) return null;
  return `${match[3]}-${String(monthIdx + 1).padStart(2, '0')}-${match[2].padStart(2, '0')}`;
}

/** Parses seat counts expressed as `Three Seats`, `(2 seats)`, `Two (2)`, or `One (1)`. */
function parseAkSeatCount(text: string): number | null {
  const parenSeats = /\(\s*(\d{1,2})\s+seats?\s*\)/iu.exec(text);
  if (parenSeats?.[1] !== undefined) {
    const n = Number(parenSeats[1]);
    return n > 0 ? n : null;
  }
  const wordParen =
    /\b(one|two|three|four|five|six|seven|eight|nine|ten)\s*\(\s*(\d{1,2})\s*\)/iu.exec(text);
  if (wordParen?.[2] !== undefined) {
    const n = Number(wordParen[2]);
    return n > 0 ? n : null;
  }
  const wordSeats = /\b(one|two|three|four|five|six|seven|eight|nine|ten)\s+seats?\b/iu.exec(text);
  if (wordSeats?.[1] !== undefined) {
    return SEAT_WORDS[wordSeats[1].toLowerCase()] ?? null;
  }
  const digitSeats = /\b(\d{1,2})\s+seats?\b/iu.exec(text);
  if (digitSeats?.[1] !== undefined) {
    const n = Number(digitSeats[1]);
    return n > 0 ? n : null;
  }
  return null;
}

function titleCaseWord(word: string): string {
  if (/^(?:II|III|IV|VI|VII|VIII)$/u.test(word)) return word;
  if (/^(?:Jr\.?|Sr\.?)$/iu.test(word)) {
    return `${word.charAt(0).toUpperCase()}${word.slice(1).toLowerCase()}`;
  }
  if (/^Mc[A-Z]/u.test(word)) {
    return `Mc${word.charAt(2).toUpperCase()}${word.slice(3).toLowerCase()}`;
  }
  if (/^MC[A-Z]{2,}$/u.test(word)) {
    return `Mc${word.charAt(2).toUpperCase()}${word.slice(3).toLowerCase()}`;
  }
  if (/^[A-Z]\.$/u.test(word)) return word;
  if (word.includes('-')) {
    return word.split('-').map(titleCaseWord).join('-');
  }
  if (/^[A-Z]{2,}$/u.test(word)) {
    return `${word.charAt(0)}${word.slice(1).toLowerCase()}`;
  }
  return word;
}

/** Normalizes `LAST [Jr.], First Middle` (Mat-Su format) into `First Middle Last [Jr.]`. */
export function normalizeInvertedCandidateName(raw: string): string {
  const cleaned = cleanCell(raw).replace(/\s+/gu, ' ').trim();
  const commaIdx = cleaned.indexOf(',');
  if (commaIdx === -1) return cleaned;
  const left = cleaned.slice(0, commaIdx).trim();
  const right = cleaned.slice(commaIdx + 1).trim();
  if (left === '' || right === '') return cleaned;
  const suffixMatch = /^(?<last>.+?)\s+(?<suffix>Jr\.?|Sr\.?|II|III|IV)$/iu.exec(left);
  const lastPart = (suffixMatch?.groups?.['last'] ?? left)
    .split(/\s+/u)
    .map(titleCaseWord)
    .join(' ');
  const suffix = suffixMatch?.groups?.['suffix'];
  const formattedSuffix = suffix === undefined ? '' : ` ${titleCaseWord(suffix)}`;
  return `${right} ${lastPart}${formattedSuffix}`.replace(/\s+/gu, ' ').trim();
}

function parseVoteInt(token: string): number {
  return Number(token.replaceAll(',', ''));
}

function isCleanCandidateName(name: string): boolean {
  const cleaned = name.trim();
  if (cleaned.length < 3) return false;
  if (!/[A-Za-z]{2,}/u.test(cleaned)) return false;
  if (suspiciousWinnerReason(cleaned) !== null) return false;
  // Reject OCR-garbled strings containing digits or stray symbols like `H0lh7ELL` or `P-TT`.
  if (/[\d\\/:;=+*$%@#<>~`^|]/u.test(cleaned)) return false;
  return true;
}

export type AkLocalCanvassParseResult = {
  readonly siteKey: AkLocalSiteKey;
  readonly jurisdiction: string;
  readonly electionDate: string | null;
  readonly certification: CanvassCertificationCheck;
  readonly tallies: readonly ContestTally[];
  readonly skippedBallotQuestions: number;
  readonly withheldCount: number;
};

// --- 1. Matanuska-Susitna Borough Matrix PDF Parser ----------------------------------------------

const MATSU_CONTEST_HEADING_RE =
  /^(?:(?:Borough\s+)?Mayor|Assembly\s+District\s+(?:No\.?\s*)?\d+|School\s+Board\s+District\s+(?:No\.?\s*)?\d+|PROPOSITION\s+[A-Z0-9]+\b.*)$/iu;
const MATSU_ROW_RE =
  /^(?<lead>\d{1,3}(?:,\d{3})*|\d+)\s+(?<rest>.+?)\s+(?<tail>\d{1,3}(?:,\d{3})*|\d+)$/u;

/**
 * Parses a Matanuska-Susitna Borough landscape official results matrix PDF where each candidate
 * row repeats the contest total in the first and final columns (`3581 BERGEY, Thomas E. ... 3581`).
 * Self-verifies `leadingTotal === trailingTotal` on every row before accepting it.
 */
export function parseAkMatsuCanvassLines(
  rawLines: readonly string[],
  options?: { readonly jurisdiction?: string | undefined; readonly electionLabel?: string | null },
): AkLocalCanvassParseResult {
  const lines = rawLines.map((l) => cleanCell(l).replace(/\s+/gu, ' ').trim()).filter(Boolean);
  if (lines.length === 0) {
    throw new ResultsFormatError(AK_COUNTY_SOURCE_ID, 'Mat-Su canvass PDF has no extractable text');
  }
  const certification = evaluateCanvassCertification(lines.join('\n'), {
    requireExplicitCertification: true,
  });
  if (!certification.accepted) {
    throw new ResultsFormatError(
      AK_COUNTY_SOURCE_ID,
      `Mat-Su canvass PDF rejected by certification guard: ${certification.reason}`,
    );
  }
  const jurisdiction = options?.jurisdiction ?? 'Matanuska-Susitna Borough';
  const electionDate = extractAkElectionDate(lines.slice(0, 15).join(' '));
  const electionLabel = options?.electionLabel ?? 'Regular Borough Election';

  const tallies: ContestTally[] = [];
  let skippedBallotQuestions = 0;
  let withheldCount = 0;

  let currentTitle: string | null = null;
  let currentAcc: ContestAccumulator | null = null;
  let currentChoices: string[] = [];
  let currentInvalid = false;

  const flush = (): void => {
    if (currentTitle === null || currentAcc === null) return;
    if (
      PROPOSITION_TITLE_RE.test(currentTitle) ||
      (currentChoices.length > 0 &&
        currentChoices.every((c) => QUESTION_CHOICES.has(c.toUpperCase())))
    ) {
      skippedBallotQuestions += 1;
    } else if (currentInvalid) {
      withheldCount += 1;
    } else if (currentAcc.candidates.size > 0 || currentAcc.writeInTotal > 0) {
      tallies.push(currentAcc.tally(AK_COUNTY_SOURCE_ID, jurisdiction));
    }
    currentTitle = null;
    currentAcc = null;
    currentChoices = [];
    currentInvalid = false;
  };

  for (const line of lines) {
    if (
      /^Page\s+\d+\b/iu.test(line) ||
      /\b(?:VOTER\s+TURNOUT|REGISTERED\s+VOTERS|POLL\s+VOTES)\b/iu.test(line)
    ) {
      continue;
    }
    if (MATSU_CONTEST_HEADING_RE.test(line)) {
      flush();
      currentTitle = line;
      currentAcc = new ContestAccumulator(line, {
        districtText: null,
        partyText: null,
        electionLabel,
      });
      continue;
    }
    if (currentAcc === null || currentTitle === null) continue;

    const match = MATSU_ROW_RE.exec(line);
    if (
      match?.groups?.['lead'] === undefined ||
      match.groups['rest'] === undefined ||
      match.groups['tail'] === undefined
    ) {
      continue;
    }
    const leadTotal = parseVoteInt(match.groups['lead']);
    const tailTotal = parseVoteInt(match.groups['tail']);
    if (leadTotal !== tailTotal) {
      currentInvalid = true;
      continue;
    }
    // Strip trailing precinct counts from `rest` to isolate candidate name or `Write-In`.
    const tokens = match.groups['rest'].split(/\s+/u);
    let end = tokens.length;
    while (end > 0 && /^(?:\d{1,3}(?:,\d{3})*|\d+)$/u.test(tokens[end - 1] ?? '')) {
      end -= 1;
    }
    const rawName = tokens.slice(0, end).join(' ').trim();
    if (rawName === '') continue;

    if (/^Write-?Ins?$/iu.test(rawName)) {
      currentAcc.writeInTotal += leadTotal;
      continue;
    }
    currentChoices.push(rawName);
    if (QUESTION_CHOICES.has(rawName.toUpperCase())) continue;

    const normalizedName = normalizeInvertedCandidateName(rawName);
    if (!isCleanCandidateName(normalizedName)) {
      currentInvalid = true;
      continue;
    }
    currentAcc.add({
      choice: normalizedName,
      namedWriteIn: null,
      partyText: null,
      votes: leadTotal,
      place: jurisdiction,
      magnitude: 1,
    });
  }
  flush();

  return {
    siteKey: 'matanuska-susitna',
    jurisdiction,
    electionDate,
    certification,
    tallies: sortTallies(tallies),
    skippedBallotQuestions,
    withheldCount,
  };
}

// --- 2. Fairbanks North Star Borough Dominion Summary PDF Parser ---------------------------------

const FNSB_PAGE_OF_RE = /^Page:?\s*(\d+)\s+of\s+(\d+)\b/iu;
const FNSB_SOVC_START_RE = /^1\s+(?:BOROUGH|SCHOOL|IGU|CITY|MAYOR|PROPOSITION)\b/u;

/**
 * Truncates a Fairbanks North Star Borough canvass PDF after the borough-wide summary pages
 * (`Page: N of N`) before appended precinct-by-precinct SOVC pages begin, removes the `FNSB`
 * subheading line, and delegates to the repaired universal `parseCountyCanvassLines` parser.
 */
export function parseAkFnsbCanvassLines(
  rawLines: readonly string[],
  options?: { readonly jurisdiction?: string | undefined; readonly electionLabel?: string | null },
): AkLocalCanvassParseResult & { readonly parsed: CountyCanvassParseResult } {
  const lines = rawLines.map((l) => cleanCell(l).replace(/\s+/gu, ' ').trim()).filter(Boolean);
  if (lines.length === 0) {
    throw new ResultsFormatError(AK_COUNTY_SOURCE_ID, 'FNSB canvass PDF has no extractable text');
  }
  const electionDate = extractAkElectionDate(lines.slice(0, 20).join(' '));
  const jurisdiction = options?.jurisdiction ?? 'Fairbanks North Star Borough';

  let reachedLastSummaryPage = false;
  let cutIndex = lines.length;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const pageMatch = FNSB_PAGE_OF_RE.exec(line);
    if (pageMatch?.[1] !== undefined && pageMatch[2] !== undefined) {
      if (Number(pageMatch[1]) === Number(pageMatch[2])) {
        reachedLastSummaryPage = true;
      }
      continue;
    }
    if (reachedLastSummaryPage && FNSB_SOVC_START_RE.test(line)) {
      cutIndex = i;
      break;
    }
  }

  const summaryLines = lines
    .slice(0, cutIndex)
    .filter((line) => !/^FNSB$/u.test(line) && !/^Times\s+Cast\b/iu.test(line));

  const parsed = parseCountyCanvassLines(summaryLines, {
    sourceId: AK_COUNTY_SOURCE_ID,
    jurisdictionText: jurisdiction,
    electionLabel: options?.electionLabel ?? 'Regular Election',
    requireExplicitCertification: true,
    requirePrintedTotal: true,
    skipBallotQuestions: true,
  });

  return {
    siteKey: 'fairbanks-north-star',
    jurisdiction,
    electionDate,
    certification: parsed.certification,
    tallies: parsed.tallies,
    skippedBallotQuestions: parsed.skippedBallotQuestions,
    withheldCount: parsed.withheld.length,
    parsed,
  };
}

// --- 3. Kodiak Island Borough Canvass Certificate Parser -----------------------------------------

const KODIAK_LINE_NUM_RE = /^\d{1,3}\s+(?<rest>.+)$/u;
const KODIAK_CANVASS_START_RE = /presented\s+the\s+Certificate\s+of\s+Canvass\s+as\s+follows/iu;
const KODIAK_CANVASS_END_RE = /^(?:\*KIBC\b|Precinct\b|NOW,\s+THEREFORE\b)/iu;
const KODIAK_SEAT_TERM_RE =
  /^(?:One|Two|Three|Four|Five|Six|\d{1,2})\s+Seats?,\s*(?:One|Two|Three|Four|Five|Six|\d{1,2})[- ]?Year\s+Terms?$/iu;
const KODIAK_CANDIDATE_ROW_RE = /^(?<label>.+?)\s+(?<votes>\d{1,3}(?:,\d{3})*|\d+)$/u;
const KODIAK_WRITEIN_SUFFIX_RE = /^(?<name>.+?)\s*\(\s*Write-?In\s*\)$/iu;

function stripKodiakLineNumber(line: string): string {
  const match = KODIAK_LINE_NUM_RE.exec(line);
  if (match?.groups?.['rest'] !== undefined) {
    // Keep precinct codes like `05/800 - Chiniak`, only strip bare resolution line numbers.
    return match.groups['rest'].trim();
  }
  return line;
}

/**
 * Parses a Kodiak Island Borough `CERTIFICATE OF THE ELECTION RESULTS` PDF, reading all contests
 * from the Canvass Board section while preserving distinct term lengths (e.g., 3-Year vs 1-Year
 * Borough Assembly) and named write-in candidates.
 */
export function parseAkKodiakCanvassLines(
  rawLines: readonly string[],
  options?: { readonly jurisdiction?: string | undefined; readonly electionLabel?: string | null },
): AkLocalCanvassParseResult {
  const lines = rawLines.map((l) => cleanCell(l).replace(/\s+/gu, ' ').trim()).filter(Boolean);
  if (lines.length === 0) {
    throw new ResultsFormatError(AK_COUNTY_SOURCE_ID, 'Kodiak certificate PDF has no text');
  }
  const certification = evaluateCanvassCertification(lines.join('\n'), {
    requireExplicitCertification: true,
  });
  if (!certification.accepted) {
    throw new ResultsFormatError(
      AK_COUNTY_SOURCE_ID,
      `Kodiak certificate PDF rejected by certification guard: ${certification.reason}`,
    );
  }
  const jurisdiction = options?.jurisdiction ?? 'Kodiak Island Borough';
  const electionDate = extractAkElectionDate(lines.slice(0, 25).join(' '));
  const electionLabel = options?.electionLabel ?? 'Regular Election';

  let startIdx = lines.findIndex((l) => KODIAK_CANVASS_START_RE.test(l));
  if (startIdx === -1) {
    throw new ResultsFormatError(
      AK_COUNTY_SOURCE_ID,
      'Kodiak certificate is missing the Canvass Board results section',
    );
  }
  startIdx += 1;

  type KodiakRawContest = {
    readonly baseTitle: string;
    readonly termLine: string | null;
    readonly magnitude: number | null;
    readonly termYears: number | null;
    readonly candidates: {
      readonly name: string;
      readonly votes: number;
      readonly writeIn: boolean;
    }[];
  };

  const parsedContests: KodiakRawContest[] = [];
  let current: {
    baseTitle: string;
    termLine: string | null;
    magnitude: number | null;
    termYears: number | null;
    candidates: { readonly name: string; readonly votes: number; readonly writeIn: boolean }[];
  } | null = null;

  const flush = (): void => {
    if (current !== null && current.candidates.length > 0) {
      parsedContests.push(current);
    }
    current = null;
  };

  for (let i = startIdx; i < lines.length; i += 1) {
    const raw = lines[i] ?? '';
    if (/^\d{1,3}$/u.test(raw)) continue;
    const line = stripKodiakLineNumber(raw);
    if (line === '') continue;
    if (KODIAK_CANVASS_END_RE.test(line)) break;

    if (/^There\s+were\s+no\s+candidates\b|^The\s+.*seat\s+will\s+be\s+filled\b/iu.test(line)) {
      continue;
    }

    if (KODIAK_SEAT_TERM_RE.test(line)) {
      if (current !== null) {
        current.termLine = line;
        current.magnitude = parseAkSeatCount(line);
        current.termYears = extractTermYears(line);
      }
      continue;
    }

    // All-caps contest heading (e.g. `BOROUGH ASSEMBLY`, `FIRE PROTECTION AREA NO. 1 BOARD`).
    const isAllCapsHeading =
      /^[A-Z][A-Z0-9 .,'&/-]+$/u.test(line) && /[A-Z]{3,}/u.test(line) && !/\b\d{2,}$/u.test(line);
    if (isAllCapsHeading) {
      flush();
      current = {
        baseTitle: line,
        termLine: null,
        magnitude: null,
        termYears: null,
        candidates: [],
      };
      continue;
    }

    if (current === null) continue;

    const candMatch = KODIAK_CANDIDATE_ROW_RE.exec(line);
    if (candMatch?.groups?.['label'] !== undefined && candMatch.groups['votes'] !== undefined) {
      const label = candMatch.groups['label'].trim();
      const votes = parseVoteInt(candMatch.groups['votes']);
      const wiMatch = KODIAK_WRITEIN_SUFFIX_RE.exec(label);
      const name = (wiMatch?.groups?.['name'] ?? label).trim();
      if (isCleanCandidateName(name)) {
        current.candidates.push({ name, votes, writeIn: wiMatch !== null });
      }
    }
  }
  flush();

  // Distinguish duplicate titles with different term lengths (e.g. 3-Year vs 1-Year Borough Assembly).
  const titleCounts = new Map<string, number>();
  for (const c of parsedContests) {
    const key = c.baseTitle.toLowerCase();
    titleCounts.set(key, (titleCounts.get(key) ?? 0) + 1);
  }

  const tallies: ContestTally[] = [];
  for (const contest of parsedContests) {
    const hasDuplicateTitle = (titleCounts.get(contest.baseTitle.toLowerCase()) ?? 0) > 1;
    const termSuffix =
      hasDuplicateTitle && contest.termYears !== null
        ? ` (${String(contest.termYears)}-Year Term)`
        : '';
    const contestName = cleanCanvassContestTitle(`${contest.baseTitle}${termSuffix}`);
    const acc = new ContestAccumulator(contestName, {
      districtText: null,
      partyText: null,
      electionLabel,
    });
    for (const cand of contest.candidates) {
      acc.add({
        choice: cand.name,
        namedWriteIn: cand.writeIn ? cand.name : null,
        partyText: null,
        votes: cand.votes,
        place: jurisdiction,
        magnitude: contest.magnitude,
      });
    }
    tallies.push(acc.tally(AK_COUNTY_SOURCE_ID, jurisdiction));
  }

  return {
    siteKey: 'kodiak-island',
    jurisdiction,
    electionDate,
    certification,
    tallies: sortTallies(tallies),
    skippedBallotQuestions: 0,
    withheldCount: 0,
  };
}

// --- 4. City of Cordova Two-Column Certification PDF Parser --------------------------------------

const CORDOVA_CONTEST_HEADING_RE =
  /^(?<title>[A-Za-z][A-Za-z0-9 '&./-]+?)\s*\(\s*(?<seats>\d{1,2})\s+seats?\s*\)(?:\s+Votes)?$/iu;
const CORDOVA_PROP_RE = /^Proposition\s+\d+\b/iu;
const CORDOVA_BOILERPLATE_RE =
  /^(?:CITY\s+OF\s+CORDOVA|RESOLUTION\s+|A\s+RESOLUTION\b|CERTIFYING\s+THE\s+RESULTS|CERTIFICATION\s+OF\s+THE|OF\s+THE\s+|WHEREAS\b|NOW\s*,\s*THEREFORE|BE\s+IT\s+FURTHER|Section\s+\d|winners\s+are\s+in\s+bold|Total\s+Ballots\s+Cast|Res\.\s+|Page\s+\d+\s+of\s+\d+|\d+$)/iu;
const CORDOVA_CAND_ROW_RE =
  /^(?<name>[A-Za-zÀ-ÖØ-öø-ÿ][A-Za-zÀ-ÖØ-öø-ÿ .'"-]+?)\s+(?<votes>\d{1,3}(?:,\d{3})*|\d+)$/u;

/**
 * Parses a City of Cordova two-column official certification / returns PDF (extracted with
 * half-page column splits so left-column City Council and right-column Hospital Services /
 * School Board tables never interleave).
 */
export function parseAkCordovaCanvassLines(
  rawLines: readonly string[],
  options?: { readonly jurisdiction?: string | undefined; readonly electionLabel?: string | null },
): AkLocalCanvassParseResult {
  const lines = rawLines.map((l) => cleanCell(l).replace(/\s+/gu, ' ').trim()).filter(Boolean);
  if (lines.length === 0) {
    throw new ResultsFormatError(AK_COUNTY_SOURCE_ID, 'Cordova certification PDF has no text');
  }
  const certification = evaluateCanvassCertification(lines.join('\n'), {
    requireExplicitCertification: true,
  });
  if (!certification.accepted) {
    throw new ResultsFormatError(
      AK_COUNTY_SOURCE_ID,
      `Cordova certification PDF rejected by certification guard: ${certification.reason}`,
    );
  }
  const jurisdiction = options?.jurisdiction ?? 'Cordova city';
  const electionDate = extractAkElectionDate(lines.slice(0, 20).join(' '));
  const electionLabel = options?.electionLabel ?? 'City of Cordova General Election';

  const tallies: ContestTally[] = [];
  let skippedBallotQuestions = 0;

  let currentAcc: ContestAccumulator | null = null;
  let currentMag: number | null = null;
  let inProposition = false;

  const flush = (): void => {
    if (currentAcc !== null && (currentAcc.candidates.size > 0 || currentAcc.writeInTotal > 0)) {
      tallies.push(currentAcc.tally(AK_COUNTY_SOURCE_ID, jurisdiction));
    }
    currentAcc = null;
    currentMag = null;
  };

  for (const line of lines) {
    if (CORDOVA_PROP_RE.test(line)) {
      flush();
      inProposition = true;
      skippedBallotQuestions += 1;
      continue;
    }

    const headingMatch = CORDOVA_CONTEST_HEADING_RE.exec(line);
    if (
      headingMatch?.groups?.['title'] !== undefined &&
      headingMatch.groups['seats'] !== undefined
    ) {
      flush();
      inProposition = false;
      const title = cleanCanvassContestTitle(headingMatch.groups['title']);
      const seats = Number(headingMatch.groups['seats']);
      currentMag = seats > 0 ? seats : null;
      currentAcc = new ContestAccumulator(title, {
        districtText: null,
        partyText: null,
        electionLabel,
      });
      continue;
    }

    if (CORDOVA_BOILERPLATE_RE.test(line)) {
      if (
        /^(?:Total\s+Ballots\s+Cast|Res\.\s+|Page\s+\d+\s+of\s+\d+|winners\s+are\s+in\s+bold)/iu.test(
          line,
        )
      ) {
        flush();
        inProposition = false;
      }
      continue;
    }

    if (inProposition || currentAcc === null) continue;

    const candMatch = CORDOVA_CAND_ROW_RE.exec(line);
    if (candMatch?.groups?.['name'] !== undefined && candMatch.groups['votes'] !== undefined) {
      const name = candMatch.groups['name'].trim();
      const votes = parseVoteInt(candMatch.groups['votes']);
      if (/^Write-?Ins?$/iu.test(name)) {
        currentAcc.writeInTotal += votes;
        continue;
      }
      if (QUESTION_CHOICES.has(name.toUpperCase())) continue;
      if (isCleanCandidateName(name)) {
        currentAcc.add({
          choice: name,
          namedWriteIn: null,
          partyText: null,
          votes,
          place: jurisdiction,
          magnitude: currentMag,
        });
      }
    }
  }
  flush();

  return {
    siteKey: 'cordova',
    jurisdiction,
    electionDate,
    certification,
    tallies: sortTallies(tallies),
    skippedBallotQuestions,
    withheldCount: 0,
  };
}

// --- 5. City and Borough of Wrangell Certifying Resolution Parser --------------------------------

const WRANGELL_CANVASS_START_RE = /ascertained\s+the\s+vote\s+for\s+candidates\s+to\s+be/iu;
const WRANGELL_RESOLVED_RE = /^NOW,\s+THEREFORE,\s+BE\s+IT\s+RESOLVED\b/iu;
const WRANGELL_SECTION2_RE = /^SECTION\s+2\./iu;
const WRANGELL_SECTION3_RE = /^SECTION\s+3\./iu;
const WRANGELL_SEAT_TERM_RE =
  /^(?:One|Two|Three|Four|Five)\s*\(\s*\d+\s*\)\s*[-–—]?\s*(?:Unexpired\s+)?(?:\d+|One|Two|Three|Four)[- ]?Year\s+Terms?$/iu;
const WRANGELL_HEADING_RE =
  /^(?:BOROUGH\s+MAYOR|MAYOR|BOROUGH\s+ASSEMBLY|ASSEMBLY|SCHOOL\s+BOARD|PORT\s+COMMISSION)$/u;

function normalizeWrangellCandidateName(raw: string): string {
  return cleanCell(raw)
    .replace(/\s+Ill$/u, ' III')
    .replace(/''/gu, '"')
    .replace(/\s+/gu, ' ')
    .trim();
}

function normalizeNameKeyForConfirm(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z\s]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * Parses a City and Borough of Wrangell certifying resolution PDF.
 * Emits full tallies for contests with cleanly extracted candidate names and vote counts, emits
 * `unopposedNoVotes` winners only when a single clean candidate in the `WHEREAS` canvass block is
 * confirmed by exact normalized name in `SECTION 2`, and withholds any OCR-corrupted multi-candidate
 * contest rather than emitting misread names or guessed vote counts.
 */
export function parseAkWrangellCanvassLines(
  rawLines: readonly string[],
  options?: { readonly jurisdiction?: string | undefined; readonly electionLabel?: string | null },
): AkLocalCanvassParseResult {
  const lines = rawLines.map((l) => cleanCell(l).replace(/\s+/gu, ' ').trim()).filter(Boolean);
  if (lines.length === 0) {
    throw new ResultsFormatError(AK_COUNTY_SOURCE_ID, 'Wrangell resolution PDF has no text');
  }
  const certification = evaluateCanvassCertification(lines.join('\n'), {
    requireExplicitCertification: true,
  });
  if (!certification.accepted) {
    throw new ResultsFormatError(
      AK_COUNTY_SOURCE_ID,
      `Wrangell resolution PDF rejected by certification guard: ${certification.reason}`,
    );
  }
  const jurisdiction = options?.jurisdiction ?? 'Wrangell city and borough';
  const electionDate = extractAkElectionDate(lines.slice(0, 20).join(' '));
  const electionLabel = options?.electionLabel ?? 'Regular Borough Election';

  const startIdx = lines.findIndex((l) => WRANGELL_CANVASS_START_RE.test(l));
  if (startIdx === -1) {
    throw new ResultsFormatError(
      AK_COUNTY_SOURCE_ID,
      'Wrangell resolution is missing the Canvass Board vote section',
    );
  }

  // Collect clean Section 2 declared-winner lines for verifying unopposed OCR-omitted vote rows.
  const section2Start = lines.findIndex((l) => WRANGELL_SECTION2_RE.test(l));
  const section3Start = lines.findIndex(
    (l, idx) => idx > section2Start && WRANGELL_SECTION3_RE.test(l),
  );
  const section2Names = new Set<string>();
  if (section2Start !== -1) {
    const end = section3Start === -1 ? lines.length : section3Start;
    for (let i = section2Start + 1; i < end; i += 1) {
      const cleaned = normalizeWrangellCandidateName(lines[i] ?? '');
      if (isCleanCandidateName(cleaned)) {
        section2Names.add(normalizeNameKeyForConfirm(cleaned));
      }
    }
  }

  type WrangellRawContest = {
    readonly baseTitle: string;
    termLine: string | null;
    magnitude: number | null;
    termYears: number | null;
    unexpired: boolean;
    readonly rows: {
      readonly name: string;
      readonly votes: number | null;
      readonly corrupted: boolean;
    }[];
    writeInTotal: number;
  };

  const rawContests: WrangellRawContest[] = [];
  let current: WrangellRawContest | null = null;

  const flush = (): void => {
    if (current !== null && current.rows.length > 0) {
      rawContests.push(current);
    }
    current = null;
  };

  for (let i = startIdx + 1; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (WRANGELL_RESOLVED_RE.test(line)) break;

    if (WRANGELL_HEADING_RE.test(line)) {
      flush();
      current = {
        baseTitle: line,
        termLine: null,
        magnitude: null,
        termYears: null,
        unexpired: false,
        rows: [],
        writeInTotal: 0,
      };
      continue;
    }
    if (current === null) continue;

    if (WRANGELL_SEAT_TERM_RE.test(line)) {
      current.termLine = line;
      current.magnitude = parseAkSeatCount(line);
      current.termYears = extractTermYears(line);
      current.unexpired = extractContestFlags(line).unexpired;
      continue;
    }

    if (/^Write-?ins?\b/iu.test(line)) {
      const wiVotes = /^Write-?ins?\s+(\d{1,3}(?:,\d{3})*|\d+)$/iu.exec(line);
      if (wiVotes?.[1] !== undefined) {
        current.writeInTotal += parseVoteInt(wiVotes[1]);
      }
      continue;
    }

    const withVotes = /^(?<name>.+?)\s+(?<votes>\d{1,3}(?:,\d{3})*|\d+)$/u.exec(line);
    if (withVotes?.groups?.['name'] !== undefined && withVotes.groups['votes'] !== undefined) {
      const name = normalizeWrangellCandidateName(withVotes.groups['name']);
      const votes = parseVoteInt(withVotes.groups['votes']);
      current.rows.push({ name, votes, corrupted: !isCleanCandidateName(name) });
      continue;
    }

    // No clean trailing integer: either an unopposed candidate whose count was dropped in scan,
    // or a candidate row whose vote count was corrupted by OCR (e.g. `Jayme Howell .I:\T`).
    const cleanOnly = normalizeWrangellCandidateName(line);
    const hasOcrGarbage = /[:\\/;=+*$%@#<>~`^|]/u.test(cleanOnly);
    current.rows.push({
      name: cleanOnly,
      votes: null,
      corrupted: hasOcrGarbage || !isCleanCandidateName(cleanOnly),
    });
  }
  flush();

  const titleCounts = new Map<string, number>();
  for (const c of rawContests) {
    const key = c.baseTitle.toLowerCase();
    titleCounts.set(key, (titleCounts.get(key) ?? 0) + 1);
  }

  const tallies: ContestTally[] = [];
  let withheldCount = 0;

  for (const contest of rawContests) {
    const hasDuplicate = (titleCounts.get(contest.baseTitle.toLowerCase()) ?? 0) > 1;
    const qualifier =
      hasDuplicate && contest.unexpired
        ? ' (Unexpired Term)'
        : hasDuplicate && contest.termYears !== null
          ? ` (${String(contest.termYears)}-Year Term)`
          : '';
    const contestName = cleanCanvassContestTitle(`${contest.baseTitle}${qualifier}`);

    if (contest.rows.some((r) => r.corrupted)) {
      withheldCount += 1;
      continue;
    }

    const allHaveVotes = contest.rows.every((r) => r.votes !== null);
    if (allHaveVotes) {
      const acc = new ContestAccumulator(contestName, {
        districtText: null,
        partyText: null,
        electionLabel,
      });
      for (const row of contest.rows) {
        acc.add({
          choice: row.name,
          namedWriteIn: null,
          partyText: null,
          votes: row.votes ?? 0,
          place: jurisdiction,
          magnitude: contest.magnitude,
        });
      }
      acc.writeInTotal += contest.writeInTotal;
      tallies.push(acc.tally(AK_COUNTY_SOURCE_ID, jurisdiction));
      continue;
    }

    // Unopposed single candidate whose vote count was omitted in the OCR layer: emit only when
    // Section 2 explicitly declares the exact same normalized name elected.
    const [only] = contest.rows;
    if (
      contest.rows.length === 1 &&
      only !== undefined &&
      section2Names.has(normalizeNameKeyForConfirm(only.name))
    ) {
      tallies.push({
        contestName,
        jurisdictionText: jurisdiction,
        districtText: null,
        partyText: null,
        electionLabel,
        magnitude: contest.magnitude ?? 1,
        candidates: [
          {
            name: only.name,
            partyText: null,
            votes: 0,
            writeIn: false,
            isWinner: true,
          },
        ],
        writeInTotal: 0,
        unopposedNoVotes: true,
      });
      continue;
    }

    withheldCount += 1;
  }

  return {
    siteKey: 'wrangell',
    jurisdiction,
    electionDate,
    certification,
    tallies: sortTallies(tallies),
    skippedBallotQuestions: 0,
    withheldCount,
  };
}

// --- Unified PDF Dispatcher & Index Discovery ----------------------------------------------------

/** Parses raw PDF bytes from one of the five official Alaska local canvass sites. */
export async function parseAkLocalCanvassPdf(
  raw: Uint8Array,
  siteKey: AkLocalSiteKey,
  options?: { readonly electionLabel?: string | null },
): Promise<AkLocalCanvassParseResult> {
  const site = SITE_BY_KEY.get(siteKey);
  if (site === undefined) {
    throw new ResultsFormatError(AK_COUNTY_SOURCE_ID, `unknown Alaska local site: ${siteKey}`);
  }
  const columns = site.format === 'cordova_two_col' ? [0, 306] : undefined;
  const lines = await extractCanvassPdfLines(raw, { sourceId: AK_COUNTY_SOURCE_ID, columns });
  switch (site.format) {
    case 'matsu_matrix':
      return parseAkMatsuCanvassLines(lines, {
        jurisdiction: site.jurisdiction,
        ...(options?.electionLabel !== undefined ? { electionLabel: options.electionLabel } : {}),
      });
    case 'dominion_summary':
      return parseAkFnsbCanvassLines(lines, {
        jurisdiction: site.jurisdiction,
        ...(options?.electionLabel !== undefined ? { electionLabel: options.electionLabel } : {}),
      });
    case 'kodiak_certificate':
      return parseAkKodiakCanvassLines(lines, {
        jurisdiction: site.jurisdiction,
        ...(options?.electionLabel !== undefined ? { electionLabel: options.electionLabel } : {}),
      });
    case 'cordova_two_col':
      return parseAkCordovaCanvassLines(lines, {
        jurisdiction: site.jurisdiction,
        ...(options?.electionLabel !== undefined ? { electionLabel: options.electionLabel } : {}),
      });
    case 'wrangell_resolution':
      return parseAkWrangellCanvassLines(lines, {
        jurisdiction: site.jurisdiction,
        ...(options?.electionLabel !== undefined ? { electionLabel: options.electionLabel } : {}),
      });
  }
}

export type DiscoveredAkCertificate = {
  readonly siteKey: AkLocalSiteKey;
  readonly date: string;
  readonly url: string;
};

/** Discovers official election certification PDF links from Cordova's or Wrangell's election page. */
export function discoverAkCertificateLinks(
  siteKey: AkLocalSiteKey,
  html: string,
  pageUrl: string,
): readonly DiscoveredAkCertificate[] {
  const site = SITE_BY_KEY.get(siteKey);
  if (site === undefined) return [];
  const $ = load(html);
  const byDate = new Map<string, { url: string; priority: number }>();

  $('a[href]').each((_, anchor) => {
    const rawHref = ($(anchor).attr('href') ?? '').trim();
    if (rawHref === '' || rawHref.startsWith('#')) return;
    let resolved: URL;
    try {
      resolved = new URL(rawHref, pageUrl);
    } catch {
      return;
    }
    if (resolved.protocol !== 'https:') return;
    if (resolved.hostname.toLowerCase() !== site.host.toLowerCase()) return;

    const text = cleanCell($(anchor).text()).replace(/\s+/gu, ' ');
    const decodedPath = decodeURIComponent(resolved.pathname);
    const combined = `${text} ${decodedPath}`;
    if (/\b(?:unofficial|preliminary|sample|application|ballot\s+fax)\b/iu.test(combined)) {
      return;
    }

    if (siteKey === 'cordova') {
      if (!decodedPath.toLowerCase().endsWith('.pdf')) return;
      if (
        !/(?:Returns-of-All-Ballots-Cast|Certification-of-Results|Certifying-Results)/iu.test(
          decodedPath,
        )
      ) {
        return;
      }
      const date = extractAkElectionDate(`${decodedPath} ${text}`);
      if (date === null || date < '2020-01-01') return;
      // Prefer the returns-of-all-ballots certification PDF over multi-page council resolutions.
      const priority = /Returns-of-All-Ballots-Cast/iu.test(decodedPath) ? 2 : 1;
      const prev = byDate.get(date);
      if (prev === undefined || priority > prev.priority) {
        byDate.set(date, { url: resolved.toString(), priority });
      }
    } else if (siteKey === 'wrangell') {
      if (!decodedPath.toLowerCase().endsWith('.pdf')) return;
      if (!/(?:res_|resolution|certif|canvass|election.*result)/iu.test(combined)) return;
      const resDate = /\b(20\d{2})(\d{2})(\d{2})_res_/iu.exec(decodedPath);
      const textDate = extractAkElectionDate(combined);
      const year = resDate?.[1] ?? textDate?.slice(0, 4);
      if (year === undefined || Number(year) < 2020) return;
      const date = textDate ?? firstTuesdayOfOctober(Number(year));
      const prev = byDate.get(date);
      if (prev === undefined) {
        byDate.set(date, { url: resolved.toString(), priority: 1 });
      }
    } else if (siteKey === 'fairbanks-north-star') {
      if (!/Archive\.aspx\?ADID=\d+/iu.test(resolved.pathname + resolved.search)) return;
      if (!/\b(?:certified|official|regular\s+election|canvass)\b/iu.test(text)) return;
      const date = extractAkElectionDate(text);
      if (date === null || date < '2020-01-01') return;
      byDate.set(date, { url: resolved.toString(), priority: 1 });
    }
  });

  return [...byDate.entries()]
    .map(([date, info]) => ({ siteKey, date, url: info.url }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

function firstTuesdayOfOctober(year: number): string {
  const oct1 = new Date(Date.UTC(year, 9, 1));
  const offset = (2 - oct1.getUTCDay() + 7) % 7;
  return `${String(year)}-10-${String(1 + offset).padStart(2, '0')}`;
}

// --- Alaska Local Contest Placement --------------------------------------------------------------

const AK_SPECIAL_TITLE_RE =
  /\b(?:unexpired|partial\s+term|1[- ]?year\s+term|one[- ]?year\s+term|to\s+fill\s+(?:a\s+)?vacancy|special\s+election)\b/iu;

function extractDistrictNumber(text: string): string | null {
  const match = /\bDistrict\s*(?:No\.?\s*|#\s*)?0*(\d{1,2})\b/iu.exec(text);
  return match?.[1] ?? null;
}

function extractSeatLetter(text: string): string | null {
  const match = /\bSeat\s+([A-Z])\b/iu.exec(text);
  return match?.[1]?.toUpperCase() ?? null;
}

function findAkSiteForTally(tally: ContestTally): AkLocalCanvassSite | null {
  if (tally.jurisdictionText === null) return null;
  const target = foldUnitName(tally.jurisdictionText, []);
  return (
    AK_LOCAL_CANVASS_SITES.find((site) => foldUnitName(site.jurisdiction, []) === target) ?? null
  );
}

/**
 * Resolves an Alaska local canvass contest tally strictly onto active local offices within the
 * reporting borough or city. Matches by-district assembly/school seats when modeled individually
 * (e.g. Matanuska-Susitna Borough Assembly District 1..7) and at-large municipal, borough, and
 * school boards otherwise, keeping unexpired/short-term seats distinct as `kind: 'special'`.
 */
export function resolveAkCounty(
  tally: ContestTally,
  electionDate: string,
  parse: ParseContext,
  source: ResultContestSource,
  inventory: InventoryResolveContext,
): ResolvedResultContest | null {
  if (
    parse.state !== 'AK' ||
    source.id !== AK_COUNTY_SOURCE_ID ||
    source.severalPerDate !== true ||
    source.countyScoped !== true ||
    electionDate > parse.today
  ) {
    return null;
  }
  if (!tally.candidates.some((candidate) => !candidate.writeIn || candidate.isWinner === true)) {
    return null;
  }

  const site = findAkSiteForTally(tally);
  if (site === null) return null;

  const siteNameFolded = foldUnitName(site.jurisdiction, ['borough', 'city and borough', 'city']);
  const allowedUnitKeys = new Set<string>();
  for (const unit of inventory.units) {
    if (!unit.active || unit.key === 'state:AK') continue;
    const unitFolded = foldUnitName(unit.name, [
      'borough',
      'city and borough',
      'city',
      'school district',
      'borough school district',
      'public schools',
    ]);
    if (
      unit.countyGeoids.includes(site.countyFips) &&
      (unit.kind === 'county' ||
        unitFolded === siteNameFolded ||
        unitFolded.startsWith(`${siteNameFolded} `))
    ) {
      allowedUnitKeys.add(unit.key);
    }
  }
  if (allowedUnitKeys.size === 0) return null;

  const localOffices = parse.offices.filter(
    (office) => !office.placeholder && allowedUnitKeys.has(office.jurisdictionKey),
  );
  if (localOffices.length === 0) return null;

  const title = tally.contestName.trim();
  const distNum = extractDistrictNumber(title);
  const seatLetter = extractSeatLetter(title);

  let desiredTypes: readonly string[] = [];
  if (/\bschool\s+board\b/iu.test(title)) {
    desiredTypes = ['school-board'];
  } else if (/\b(?:borough\s+)?mayor\b/iu.test(title)) {
    desiredTypes = ['county-executive', 'mayor'];
  } else if (/\b(?:borough\s+)?assembly\b/iu.test(title)) {
    desiredTypes = ['county-commission', 'city-council'];
  } else if (/\bcity\s+council\b/iu.test(title)) {
    desiredTypes = ['city-council'];
  } else {
    return null;
  }

  let candidates = localOffices.filter((o) => desiredTypes.includes(o.officeTypeId));
  if (candidates.length === 0) return null;

  if (distNum !== null) {
    const byDist = candidates.filter((o) =>
      new RegExp(`\\bDistrict\\s+0*${distNum}\\b`, 'iu').test(o.title),
    );
    if (byDist.length === 1) candidates = byDist;
  } else if (seatLetter !== null) {
    const bySeat = candidates.filter((o) =>
      new RegExp(`\\bSeat\\s+${seatLetter}\\b`, 'iu').test(o.title),
    );
    if (bySeat.length === 1) candidates = bySeat;
  }

  // Prefer the first matching office type in priority order if multiple types matched.
  if (candidates.length > 1) {
    for (const officeType of desiredTypes) {
      const subset = candidates.filter((o) => o.officeTypeId === officeType);
      if (subset.length === 1) {
        candidates = subset;
        break;
      }
    }
  }

  if (candidates.length !== 1) return null;
  const office = candidates[0];
  if (office === undefined) return null;

  const calendar = parse.elections.filter(
    (election) => election.officeSlug === office.slug && election.date === electionDate,
  );
  if (AK_SPECIAL_TITLE_RE.test(title)) {
    const special = calendar.find((e) => e.kind === 'special' && e.party === null);
    return {
      officeSlug: office.slug,
      kind: 'special',
      party: null,
      electionKey: special?.key ?? null,
    };
  }
  const chosen = calendar.length === 1 ? calendar[0] : calendar.find((e) => e.party === null);
  if (chosen !== undefined) {
    return {
      officeSlug: office.slug,
      kind: chosen.kind,
      party: chosen.party,
      electionKey: chosen.key,
    };
  }
  const kind = kindFromSource('AK', tally, electionDate, parse, source.id);
  if (kind === null) return null;
  return {
    officeSlug: office.slug,
    kind,
    party: null,
    electionKey: null,
  };
}

// --- StateResultsSource Registration -------------------------------------------------------------

/** Stored bucket filename for one Alaska local canvass PDF (`<countyFips>-<siteKey>-<date>.pdf`). */
export function akLocalStoredFileName(site: AkLocalCanvassSite, date: string): string {
  return `${site.countyFips}-${site.key}-${date}.pdf`;
}

/** Identifies the Alaska local canvass site from a stored export's key or URL. */
export function akLocalSiteFromStored(
  stored: Pick<StoredExport, 'objectKey' | 'url'>,
): AkLocalCanvassSite | null {
  const base = stored.objectKey.split('/').at(-1) ?? '';
  for (const site of AK_LOCAL_CANVASS_SITES) {
    if (base.startsWith(`${site.countyFips}-${site.key}-`)) return site;
  }
  try {
    const host = new URL(stored.url).hostname.toLowerCase();
    return SITE_BY_HOST.get(host) ?? null;
  } catch {
    return null;
  }
}

function allDefaultAkDates(): readonly string[] {
  const dates = new Set<string>();
  for (const site of AK_LOCAL_CANVASS_SITES) {
    for (const date of Object.keys(site.directUrls)) {
      dates.add(date);
    }
  }
  return [...dates].sort();
}

export const akCountyResults: StateResultsSource = {
  id: AK_COUNTY_SOURCE_ID,
  state: 'AK',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: null,
  severalPerDate: true,
  countyScoped: true,
  backfillListedDates: true,
  parserVersion: 1,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    const dates = new Set<string>(allDefaultAkDates());
    for (const site of AK_LOCAL_CANVASS_SITES) {
      if (site.indexUrl === null) continue;
      try {
        const page = await fetchPage(ctx, akCountyResults, site.indexUrl);
        if (page === null) continue;
        for (const item of discoverAkCertificateLinks(
          site.key,
          decodeText(page.bytes),
          page.finalUrl,
        )) {
          dates.add(item.date);
        }
      } catch (error) {
        if (
          !(error instanceof FetcherUnavailableError) &&
          !(error instanceof ForbiddenHostError) &&
          !(error instanceof ResultsFetchError)
        ) {
          throw error;
        }
      }
    }
    return [...dates].sort();
  },

  expectedExportUrls(date: string): readonly string[] {
    const urls: string[] = [];
    for (const site of AK_LOCAL_CANVASS_SITES) {
      const direct = site.directUrls[date];
      if (direct !== undefined) urls.push(direct);
    }
    return urls;
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const existing = await listStoredExports(ctx, akCountyResults);
    const previousByUrl = new Map<string, StoredExport>(
      existing.filter((item) => item.date === date).map((item) => [item.url, item] as const),
    );

    const targets: { readonly site: AkLocalCanvassSite; readonly url: string }[] = [];
    for (const site of AK_LOCAL_CANVASS_SITES) {
      let url: string | undefined = site.directUrls[date];
      if (url === undefined && site.indexUrl !== null) {
        try {
          const page = await fetchPage(ctx, akCountyResults, site.indexUrl);
          if (page !== null) {
            const found = discoverAkCertificateLinks(
              site.key,
              decodeText(page.bytes),
              page.finalUrl,
            ).find((entry) => entry.date === date);
            url = found?.url;
          }
        } catch (error) {
          if (error instanceof ForbiddenHostError || error instanceof ResultsFetchError) {
            continue;
          }
          throw error;
        }
      }
      if (url !== undefined) {
        targets.push({ site, url });
      }
    }

    if (targets.length === 0) return null;

    let first: StoredExport | null = null;
    for (const target of targets) {
      try {
        const stored = await downloadExport(ctx, akCountyResults, {
          date,
          url: target.url,
          fileName: akLocalStoredFileName(target.site, date),
          previous:
            previousByUrl.get(target.url) ?? (previous?.url === target.url ? previous : null),
          notPublished: [404],
        });
        first ??= stored;
      } catch (error) {
        if (error instanceof ForbiddenHostError) {
          ctx.log.warn('results_export.refused', {
            state: 'AK',
            source: AK_COUNTY_SOURCE_ID,
            site: target.site.key,
            host: error.host,
          });
          continue;
        }
        if (error instanceof ResultsFetchError) {
          ctx.log.warn('results_export.fetch_failed', {
            state: 'AK',
            source: AK_COUNTY_SOURCE_ID,
            site: target.site.key,
            error: error.name,
          });
          continue;
        }
        throw error;
      }
    }
    return first;
  },

  async parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
    const site = akLocalSiteFromStored(stored);
    if (site === null) {
      throw new ResultsFormatError(
        AK_COUNTY_SOURCE_ID,
        'cannot determine Alaska local canvass jurisdiction for stored export',
      );
    }
    const parsed = await parseAkLocalCanvassPdf(raw, site.key);
    return parsed.tallies;
  },

  async parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    const lines = await extractCanvassPdfLines(raw, { sourceId: AK_COUNTY_SOURCE_ID });
    const joined = lines.slice(0, 30).join('\n');
    if (/MATANUSKA-SUSITNA/iu.test(joined)) return parseAkMatsuCanvassLines(lines).tallies;
    if (/Fairbanks\s+North\s+Star\s+Borough/iu.test(joined)) {
      return parseAkFnsbCanvassLines(lines).tallies;
    }
    if (/Kodiak\s+Island\s+Borough/iu.test(joined)) return parseAkKodiakCanvassLines(lines).tallies;
    if (/CITY\s+OF\s+CORDOVA/iu.test(joined)) {
      return (await parseAkLocalCanvassPdf(raw, 'cordova')).tallies;
    }
    if (/WRANGELL/iu.test(joined)) return parseAkWrangellCanvassLines(lines).tallies;
    return parseCountyCanvassLines(lines, {
      sourceId: AK_COUNTY_SOURCE_ID,
      requireExplicitCertification: true,
    }).tallies;
  },

  async certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    const site = akLocalSiteFromStored(stored);
    if (site === null) return false;
    try {
      const parsed = await parseAkLocalCanvassPdf(raw, site.key);
      return (
        parsed.tallies.length > 0 && parsed.certification.accepted && parsed.certification.certified
      );
    } catch {
      return false;
    }
  },
};

export const SOURCE: StateResultsSource = akCountyResults;
