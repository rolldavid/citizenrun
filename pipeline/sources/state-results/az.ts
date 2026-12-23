// Arizona's statewide results (`az-sos-results`): the Secretary of State's official Enhanced Voting
// results application on app.enhancedvoting.com. The jurisdiction endpoint lists the state's
// elections and each election's `/data` endpoint returns all statewide, congressional, legislative,
// judicial, and ballot measure tallies along with the `isOfficialResults` certification flag.
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { ENHANCED_VOTING_HOST, parseEnhancedVotingData } from '../enhanced-voting.ts';
import { decodeText, fetchPage } from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

const SOURCE_ID = 'az-sos-results' as const;
export const SOURCE_IDS = [SOURCE_ID] as const;

export const AZ_CLIENT = 'Arizona';
export const AZ_JURISDICTION_URL = `https://${ENHANCED_VOTING_HOST}/results/public/api/jurisdictions/${AZ_CLIENT}`;

/** Known official Enhanced Voting election IDs by election date, used as a fallback if an election leaves the index. */
export const AZ_KNOWN_ELECTIONS: Readonly<Record<string, string>> = Object.freeze({
  '2026-11-03': '110326GeneralElection',
});

const AzElectionEntrySchema = z.object({
  publicElectionId: z.string().min(1),
  electionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}/u),
});

const AzJurisdictionSchema = z.object({
  elections: z.array(AzElectionEntrySchema).nullable().optional(),
});

export type AzElection = {
  readonly date: string;
  readonly electionId: string;
};

/** The Enhanced Voting `/data` endpoint for one Arizona election. */
export function azDataUrl(electionId: string): string {
  return `https://${ENHANCED_VOTING_HOST}/results/public/api/elections/${AZ_CLIENT}/${electionId}/data`;
}

/** Parses the jurisdiction JSON answer into sorted election date and ID entries. */
export function parseAzJurisdiction(raw: Uint8Array): readonly AzElection[] {
  let json: unknown;
  try {
    json = JSON.parse(decodeText(raw)) as unknown;
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the jurisdiction listing is not valid JSON');
  }
  const parsed = AzJurisdictionSchema.safeParse(json);
  if (!parsed.success) {
    throw new ResultsFormatError(SOURCE_ID, 'the jurisdiction listing has an unknown layout');
  }
  const byDate = new Map<string, string>();
  for (const entry of parsed.data.elections ?? []) {
    const date = entry.electionDate.slice(0, 10);
    if (!byDate.has(date)) {
      byDate.set(date, entry.publicElectionId);
    }
  }
  return [...byDate.entries()]
    .map(([date, electionId]) => ({ date, electionId }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** Parses one Arizona Enhanced Voting `/data` JSON export into statewide contest tallies. */
export function parseAzData(raw: Uint8Array): readonly ContestTally[] {
  return parseEnhancedVotingData(raw, 'statewide', SOURCE_ID).tallies;
}

const electionsByRun = new WeakMap<RunContext, Promise<readonly AzElection[] | null>>();

function runElections(ctx: RunContext): Promise<readonly AzElection[] | null> {
  let promise = electionsByRun.get(ctx);
  if (promise === undefined) {
    promise = fetchPage(ctx, SOURCE, AZ_JURISDICTION_URL).then((page) =>
      page === null ? null : parseAzJurisdiction(page.bytes),
    );
    electionsByRun.set(ctx, promise);
  }
  return promise;
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'AZ',
  status: 'export',
  resolver: 'inventory',
  // Enhanced Voting carries certification in the export's `isOfficialResults` boolean flag.
  certifiedLabel: null,
  parserVersion: 2,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    try {
      const listed = await runElections(ctx);
      const dates = new Set<string>(Object.keys(AZ_KNOWN_ELECTIONS));
      for (const entry of listed ?? []) {
        dates.add(entry.date);
      }
      return [...dates].sort();
    } catch (error) {
      if (!(error instanceof ResultsFetchError)) throw error;
      ctx.log.warn('results_export.listing_failed', {
        state: 'AZ',
        source: SOURCE_ID,
        error: error.name,
      });
      return Object.keys(AZ_KNOWN_ELECTIONS).sort();
    }
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    let electionId: string | undefined;
    try {
      const listed = await runElections(ctx);
      electionId = listed?.find((entry) => entry.date === date)?.electionId;
    } catch (error) {
      if (!(error instanceof ResultsFetchError)) throw error;
    }
    electionId ??= AZ_KNOWN_ELECTIONS[date];
    if (electionId === undefined) return null;
    return downloadExport(ctx, SOURCE, {
      date,
      url: azDataUrl(electionId),
      fileName: `${electionId}-data.json`,
      previous,
    });
  },

  parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() => parseAzData(raw));
  },

  certifiedStored(_stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    return Promise.resolve().then(
      () => parseEnhancedVotingData(raw, 'statewide', SOURCE_ID).certified,
    );
  },
};

export const azResults: StateResultsSource = SOURCE;
