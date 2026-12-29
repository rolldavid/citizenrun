// St. Charles County, Missouri vote-based election summary XML parser.
// Reads SmartResults summary XML (`livevoterturnout.com/ENR/stcharlesmoenr/<n>/summary_<n>.xml`).
//
// In St. Charles County summary XML exports, `ContestantWinner` is always `"N"` on every row;
// this parser strictly ignores `ContestantWinner` and derives winners solely from vote totals:
// - Groups candidate rows by `RaceID` (falling back to nested `<Contest>` / `<Race>` blocks).
// - Drops `WRITE-IN` rows (and any candidate/contest carrying personal contact data).
// - Requires strictly positive votes (`> 0`) and a clear plurality / top-N boundary with zero ties
//   at the seat cutoff.
import { createHash } from 'node:crypto';
import { looksPersonal } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import { parseXml } from '../../lib/xml.ts';
import { fetchBody } from '../state-local-rosters/types.ts';
import {
  ContestAccumulator,
  cleanCell,
  countCell,
  prepareXmlPayload,
  sortTallies,
} from './read.ts';
import { parseSmartResultsXml } from './smartresults.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally } from './types.ts';

export const SOURCE_IDS = ['mo-st-charles-results'] as const;
const SOURCE_NAME = SOURCE_IDS[0];

export const MO_LIVE_VOTER_TURNOUT_BASE_URL = 'https://www.livevoterturnout.com/ENR';
export const MO_ST_CHARLES_BASE_URL = 'https://www.livevoterturnout.com/ENR/stcharlesmoenr';
export const MO_ST_CHARLES_AUG_2026_URL =
  'https://www.livevoterturnout.com/ENR/stcharlesmoenr/32/summary_32.xml';

export type MoLiveVoterTurnoutTenant = 'stcharlesmoenr' | 'jeffersonmoenr' | 'franklinmoenr';

export const MO_LIVE_VOTER_TURNOUT_COUNTIES: Readonly<Record<MoLiveVoterTurnoutTenant, string>> =
  Object.freeze({
    stcharlesmoenr: 'St. Charles County',
    jeffersonmoenr: 'Jefferson County',
    franklinmoenr: 'Franklin County',
  });

/** Builds `https://www.livevoterturnout.com/ENR/<tenant>/<n>/summary_<n>.xml`. */
export function liveVoterTurnoutSummaryUrl(
  tenant: MoLiveVoterTurnoutTenant,
  electionNumber: number,
): string {
  if (!Number.isInteger(electionNumber) || electionNumber <= 0) {
    throw new ResultsFormatError(
      SOURCE_NAME,
      'Missouri LiveVoterTurnout election number must be a positive integer',
    );
  }
  return `${MO_LIVE_VOTER_TURNOUT_BASE_URL}/${tenant}/${String(electionNumber)}/summary_${String(electionNumber)}.xml`;
}

const MAX_XML_BYTES = 10_000_000;

/** Builds `https://www.livevoterturnout.com/ENR/stcharlesmoenr/<n>/summary_<n>.xml`. */
export function stCharlesSummaryUrl(electionNumber: number): string {
  if (!Number.isInteger(electionNumber) || electionNumber <= 0) {
    throw new ResultsFormatError(
      SOURCE_NAME,
      'St. Charles election number must be a positive integer',
    );
  }
  return liveVoterTurnoutSummaryUrl('stcharlesmoenr', electionNumber);
}

export type StCharlesWinner = {
  readonly raceId: string | null;
  readonly contestName: string;
  readonly partyText: string | null;
  readonly seats: number;
  readonly winnerName: string;
  readonly votes: number;
  readonly margin: number | null;
};

export type StCharlesParseResult = {
  readonly electionName: string | null;
  readonly electionDate: string | null;
  readonly generatedDate: string | null;
  readonly isElectionNight: boolean;
  readonly jurisdiction: string;
  readonly contentHash: string;
  readonly tallies: readonly ContestTally[];
  readonly winners: readonly StCharlesWinner[];
  readonly droppedWriteIns: number;
  readonly droppedContact: number;
  readonly tiedContests: readonly string[];
  readonly zeroVoteContests: readonly string[];
};

export type StCharlesLoadResult =
  | {
      readonly kind: 'ok';
      readonly result: StCharlesParseResult;
      readonly changed: boolean;
      readonly preservedLastGood: false;
    }
  | {
      readonly kind: 'preserved_last_good';
      readonly result: StCharlesParseResult;
      readonly changed: false;
      readonly preservedLastGood: true;
      readonly reason: string;
    }
  | {
      readonly kind: 'failed';
      readonly result: null;
      readonly changed: false;
      readonly preservedLastGood: false;
      readonly reason: string;
    };

type XmlNode = Record<string, unknown>;

function isXmlNode(value: unknown): value is XmlNode {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asXmlNodes(value: unknown): XmlNode[] {
  if (value === undefined || value === null) return [];
  return (Array.isArray(value) ? (value as unknown[]) : [value]).filter(isXmlNode);
}

function xmlText(value: unknown): string | null {
  if (typeof value === 'string') {
    const cleaned = cleanCell(value);
    return cleaned === '' ? null : cleaned;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (isXmlNode(value) && typeof value['#text'] === 'string') {
    const cleaned = cleanCell(value['#text']);
    return cleaned === '' ? null : cleaned;
  }
  return null;
}

function xmlField(node: XmlNode, names: readonly string[]): string | null {
  const lowered = new Map<string, unknown>();
  for (const [k, v] of Object.entries(node)) {
    lowered.set(k.toLowerCase(), v);
  }
  for (const name of names) {
    const lower = name.toLowerCase();
    const attr = xmlText(lowered.get(`@_${lower}`));
    if (attr !== null) return attr;
    const elem = xmlText(lowered.get(lower));
    if (elem !== null) return elem;
  }
  return null;
}

function isWriteInCandidate(name: string, partyText: string | null): boolean {
  const cleaned = cleanCell(name);
  if (
    /^(?:write[\s-]*ins?|write[\s-]*in\s+(?:votes?|totals?|candidate)|unqualified\s+write[\s-]*in|scattered)$/iu.test(
      cleaned,
    )
  ) {
    return true;
  }
  if (/\(write[\s-]*in\)\s*$/iu.test(cleaned)) return true;
  if (/^write[\s-]*in$/iu.test(cleaned) && (partyText === null || partyText === '')) return true;
  return false;
}

function parseVotes(raw: string | null): number {
  if (raw === null) return 0;
  const cleaned = cleanCell(raw).replaceAll(',', '');
  return countCell(SOURCE_NAME, cleaned) ?? 0;
}

function parseSeats(raw: string | null): number {
  if (raw === null) return 1;
  const cleaned = cleanCell(raw);
  if (!/^\d{1,3}$/u.test(cleaned)) return 1;
  const parsed = Number(cleaned);
  return parsed > 0 ? parsed : 1;
}

function collectFlatRows(root: XmlNode): XmlNode[] {
  const candidates: XmlNode[] = [];
  const visit = (node: XmlNode) => {
    const hasRace =
      xmlField(node, ['RaceID', 'ContestID']) !== null &&
      xmlField(node, ['TotalVotes', 'Votes', 'VoteCount']) !== null;
    if (hasRace) {
      candidates.push(node);
      return;
    }
    for (const [key, val] of Object.entries(node)) {
      if (key.startsWith('@_') || key.startsWith('?')) continue;
      for (const child of asXmlNodes(val)) {
        visit(child);
      }
    }
  };
  visit(root);
  return candidates;
}

/**
 * Computes deterministic winners strictly from candidate vote totals:
 * - Never consults `ContestantWinner` (always `N` in St. Charles exports).
 * - Excludes write-in lines and zero-vote candidates.
 * - Requires clear plurality / top-N separation above any tie at the cutoff and requires winners
 *   to outvote aggregated write-in totals.
 */
export function deriveStCharlesVoteWinners(
  tallies: readonly ContestTally[],
  raceIdsByContest?: ReadonlyMap<string, string>,
): {
  readonly winners: readonly StCharlesWinner[];
  readonly tiedContests: readonly string[];
  readonly zeroVoteContests: readonly string[];
} {
  const winners: StCharlesWinner[] = [];
  const tiedContests: string[] = [];
  const zeroVoteContests: string[] = [];

  for (const tally of tallies) {
    const seats = tally.magnitude !== null && tally.magnitude > 0 ? tally.magnitude : 1;
    const eligible = tally.candidates
      .filter((c) => !c.writeIn && c.votes > 0 && !looksPersonal(c.name))
      .sort((a, b) => b.votes - a.votes || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

    if (eligible.length === 0) {
      zeroVoteContests.push(tally.contestName);
      continue;
    }

    let selected = eligible.slice(0, seats);
    if (eligible.length > seats) {
      const cutoff = eligible[seats - 1];
      const runnerUp = eligible[seats];
      if (cutoff !== undefined && runnerUp !== undefined && cutoff.votes === runnerUp.votes) {
        tiedContests.push(tally.contestName);
        selected = eligible.filter((c) => c.votes > runnerUp.votes);
      }
    }

    const runnerUpAfterCutoff = eligible[seats];
    const raceId = raceIdsByContest?.get(tally.contestName) ?? null;

    for (const candidate of selected) {
      // Do not seat a winner when unresolved aggregate write-ins equal or exceed their vote count.
      if (tally.writeInTotal > 0 && candidate.votes <= tally.writeInTotal) {
        continue;
      }
      const margin =
        runnerUpAfterCutoff !== undefined ? candidate.votes - runnerUpAfterCutoff.votes : null;
      winners.push({
        raceId,
        contestName: tally.contestName,
        partyText: candidate.partyText ?? tally.partyText,
        seats,
        winnerName: candidate.name,
        votes: candidate.votes,
        margin,
      });
    }
  }

  return { winners, tiedContests, zeroVoteContests };
}

/**
 * Parses a St. Charles County SmartResults `summary_<n>.xml` payload, supporting both flat
 * `RaceID`-keyed row XML and nested `<Contests>/<Contest>` SmartResults XML. Always ignores
 * `ContestantWinner` and computes winners strictly from certified vote totals.
 */
export function parseStCharlesSummaryXml(
  raw: Uint8Array | string,
  opts: { readonly electionDate?: string | null; readonly jurisdiction?: string } = {},
): StCharlesParseResult {
  const jurisdiction = opts.jurisdiction ?? 'St. Charles County';
  const xmlText = prepareXmlPayload(SOURCE_NAME, raw);
  let parsed: unknown;
  try {
    parsed = parseXml(xmlText);
  } catch {
    throw new ResultsFormatError(SOURCE_NAME, `${jurisdiction} XML could not be parsed`);
  }
  if (!isXmlNode(parsed)) {
    throw new ResultsFormatError(SOURCE_NAME, `${jurisdiction} XML root is missing`);
  }

  const rootEntry = Object.entries(parsed).find(
    ([key, val]) => !key.startsWith('?') && isXmlNode(val),
  );
  if (rootEntry === undefined || !isXmlNode(rootEntry[1])) {
    throw new ResultsFormatError(SOURCE_NAME, `${jurisdiction} XML root element is missing`);
  }
  const root = rootEntry[1];

  const flatRows = collectFlatRows(root);
  let electionName = xmlField(root, ['ElectionName', 'ElectionTitle', 'Title']);
  let electionDate = xmlField(root, ['ElectionDate', 'Date']) ?? opts.electionDate ?? null;
  const generatedDate = xmlField(root, ['GeneratedDate', 'LastUpdated', 'RunDate']);
  let droppedWriteIns = 0;
  let droppedContact = 0;

  let tallies: readonly ContestTally[];
  const raceIdsByContest = new Map<string, string>();

  if (flatRows.length > 0) {
    const byRace = new Map<string, ContestAccumulator>();

    for (const row of flatRows) {
      const raceId = xmlField(row, ['RaceID', 'ContestID']);
      const contestName = xmlField(row, [
        'RaceName',
        'ContestName',
        'OfficeName',
        'Office',
        'Contest',
      ]);
      const candidateName = xmlField(row, [
        'ContestantName',
        'CandidateName',
        'ChoiceName',
        'Name',
      ]);
      if (raceId === null || contestName === null || candidateName === null) continue;

      if (electionName === null) {
        electionName = xmlField(row, ['ElectionName', 'ElectionTitle']);
      }
      if (electionDate === null) {
        electionDate = xmlField(row, ['ElectionDate', 'Date']);
      }

      if (looksPersonal(contestName) || looksPersonal(candidateName)) {
        droppedContact += 1;
        continue;
      }

      const partyText = xmlField(row, ['Party', 'PartyName', 'PartyCode', 'ContestantParty']);
      const votes = parseVotes(xmlField(row, ['TotalVotes', 'Votes', 'VoteCount']));
      const magnitude = parseSeats(
        xmlField(row, ['VoteFor', 'NumPositions', 'Seats', 'NumberToElect']),
      );

      // Explicitly ignore ContestantWinner (always "N" in LiveVoterTurnout summary XML).
      const acc =
        byRace.get(raceId) ??
        new ContestAccumulator(contestName, {
          districtText: null,
          partyText: null,
          electionLabel: electionName,
        });
      byRace.set(raceId, acc);
      raceIdsByContest.set(contestName, raceId);

      if (isWriteInCandidate(candidateName, partyText)) {
        droppedWriteIns += 1;
        acc.add({
          choice: 'Write-In',
          namedWriteIn: null,
          partyText: null,
          votes,
          place: jurisdiction,
          magnitude,
        });
        continue;
      }

      acc.add({
        choice: candidateName,
        namedWriteIn: null,
        partyText,
        votes,
        place: jurisdiction,
        magnitude,
      });
    }

    tallies = sortTallies(
      [...byRace.values()]
        .filter((acc) => acc.candidates.size > 0 || acc.writeInTotal > 0)
        .map((acc) => acc.tally(SOURCE_NAME)),
    );
  } else {
    const nested = parseSmartResultsXml(xmlText, { jurisdiction });
    electionName = nested.electionName;
    electionDate = nested.electionDate ?? electionDate;
    const sanitizedTallies: ContestTally[] = [];
    for (const tally of nested.tallies) {
      if (looksPersonal(tally.contestName)) {
        droppedContact += 1;
        continue;
      }
      const cleanCandidates = tally.candidates.filter((c) => {
        if (looksPersonal(c.name)) {
          droppedContact += 1;
          return false;
        }
        if (c.writeIn || isWriteInCandidate(c.name, c.partyText)) {
          droppedWriteIns += 1;
          return false;
        }
        return true;
      });
      sanitizedTallies.push({
        ...tally,
        jurisdictionText: tally.jurisdictionText ?? jurisdiction,
        candidates: cleanCandidates,
      });
    }
    tallies = sanitizedTallies;
  }

  if (tallies.length === 0) {
    throw new ResultsFormatError(SOURCE_NAME, `${jurisdiction} XML contains no readable contests`);
  }

  const { winners, tiedContests, zeroVoteContests } = deriveStCharlesVoteWinners(
    tallies,
    raceIdsByContest,
  );

  const generatedDay =
    generatedDate !== null && /^\d{4}-\d{2}-\d{2}/u.test(generatedDate)
      ? generatedDate.slice(0, 10)
      : null;
  const isElectionNight =
    generatedDay !== null &&
    electionDate !== null &&
    /^\d{4}-\d{2}-\d{2}$/u.test(electionDate) &&
    generatedDay <= electionDate;

  const contentHash = createHash('sha256')
    .update(
      JSON.stringify(
        tallies.map((t) => [
          t.contestName,
          t.magnitude,
          t.writeInTotal,
          t.candidates.map((c) => [c.name, c.partyText, c.votes]),
        ]),
      ),
    )
    .digest('hex');

  return {
    electionName,
    electionDate,
    generatedDate,
    isElectionNight,
    jurisdiction,
    contentHash,
    tallies,
    winners,
    droppedWriteIns,
    droppedContact,
    tiedContests,
    zeroVoteContests,
  };
}

/**
 * Parses a Missouri LiveVoterTurnout `summary_<n>.xml` payload for any supported county tenant
 * (`stcharlesmoenr`, `jeffersonmoenr`, `franklinmoenr`).
 */
export function parseMoLiveVoterTurnoutXml(
  raw: Uint8Array | string,
  opts: { readonly county: string; readonly electionDate?: string | null },
): StCharlesParseResult {
  return parseStCharlesSummaryXml(raw, {
    jurisdiction: opts.county,
    ...(opts.electionDate !== undefined ? { electionDate: opts.electionDate } : {}),
  });
}

/**
 * Fetches and parses a St. Charles County summary XML file with SHA-256 change detection,
 * preserving the last-good parsed result whenever fetch or XML parsing fails.
 */
export async function readStCharlesSummary(
  ctx: RunContext,
  opts: {
    readonly url?: string;
    readonly electionDate?: string | null;
    readonly previous?: StCharlesParseResult | null;
  } = {},
): Promise<StCharlesLoadResult> {
  const url = opts.url ?? MO_ST_CHARLES_AUG_2026_URL;
  const previous = opts.previous ?? null;

  const preserve = (reason: string): StCharlesLoadResult =>
    previous !== null
      ? {
          kind: 'preserved_last_good',
          result: previous,
          changed: false,
          preservedLastGood: true,
          reason,
        }
      : {
          kind: 'failed',
          result: null,
          changed: false,
          preservedLastGood: false,
          reason,
        };

  const fetched = await fetchBody(ctx, url, {
    class: 'adapter',
    maxBytes: MAX_XML_BYTES,
    state: 'MO',
  });
  if (fetched.kind !== 'ok') {
    return preserve(`fetch_${fetched.kind}`);
  }

  try {
    const parsed = parseStCharlesSummaryXml(
      fetched.bytes,
      opts.electionDate === undefined ? {} : { electionDate: opts.electionDate },
    );
    return {
      kind: 'ok',
      result: parsed,
      changed: previous === null || previous.contentHash !== parsed.contentHash,
      preservedLastGood: false,
    };
  } catch (err) {
    const reason = err instanceof ResultsFormatError ? err.message : 'parse_error';
    return preserve(reason);
  }
}
