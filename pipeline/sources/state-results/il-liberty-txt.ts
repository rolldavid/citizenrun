// Illinois Liberty Systems ("Comma Separated Files") county election results parser and reader:
// parses precinct-by-candidate-by-vote-type CSV exports hosted at
// `https://il-<county>.accessliberty.com/pastelections.aspx` into canonical `ContestTally` rows,
// enforcing Illinois certification/canvass rules, winner name guards, repeat-winner anomaly
// checks, write-in seat reservation, and multi-county shared-district flagging.
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import { addDays } from '@citizenrun/rules';
import { looksPersonal } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import {
  ContestAccumulator,
  cleanCell,
  countCell,
  decodeText,
  sortTallies,
  stripBom,
} from './read.ts';
import { downloadExport, verifiedAtOf } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['il-liberty-txt'] as const;

const SOURCE_ID = 'il-liberty-txt';

/** Illinois county canvass window (10 ILCS 5/22-1, 5/22-17): 21 days after election day. */
export const IL_CANVASS_DAYS = 21;

/**
 * Minimum days after election day for an archived Liberty Past Elections export without an
 * explicit Official banner to qualify for post-canvass certification once observed past the
 * 21-day canvass deadline (Illinois counts postmarked mail ballots for 14 days after election
 * day under 10 ILCS 5/19-8(c), so an unmarked file stamped earlier cannot be final).
 */
export const IL_LIBERTY_MIN_FINAL_DAYS = 15;

/** Folder label inside Liberty Systems Past Elections pages holding CSV text exports. */
export const LIBERTY_CSV_FOLDER_LABEL = 'Comma Separated Files';

/** Default ASP.NET postback control for the "Comma Separated Files" folder row. */
export const LIBERTY_DEFAULT_FOLDER_CONTROL = 'ctl00$mainContent$ctl00$dgFile$ctl02$lnkName';

/** Allowed host suffix for Illinois Liberty Systems county portals. */
export const LIBERTY_HOST_SUFFIX = '.accessliberty.com';

const SKIP_MARKER =
  /^(?:overvotes?|undervotes?|total\s*votes?|registered\s*voters?|times\s*counted|times\s*cast|ballots?\s*cast|blanks?|contest\s*totals?|cast\s*votes?|no\s+candidate(?:\s+filed)?|no\s+cand\.?|none\s+filed)$/iu;
const QUESTION_CHOICE =
  /^(?:yes|no|for|against|retain|do\s+not\s+retain|approve|reject|in\s+favor|opposed)$/iu;
const UNNAMED_WRITE_IN =
  /^write[\s-]*ins?(?:\s+(?:#?\d+|totals?|votes?|miscellaneous|unqualified))?$/iu;
const NAMED_WRITE_IN = /^(.+?)\s*\(write[\s-]*in\)$/iu;
const DISQUALIFIED_WINNER_NAME = /(?:\d|#|\bprecinct\b|\bpct\.?\b)/iu;
const SHARED_DISTRICT_CONTEST =
  /\b(?:reg(?:ional)?\.?\s+board\s+(?:of\s+school\s+)?trustees|educational\s+service\s+region|comm(?:unity)?\.?\s+college|judicial\s+circuit|appellate\s+court|supreme\s+court|multi[\s-]?township|congressional|u\.?s\.?\s+(?:senator|representative)|state\s+(?:senator|representative)|general\s+assembly)\b/iu;
const UNOFFICIAL_STATUS =
  /\b(?:unofficial|semi-?official|preliminary|partial|incomplete|test\s+deck|test\s+results?|sample|draft)\b/iu;
const OFFICIAL_STATUS = /\b(?:official|certified|canvass(?:ed)?)\b/iu;
const DOWNLOAD_DATE_NAME =
  /\b(?<year>20\d{2})\s+(?<month>jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(?<day>\d{1,2})\s+il\s+(?<county>[a-z0-9-]+)\.txt\b/iu;

const MONTHS: Readonly<Record<string, number>> = Object.freeze({
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
});

export type LibertyAspNetPost = {
  readonly fields: Readonly<Record<string, string>>;
  readonly folderControl: string;
  readonly formAction: string | null;
};

export type LibertyDownloadLink = {
  readonly label: string;
  readonly url: string;
  readonly electionDate: string | null;
  readonly countySlug: string | null;
};

export type IlLibertyCertification = {
  readonly accepted: boolean;
  readonly certified: boolean;
  readonly stampDate: string | null;
  readonly reason:
    | 'certified_explicit'
    | 'certified_post_canvass'
    | 'unofficial_pending_canvass'
    | 'rejected_unofficial'
    | 'rejected_pre_election';
};

export type LibertyWinner = {
  readonly name: string;
  readonly partyText: string | null;
  readonly votes: number;
};

export type LibertyContestOutcome = {
  readonly contestId: string;
  readonly tally: ContestTally;
  readonly winners: readonly LibertyWinner[];
  readonly openWriteInSeats: number;
  readonly tieAtCutoff: boolean;
  readonly sharedDistrict: boolean;
  readonly rejectedWinnerNames: readonly string[];
};

export type LibertyTurnoutSummary = {
  readonly precincts: number;
  readonly registeredVoters: number;
  readonly timesCounted: number;
  readonly turnoutPercent: number | null;
};

export type LibertyTxtParseOptions = {
  readonly jurisdiction?: string | null;
  readonly electionDate?: string | null;
  readonly electionLabel?: string | null;
  /** Date the archived export was fetched or verified (`YYYY-MM-DD`) for post-canvass certification. */
  readonly observedDate?: string | null;
  /** Override Illinois canvass completion date (`YYYY-MM-DD`); defaults to electionDate + 21 days. */
  readonly canvassDate?: string | null;
  /** When true, throws `ResultsFormatError` if certification rules do not mark the export certified. */
  readonly requireCertified?: boolean;
  /** When true (default), skips Yes/No, For/Against, and Retain ballot questions. */
  readonly skipBallotQuestions?: boolean;
};

export type LibertyTxtParseResult = {
  readonly stamp: string | null;
  readonly certification: IlLibertyCertification;
  readonly jurisdiction: string | null;
  readonly tallies: readonly ContestTally[];
  readonly contests: readonly LibertyContestOutcome[];
  readonly turnout: LibertyTurnoutSummary;
  readonly skippedBallotQuestions: number;
  readonly suspiciousRepeatWinners: readonly string[];
};

function validIsoDate(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(date.getTime()) ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date.toISOString().slice(0, 10);
}

/**
 * Parses a Liberty export timestamp (`Tue Apr 08 09:50:16 CDT 2025`, `Apr 8, 2025`, `M/D/YYYY`,
 * or `YYYY-MM-DD`) into an ISO calendar date.
 */
export function parseLibertyStampDate(stamp: string | null | undefined): string | null {
  if (stamp === null || stamp === undefined) return null;
  const trimmed = cleanCell(stamp);
  if (trimmed === '') return null;
  const iso = /(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/u.exec(trimmed);
  if (iso !== null) {
    return validIsoDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  }
  const slash = /(?<!\d)(\d{1,2})\/(\d{1,2})\/(\d{4})(?!\d)/u.exec(trimmed);
  if (slash !== null) {
    return validIsoDate(Number(slash[3]), Number(slash[1]), Number(slash[2]));
  }
  // Java / POSIX Date.toString() format used by UniSyn/Liberty tabulators:
  // e.g. "Tue Apr 08 09:50:16 CDT 2025" or "Mon Apr 24 11:00:11 CST 2023"
  const posix =
    /\b(?:(?:mon|tue|wed|thu|fri|sat|sun)\s+)?(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s+[A-Z]{2,5})?\s+(20\d{2})\b/iu.exec(
      trimmed,
    );
  if (posix !== null) {
    const month = MONTHS[(posix[1] ?? '').toLowerCase()];
    if (month !== undefined) {
      return validIsoDate(Number(posix[3]), month, Number(posix[2]));
    }
  }
  // English Month Day, Year (e.g. "Apr 8, 2025" or "April 16, 2025")
  const mdy =
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b/iu.exec(
      trimmed,
    );
  if (mdy !== null) {
    const month = MONTHS[(mdy[1] ?? '').toLowerCase()];
    if (month !== undefined) {
      return validIsoDate(Number(mdy[3]), month, Number(mdy[2]));
    }
  }
  // Day Month Year (e.g. "8 Apr 2025")
  const dmy =
    /\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?,?\s+(20\d{2})\b/iu.exec(
      trimmed,
    );
  if (dmy !== null) {
    const month = MONTHS[(dmy[2] ?? '').toLowerCase()];
    if (month !== undefined) {
      return validIsoDate(Number(dmy[3]), month, Number(dmy[1]));
    }
  }
  return null;
}

/**
 * Winner name safety guard: refuses candidate names containing digits, `#`, or the word
 * `"precinct"` (which indicate misparsed precinct/table rows), non-vote markers, or personal data.
 */
export function isDisqualifiedWinnerName(name: string): boolean {
  const trimmed = cleanCell(name).replace(/\s+/gu, ' ');
  if (trimmed === '') return true;
  if (DISQUALIFIED_WINNER_NAME.test(trimmed)) return true;
  if (SKIP_MARKER.test(trimmed) || UNNAMED_WRITE_IN.test(trimmed)) return true;
  if (looksPersonal(trimmed)) return true;
  return false;
}

/**
 * True when a contest title names a regional or multi-county body whose winner cannot be
 * determined solely from one county's partial export without cross-county aggregation.
 */
export function isLikelySharedDistrictContest(contestTitle: string): boolean {
  return SHARED_DISTRICT_CONTEST.test(contestTitle);
}

/**
 * Evaluates whether an Illinois Liberty Systems text export passes certification and canvass
 * rules: rejects pre-election test exports and explicit unofficial markers; certifies only
 * explicitly official exports or exports stamped on or after the Illinois canvass completion date.
 */
export function evaluateIlLibertyCertification(input: {
  readonly stamp: string | null;
  readonly headerNote: string | null;
  readonly electionDate?: string | null;
  readonly observedDate?: string | null;
  readonly canvassDate?: string | null;
}): IlLibertyCertification {
  const stampDate = parseLibertyStampDate(input.stamp);
  const combinedStatus = `${input.headerNote ?? ''} ${input.stamp ?? ''}`.trim();

  if (UNOFFICIAL_STATUS.test(combinedStatus)) {
    return {
      accepted: false,
      certified: false,
      stampDate,
      reason: 'rejected_unofficial',
    };
  }
  if (
    input.electionDate !== undefined &&
    input.electionDate !== null &&
    /^\d{4}-\d{2}-\d{2}$/u.test(input.electionDate) &&
    stampDate !== null &&
    stampDate < input.electionDate
  ) {
    return {
      accepted: false,
      certified: false,
      stampDate,
      reason: 'rejected_pre_election',
    };
  }
  if (OFFICIAL_STATUS.test(combinedStatus)) {
    return {
      accepted: true,
      certified: true,
      stampDate,
      reason: 'certified_explicit',
    };
  }
  if (
    input.electionDate !== undefined &&
    input.electionDate !== null &&
    /^\d{4}-\d{2}-\d{2}$/u.test(input.electionDate) &&
    stampDate !== null
  ) {
    const cutoff =
      input.canvassDate !== undefined &&
      input.canvassDate !== null &&
      /^\d{4}-\d{2}-\d{2}$/u.test(input.canvassDate)
        ? input.canvassDate
        : addDays(input.electionDate, IL_CANVASS_DAYS);
    if (stampDate >= cutoff) {
      return {
        accepted: true,
        certified: true,
        stampDate,
        reason: 'certified_post_canvass',
      };
    }
    const observedDate =
      input.observedDate !== undefined &&
      input.observedDate !== null &&
      /^\d{4}-\d{2}-\d{2}$/u.test(input.observedDate)
        ? input.observedDate
        : null;
    const minFinalDate = addDays(input.electionDate, IL_LIBERTY_MIN_FINAL_DAYS);
    if (observedDate !== null && observedDate >= cutoff && stampDate >= minFinalDate) {
      return {
        accepted: true,
        certified: true,
        stampDate,
        reason: 'certified_post_canvass',
      };
    }
  }
  return {
    accepted: true,
    certified: false,
    stampDate,
    reason: 'unofficial_pending_canvass',
  };
}

/** Builds the canonical HTTPS Past Elections URL for an Illinois Liberty county slug. */
export function libertyPastElectionsUrl(countySlug: string): string {
  const cleaned = countySlug.trim().toLowerCase();
  if (!/^[a-z0-9-]+$/u.test(cleaned)) {
    throw new ResultsFormatError(SOURCE_ID, 'invalid Illinois Liberty county slug');
  }
  return `https://il-${cleaned}${LIBERTY_HOST_SUFFIX}/pastelections.aspx`;
}

/**
 * Extracts ASP.NET hidden form fields and the `"Comma Separated Files"` folder postback control
 * from a Liberty Systems `pastelections.aspx` page.
 */
export function extractLibertyFolderPost(html: string): LibertyAspNetPost | null {
  const $ = load(html);
  const fields: Record<string, string> = {};
  $('input[type="hidden"][name]').each((_, el) => {
    const name = cleanCell($(el).attr('name'));
    if (name !== '') {
      fields[name] = $(el).attr('value') ?? '';
    }
  });
  let folderControl: string | null = null;
  for (const el of $('a, input[type="submit"], button').toArray()) {
    const $el = $(el);
    const label = cleanCell($el.text() || $el.attr('value') || '');
    if (label.toLowerCase() !== LIBERTY_CSV_FOLDER_LABEL.toLowerCase()) continue;
    const href = $el.attr('href') ?? $el.attr('onclick') ?? '';
    const postback = /__doPostBack\(['"]([^'"]+)['"]/u.exec(href);
    if (postback?.[1] !== undefined) {
      folderControl = postback[1];
      break;
    }
    const nameAttr = cleanCell($el.attr('name'));
    if (nameAttr !== '') {
      folderControl = nameAttr;
      break;
    }
  }
  if (folderControl === null) {
    if (Object.keys(fields).length === 0) return null;
    folderControl = LIBERTY_DEFAULT_FOLDER_CONTROL;
  }
  const formAction = cleanCell($('form').first().attr('action')) || null;
  return { fields, folderControl, formAction };
}

/** Encodes the ASP.NET postback payload needed to open the `"Comma Separated Files"` folder. */
export function encodeLibertyFolderPostBody(post: LibertyAspNetPost): Uint8Array {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(post.fields)) {
    params.set(key, value);
  }
  if (post.folderControl.includes('$') && !params.has('__EVENTTARGET')) {
    params.set('__EVENTTARGET', post.folderControl);
    params.set('__EVENTARGUMENT', '');
  }
  params.set(post.folderControl, LIBERTY_CSV_FOLDER_LABEL);
  return new TextEncoder().encode(params.toString());
}

/**
 * Extracts `SharedFiles/Download.aspx` text-file links from a Liberty Systems folder listing
 * page, parsing `<yyyy> <mon> <d> il <county>.txt` dates and restricting targets to HTTPS
 * `accessliberty.com` URLs.
 */
export function parseLibertyDownloadLinks(
  html: string,
  baseUrl: string,
): readonly LibertyDownloadLink[] {
  const $ = load(html);
  const links: LibertyDownloadLink[] = [];
  const seen = new Set<string>();
  $('a[href]').each((_, anchor) => {
    const href = cleanCell($(anchor).attr('href'));
    const label = cleanCell($(anchor).text());
    if (href === '' || !/sharedfiles\/download\.aspx/iu.test(href)) return;
    let resolved: URL;
    try {
      resolved = new URL(href, baseUrl);
    } catch {
      return;
    }
    if (
      resolved.protocol !== 'https:' ||
      !resolved.hostname.toLowerCase().endsWith(LIBERTY_HOST_SUFFIX)
    ) {
      return;
    }
    const url = resolved.toString();
    if (seen.has(url)) return;
    const match =
      DOWNLOAD_DATE_NAME.exec(label) ?? DOWNLOAD_DATE_NAME.exec(decodeURIComponent(url));
    const isTxt = /\.txt\b/iu.test(label) || match !== null;
    if (!isTxt) return;
    seen.add(url);
    let electionDate: string | null = null;
    let countySlug: string | null = null;
    if (match?.groups !== undefined) {
      const month = MONTHS[(match.groups['month'] ?? '').toLowerCase()];
      if (month !== undefined) {
        electionDate = validIsoDate(
          Number(match.groups['year']),
          month,
          Number(match.groups['day']),
        );
      }
      countySlug = (match.groups['county'] ?? '').toLowerCase() || null;
    }
    links.push({ label: label || url, url, electionDate, countySlug });
  });
  return links;
}

function normalizeHeaderKey(raw: string): string {
  return cleanCell(raw).replace(/^#+/u, '').replace(/\s+/gu, ' ').toLowerCase();
}

function findColumn(header: readonly string[], aliases: readonly string[]): number {
  const normalized = header.map(normalizeHeaderKey);
  for (const alias of aliases) {
    const idx = normalized.indexOf(alias.toLowerCase());
    if (idx >= 0) return idx;
  }
  return -1;
}

type RawContestBucket = {
  readonly contestId: string;
  readonly title: string;
  readonly seats: number;
  readonly candidateVotes: Map<string, { votes: number; party: string | null; writeIn: boolean }>;
  readonly unnamedWriteIns: Map<string, number>;
  readonly rawChoices: Set<string>;
};

/**
 * Parses an Illinois Liberty Systems `"Comma Separated Files"` text export into canonical
 * `ContestTally` rows, winner outcomes (guarded against precinct-row leaks, ties, write-in-led
 * seats, and repeat-winner anomalies), certification verdict, and precinct turnout summary.
 */
export function parseLibertyTxt(
  raw: Uint8Array | string,
  options: LibertyTxtParseOptions = {},
): LibertyTxtParseResult {
  const text = typeof raw === 'string' ? stripBom(raw) : decodeText(raw);
  const trimmed = text.trimStart();
  if (trimmed === '' || trimmed.startsWith('<')) {
    throw new ResultsFormatError(SOURCE_ID, 'the Liberty export is empty or HTML');
  }

  let rows: string[][];
  try {
    rows = parseCsv(text, {
      relax_column_count: true,
      skip_empty_lines: true,
      record_delimiter: ['\r\n', '\n'],
    });
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the Liberty export is not a valid CSV text file');
  }

  let header: string[] | null = null;
  let sawAnyHashRow = false;
  let turnoutHeader: string[] | null = null;
  let stamp: string | null = null;
  let headerNote: string | null = null;
  const dataRows: string[][] = [];
  const turnoutRows: string[][] = [];

  const isContestHeaderRow = (row: readonly string[]): boolean =>
    findColumn(row, ['contestid', 'contest id']) >= 0 &&
    findColumn(row, ['contesttitle', 'contest title']) >= 0 &&
    findColumn(row, ['voteforvalue', 'vote for value', 'vote for']) >= 0 &&
    findColumn(row, ['candidate name', 'candidatename', 'candidate']) >= 0 &&
    findColumn(row, ['votes', 'vote count', 'votecount']) >= 0;

  for (const row of rows) {
    if (row.length === 0) continue;
    const first = cleanCell(row[0]);
    if (first.startsWith('#')) {
      sawAnyHashRow = true;
      // Real Liberty UniSyn exports include up to three #-prefixed header rows:
      // RecordType 0 (metadata), RecordType 1 (contest tallies), and RecordType 2 (ballot counts
      // near the end of the file). Keep the first RecordType 1 contest header so the trailing
      // RecordType 2 header never overwrites it.
      if (isContestHeaderRow(row)) {
        header ??= row;
      } else if (findColumn(row, ['ballotcount', 'ballot count']) >= 0) {
        turnoutHeader ??= row;
      }
      continue;
    }
    if (first === '0') {
      stamp ??= cleanCell(row[2]) || null;
      const extraNote = row
        .slice(1)
        .map((cell) => cleanCell(cell))
        .filter((cell) => cell !== '')
        .join(' ');
      headerNote ??= extraNote || null;
      continue;
    }
    if (first === '1') {
      dataRows.push(row);
      continue;
    }
    if (first === '2') {
      turnoutRows.push(row);
    }
  }

  if (!sawAnyHashRow) {
    throw new ResultsFormatError(SOURCE_ID, 'the Liberty export has no #-prefixed header row');
  }
  if (header === null) {
    throw new ResultsFormatError(
      SOURCE_ID,
      'the Liberty header lacks required ContestID/ContestTitle/VoteForValue/Candidate Name/Votes columns',
    );
  }

  const colContestId = findColumn(header, ['contestid', 'contest id']);
  const colContestTitle = findColumn(header, ['contesttitle', 'contest title']);
  const colVoteFor = findColumn(header, ['voteforvalue', 'vote for value', 'vote for']);
  const colCandidate = findColumn(header, ['candidate name', 'candidatename', 'candidate']);
  const colParty = findColumn(header, ['party name', 'partyname', 'party']);
  const colVotes = findColumn(header, ['votes', 'vote count', 'votecount']);
  const colPrecinctId = findColumn(header, ['precinctid', 'precinct id', 'precinct']);
  const colPrecinctName = findColumn(header, ['precinctname', 'precinct name']);

  if (
    colContestId < 0 ||
    colContestTitle < 0 ||
    colVoteFor < 0 ||
    colCandidate < 0 ||
    colVotes < 0
  ) {
    throw new ResultsFormatError(
      SOURCE_ID,
      'the Liberty header lacks required ContestID/ContestTitle/VoteForValue/Candidate Name/Votes columns',
    );
  }

  const certification = evaluateIlLibertyCertification({
    stamp,
    headerNote,
    ...(options.electionDate === undefined ? {} : { electionDate: options.electionDate }),
    ...(options.observedDate === undefined ? {} : { observedDate: options.observedDate }),
    ...(options.canvassDate === undefined ? {} : { canvassDate: options.canvassDate }),
  });

  if (!certification.accepted) {
    throw new ResultsFormatError(SOURCE_ID, `Liberty export rejected: ${certification.reason}`);
  }
  if (options.requireCertified === true && !certification.certified) {
    throw new ResultsFormatError(
      SOURCE_ID,
      `Liberty export is not certified: ${certification.reason}`,
    );
  }

  const contests = new Map<string, RawContestBucket>();
  const precinctRegistered = new Map<string, number>();
  const precinctCounted = new Map<string, number>();

  for (const row of dataRows) {
    if (
      row.length <
      Math.max(colContestId, colContestTitle, colVoteFor, colCandidate, colVotes) + 1
    ) {
      continue;
    }
    const contestId = cleanCell(row[colContestId]);
    const contestTitle = cleanCell(row[colContestTitle]).replace(/\s+/gu, ' ');
    const seatsRaw = countCell(SOURCE_ID, row[colVoteFor]) ?? 0;
    const candidateRaw = cleanCell(row[colCandidate]).replace(/\s+/gu, ' ');
    const partyRaw = colParty >= 0 ? cleanCell(row[colParty]) || null : null;
    const votes = countCell(SOURCE_ID, row[colVotes]) ?? 0;
    const precinctKey = colPrecinctId >= 0 ? cleanCell(row[colPrecinctId]) : '';
    const precinctName = colPrecinctName >= 0 ? cleanCell(row[colPrecinctName]).toUpperCase() : '';
    if (precinctKey === '0000' || precinctName === 'TOTAL') {
      continue;
    }

    if (votes < 0) {
      throw new ResultsFormatError(SOURCE_ID, 'a Liberty vote count is negative');
    }

    const lowerCand = candidateRaw.toLowerCase().replace(/\s+/gu, '');
    if (precinctKey !== '' && lowerCand === 'registeredvoters') {
      const existing = precinctRegistered.get(precinctKey) ?? 0;
      if (votes > existing) precinctRegistered.set(precinctKey, votes);
      continue;
    }
    if (precinctKey !== '' && lowerCand === 'timescounted') {
      precinctCounted.set(precinctKey, (precinctCounted.get(precinctKey) ?? 0) + votes);
      continue;
    }
    if (contestId === '' || contestTitle === '' || candidateRaw === '') continue;

    let bucket = contests.get(contestId);
    if (bucket === undefined) {
      bucket = {
        contestId,
        title: contestTitle,
        seats: seatsRaw > 0 ? seatsRaw : 0,
        candidateVotes: new Map(),
        unnamedWriteIns: new Map(),
        rawChoices: new Set(),
      };
      contests.set(contestId, bucket);
    }

    if (SKIP_MARKER.test(candidateRaw)) {
      continue;
    }
    bucket.rawChoices.add(candidateRaw);

    if (UNNAMED_WRITE_IN.test(candidateRaw)) {
      const key = candidateRaw.toUpperCase();
      bucket.unnamedWriteIns.set(key, (bucket.unnamedWriteIns.get(key) ?? 0) + votes);
      continue;
    }

    const wiMatch = NAMED_WRITE_IN.exec(candidateRaw);
    const name = wiMatch?.[1] !== undefined ? cleanCell(wiMatch[1]) : candidateRaw;
    if (name === '' || looksPersonal(name)) {
      continue;
    }
    const existing = bucket.candidateVotes.get(name) ?? {
      votes: 0,
      party: partyRaw,
      writeIn: wiMatch !== null,
    };
    existing.votes += votes;
    existing.writeIn = existing.writeIn && wiMatch !== null;
    if (existing.party === null && partyRaw !== null) existing.party = partyRaw;
    bucket.candidateVotes.set(name, existing);
  }

  const skipQuestions = options.skipBallotQuestions !== false;
  let skippedBallotQuestions = 0;
  const jurisdiction = options.jurisdiction ?? null;
  const electionLabel = options.electionLabel ?? null;

  type PreliminaryOutcome = {
    readonly contestId: string;
    readonly tally: ContestTally;
    readonly winners: LibertyWinner[];
    readonly openWriteInSeats: number;
    readonly tieAtCutoff: boolean;
    readonly sharedDistrict: boolean;
    readonly rejectedWinnerNames: string[];
  };

  const preliminary: PreliminaryOutcome[] = [];

  for (const bucket of contests.values()) {
    if (looksPersonal(bucket.title)) continue;
    const allChoices = [...bucket.rawChoices];
    if (
      skipQuestions &&
      allChoices.length > 0 &&
      allChoices.every((choice) => QUESTION_CHOICE.test(choice) || SKIP_MARKER.test(choice))
    ) {
      skippedBallotQuestions += 1;
      continue;
    }

    const acc = new ContestAccumulator(bucket.title, {
      districtText: null,
      partyText: null,
      electionLabel,
    });
    const magnitude = bucket.seats > 0 ? bucket.seats : null;
    for (const [name, info] of bucket.candidateVotes) {
      acc.add({
        choice: name,
        namedWriteIn: info.writeIn ? name : null,
        partyText: info.party,
        votes: info.votes,
        place: jurisdiction,
        magnitude,
      });
    }
    for (const votes of bucket.unnamedWriteIns.values()) {
      acc.add({
        choice: 'WRITE-IN',
        namedWriteIn: null,
        partyText: null,
        votes,
        place: jurisdiction,
        magnitude,
      });
    }
    const tally = acc.tally(SOURCE_ID, jurisdiction);
    if (tally.candidates.length === 0 && tally.writeInTotal === 0) continue;

    // Rank named candidates together with unnamed write-in lines so an unnamed write-in
    // holding a seat leaves that seat open rather than promoting the next named candidate.
    type Ranked =
      | {
          readonly kind: 'candidate';
          readonly name: string;
          readonly partyText: string | null;
          readonly votes: number;
        }
      | { readonly kind: 'writein'; readonly name: string; readonly votes: number };
    const ranked: Ranked[] = [];
    for (const cand of tally.candidates) {
      if (cand.votes > 0) {
        ranked.push({
          kind: 'candidate',
          name: cand.name,
          partyText: cand.partyText,
          votes: cand.votes,
        });
      }
    }
    for (const [wiName, wiVotes] of bucket.unnamedWriteIns) {
      if (wiVotes > 0) {
        ranked.push({ kind: 'writein', name: wiName, votes: wiVotes });
      }
    }
    ranked.sort((a, b) => b.votes - a.votes || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

    const seats = bucket.seats;
    const winners: LibertyWinner[] = [];
    const rejectedWinnerNames: string[] = [];
    let openWriteInSeats = 0;
    let tieAtCutoff = false;

    if (seats > 0 && ranked.length > 0) {
      const cutoff = ranked[seats - 1];
      const next = ranked[seats];
      tieAtCutoff = cutoff !== undefined && next !== undefined && cutoff.votes === next.votes;
      const top =
        tieAtCutoff && cutoff !== undefined
          ? ranked.filter((entry) => entry.votes > cutoff.votes)
          : ranked.slice(0, seats);
      for (const entry of top) {
        if (entry.kind === 'writein') {
          openWriteInSeats += 1;
          continue;
        }
        if (isDisqualifiedWinnerName(entry.name)) {
          rejectedWinnerNames.push(entry.name);
          continue;
        }
        winners.push({ name: entry.name, partyText: entry.partyText, votes: entry.votes });
      }
    }

    preliminary.push({
      contestId: bucket.contestId,
      tally,
      winners,
      openWriteInSeats,
      tieAtCutoff,
      sharedDistrict: isLikelySharedDistrictContest(bucket.title),
      rejectedWinnerNames,
    });
  }

  // Repeat-winner guard: refuse any name that appears to win 3 or more unrelated contests in one file.
  const winsByName = new Map<string, Set<string>>();
  for (const item of preliminary) {
    for (const winner of item.winners) {
      const norm = winner.name.toLowerCase();
      const seenTitles = winsByName.get(norm) ?? new Set<string>();
      seenTitles.add(item.tally.contestName.toLowerCase());
      winsByName.set(norm, seenTitles);
    }
  }
  const suspiciousRepeatWinners = [...winsByName.entries()]
    .filter(([, titles]) => titles.size >= 3)
    .map(([name]) => name)
    .sort();
  const suspiciousSet = new Set(suspiciousRepeatWinners);

  const finalContests: LibertyContestOutcome[] = preliminary.map((item) => {
    const kept: LibertyWinner[] = [];
    const rejected = [...item.rejectedWinnerNames];
    for (const winner of item.winners) {
      if (suspiciousSet.has(winner.name.toLowerCase())) {
        rejected.push(winner.name);
      } else {
        kept.push(winner);
      }
    }
    return {
      ...item,
      winners: kept,
      rejectedWinnerNames: rejected,
    };
  });

  if (precinctCounted.size === 0 && turnoutHeader !== null && turnoutRows.length > 0) {
    const colT2PrecinctId = findColumn(turnoutHeader, ['precinctid', 'precinct id', 'precinct']);
    const colT2PrecinctName = findColumn(turnoutHeader, ['precinctname', 'precinct name']);
    const colT2Ballots = findColumn(turnoutHeader, ['ballotcount', 'ballot count']);
    if (colT2PrecinctId >= 0 && colT2Ballots >= 0) {
      for (const row of turnoutRows) {
        const pctId = cleanCell(row[colT2PrecinctId]);
        const pctName =
          colT2PrecinctName >= 0 ? cleanCell(row[colT2PrecinctName]).toUpperCase() : '';
        if (pctId === '' || pctId === '0000' || pctName === 'TOTAL') continue;
        const ballots = countCell(SOURCE_ID, row[colT2Ballots]) ?? 0;
        if (ballots < 0) continue;
        precinctCounted.set(pctId, (precinctCounted.get(pctId) ?? 0) + ballots);
      }
    }
  }

  const precinctIds = new Set([...precinctRegistered.keys(), ...precinctCounted.keys()]);
  const registeredVoters = [...precinctRegistered.values()].reduce((a, b) => a + b, 0);
  const timesCounted = [...precinctCounted.values()].reduce((a, b) => a + b, 0);
  const turnoutPercent =
    registeredVoters > 0 ? Math.round((timesCounted / registeredVoters) * 10_000) / 100 : null;

  return {
    stamp,
    certification,
    jurisdiction,
    tallies: sortTallies(finalContests.map((item) => item.tally)),
    contests: finalContests,
    turnout: {
      precincts: precinctIds.size,
      registeredVoters,
      timesCounted,
      turnoutPercent,
    },
    skippedBallotQuestions,
    suspiciousRepeatWinners,
  };
}

/**
 * Fetches a county's Liberty Systems `"Comma Separated Files"` folder listing via plain HTTPS
 * requests through `ctx.fetcher` (GET `pastelections.aspx`, then POST the hidden ASP.NET fields
 * using a per-run host-scoped anonymous session cookie jar).
 */
export async function fetchLibertyCountyLinks(
  ctx: RunContext,
  countySlug: string,
): Promise<readonly LibertyDownloadLink[]> {
  const pageUrl = libertyPastElectionsUrl(countySlug);
  const initial = await ctx.fetcher.fetch({
    url: pageUrl,
    class: 'adapter',
    state: 'IL',
    anonymousSession: true,
  });
  if (initial.kind !== 'ok') {
    throw new ResultsFetchError(
      SOURCE_ID,
      initial.kind === 'challenge'
        ? 'challenge'
        : initial.kind === 'not_modified'
          ? 'not_modified'
          : initial.reason,
    );
  }
  const initialBytes = await ctx.bucket.getBytes(initial.cacheKey);
  if (initialBytes === null) {
    throw new ResultsFetchError(SOURCE_ID, 'not_cached');
  }
  const initialHtml = decodeText(initialBytes);
  const directLinks = parseLibertyDownloadLinks(initialHtml, initial.finalUrl);
  if (directLinks.length > 0) {
    return directLinks;
  }
  const post = extractLibertyFolderPost(initialHtml);
  if (post === null) {
    return [];
  }
  const postUrl =
    post.formAction !== null
      ? new URL(post.formAction, initial.finalUrl).toString()
      : initial.finalUrl;
  const folder = await ctx.fetcher.fetch({
    url: postUrl,
    method: 'POST',
    body: encodeLibertyFolderPostBody(post),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    class: 'adapter',
    state: 'IL',
    anonymousSession: true,
  });
  if (folder.kind !== 'ok') {
    throw new ResultsFetchError(
      SOURCE_ID,
      folder.kind === 'challenge'
        ? 'challenge'
        : folder.kind === 'not_modified'
          ? 'not_modified'
          : folder.reason,
    );
  }
  const folderBytes = await ctx.bucket.getBytes(folder.cacheKey);
  if (folderBytes === null) {
    throw new ResultsFetchError(SOURCE_ID, 'not_cached');
  }
  return parseLibertyDownloadLinks(decodeText(folderBytes), folder.finalUrl);
}

export type IlLibertyTxtCountyConfig = {
  readonly slug: string;
  readonly county: string;
  readonly countyFips: string;
  readonly dates: readonly string[];
};

export type IlLibertyCountyConfig = IlLibertyTxtCountyConfig;

/**
 * Verified Illinois county portals on Liberty Systems (`accessliberty.com`) publishing
 * April 2023 and April 2025 consolidated election Comma Separated Files text exports.
 */
export const IL_LIBERTY_TXT_COUNTIES: readonly IlLibertyTxtCountyConfig[] = Object.freeze([
  {
    slug: 'bureau',
    county: 'Bureau County',
    countyFips: '17011',
    dates: ['2023-04-04', '2025-04-01'],
  },
  {
    slug: 'christian',
    county: 'Christian County',
    countyFips: '17021',
    dates: ['2023-04-04', '2025-04-01'],
  },
  {
    slug: 'clark',
    county: 'Clark County',
    countyFips: '17023',
    dates: ['2023-04-04', '2025-04-01'],
  },
  {
    slug: 'dewitt',
    county: 'De Witt County',
    countyFips: '17039',
    dates: ['2023-04-04', '2025-04-01'],
  },
  {
    slug: 'edgar',
    county: 'Edgar County',
    countyFips: '17045',
    dates: ['2023-04-04', '2025-04-01'],
  },
  {
    slug: 'livingston',
    county: 'Livingston County',
    countyFips: '17105',
    dates: ['2023-04-04', '2025-04-01'],
  },
  {
    slug: 'mason',
    county: 'Mason County',
    countyFips: '17125',
    dates: ['2023-04-04', '2025-04-01'],
  },
  {
    slug: 'moultrie',
    county: 'Moultrie County',
    countyFips: '17139',
    dates: ['2023-04-04', '2025-04-01'],
  },
  {
    slug: 'putnam',
    county: 'Putnam County',
    countyFips: '17155',
    dates: ['2023-04-04', '2025-04-01'],
  },
]);

export const IL_LIBERTY_COUNTIES: readonly IlLibertyCountyConfig[] = IL_LIBERTY_TXT_COUNTIES;

const LIBERTY_BY_SLUG: ReadonlyMap<string, IlLibertyTxtCountyConfig> = new Map(
  IL_LIBERTY_TXT_COUNTIES.map((entry) => [entry.slug, entry]),
);
const LIBERTY_BY_FIPS: ReadonlyMap<string, IlLibertyTxtCountyConfig> = new Map(
  IL_LIBERTY_TXT_COUNTIES.map((entry) => [entry.countyFips, entry]),
);
const LIBERTY_ALL_DATES: readonly string[] = Object.freeze(
  [...new Set(IL_LIBERTY_TXT_COUNTIES.flatMap((entry) => entry.dates))].sort(),
);

/** Resolves an Illinois Liberty county entry from a stored export's URL or FIPS-prefixed key. */
export function ilLibertyCountyFromStored(
  stored: Pick<StoredExport, 'url' | 'objectKey'>,
): IlLibertyTxtCountyConfig | null {
  try {
    const host = new URL(stored.url).hostname.toLowerCase();
    const hostSlug = /^il-([a-z0-9-]+)\.accessliberty\.com$/u.exec(host)?.[1];
    if (hostSlug !== undefined) {
      const found = LIBERTY_BY_SLUG.get(hostSlug);
      if (found !== undefined) return found;
    }
  } catch {
    // Fall through to objectKey lookup.
  }
  const base = stored.objectKey.split('/').at(-1) ?? '';
  const fips = /^(\d{5})-/u.exec(base)?.[1];
  if (fips !== undefined) {
    return LIBERTY_BY_FIPS.get(fips) ?? null;
  }
  return null;
}

function libertyCountiesForDate(date: string): readonly IlLibertyTxtCountyConfig[] {
  return IL_LIBERTY_TXT_COUNTIES.filter((entry) => entry.dates.includes(date));
}

function electionLabelForDate(date: string): string | null {
  const year = date.slice(0, 4);
  if (!/^\d{4}$/u.test(year)) return null;
  if (date.slice(5, 7) === '04') return `${year} Consolidated Election`;
  if (date.slice(5, 7) === '11') return `${year} General Election`;
  return `${year} Election`;
}

/**
 * Illinois Liberty Systems Comma Separated Files county results source (`il-liberty-txt`):
 * reads archived April 2023 and April 2025 consolidated election CSV text exports from
 * verified Illinois county clerks' Past Elections portals.
 */
export const ilLibertyTxtResults: StateResultsSource = {
  id: SOURCE_ID,
  state: 'IL',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: null,
  severalPerDate: true,
  countyScoped: true,
  backfillListedDates: true,
  parserVersion: 1,

  listDates(): Promise<readonly string[] | null> {
    return Promise.resolve(LIBERTY_ALL_DATES);
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const entries = libertyCountiesForDate(date);
    if (entries.length === 0) return null;
    let first: StoredExport | null = null;
    let lastError: ResultsFetchError | null = null;
    for (const entry of entries) {
      try {
        const links = await fetchLibertyCountyLinks(ctx, entry.slug);
        const target = links.find((link) => link.electionDate === date);
        if (target === undefined) continue;
        const stored = await downloadExport(ctx, ilLibertyTxtResults, {
          date,
          url: target.url,
          fileName: `${entry.countyFips}-${entry.slug}-${date}.txt`,
          previous: previous?.url === target.url ? previous : null,
        });
        first ??= stored;
      } catch (error) {
        if (error instanceof ResultsFetchError) {
          lastError = error;
          continue;
        }
        throw error;
      }
    }
    if (first === null && lastError !== null) {
      throw lastError;
    }
    return first;
  },

  parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
    const county = ilLibertyCountyFromStored(stored);
    const parsed = parseLibertyTxt(raw, {
      jurisdiction: county?.county ?? null,
      electionDate: stored.date,
      electionLabel: electionLabelForDate(stored.date),
      observedDate: verifiedAtOf(stored).slice(0, 10),
      requireCertified: false,
      skipBallotQuestions: true,
    });
    return Promise.resolve(parsed.tallies);
  },

  parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    const parsed = parseLibertyTxt(raw, {
      jurisdiction: null,
      electionDate: date,
      electionLabel: electionLabelForDate(date),
      requireCertified: false,
      skipBallotQuestions: true,
    });
    return Promise.resolve(parsed.tallies);
  },

  certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    try {
      const county = ilLibertyCountyFromStored(stored);
      const parsed = parseLibertyTxt(raw, {
        jurisdiction: county?.county ?? null,
        electionDate: stored.date,
        electionLabel: electionLabelForDate(stored.date),
        observedDate: verifiedAtOf(stored).slice(0, 10),
        requireCertified: false,
        skipBallotQuestions: true,
      });
      return Promise.resolve(
        parsed.certification.accepted &&
          parsed.certification.certified &&
          parsed.tallies.length > 0,
      );
    } catch {
      return Promise.resolve(false);
    }
  },
};

export const ilLibertyResults: StateResultsSource = ilLibertyTxtResults;
export const SOURCE: StateResultsSource = ilLibertyTxtResults;
