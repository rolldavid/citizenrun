// Illinois regional Election-Night Reporting (ENR) parsers:
//   - Liberty Systems (`accessliberty.com`): HTML & JSON county/regional election summaries
//   - GBS Vote (`results.gbsvote.com/manifest.json`): manifest discovery (official/certified only)
//     and election results JSON
//   - Platinum Technology Resource (`platinumelectionresults.com/history/reports/summary/`):
//     history summary index links and HTML/JSON summary report parsing
//
// Every parser emits canonical `ContestTally` rows via `ContestAccumulator` and strictly separates
// official/certified canvasses from unofficial election-night feeds.
import { load } from 'cheerio';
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
import { ResultsFormatError } from './types.ts';
import type { ContestTally } from './types.ts';

export const SOURCE_IDS = ['il-regional-enr'] as const;

export const LIBERTY_HOST = 'accessliberty.com';
export const GBS_HOST = 'results.gbsvote.com';
export const GBS_MANIFEST_URL = 'https://results.gbsvote.com/manifest.json';
export const PLATINUM_HOST = 'platinumelectionresults.com';
export const PLATINUM_SUMMARY_BASE_URL =
  'https://platinumelectionresults.com/history/reports/summary/';

export type IlRegionalEnrPlatform = 'liberty' | 'gbs' | 'platinum';

export type IlRegionalEnrParseOptions = {
  readonly jurisdiction?: string | null;
  /** When true, rejects payloads that do not carry an explicit Official/Certified status. */
  readonly requireOfficial?: boolean;
};

export type IlRegionalEnrResult = {
  readonly platform: IlRegionalEnrPlatform;
  readonly electionName: string | null;
  readonly electionDate: string | null;
  readonly jurisdiction: string | null;
  readonly statusText: string | null;
  readonly isOfficial: boolean;
  readonly tallies: readonly ContestTally[];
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
  /^(?:write[\s-]*ins?|write[\s-]*in\s+(?:votes?|totals?)|unqualified\s+write[\s-]*in|scattered)$/iu;
const NON_CANDIDATE_ROW =
  /^(?:total(?:\s+votes)?|contest\s+total|cast\s+votes|ballots\s+cast|undervotes?|overvotes?|blanks?|registered\s+voters|turnout|precincts?\s+reporting)$/iu;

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

function pickVotes(source: string, obj: JsonObj): number {
  const direct = pickString(obj, ['totalVotes', 'votes', 'voteCount', 'total', 'count']);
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
    if (rawTitle === null) continue;

    const explicitMag = parseMagnitude(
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

    const accKey = `${contestName}\0${partyText ?? ''}\0${districtText ?? ''}`;
    const acc =
      accumulators.get(accKey) ??
      new ContestAccumulator(contestName, {
        districtText,
        partyText,
        electionLabel: meta.electionName,
      });
    accumulators.set(accKey, acc);

    const choices = asArray(
      item['candidates'] ?? item['choices'] ?? item['Candidates'] ?? item['Choices'],
    );
    for (const choice of choices) {
      if (!isObj(choice)) continue;
      const choiceRaw = pickString(choice, ['name', 'candidateName', 'choiceName', 'title']);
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

      acc.add({
        choice: isAggregateWi ? 'Write-In' : choiceRaw,
        namedWriteIn,
        partyText: candParty,
        votes,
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
    cleanCell($('[data-election-date], .election-date').first().text()) ||
    /\b(\d{4}-\d{2}-\d{2})\b/u.exec($('body').text())?.[1] ||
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
    if (contestName === '') return;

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

      acc.add({
        choice: isAggregateWi ? 'Write-In' : choiceRaw,
        namedWriteIn,
        partyText: candParty,
        votes,
        place: jurisdiction,
        magnitude,
      });
    });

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

// --- 1. Liberty Systems (`accessliberty.com`) ---------------------------------------------------

/** Parses a Liberty Systems (`accessliberty.com`) JSON election summary into `ContestTally` rows. */
export function parseLibertyJson(
  raw: Uint8Array | string,
  opts: IlRegionalEnrParseOptions = {},
): IlRegionalEnrResult {
  const source = 'il-liberty';
  const payload = parseJsonPayload(source, raw);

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
  const electionDate = pickString(electionObj, ['electionDate', 'date']);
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
    payload['contests'] ?? payload['races'] ?? payload['offices'] ?? electionObj['contests'],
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

/** Auto-detects Liberty Systems JSON vs HTML and parses into `IlRegionalEnrResult`. */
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

// --- 2. GBS Vote (`results.gbsvote.com/manifest.json` + results JSON) ---------------------------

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

/**
 * Parses `results.gbsvote.com/manifest.json` and filters to explicitly official/certified
 * elections by default (`officialOnly: true`).
 */
export function parseGbsManifest(
  raw: Uint8Array | string,
  opts: GbsManifestOptions = {},
): readonly GbsManifestElection[] {
  const source = 'il-gbs-manifest';
  const officialOnly = opts.officialOnly ?? true;
  const baseUrl = opts.baseUrl ?? GBS_MANIFEST_URL;
  const payload = parseJsonPayload(source, raw);

  type RawEntry = { readonly item: JsonObj; readonly parentJurisdiction: string | null };
  const entries: RawEntry[] = [];

  if (Array.isArray(payload)) {
    for (const el of payload) {
      if (isObj(el)) entries.push({ item: el, parentJurisdiction: null });
    }
  } else if (isObj(payload)) {
    const topElections = asArray(payload['elections'] ?? payload['items'] ?? payload['results']);
    for (const el of topElections) {
      if (isObj(el)) entries.push({ item: el, parentJurisdiction: null });
    }
    const groups = asArray(payload['jurisdictions'] ?? payload['counties'] ?? payload['clients']);
    for (const grp of groups) {
      if (!isObj(grp)) continue;
      const grpJurisdiction = pickString(grp, ['jurisdiction', 'county', 'countyName', 'name']);
      for (const el of asArray(grp['elections'] ?? grp['items'])) {
        if (isObj(el)) entries.push({ item: el, parentJurisdiction: grpJurisdiction });
      }
    }
  } else {
    throw new ResultsFormatError(source, 'GBS manifest root must be an object or array');
  }

  const out: GbsManifestElection[] = [];
  for (const { item, parentJurisdiction } of entries) {
    const electionId = pickString(item, ['id', 'electionId', 'slug', 'code']);
    const name = pickString(item, ['name', 'electionName', 'title']);
    const rawUrl = pickString(item, ['resultsUrl', 'summaryUrl', 'dataUrl', 'url', 'path', 'file']);
    if (electionId === null || name === null || rawUrl === null) continue;

    const resultsUrl = resolveSafeHttpsUrl(rawUrl, baseUrl);
    if (resultsUrl === null) continue;

    const date = pickString(item, ['date', 'electionDate']);
    const jurisdiction =
      pickString(item, ['jurisdiction', 'county', 'countyName']) ?? parentJurisdiction;
    const status = pickString(item, ['status', 'resultsStatus', 'certificationStatus']);
    const flagOfficial = pickBool(item, ['isOfficial', 'official', 'certified', 'isCertified']);
    const statusIsUnofficial =
      status !== null &&
      /\b(?:unofficial|preliminary|partial|incomplete|test|sample|draft)\b/iu.test(status);

    // Explicit unofficial status always overrides any truthy flag.
    const isOfficial =
      !statusIsUnofficial &&
      (flagOfficial === true || (status !== null && isIlEnrOfficialStatus(status)));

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

/**
 * Parses a GBS Vote (`results.gbsvote.com`) election results JSON payload into `ContestTally`
 * rows. Rejects unofficial payloads by default (`requireOfficial: true`).
 */
export function parseGbsResults(
  raw: Uint8Array | string,
  opts: IlRegionalEnrParseOptions = {},
): IlRegionalEnrResult {
  const source = 'il-gbs';
  const requireOfficial = opts.requireOfficial ?? true;
  const payload = parseJsonPayload(source, raw);
  if (!isObj(payload)) {
    throw new ResultsFormatError(source, 'GBS results JSON root must be an object');
  }

  const electionObj = isObj(payload['election']) ? payload['election'] : payload;
  const electionName = pickString(electionObj, ['electionName', 'name', 'title']);
  const electionDate = pickString(electionObj, ['electionDate', 'date']);
  const jurisdiction =
    pickString(payload, ['jurisdiction', 'county', 'countyName']) ??
    pickString(electionObj, ['jurisdiction', 'county', 'countyName']) ??
    opts.jurisdiction ??
    null;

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
    payload['contests'] ?? payload['races'] ?? payload['offices'] ?? electionObj['contests'],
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

// --- 3. Platinum Technology Resource (`platinumelectionresults.com/history/reports/summary/`) ---

export type PlatinumSummaryLink = {
  readonly label: string;
  readonly href: string;
  readonly url: string;
  readonly format: 'html' | 'json' | 'csv' | 'xml';
  readonly isUnofficialHint: boolean;
};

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
 * Parses a Platinum Technology Resource (`platinumelectionresults.com/history/reports/summary/`)
 * HTML or JSON summary report into `ContestTally` rows.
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
    const electionDate = pickString(payload, ['electionDate', 'date']);
    const jurisdiction =
      pickString(payload, ['county', 'countyName', 'jurisdiction']) ?? opts.jurisdiction ?? null;
    const statusText = pickString(payload, ['status', 'resultsStatus', 'reportStatus']);
    const officialBool = pickBool(payload, ['isOfficial', 'official', 'certified']);
    const isOfficial =
      officialBool === true || (statusText !== null && isIlEnrOfficialStatus(statusText));

    if (requireOfficial && !isOfficial) {
      throw new ResultsFormatError(
        source,
        `Platinum summary JSON rejected: status (${statusText ?? 'missing'}) is not official`,
      );
    }

    const contestsRaw = asArray(payload['contests'] ?? payload['races']);
    if (contestsRaw.length === 0) {
      throw new ResultsFormatError(source, 'Platinum summary JSON contains no contests');
    }
    return {
      platform: 'platinum',
      electionName,
      electionDate,
      jurisdiction,
      statusText,
      isOfficial,
      tallies: parseContestListJson(source, contestsRaw, { electionName, jurisdiction }),
    };
  }

  const parsed = parseHtmlSummaryTables(source, text, opts.jurisdiction ?? null);
  if (requireOfficial && !parsed.isOfficial) {
    throw new ResultsFormatError(
      source,
      `Platinum summary HTML rejected: status (${parsed.statusText ?? 'missing'}) is not official`,
    );
  }
  if (parsed.tallies.length === 0) {
    throw new ResultsFormatError(source, 'Platinum summary HTML contains no contest tables');
  }
  return {
    platform: 'platinum',
    ...parsed,
  };
}
