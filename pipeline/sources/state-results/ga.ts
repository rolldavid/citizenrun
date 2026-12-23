// Georgia's statewide official election results (`ga-sos-results`): the Secretary of State's
// Enhanced Voting portal (`results.sos.ga.gov`). The jurisdiction endpoint lists every statewide
// election with its date and public slug; each election's `/data` endpoint returns the official
// JSON payload with contest totals, candidate party codes, write-ins, and `isOfficialResults`.
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  DATA_MAX_BYTES,
  parseEnhancedVotingData,
  parseEnhancedVotingElection,
} from '../enhanced-voting.ts';
import { downloadExport } from './store.ts';
import { cleanCell, decodeText, fetchPage, sortTallies } from './read.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['ga-sos-results'] as const;

const SOURCE_ID = 'ga-sos-results';
const HOST_URL = 'https://results.sos.ga.gov';
const CLIENT = 'Georgia';
const HISTORY_FROM = '2018-01-01';

export const GA_JURISDICTION_URL = `${HOST_URL}/results/public/api/jurisdictions/${CLIENT}`;

const TextsSchema = z
  .array(z.object({ languageId: z.string().nullable(), text: z.string().nullable() }))
  .nullable();

const JurisdictionSchema = z.object({
  elections: z
    .array(
      z.object({
        publicElectionId: z.string().min(1),
        electionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}/u),
        name: TextsSchema.optional(),
      }),
    )
    .nullable(),
});

export type GaElection = {
  readonly id: string;
  readonly date: string;
  readonly name: string;
};

function englishText(texts: z.infer<typeof TextsSchema> | undefined): string {
  const list = (texts ?? []).filter((entry) => (entry.text ?? '').trim() !== '');
  const chosen = list.find((entry) => entry.languageId === 'en') ?? list[0];
  return chosen?.text?.trim().replace(/\s+/gu, ' ') ?? '';
}

/** Parses the Georgia jurisdiction JSON into its listed elections. */
export function parseGaJurisdiction(raw: Uint8Array): readonly GaElection[] {
  let json: unknown;
  try {
    json = JSON.parse(decodeText(raw)) as unknown;
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the jurisdiction listing is not JSON');
  }
  const parsed = JurisdictionSchema.safeParse(json);
  if (!parsed.success) {
    throw new ResultsFormatError(SOURCE_ID, 'the jurisdiction listing has an unexpected shape');
  }
  return (parsed.data.elections ?? []).map((election) => ({
    id: election.publicElectionId,
    date: election.electionDate.slice(0, 10),
    name: englishText(election.name),
  }));
}

/** The `/data` JSON URL for a Georgia Enhanced Voting election slug. */
export function gaElectionDataUrl(publicElectionId: string): string {
  return `${HOST_URL}/results/public/api/elections/${CLIENT}/${encodeURIComponent(publicElectionId)}/data`;
}

/**
 * Picks the primary statewide election when multiple elections share a date: skips recount-only
 * entries when a regular election exists on that date, and prefers general/primary/presidential
 * elections over single-district special elections.
 */
export function selectGaElection(
  elections: readonly GaElection[],
  date: string,
): GaElection | null {
  const onDate = elections.filter((election) => election.date === date);
  if (onDate.length === 0) return null;
  if (onDate.length === 1) return onDate[0] ?? null;
  const nonRecount = onDate.filter((election) => !/\brecount\b/iu.test(election.name));
  const pool = nonRecount.length > 0 ? nonRecount : onDate;
  const score = (election: GaElection): number => {
    const name = election.name;
    if (/\bgeneral\s+election\b/iu.test(name) && !/\brunoff\b/iu.test(name)) return 4;
    if (/\bgeneral\s+primary\b/iu.test(name) && !/\brunoff\b/iu.test(name)) return 3;
    if (/\bpresidential\s+preference\s+primary\b/iu.test(name)) return 3;
    if (/\bgeneral\b|\bprimary\b/iu.test(name)) return 2;
    return 1;
  };
  return (
    [...pool].sort((a, b) => score(b) - score(a) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0] ??
    null
  );
}

/** Trailing party suffix Georgia appends to partisan primary contest titles (`... - Rep`, `... - Dem`). */
const GA_PRIMARY_PARTY_SUFFIX = /\s+-\s+(Rep|Dem|Republican|Democratic|Lib|Libertarian)$/iu;
const PRIMARY_LABEL = /\bprimary\b/iu;
const INCUMBENT_TAG = /\s*\(I\)$/u;

function normalizeCandidateName(name: string): string {
  return cleanCell(name)
    .replace(/""/gu, '"')
    .replace(INCUMBENT_TAG, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses one Georgia Enhanced Voting `/data` JSON export into tallies. Strips trailing incumbent
 * `(I)` tags and doubled quotation marks from candidate names, and reads party suffixes (`- Rep`,
 * `- Dem`) into `partyText` for partisan primary contests.
 */
export function parseGaData(raw: Uint8Array): readonly ContestTally[] {
  const parsed = parseEnhancedVotingData(raw, 'statewide', SOURCE_ID);
  const isPrimary = parsed.name !== null && PRIMARY_LABEL.test(parsed.name);
  const tallies = parsed.tallies.map((tally): ContestTally => {
    let contestName = tally.contestName;
    let partyText = tally.partyText;
    if (partyText === null && isPrimary) {
      const match = GA_PRIMARY_PARTY_SUFFIX.exec(contestName);
      if (match?.[1] !== undefined) {
        partyText = match[1];
        contestName = contestName.slice(0, match.index).trim();
      }
    }
    return {
      ...tally,
      contestName,
      partyText,
      candidates: tally.candidates
        .map((candidate) => ({
          ...candidate,
          name: normalizeCandidateName(candidate.name),
        }))
        .sort((a, b) => byteOrder(a.name, b.name)),
    };
  });
  return sortTallies(tallies);
}

const electionsByRun = new WeakMap<RunContext, Promise<readonly GaElection[] | null>>();

function runElections(ctx: RunContext): Promise<readonly GaElection[] | null> {
  let promise = electionsByRun.get(ctx);
  if (promise === undefined) {
    promise = fetchPage(ctx, SOURCE, GA_JURISDICTION_URL).then((page) =>
      page === null ? null : parseGaJurisdiction(page.bytes),
    );
    electionsByRun.set(ctx, promise);
  }
  return promise;
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'GA',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: null,
  parserVersion: 1,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    const elections = await runElections(ctx);
    if (elections === null) return null;
    return [...new Set(elections.map((election) => election.date))]
      .filter((date) => date >= HISTORY_FROM)
      .sort();
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const elections = await runElections(ctx);
    if (elections === null) {
      throw new ResultsFetchError(SOURCE_ID, 'jurisdiction_not_found');
    }
    const election = selectGaElection(elections, date);
    if (election === null) return null;
    return downloadExport(ctx, SOURCE, {
      date,
      url: gaElectionDataUrl(election.id),
      fileName: `${election.id}.json`,
      previous,
      maxBytes: DATA_MAX_BYTES,
    });
  },

  parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() => parseGaData(raw));
  },

  certifiedStored(_stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    return Promise.resolve().then(() => {
      try {
        const json = JSON.parse(decodeText(raw)) as { election?: unknown };
        if (json.election === undefined) return false;
        return parseEnhancedVotingElection(
          Buffer.from(JSON.stringify(json.election), 'utf8'),
          SOURCE_ID,
        ).certified;
      } catch {
        return false;
      }
    });
  },
};
