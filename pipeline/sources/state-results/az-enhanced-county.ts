// Arizona four-county Enhanced Voting results (`az-enhanced-county-results`):
// Cochise (`cochise-county-az`), Coconino (`coconino-county-az`), Mohave (`mohave-county-az`),
// and Navajo (`navajo-county-az`).
//
// Reads `/results/public/api/jurisdictions/<client>` to discover election IDs, then fetches
// `/results/public/api/elections/<client>/<id>/data` and extracts `summaryResults.ballotOptions`
// for Justices of the Peace (21), Superior Court Judges (13), Clerks of Superior Court (4), and
// Constables (16). Write-in lines are kept only as write-in totals (never as named winners).
// Note: Gila, Greenlee, and La Paz Counties do not publish Enhanced Voting feeds and stay open.
import { z } from 'zod';
import { FetcherUnavailableError } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import { ENHANCED_VOTING_HOST, parseEnhancedVotingData } from '../enhanced-voting.ts';
import { decodeText, fetchPage } from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

const SOURCE_ID = 'az-enhanced-county-results' as const;
export const SOURCE_IDS = [SOURCE_ID] as const;

export type AzEnhancedCountyClient = {
  readonly client: string;
  readonly countyName: string;
  readonly countyFips: string;
};

/** The four Arizona counties whose official vote feeds stand on `app.enhancedvoting.com`. */
export const AZ_ENHANCED_COUNTY_CLIENTS: readonly AzEnhancedCountyClient[] = [
  { client: 'cochise-county-az', countyName: 'Cochise County', countyFips: '04003' },
  { client: 'coconino-county-az', countyName: 'Coconino County', countyFips: '04005' },
  { client: 'mohave-county-az', countyName: 'Mohave County', countyFips: '04015' },
  { client: 'navajo-county-az', countyName: 'Navajo County', countyFips: '04017' },
] as const;

export const AZ_ENHANCED_KNOWN_DATES: readonly string[] = ['2026-11-03'] as const;

const AzCountyElectionEntrySchema = z.object({
  publicElectionId: z.string().min(1),
  electionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}/u),
});

const AzCountyJurisdictionSchema = z.object({
  elections: z.array(AzCountyElectionEntrySchema).nullable().optional(),
});

const WRITE_IN_LABEL_RE =
  /^(?:qualified\s+)?write[- ]?ins?(?:\s+votes?)?$|^scatter(?:ed|ing)?$|^over[- ]?votes?$|^under[- ]?votes?$/iu;

export function azCountyJurisdictionUrl(client: string): string {
  return `https://${ENHANCED_VOTING_HOST}/results/public/api/jurisdictions/${client}`;
}

export function azCountyElectionDataUrl(client: string, electionId: string): string {
  return `https://${ENHANCED_VOTING_HOST}/results/public/api/elections/${client}/${electionId}/data`;
}

/** Parses one Arizona county Enhanced Voting jurisdiction index into `{ date, electionId }[]`. */
export function parseAzCountyJurisdiction(
  raw: Uint8Array,
): readonly { readonly date: string; readonly electionId: string }[] {
  let json: unknown;
  try {
    json = JSON.parse(decodeText(raw)) as unknown;
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'county jurisdiction listing is not valid JSON');
  }
  const parsed = AzCountyJurisdictionSchema.safeParse(json);
  if (!parsed.success) {
    throw new ResultsFormatError(SOURCE_ID, 'county jurisdiction listing has an unknown layout');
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

/**
 * Parses an Arizona county Enhanced Voting `/data` JSON export (`summaryResults.ballotOptions`),
 * ensuring generic write-in ballot options (`Write-In`, `Qualified Write-In`) are folded into
 * `writeInTotal` rather than emitted as named candidates.
 */
export function parseAzCountyEnhancedData(
  raw: Uint8Array,
  countyName: string,
): { readonly tallies: readonly ContestTally[]; readonly certified: boolean } {
  const parsed = parseEnhancedVotingData(raw, 'county', SOURCE_ID);
  const cleanedTallies: ContestTally[] = parsed.tallies.map((tally) => {
    let writeInTotal = tally.writeInTotal;
    const candidates = [];
    for (const candidate of tally.candidates) {
      if (candidate.writeIn || WRITE_IN_LABEL_RE.test(candidate.name.trim())) {
        writeInTotal += candidate.votes;
        continue;
      }
      candidates.push(candidate);
    }
    return {
      ...tally,
      jurisdictionText: countyName,
      candidates,
      writeInTotal,
    };
  });
  return { tallies: cleanedTallies, certified: parsed.certified };
}

function clientFromStored(
  stored: Pick<StoredExport, 'url' | 'objectKey'>,
): AzEnhancedCountyClient | null {
  const urlMatch = /\/api\/elections\/([a-z0-9-]+)\/[^/]+\/data$/iu.exec(stored.url);
  if (urlMatch?.[1] !== undefined) {
    const byUrl = AZ_ENHANCED_COUNTY_CLIENTS.find((c) => c.client === urlMatch[1]);
    if (byUrl !== undefined) return byUrl;
  }
  const base = stored.objectKey.split('/').at(-1) ?? '';
  for (const spec of AZ_ENHANCED_COUNTY_CLIENTS) {
    if (base.startsWith(`${spec.client}-`)) {
      return spec;
    }
  }
  return null;
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'AZ',
  status: 'export',
  resolver: 'inventory',
  severalPerDate: true,
  certifiedLabel: null,
  parserVersion: 2,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    const dates = new Set<string>(AZ_ENHANCED_KNOWN_DATES);
    for (const spec of AZ_ENHANCED_COUNTY_CLIENTS) {
      try {
        const page = await fetchPage(ctx, SOURCE, azCountyJurisdictionUrl(spec.client));
        if (page === null) continue;
        for (const entry of parseAzCountyJurisdiction(page.bytes)) {
          dates.add(entry.date);
        }
      } catch (error) {
        if (error instanceof FetcherUnavailableError) {
          // Plan runs offline without a fetcher: return known dates cleanly.
          return [...dates].sort();
        }
        if (!(error instanceof ResultsFetchError)) throw error;
      }
    }
    return [...dates].sort();
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    let first: StoredExport | null = null;
    let lastError: ResultsFetchError | null = null;
    for (const spec of AZ_ENHANCED_COUNTY_CLIENTS) {
      try {
        const page = await fetchPage(ctx, SOURCE, azCountyJurisdictionUrl(spec.client));
        if (page === null) continue;
        const hit = parseAzCountyJurisdiction(page.bytes).find((e) => e.date === date);
        if (hit === undefined) continue;
        const dataUrl = azCountyElectionDataUrl(spec.client, hit.electionId);
        const stored = await downloadExport(ctx, SOURCE, {
          date,
          url: dataUrl,
          fileName: `${spec.client}-${hit.electionId}-data.json`,
          previous: previous?.url === dataUrl ? previous : null,
        });
        first ??= stored;
      } catch (error) {
        if (error instanceof FetcherUnavailableError) throw error;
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

  parse(raw: Uint8Array, _date: string, stored?: StoredExport): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() => {
      if (stored === undefined) {
        throw new ResultsFormatError(
          SOURCE_ID,
          'parseStored is required to identify the Arizona county export',
        );
      }
      const client = clientFromStored(stored);
      if (client === null) {
        throw new ResultsFormatError(
          SOURCE_ID,
          `unrecognized Arizona Enhanced Voting county export: ${stored.url}`,
        );
      }
      return parseAzCountyEnhancedData(raw, client.countyName).tallies;
    });
  },

  parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() => {
      const client = clientFromStored(stored);
      if (client === null) {
        throw new ResultsFormatError(
          SOURCE_ID,
          `unrecognized Arizona Enhanced Voting county export: ${stored.url}`,
        );
      }
      return parseAzCountyEnhancedData(raw, client.countyName).tallies;
    });
  },

  certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    return Promise.resolve().then(() => {
      const client = clientFromStored(stored);
      if (client === null) return false;
      return parseAzCountyEnhancedData(raw, client.countyName).certified;
    });
  },
};

export const azEnhancedCountyResults: StateResultsSource = SOURCE;
