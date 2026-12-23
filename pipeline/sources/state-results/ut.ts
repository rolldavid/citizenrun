// Utah's statewide official election results (`ut-ltgov-results`): the Office of the Lieutenant
// Governor's Enhanced Voting portal (`electionresults.utah.gov`). The jurisdiction endpoint lists
// each election with its date and public slug; each election's `/data` endpoint returns the
// official JSON payload with contest totals, candidate parties, write-ins, and `isOfficialResults`.
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  DATA_MAX_BYTES,
  parseEnhancedVotingData,
  parseEnhancedVotingElection,
} from '../enhanced-voting.ts';
import { downloadExport } from './store.ts';
import { decodeText, fetchPage, sortTallies } from './read.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['ut-ltgov-results'] as const;

const SOURCE_ID = 'ut-ltgov-results';
const HOST_URL = 'https://electionresults.utah.gov';
const CLIENT = 'Utah';
const HISTORY_FROM = '2018-01-01';

export const UT_JURISDICTION_URL = `${HOST_URL}/results/public/api/jurisdictions/${CLIENT}`;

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

export type UtElection = {
  readonly id: string;
  readonly date: string;
  readonly name: string;
};

function englishText(texts: z.infer<typeof TextsSchema> | undefined): string {
  const list = (texts ?? []).filter((entry) => (entry.text ?? '').trim() !== '');
  const chosen = list.find((entry) => entry.languageId === 'en') ?? list[0];
  return chosen?.text?.trim().replace(/\s+/gu, ' ') ?? '';
}

/** Parses the Utah jurisdiction JSON into its listed elections. */
export function parseUtJurisdiction(raw: Uint8Array): readonly UtElection[] {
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

/** The `/data` JSON URL for a Utah Enhanced Voting election slug. */
export function utElectionDataUrl(publicElectionId: string): string {
  return `${HOST_URL}/results/public/api/elections/${CLIENT}/${encodeURIComponent(publicElectionId)}/data`;
}

/**
 * Picks the main election when multiple elections share a date (for example, skipping a
 * single-race recount entry beside the full primary election).
 */
export function selectUtElection(
  elections: readonly UtElection[],
  date: string,
): UtElection | null {
  const onDate = elections.filter((election) => election.date === date);
  if (onDate.length === 0) return null;
  if (onDate.length === 1) return onDate[0] ?? null;
  const nonRecount = onDate.filter((election) => !/\brecount\b/iu.test(election.name));
  const pool = nonRecount.length > 0 ? nonRecount : onDate;
  return [...pool].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0] ?? null;
}

/** Leading party prefix Utah writes on partisan primary contests (`Republican For US Senate`). */
const UT_PRIMARY_PARTY_PREFIX =
  /^(Republican|Democratic|Libertarian|Constitution|Green|United Utah|Independent American)\s+For\s+/iu;
const PRIMARY_LABEL = /\bprimary\b/iu;

/**
 * Parses one Utah Enhanced Voting `/data` JSON export into tallies. Extracts leading party prefixes
 * (`Republican For ...`, `Democratic For ...`) into `partyText` on primary elections.
 */
export function parseUtData(raw: Uint8Array): readonly ContestTally[] {
  const parsed = parseEnhancedVotingData(raw, 'statewide', SOURCE_ID);
  const isPrimary = parsed.name !== null && PRIMARY_LABEL.test(parsed.name);
  const tallies = parsed.tallies.map((tally): ContestTally => {
    let contestName = tally.contestName;
    let partyText = tally.partyText;
    if (partyText === null && isPrimary) {
      const match = UT_PRIMARY_PARTY_PREFIX.exec(contestName);
      if (match?.[1] !== undefined) {
        partyText = match[1];
        contestName = contestName.slice(match[0].length).trim();
      }
    }
    return {
      ...tally,
      contestName,
      partyText,
    };
  });
  return sortTallies(tallies);
}

const electionsByRun = new WeakMap<RunContext, Promise<readonly UtElection[] | null>>();

function runElections(ctx: RunContext): Promise<readonly UtElection[] | null> {
  let promise = electionsByRun.get(ctx);
  if (promise === undefined) {
    promise = fetchPage(ctx, SOURCE, UT_JURISDICTION_URL).then((page) =>
      page === null ? null : parseUtJurisdiction(page.bytes),
    );
    electionsByRun.set(ctx, promise);
  }
  return promise;
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'UT',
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
    const election = selectUtElection(elections, date);
    if (election === null) return null;
    return downloadExport(ctx, SOURCE, {
      date,
      url: utElectionDataUrl(election.id),
      fileName: `${election.id}.json`,
      previous,
      maxBytes: DATA_MAX_BYTES,
    });
  },

  parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() => parseUtData(raw));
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
