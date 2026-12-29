// Illinois regional Election-Night Reporting (ENR) and county election results parsers & reader:
//   - PollResults / Liberty live JSON (`il-*.pollresults.net/Home/ElectionData`, 33 counties):
//     parses Races/Candidates/Stats.VoteFor and turnout stats, enforces strict election-date
//     pinning (blocking April 2027 rotation from overwriting November 2026), and handles the
//     vendor's hardcoded `Final: false` flag safely via Illinois's 21-day county canvass window.
//   - Liberty Systems (`accessliberty.com`): HTML & JSON county/regional election summaries
//   - GBS Vote (`*.results.gbsvote.com/.../manifest.json`, 13 counties): official/certified
//     manifest discovery and election results JSON
//   - Platinum Technology Resource (`platinumelectionresults.com`, 9 counties): summary links,
//     HTML/JSON reports, and canvass PDF reports
//   - Hart InterCivic cumulative reports (Iroquois, White), Calhoun PCL printer stream (`.pdf`),
//     and county canvass PDFs/pages across 80 Illinois counties, gracefully skipping refusing
//     hosts (Lake, Champaign, Kendall) without failing the batch.
import { looksPersonal } from '@citizenrun/shared';
import { load } from 'cheerio';
import { ForbiddenHostError } from '../../lib/fetch/errors.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  evaluateCanvassCertification,
  extractCanvassPdfLines,
  parseCountyCanvassPdf,
} from './county-canvass-pdf.ts';
import {
  IL_ADDITIONAL_COUNTIES,
  IL_COUNTY_CANVASS_DAYS,
  IL_COUNTY_SOURCES,
  IL_NOV_2026_ELECTION_DATE,
  IL_POLLRESULTS_COUNTIES,
  IL_REFUSING_COUNTIES,
  assertIlElectionDateMatch,
  evaluateIlCountyCertification,
  extractIlCountyResultLinks,
  extractIlElectionDate,
  findIlCountySource,
  isPclPrinterPayload,
  parseEl45aPrinterReport,
  parseIlHartCumulative,
  stripPclEscapeCodes,
} from './il-county-formats.ts';
import type {
  IlCountyCertification,
  IlCountySourceEntry,
  IlRefusingCounty,
} from './il-county-formats.ts';
import {
  ContestAccumulator,
  cleanCell,
  countCell,
  decodeText,
  parseJsonPayload,
  parseSeatCountFromTitle,
  parseVoteForInstruction,
  sortTallies,
  stripBom,
} from './read.ts';
import {
  ExportSidecarSchema,
  downloadExport,
  exportKey,
  storedFileName,
  verifiedAtOf,
} from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export {
  IL_ADDITIONAL_COUNTIES,
  IL_COUNTY_CANVASS_DAYS,
  IL_COUNTY_SOURCES,
  IL_NOV_2026_ELECTION_DATE,
  IL_POLLRESULTS_COUNTIES,
  IL_REFUSING_COUNTIES,
  assertIlElectionDateMatch,
  evaluateIlCountyCertification,
  extractIlCountyResultLinks,
  extractIlElectionDate,
  findIlCountySource,
  isPclPrinterPayload,
  parseEl45aPrinterReport,
  parseIlHartCumulative,
  stripPclEscapeCodes,
};
export type { IlCountyCertification, IlCountySourceEntry, IlRefusingCounty };

export const SOURCE_IDS = ['il-regional-enr', 'il-platinum-results'] as const;
const PLATINUM_SOURCE_ID = 'il-platinum-results' as const;
const SOURCE_ID = SOURCE_IDS[0];

export const LIBERTY_HOST = 'accessliberty.com';
export const POLLRESULTS_HOST = 'pollresults.net';
export const GBS_HOST = 'results.gbsvote.com';
export const GBS_MANIFEST_URL = 'https://results.gbsvote.com/manifest.json';
export const PLATINUM_HOST = 'platinumelectionresults.com';
export const PLATINUM_SUMMARY_BASE_URL =
  'https://platinumelectionresults.com/history/reports/summary/';

export type IlRegionalEnrPlatform =
  'liberty' | 'pollresults' | 'gbs' | 'platinum' | 'hart' | 'pcl-el45a' | 'county-canvass';

export type IlRegionalEnrParseOptions = {
  readonly jurisdiction?: string | null;
  /** When true, rejects payloads that do not carry official or post-canvass certified provenance. */
  readonly requireOfficial?: boolean;
  /** Pin parser to this exact ISO election date (e.g. `'2026-11-03'`) to guard against rotation. */
  readonly expectedElectionDate?: string | null;
  /** Date the payload was fetched/verified (`YYYY-MM-DD`) for Illinois 21-day canvass provenance. */
  readonly observedDate?: string | null;
  /** Allow post-canvass provenance when vendor omits explicit "Official" or hardcodes `Final: false`. */
  readonly allowPostCanvassProvenance?: boolean;
};

export type IlPollresultsTurnout = {
  readonly ballotsCount: number | null;
  readonly registeredVoters: number | null;
  readonly precinctsReported: number | null;
  readonly totalPrecincts: number | null;
};

export type IlRegionalEnrResult = {
  readonly platform: IlRegionalEnrPlatform;
  readonly electionName: string | null;
  readonly electionDate: string | null;
  readonly jurisdiction: string | null;
  readonly statusText: string | null;
  readonly isOfficial: boolean;
  readonly tallies: readonly ContestTally[];
  readonly certification?: IlCountyCertification;
  readonly turnout?: IlPollresultsTurnout;
};

const NAMED_WRITE_IN = /^(.+?)\s*\(Write[\s-]*In\)$/iu;
const VOTE_FOR_WORD_OR_DIGIT =
  '(?:\\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)';
const VOTE_FOR_PATTERN = new RegExp(
  `\\bVote\\s+For\\s*:?\\s*(?:up\\s+to\\s+|not\\s+more\\s+than\\s+|no\\s+more\\s+than\\s+|at\\s+most\\s+)?(${VOTE_FOR_WORD_OR_DIGIT})\\b`,
  'iu',
);
const VOTE_FOR_PAREN = new RegExp(
  `\\(\\s*Vote\\s+For\\s*:?\\s*(?:up\\s+to\\s+|not\\s+more\\s+than\\s+|no\\s+more\\s+than\\s+|at\\s+most\\s+)?${VOTE_FOR_WORD_OR_DIGIT}\\s*\\)`,
  'iu',
);
const CONTEST_PARTY_SUFFIX =
  /(?:\s-\s(Democratic|Republican|Libertarian|Green|Nonpartisan|DEM|Dem|REP|Rep|LIB|Lib)|\s\((Democratic|Republican|Libertarian|Green|DEM|Dem|REP|Rep|LIB|Lib)\))$/u;
const AGGREGATE_WRITE_IN =
  /^(?:write[\s-]*ins?|write[\s-]*in\s+(?:votes?|totals?)|unqualified\s+write[\s-]*in|unresolved\s+write[\s-]*ins?|scattered)$/iu;
const NON_CANDIDATE_ROW =
  /^(?:total(?:\s+votes(?:\s+cast)?)?|contest\s+totals?|cast\s+votes|ballots?\s+cast|under\s*votes?|over\s*votes?|blanks?|registered\s+voters?|turnout|precincts?\s+reporting|no\s+candidate(?:\s+filed)?|no\s+cand\.?|none\s+filed)$/iu;
const QUESTION_CHOICE_RE =
  /^(?:yes|no|for|against|retain|do\s+not\s+retain|not\s+retain|approve|reject|in\s+favor|opposed)$/iu;
const QUESTION_TITLE_RE =
  /\b(?:referendum|proposition|advisory\s+question|public\s+question|constitutional\s+amendment|ballot\s+(?:measure|question)|shall\s+the|judicial\s+retention|sales\s+tax\s+question)\b/iu;

function cleanJurisdictionPrefix(raw: string | null): string | null {
  if (raw === null) return null;
  const cleaned = cleanCell(raw)
    .replace(/^Illinois\s*[-–—]\s*/iu, '')
    .trim();
  return cleaned === '' ? null : cleaned;
}

/**
 * Strictly returns true only when an IL regional ENR status flag explicitly states official or
 * certified results (rejecting unofficial, preliminary, partial, test, or missing statuses).
 */
export function isIlEnrOfficialStatus(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value !== 'string') return false;
  const trimmed = cleanCell(value);
  if (trimmed === '') return false;
  if (/^(?:true|yes|y|1)$/iu.test(trimmed)) return true;
  if (/^(?:false|no|n|0)$/iu.test(trimmed)) return false;
  if (/\b(?:unofficial|preliminary|partial|incomplete|test|sample|draft)\b/iu.test(trimmed)) {
    return false;
  }
  return /\b(?:official|certified|canvass(?:ed)?)\b/iu.test(trimmed);
}

// --- Shared JSON & HTML extraction helpers ------------------------------------------------------

type JsonObj = Record<string, unknown>;

function isObj(value: unknown): value is JsonObj {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? (value as unknown[]) : [];
}

function pickValue(obj: JsonObj, keys: readonly string[]): unknown {
  const map = new Map<string, unknown>();
  for (const [k, v] of Object.entries(obj)) {
    map.set(k.toLowerCase(), v);
  }
  for (const key of keys) {
    const val = map.get(key.toLowerCase());
    if (val !== undefined && val !== null) return val;
  }
  return undefined;
}

function pickString(obj: JsonObj, keys: readonly string[]): string | null {
  const map = new Map<string, unknown>();
  for (const [k, v] of Object.entries(obj)) {
    map.set(k.toLowerCase(), v);
  }
  for (const key of keys) {
    const val = map.get(key.toLowerCase());
    if (typeof val === 'string') {
      const cleaned = cleanCell(val);
      if (cleaned !== '') return cleaned;
    } else if (typeof val === 'number' && Number.isFinite(val)) {
      return String(val);
    }
  }
  return null;
}

function pickBool(obj: JsonObj, keys: readonly string[]): boolean | null {
  const map = new Map<string, unknown>();
  for (const [k, v] of Object.entries(obj)) {
    map.set(k.toLowerCase(), v);
  }
  for (const key of keys) {
    const val = map.get(key.toLowerCase());
    if (typeof val === 'boolean') return val;
    if (typeof val === 'string') {
      const lower = cleanCell(val).toLowerCase();
      if (lower === 'true' || lower === 'yes' || lower === '1') return true;
      if (lower === 'false' || lower === 'no' || lower === '0') return false;
    }
  }
  return null;
}

function pickNonNegInt(source: string, obj: JsonObj, keys: readonly string[]): number | null {
  const val = pickValue(obj, keys);
  if (typeof val === 'number' && Number.isInteger(val) && val >= 0) return val;
  if (typeof val === 'string') {
    const cleaned = cleanCell(val).replace(/,/gu, '');
    if (cleaned === '') return null;
    return countCell(source, cleaned);
  }
  return null;
}

function pickVotes(source: string, obj: JsonObj): number {
  const direct = pickString(obj, [
    'totalVotes',
    'votes',
    'voteCount',
    'votesTotal',
    'total',
    'count',
  ]);
  if (direct !== null) {
    const parsed = countCell(source, direct.replace(/,/gu, ''));
    return parsed ?? 0;
  }
  let sum = 0;
  for (const field of [
    'electionDay',
    'earlyVoting',
    'early',
    'voteByMail',
    'absentee',
    'provisional',
  ]) {
    const val = pickString(obj, [field]);
    if (val !== null) {
      sum += countCell(source, val.replace(/,/gu, '')) ?? 0;
    }
  }
  return sum;
}

function parseMagnitude(_source: string, raw: string | null): number | null {
  if (raw === null) return null;
  const cleaned = cleanCell(raw);
  if (cleaned === '') return null;
  return parseVoteForInstruction(cleaned);
}

function cleanContestHeading(
  source: string,
  rawTitle: string,
  explicitMag: number | null,
  explicitParty: string | null,
): {
  readonly contestName: string;
  readonly magnitude: number | null;
  readonly partyText: string | null;
} {
  let contestName = cleanCell(rawTitle);
  let magnitude = explicitMag;
  const vfMatch = VOTE_FOR_PATTERN.exec(contestName);
  if (vfMatch?.[1] !== undefined) {
    magnitude ??= parseMagnitude(source, vfMatch[1]);
    contestName = cleanCell(
      contestName
        .replace(VOTE_FOR_PAREN, '')
        .replace(
          new RegExp(
            `(?:[-|]\\s*)?\\bVote\\s+For\\s*:?\\s*(?:up\\s+to\\s+|not\\s+more\\s+than\\s+|no\\s+more\\s+than\\s+|at\\s+most\\s+)?${VOTE_FOR_WORD_OR_DIGIT}\\b`,
            'iu',
          ),
          '',
        ),
    );
  } else if (magnitude === null) {
    magnitude = parseSeatCountFromTitle(contestName);
  }
  let partyText = explicitParty;
  if (partyText === null) {
    const partyMatch = CONTEST_PARTY_SUFFIX.exec(contestName);
    const captured = partyMatch?.[1] ?? partyMatch?.[2];
    if (captured !== undefined) {
      partyText = cleanCell(captured);
    }
  }
  return { contestName, magnitude, partyText };
}

function parseContestListJson(
  source: string,
  contestsRaw: unknown[],
  meta: {
    readonly electionName: string | null;
    readonly jurisdiction: string | null;
  },
): readonly ContestTally[] {
  const accumulators = new Map<string, ContestAccumulator>();

  for (const item of contestsRaw) {
    if (!isObj(item)) continue;
    const rawTitle = pickString(item, ['contestName', 'title', 'name', 'office', 'raceName']);
    if (rawTitle === null || QUESTION_TITLE_RE.test(rawTitle) || looksPersonal(rawTitle)) continue;

    const statsObj = pickValue(item, ['stats', 'raceStats']);
    const statsMag = isObj(statsObj)
      ? parseMagnitude(source, pickString(statsObj, ['voteFor', 'numPositions', 'seats']))
      : null;
    const explicitMag =
      statsMag ??
      parseMagnitude(
        source,
        pickString(item, ['voteFor', 'numPositions', 'seats', 'numToElect', 'maxChoices']),
      );
    const explicitParty = pickString(item, ['party', 'partyName', 'partyCode']);
    const districtText = pickString(item, ['district', 'districtName']);
    const place = pickString(item, ['county', 'countyName', 'jurisdiction']) ?? meta.jurisdiction;

    const { contestName, magnitude, partyText } = cleanContestHeading(
      source,
      rawTitle,
      explicitMag,
      explicitParty,
    );

    const choices = asArray(
      item['candidates'] ?? item['choices'] ?? item['Candidates'] ?? item['Choices'],
    );
    const rawChoiceNames: string[] = [];
    for (const choice of choices) {
      if (!isObj(choice)) continue;
      const choiceRaw = pickString(choice, [
        'name',
        'candidateName',
        'ballotName',
        'choiceName',
        'title',
      ]);
      if (choiceRaw !== null && !NON_CANDIDATE_ROW.test(choiceRaw)) {
        rawChoiceNames.push(choiceRaw);
      }
    }
    if (
      rawChoiceNames.length > 0 &&
      rawChoiceNames.every((name) => QUESTION_CHOICE_RE.test(name))
    ) {
      continue;
    }

    const accKey = `${contestName}\0${partyText ?? ''}\0${districtText ?? ''}`;
    const acc =
      accumulators.get(accKey) ??
      new ContestAccumulator(contestName, {
        districtText,
        partyText,
        electionLabel: meta.electionName,
      });
    accumulators.set(accKey, acc);

    for (const choice of choices) {
      if (!isObj(choice)) continue;
      if (pickBool(choice, ['isNoCandidate', 'noCandidate']) === true) continue;
      const choiceRaw = pickString(choice, [
        'name',
        'candidateName',
        'ballotName',
        'choiceName',
        'title',
      ]);
      if (choiceRaw === null || NON_CANDIDATE_ROW.test(choiceRaw)) continue;
      const candParty = pickString(choice, ['party', 'partyName', 'partyCode', 'partyAbbrev']);
      const votes = pickVotes(source, choice);
      const writeInBool = pickBool(choice, ['writeIn', 'isWriteIn']) === true;
      const wiMatch = NAMED_WRITE_IN.exec(choiceRaw);
      const isAggregateWi = AGGREGATE_WRITE_IN.test(choiceRaw);
      const namedWriteIn =
        wiMatch?.[1] !== undefined
          ? cleanCell(wiMatch[1])
          : writeInBool && !isAggregateWi
            ? choiceRaw
            : null;
      if (!isAggregateWi && looksPersonal(namedWriteIn ?? choiceRaw)) continue;

      acc.add({
        choice: isAggregateWi ? 'Write-In' : choiceRaw,
        namedWriteIn,
        partyText: candParty,
        votes,
        place,
        magnitude,
      });
    }

    const unassignedWriteIns = pickNonNegInt(source, item, [
      'unassignedWriteIns',
      'unassignedWriteInVotes',
    ]);
    if (unassignedWriteIns !== null && unassignedWriteIns > 0) {
      acc.add({
        choice: 'Write-In',
        namedWriteIn: null,
        partyText: null,
        votes: unassignedWriteIns,
        place,
        magnitude,
      });
    }
  }

  return sortTallies(
    [...accumulators.values()]
      .filter((acc) => acc.candidates.size > 0 || acc.writeInTotal > 0)
      .map((acc) => acc.tally(source)),
  );
}

function parseVoteCell(source: string, text: string): number | null {
  const cleaned = cleanCell(text).replace(/,/gu, '');
  if (!/^\d{1,12}$/u.test(cleaned)) return null;
  return countCell(source, cleaned);
}

function parseHtmlSummaryTables(
  source: string,
  html: string,
  fallbackJurisdiction: string | null,
): {
  readonly electionName: string | null;
  readonly electionDate: string | null;
  readonly jurisdiction: string | null;
  readonly statusText: string | null;
  readonly isOfficial: boolean;
  readonly tallies: readonly ContestTally[];
} {
  const $ = load(html);

  const electionName =
    cleanCell(
      $('[data-election-name], .election-name, .election-title, header h1, h1').first().text(),
    ) || null;
  const electionDate =
    extractIlElectionDate($('[data-election-date], .election-date').first().text()) ??
    extractIlElectionDate(electionName) ??
    /\b(\d{4}-\d{2}-\d{2})\b/u.exec($('body').text())?.[1] ??
    null;
  const jurisdiction =
    cleanCell(
      $('[data-county], [data-jurisdiction], .county-name, .jurisdiction').first().text(),
    ) || fallbackJurisdiction;

  const statusNodeText = cleanCell(
    $('[data-results-status], [data-official], .results-status, .election-status, .status-banner')
      .first()
      .text(),
  );
  const headerBanner = cleanCell($('header, .banner, .report-header, h1, h2').text());
  const statusText =
    statusNodeText ||
    (/\b(?:final\s+official|official\s+certified|official\s+results|certified\s+results|unofficial\s+results|unofficial|preliminary)\b/iu.exec(
      headerBanner,
    )?.[0] ??
      null);
  const isOfficial = statusText !== null && isIlEnrOfficialStatus(statusText);

  const accumulators = new Map<string, ContestAccumulator>();

  const ingestTable = (
    rawHeading: string,
    explicitVoteFor: string | null,
    tableEl: ReturnType<typeof $>,
  ): void => {
    const { contestName, magnitude, partyText } = cleanContestHeading(
      source,
      rawHeading,
      parseMagnitude(source, explicitVoteFor),
      null,
    );
    if (contestName === '' || QUESTION_TITLE_RE.test(contestName) || looksPersonal(contestName)) {
      return;
    }

    const headers: string[] = [];
    tableEl.find('thead tr th, tr:first-child th').each((_, th) => {
      headers.push(cleanCell($(th).text()).toLowerCase());
    });
    const partyColIdx = headers.findIndex((h) => /\bparty\b/u.test(h));
    const votesColIdx = headers.findIndex(
      (h) => /\b(?:votes?|total)\b/u.test(h) && !/%|percent/u.test(h),
    );

    const accKey = `${contestName}\0${partyText ?? ''}`;
    const acc =
      accumulators.get(accKey) ??
      new ContestAccumulator(contestName, {
        districtText: null,
        partyText,
        electionLabel: electionName,
      });

    const rawChoices: string[] = [];
    tableEl.find('tbody tr, tr').each((_, tr) => {
      const cells = $(tr)
        .find('td')
        .toArray()
        .map((td) => cleanCell($(td).text()));
      if (cells.length < 2) return;

      const choiceRaw = cells[0] ?? '';
      if (choiceRaw === '' || NON_CANDIDATE_ROW.test(choiceRaw)) return;

      let votes: number | null = null;
      if (votesColIdx >= 0 && cells[votesColIdx] !== undefined) {
        votes = parseVoteCell(source, cells[votesColIdx]);
      }
      if (votes === null) {
        for (let i = 1; i < cells.length; i += 1) {
          const parsed = parseVoteCell(source, cells[i] ?? '');
          if (parsed !== null) {
            votes = parsed;
            break;
          }
        }
      }
      if (votes === null) return;

      let candParty: string | null = null;
      if (partyColIdx >= 0 && cells[partyColIdx] !== undefined && cells[partyColIdx] !== '') {
        candParty = cells[partyColIdx];
      } else if (cells.length >= 3 && parseVoteCell(source, cells[1] ?? '') === null) {
        const candidateSecond = cells[1] ?? '';
        if (candidateSecond !== '' && !candidateSecond.includes('%')) {
          candParty = candidateSecond;
        }
      }

      const isAggregateWi = AGGREGATE_WRITE_IN.test(choiceRaw);
      const wiMatch = NAMED_WRITE_IN.exec(choiceRaw);
      const namedWriteIn = wiMatch?.[1] !== undefined ? cleanCell(wiMatch[1]) : null;
      if (!isAggregateWi && looksPersonal(namedWriteIn ?? choiceRaw)) return;
      rawChoices.push(choiceRaw);

      acc.add({
        choice: isAggregateWi ? 'Write-In' : choiceRaw,
        namedWriteIn,
        partyText: candParty,
        votes,
        place: jurisdiction,
        magnitude,
      });
    });

    if (rawChoices.length > 0 && rawChoices.every((choice) => QUESTION_CHOICE_RE.test(choice))) {
      return;
    }
    if (acc.candidates.size > 0 || acc.writeInTotal > 0) {
      accumulators.set(accKey, acc);
    }
  };

  // Strategy 1: structured `.contest` / `.race` / `section[data-contest]` blocks
  const contestBlocks = $('.contest, .race, section[data-contest], div[data-contest]');
  if (contestBlocks.length > 0) {
    contestBlocks.each((_, block) => {
      const $block = $(block);
      const heading =
        cleanCell(
          $block.attr('data-contest') ??
            $block.find('.contest-title, .race-title, h2, h3, h4, caption').first().text(),
        ) || '';
      const voteForText =
        $block.attr('data-vote-for') ??
        VOTE_FOR_PATTERN.exec(
          $block.find('.vote-for, .contest-meta, .contest-subtitle, p, span').text(),
        )?.[1] ??
        null;
      const table = $block.find('table').first();
      if (table.length > 0 && heading !== '') {
        ingestTable(heading, voteForText, table);
      }
    });
  } else {
    // Strategy 2: standalone tables preceded by heading or with <caption>
    $('table').each((_, table) => {
      const $table = $(table);
      const caption = cleanCell($table.find('caption').first().text());
      const prevHeading = cleanCell($table.prevAll('h2, h3, h4').first().text());
      const heading = caption || prevHeading;
      if (heading === '') return;
      const prevMeta = $table.prev('p, div').text();
      const voteForText = VOTE_FOR_PATTERN.exec(prevMeta)?.[1] ?? null;
      ingestTable(heading, voteForText, $table);
    });
  }

  return {
    electionName,
    electionDate,
    jurisdiction,
    statusText,
    isOfficial,
    tallies: sortTallies([...accumulators.values()].map((acc) => acc.tally(source))),
  };
}

// --- 0. PollResults.net (`il-*.pollresults.net/Home/ElectionData` JSON — 33 IL counties) ---------

/** Detects whether a parsed JSON object looks like a `pollresults.net` `Home/ElectionData` payload. */
export function isPollresultsPayload(payload: unknown): payload is JsonObj {
  if (!isObj(payload)) return false;
  const races = pickValue(payload, ['races']);
  if (!Array.isArray(races)) return false;
  return (
    pickValue(payload, ['final', 'ballotscount', 'precinctsregisteredvotercount']) !== undefined ||
    races.some((r) => isObj(r) && pickValue(r, ['racename', 'stats']) !== undefined)
  );
}

/**
 * Parses a `pollresults.net` (`Home/ElectionData`) JSON payload from any of the 33 Illinois
 * counties on this vendor into canonical `ContestTally` rows.
 *
 * Key vendor invariants enforced here:
 *  - Extracts multi-seat magnitudes from `Stats.VoteFor` (falling back to flat `VoteFor`).
 *  - Strictly pins the date-stamped election date when `opts.expectedElectionDate` is set so an
 *    April 2027 local election rotation can never overwrite November 3, 2026 county winners.
 *  - Handles the vendor's hardcoded `Final: false` flag via Illinois's 21-day statutory county
 *    canvass window (`evaluateIlCountyCertification`) so post-canvass counties are certified with
 *    clear provenance while live pre-canvass tallies and explicit unofficial banners stay uncertified.
 */
export function parsePollresultsElectionData(
  raw: Uint8Array | string,
  opts: IlRegionalEnrParseOptions = {},
): IlRegionalEnrResult {
  const source = 'il-pollresults';
  const payload = parseJsonPayload(source, raw);
  if (!isObj(payload)) {
    throw new ResultsFormatError(source, 'pollresults.net ElectionData root must be an object');
  }

  const electionObj = isObj(payload['Election'])
    ? payload['Election']
    : isObj(payload['election'])
      ? payload['election']
      : payload;

  const electionName =
    pickString(payload, ['ElectionName', 'Title', 'Name']) ??
    pickString(electionObj, ['ElectionName', 'Title', 'Name']);

  const rawDate =
    pickString(payload, ['ElectionDate', 'Date']) ??
    pickString(electionObj, ['ElectionDate', 'Date']);
  const electionDate = extractIlElectionDate(rawDate) ?? extractIlElectionDate(electionName);

  assertIlElectionDateMatch(source, electionDate, opts.expectedElectionDate);

  const jurisdiction =
    opts.jurisdiction ??
    pickString(payload, ['CountyName', 'County', 'Jurisdiction', 'ClientName']) ??
    pickString(electionObj, ['CountyName', 'County', 'Jurisdiction']) ??
    null;

  const vendorFinalFlag =
    pickBool(payload, ['Final', 'IsFinal']) ?? pickBool(electionObj, ['Final', 'IsFinal']);
  const explicitStatusText =
    pickString(payload, ['Status', 'ResultsStatus', 'ElectionStatus', 'Banner']) ??
    pickString(electionObj, ['Status', 'ResultsStatus', 'ElectionStatus']);

  const rootStats = pickValue(payload, ['Stats', 'Summary', 'Turnout']);
  const statsContainer = isObj(rootStats) ? rootStats : payload;
  const ballotsCount =
    pickNonNegInt(source, payload, ['BallotsCount', 'BallotsCast', 'TotalBallots']) ??
    pickNonNegInt(source, statsContainer, ['BallotsCount', 'BallotsCast', 'TotalBallots']);
  const registeredVoters =
    pickNonNegInt(source, payload, [
      'PrecinctsRegisteredVoterCount',
      'RegisteredVoters',
      'RegisteredVoterCount',
    ]) ??
    pickNonNegInt(source, statsContainer, [
      'PrecinctsRegisteredVoterCount',
      'RegisteredVoters',
      'RegisteredVoterCount',
    ]);
  const precinctsReported =
    pickNonNegInt(source, payload, [
      'PrecinctsReported',
      'PrecinctsReporting',
      'ReportedPrecincts',
    ]) ??
    pickNonNegInt(source, statsContainer, [
      'PrecinctsReported',
      'PrecinctsReporting',
      'ReportedPrecincts',
    ]);
  const totalPrecincts =
    pickNonNegInt(source, payload, ['TotalPrecincts', 'PrecinctsTotal', 'PrecinctCount']) ??
    pickNonNegInt(source, statsContainer, ['TotalPrecincts', 'PrecinctsTotal', 'PrecinctCount']);

  // Note: pollresults.net leaves `Final: false` in every county even after canvass certification.
  // We evaluate official provenance using explicit status text first, then the Illinois 21-day
  // canvass date (`electionDate + 21 days`) against `observedDate` (never using `LastUpdated` alone
  // to override pre-canvass live tallies, and never accepting explicit unofficial/test text).
  const certification = evaluateIlCountyCertification({
    electionDate,
    ...(opts.expectedElectionDate === undefined
      ? {}
      : { expectedElectionDate: opts.expectedElectionDate }),
    ...(opts.observedDate === undefined ? {} : { observedDate: opts.observedDate }),
    statusText: explicitStatusText,
    vendorFinalFlag,
    precinctsReported,
    totalPrecincts,
    allowPostCanvassProvenance: opts.allowPostCanvassProvenance ?? true,
  });

  if (opts.requireOfficial === true && !certification.isOfficial) {
    throw new ResultsFormatError(
      source,
      `pollresults.net JSON rejected: certification failed (${certification.reason})`,
    );
  }

  const racesRaw = asArray(
    pickValue(payload, ['Races', 'Contests']) ?? pickValue(electionObj, ['Races', 'Contests']),
  );
  if (racesRaw.length === 0) {
    throw new ResultsFormatError(source, 'pollresults.net ElectionData contains no Races');
  }

  const tallies = parseContestListJson(source, racesRaw, { electionName, jurisdiction });
  if (tallies.length === 0) {
    throw new ResultsFormatError(
      source,
      'pollresults.net ElectionData contains no parseable candidate races',
    );
  }

  const statusText =
    explicitStatusText ??
    (certification.reason === 'post_canvass_provenance'
      ? `Post-Canvass (${certification.canvassDate ?? 'verified'}; vendor Final=${String(vendorFinalFlag)})`
      : vendorFinalFlag === true
        ? 'Final'
        : vendorFinalFlag === false
          ? 'Vendor Final=false'
          : null);

  return {
    platform: 'pollresults',
    electionName,
    electionDate,
    jurisdiction,
    statusText,
    isOfficial: certification.isOfficial,
    certification,
    turnout: {
      ballotsCount,
      registeredVoters,
      precinctsReported,
      totalPrecincts,
    },
    tallies,
  };
}

// --- 1. Liberty Systems (`accessliberty.com`) ---------------------------------------------------

/** Parses a Liberty Systems (`accessliberty.com`) JSON election summary into `ContestTally` rows. */
export function parseLibertyJson(
  raw: Uint8Array | string,
  opts: IlRegionalEnrParseOptions = {},
): IlRegionalEnrResult {
  const source = 'il-liberty';
  const payload = parseJsonPayload(source, raw);

  if (isPollresultsPayload(payload)) {
    return parsePollresultsElectionData(raw, opts);
  }

  if (Array.isArray(payload)) {
    const tallies = parseContestListJson(source, payload, {
      electionName: null,
      jurisdiction: opts.jurisdiction ?? null,
    });
    if (opts.requireOfficial === true) {
      throw new ResultsFormatError(source, 'Liberty JSON array lacks explicit official status');
    }
    return {
      platform: 'liberty',
      electionName: null,
      electionDate: null,
      jurisdiction: opts.jurisdiction ?? null,
      statusText: null,
      isOfficial: false,
      tallies,
    };
  }

  if (!isObj(payload)) {
    throw new ResultsFormatError(source, 'Liberty JSON root must be an object or array');
  }

  const electionObj = isObj(payload['election']) ? payload['election'] : payload;
  const electionName = pickString(electionObj, ['electionName', 'name', 'title']);
  const electionDate =
    extractIlElectionDate(pickString(electionObj, ['electionDate', 'date'])) ??
    extractIlElectionDate(electionName);
  assertIlElectionDateMatch(source, electionDate, opts.expectedElectionDate);

  const jurisdiction =
    pickString(payload, ['county', 'countyName', 'jurisdiction']) ??
    pickString(electionObj, ['county', 'countyName', 'jurisdiction']) ??
    opts.jurisdiction ??
    null;

  const officialBool =
    pickBool(payload, ['isOfficial', 'official', 'certified']) ??
    pickBool(electionObj, ['isOfficial', 'official', 'certified']);
  const statusText =
    pickString(payload, ['resultsStatus', 'status', 'electionStatus']) ??
    pickString(electionObj, ['resultsStatus', 'status', 'electionStatus']) ??
    (officialBool === true ? 'Official' : officialBool === false ? 'Unofficial' : null);
  const isOfficial =
    officialBool === true || (statusText !== null && isIlEnrOfficialStatus(statusText));

  if (opts.requireOfficial === true && !isOfficial) {
    throw new ResultsFormatError(
      source,
      `Liberty JSON rejected: status (${statusText ?? 'missing'}) is not official`,
    );
  }

  const contestsRaw = asArray(
    payload['contests'] ??
      payload['races'] ??
      payload['Races'] ??
      payload['offices'] ??
      electionObj['contests'],
  );
  if (contestsRaw.length === 0) {
    throw new ResultsFormatError(source, 'Liberty JSON contains no contests');
  }

  const tallies = parseContestListJson(source, contestsRaw, { electionName, jurisdiction });
  return {
    platform: 'liberty',
    electionName,
    electionDate,
    jurisdiction,
    statusText,
    isOfficial,
    tallies,
  };
}

/** Parses a Liberty Systems (`accessliberty.com`) HTML election summary page. */
export function parseLibertyHtml(
  raw: Uint8Array | string,
  opts: IlRegionalEnrParseOptions = {},
): IlRegionalEnrResult {
  const source = 'il-liberty';
  const html = typeof raw === 'string' ? stripBom(raw) : decodeText(raw);
  const parsed = parseHtmlSummaryTables(source, html, opts.jurisdiction ?? null);
  assertIlElectionDateMatch(source, parsed.electionDate, opts.expectedElectionDate);

  if (opts.requireOfficial === true && !parsed.isOfficial) {
    throw new ResultsFormatError(
      source,
      `Liberty HTML rejected: status (${parsed.statusText ?? 'missing'}) is not official`,
    );
  }
  if (parsed.tallies.length === 0) {
    throw new ResultsFormatError(source, 'Liberty HTML contains no parseable contest tables');
  }

  return {
    platform: 'liberty',
    ...parsed,
  };
}

/** Auto-detects Liberty Systems / pollresults.net JSON vs HTML and parses into `IlRegionalEnrResult`. */
export function parseLibertyEnr(
  raw: Uint8Array | string,
  opts: IlRegionalEnrParseOptions = {},
): IlRegionalEnrResult {
  const text = (typeof raw === 'string' ? stripBom(raw) : decodeText(raw)).trimStart();
  if (text.startsWith('{') || text.startsWith('[')) {
    return parseLibertyJson(raw, opts);
  }
  return parseLibertyHtml(raw, opts);
}

// --- 2. GBS Vote (`*.results.gbsvote.com/.../manifest.json` + results JSON) ---------------------

export type GbsManifestElection = {
  readonly electionId: string;
  readonly name: string;
  readonly date: string | null;
  readonly jurisdiction: string | null;
  readonly status: string | null;
  readonly isOfficial: boolean;
  readonly resultsUrl: string;
};

export type GbsManifestOptions = {
  /** Defaults to `true`: strictly filters to official/certified elections only. */
  readonly officialOnly?: boolean;
  readonly baseUrl?: string;
  /** Optional ISO election date filter (e.g. `'2026-11-03'`). */
  readonly expectedElectionDate?: string | null;
};

function resolveSafeHttpsUrl(href: string, baseUrl: string): string | null {
  try {
    const resolved = new URL(href, baseUrl);
    if (resolved.protocol !== 'https:') return null;
    return resolved.toString();
  } catch {
    return null;
  }
}

function gbsResultsRootFromBaseUrl(baseUrl: string): string {
  try {
    const parsed = new URL(baseUrl);
    const idx = parsed.pathname.toLowerCase().indexOf('/results/');
    if (idx >= 0) {
      return `${parsed.origin}${parsed.pathname.slice(0, idx + '/results/'.length)}`;
    }
    return `${parsed.origin}/results/`;
  } catch {
    return 'https://results.gbsvote.com/results/';
  }
}

/**
 * Parses a GBS Vote `manifest.json` (root or county-scoped
 * `https://<slug>.results.gbsvote.com/results/<slug>/manifest.json`), reading both modern
 * `elections` entries (`<slug>/current/results.json`) and archived `legacy` HTML entries
 * (`originalKey`), and filtering to explicitly official/final elections by default.
 */
export function parseGbsManifest(
  raw: Uint8Array | string,
  opts: GbsManifestOptions = {},
): readonly GbsManifestElection[] {
  const source = 'il-gbs-manifest';
  const officialOnly = opts.officialOnly ?? true;
  const baseUrl = opts.baseUrl ?? GBS_MANIFEST_URL;
  const resultsRoot = gbsResultsRootFromBaseUrl(baseUrl);
  const payload = parseJsonPayload(source, raw);

  type RawEntry = {
    readonly item: JsonObj;
    readonly parentJurisdiction: string | null;
    readonly tenantSlug: string | null;
    readonly isLegacy: boolean;
  };
  const entries: RawEntry[] = [];

  if (Array.isArray(payload)) {
    for (const el of payload) {
      if (isObj(el)) {
        entries.push({ item: el, parentJurisdiction: null, tenantSlug: null, isLegacy: false });
      }
    }
  } else if (isObj(payload)) {
    const tenantObj = isObj(payload['tenant']) ? payload['tenant'] : null;
    const tenantName = tenantObj !== null ? pickString(tenantObj, ['name', 'county']) : null;
    const tenantSlug = tenantObj !== null ? pickString(tenantObj, ['slug']) : null;

    const topElections = asArray(
      payload['elections'] ?? payload['Elections'] ?? payload['items'] ?? payload['results'],
    );
    for (const el of topElections) {
      if (isObj(el)) {
        entries.push({
          item: el,
          parentJurisdiction: tenantName,
          tenantSlug,
          isLegacy: false,
        });
      }
    }
    const legacyEntries = asArray(payload['legacy'] ?? payload['Legacy']);
    for (const el of legacyEntries) {
      if (isObj(el)) {
        entries.push({
          item: el,
          parentJurisdiction: tenantName,
          tenantSlug,
          isLegacy: true,
        });
      }
    }
    const groups = asArray(payload['jurisdictions'] ?? payload['counties'] ?? payload['clients']);
    for (const grp of groups) {
      if (!isObj(grp)) continue;
      const grpJurisdiction = pickString(grp, ['jurisdiction', 'county', 'countyName', 'name']);
      const grpSlug = pickString(grp, ['slug']);
      for (const el of asArray(grp['elections'] ?? grp['items'])) {
        if (isObj(el)) {
          entries.push({
            item: el,
            parentJurisdiction: grpJurisdiction,
            tenantSlug: grpSlug,
            isLegacy: false,
          });
        }
      }
      for (const el of asArray(grp['legacy'] ?? grp['Legacy'])) {
        if (isObj(el)) {
          entries.push({
            item: el,
            parentJurisdiction: grpJurisdiction,
            tenantSlug: grpSlug,
            isLegacy: true,
          });
        }
      }
    }
  } else {
    throw new ResultsFormatError(source, 'GBS manifest root must be an object or array');
  }

  const out: GbsManifestElection[] = [];
  for (const { item, parentJurisdiction, tenantSlug, isLegacy } of entries) {
    const originalKey = pickString(item, ['originalKey']);
    const slug = pickString(item, ['slug']);
    const electionId =
      pickString(item, ['id', 'electionId', 'slug', 'code']) ??
      originalKey ??
      pickString(item, ['sourceUrl']);
    const name = pickString(item, ['name', 'electionName', 'title']);
    if (electionId === null || name === null) continue;

    let resultsUrl: string | null = null;
    const explicitUrl = pickString(item, [
      'resultsUrl',
      'summaryUrl',
      'dataUrl',
      'url',
      'path',
      'file',
    ]);
    if (explicitUrl !== null) {
      resultsUrl = resolveSafeHttpsUrl(explicitUrl, baseUrl);
    } else if (originalKey !== null) {
      resultsUrl = resolveSafeHttpsUrl(originalKey.replace(/^\/+/u, ''), resultsRoot);
    } else if (!isLegacy && slug !== null) {
      const rel =
        tenantSlug !== null
          ? `${tenantSlug}/${slug}/current/results.json`
          : `${slug}/current/results.json`;
      resultsUrl = resolveSafeHttpsUrl(rel, tenantSlug !== null ? resultsRoot : baseUrl);
    }
    if (resultsUrl === null) continue;

    const date =
      extractIlElectionDate(pickString(item, ['date', 'electionDate'])) ??
      extractIlElectionDate(name);
    if (
      opts.expectedElectionDate !== undefined &&
      opts.expectedElectionDate !== null &&
      date !== opts.expectedElectionDate
    ) {
      continue;
    }

    const jurisdiction = cleanJurisdictionPrefix(
      pickString(item, ['jurisdiction', 'county', 'countyName']) ?? parentJurisdiction,
    );
    const status = pickString(item, ['status', 'resultsStatus', 'certificationStatus']);
    const flagOfficial = pickBool(item, ['isOfficial', 'official', 'certified', 'isCertified']);
    const unofficialPattern =
      /\b(?:unofficial|preliminary|partial|incomplete|test|sample|draft)\b/iu;
    const statusIsUnofficial =
      (status !== null && unofficialPattern.test(status)) || unofficialPattern.test(name);
    const titleIsOfficialOrFinal =
      /\b(?:official(?:\s+results?)?|certified|final\s+results?)\b/iu.test(name);

    // Explicit unofficial status or title always overrides any truthy flag.
    const isOfficial =
      !statusIsUnofficial &&
      (flagOfficial === true ||
        (status !== null && isIlEnrOfficialStatus(status)) ||
        (status === null && titleIsOfficialOrFinal));

    if (officialOnly && !isOfficial) continue;

    out.push({
      electionId,
      name,
      date,
      jurisdiction,
      status,
      isOfficial,
      resultsUrl,
    });
  }

  return out;
}

const GBS_VOTE_FOR_PAREN_NUM = /\bVote\s+for\s*\(\s*(\d{1,3})\s*\)/iu;

/**
 * Parses a legacy GBS Vote HTML summary report (both the GBS ASP `.race-results` layout and the
 * GEMS Election Results HTML table layout) into `ContestTally` rows, rejecting unofficial or
 * pre-election zero-ballot reports when `requireOfficial` is enabled.
 */
export function parseGbsHtml(
  raw: Uint8Array | string,
  opts: IlRegionalEnrParseOptions = {},
): IlRegionalEnrResult {
  const source = 'il-gbs';
  const requireOfficial = opts.requireOfficial ?? true;
  const html = typeof raw === 'string' ? stripBom(raw) : decodeText(raw);
  const $ = load(html);

  const raceResultBlocks = $('.race-results');
  if (raceResultBlocks.length > 0) {
    const h1Title = cleanCell($('h1.par_title, h1').first().text()) || null;
    const h2Jurisdiction = cleanCell($('h2.par_title').first().text()) || null;
    const electionName = h1Title;
    const electionDate =
      extractIlElectionDate(h1Title) ?? extractIlElectionDate($('title').text()) ?? null;
    assertIlElectionDateMatch(source, electionDate, opts.expectedElectionDate);

    const jurisdiction = cleanJurisdictionPrefix(h2Jurisdiction) ?? opts.jurisdiction ?? null;
    const statusText = h1Title;
    const isOfficial = statusText !== null && isIlEnrOfficialStatus(statusText);

    if (requireOfficial && !isOfficial) {
      throw new ResultsFormatError(
        source,
        `GBS HTML rejected: status (${statusText ?? 'missing'}) is not official/certified`,
      );
    }

    const tallies: ContestTally[] = [];
    raceResultBlocks.each((_, block) => {
      const $block = $(block);
      const rawTitle = cleanCell($block.find('.race-title h2, h2').first().text());
      if (rawTitle === '' || QUESTION_TITLE_RE.test(rawTitle) || looksPersonal(rawTitle)) return;

      const titleMeta = cleanCell($block.find('.race-title').text());
      const vfNum = GBS_VOTE_FOR_PAREN_NUM.exec(titleMeta)?.[1];
      const parsedVf = vfNum !== undefined ? Number(vfNum) : null;
      const explicitMag = parsedVf !== null && parsedVf > 0 ? parsedVf : null;

      const pctMatch = /(\d+)\s+of\s+(\d+)\s+precincts\s+reporting/iu.exec(titleMeta);
      const incompletePrecincts =
        pctMatch !== null && Number(pctMatch[2]) > 0 && Number(pctMatch[1]) < Number(pctMatch[2]);

      const { contestName, magnitude, partyText } = cleanContestHeading(
        source,
        rawTitle,
        explicitMag,
        null,
      );
      if (contestName === '' || QUESTION_TITLE_RE.test(contestName)) return;

      const acc = new ContestAccumulator(contestName, {
        districtText: null,
        partyText,
        electionLabel: electionName,
      });

      const rawChoices: string[] = [];
      $block.find('table.itemResults tr, .race-stats table tr').each((__, tr) => {
        const cells = $(tr)
          .find('td')
          .toArray()
          .map((td) => cleanCell($(td).text()));
        if (cells.length < 2) return;
        const choiceRaw = cells[0] ?? '';
        if (choiceRaw === '' || NON_CANDIDATE_ROW.test(choiceRaw)) return;

        let votes: number | null = null;
        for (let i = 1; i < cells.length; i += 1) {
          const cell = cells[i] ?? '';
          if (cell === '' || cell.includes('%')) continue;
          const parsed = parseVoteCell(source, cell);
          if (parsed !== null) {
            votes = parsed;
            break;
          }
        }
        if (votes === null) return;

        const isAggregateWi = AGGREGATE_WRITE_IN.test(choiceRaw);
        const wiMatch = NAMED_WRITE_IN.exec(choiceRaw);
        const namedWriteIn =
          wiMatch?.[1] !== undefined ? cleanCell(wiMatch[1]).replace(/\s+/gu, ' ') : null;
        let choiceName = cleanCell(choiceRaw).replace(/\s+/gu, ' ');
        let candParty: string | null = null;
        if (!isAggregateWi && namedWriteIn === null) {
          const parenMatch = /^(.+?)\s*\(([^()]+)\)\s*$/u.exec(choiceName);
          if (parenMatch?.[1] !== undefined && parenMatch[2] !== undefined) {
            const stripped = cleanCell(parenMatch[1]).replace(/\s+/gu, ' ');
            const bracket = cleanCell(parenMatch[2]).replace(/\s+/gu, ' ');
            if (stripped !== '') {
              choiceName = stripped;
              if (bracket !== '' && !/\bcounty\b/iu.test(bracket)) {
                candParty = bracket;
              }
            }
          }
        }
        if (!isAggregateWi && looksPersonal(namedWriteIn ?? choiceName)) return;
        rawChoices.push(choiceName);

        acc.add({
          choice: isAggregateWi ? 'Write-In' : choiceName,
          namedWriteIn,
          partyText: candParty,
          votes,
          place: jurisdiction,
          magnitude,
        });
      });

      if (rawChoices.length > 0 && rawChoices.every((c) => QUESTION_CHOICE_RE.test(c))) return;
      if (acc.candidates.size === 0 && acc.writeInTotal === 0) return;

      const tally = acc.tally(source, jurisdiction);
      tallies.push(incompletePrecincts ? { ...tally, holdWinner: true } : tally);
    });

    if (tallies.length === 0) {
      throw new ResultsFormatError(source, 'GBS HTML contains no parseable candidate contests');
    }

    return {
      platform: 'gbs',
      electionName,
      electionDate,
      jurisdiction,
      statusText,
      isOfficial,
      tallies: sortTallies(tallies),
    };
  }

  // GEMS ELECTION RESULTS HTML format (e.g. Cass County 2023 report 5957 vs zero report 5910)
  const titleText = cleanCell($('title').text());
  const headerH3 = cleanCell($('h3').first().text());
  const bodyText = cleanCell($('body').text());
  if (
    /gems\s+election\s+results/iu.test(titleText) ||
    /election\s+summary\s+report/iu.test(headerH3)
  ) {
    const h3Html = $('h3').first().html() ?? '';
    const h3Lines = h3Html
      .split(/<br\s*\/?>/iu)
      .map((part) => cleanCell(load(`<span>${part}</span>`).text()))
      .filter((part) => part !== '');
    const h3Joined = h3Lines.join(' ');
    const electionDate = extractIlElectionDate(h3Joined) ?? extractIlElectionDate(bodyText);
    assertIlElectionDateMatch(source, electionDate, opts.expectedElectionDate);

    const countyLine = h3Lines.find((line) => /\bCounty\b/iu.test(line)) ?? null;
    const jurisdiction =
      opts.jurisdiction ??
      (countyLine !== null ? cleanCell(countyLine.replace(/,\s*IL\b/iu, '')) : null);
    const electionName =
      h3Lines.find((line) => /\bElection\b/iu.test(line) && !/Summary\s+Report/iu.test(line)) ??
      (h3Joined || null);

    // Extract report print date (top-right cell, e.g. "04/18/23" vs pre-election "03/22/23")
    const firstTableText = cleanCell($('table').first().text());
    const stampToken = /\b(\d{1,2}\/\d{1,2}\/\d{2,4})\b/u.exec(firstTableText)?.[1] ?? null;
    const stampDate = extractIlElectionDate(stampToken);

    const cardsCastMatch = /Cards\s+Cast\s+([\d,]+)/iu.exec(bodyText);
    const cardsCast =
      cardsCastMatch?.[1] !== undefined ? Number(cardsCastMatch[1].replaceAll(',', '')) : null;
    const pctReportMatch = /Num\.\s*Reporting\s+(\d+)\s+(\d+(?:\.\d+)?)%/iu.exec(bodyText);
    const reportingPct = pctReportMatch?.[2] !== undefined ? Number(pctReportMatch[2]) : null;

    const statusLine = h3Lines.at(-1) ?? h3Joined;
    const hasUnofficial = /\b(?:unofficial|preliminary|test|sample|draft)\b/iu.test(
      `${h3Joined} ${titleText}`,
    );
    const hasExplicitOfficial = /\b(?:official|certified|canvass(?:ed)?)\b/iu.test(h3Joined);
    const hasFinalResults = /\bfinal\s+results?\b/iu.test(h3Joined);
    const isPreElectionOrZero =
      cardsCast === 0 ||
      reportingPct === 0 ||
      (stampDate !== null && electionDate !== null && stampDate < electionDate);

    const isOfficial =
      !hasUnofficial &&
      !isPreElectionOrZero &&
      (hasExplicitOfficial ||
        (hasFinalResults &&
          (cardsCast === null || cardsCast > 0) &&
          (reportingPct === null || reportingPct >= 100) &&
          (stampDate === null || electionDate === null || stampDate > electionDate)));

    if (requireOfficial && !isOfficial) {
      throw new ResultsFormatError(
        source,
        `GEMS GBS HTML rejected: ${isPreElectionOrZero ? 'pre-election or zero-ballot report' : `status (${statusLine}) is not official`}`,
      );
    }

    const tallies: ContestTally[] = [];
    $('table').each((_, table) => {
      const $table = $(table);
      // Only process innermost contest tables that have a <th> heading and an <hr> separator
      if ($table.find('table').length > 0) return;
      const heading = cleanCell($table.find('th').first().text());
      if (heading === '' || $table.find('hr').length === 0) return;
      if (QUESTION_TITLE_RE.test(heading) || looksPersonal(heading)) return;

      let voteFor: number | null = null;
      let pastHr = false;
      const rows = $table.find('tr').toArray();
      const rawChoices: string[] = [];
      const {
        contestName,
        magnitude: headingMag,
        partyText,
      } = cleanContestHeading(source, heading, null, null);

      const pendingCandidates: {
        readonly choice: string;
        readonly namedWriteIn: string | null;
        readonly partyText: string | null;
        readonly votes: number;
      }[] = [];

      for (const tr of rows) {
        const $tr = $(tr);
        if ($tr.find('hr').length > 0) {
          pastHr = true;
          continue;
        }
        const cells = $tr
          .find('td')
          .toArray()
          .map((td) => cleanCell($(td).text()));
        if (cells.length === 0) continue;

        if (!pastHr) {
          if (/^Vote\s+For$/iu.test(cells[0] ?? '')) {
            for (let i = 1; i < cells.length; i += 1) {
              const parsed = parseVoteCell(source, cells[i] ?? '');
              if (parsed !== null && parsed > 0) {
                voteFor = parsed;
                break;
              }
            }
          }
          continue;
        }

        const choiceRaw = cells[0] ?? '';
        if (choiceRaw === '' || NON_CANDIDATE_ROW.test(choiceRaw)) continue;
        let votes: number | null = null;
        let candParty: string | null = null;
        if (cells.length >= 3) {
          const second = cells[1] ?? '';
          const third = cells[2] ?? '';
          const parsedThird = parseVoteCell(source, third);
          if (parsedThird !== null) {
            votes = parsedThird;
            if (second !== '' && !second.includes('%') && parseVoteCell(source, second) === null) {
              candParty = second;
            }
          }
        }
        if (votes === null) {
          for (let i = 1; i < cells.length; i += 1) {
            const c = cells[i] ?? '';
            if (c === '' || c.includes('%')) continue;
            const parsed = parseVoteCell(source, c);
            if (parsed !== null) {
              votes = parsed;
              break;
            }
          }
        }
        if (votes === null) continue;

        const isAggregateWi = AGGREGATE_WRITE_IN.test(choiceRaw);
        const wiMatch = NAMED_WRITE_IN.exec(choiceRaw);
        const namedWriteIn = wiMatch?.[1] !== undefined ? cleanCell(wiMatch[1]) : null;
        if (!isAggregateWi && looksPersonal(namedWriteIn ?? choiceRaw)) continue;
        rawChoices.push(choiceRaw);
        pendingCandidates.push({
          choice: isAggregateWi ? 'Write-In' : choiceRaw,
          namedWriteIn,
          partyText: candParty,
          votes,
        });
      }

      if (rawChoices.length > 0 && rawChoices.every((c) => QUESTION_CHOICE_RE.test(c))) return;
      if (pendingCandidates.length === 0) return;

      const magnitude = voteFor ?? headingMag;
      const acc = new ContestAccumulator(contestName, {
        districtText: null,
        partyText,
        electionLabel: electionName,
      });
      for (const c of pendingCandidates) {
        acc.add({
          choice: c.choice,
          namedWriteIn: c.namedWriteIn,
          partyText: c.partyText,
          votes: c.votes,
          place: jurisdiction,
          magnitude,
        });
      }
      if (acc.candidates.size > 0 || acc.writeInTotal > 0) {
        tallies.push(acc.tally(source, jurisdiction));
      }
    });

    if (tallies.length === 0) {
      throw new ResultsFormatError(
        source,
        'GEMS GBS HTML contains no parseable candidate contests',
      );
    }

    return {
      platform: 'gbs',
      electionName,
      electionDate,
      jurisdiction,
      statusText: statusLine || null,
      isOfficial,
      tallies: sortTallies(tallies),
    };
  }

  // Fallback to generic HTML summary table parser
  const parsed = parseHtmlSummaryTables(source, html, opts.jurisdiction ?? null);
  assertIlElectionDateMatch(source, parsed.electionDate, opts.expectedElectionDate);
  if (requireOfficial && !parsed.isOfficial) {
    throw new ResultsFormatError(
      source,
      `GBS HTML rejected: status (${parsed.statusText ?? 'missing'}) is not official/certified`,
    );
  }
  if (parsed.tallies.length === 0) {
    throw new ResultsFormatError(source, 'GBS HTML contains no parseable contest tables');
  }
  return {
    platform: 'gbs',
    ...parsed,
  };
}

/**
 * Parses a GBS Vote (`results.gbsvote.com`) election results JSON or legacy HTML payload into
 * `ContestTally` rows. Rejects unofficial payloads by default (`requireOfficial: true`).
 */
export function parseGbsResults(
  raw: Uint8Array | string,
  opts: IlRegionalEnrParseOptions = {},
): IlRegionalEnrResult {
  const text = (typeof raw === 'string' ? stripBom(raw) : decodeText(raw)).trimStart();
  if (text.startsWith('<')) {
    return parseGbsHtml(raw, opts);
  }

  const source = 'il-gbs';
  const requireOfficial = opts.requireOfficial ?? true;
  const payload = parseJsonPayload(source, text);
  if (!isObj(payload)) {
    throw new ResultsFormatError(source, 'GBS results JSON root must be an object');
  }

  const electionObj = isObj(payload['election'])
    ? payload['election']
    : isObj(payload['Election'])
      ? payload['Election']
      : payload;
  const electionName = pickString(electionObj, ['electionName', 'name', 'title']);
  const electionDate =
    extractIlElectionDate(pickString(electionObj, ['electionDate', 'date'])) ??
    extractIlElectionDate(electionName);
  assertIlElectionDateMatch(source, electionDate, opts.expectedElectionDate);

  const jurisdiction = cleanJurisdictionPrefix(
    pickString(payload, ['jurisdiction', 'county', 'countyName']) ??
      pickString(electionObj, ['jurisdiction', 'county', 'countyName']) ??
      opts.jurisdiction ??
      null,
  );

  const statusText =
    pickString(payload, ['status', 'resultsStatus', 'certificationStatus']) ??
    pickString(electionObj, ['status', 'resultsStatus', 'certificationStatus']);
  const officialBool =
    pickBool(payload, ['isOfficial', 'official', 'certified', 'isCertified']) ??
    pickBool(electionObj, ['isOfficial', 'official', 'certified', 'isCertified']);
  const statusIsUnofficial =
    statusText !== null &&
    /\b(?:unofficial|preliminary|partial|incomplete|test|sample|draft)\b/iu.test(statusText);
  const isOfficial =
    !statusIsUnofficial &&
    (officialBool === true || (statusText !== null && isIlEnrOfficialStatus(statusText)));

  if (requireOfficial && !isOfficial) {
    throw new ResultsFormatError(
      source,
      `GBS results rejected: status (${statusText ?? 'missing'}) is not official/certified`,
    );
  }

  const contestsRaw = asArray(
    payload['contests'] ??
      payload['Contests'] ??
      payload['races'] ??
      payload['Races'] ??
      payload['offices'] ??
      electionObj['contests'] ??
      electionObj['races'],
  );
  if (contestsRaw.length === 0) {
    throw new ResultsFormatError(source, 'GBS results JSON contains no contests');
  }

  const tallies = parseContestListJson(source, contestsRaw, { electionName, jurisdiction });
  return {
    platform: 'gbs',
    electionName,
    electionDate,
    jurisdiction,
    statusText,
    isOfficial,
    tallies,
  };
}

// --- 3. Platinum Technology Resource (`platinumelectionresults.com`) ----------------------------

export type PlatinumSummaryLink = {
  readonly label: string;
  readonly href: string;
  readonly url: string;
  readonly format: 'html' | 'json' | 'csv' | 'xml';
  readonly isUnofficialHint: boolean;
};

/** Builds a Platinum county summary URL (`/reports/summary/<id>` or `/history/reports/summary/<code>/<id>`). */
export function platinumCountySummaryUrl(countyId: number, electionCode?: string): string {
  if (!Number.isInteger(countyId) || countyId <= 0) {
    throw new ResultsFormatError('il-platinum', 'invalid Platinum county id');
  }
  if (electionCode !== undefined && electionCode !== '') {
    return `${PLATINUM_SUMMARY_BASE_URL}${encodeURIComponent(electionCode)}/${String(countyId)}`;
  }
  return `https://${PLATINUM_HOST}/reports/summary/${String(countyId)}`;
}

/**
 * Extracts election summary links from `platinumelectionresults.com/history/reports/summary/`
 * directory or history index HTML pages.
 */
export function parsePlatinumSummaryIndex(
  html: string,
  baseUrl: string = PLATINUM_SUMMARY_BASE_URL,
): readonly PlatinumSummaryLink[] {
  const $ = load(html);
  const links: PlatinumSummaryLink[] = [];
  const seen = new Set<string>();

  $('a[href]').each((_, anchor) => {
    const href = cleanCell($(anchor).attr('href'));
    const label = cleanCell($(anchor).text()) || href;
    if (href === '' || href.startsWith('#') || href === '../' || href === './') return;

    const url = resolveSafeHttpsUrl(href, baseUrl);
    if (url === null || seen.has(url)) return;

    const pathname = new URL(url).pathname.toLowerCase();
    let format: PlatinumSummaryLink['format'] | null = null;
    if (pathname.endsWith('.html') || pathname.endsWith('.htm')) format = 'html';
    else if (pathname.endsWith('.json')) format = 'json';
    else if (pathname.endsWith('.csv')) format = 'csv';
    else if (pathname.endsWith('.xml')) format = 'xml';
    if (format === null) return;

    seen.add(url);
    const combined = `${label} ${href}`;
    const isUnofficialHint = /\b(?:unofficial|preliminary|test|sample|draft)\b/iu.test(combined);
    links.push({ label, href, url, format, isUnofficialHint });
  });

  return links;
}

/**
 * Parses a Platinum Technology Resource (`platinumelectionresults.com`) HTML or JSON summary
 * report into `ContestTally` rows. Supports both explicit official banners and Illinois 21-day
 * post-canvass provenance when `observedDate` is supplied.
 */
export function parsePlatinumSummary(
  raw: Uint8Array | string,
  opts: IlRegionalEnrParseOptions = {},
): IlRegionalEnrResult {
  const source = 'il-platinum';
  const requireOfficial = opts.requireOfficial ?? true;
  const text = (typeof raw === 'string' ? stripBom(raw) : decodeText(raw)).trimStart();

  if (text.startsWith('{') || text.startsWith('[')) {
    const payload = parseJsonPayload(source, text);
    if (!isObj(payload)) {
      throw new ResultsFormatError(source, 'Platinum summary JSON root must be an object');
    }
    const electionName = pickString(payload, ['electionName', 'name', 'title']);
    const electionDate =
      extractIlElectionDate(pickString(payload, ['electionDate', 'date'])) ??
      extractIlElectionDate(electionName);
    assertIlElectionDateMatch(source, electionDate, opts.expectedElectionDate);

    const jurisdiction =
      pickString(payload, ['county', 'countyName', 'jurisdiction']) ?? opts.jurisdiction ?? null;
    const statusText = pickString(payload, ['status', 'resultsStatus', 'reportStatus']);
    const officialBool = pickBool(payload, ['isOfficial', 'official', 'certified']);
    const certification = evaluateIlCountyCertification({
      electionDate,
      ...(opts.expectedElectionDate === undefined
        ? {}
        : { expectedElectionDate: opts.expectedElectionDate }),
      ...(opts.observedDate === undefined ? {} : { observedDate: opts.observedDate }),
      statusText:
        statusText ??
        (officialBool === true ? 'Official' : officialBool === false ? 'Unofficial' : null),
      vendorFinalFlag: officialBool,
      allowPostCanvassProvenance:
        opts.allowPostCanvassProvenance ?? opts.observedDate !== undefined,
    });

    if (requireOfficial && !certification.isOfficial) {
      throw new ResultsFormatError(
        source,
        `Platinum summary JSON rejected: status (${statusText ?? certification.reason}) is not official`,
      );
    }

    const contestsRaw = asArray(payload['contests'] ?? payload['races'] ?? payload['Races']);
    if (contestsRaw.length === 0) {
      throw new ResultsFormatError(source, 'Platinum summary JSON contains no contests');
    }
    return {
      platform: 'platinum',
      electionName,
      electionDate,
      jurisdiction,
      statusText,
      isOfficial: certification.isOfficial,
      certification,
      tallies: parseContestListJson(source, contestsRaw, { electionName, jurisdiction }),
    };
  }

  const parsed = parseHtmlSummaryTables(source, text, opts.jurisdiction ?? null);
  assertIlElectionDateMatch(source, parsed.electionDate, opts.expectedElectionDate);

  const certification = evaluateIlCountyCertification({
    electionDate: parsed.electionDate,
    ...(opts.expectedElectionDate === undefined
      ? {}
      : { expectedElectionDate: opts.expectedElectionDate }),
    ...(opts.observedDate === undefined ? {} : { observedDate: opts.observedDate }),
    statusText: parsed.statusText,
    allowPostCanvassProvenance: opts.allowPostCanvassProvenance ?? opts.observedDate !== undefined,
  });

  if (requireOfficial && !certification.isOfficial) {
    throw new ResultsFormatError(
      source,
      `Platinum summary HTML rejected: status (${parsed.statusText ?? certification.reason}) is not official`,
    );
  }
  if (parsed.tallies.length === 0) {
    throw new ResultsFormatError(source, 'Platinum summary HTML contains no contest tables');
  }
  return {
    platform: 'platinum',
    ...parsed,
    isOfficial: certification.isOfficial,
    certification,
  };
}

// --- 4. Unified Stored Export Parser & Graceful 80-County Batch Reader --------------------------

function isBinaryPdf(raw: Uint8Array): boolean {
  return (
    raw.byteLength >= 5 &&
    raw[0] === 0x25 &&
    raw[1] === 0x50 &&
    raw[2] === 0x44 &&
    raw[3] === 0x46 &&
    raw[4] === 0x2d
  );
}

/**
 * Parses any stored Illinois county export (pollresults.net JSON, GBS JSON, Platinum HTML/JSON/PDF,
 * Hart cumulative HTML/text, Calhoun PCL printer file ending in `.pdf`, or county canvass PDF)
 * with strict election-date pinning and county scoping.
 */
export async function parseIlCountyResultsExport(
  stored: Pick<StoredExport, 'date' | 'url' | 'objectKey' | 'fetchedAt' | 'verifiedAt'>,
  raw: Uint8Array,
): Promise<IlRegionalEnrResult> {
  const entry = findIlCountySource({ url: stored.url, objectKey: stored.objectKey });
  const jurisdiction = entry?.county ?? null;
  const observedDate = verifiedAtOf(stored).slice(0, 10);
  const expectedElectionDate = stored.date;

  // 1. Calhoun County (and similar): HP PCL printer stream saved with `.pdf` extension
  if (isPclPrinterPayload(raw)) {
    const res = parseEl45aPrinterReport(raw, {
      jurisdiction,
      expectedElectionDate,
      observedDate,
      requireOfficial: false,
      allowPostCanvassProvenance: true,
    });
    return {
      platform: 'pcl-el45a',
      electionName: res.electionName,
      electionDate: res.electionDate,
      jurisdiction: res.jurisdiction,
      statusText: res.statusText,
      isOfficial: res.isOfficial,
      certification: res.certification,
      tallies: res.tallies,
    };
  }

  // 2. Real binary PDF (Platinum PDF summary, ES&S Electionware / Dominion / Hart canvass PDF)
  if (isBinaryPdf(raw)) {
    if (
      entry?.platform === 'platinum' ||
      stored.url.toLowerCase().includes('platinumelectionresults.com')
    ) {
      return parsePlatinumSummaryExport(raw, {
        jurisdiction,
        electionDate: expectedElectionDate,
        expectedElectionDate,
        observedDate,
        requireOfficial: false,
        allowPostCanvassProvenance: true,
      });
    }
    const pdfRes = await parseCountyCanvassPdf(raw, {
      sourceId: SOURCE_ID,
      jurisdictionText: jurisdiction,
      requireExplicitCertification: false,
    });
    const pdfDate = extractIlElectionDate(pdfRes.electionLabel) ?? stored.date;
    assertIlElectionDateMatch(SOURCE_ID, pdfDate, expectedElectionDate);
    const certification = evaluateIlCountyCertification({
      electionDate: pdfDate,
      expectedElectionDate,
      observedDate,
      statusText: pdfRes.certification.certified ? 'Official' : null,
      allowPostCanvassProvenance: true,
    });
    return {
      platform: 'county-canvass',
      electionName: pdfRes.electionLabel,
      electionDate: pdfDate,
      jurisdiction,
      statusText: pdfRes.certification.reason,
      isOfficial: pdfRes.certification.certified || certification.isOfficial,
      certification,
      tallies: pdfRes.tallies,
    };
  }

  // 3. JSON payloads: pollresults.net, GBS, Platinum JSON, Liberty JSON
  const text = decodeText(raw).trimStart();
  if (text.startsWith('{') || text.startsWith('[')) {
    const parsedJson = parseJsonPayload(SOURCE_ID, text);
    if (entry?.platform === 'pollresults' || isPollresultsPayload(parsedJson)) {
      return parsePollresultsElectionData(text, {
        jurisdiction,
        expectedElectionDate,
        observedDate,
        requireOfficial: false,
        allowPostCanvassProvenance: true,
      });
    }
    if (entry?.platform === 'gbs' || stored.url.toLowerCase().includes('gbsvote.com')) {
      return parseGbsResults(text, {
        jurisdiction,
        expectedElectionDate,
        observedDate,
        requireOfficial: false,
      });
    }
    if (
      entry?.platform === 'platinum' ||
      stored.url.toLowerCase().includes('platinumelectionresults.com')
    ) {
      return parsePlatinumSummary(text, {
        jurisdiction,
        expectedElectionDate,
        observedDate,
        requireOfficial: false,
        allowPostCanvassProvenance: true,
      });
    }
    return parseLibertyJson(text, {
      jurisdiction,
      expectedElectionDate,
      observedDate,
      requireOfficial: false,
    });
  }

  // 4. Plain-text EL45A summary (without PCL escape prefix)
  if (
    /\(VOTE\s+FOR\)\s+\d+/iu.test(text) &&
    /(?:SUMMARY\s+REPT|REPORT-EL45A|\.\s*\.\s*\.)/iu.test(text)
  ) {
    const res = parseEl45aPrinterReport(text, {
      jurisdiction,
      expectedElectionDate,
      observedDate,
      requireOfficial: false,
      allowPostCanvassProvenance: true,
    });
    return {
      platform: 'pcl-el45a',
      electionName: res.electionName,
      electionDate: res.electionDate,
      jurisdiction: res.jurisdiction,
      statusText: res.statusText,
      isOfficial: res.isOfficial,
      certification: res.certification,
      tallies: res.tallies,
    };
  }

  // 5. Hart cumulative HTML/text (Iroquois, White, or explicit Cast Votes tables)
  if (
    entry?.platform === 'hart' ||
    /\bCast\s+Votes\b/iu.test(text) ||
    /\bCumulative\s+Results\b/iu.test(text)
  ) {
    const res = parseIlHartCumulative(text, {
      jurisdiction,
      expectedElectionDate,
      observedDate,
      requireOfficial: false,
      allowPostCanvassProvenance: true,
    });
    return {
      platform: 'hart',
      electionName: res.electionName,
      electionDate: res.electionDate,
      jurisdiction: res.jurisdiction,
      statusText: res.statusText,
      isOfficial: res.isOfficial,
      certification: res.certification,
      tallies: res.tallies,
    };
  }

  // 6. GBS, Platinum, or Liberty HTML summary
  if (entry?.platform === 'gbs' || stored.url.toLowerCase().includes('gbsvote.com')) {
    return parseGbsHtml(text, {
      jurisdiction,
      expectedElectionDate,
      observedDate,
      requireOfficial: false,
    });
  }
  if (
    entry?.platform === 'platinum' ||
    stored.url.toLowerCase().includes('platinumelectionresults.com')
  ) {
    return parsePlatinumSummary(text, {
      jurisdiction,
      expectedElectionDate,
      observedDate,
      requireOfficial: false,
      allowPostCanvassProvenance: true,
    });
  }

  return parseLibertyHtml(text, {
    jurisdiction,
    expectedElectionDate,
    observedDate,
    requireOfficial: false,
  });
}

export type IlCountyBatchSkipReason =
  | 'refused'
  | 'forbidden'
  | 'not_published'
  | 'date_mismatch'
  | 'unofficial'
  | 'fetch_error'
  | 'format_error';

export type IlCountyBatchOutcome = {
  readonly stored: readonly StoredExport[];
  readonly skipped: readonly {
    readonly fips: string;
    readonly county: string;
    readonly reason: IlCountyBatchSkipReason;
    readonly detail: string;
  }[];
};

function classifyFetchFailure(error: unknown): {
  readonly reason: IlCountyBatchSkipReason;
  readonly detail: string;
} {
  if (error instanceof ForbiddenHostError) {
    return { reason: 'forbidden', detail: error.host };
  }
  if (error instanceof ResultsFetchError) {
    if (
      error.reason === 'challenge' ||
      error.reason === 'disallowed' ||
      error.reason.includes('403') ||
      error.reason.includes('429')
    ) {
      return { reason: 'refused', detail: error.reason };
    }
    return { reason: 'fetch_error', detail: error.reason };
  }
  if (error instanceof ResultsFormatError) {
    if (
      error.message.includes('election date mismatch') ||
      error.message.includes('date-stamped')
    ) {
      return { reason: 'date_mismatch', detail: error.message };
    }
    if (error.message.includes('unofficial') || error.message.includes('not official')) {
      return { reason: 'unofficial', detail: error.message };
    }
    return { reason: 'format_error', detail: error.message };
  }
  return { reason: 'fetch_error', detail: error instanceof Error ? error.message : 'unknown' };
}

function defaultFileExtForCounty(entry: IlCountySourceEntry): string {
  if (entry.platform === 'pollresults' || entry.platform === 'gbs') return 'json';
  if (entry.platform === 'county-pdf' || entry.platform === 'pcl-el45a') return 'pdf';
  if (entry.platform === 'platinum') return 'pdf';
  return 'html';
}

/**
 * Fetches Illinois county election exports across the 80-county registry for `date` (e.g.
 * `'2026-11-03'`). Enforces strict election-date validation on rotating `pollresults.net` feeds
 * before writing to the store (preventing April 2027 overwrites), and gracefully skips any
 * refusing/403/challenged host (Lake, Champaign, Kendall, Cook, etc.) without failing the batch.
 */
export async function fetchIlCountyResultsBatch(
  ctx: RunContext,
  date: string,
  opts: {
    readonly counties?: readonly IlCountySourceEntry[];
    readonly includeRefusing?: readonly IlRefusingCounty[];
    readonly previousByUrl?: ReadonlyMap<string, StoredExport>;
  } = {},
): Promise<IlCountyBatchOutcome> {
  const counties = opts.counties ?? IL_COUNTY_SOURCES;
  const refusing = opts.includeRefusing ?? IL_REFUSING_COUNTIES;
  const stored: StoredExport[] = [];
  const skipped: {
    readonly fips: string;
    readonly county: string;
    readonly reason: IlCountyBatchSkipReason;
    readonly detail: string;
  }[] = [];

  for (const ref of refusing) {
    skipped.push({
      fips: ref.fips,
      county: ref.county,
      reason: 'refused',
      detail: ref.reason,
    });
  }

  const year = date.slice(0, 4);
  const platinumElectionCode = date.slice(5, 7) === '11' ? `${year}_ge` : `${year}_ce`;

  for (const entry of counties) {
    // Clarity county portals are handled by the dedicated `clarity-enr` source when listed.
    if (entry.platform === 'clarity') {
      skipped.push({
        fips: entry.fips,
        county: entry.county,
        reason: 'not_published',
        detail: 'delegated_to_clarity_enr',
      });
      continue;
    }

    try {
      if (entry.platform === 'pollresults') {
        const res = await ctx.fetcher.fetch({
          url: entry.url,
          class: 'adapter',
          state: 'IL',
        });
        if (res.kind !== 'ok') {
          const reason: IlCountyBatchSkipReason =
            res.kind === 'challenge' ||
            res.kind === 'disallowed' ||
            (res.kind === 'error' && (res.status === 403 || res.status === 429))
              ? 'refused'
              : res.kind === 'error' && res.status === 404
                ? 'not_published'
                : 'fetch_error';
          skipped.push({
            fips: entry.fips,
            county: entry.county,
            reason,
            detail: res.kind === 'error' ? `${res.reason}:${String(res.status ?? '')}` : res.kind,
          });
          continue;
        }
        const bytes = await ctx.bucket.getBytes(res.cacheKey);
        if (bytes === null) {
          skipped.push({
            fips: entry.fips,
            county: entry.county,
            reason: 'fetch_error',
            detail: 'not_cached',
          });
          continue;
        }
        // Strictly validate election date BEFORE storing so April 2027 can never overwrite Nov 2026!
        parsePollresultsElectionData(bytes, {
          jurisdiction: entry.county,
          expectedElectionDate: date,
          observedDate: ctx.today,
          requireOfficial: false,
        });
        const key = exportKey(
          ilRegionalEnrResults,
          date,
          ctx.today,
          storedFileName(`${entry.fips}-pollresults.json`),
        );
        const written = await ctx.bucket.putBytes(key, bytes, 'application/json');
        const fetchedAt = ctx.now.toISOString();
        await ctx.bucket.putJson(
          `${key}.json`,
          {
            url: entry.url,
            fetched_at: fetchedAt,
            sha256: written.sha256,
            etag: res.etag,
            last_modified: res.lastModified,
            bytes: written.bytes,
          },
          ExportSidecarSchema,
        );
        stored.push({
          date,
          objectKey: key,
          url: entry.url,
          sha256: written.sha256,
          etag: res.etag,
          lastModified: res.lastModified,
          fetchedAt,
        });
        continue;
      }

      if (entry.platform === 'gbs') {
        const manifestRes = await ctx.fetcher.fetch({
          url: entry.url,
          class: 'adapter',
          state: 'IL',
        });
        if (manifestRes.kind !== 'ok') {
          const reason: IlCountyBatchSkipReason =
            manifestRes.kind === 'challenge' ||
            manifestRes.kind === 'disallowed' ||
            (manifestRes.kind === 'error' &&
              (manifestRes.status === 403 || manifestRes.status === 429))
              ? 'refused'
              : manifestRes.kind === 'error' && manifestRes.status === 404
                ? 'not_published'
                : 'fetch_error';
          skipped.push({
            fips: entry.fips,
            county: entry.county,
            reason,
            detail: manifestRes.kind,
          });
          continue;
        }
        const manifestBytes = await ctx.bucket.getBytes(manifestRes.cacheKey);
        if (manifestBytes === null) {
          skipped.push({
            fips: entry.fips,
            county: entry.county,
            reason: 'fetch_error',
            detail: 'not_cached',
          });
          continue;
        }
        const elections = parseGbsManifest(manifestBytes, {
          officialOnly: true,
          baseUrl: manifestRes.finalUrl,
          expectedElectionDate: date,
        });
        const target = elections[0];
        if (target === undefined) {
          skipped.push({
            fips: entry.fips,
            county: entry.county,
            reason: 'unofficial',
            detail: 'no_official_gbs_election_for_date',
          });
          continue;
        }
        const gbsExt = /\.html?(?:\?|$)/iu.test(target.resultsUrl) ? 'html' : 'json';
        const dl = await downloadExport(ctx, ilRegionalEnrResults, {
          date,
          url: target.resultsUrl,
          fileName: `${entry.fips}-gbs.${gbsExt}`,
          previous: opts.previousByUrl?.get(target.resultsUrl) ?? null,
          notPublished: [404],
        });
        if (dl !== null) stored.push(dl);
        continue;
      }

      const targetUrl =
        entry.platform === 'platinum' && entry.platinumCountyId !== undefined
          ? platinumCountySummaryUrl(entry.platinumCountyId, platinumElectionCode)
          : entry.url;

      const ext = defaultFileExtForCounty(entry);
      const dl = await downloadExport(ctx, ilRegionalEnrResults, {
        date,
        url: targetUrl,
        fileName: `${entry.fips}-${entry.platform}.${ext}`,
        previous: opts.previousByUrl?.get(targetUrl) ?? null,
        notPublished: [404],
      });
      if (dl !== null) {
        stored.push(dl);
      } else {
        skipped.push({
          fips: entry.fips,
          county: entry.county,
          reason: 'not_published',
          detail: 'not_modified_or_404',
        });
      }
    } catch (error) {
      const failure = classifyFetchFailure(error);
      skipped.push({
        fips: entry.fips,
        county: entry.county,
        reason: failure.reason,
        detail: failure.detail,
      });
    }
  }

  return { stored, skipped };
}

const IL_REGIONAL_CONSOLIDATED_DATES: readonly string[] = Object.freeze([
  '2023-04-04',
  '2025-04-01',
]);

const IL_REGIONAL_ALL_DATES: readonly string[] = Object.freeze([
  ...IL_REGIONAL_CONSOLIDATED_DATES,
  IL_NOV_2026_ELECTION_DATE,
]);

/** Registered Illinois regional ENR & 80-county election results source (`il-regional-enr`). */
export const ilRegionalEnrResults: StateResultsSource = {
  id: SOURCE_ID,
  state: 'IL',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: null,
  severalPerDate: true,
  countyScoped: true,
  backfillListedDates: true,
  parserVersion: 2,

  listDates(): Promise<readonly string[] | null> {
    return Promise.resolve(IL_REGIONAL_ALL_DATES);
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    if (!IL_REGIONAL_ALL_DATES.includes(date)) return null;
    const previousByUrl =
      previous === null ? undefined : new Map<string, StoredExport>([[previous.url, previous]]);
    const counties =
      date === IL_NOV_2026_ELECTION_DATE
        ? IL_COUNTY_SOURCES
        : IL_COUNTY_SOURCES.filter((entry) => entry.platform === 'gbs');
    const includeRefusing = date === IL_NOV_2026_ELECTION_DATE ? IL_REFUSING_COUNTIES : [];
    const outcome = await fetchIlCountyResultsBatch(ctx, date, {
      counties,
      includeRefusing,
      ...(previousByUrl === undefined ? {} : { previousByUrl }),
    });
    return outcome.stored[0] ?? null;
  },

  async parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
    const parsed = await parseIlCountyResultsExport(stored, raw);
    return parsed.tallies;
  },

  async parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    const parsed = await parseIlCountyResultsExport(
      {
        date,
        url: 'https://il-county.pollresults.net/Home/ElectionData',
        objectKey: `datasets/${SOURCE_ID}-${date.replaceAll('-', '')}/${date}/export.bin`,
        fetchedAt: `${date}T00:00:00.000Z`,
      },
      raw,
    );
    return parsed.tallies;
  },

  async certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    try {
      const parsed = await parseIlCountyResultsExport(stored, raw);
      return parsed.isOfficial;
    } catch {
      return false;
    }
  },
};

export const SOURCE: StateResultsSource = ilRegionalEnrResults;

export type PlatinumIlCountyConfig = {
  readonly slug: string;
  readonly county: string;
  readonly countyFips: string;
  readonly platinumId: number;
  readonly dates: readonly string[];
  /**
   * Dates whose county clerk also published a matching official post-canvass abstract confirming
   * the Platinum summary figures (e.g., Clinton County April 2023). Unmarked Platinum summaries
   * remain uncertified unless the downloaded document itself carries an explicit official mark.
   */
  readonly verifiedOfficialDates: readonly string[];
  /** True when Platinum summary reports omit Vote For seat counts (e.g. Pike 2025, Williamson 2023). */
  readonly omitsVoteFor: boolean;
  /**
   * When true, filters out township and village contests (which are sourced from county clerks'
   * dedicated rosters) while keeping cities, parks, libraries, and schools (Adams County 2025).
   */
  readonly excludeTownshipsAndVillages?: boolean;
};

/**
 * Verified Illinois counties published on Platinum Technology Resource
 * (`https://platinumelectionresults.com/history/reports/summary/<year>_ce/<id>`) for April 2023
 * and April 2025 consolidated elections.
 *
 * - Clinton (10) and Wayne (14) cover April 2023 here; April 2025 is read from the signed county
 *   abstracts in `il-county-results`.
 * - Adams County (54) covers April 2025 only (its April 2023 Platinum file is empty) and limits
 *   its contests to non-township, non-village offices (cities, parks, libraries, schools).
 */
export const PLATINUM_IL_COUNTIES: readonly PlatinumIlCountyConfig[] = Object.freeze([
  {
    slug: 'dekalb',
    county: 'DeKalb County',
    countyFips: '17037',
    platinumId: 66,
    dates: ['2023-04-04', '2025-04-01'],
    verifiedOfficialDates: [],
    omitsVoteFor: false,
  },
  {
    slug: 'marion',
    county: 'Marion County',
    countyFips: '17121',
    platinumId: 18,
    dates: ['2023-04-04', '2025-04-01'],
    verifiedOfficialDates: [],
    omitsVoteFor: false,
  },
  {
    slug: 'clinton',
    county: 'Clinton County',
    countyFips: '17027',
    platinumId: 10,
    dates: ['2023-04-04'],
    verifiedOfficialDates: ['2023-04-04'],
    omitsVoteFor: false,
  },
  {
    slug: 'wayne',
    county: 'Wayne County',
    countyFips: '17191',
    platinumId: 14,
    dates: ['2023-04-04'],
    verifiedOfficialDates: [],
    omitsVoteFor: false,
  },
  {
    slug: 'franklin',
    county: 'Franklin County',
    countyFips: '17055',
    platinumId: 21,
    dates: ['2023-04-04', '2025-04-01'],
    verifiedOfficialDates: [],
    omitsVoteFor: false,
  },
  {
    slug: 'pike',
    county: 'Pike County',
    countyFips: '17149',
    platinumId: 103,
    dates: ['2023-04-04', '2025-04-01'],
    verifiedOfficialDates: [],
    omitsVoteFor: true,
  },
  {
    slug: 'randolph',
    county: 'Randolph County',
    countyFips: '17157',
    platinumId: 13,
    dates: ['2023-04-04', '2025-04-01'],
    verifiedOfficialDates: [],
    omitsVoteFor: false,
  },
  {
    slug: 'fayette',
    county: 'Fayette County',
    countyFips: '17051',
    platinumId: 15,
    dates: ['2023-04-04', '2025-04-01'],
    verifiedOfficialDates: [],
    omitsVoteFor: false,
  },
  {
    slug: 'union',
    county: 'Union County',
    countyFips: '17181',
    platinumId: 16,
    dates: ['2023-04-04', '2025-04-01'],
    verifiedOfficialDates: [],
    omitsVoteFor: false,
  },
  {
    slug: 'williamson',
    county: 'Williamson County',
    countyFips: '17199',
    platinumId: 51,
    dates: ['2023-04-04', '2025-04-01'],
    verifiedOfficialDates: [],
    omitsVoteFor: true,
  },
  {
    slug: 'adams',
    county: 'Adams County',
    countyFips: '17001',
    platinumId: 54,
    dates: ['2025-04-01'],
    verifiedOfficialDates: [],
    omitsVoteFor: false,
    excludeTownshipsAndVillages: true,
  },
]);

const PLATINUM_BY_ID: ReadonlyMap<number, PlatinumIlCountyConfig> = new Map(
  PLATINUM_IL_COUNTIES.map((entry) => [entry.platinumId, entry]),
);
const PLATINUM_BY_FIPS: ReadonlyMap<string, PlatinumIlCountyConfig> = new Map(
  PLATINUM_IL_COUNTIES.map((entry) => [entry.countyFips, entry]),
);
const PLATINUM_ALL_DATES: readonly string[] = Object.freeze(
  [...new Set(PLATINUM_IL_COUNTIES.flatMap((entry) => entry.dates))].sort(),
);

/** Builds the Platinum consolidated election summary URL (`.../summary/<year>_ce/<id>`). */
export function platinumConsolidatedSummaryUrl(date: string, platinumId: number): string {
  const year = date.slice(0, 4);
  if (!/^\d{4}$/u.test(year) || !Number.isInteger(platinumId) || platinumId < 1) {
    throw new ResultsFormatError(
      PLATINUM_SOURCE_ID,
      `invalid Platinum summary target: date=${date}, id=${String(platinumId)}`,
    );
  }
  return `${PLATINUM_SUMMARY_BASE_URL}${year}_ce/${String(platinumId)}`;
}

/** Resolves a Platinum Illinois county entry from a stored export's URL or FIPS-prefixed key. */
export function platinumIlCountyFromStored(
  stored: Pick<StoredExport, 'url' | 'objectKey'>,
): PlatinumIlCountyConfig | null {
  const fromUrl = /\/history\/reports\/summary\/\d{4}_ce\/(\d+)\b/iu.exec(stored.url)?.[1];
  if (fromUrl !== undefined) {
    const found = PLATINUM_BY_ID.get(Number(fromUrl));
    if (found !== undefined) return found;
  }
  const base = stored.objectKey.split('/').at(-1) ?? '';
  const fips = /^(\d{5})-/u.exec(base)?.[1];
  if (fips !== undefined) {
    return PLATINUM_BY_FIPS.get(fips) ?? null;
  }
  return null;
}

function isPdfBytes(raw: Uint8Array): boolean {
  return (
    raw.length >= 5 &&
    raw[0] === 0x25 &&
    raw[1] === 0x50 &&
    raw[2] === 0x44 &&
    raw[3] === 0x46 &&
    raw[4] === 0x2d
  );
}

const PLATINUM_PAGE_FOOTER_RE = /^Page\s+\d+\s+of\s+\d+$/iu;
const PLATINUM_PRECINCTS_NUM_RE = /^Number\s+of\s+Precincts\s*:\s*(\d+)$/iu;
const PLATINUM_PRECINCTS_REP_RE = /^Precincts\s+Reporting\s*:\s*(\d+)$/iu;
const PLATINUM_CANDIDATE_LINE_RE =
  /^(?<left>.+?)\s+(?<votes>\d{1,3}(?:,\d{3})*|\d+)\s+\d{1,3}(?:\.\d+)?%$/u;
const PLATINUM_NAME_SUFFIX_RE = /^(?:JR|SR|II|III|IV|V|VI|MD|DO|JD|DDS|DVM|ESQ|PHD|RN)$/u;
const PLATINUM_PARTY_TOKEN_RE = /^[A-Z]{2,4}$/u;
const PLATINUM_ADAMS_SKIP_RE = /\b(?:TOWNSHIP|TWP\.?|ROAD\s+DISTRICT|VILLAGE\s+OF)\b/iu;

function decodePlatinumEntities(raw: string): string {
  return raw
    .replace(/&amp;/giu, '&')
    .replace(/&nbsp;/giu, ' ')
    .replace(/&lt;/giu, '<')
    .replace(/&gt;/giu, '>')
    .replace(/&quot;/giu, '"')
    .replace(/&#39;|&apos;/giu, "'");
}

/**
 * Strips literal HTML/formatting markup tags (`<b>`, `</b>`, `<div ...>`, `<P>`, `</NL>`,
 * `<br>`, `&nbsp;`, `&lt;NL&gt;`, truncated `</b` / `</`, and stray leading `<`) embedded in
 * Platinum Technology Resource PDF text streams so markup never contaminates contest titles or
 * candidate names.
 */
export function stripPlatinumMarkup(raw: string): string {
  // Decode twice to handle double-encoded entities such as `&amp;nbsp;` or `&amp;lt;div...&amp;gt;`
  const decoded = decodePlatinumEntities(decodePlatinumEntities(raw));
  return cleanCell(
    decoded
      .replace(/<\/?(?:br|nl|p|div)\b[^>]*\/?>/giu, ' ')
      .replace(/<\/?[a-z][a-z0-9]*(?:\s+[^>]*)?\/?>/giu, '')
      .replace(/<\/[a-z0-9]*$/giu, '')
      .replace(/<[a-z]+(?:\s+[^>]*)?$/giu, '')
      .replace(/^<\s*(?=[A-Z0-9])/u, '')
      .replace(/\s+/gu, ' '),
  );
}

function dedupeRepeatedPlatinumWords(lines: readonly string[]): string {
  const joined: string[] = [];
  for (const part of lines) {
    const cleaned = part.trim();
    if (cleaned === '') continue;
    if (joined.length > 0 && joined.at(-1)?.toLowerCase() === cleaned.toLowerCase()) continue;
    // Avoid repeating a trailing "WARD N" when the previous line already ended with it or contained it.
    if (
      /^WARD\s+[A-Z0-9]+$/iu.test(cleaned) &&
      joined.some((prev) =>
        new RegExp(`\\b${cleaned.replace(/\s+/gu, '\\s+')}\\b`, 'iu').test(prev),
      )
    ) {
      continue;
    }
    joined.push(cleaned);
  }
  return joined.join(' ').replace(/\s+/gu, ' ').trim();
}

function splitPlatinumCandidateAndParty(rawLeft: string): {
  readonly name: string;
  readonly partyText: string | null;
} {
  const cleaned = stripPlatinumMarkup(rawLeft);
  if (NON_CANDIDATE_ROW.test(cleaned) || AGGREGATE_WRITE_IN.test(cleaned)) {
    return { name: cleaned, partyText: null };
  }
  const tokens = cleaned.split(/\s+/u);
  if (tokens.length >= 2) {
    const last = tokens.at(-1) ?? '';
    if (PLATINUM_PARTY_TOKEN_RE.test(last) && !PLATINUM_NAME_SUFFIX_RE.test(last)) {
      const rest = tokens.slice(0, -1).join(' ').trim();
      if (rest !== '') {
        return { name: rest, partyText: last };
      }
    }
  }
  return { name: cleaned, partyText: null };
}

/**
 * Parses a Platinum Technology Resource PDF summary export (`Number of Precincts:` /
 * `Precincts Reporting:` contest blocks) into canonical `ContestTally` rows, stripping embedded
 * HTML bold/layout tags, preserving both word-form and omitted Vote For counts (never guessing
 * missing seat counts), withholding incomplete-precinct blocks, and falling back to
 * `parseCountyCanvassPdf` for non-Platinum-block PDFs.
 */
export async function parsePlatinumSummaryPdf(
  raw: Uint8Array,
  opts: IlRegionalEnrParseOptions & { readonly electionDate?: string | null } = {},
): Promise<IlRegionalEnrResult> {
  const rawLines = await extractCanvassPdfLines(raw, { sourceId: PLATINUM_SOURCE_ID });
  const hasPlatinumBlocks = rawLines.some((line) => PLATINUM_PRECINCTS_NUM_RE.test(line));

  if (!hasPlatinumBlocks) {
    const year = opts.electionDate?.slice(0, 4) ?? '';
    const parsed = await parseCountyCanvassPdf(raw, {
      sourceId: PLATINUM_SOURCE_ID,
      jurisdictionText: opts.jurisdiction ?? null,
      electionLabel: /^\d{4}$/u.test(year) ? `${year} Consolidated Election` : null,
      requireExplicitCertification: opts.requireOfficial === true,
      skipBallotQuestions: true,
    });
    if (parsed.tallies.length === 0) {
      throw new ResultsFormatError(
        PLATINUM_SOURCE_ID,
        'Platinum summary PDF contains no parseable contests',
      );
    }
    return {
      platform: 'platinum',
      electionName: parsed.electionLabel,
      electionDate: opts.electionDate ?? null,
      jurisdiction: opts.jurisdiction ?? null,
      statusText: parsed.certification.certified ? 'Official' : null,
      isOfficial: parsed.certification.certified,
      tallies: parsed.tallies,
    };
  }

  const firstPrecinctIdx = rawLines.findIndex((line) => PLATINUM_PRECINCTS_NUM_RE.test(line));
  const topHeaderLines = rawLines
    .slice(0, Math.min(firstPrecinctIdx > 0 ? firstPrecinctIdx : 10, 10))
    .map(stripPlatinumMarkup)
    .filter((line) => line !== '' && !PLATINUM_PAGE_FOOTER_RE.test(line));

  // Detect the report header lines (County, Election title/date, Clerk name, Clerk title)
  let headerEndIdx = 0;
  let electionName: string | null = null;
  let parsedDate: string | null = null;
  let parsedJurisdiction: string | null = opts.jurisdiction ?? null;

  for (let i = 0; i < Math.min(rawLines.length, 10) && i < firstPrecinctIdx; i += 1) {
    const cleaned = stripPlatinumMarkup(rawLines[i] ?? '');
    if (cleaned === '' || PLATINUM_PAGE_FOOTER_RE.test(cleaned)) {
      headerEndIdx = i + 1;
      continue;
    }
    if (/\b(?:CONSOLIDATED|GENERAL|PRIMARY|SPECIAL)\s+ELECTION\b/iu.test(cleaned)) {
      electionName = cleaned;
      parsedDate = extractIlElectionDate(cleaned);
      headerEndIdx = i + 1;
      continue;
    }
    if (/\bCOUNTY\s+CLERK\b/iu.test(cleaned)) {
      headerEndIdx = i + 1;
      continue;
    }
    if (i === 0 && /\bCOUNTY\b/iu.test(cleaned)) {
      parsedJurisdiction ??= cleanCell(cleaned.replace(/,\s*ILLINOIS\b/iu, ''));
      headerEndIdx = i + 1;
      continue;
    }
    // Clerk's personal name typically appears directly above "County Clerk"
    const nextCleaned = stripPlatinumMarkup(rawLines[i + 1] ?? '');
    if (/\bCOUNTY\s+CLERK\b/iu.test(nextCleaned)) {
      headerEndIdx = i + 1;
      continue;
    }
    break;
  }

  const electionDate = parsedDate ?? opts.electionDate ?? null;
  assertIlElectionDateMatch(PLATINUM_SOURCE_ID, electionDate, opts.expectedElectionDate);

  const certCheck = evaluateCanvassCertification(topHeaderLines.join('\n'), {
    requireExplicitCertification: false,
  });
  const certification = evaluateIlCountyCertification({
    electionDate,
    ...(opts.expectedElectionDate === undefined
      ? {}
      : { expectedElectionDate: opts.expectedElectionDate }),
    ...(opts.observedDate === undefined ? {} : { observedDate: opts.observedDate }),
    statusText: !certCheck.accepted ? 'Unofficial' : certCheck.certified ? 'Official' : null,
    allowPostCanvassProvenance: opts.allowPostCanvassProvenance ?? false,
  });
  const isOfficial = certCheck.accepted && (certCheck.certified || certification.isOfficial);

  if (opts.requireOfficial === true && !isOfficial) {
    throw new ResultsFormatError(
      PLATINUM_SOURCE_ID,
      `Platinum summary PDF rejected: certification failed (${!certCheck.accepted ? certCheck.reason : certification.reason})`,
    );
  }

  const tallies: ContestTally[] = [];
  let idx = headerEndIdx;

  while (idx < rawLines.length) {
    const headingParts: string[] = [];
    let numPrecincts: number | null = null;
    let reportingPrecincts: number | null = null;

    while (idx < rawLines.length) {
      const rawLine = rawLines[idx] ?? '';
      if (PLATINUM_PAGE_FOOTER_RE.test(rawLine)) {
        idx += 1;
        continue;
      }
      const npMatch = PLATINUM_PRECINCTS_NUM_RE.exec(rawLine);
      if (npMatch?.[1] !== undefined) {
        numPrecincts = Number(npMatch[1]);
        idx += 1;
        // Consume optional Precincts Reporting line directly following
        while (idx < rawLines.length && PLATINUM_PAGE_FOOTER_RE.test(rawLines[idx] ?? '')) {
          idx += 1;
        }
        const prMatch = PLATINUM_PRECINCTS_REP_RE.exec(rawLines[idx] ?? '');
        if (prMatch?.[1] !== undefined) {
          reportingPrecincts = Number(prMatch[1]);
          idx += 1;
        }
        break;
      }
      const cleaned = stripPlatinumMarkup(rawLine);
      if (cleaned !== '') {
        headingParts.push(cleaned);
      }
      idx += 1;
    }

    if (numPrecincts === null) break;

    // Consume candidate lines belonging to this contest block
    const candRows: {
      readonly choice: string;
      readonly namedWriteIn: string | null;
      readonly partyText: string | null;
      readonly votes: number;
    }[] = [];
    const rawChoices: string[] = [];

    while (idx < rawLines.length) {
      const rawLine = rawLines[idx] ?? '';
      if (PLATINUM_PAGE_FOOTER_RE.test(rawLine)) {
        idx += 1;
        continue;
      }
      const candMatch = PLATINUM_CANDIDATE_LINE_RE.exec(rawLine);
      if (candMatch?.groups?.['left'] === undefined || candMatch.groups['votes'] === undefined) {
        break;
      }
      idx += 1;
      const votes = countCell(PLATINUM_SOURCE_ID, candMatch.groups['votes'].replaceAll(',', ''));
      if (votes === null) continue;

      const { name: rawName, partyText } = splitPlatinumCandidateAndParty(candMatch.groups['left']);
      if (rawName === '' || NON_CANDIDATE_ROW.test(rawName)) continue;

      const isAggregateWi = AGGREGATE_WRITE_IN.test(rawName);
      const wiMatch = NAMED_WRITE_IN.exec(rawName);
      const namedWriteIn = wiMatch?.[1] !== undefined ? cleanCell(wiMatch[1]) : null;
      if (!isAggregateWi && looksPersonal(namedWriteIn ?? rawName)) continue;

      rawChoices.push(rawName);
      candRows.push({
        choice: isAggregateWi ? 'Write-In' : rawName,
        namedWriteIn,
        partyText: isAggregateWi ? null : partyText,
        votes,
      });
    }

    if (headingParts.length === 0) continue;

    // Extract Vote For magnitude from any heading line (supports English words ONE/TWO/THREE/FOUR and digits)
    let explicitMag: number | null = null;
    const strippedHeadingParts: string[] = [];
    for (const part of headingParts) {
      const vfMatch = VOTE_FOR_PATTERN.exec(part);
      if (vfMatch?.[1] !== undefined) {
        explicitMag ??= parseMagnitude(PLATINUM_SOURCE_ID, vfMatch[1]);
      }
      const withoutVf = cleanCell(
        part
          .replace(VOTE_FOR_PAREN, '')
          .replace(
            new RegExp(
              `(?:[-|]\\s*)?\\bVote\\s+For\\s*:?\\s*(?:up\\s+to\\s+|not\\s+more\\s+than\\s+|no\\s+more\\s+than\\s+|at\\s+most\\s+)?${VOTE_FOR_WORD_OR_DIGIT}\\b`,
              'iu',
            ),
            '',
          ),
      );
      if (withoutVf !== '') strippedHeadingParts.push(withoutVf);
    }

    const contestTitle = stripPlatinumMarkup(dedupeRepeatedPlatinumWords(strippedHeadingParts));
    if (
      contestTitle === '' ||
      QUESTION_TITLE_RE.test(contestTitle) ||
      looksPersonal(contestTitle)
    ) {
      continue;
    }
    if (rawChoices.length > 0 && rawChoices.every((choice) => QUESTION_CHOICE_RE.test(choice))) {
      continue;
    }
    if (candRows.length === 0) continue;

    const { contestName, magnitude, partyText } = cleanContestHeading(
      PLATINUM_SOURCE_ID,
      contestTitle,
      explicitMag,
      null,
    );
    if (contestName === '') continue;

    const acc = new ContestAccumulator(contestName, {
      districtText: null,
      partyText,
      electionLabel:
        electionName ??
        (electionDate !== null ? `${electionDate.slice(0, 4)} Consolidated Election` : null),
    });
    for (const row of candRows) {
      acc.add({
        choice: row.choice,
        namedWriteIn: row.namedWriteIn,
        partyText: row.partyText,
        votes: row.votes,
        place: parsedJurisdiction,
        magnitude,
      });
    }
    if (acc.candidates.size === 0 && acc.writeInTotal === 0) continue;

    const incompletePrecincts =
      reportingPrecincts !== null && numPrecincts > 0 && reportingPrecincts < numPrecincts;
    const tally = acc.tally(PLATINUM_SOURCE_ID, parsedJurisdiction);
    tallies.push(incompletePrecincts ? { ...tally, holdWinner: true } : tally);
  }

  if (tallies.length === 0) {
    throw new ResultsFormatError(
      PLATINUM_SOURCE_ID,
      'Platinum summary PDF contains no parseable contests',
    );
  }

  return {
    platform: 'platinum',
    electionName:
      electionName ??
      (electionDate !== null ? `${electionDate.slice(0, 4)} Consolidated Election` : null),
    electionDate,
    jurisdiction: parsedJurisdiction,
    statusText: isOfficial ? 'Official' : !certCheck.accepted ? 'Unofficial' : null,
    isOfficial,
    certification,
    tallies: sortTallies(tallies),
  };
}

/**
 * Parses a Platinum summary download — supporting PDF summaries served by
 * `/history/reports/summary/<year>_ce/<id>` as well as HTML and JSON summaries.
 */
export async function parsePlatinumSummaryExport(
  raw: Uint8Array,
  opts: IlRegionalEnrParseOptions & { readonly electionDate?: string | null } = {},
): Promise<IlRegionalEnrResult> {
  if (isPdfBytes(raw)) {
    return parsePlatinumSummaryPdf(raw, opts);
  }
  return parsePlatinumSummary(raw, opts);
}

function filterPlatinumCountyTallies(
  tallies: readonly ContestTally[],
  county: PlatinumIlCountyConfig | null,
): readonly ContestTally[] {
  if (county?.excludeTownshipsAndVillages !== true) return tallies;
  return tallies.filter((tally) => !PLATINUM_ADAMS_SKIP_RE.test(tally.contestName));
}

function platinumCountiesForDate(date: string): readonly PlatinumIlCountyConfig[] {
  return PLATINUM_IL_COUNTIES.filter((entry) => entry.dates.includes(date));
}

/**
 * Illinois Platinum Technology Resource consolidated election source (`il-platinum-results`):
 * fetches April 2023 and April 2025 summary PDFs across eleven verified Illinois counties
 * (DeKalb, Marion, Clinton, Wayne, Franklin, Pike, Randolph, Fayette, Union, Williamson, and
 * Adams for 2025), taking missing seat counts only when the office provides an exact seat count
 * (never guessing on multi-seat boards) and keeping unmarked summaries uncertified unless
 * explicitly marked official or matched to a signed county abstract.
 */
export const ilPlatinumResults: StateResultsSource = {
  id: PLATINUM_SOURCE_ID,
  state: 'IL',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: null,
  severalPerDate: true,
  countyScoped: true,
  backfillListedDates: true,
  allowOfficeSizeFallback: false,
  parserVersion: 2,

  listDates(): Promise<readonly string[] | null> {
    return Promise.resolve(PLATINUM_ALL_DATES);
  },

  expectedExportUrls(date: string): readonly string[] {
    return platinumCountiesForDate(date).map((entry) =>
      platinumConsolidatedSummaryUrl(date, entry.platinumId),
    );
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const entries = platinumCountiesForDate(date);
    if (entries.length === 0) return null;
    const year = date.slice(0, 4);
    let first: StoredExport | null = null;
    let lastError: ResultsFetchError | null = null;
    for (const entry of entries) {
      const url = platinumConsolidatedSummaryUrl(date, entry.platinumId);
      try {
        const stored = await downloadExport(ctx, ilPlatinumResults, {
          date,
          url,
          fileName: `${entry.countyFips}-${entry.slug}-${String(entry.platinumId)}-${year}_ce.pdf`,
          previous,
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

  async parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
    const county = platinumIlCountyFromStored(stored);
    const parsed = await parsePlatinumSummaryExport(raw, {
      jurisdiction: county?.county ?? null,
      electionDate: stored.date,
      requireOfficial: false,
    });
    return filterPlatinumCountyTallies(parsed.tallies, county);
  },

  async parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    const parsed = await parsePlatinumSummaryExport(raw, {
      jurisdiction: null,
      electionDate: date,
      requireOfficial: false,
    });
    return parsed.tallies;
  },

  async certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    try {
      const county = platinumIlCountyFromStored(stored);
      const parsed = await parsePlatinumSummaryExport(raw, {
        jurisdiction: county?.county ?? null,
        electionDate: stored.date,
        requireOfficial: false,
      });
      if (parsed.tallies.length === 0) return false;
      if (parsed.isOfficial) return true;
      return county !== null && county.verifiedOfficialDates.includes(stored.date);
    } catch {
      return false;
    }
  },
};
