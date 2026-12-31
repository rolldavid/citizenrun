// SmartResults (`livevoterturnout.com`) election summary XML & CSV parsers.
//
// Parses county and regional election summary files (`summary_<n>.xml` and `summary_<n>.csv`)
// published by SmartResults hosts across MO, KS, ID, PA, and county portals into `ContestTally`
// records, preserving `NumPositions` / `VoteFor`, `GeneratedDate`, named & aggregate write-ins,
// and strict official/certified status detection.
import { parse as parseCsv } from 'csv-parse/sync';
import { parseXml } from '../../lib/xml.ts';
import {
  ContestAccumulator,
  cleanCell,
  countCell,
  decodeText,
  prepareXmlPayload,
  sortTallies,
  stripBom,
} from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally } from './types.ts';

export const SOURCE_IDS = ['smartresults'] as const;

const SOURCE_NAME = 'smartresults';

export const SMART_RESULTS_HOST = 'livevoterturnout.com';
export const OH_LIVE_RESULTS_HOST = 'liveresults.boe.ohio.gov';

export type SmartResultsParseOptions = {
  /** Fallback county/jurisdiction label when the export omits one. */
  readonly jurisdiction?: string | null;
  /** When true, rejects any payload that is not explicitly marked Official/Certified. */
  readonly requireOfficial?: boolean;
};

export type SmartResultsParseResult = {
  readonly format: 'xml' | 'csv';
  readonly electionName: string | null;
  readonly electionDate: string | null;
  readonly generatedDate: string | null;
  readonly jurisdiction: string | null;
  readonly statusText: string | null;
  readonly isOfficial: boolean;
  readonly tallies: readonly ContestTally[];
};

const SUMMARY_PATH = /\/summary(?:_\d+)?\.(?:xml|csv)$/iu;
const NAMED_WRITE_IN = /^(.+?)\s*\(Write[\s-]*In\)\*?$/iu;
const CANDIDATE_PARTY_SUFFIX =
  /^(?<name>.+?)\s*\((?<party>DEM|REP|LIB|IND|GRN|NP|NON|D|R|I|L|G|Democratic|Republican|Libertarian|Independent|Nonpartisan)\)\*?$/iu;
const CONTEST_PARTY_SUFFIX =
  /(?:\s-\s(Democratic|Republican|Libertarian|Green|Constitution|Nonpartisan|DEM|Dem|REP|Rep|LIB|Lib)|\s\((Democratic|Republican|Libertarian|Green|Constitution|DEM|Dem|REP|Rep|LIB|Lib)\))$/u;
const VOTE_FOR_IN_TITLE = /\(\s*Vote\s+For\s*:?\s*(\d{1,3})\s*\)/iu;

/** True when a URL points to a `livevoterturnout.com` or `liveresults.boe.ohio.gov` host. */
export function isSmartResultsHost(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return (
      host === SMART_RESULTS_HOST ||
      host.endsWith(`.${SMART_RESULTS_HOST}`) ||
      host === OH_LIVE_RESULTS_HOST
    );
  } catch {
    return false;
  }
}

/** True when a URL targets a SmartResults `summary_<n>.xml` or `.csv` export. */
export function isSmartResultsSummaryUrl(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    return SUMMARY_PATH.test(url.pathname);
  } catch {
    return false;
  }
}

/** Constructs `<baseUrl>/summary_<n>.<ext>` cleanly. */
export function smartResultsSummaryUrl(
  baseUrl: string,
  summaryNumber: number,
  ext: 'xml' | 'csv' = 'xml',
): string {
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  return new URL(`summary_${String(summaryNumber)}.${ext}`, normalizedBase).toString();
}

/**
 * Strictly determines whether a SmartResults status/official marker declares certified or
 * official results. Any mention of `unofficial`, `preliminary`, `partial`, or `test` returns
 * false even if the word `official` also appears.
 */
export function isSmartResultsOfficialStatus(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value !== 'string') return false;
  const trimmed = cleanCell(value);
  if (trimmed === '') return false;
  if (/^(?:true|yes|y|1|t)$/iu.test(trimmed)) return true;
  if (/^(?:false|no|n|0|f)$/iu.test(trimmed)) return false;
  if (/\b(?:unofficial|preliminary|partial|incomplete|test|sample|draft)\b/iu.test(trimmed)) {
    return false;
  }
  return /\b(?:official|certified|canvass(?:ed)?)\b/iu.test(trimmed);
}

// --- XML helpers --------------------------------------------------------------------------------

type XmlNode = Record<string, unknown>;

function isXmlNode(value: unknown): value is XmlNode {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function xmlNodes(value: unknown): XmlNode[] {
  if (value === undefined || value === null) return [];
  const arr = Array.isArray(value) ? (value as unknown[]) : [value];
  return arr.filter(isXmlNode);
}

function xmlString(value: unknown): string | null {
  if (typeof value === 'string') {
    const cleaned = cleanCell(value);
    return cleaned === '' ? null : cleaned;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (isXmlNode(value) && typeof value['#text'] === 'string') {
    const cleaned = cleanCell(value['#text']);
    return cleaned === '' ? null : cleaned;
  }
  return null;
}

function xmlField(node: XmlNode, names: readonly string[]): string | null {
  const lowered = new Map<string, unknown>();
  for (const [key, val] of Object.entries(node)) {
    lowered.set(key.toLowerCase(), val);
  }
  for (const name of names) {
    const lower = name.toLowerCase();
    const fromAttr = lowered.get(`@_${lower}`);
    const attrText = xmlString(fromAttr);
    if (attrText !== null) return attrText;
    const fromElem = lowered.get(lower);
    const elemText = xmlString(fromElem);
    if (elemText !== null) return elemText;
  }
  return null;
}

function xmlChildren(
  node: XmlNode,
  wrapperNames: readonly string[],
  itemNames: readonly string[],
): XmlNode[] {
  const lowered = new Map<string, unknown>();
  for (const [key, val] of Object.entries(node)) {
    lowered.set(key.toLowerCase(), val);
  }
  const found: XmlNode[] = [];
  for (const wrapper of wrapperNames) {
    const container = lowered.get(wrapper.toLowerCase());
    for (const childNode of xmlNodes(container)) {
      for (const item of itemNames) {
        const inner = Object.entries(childNode).find(
          ([k]) => k.toLowerCase() === item.toLowerCase(),
        );
        if (inner !== undefined) {
          found.push(...xmlNodes(inner[1]));
        }
      }
    }
  }
  if (found.length > 0) return found;
  for (const item of itemNames) {
    const direct = lowered.get(item.toLowerCase());
    if (direct !== undefined) {
      found.push(...xmlNodes(direct));
    }
  }
  return found;
}

function parsePositiveMagnitude(value: string | null): number | null {
  if (value === null) return null;
  const cleaned = cleanCell(value);
  if (cleaned === '') return null;
  if (!/^\d{1,3}$/u.test(cleaned)) {
    throw new ResultsFormatError(SOURCE_NAME, `invalid NumPositions/VoteFor count: ${cleaned}`);
  }
  const num = Number(cleaned);
  return num > 0 ? num : null;
}

function parseVoteCount(value: string | null): number {
  if (value === null) return 0;
  const normalized = cleanCell(value).replace(/,/gu, '');
  const count = countCell(SOURCE_NAME, normalized);
  return count ?? 0;
}

function parseBooleanFlag(value: string | null): boolean {
  if (value === null) return false;
  return /^(?:true|yes|y|1|t)$/iu.test(cleanCell(value));
}

function extractContestPartyAndMagnitude(
  rawTitle: string,
  explicitParty: string | null,
  explicitMag: number | null,
): {
  readonly contestName: string;
  readonly partyText: string | null;
  readonly magnitude: number | null;
} {
  let contestName = cleanCell(rawTitle);
  let magnitude = explicitMag;
  const voteForMatch = VOTE_FOR_IN_TITLE.exec(contestName);
  if (voteForMatch?.[1] !== undefined) {
    if (magnitude === null) {
      magnitude = parsePositiveMagnitude(voteForMatch[1]);
    }
    contestName = cleanCell(contestName.replace(VOTE_FOR_IN_TITLE, ''));
  }

  let partyText = explicitParty;
  if (partyText === null) {
    const partyMatch = CONTEST_PARTY_SUFFIX.exec(contestName);
    const captured = partyMatch?.[1] ?? partyMatch?.[2];
    if (captured !== undefined) {
      partyText = cleanCell(captured);
    }
  }
  return { contestName, partyText, magnitude };
}

function candidateVotesFromXml(node: XmlNode): number {
  const direct = xmlField(node, ['TotalVotes', 'Votes', 'VoteCount', 'Total', 'Count']);
  if (direct !== null) {
    return parseVoteCount(direct);
  }
  // Sum breakdown vote-type elements only when no aggregate TotalVotes/Votes exists.
  let sum = 0;
  let foundBreakdown = false;
  for (const key of ['Absentee', 'EarlyVoting', 'Early', 'ElectionDay', 'Mail', 'Provisional']) {
    const val = xmlField(node, [key]);
    if (val !== null) {
      sum += parseVoteCount(val);
      foundBreakdown = true;
    }
  }
  if (foundBreakdown) return sum;

  const voteTypes = xmlChildren(node, ['VoteTypes'], ['VoteType']);
  for (const vt of voteTypes) {
    const vtVotes = xmlField(vt, ['Votes', 'TotalVotes', 'Count']);
    if (vtVotes !== null) {
      sum += parseVoteCount(vtVotes);
    }
  }
  return sum;
}

/**
 * Parses a SmartResults `summary_<n>.xml` payload into `ContestTally` records plus election
 * metadata (`GeneratedDate`, `isOfficial`, `electionName`, `electionDate`, `jurisdiction`).
 */
export function parseSmartResultsXml(
  raw: Uint8Array | string,
  opts: SmartResultsParseOptions = {},
): SmartResultsParseResult {
  const xmlText = prepareXmlPayload(SOURCE_NAME, raw);
  let parsed: unknown;
  try {
    parsed = parseXml(xmlText);
  } catch {
    throw new ResultsFormatError(SOURCE_NAME, 'SmartResults XML could not be parsed');
  }
  if (!isXmlNode(parsed)) {
    throw new ResultsFormatError(SOURCE_NAME, 'SmartResults XML root is missing');
  }

  const rootEntry = Object.entries(parsed).find(
    ([key, val]) => !key.startsWith('?') && isXmlNode(val),
  );
  if (rootEntry === undefined || !isXmlNode(rootEntry[1])) {
    throw new ResultsFormatError(SOURCE_NAME, 'SmartResults XML root element is missing');
  }
  const root = rootEntry[1];
  const electionNode = xmlNodes(root['Election'])[0] ?? root;

  const electionName =
    xmlField(root, ['ElectionName', 'Name', 'Title']) ??
    xmlField(electionNode, ['ElectionName', 'Name', 'Title']);
  const electionDate =
    xmlField(root, ['ElectionDate', 'Date']) ?? xmlField(electionNode, ['ElectionDate', 'Date']);
  const generatedDate =
    xmlField(root, ['GeneratedDate', 'Timestamp', 'LastUpdated', 'RunDate']) ??
    xmlField(electionNode, ['GeneratedDate', 'Timestamp', 'LastUpdated']);
  const jurisdiction =
    xmlField(root, ['CountyName', 'County', 'Jurisdiction', 'Region', 'Locality']) ??
    xmlField(electionNode, ['CountyName', 'County', 'Jurisdiction', 'Region']) ??
    opts.jurisdiction ??
    null;

  const officialAttr =
    xmlField(root, ['IsOfficial', 'Official', 'Certified']) ??
    xmlField(electionNode, ['IsOfficial', 'Official', 'Certified']);
  const statusText =
    xmlField(root, ['ResultsStatus', 'Status', 'ElectionStatus', 'CertificationStatus']) ??
    xmlField(electionNode, ['ResultsStatus', 'Status', 'ElectionStatus']) ??
    officialAttr;

  const isOfficial =
    (officialAttr !== null && isSmartResultsOfficialStatus(officialAttr)) ||
    (statusText !== null && isSmartResultsOfficialStatus(statusText));

  if (opts.requireOfficial === true && !isOfficial) {
    throw new ResultsFormatError(
      SOURCE_NAME,
      `SmartResults XML rejected: status (${statusText ?? 'missing'}) is not official`,
    );
  }

  const contestNodes = xmlChildren(root, ['Contests', 'Races'], ['Contest', 'Race']);
  const tableNodes =
    contestNodes.length === 0 ? xmlChildren(root, ['Tables', 'NewDataSet'], ['Table']) : [];
  if (contestNodes.length === 0 && tableNodes.length === 0) {
    throw new ResultsFormatError(
      SOURCE_NAME,
      'SmartResults XML contains no Contest or Table elements',
    );
  }

  const accumulators = new Map<string, ContestAccumulator>();
  let rowGeneratedDate = generatedDate;
  let rowJurisdiction = jurisdiction;

  if (tableNodes.length > 0) {
    for (const row of tableNodes) {
      if (
        parseBooleanFlag(xmlField(row, ['ContestWithdrawn'])) ||
        parseBooleanFlag(xmlField(row, ['ContestantWithdrawn']))
      ) {
        continue;
      }
      rowGeneratedDate ??= xmlField(row, ['GeneratedDate', 'Timestamp', 'LastUpdated', 'RunDate']);
      const rawName = xmlField(row, ['RaceName', 'ContestName', 'Name', 'Title']);
      const rawChoice = xmlField(row, [
        'ContestantName',
        'CandidateName',
        'ChoiceName',
        'Candidate',
        'Choice',
      ]);
      if (rawName === null || rawChoice === null) continue;

      const raceId = xmlField(row, ['RaceID', 'ContestID']);
      const explicitMag = parsePositiveMagnitude(
        xmlField(row, ['NumPositions', 'VoteFor', 'Seats', 'NumToElect', 'NumberToElect']),
      );
      const explicitParty = xmlField(row, ['ContestParty', 'RaceParty']);
      const districtText = xmlField(row, ['District', 'DistrictName']);
      const contestPlace =
        xmlField(row, ['CountyName', 'County', 'Jurisdiction', 'JurisdictionName']) ??
        rowJurisdiction;
      rowJurisdiction ??= contestPlace;

      const { contestName, partyText, magnitude } = extractContestPartyAndMagnitude(
        rawName,
        explicitParty,
        explicitMag,
      );

      let choiceClean = cleanCell(rawChoice).replace(/\*+$/u, '').trim();
      let party = xmlField(row, ['Party', 'PartyCode', 'PartyName', 'CandidateParty']);
      const partySuffix = CANDIDATE_PARTY_SUFFIX.exec(choiceClean);
      if (partySuffix?.groups?.['name'] !== undefined) {
        choiceClean = cleanCell(partySuffix.groups['name']);
        party ??= cleanCell(partySuffix.groups['party'] ?? '');
      }

      const votes = candidateVotesFromXml(row);
      const writeInFlag = parseBooleanFlag(
        xmlField(row, ['ContestantWriteIn', 'IsWriteIn', 'WriteIn']),
      );
      const namedWiMatch = NAMED_WRITE_IN.exec(choiceClean);
      const isAggregateWi =
        /^(?:write[\s-]*ins?|write[\s-]*in\s+(?:votes?|totals?)|unqualified\s+write[\s-]*in|unresolved\s+write[\s-]*in|scattered)$/iu.test(
          choiceClean,
        );
      const namedWriteIn =
        namedWiMatch?.[1] !== undefined
          ? cleanCell(namedWiMatch[1])
          : writeInFlag && !isAggregateWi
            ? choiceClean
            : null;

      const accKey =
        raceId !== null && raceId !== ''
          ? `race:${raceId}\0${contestName}`
          : `${contestName}\0${partyText ?? ''}\0${districtText ?? ''}`;
      const acc =
        accumulators.get(accKey) ??
        new ContestAccumulator(contestName, {
          districtText,
          partyText,
          electionLabel: electionName,
        });
      accumulators.set(accKey, acc);

      acc.add({
        choice: isAggregateWi ? 'Write-In' : choiceClean,
        namedWriteIn,
        partyText: party === '' ? null : party,
        votes,
        place: contestPlace,
        magnitude,
      });
    }
  }

  for (const contest of contestNodes) {
    const rawName = xmlField(contest, ['Name', 'Title', 'ContestName', 'Text', 'RaceName']);
    if (rawName === null) continue;

    const explicitMag = parsePositiveMagnitude(
      xmlField(contest, ['NumPositions', 'VoteFor', 'Seats', 'NumToElect', 'NumberToElect']),
    );
    const explicitParty = xmlField(contest, ['Party', 'PartyName', 'PartyCode']);
    const districtText = xmlField(contest, ['District', 'DistrictName']);
    const contestPlace =
      xmlField(contest, ['County', 'CountyName', 'Jurisdiction']) ?? jurisdiction;

    const { contestName, partyText, magnitude } = extractContestPartyAndMagnitude(
      rawName,
      explicitParty,
      explicitMag,
    );

    const accKey = `${contestName}\0${partyText ?? ''}\0${districtText ?? ''}`;
    const acc =
      accumulators.get(accKey) ??
      new ContestAccumulator(contestName, {
        districtText,
        partyText,
        electionLabel: electionName,
      });
    accumulators.set(accKey, acc);

    const candidateNodes = xmlChildren(contest, ['Candidates', 'Choices'], ['Candidate', 'Choice']);
    for (const candidate of candidateNodes) {
      const choiceRaw = xmlField(candidate, ['Name', 'CandidateName', 'Text', 'ChoiceName']);
      if (choiceRaw === null) continue;
      const party = xmlField(candidate, ['Party', 'PartyName', 'PartyCode']);
      const votes = candidateVotesFromXml(candidate);
      const writeInFlag = parseBooleanFlag(xmlField(candidate, ['IsWriteIn', 'WriteIn']));
      const namedWiMatch = NAMED_WRITE_IN.exec(choiceRaw);
      const isAggregateWi =
        /^(?:write[\s-]*ins?|write[\s-]*in\s+(?:votes?|totals?)|unqualified\s+write[\s-]*in|scattered)$/iu.test(
          choiceRaw,
        );
      const namedWriteIn =
        namedWiMatch?.[1] !== undefined
          ? cleanCell(namedWiMatch[1])
          : writeInFlag && !isAggregateWi
            ? choiceRaw
            : null;

      acc.add({
        choice: isAggregateWi ? 'Write-In' : choiceRaw,
        namedWriteIn,
        partyText: party,
        votes,
        place: contestPlace,
        magnitude,
      });
    }
  }

  const tallies = sortTallies(
    [...accumulators.values()]
      .filter((acc) => acc.candidates.size > 0 || acc.writeInTotal > 0)
      .map((acc) => acc.tally(SOURCE_NAME)),
  );

  return {
    format: 'xml',
    electionName,
    electionDate,
    generatedDate: rowGeneratedDate,
    jurisdiction: rowJurisdiction,
    statusText,
    isOfficial,
    tallies,
  };
}

// --- CSV parser ---------------------------------------------------------------------------------

const CSV_REQUIRED_CONTEST_HEADERS = ['contestname', 'contest', 'race', 'office', 'contesttitle'];
const CSV_REQUIRED_CHOICE_HEADERS = ['candidatename', 'candidate', 'choice', 'choicename', 'name'];
const CSV_REQUIRED_VOTES_HEADERS = ['totalvotes', 'votes', 'total', 'votecount', 'ballots'];

function normHeader(header: string): string {
  return header
    .replace(/^\uFEFF/u, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '');
}

function getCsvField(
  row: Readonly<Record<string, string>>,
  candidates: readonly string[],
): string | null {
  const map = new Map<string, string>();
  for (const [key, val] of Object.entries(row)) {
    map.set(normHeader(key), val);
  }
  for (const candidate of candidates) {
    const val = map.get(candidate);
    if (val !== undefined) {
      const cleaned = cleanCell(val);
      return cleaned === '' ? null : cleaned;
    }
  }
  return null;
}

/**
 * Parses a SmartResults summary CSV (`summary_<n>.csv` or `summary.csv`) into `ContestTally`
 * records plus election metadata (`GeneratedDate`, `isOfficial`, `electionName`, `jurisdiction`).
 */
export function parseSmartResultsCsv(
  raw: Uint8Array | string,
  opts: SmartResultsParseOptions = {},
): SmartResultsParseResult {
  const text = (typeof raw === 'string' ? stripBom(raw) : decodeText(raw)).trim();
  if (text === '') {
    throw new ResultsFormatError(SOURCE_NAME, 'SmartResults CSV is empty');
  }

  const lines = text.split(/\r?\n/u);
  let headerIdx = -1;
  let preambleElectionName: string | null = null;
  let preambleElectionDate: string | null = null;
  let preambleGeneratedDate: string | null = null;
  let preambleStatus: string | null = null;
  let preambleJurisdiction: string | null = null;

  for (let i = 0; i < Math.min(lines.length, 15); i += 1) {
    const line = lines[i] ?? '';
    const cells = line.split(',').map((c) => normHeader(c.replace(/^"|"$/gu, '')));
    const hasContest = cells.some((c) => CSV_REQUIRED_CONTEST_HEADERS.includes(c));
    const hasChoice = cells.some((c) => CSV_REQUIRED_CHOICE_HEADERS.includes(c));
    const hasVotes = cells.some((c) => CSV_REQUIRED_VOTES_HEADERS.includes(c));
    if (hasContest && hasChoice && hasVotes) {
      headerIdx = i;
      break;
    }
    const cleanLine = cleanCell(line);
    const genMatch = /^Generated\s*Date\s*[:=,]\s*(.+)$/iu.exec(cleanLine);
    if (genMatch?.[1] !== undefined) preambleGeneratedDate = cleanCell(genMatch[1]);
    const statusMatch = /^(?:Results?\s*)?Status\s*[:=,]\s*(.+)$/iu.exec(cleanLine);
    if (statusMatch?.[1] !== undefined) preambleStatus = cleanCell(statusMatch[1]);
    else if (/\b(?:official|unofficial|certified)\s+results\b/iu.test(cleanLine)) {
      preambleStatus = cleanLine;
    }
    const electionMatch = /^Election(?:\s+Name)?\s*[:=,]\s*(.+)$/iu.exec(cleanLine);
    if (electionMatch?.[1] !== undefined) preambleElectionName = cleanCell(electionMatch[1]);
    const dateMatch = /^Election\s*Date\s*[:=,]\s*(.+)$/iu.exec(cleanLine);
    if (dateMatch?.[1] !== undefined) preambleElectionDate = cleanCell(dateMatch[1]);
    const countyMatch = /^(?:County|Jurisdiction)\s*[:=,]\s*(.+)$/iu.exec(cleanLine);
    if (countyMatch?.[1] !== undefined) preambleJurisdiction = cleanCell(countyMatch[1]);
  }

  if (headerIdx === -1) {
    throw new ResultsFormatError(
      SOURCE_NAME,
      'SmartResults CSV is missing required Contest/Candidate/Votes columns',
    );
  }

  const csvBody = lines.slice(headerIdx).join('\n');
  let records: Record<string, string>[];
  try {
    records = parseCsv<Record<string, string>>(csvBody, {
      columns: true,
      skip_empty_lines: true,
      trim: true,
      relax_column_count: true,
    });
  } catch {
    throw new ResultsFormatError(SOURCE_NAME, 'SmartResults CSV could not be parsed');
  }

  let electionName = preambleElectionName;
  let electionDate = preambleElectionDate;
  let generatedDate = preambleGeneratedDate;
  let statusText = preambleStatus;
  let jurisdiction = preambleJurisdiction ?? opts.jurisdiction ?? null;
  let officialColFlag: string | null = null;

  const accumulators = new Map<string, ContestAccumulator>();

  for (const row of records) {
    electionName ??= getCsvField(row, ['electionname', 'election']);
    electionDate ??= getCsvField(row, ['electiondate']);
    generatedDate ??= getCsvField(row, ['generateddate', 'timestamp', 'lastupdated']);
    statusText ??= getCsvField(row, ['resultsstatus', 'status', 'electionstatus']);
    officialColFlag ??= getCsvField(row, ['isofficial', 'official', 'certified']);
    const rowJurisdiction =
      getCsvField(row, ['countyname', 'county', 'jurisdiction']) ?? jurisdiction;
    jurisdiction ??= rowJurisdiction;

    const rawContest = getCsvField(row, CSV_REQUIRED_CONTEST_HEADERS);
    const choiceRaw = getCsvField(row, CSV_REQUIRED_CHOICE_HEADERS);
    const votesRaw = getCsvField(row, CSV_REQUIRED_VOTES_HEADERS);
    if (rawContest === null || choiceRaw === null || votesRaw === null) continue;

    const explicitMag = parsePositiveMagnitude(
      getCsvField(row, ['numpositions', 'votefor', 'seats', 'numtoelect']),
    );
    const explicitParty = getCsvField(row, ['contestparty']);
    const districtText = getCsvField(row, ['district', 'districtname']);
    const { contestName, partyText, magnitude } = extractContestPartyAndMagnitude(
      rawContest,
      explicitParty,
      explicitMag,
    );

    const candidateParty = getCsvField(row, ['party', 'partyname', 'partycode', 'candidateparty']);
    const votes = parseVoteCount(votesRaw);
    const writeInFlag = parseBooleanFlag(getCsvField(row, ['iswritein', 'writein']));
    const namedWiMatch = NAMED_WRITE_IN.exec(choiceRaw);
    const isAggregateWi =
      /^(?:write[\s-]*ins?|write[\s-]*in\s+(?:votes?|totals?)|unqualified\s+write[\s-]*in|scattered)$/iu.test(
        choiceRaw,
      );
    const namedWriteIn =
      namedWiMatch?.[1] !== undefined
        ? cleanCell(namedWiMatch[1])
        : writeInFlag && !isAggregateWi
          ? choiceRaw
          : null;

    const accKey = `${contestName}\0${partyText ?? ''}\0${districtText ?? ''}`;
    const acc =
      accumulators.get(accKey) ??
      new ContestAccumulator(contestName, {
        districtText,
        partyText,
        electionLabel: electionName,
      });
    accumulators.set(accKey, acc);

    acc.add({
      choice: isAggregateWi ? 'Write-In' : choiceRaw,
      namedWriteIn,
      partyText: candidateParty,
      votes,
      place: rowJurisdiction,
      magnitude,
    });
  }

  const effectiveStatus = statusText ?? officialColFlag;
  const isOfficial =
    (officialColFlag !== null && isSmartResultsOfficialStatus(officialColFlag)) ||
    (statusText !== null && isSmartResultsOfficialStatus(statusText));

  if (opts.requireOfficial === true && !isOfficial) {
    throw new ResultsFormatError(
      SOURCE_NAME,
      `SmartResults CSV rejected: status (${effectiveStatus ?? 'missing'}) is not official`,
    );
  }

  const tallies = sortTallies(
    [...accumulators.values()]
      .filter((acc) => acc.candidates.size > 0 || acc.writeInTotal > 0)
      .map((acc) => acc.tally(SOURCE_NAME)),
  );

  return {
    format: 'csv',
    electionName,
    electionDate,
    generatedDate,
    jurisdiction,
    statusText: effectiveStatus,
    isOfficial,
    tallies,
  };
}

/** Auto-detects SmartResults XML vs CSV and parses into `SmartResultsParseResult`. */
export function parseSmartResults(
  raw: Uint8Array | string,
  opts: SmartResultsParseOptions = {},
): SmartResultsParseResult {
  const preview = (typeof raw === 'string' ? stripBom(raw) : decodeText(raw)).trimStart();
  if (preview.startsWith('<')) {
    return parseSmartResultsXml(raw, opts);
  }
  return parseSmartResultsCsv(raw, opts);
}
