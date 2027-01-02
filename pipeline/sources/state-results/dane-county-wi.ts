// Dane County, Wisconsin official election results API reader (`wi-dane-county-results`).
//
// Reads Dane County Clerk's open JSON service (`https://api.danecounty.gov/api/v1/elections/list`
// and `https://api.danecounty.gov/api/v1/elections/electionresults/<id>`) covering county, city,
// village, town, school district, and municipal court contests from 2018 onward. Certification is
// claimed only when the election payload explicitly reports an Official Canvass / Finalized state;
// referenda and ballot questions are excluded.
import type { RunContext } from '../../lib/runner.ts';
import {
  ContestAccumulator,
  cleanCanvassContestTitle,
  cleanCell,
  countCell,
  fetchPage,
  parseJsonPayload,
  parseSeatCountFromTitle,
  sortTallies,
} from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

const SOURCE_ID = 'wi-dane-results' as const;
export const SOURCE_IDS = [SOURCE_ID] as const;

export const DANE_API_HOST = 'https://api.danecounty.gov';
export const DANE_ELECTIONS_LIST_URL = `${DANE_API_HOST}/api/v1/elections/list`;
const HISTORY_FROM = '2018-01-01';
const COUNTY_NAME = 'Dane County';

export type DaneElection = {
  readonly id: string;
  readonly date: string;
  readonly name: string;
  readonly official: boolean;
  readonly finalizedDate: string | null;
};

export type DaneTurnoutSummary = {
  readonly ballotsCast: number | null;
  readonly registeredVoters: number | null;
};

export type DaneParsedResults = {
  readonly tallies: readonly ContestTally[];
  readonly turnout: DaneTurnoutSummary;
  readonly official: boolean;
  readonly electionLabel: string | null;
};

const QUESTION_CHOICE_RE = /^(?:yes|no|for|against|approve|reject)$/iu;
const QUESTION_TITLE_RE =
  /\b(?:referendum|question|advisory|ballot\s+measure|constitutional\s+amendment|school\s+referendum)\b/iu;
const TURNOUT_RACE_RE = /\b(?:ballots?\s+cast|voter\s+turnout|registered\s+voters|statistics)\b/iu;
const OFFICIAL_LABEL_RE = /\bofficial(?:\s+canvass|\s+results)?\b/iu;
const UNOFFICIAL_LABEL_RE = /\b(?:unofficial|preliminary|election\s+night)\b/iu;
const WRITEIN_NAME_RE = /^(?:scattering|write[- ]?ins?)$/iu;

/** Builds the Dane County election results JSON URL for an election ID. */
export function daneElectionResultsUrl(electionId: string): string {
  return `${DANE_API_HOST}/api/v1/elections/electionresults/${encodeURIComponent(electionId)}`;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function stringField(record: Record<string, unknown>, keys: readonly string[]): string {
  for (const key of keys) {
    const val = record[key];
    if (typeof val === 'string' && val.trim() !== '') return cleanCell(val);
    if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  }
  return '';
}

function boolField(record: Record<string, unknown>, keys: readonly string[]): boolean | null {
  for (const key of keys) {
    const val = record[key];
    if (typeof val === 'boolean') return val;
    if (typeof val === 'string') {
      const lowered = val.trim().toLowerCase();
      if (lowered === 'true' || lowered === 'yes' || lowered === 'official') return true;
      if (lowered === 'false' || lowered === 'no' || lowered === 'unofficial') return false;
    }
  }
  return null;
}

function normalizeIsoDate(raw: string): string | null {
  const iso = /^(\d{4}-\d{2}-\d{2})/u.exec(raw.trim())?.[1];
  if (iso !== undefined) return iso;
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(raw.trim());
  if (us === null) return null;
  return `${us[3] ?? ''}-${(us[1] ?? '').padStart(2, '0')}-${(us[2] ?? '').padStart(2, '0')}`;
}

function extractOfficialFlag(record: Record<string, unknown>, label: string): boolean {
  const explicit = boolField(record, ['IsOfficial', 'isOfficial', 'Official', 'official']);
  if (explicit === false) return false;
  const statusText = [
    stringField(record, ['CanvassStatus', 'Status', 'status', 'ResultStatus', 'ElectionStatus']),
    label,
  ].join(' ');
  if (UNOFFICIAL_LABEL_RE.test(statusText)) return false;
  if (explicit === true) return true;
  if (OFFICIAL_LABEL_RE.test(statusText)) return true;
  const finalized = stringField(record, ['FinalizedDate', 'finalizedDate', 'CanvassDate']);
  return finalized !== '' && normalizeIsoDate(finalized) !== null;
}

/** Parses Dane County's `/api/v1/elections/list` JSON response. */
export function parseDaneElectionsList(raw: Uint8Array): readonly DaneElection[] {
  const json = parseJsonPayload(SOURCE_ID, raw);
  const items = Array.isArray(json)
    ? json
    : Array.isArray(asRecord(json)?.['Elections'])
      ? (asRecord(json)?.['Elections'] as unknown[])
      : Array.isArray(asRecord(json)?.['elections'])
        ? (asRecord(json)?.['elections'] as unknown[])
        : null;
  if (items === null) {
    throw new ResultsFormatError(SOURCE_ID, 'Dane County election list is not an array');
  }
  const elections: DaneElection[] = [];
  for (const item of items) {
    const rec = asRecord(item);
    if (rec === null) continue;
    const id = stringField(rec, ['ElectionId', 'electionId', 'Id', 'id']);
    const date = normalizeIsoDate(
      stringField(rec, ['ElectionDate', 'electionDate', 'Date', 'date']),
    );
    if (id === '' || date === null) continue;
    const name = stringField(rec, ['ElectionName', 'electionName', 'Name', 'name', 'Description']);
    const finalizedRaw = stringField(rec, ['FinalizedDate', 'finalizedDate', 'CanvassDate']);
    const finalizedDate = finalizedRaw === '' ? null : normalizeIsoDate(finalizedRaw);
    elections.push({
      id,
      date,
      name: name || `Dane County Election ${date}`,
      official: extractOfficialFlag(rec, name),
      finalizedDate,
    });
  }
  return elections;
}

function readVotesNumber(rec: Record<string, unknown>): number | null {
  for (const key of ['Votes', 'votes', 'VoteCount', 'voteCount', 'TotalVotes', 'totalVotes']) {
    const val = rec[key];
    if (typeof val === 'number' && Number.isInteger(val) && val >= 0) return val;
    if (typeof val === 'string' && val.trim() !== '') {
      return countCell(SOURCE_ID, val.replaceAll(',', ''));
    }
  }
  return null;
}

/** Parses a Dane County `electionresults/<id>` JSON payload into candidate tallies and turnout. */
export function parseDaneElectionResults(raw: Uint8Array): DaneParsedResults {
  const json = parseJsonPayload(SOURCE_ID, raw);
  const root = asRecord(json);
  const raceList = Array.isArray(json)
    ? json
    : Array.isArray(root?.['Races'])
      ? (root['Races'] as unknown[])
      : Array.isArray(root?.['races'])
        ? (root['races'] as unknown[])
        : Array.isArray(root?.['Contests'])
          ? (root['Contests'] as unknown[])
          : null;
  if (raceList === null) {
    throw new ResultsFormatError(SOURCE_ID, 'Dane County election results payload has no races');
  }

  const electionLabel =
    root === null
      ? null
      : stringField(root, ['ElectionName', 'electionName', 'Name', 'Title']) || null;
  const official = root === null ? false : extractOfficialFlag(root, electionLabel ?? '');
  const isPrimary = /\bprimary\b/iu.test(electionLabel ?? '');

  let ballotsCast: number | null = null;
  let registeredVoters: number | null = null;
  const tallies: ContestTally[] = [];

  for (const raceRaw of raceList) {
    const race = asRecord(raceRaw);
    if (race === null) continue;
    const rawContestName = stringField(race, [
      'RaceName',
      'raceName',
      'ContestName',
      'contestName',
      'Title',
      'title',
      'Name',
      'name',
    ]);
    if (rawContestName === '') continue;
    const strippedCanvass = rawContestName
      .replace(/\s*[-–—]\s*(?:official|unofficial)\s+(?:canvass|results?)\s*$/iu, '')
      .trim();
    const contestName =
      cleanCanvassContestTitle(strippedCanvass) || strippedCanvass || rawContestName;

    const candList = Array.isArray(race['Candidates'])
      ? (race['Candidates'] as unknown[])
      : Array.isArray(race['candidates'])
        ? (race['candidates'] as unknown[])
        : Array.isArray(race['Choices'])
          ? (race['Choices'] as unknown[])
          : [];

    if (TURNOUT_RACE_RE.test(contestName)) {
      for (const candRaw of candList) {
        const cand = asRecord(candRaw);
        if (cand === null) continue;
        const label = stringField(cand, ['CandidateName', 'candidateName', 'Name', 'name']);
        const value = readVotesNumber(cand);
        if (value === null) continue;
        if (/ballots?\s+cast|total\s+votes/iu.test(label)) ballotsCast = value;
        else if (/registered\s+voters/iu.test(label)) registeredVoters = value;
      }
      continue;
    }

    if (QUESTION_TITLE_RE.test(contestName)) continue;

    const voteForRaw = stringField(race, ['VoteFor', 'voteFor', 'Seats', 'seats', 'NumberToElect']);
    const explicitVoteFor =
      voteForRaw !== '' && /^\d{1,2}$/u.test(voteForRaw) ? Number(voteForRaw) : null;
    const magnitude =
      explicitVoteFor !== null && explicitVoteFor >= 1
        ? explicitVoteFor
        : parseSeatCountFromTitle(contestName);
    const partyFromRace = stringField(race, ['Party', 'party', 'PartyName']) || null;
    const contestParty = isPrimary ? partyFromRace : null;

    const acc = new ContestAccumulator(contestName, {
      districtText: stringField(race, ['District', 'district']) || null,
      partyText: contestParty,
      electionLabel,
    });

    const rawChoices = new Set<string>();
    for (const candRaw of candList) {
      const cand = asRecord(candRaw);
      if (cand === null) continue;
      const candidateName = stringField(cand, [
        'CandidateName',
        'candidateName',
        'Name',
        'name',
        'ChoiceName',
      ]);
      const votes = readVotesNumber(cand);
      if (candidateName === '' || votes === null) continue;
      rawChoices.add(candidateName);
      const rawParty = stringField(cand, ['Party', 'party', 'PartyCode', 'partyCode']);
      const partyText = rawParty === '' || /^non-?partisan|np$/iu.test(rawParty) ? null : rawParty;
      acc.add({
        choice: WRITEIN_NAME_RE.test(candidateName) ? 'WRITE-IN' : candidateName,
        namedWriteIn: null,
        partyText,
        votes,
        place: COUNTY_NAME,
        magnitude,
      });
    }

    if (
      rawChoices.size > 0 &&
      [...rawChoices].every(
        (choice) => QUESTION_CHOICE_RE.test(choice) || WRITEIN_NAME_RE.test(choice),
      )
    ) {
      continue;
    }
    tallies.push(acc.tally(SOURCE_ID, COUNTY_NAME));
  }

  return {
    tallies: sortTallies(tallies),
    turnout: { ballotsCast, registeredVoters },
    official,
    electionLabel,
  };
}

const electionsByRun = new WeakMap<RunContext, Promise<readonly DaneElection[] | null>>();

function runElections(ctx: RunContext): Promise<readonly DaneElection[] | null> {
  let promise = electionsByRun.get(ctx);
  if (promise === undefined) {
    promise = fetchPage(ctx, wiDaneCountyResults, DANE_ELECTIONS_LIST_URL).then((page) =>
      page === null ? null : parseDaneElectionsList(page.bytes),
    );
    electionsByRun.set(ctx, promise);
  }
  return promise;
}

export const wiDaneCountyResults: StateResultsSource = {
  id: SOURCE_ID,
  state: 'WI',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: null,
  countyScoped: true,
  backfillListedDates: true,
  parserVersion: 1,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    try {
      const elections = await runElections(ctx);
      if (elections === null || elections.length === 0) return null;
      return [...new Set(elections.map((e) => e.date))]
        .filter((date) => date >= HISTORY_FROM)
        .sort();
    } catch (error) {
      if (error instanceof ResultsFetchError) return null;
      throw error;
    }
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const elections = await runElections(ctx);
    const match = elections?.find((e) => e.date === date);
    if (match === undefined) return null;
    return downloadExport(ctx, wiDaneCountyResults, {
      date,
      url: daneElectionResultsUrl(match.id),
      fileName: `dane-${match.id}.json`,
      previous,
    });
  },

  parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() => parseDaneElectionResults(raw).tallies);
  },

  certifiedStored(_stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    return Promise.resolve().then(() => {
      try {
        return parseDaneElectionResults(raw).official;
      } catch {
        return false;
      }
    });
  },
};

export const SOURCE: StateResultsSource = wiDaneCountyResults;
