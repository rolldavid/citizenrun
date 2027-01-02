// Nebraska 87-county election results reader (`countyelectionresults.nebraska.gov` and county
// HTML/PDF summary exports for 2020-2026): discovers official county result links from the state
// county-results index, builds historical archive URLs for 2020, 2022, and 2024, parses county
// HTML summary tables directly, and delegates PDF statements to the universal county canvass PDF
// parser while preserving REP/DEM party marks and skipping unofficial or blank files.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { novemberElectionDay } from '@citizenrun/rules';
import { IsoDateSchema, SafeUrlSchema } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';
import type { ParseContext } from '../../filings/types.ts';
import { ForbiddenHostError } from '../../lib/fetch/errors.ts';
import { dataDir } from '../../lib/paths.ts';
import { FetcherUnavailableError } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import { parseYamlWith } from '../../lib/yaml.ts';
import { contestRow, kindFromSource, siteCountyFips } from './contest.ts';
import type {
  InventoryResolveContext,
  ResolvedResultContest,
  ResultContestSource,
} from './contest.ts';
import { resolveOffice as resolveNe } from './contest-maps/ne.ts';
import {
  evaluateCanvassCertification,
  extractCanvassPdfLines,
  extractContestFlags,
  normalizePartyCode,
  parseCountyCanvassLines,
  parseVoteFor,
  stripVoteForClause,
} from './county-canvass-pdf.ts';
import type {
  CanvassCertificationCheck,
  CanvassContestRecord,
  WithheldCanvassContest,
} from './county-canvass-pdf.ts';
import { ContestAccumulator, cleanCell, decodeText, fetchPage, sortTallies } from './read.ts';
import { parseNeCountyScannedPdf } from './ne-county-ocr.ts';
import type { NePdfOcrOptions } from './ne-county-ocr.ts';
import { downloadExport, listStoredExports } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['ne-county-results'] as const;

export const NE_COUNTY_SOURCE_ID = 'ne-county-results' as const;
export const NE_COUNTY_INDEX_URL = 'https://countyelectionresults.nebraska.gov/';
export const NE_COUNTY_INDEX_HOST = 'countyelectionresults.nebraska.gov';
export const NE_MIN_YEAR = 2020;
export const NE_MAX_YEAR = 2026;
export const NE_GENERAL_YEARS = [2020, 2022, 2024, 2026] as const;
export const NE_COUNTY_GENERAL_DATES = [
  '2020-11-03',
  '2022-11-08',
  '2024-11-05',
  '2026-11-03',
] as const;

export type NeCountyPdfForm = 'pdf_text' | 'pdf_scan' | 'pdf_corrupt' | 'unofficial';

export type NeCountyIndexEntry = {
  readonly county: string;
  readonly countyFips: string;
  /** Exact directory segment on `countyelectionresults.nebraska.gov/election_files/<indexSlug>/`. */
  readonly indexSlug: string;
  readonly form2026: NeCountyPdfForm;
};

/**
 * All 87 Nebraska counties listed on `countyelectionresults.nebraska.gov` with their 5-digit
 * Census county FIPS, exact host path segment (preserving spaces in Box Butte, Keya Paha, Red
 * Willow, and Scotts Bluff), and verified 2026 file form (`pdf_text`, image-only `pdf_scan`,
 * unreadable `pdf_corrupt`, or `unofficial`).
 */
export const NE_COUNTY_INDEX_COUNTIES: readonly NeCountyIndexEntry[] = Object.freeze([
  { county: 'Adams County', countyFips: '31001', indexSlug: 'Adams', form2026: 'pdf_text' },
  { county: 'Antelope County', countyFips: '31003', indexSlug: 'Antelope', form2026: 'pdf_scan' },
  { county: 'Banner County', countyFips: '31007', indexSlug: 'Banner', form2026: 'pdf_scan' },
  { county: 'Blaine County', countyFips: '31009', indexSlug: 'Blaine', form2026: 'pdf_text' },
  { county: 'Boone County', countyFips: '31011', indexSlug: 'Boone', form2026: 'pdf_scan' },
  { county: 'Box Butte County', countyFips: '31013', indexSlug: 'Box Butte', form2026: 'pdf_scan' },
  { county: 'Boyd County', countyFips: '31015', indexSlug: 'Boyd', form2026: 'pdf_text' },
  { county: 'Brown County', countyFips: '31017', indexSlug: 'Brown', form2026: 'pdf_scan' },
  { county: 'Buffalo County', countyFips: '31019', indexSlug: 'Buffalo', form2026: 'pdf_text' },
  { county: 'Burt County', countyFips: '31021', indexSlug: 'Burt', form2026: 'pdf_scan' },
  { county: 'Butler County', countyFips: '31023', indexSlug: 'Butler', form2026: 'pdf_text' },
  { county: 'Cedar County', countyFips: '31027', indexSlug: 'Cedar', form2026: 'pdf_text' },
  { county: 'Chase County', countyFips: '31029', indexSlug: 'Chase', form2026: 'pdf_scan' },
  { county: 'Cherry County', countyFips: '31031', indexSlug: 'Cherry', form2026: 'pdf_scan' },
  { county: 'Cheyenne County', countyFips: '31033', indexSlug: 'Cheyenne', form2026: 'pdf_scan' },
  { county: 'Clay County', countyFips: '31035', indexSlug: 'Clay', form2026: 'pdf_text' },
  { county: 'Colfax County', countyFips: '31037', indexSlug: 'Colfax', form2026: 'pdf_scan' },
  { county: 'Cuming County', countyFips: '31039', indexSlug: 'Cuming', form2026: 'pdf_text' },
  { county: 'Custer County', countyFips: '31041', indexSlug: 'Custer', form2026: 'pdf_text' },
  { county: 'Dakota County', countyFips: '31043', indexSlug: 'Dakota', form2026: 'pdf_text' },
  { county: 'Dawes County', countyFips: '31045', indexSlug: 'Dawes', form2026: 'pdf_text' },
  { county: 'Dawson County', countyFips: '31047', indexSlug: 'Dawson', form2026: 'pdf_text' },
  { county: 'Deuel County', countyFips: '31049', indexSlug: 'Deuel', form2026: 'pdf_scan' },
  { county: 'Dixon County', countyFips: '31051', indexSlug: 'Dixon', form2026: 'pdf_scan' },
  { county: 'Dodge County', countyFips: '31053', indexSlug: 'Dodge', form2026: 'pdf_scan' },
  { county: 'Dundy County', countyFips: '31057', indexSlug: 'Dundy', form2026: 'pdf_text' },
  { county: 'Fillmore County', countyFips: '31059', indexSlug: 'Fillmore', form2026: 'pdf_text' },
  { county: 'Franklin County', countyFips: '31061', indexSlug: 'Franklin', form2026: 'pdf_scan' },
  { county: 'Frontier County', countyFips: '31063', indexSlug: 'Frontier', form2026: 'pdf_text' },
  { county: 'Furnas County', countyFips: '31065', indexSlug: 'Furnas', form2026: 'pdf_scan' },
  { county: 'Gage County', countyFips: '31067', indexSlug: 'Gage', form2026: 'pdf_text' },
  { county: 'Garden County', countyFips: '31069', indexSlug: 'Garden', form2026: 'unofficial' },
  { county: 'Garfield County', countyFips: '31071', indexSlug: 'Garfield', form2026: 'pdf_scan' },
  { county: 'Gosper County', countyFips: '31073', indexSlug: 'Gosper', form2026: 'pdf_text' },
  { county: 'Grant County', countyFips: '31075', indexSlug: 'Grant', form2026: 'pdf_scan' },
  { county: 'Greeley County', countyFips: '31077', indexSlug: 'Greeley', form2026: 'pdf_scan' },
  { county: 'Hall County', countyFips: '31079', indexSlug: 'Hall', form2026: 'pdf_text' },
  { county: 'Hamilton County', countyFips: '31081', indexSlug: 'Hamilton', form2026: 'pdf_scan' },
  { county: 'Harlan County', countyFips: '31083', indexSlug: 'Harlan', form2026: 'pdf_text' },
  { county: 'Hayes County', countyFips: '31085', indexSlug: 'Hayes', form2026: 'pdf_text' },
  { county: 'Hitchcock County', countyFips: '31087', indexSlug: 'Hitchcock', form2026: 'pdf_scan' },
  { county: 'Holt County', countyFips: '31089', indexSlug: 'Holt', form2026: 'pdf_text' },
  { county: 'Hooker County', countyFips: '31091', indexSlug: 'Hooker', form2026: 'pdf_text' },
  { county: 'Howard County', countyFips: '31093', indexSlug: 'Howard', form2026: 'pdf_scan' },
  { county: 'Jefferson County', countyFips: '31095', indexSlug: 'Jefferson', form2026: 'pdf_scan' },
  { county: 'Johnson County', countyFips: '31097', indexSlug: 'Johnson', form2026: 'pdf_text' },
  { county: 'Kearney County', countyFips: '31099', indexSlug: 'Kearney', form2026: 'pdf_text' },
  { county: 'Keith County', countyFips: '31101', indexSlug: 'Keith', form2026: 'pdf_text' },
  { county: 'Keya Paha County', countyFips: '31103', indexSlug: 'Keya Paha', form2026: 'pdf_scan' },
  { county: 'Kimball County', countyFips: '31105', indexSlug: 'Kimball', form2026: 'unofficial' },
  { county: 'Knox County', countyFips: '31107', indexSlug: 'Knox', form2026: 'pdf_text' },
  { county: 'Logan County', countyFips: '31113', indexSlug: 'Logan', form2026: 'pdf_scan' },
  { county: 'Loup County', countyFips: '31115', indexSlug: 'Loup', form2026: 'pdf_scan' },
  { county: 'Madison County', countyFips: '31119', indexSlug: 'Madison', form2026: 'pdf_text' },
  { county: 'McPherson County', countyFips: '31117', indexSlug: 'McPherson', form2026: 'pdf_scan' },
  { county: 'Merrick County', countyFips: '31121', indexSlug: 'Merrick', form2026: 'pdf_text' },
  { county: 'Morrill County', countyFips: '31123', indexSlug: 'Morrill', form2026: 'pdf_corrupt' },
  { county: 'Nance County', countyFips: '31125', indexSlug: 'Nance', form2026: 'pdf_scan' },
  { county: 'Nemaha County', countyFips: '31127', indexSlug: 'Nemaha', form2026: 'pdf_text' },
  { county: 'Nuckolls County', countyFips: '31129', indexSlug: 'Nuckolls', form2026: 'pdf_scan' },
  { county: 'Otoe County', countyFips: '31131', indexSlug: 'Otoe', form2026: 'pdf_text' },
  { county: 'Pawnee County', countyFips: '31133', indexSlug: 'Pawnee', form2026: 'pdf_scan' },
  { county: 'Perkins County', countyFips: '31135', indexSlug: 'Perkins', form2026: 'pdf_text' },
  { county: 'Phelps County', countyFips: '31137', indexSlug: 'Phelps', form2026: 'pdf_scan' },
  { county: 'Pierce County', countyFips: '31139', indexSlug: 'Pierce', form2026: 'pdf_text' },
  { county: 'Platte County', countyFips: '31141', indexSlug: 'Platte', form2026: 'pdf_scan' },
  { county: 'Polk County', countyFips: '31143', indexSlug: 'Polk', form2026: 'pdf_text' },
  {
    county: 'Red Willow County',
    countyFips: '31145',
    indexSlug: 'Red Willow',
    form2026: 'pdf_text',
  },
  {
    county: 'Richardson County',
    countyFips: '31147',
    indexSlug: 'Richardson',
    form2026: 'pdf_text',
  },
  { county: 'Rock County', countyFips: '31149', indexSlug: 'Rock', form2026: 'pdf_scan' },
  { county: 'Saline County', countyFips: '31151', indexSlug: 'Saline', form2026: 'pdf_scan' },
  { county: 'Saunders County', countyFips: '31155', indexSlug: 'Saunders', form2026: 'pdf_text' },
  {
    county: 'Scotts Bluff County',
    countyFips: '31157',
    indexSlug: 'Scotts Bluff',
    form2026: 'pdf_scan',
  },
  { county: 'Seward County', countyFips: '31159', indexSlug: 'Seward', form2026: 'pdf_scan' },
  { county: 'Sheridan County', countyFips: '31161', indexSlug: 'Sheridan', form2026: 'pdf_text' },
  { county: 'Sherman County', countyFips: '31163', indexSlug: 'Sherman', form2026: 'pdf_scan' },
  { county: 'Sioux County', countyFips: '31165', indexSlug: 'Sioux', form2026: 'pdf_scan' },
  { county: 'Stanton County', countyFips: '31167', indexSlug: 'Stanton', form2026: 'pdf_text' },
  { county: 'Thayer County', countyFips: '31169', indexSlug: 'Thayer', form2026: 'pdf_text' },
  { county: 'Thomas County', countyFips: '31171', indexSlug: 'Thomas', form2026: 'pdf_scan' },
  { county: 'Thurston County', countyFips: '31173', indexSlug: 'Thurston', form2026: 'pdf_text' },
  { county: 'Valley County', countyFips: '31175', indexSlug: 'Valley', form2026: 'pdf_text' },
  {
    county: 'Washington County',
    countyFips: '31177',
    indexSlug: 'Washington',
    form2026: 'pdf_scan',
  },
  { county: 'Wayne County', countyFips: '31179', indexSlug: 'Wayne', form2026: 'pdf_scan' },
  { county: 'Webster County', countyFips: '31181', indexSlug: 'Webster', form2026: 'pdf_scan' },
  { county: 'Wheeler County', countyFips: '31183', indexSlug: 'Wheeler', form2026: 'pdf_scan' },
  { county: 'York County', countyFips: '31185', indexSlug: 'York', form2026: 'pdf_scan' },
]);

const NE_COUNTY_BY_FIPS: ReadonlyMap<string, NeCountyIndexEntry> = new Map(
  NE_COUNTY_INDEX_COUNTIES.map((entry) => [entry.countyFips, entry]),
);

const NE_COUNTY_BY_KEY: ReadonlyMap<string, NeCountyIndexEntry> = new Map(
  NE_COUNTY_INDEX_COUNTIES.flatMap((entry) => [
    [entry.county.toLowerCase(), entry] as const,
    [entry.indexSlug.toLowerCase(), entry] as const,
    [entry.indexSlug.replace(/[^A-Za-z0-9]/gu, '').toLowerCase(), entry] as const,
  ]),
);

/** Relative path under `data/` for the Nebraska scanned canvass free scan-reader queue. */
export const NE_SCAN_QUEUE_FILE = 'results/ne-scan-queue.yaml';

export const NeScanQueueBatchSchema = z.enum([
  'primary',
  'small_counties',
  'supplemental',
  'historical_2024',
]);
export type NeScanQueueBatch = z.infer<typeof NeScanQueueBatchSchema>;

export const NeScanQueueEntrySchema = z.strictObject({
  state: z.literal('NE'),
  county: z.string().min(1).max(120),
  county_fips: z.string().regex(/^31\d{3}$/u),
  index_slug: z.string().min(1).max(80),
  election_date: IsoDateSchema,
  url: SafeUrlSchema,
  official_status: z.enum(['official', 'unofficial']),
  batch: NeScanQueueBatchSchema,
  exclude_from_text_parser: z.literal(true),
});

export type NeScanQueueEntry = z.infer<typeof NeScanQueueEntrySchema>;

const NeScanQueueFileSchema = z.array(NeScanQueueEntrySchema);

/**
 * The 17 small Nebraska counties whose 2026 county canvass PDFs are image-only scans queued for
 * the free scan reader (16 official scans plus Garden County, which remains unofficial on the
 * state index and must stay uncertified until an official canvass is posted).
 */
export const NE_SMALL_COUNTY_SCAN_SLUGS: readonly string[] = Object.freeze([
  'Banner',
  'Box Butte',
  'Brown',
  'Chase',
  'Deuel',
  'Garden',
  'Garfield',
  'Grant',
  'Greeley',
  'Hitchcock',
  'Keya Paha',
  'Logan',
  'Loup',
  'McPherson',
  'Rock',
  'Sioux',
  'Thomas',
]);

/** Primary 26 scanned Nebraska counties queued in the first free scan-reader set. */
export const NE_PRIMARY_SCAN_SLUGS: readonly string[] = Object.freeze([
  'Antelope',
  'Boone',
  'Burt',
  'Cherry',
  'Cheyenne',
  'Colfax',
  'Dixon',
  'Dodge',
  'Franklin',
  'Furnas',
  'Hamilton',
  'Howard',
  'Jefferson',
  'Nance',
  'Nuckolls',
  'Pawnee',
  'Phelps',
  'Platte',
  'Saline',
  'Scotts Bluff',
  'Seward',
  'Sherman',
  'Washington',
  'Wayne',
  'Webster',
  'York',
]);

const NE_SCAN_SLUGS_2026: ReadonlySet<string> = new Set([
  ...NE_PRIMARY_SCAN_SLUGS,
  ...NE_SMALL_COUNTY_SCAN_SLUGS,
  'Wheeler',
]);

let cachedNeScanQueue: Promise<readonly NeScanQueueEntry[]> | null = null;

/** Loads and validates `data/results/ne-scan-queue.yaml` (cached per process). */
export async function loadNeScanQueue(queuePath?: string): Promise<readonly NeScanQueueEntry[]> {
  if (queuePath !== undefined) {
    const raw = await readFile(queuePath, 'utf8');
    return parseYamlWith(raw, queuePath, NeScanQueueFileSchema);
  }
  cachedNeScanQueue ??= readFile(join(dataDir(), NE_SCAN_QUEUE_FILE), 'utf8').then((raw) =>
    parseYamlWith(raw, NE_SCAN_QUEUE_FILE, NeScanQueueFileSchema),
  );
  return cachedNeScanQueue;
}

/** True when the given Nebraska county's 2026 canvass PDF is registered on the scan-reader queue. */
export function isNeScannedCounty2026(nameOrFips: string): boolean {
  const entry = lookupNeCountyEntry(nameOrFips);
  return entry !== null && NE_SCAN_SLUGS_2026.has(entry.indexSlug);
}

/**
 * Generates historical scan-reader queue entries (e.g. 2024 General Election official PDFs) for
 * Nebraska's scanned counties. Any file whose printed page header carries `UNOFFICIAL` is rejected
 * by `parseNeCountyScannedPdf` at parse time even when the filename contains `official`.
 */
export function buildNeHistoricalScanQueueEntries(year: 2024 = 2024): readonly NeScanQueueEntry[] {
  const electionDate = neElectionDate(year, 'general');
  if (electionDate === null) return [];
  const entries: NeScanQueueEntry[] = [];
  for (const county of NE_COUNTY_INDEX_COUNTIES) {
    if (county.form2026 !== 'pdf_scan') continue;
    entries.push({
      state: 'NE',
      county: county.county,
      county_fips: county.countyFips,
      index_slug: county.indexSlug,
      election_date: electionDate,
      url: neCountyOfficialPdfUrl(county, year, 'general'),
      official_status: 'official',
      batch: 'historical_2024',
      exclude_from_text_parser: true,
    });
  }
  return entries;
}

/** Returns the 2026 scan queue combined with the 2024 historical scan queue entries. */
export async function loadNeFullScanQueue(
  queuePath?: string,
): Promise<readonly NeScanQueueEntry[]> {
  const queue2026 = await loadNeScanQueue(queuePath);
  return [...queue2026, ...buildNeHistoricalScanQueueEntries(2024)];
}

export type NeContestBallotDisposition =
  'ballot_filled' | 'named_writein_winner' | 'unnamed_writein_only' | 'no_ballot_candidate';

export type NeContestBallotStatus = {
  readonly disposition: NeContestBallotDisposition;
  readonly seats: number;
  readonly ballotCandidateCount: number;
  readonly openSeatsAfterBallot: number;
  readonly countedWriteInWinners: readonly {
    readonly name: string;
    readonly votes: number;
  }[];
  readonly unresolvedOpenSeats: number;
  readonly unnamedWriteInVotes: number;
  readonly noBallotCandidate: boolean;
};

/**
 * Classifies a Nebraska contest tally with respect to printed ballot candidates, counted named
 * write-in winners, and unnamed write-in / no-candidate-on-ballot seats:
 * - `ballot_filled`: printed candidates fill all seats.
 * - `named_writein_winner`: fewer printed candidates than seats (or zero printed candidates), and
 *   at least one named write-in candidate clearly wins a seat without tying or being displaced by
 *   aggregate/unassigned write-in votes.
 * - `unnamed_writein_only`: open seat(s) with no printed candidate filled only by unnamed or
 *   scattered write-in votes (never fabricates a person name or promotes a losing write-in).
 * - `no_ballot_candidate`: no printed ballot candidate and no winning write-in (zero votes or
 *   explicit `No Candidate Filed`).
 */
export function classifyNeContestBallotStatus(
  tally: Pick<ContestTally, 'candidates' | 'writeInTotal' | 'magnitude' | 'noBallotCandidate'>,
  seatsOverride?: number | null,
): NeContestBallotStatus {
  const rawSeats = seatsOverride ?? tally.magnitude ?? 1;
  const seats = Number.isInteger(rawSeats) && rawSeats >= 1 ? rawSeats : 1;
  const ballotCandidates = tally.candidates.filter((c) => !c.writeIn);
  const ballotCandidateCount = ballotCandidates.length;
  const openSeatsAfterBallot = Math.max(0, seats - ballotCandidateCount);
  const unnamedWriteInVotes = Math.max(0, tally.writeInTotal);
  const noBallotCandidate = ballotCandidateCount === 0 || tally.noBallotCandidate === true;

  if (openSeatsAfterBallot === 0) {
    return {
      disposition: 'ballot_filled',
      seats,
      ballotCandidateCount,
      openSeatsAfterBallot: 0,
      countedWriteInWinners: [],
      unresolvedOpenSeats: 0,
      unnamedWriteInVotes,
      noBallotCandidate: false,
    };
  }

  type RankedEntry =
    | {
        readonly kind: 'candidate';
        readonly name: string;
        readonly votes: number;
        readonly writeIn: boolean;
      }
    | { readonly kind: 'aggregate_writein'; readonly votes: number };

  const ranked: RankedEntry[] = tally.candidates.map((c) => ({
    kind: 'candidate',
    name: c.name,
    votes: c.votes,
    writeIn: c.writeIn,
  }));
  if (unnamedWriteInVotes > 0) {
    ranked.push({ kind: 'aggregate_writein', votes: unnamedWriteInVotes });
  }
  ranked.sort((a, b) => {
    if (b.votes !== a.votes) return b.votes - a.votes;
    if (a.kind === 'aggregate_writein' && b.kind !== 'aggregate_writein') return -1;
    if (b.kind === 'aggregate_writein' && a.kind !== 'aggregate_writein') return 1;
    if (a.kind === 'candidate' && b.kind === 'candidate') {
      return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
    }
    return 0;
  });

  const last = ranked[seats - 1];
  const next = ranked[seats];
  const hasCutoffTie = last !== undefined && next !== undefined && last.votes === next.votes;
  const topSlice = hasCutoffTie
    ? ranked.slice(0, seats).filter((entry) => entry.votes > last.votes)
    : ranked.slice(0, seats);

  const countedWriteInWinners: { readonly name: string; readonly votes: number }[] = [];
  let namedWinnersCount = 0;
  let namedRank = 0;
  for (const entry of topSlice) {
    if (entry.kind === 'aggregate_writein') continue;
    const displacedByWriteIns =
      unnamedWriteInVotes > 0 &&
      (entry.votes <= 0 || namedRank + Math.floor(unnamedWriteInVotes / entry.votes) >= seats);
    namedRank += 1;
    if (!displacedByWriteIns && entry.votes > 0) {
      namedWinnersCount += 1;
      if (entry.writeIn) {
        countedWriteInWinners.push({ name: entry.name, votes: entry.votes });
      }
    }
  }

  const unresolvedOpenSeats = Math.max(0, seats - namedWinnersCount);
  if (countedWriteInWinners.length > 0) {
    return {
      disposition: 'named_writein_winner',
      seats,
      ballotCandidateCount,
      openSeatsAfterBallot,
      countedWriteInWinners,
      unresolvedOpenSeats,
      unnamedWriteInVotes,
      noBallotCandidate,
    };
  }
  if (unnamedWriteInVotes > 0) {
    return {
      disposition: 'unnamed_writein_only',
      seats,
      ballotCandidateCount,
      openSeatsAfterBallot,
      countedWriteInWinners: [],
      unresolvedOpenSeats,
      unnamedWriteInVotes,
      noBallotCandidate,
    };
  }
  return {
    disposition: 'no_ballot_candidate',
    seats,
    ballotCandidateCount,
    openSeatsAfterBallot,
    countedWriteInWinners: [],
    unresolvedOpenSeats,
    unnamedWriteInVotes: 0,
    noBallotCandidate,
  };
}

export type NeElectionKind = 'general' | 'primary' | 'special';
export type NeLinkFormat = 'pdf' | 'html';
export type NeOfficialStatus = 'official' | 'unofficial' | 'unknown';

export type NeCountyResultLink = {
  readonly county: string;
  readonly countySlug: string;
  readonly year: number;
  readonly electionKind: NeElectionKind;
  readonly electionDate: string | null;
  readonly format: NeLinkFormat;
  readonly url: string;
  readonly status: NeOfficialStatus;
  readonly updatedAt: string | null;
};

export type NeCountyIndexOptions = {
  readonly minYear?: number | undefined;
  readonly maxYear?: number | undefined;
  readonly defaultYear?: number | undefined;
  readonly includeUnofficial?: boolean | undefined;
  readonly allowedHosts?: readonly string[] | undefined;
};

export type NeCountyParseOptions = {
  readonly county: string;
  readonly electionLabel?: string | null | undefined;
  readonly requireExplicitCertification?: boolean | undefined;
  readonly requirePrintedTotal?: boolean | undefined;
  readonly skipBallotQuestions?: boolean | undefined;
  /** When true, falls back to two-pass `pdftoppm` + `tesseract` OCR on image-only scanned PDFs. */
  readonly ocrFallback?: boolean | undefined;
  /** Optional OCR configuration or deterministic test runner hook. */
  readonly ocrOptions?: NePdfOcrOptions | undefined;
};

export type NeCountyParseStatus =
  | 'ok'
  | 'skipped_blank_file'
  | 'skipped_unofficial'
  | 'skipped_scan_no_text'
  | 'skipped_corrupt_pdf';

export type NeCountyParseResult = {
  readonly county: string;
  readonly format: NeLinkFormat;
  readonly status: NeCountyParseStatus;
  readonly certification: CanvassCertificationCheck | null;
  readonly electionLabel: string | null;
  readonly tallies: readonly ContestTally[];
  readonly contests: readonly CanvassContestRecord[];
  readonly withheld: readonly WithheldCanvassContest[];
  readonly skippedBallotQuestions: number;
  readonly usedOcr?: boolean | undefined;
};

/** Nebraska statewide primary day: first Tuesday after the second Monday in May. */
export function nePrimaryDay(year: number): string {
  const may1 = new Date(Date.UTC(year, 4, 1));
  const firstMondayOffset = (1 - may1.getUTCDay() + 7) % 7;
  const secondMonday = 1 + firstMondayOffset + 7;
  return `${String(year)}-05-${String(secondMonday + 1).padStart(2, '0')}`;
}

/** Statutory ISO date for a Nebraska even-year general or primary election. */
export function neElectionDate(year: number, kind: NeElectionKind): string | null {
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return null;
  if (kind === 'general') return novemberElectionDay(year);
  if (kind === 'primary') return nePrimaryDay(year);
  return null;
}

/** Normalizes a Nebraska county display name (`"Adams"` -> `"Adams County"`). */
export function normalizeNeCountyName(raw: string): string {
  const cleaned = cleanCell(raw)
    .replace(/\s+/gu, ' ')
    .replace(/\s*[-–—:|].*$/u, '')
    .trim();
  if (cleaned === '') return '';
  const base = cleaned.replace(/\s+County$/iu, '').trim();
  return base === '' ? '' : `${base} County`;
}

/** Canonical slug for `/election_files/<CountySlug>/...` paths (`"Scotts Bluff County"` -> `"ScottsBluff"`). */
export function neCountySlug(county: string): string {
  const base = normalizeNeCountyName(county).replace(/\s+County$/iu, '');
  return base.replace(/[^A-Za-z0-9]/gu, '');
}

const YEAR_TOKEN_RE = /\b(20[0-2]\d)\b/u;
const PATH_COUNTY_RE = /\/election_files\/([^/]+)\//iu;
const UPDATED_AT_RE =
  /\b(\d{1,2}\/\d{1,2}\/\d{2,4}(?:\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?)?|\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2})?Z?)?)\b/iu;

function detectLinkFormat(pathname: string, linkText: string): NeLinkFormat | null {
  const lowerPath = pathname.toLowerCase();
  if (lowerPath.endsWith('.pdf')) return 'pdf';
  if (
    lowerPath.endsWith('.html') ||
    lowerPath.endsWith('.htm') ||
    lowerPath.endsWith('.php') ||
    lowerPath.endsWith('.aspx')
  ) {
    return 'html';
  }
  if (/\bpdf\b/iu.test(linkText)) return 'pdf';
  if (/\bhtml\b/iu.test(linkText)) return 'html';
  return null;
}

function detectElectionKind(text: string): NeElectionKind {
  if (/\bprimary\b|\bpri(?:2[0-9])\b/iu.test(text)) return 'primary';
  if (/\bspecial\b|\brecall\b/iu.test(text)) return 'special';
  return 'general';
}

function detectOfficialStatus(text: string): NeOfficialStatus {
  if (/\b(?:unofficial|preliminary|incomplete|draft)\b/iu.test(text)) return 'unofficial';
  if (/\b(?:official|certified|final)\b/iu.test(text)) return 'official';
  return 'unknown';
}

function extractYear(text: string, fallbackYear: number | null): number | null {
  const explicit = YEAR_TOKEN_RE.exec(text);
  if (explicit?.[1] !== undefined) return Number(explicit[1]);
  const shortCode = /\b(?:GN|GEN|PR|PRI)(2[0-9])\b/iu.exec(text);
  if (shortCode?.[1] !== undefined) return 2000 + Number(shortCode[1]);
  return fallbackYear;
}

function splitCamelCounty(slug: string): string {
  return slug
    .replace(/([a-z])([A-Z])/gu, '$1 $2')
    .replace(/[_-]+/gu, ' ')
    .trim();
}

function isAllowedHost(
  hostname: string,
  pageHost: string,
  allowedHosts?: readonly string[],
): boolean {
  const lower = hostname.toLowerCase();
  if (lower === pageHost.toLowerCase() || lower === NE_COUNTY_INDEX_HOST) return true;
  if (allowedHosts !== undefined) {
    return allowedHosts.some((host) => host.toLowerCase() === lower);
  }
  // Allow official Nebraska county domains (`*countyne.gov`, `*.ne.gov`).
  return /(?:countyne\.gov|\.ne\.gov)$/iu.test(lower);
}

/**
 * Parses a Nebraska county results index page (`countyelectionresults.nebraska.gov` or a county
 * past-results page) and returns all matching 2022-2026 HTML and PDF result links.
 * Skips unofficial, preliminary, blank, and untrusted links by default.
 */
export function parseNeCountyIndexHtml(
  html: string,
  pageUrl: string = NE_COUNTY_INDEX_URL,
  options?: NeCountyIndexOptions,
): readonly NeCountyResultLink[] {
  const minYear = options?.minYear ?? NE_MIN_YEAR;
  const maxYear = options?.maxYear ?? NE_MAX_YEAR;
  const includeUnofficial = options?.includeUnofficial === true;
  const $ = load(html);

  const pageHeadingText = cleanCell($('h1, h2, title').text());
  const pageDefaultYear = options?.defaultYear ?? extractYear(pageHeadingText, null);
  const pageHost = new URL(pageUrl).hostname;

  const seen = new Set<string>();
  const links: NeCountyResultLink[] = [];

  $('a[href]').each((_, anchor) => {
    const rawHref = ($(anchor).attr('href') ?? '').trim();
    if (
      rawHref === '' ||
      rawHref.startsWith('#') ||
      /^javascript:/iu.test(rawHref) ||
      /^mailto:/iu.test(rawHref)
    ) {
      return;
    }

    let resolved: URL;
    try {
      resolved = new URL(rawHref, pageUrl);
    } catch {
      return;
    }
    if (resolved.protocol !== 'https:') return;
    if (!isAllowedHost(resolved.hostname, pageHost, options?.allowedHosts)) return;

    const anchorText = cleanCell($(anchor).text()).replace(/\s+/gu, ' ');
    const format = detectLinkFormat(resolved.pathname, anchorText);
    if (format === null) return;

    const row = $(anchor).closest('tr');
    const rowText =
      row.length > 0
        ? row
            .children('td, th')
            .toArray()
            .map((cell) => cleanCell($(cell).text()).replace(/\s+/gu, ' '))
            .filter((cell) => cell !== '')
            .join(' ')
        : cleanCell($(anchor).closest('li, p, div').text()).replace(/\s+/gu, ' ');

    const decodedPath = decodeURIComponent(resolved.pathname);
    const combinedContext = `${rowText} ${anchorText} ${decodedPath}`;
    const status = detectOfficialStatus(combinedContext);
    if (!includeUnofficial && status === 'unofficial') return;

    const year = extractYear(`${anchorText} ${decodedPath}`, extractYear(rowText, pageDefaultYear));
    if (year === null || year < minYear || year > maxYear) return;

    let rawCounty = '';
    if (row.length > 0) {
      const firstCell = cleanCell(row.children('td, th').first().text()).replace(/\s+/gu, ' ');
      if (
        firstCell !== '' &&
        !/^(?:county|official|unofficial|general|primary|202\d)/iu.test(firstCell)
      ) {
        rawCounty = firstCell;
      }
    }
    if (rawCounty === '') {
      const pathMatch = PATH_COUNTY_RE.exec(decodedPath);
      if (pathMatch?.[1] !== undefined) {
        rawCounty = splitCamelCounty(pathMatch[1]);
      }
    }
    if (rawCounty === '') {
      const hostCounty = /^([a-z]+)countyne\.gov$/iu.exec(
        resolved.hostname.replace(/^elections\./iu, ''),
      );
      if (hostCounty?.[1] !== undefined) {
        rawCounty = hostCounty[1].charAt(0).toUpperCase() + hostCounty[1].slice(1);
      }
    }
    if (rawCounty === '') {
      const textCounty = /\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\s+County\b/u.exec(combinedContext);
      if (textCounty?.[1] !== undefined) {
        rawCounty = textCounty[1];
      }
    }

    const county = normalizeNeCountyName(rawCounty);
    if (county === '') return;

    const pathSlugMatch = PATH_COUNTY_RE.exec(decodedPath);
    const countySlug = pathSlugMatch?.[1] ?? neCountySlug(county);
    const electionKind = detectElectionKind(`${anchorText} ${decodedPath} ${rowText}`);
    const electionDate = neElectionDate(year, electionKind);
    const updatedMatch = UPDATED_AT_RE.exec(rowText);
    const updatedAt = updatedMatch?.[1] ?? null;

    const urlStr = resolved.toString();
    const dedupeKey = `${countySlug.toLowerCase()}|${String(year)}|${electionKind}|${urlStr}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);

    links.push({
      county,
      countySlug,
      year,
      electionKind,
      electionDate,
      format,
      url: urlStr,
      status,
      updatedAt,
    });
  });

  return links.sort(
    (a, b) =>
      b.year - a.year ||
      a.county.localeCompare(b.county) ||
      a.electionKind.localeCompare(b.electionKind) ||
      a.url.localeCompare(b.url),
  );
}

/**
 * Generates canonical historical General (and optional Primary) PDF URLs on
 * `countyelectionresults.nebraska.gov` for a Nebraska county across 2020-2026.
 */
export function buildNeHistoricalPdfLinks(
  county: string,
  options?: {
    readonly countySlug?: string | undefined;
    readonly years?: readonly number[] | undefined;
    readonly includePrimary?: boolean | undefined;
  },
): readonly NeCountyResultLink[] {
  const normalizedCounty = normalizeNeCountyName(county);
  if (normalizedCounty === '') return [];
  const slug = options?.countySlug ?? neCountySlug(normalizedCounty);
  const years = options?.years ?? NE_GENERAL_YEARS;
  const out: NeCountyResultLink[] = [];
  for (const year of years) {
    if (year < NE_MIN_YEAR || year > NE_MAX_YEAR) continue;
    out.push({
      county: normalizedCounty,
      countySlug: slug,
      year,
      electionKind: 'general',
      electionDate: neElectionDate(year, 'general'),
      format: 'pdf',
      url: `${NE_COUNTY_INDEX_URL}election_files/${encodeURIComponent(slug)}/${String(year)}_General_official_results.pdf`,
      status: 'official',
      updatedAt: null,
    });
    if (options?.includePrimary === true) {
      out.push({
        county: normalizedCounty,
        countySlug: slug,
        year,
        electionKind: 'primary',
        electionDate: neElectionDate(year, 'primary'),
        format: 'pdf',
        url: `${NE_COUNTY_INDEX_URL}election_files/${encodeURIComponent(slug)}/${String(year)}_Primary_official_results.pdf`,
        status: 'official',
        updatedAt: null,
      });
    }
  }
  return out;
}

// --- Nebraska County HTML Summary Table Parser ---------------------------------------------------

const VOTE_INT_RE = /^\d{1,3}(?:,\d{3})*$|^\d+$/u;
const PCT_RE = /^\d{1,3}(?:\.\d+)?%$/u;
const HTML_TOTAL_VOTES_RE = /^(?:Total\s+Votes\s+Cast|Total\s+Votes|Cast\s+Votes|Total)$/iu;
const HTML_CONTEST_TOTALS_RE = /^Contest\s+Totals?$/iu;
const HTML_OVER_UNDER_RE =
  /^(?:Over\s*votes?|Under\s*votes?|Blanks?|Blank\s+Ballots|Times\s+Cast|Registered\s+Voters|Ballots\s+Cast)$/iu;
const HTML_NO_CANDIDATE_FILED_RE = /^No\s+Candidate(?:s)?(?:\s+Filed)?(?:\s+On\s+Ballot)?$/iu;
const HTML_WRITEIN_AGG_RE =
  /^(?:Write-?In\s+Totals?|Total\s+Write-?Ins?|Write-?Ins?|Write-?In\s+Votes|Not\s+Assigned|Unresolved\s+Write-?In(?:s)?|Scattered|Scattering)$/iu;
const HTML_NAMED_WRITEIN_RE =
  /^(?:Write-?In\s*[:–—-]\s*(?<nameA>.+)|(?<nameB>.+?)\s*\(Write-?In\))$/iu;
const HTML_QUESTION_CHOICES: ReadonlySet<string> = new Set([
  'YES',
  'NO',
  'FOR',
  'AGAINST',
  'RETAIN',
  'DO NOT RETAIN',
  'FOR RETENTION',
  'AGAINST RETENTION',
  'APPROVE',
  'REJECT',
]);
const HTML_MEASURE_TITLE_RE =
  /\b(?:constitutional\s+amendment|ballot\s+(?:question|measure|issue)|proposition|referendum|bond\s+issue|levy|dissolve|retain)\b/iu;

function parseHtmlInt(raw: string): number | null {
  const cleaned = cleanCell(raw);
  if (!VOTE_INT_RE.test(cleaned)) return null;
  return Number(cleaned.replaceAll(',', ''));
}

function splitCandidatePartyText(
  rawName: string,
  explicitPartyCell: string | null,
): { readonly name: string; readonly partyText: string | null } {
  const cleaned = cleanCell(rawName).replace(/\s+/gu, ' ');
  const explicitParty = normalizePartyCode(explicitPartyCell);
  if (explicitParty !== null) {
    const stripped = cleaned
      .replace(/^(?:REP|DEM|LIB|IND|NP|NON)\s+/u, '')
      .replace(
        /\s*\((?:REP|DEM|LIB|IND|NP|NON|Republican|Democratic|Libertarian|Independent|Non-?Partisan)\)$/iu,
        '',
      )
      .trim();
    return { name: stripped, partyText: explicitParty };
  }
  const prefix = /^(?<party>REP|DEM|LIB|IND|NP|NON)\s+(?<rest>.+)$/u.exec(cleaned);
  if (prefix?.groups?.['party'] !== undefined && prefix.groups['rest'] !== undefined) {
    return {
      name: prefix.groups['rest'].trim(),
      partyText: normalizePartyCode(prefix.groups['party']),
    };
  }
  const paren =
    /^(?<rest>.+?)\s*\((?<party>REP|DEM|LIB|IND|NP|NON|Republican|Democratic|Libertarian|Independent|Non-?Partisan)\)$/iu.exec(
      cleaned,
    );
  if (paren?.groups?.['party'] !== undefined && paren.groups['rest'] !== undefined) {
    return {
      name: paren.groups['rest'].trim(),
      partyText: normalizePartyCode(paren.groups['party']),
    };
  }
  return { name: cleaned, partyText: null };
}

function findVotesColumnIndex(headerCells: readonly string[]): number {
  const idx = headerCells.findIndex((c) =>
    /^(?:total(?:\s+votes)?|votes?|total\s+ballots)$/iu.test(c),
  );
  return idx;
}

function findPartyColumnIndex(headerCells: readonly string[]): number {
  return headerCells.findIndex((c) => /^party$/iu.test(c));
}

function findCandidateColumnIndex(headerCells: readonly string[]): number {
  const idx = headerCells.findIndex((c) => /^(?:candidate|choice|name)$/iu.test(c));
  return idx === -1 ? 0 : idx;
}

/**
 * Parses a Nebraska county HTML summary results page (e.g. Electionware HTML export or Hall County
 * plain HTML results table) into verified `ContestTally` records.
 * Enforces the election-night guard, preserves `REP`/`DEM` party marks, skips ballot questions and
 * blank files, and withholds any contest failing arithmetic self-verification.
 */
export function parseNeCountyHtmlSummary(
  html: string,
  options: NeCountyParseOptions,
): NeCountyParseResult {
  const county = normalizeNeCountyName(options.county);
  const trimmedHtml = html.trim();
  if (trimmedHtml === '') {
    return {
      county,
      format: 'html',
      status: 'skipped_blank_file',
      certification: null,
      electionLabel: options.electionLabel ?? null,
      tallies: [],
      contests: [],
      withheld: [],
      skippedBallotQuestions: 0,
    };
  }

  const $ = load(trimmedHtml);
  const fullText = cleanCell($('body').text() || $.root().text()).replace(/\s+/gu, ' ');
  if (fullText === '') {
    return {
      county,
      format: 'html',
      status: 'skipped_blank_file',
      certification: null,
      electionLabel: options.electionLabel ?? null,
      tallies: [],
      contests: [],
      withheld: [],
      skippedBallotQuestions: 0,
    };
  }

  const certification = evaluateCanvassCertification(fullText, {
    requireExplicitCertification: options.requireExplicitCertification,
  });
  if (!certification.accepted) {
    return {
      county,
      format: 'html',
      status: 'skipped_unofficial',
      certification,
      electionLabel: options.electionLabel ?? null,
      tallies: [],
      contests: [],
      withheld: [],
      skippedBallotQuestions: 0,
    };
  }

  const detectedLabelMatch =
    /\b((?:20\d{2}\s+)?(?:General|Primary|Special)\s+Election(?:\s+20\d{2})?)\b/iu.exec(fullText);
  const electionLabel = options.electionLabel ?? detectedLabelMatch?.[1]?.trim() ?? null;
  const skipQuestions = options.skipBallotQuestions !== false;

  const contests: CanvassContestRecord[] = [];
  const withheld: WithheldCanvassContest[] = [];
  let skippedBallotQuestions = 0;

  $('table').each((_, tableEl) => {
    const table = $(tableEl);
    // Determine contest title from caption, preceding heading, or top spanning header row.
    let rawHeading = cleanCell(table.children('caption').first().text()).replace(/\s+/gu, ' ');
    let magnitude: number | null = parseVoteFor(rawHeading);

    if (rawHeading === '') {
      let prev = table.prev();
      for (let hops = 0; hops < 3 && prev.length > 0; hops += 1) {
        const tag = prev.prop('tagName')?.toLowerCase() ?? '';
        const text = cleanCell(prev.text()).replace(/\s+/gu, ' ');
        if (text !== '') {
          const vf = parseVoteFor(text);
          if (vf !== null && stripVoteForClause(text) === '') {
            if (magnitude === null) magnitude = vf;
          } else if (
            tag === 'h1' ||
            tag === 'h2' ||
            tag === 'h3' ||
            tag === 'h4' ||
            tag === 'h5' ||
            prev.hasClass('contest-title') ||
            prev.hasClass('race-title')
          ) {
            rawHeading = text;
            if (magnitude === null) magnitude = parseVoteFor(text);
            break;
          }
        }
        prev = prev.prev();
      }
    }

    const rows = table.find('tr').toArray();
    if (rows.length === 0) return;

    let candCol = 0;
    let partyCol = -1;
    let votesCol = -1;
    let printedTotalVotes: number | null = null;
    let contestTotals: number | null = null;
    let overUnderSum = 0;
    let sawOverUnder = false;
    let sawNoCandidateFiled = false;
    let writeInTotal = 0;
    const candidates: {
      readonly name: string;
      readonly partyText: string | null;
      readonly votes: number;
      readonly writeIn: boolean;
    }[] = [];

    for (const tr of rows) {
      const cellEls = $(tr).children('th, td').toArray();
      const cells = cellEls.map((c) => cleanCell($(c).text()).replace(/\s+/gu, ' '));
      if (cells.length === 0 || cells.every((c) => c === '')) continue;

      // Single-cell header/subheading row inside the table (contest title or Vote For N).
      if (cells.length === 1) {
        const solo = cells[0] ?? '';
        const soloVf = parseVoteFor(solo);
        if (soloVf !== null && stripVoteForClause(solo) === '') {
          magnitude = soloVf;
        } else if (rawHeading === '' && !HTML_TOTAL_VOTES_RE.test(solo)) {
          rawHeading = solo;
          if (magnitude === null) magnitude = parseVoteFor(solo);
        }
        continue;
      }

      // Column header row (`Candidate | Party | Total Votes | %`).
      const isHeaderRow =
        cellEls.every((c) => c.tagName.toLowerCase() === 'th') ||
        cells.some((c) => /^(?:candidate|choice)$/iu.test(c));
      if (isHeaderRow && cells.every((c) => parseHtmlInt(c) === null)) {
        candCol = findCandidateColumnIndex(cells);
        partyCol = findPartyColumnIndex(cells);
        votesCol = findVotesColumnIndex(cells);
        continue;
      }

      const label = cells[candCol] ?? cells[0] ?? '';
      if (label === '') continue;

      // Locate the vote integer cell (using header votesCol, else first non-percent integer cell).
      let votes: number | null = null;
      if (votesCol !== -1 && votesCol < cells.length) {
        votes = parseHtmlInt(cells[votesCol] ?? '');
      }
      if (votes === null) {
        for (let i = 0; i < cells.length; i += 1) {
          if (i === candCol || i === partyCol) continue;
          const cellText = cells[i] ?? '';
          if (PCT_RE.test(cellText)) continue;
          const parsed = parseHtmlInt(cellText);
          if (parsed !== null) {
            votes = parsed;
            break;
          }
        }
      }
      if (votes === null) continue;

      if (HTML_TOTAL_VOTES_RE.test(label)) {
        printedTotalVotes = votes;
        continue;
      }
      if (HTML_CONTEST_TOTALS_RE.test(label)) {
        contestTotals = votes;
        continue;
      }
      if (HTML_OVER_UNDER_RE.test(label)) {
        if (/^(?:Over|Under)/iu.test(label)) {
          overUnderSum += votes;
          sawOverUnder = true;
        }
        continue;
      }
      if (HTML_NO_CANDIDATE_FILED_RE.test(label)) {
        sawNoCandidateFiled = true;
        continue;
      }
      if (HTML_WRITEIN_AGG_RE.test(label)) {
        writeInTotal += votes;
        continue;
      }

      const namedWi = HTML_NAMED_WRITEIN_RE.exec(label);
      const namedWiRaw = namedWi?.groups?.['nameA'] ?? namedWi?.groups?.['nameB'];
      const explicitParty = partyCol !== -1 ? (cells[partyCol] ?? null) : null;

      if (namedWiRaw !== undefined) {
        const { name, partyText } = splitCandidatePartyText(namedWiRaw, explicitParty);
        if (name !== '') {
          candidates.push({ name, partyText, votes, writeIn: true });
        }
        continue;
      }

      const { name, partyText } = splitCandidatePartyText(label, explicitParty);
      if (name !== '') {
        candidates.push({ name, partyText, votes, writeIn: false });
      }
    }

    if (
      rawHeading === '' ||
      (candidates.length === 0 && writeInTotal === 0 && !sawNoCandidateFiled)
    )
      return;

    const contestName = stripVoteForClause(rawHeading);
    const flags = extractContestFlags(rawHeading);
    if (skipQuestions) {
      const ballotNames = candidates.filter((c) => !c.writeIn).map((c) => c.name.toUpperCase());
      if (
        HTML_MEASURE_TITLE_RE.test(contestName) ||
        (ballotNames.length > 0 && ballotNames.every((n) => HTML_QUESTION_CHOICES.has(n)))
      ) {
        skippedBallotQuestions += 1;
        return;
      }
    }

    if (printedTotalVotes === null && contestTotals !== null) {
      printedTotalVotes = sawOverUnder ? contestTotals - overUnderSum : contestTotals;
    }

    const acc = new ContestAccumulator(contestName, {
      districtText: null,
      partyText: null,
      electionLabel,
    });
    if (magnitude !== null && magnitude > 0) {
      acc.magnitudes.add(magnitude);
    }
    for (const candidate of candidates) {
      acc.add({
        choice: candidate.name,
        namedWriteIn: candidate.writeIn ? candidate.name : null,
        partyText: candidate.partyText,
        votes: candidate.votes,
        place: county || null,
        magnitude,
      });
    }
    acc.writeInTotal += writeInTotal;

    const baseTally = acc.tally(NE_COUNTY_SOURCE_ID, county || null);
    const hasBallotCandidate = baseTally.candidates.some((candidate) => !candidate.writeIn);
    const tally: ContestTally =
      !hasBallotCandidate &&
      (sawNoCandidateFiled || baseTally.writeInTotal > 0 || baseTally.candidates.length > 0)
        ? { ...baseTally, noBallotCandidate: true }
        : baseTally;
    const computedTotalVotes =
      tally.candidates.reduce((sum, c) => sum + c.votes, 0) + tally.writeInTotal;

    if (printedTotalVotes !== null) {
      if (computedTotalVotes === printedTotalVotes) {
        contests.push({
          tally,
          flags,
          printedTotalVotes,
          computedTotalVotes,
          verification: 'verified',
        });
      } else {
        withheld.push({
          contestName: tally.contestName,
          districtText: tally.districtText,
          partyText: tally.partyText,
          flags,
          printedTotalVotes,
          computedTotalVotes,
          delta: computedTotalVotes - printedTotalVotes,
          verification: 'withheld_arithmetic_mismatch',
          tally,
        });
      }
    } else if (options.requirePrintedTotal === true) {
      withheld.push({
        contestName: tally.contestName,
        districtText: tally.districtText,
        partyText: tally.partyText,
        flags,
        printedTotalVotes: null,
        computedTotalVotes,
        delta: null,
        verification: 'withheld_no_total',
        tally,
      });
    } else {
      contests.push({
        tally,
        flags,
        printedTotalVotes: null,
        computedTotalVotes,
        verification: 'unverified_no_total',
      });
    }
  });

  return {
    county,
    format: 'html',
    status: 'ok',
    certification,
    electionLabel,
    tallies: sortTallies(contests.map((c) => c.tally)),
    contests,
    withheld,
    skippedBallotQuestions,
  };
}

const NE_PROJECT_HEADER_RE =
  /^NE\s+[A-Za-z .'-]+\s+\d{6}\s+(?:General|Primary|Special)\s+Election(?:_[\w\s]+)?$/iu;
const NE_DATE_COUNTY_RE =
  /^(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+\d{4}\b.*$/iu;
const NE_STATEWIDE_ELECTION_RE =
  /^Nebraska\s+Statewide\s+(?:General|Primary|Special)\s+Election$/iu;
const NE_COUNTY_ELECTION_HEADER_RE =
  /^(?:20\d{2}\s+)?(?:General|Primary|Special)\s+Election\s*[-–—]\s*[A-Za-z .'-]+County$/iu;
const NUMERIC_STAT_LINE_RE = /^[\d,\s.%-]+$/u;
const PAGE_OF_RE = /\b(?:Page\s+)?(\d+)\s+of\s+(\d+)$/iu;

/**
 * Cleans raw extracted lines from a Nebraska county Electionware PDF before universal canvass
 * parsing: truncates any precinct-by-precinct report appended after a complete county-wide
 * summary, strips Electionware project and date-county page headers, removes bare numeric
 * statistics rows, and drops per-page precinct subheaders on Precinct Summary reports so contests
 * merge cleanly across pages.
 */
export function cleanNeCanvassLines(rawLines: readonly string[]): readonly string[] {
  const isPrecinctOnly =
    rawLines.some((line) => /^Precinct\s+Summary\b/iu.test(line)) &&
    !rawLines
      .slice(0, 60)
      .some((line) => /^(?:Election\s+Summary|.*\bGeneral\s+Election\s+Summary)/iu.test(line));

  let maxPageTotalSeen = 0;
  let reachedSummaryEnd = false;
  let cutIndex = rawLines.length;
  for (let i = 0; i < rawLines.length; i += 1) {
    const line = rawLines[i] ?? '';
    if (/Precincts\s+/iu.test(line)) continue;
    const match = PAGE_OF_RE.exec(line);
    if (match?.[1] !== undefined && match[2] !== undefined) {
      const page = Number(match[1]);
      const total = Number(match[2]);
      if (total >= 2 && page === total) {
        reachedSummaryEnd = true;
        maxPageTotalSeen = Math.max(maxPageTotalSeen, total);
      } else if (reachedSummaryEnd && page === 1 && total > maxPageTotalSeen) {
        let start = i;
        while (start > 0 && !/^Summary\s+Results\s+Report/iu.test(rawLines[start] ?? '')) {
          start -= 1;
        }
        cutIndex = start;
        break;
      }
    }
  }

  const sliced = rawLines.slice(0, cutIndex);
  const out: string[] = [];
  for (let i = 0; i < sliced.length; i += 1) {
    const line = sliced[i] ?? '';
    if (
      NE_PROJECT_HEADER_RE.test(line) ||
      NE_STATEWIDE_ELECTION_RE.test(line) ||
      NE_COUNTY_ELECTION_HEADER_RE.test(line) ||
      NUMERIC_STAT_LINE_RE.test(line)
    ) {
      continue;
    }
    if (NE_DATE_COUNTY_RE.test(line)) {
      if (isPrecinctOnly && i + 1 < sliced.length) {
        const next = sliced[i + 1] ?? '';
        if (
          !/^(?:Vote\s+For|TOTAL|STATISTICS|Statistics|Summary|Report\s+generated)/iu.test(next) &&
          !/\d+\s+\d+/u.test(next)
        ) {
          i += 1;
        }
      }
      continue;
    }
    out.push(line);
  }
  return out;
}

/**
 * Parses a Nebraska county canvass PDF by extracting text lines, cleaning Nebraska Electionware
 * headers/footers, and delegating to `parseCountyCanvassLines`.
 * Gracefully skips blank files, image-only scans with no text layer, unreadable/corrupt PDFs,
 * and unofficial reports so batch runs across Nebraska's 87 counties never crash on a single
 * incomplete county file.
 */
export async function parseNeCountyPdfSummary(
  raw: Uint8Array,
  options: NeCountyParseOptions,
): Promise<NeCountyParseResult> {
  const county = normalizeNeCountyName(options.county);
  if (raw.byteLength === 0) {
    return {
      county,
      format: 'pdf',
      status: 'skipped_blank_file',
      certification: null,
      electionLabel: options.electionLabel ?? null,
      tallies: [],
      contests: [],
      withheld: [],
      skippedBallotQuestions: 0,
    };
  }

  const runOcrFallback = async (): Promise<NeCountyParseResult> => {
    const ocrResult = await parseNeCountyScannedPdf(raw, {
      county,
      electionLabel: options.electionLabel,
      skipBallotQuestions: options.skipBallotQuestions,
      ocrOptions: options.ocrOptions,
    });
    return {
      county,
      format: 'pdf',
      status: ocrResult.status,
      certification: ocrResult.certification,
      electionLabel: ocrResult.electionLabel,
      tallies: ocrResult.tallies,
      contests: ocrResult.contests,
      withheld: ocrResult.withheld,
      skippedBallotQuestions: ocrResult.skippedBallotQuestions,
      usedOcr: true,
    };
  };

  try {
    const rawLines = await extractCanvassPdfLines(raw, { sourceId: NE_COUNTY_SOURCE_ID });
    if (rawLines.length === 0) {
      if (options.ocrFallback === true) {
        return await runOcrFallback();
      }
      return {
        county,
        format: 'pdf',
        status: 'skipped_scan_no_text',
        certification: null,
        electionLabel: options.electionLabel ?? null,
        tallies: [],
        contests: [],
        withheld: [],
        skippedBallotQuestions: 0,
      };
    }
    const cleanedLines = cleanNeCanvassLines(rawLines);
    const parsed = parseCountyCanvassLines(cleanedLines, {
      sourceId: NE_COUNTY_SOURCE_ID,
      jurisdictionText: county || null,
      electionLabel: options.electionLabel,
      requireExplicitCertification: options.requireExplicitCertification,
      requirePrintedTotal: options.requirePrintedTotal,
      skipBallotQuestions: options.skipBallotQuestions,
    });
    return {
      county,
      format: 'pdf',
      status: 'ok',
      certification: parsed.certification,
      electionLabel: parsed.electionLabel,
      tallies: parsed.tallies,
      contests: parsed.contests,
      withheld: parsed.withheld,
      skippedBallotQuestions: parsed.skippedBallotQuestions,
    };
  } catch (error) {
    if (error instanceof ResultsFormatError) {
      if (error.message.includes('election-night guard')) {
        return {
          county,
          format: 'pdf',
          status: 'skipped_unofficial',
          certification: {
            accepted: false,
            certified: false,
            reason: 'rejected_unofficial',
          },
          electionLabel: options.electionLabel ?? null,
          tallies: [],
          contests: [],
          withheld: [],
          skippedBallotQuestions: 0,
        };
      }
      if (error.message.includes('no extractable text')) {
        if (options.ocrFallback === true) {
          return runOcrFallback();
        }
        return {
          county,
          format: 'pdf',
          status: 'skipped_scan_no_text',
          certification: null,
          electionLabel: options.electionLabel ?? null,
          tallies: [],
          contests: [],
          withheld: [],
          skippedBallotQuestions: 0,
        };
      }
      if (error.message.includes('not a readable PDF')) {
        return {
          county,
          format: 'pdf',
          status: 'skipped_corrupt_pdf',
          certification: null,
          electionLabel: options.electionLabel ?? null,
          tallies: [],
          contests: [],
          withheld: [],
          skippedBallotQuestions: 0,
        };
      }
    }
    throw error;
  }
}

/** Unified dispatcher for Nebraska county HTML and PDF election result files. */
export async function parseNeCountyResultFile(
  raw: Uint8Array,
  format: NeLinkFormat,
  options: NeCountyParseOptions,
): Promise<NeCountyParseResult> {
  if (format === 'pdf') {
    return parseNeCountyPdfSummary(raw, options);
  }
  return parseNeCountyHtmlSummary(decodeText(raw), options);
}

// --- County-Scoped Contest Resolution ------------------------------------------------------------

const NE_SPECIAL_CONTEST_TITLE_RE =
  /\b(?:unexpired|partial\s+term|special\s+election\s+for|to\s+fill\s+(?:a\s+|the\s+)?vacancy)\b/iu;

/**
 * Resolves a Nebraska county-scoped contest tally strictly onto active local units belonging to
 * the reporting county using Nebraska's contest map (`contest-maps/ne.ts`). Statewide, federal,
 * and legislative (`state:NE`) offices are excluded so single-county returns never overwrite
 * statewide totals; multi-county local units (school districts, ESUs, community colleges, NRDs,
 * and PPDs) resolve to their shared office slug and flow through the multi-county aggregator.
 */
export function resolveNeCounty(
  tally: ContestTally,
  electionDate: string,
  sourceUrl: string,
  parse: ParseContext,
  source: ResultContestSource,
  inventory: InventoryResolveContext,
): ResolvedResultContest | null {
  if (
    parse.state !== 'NE' ||
    source.id !== NE_COUNTY_SOURCE_ID ||
    source.severalPerDate !== true ||
    source.countyScoped !== true ||
    electionDate > parse.today
  ) {
    return null;
  }
  const hasResolvableEntries =
    tally.candidates.some((candidate) => !candidate.writeIn || candidate.isWinner === true) ||
    tally.candidates.some((candidate) => candidate.writeIn && candidate.votes > 0) ||
    tally.writeInTotal > 0 ||
    tally.noBallotCandidate === true;
  if (!hasResolvableEntries) {
    return null;
  }

  const countyFips = siteCountyFips(tally.jurisdictionText, inventory.units);
  if (countyFips === null || !/^31\d{3}$/u.test(countyFips)) {
    return null;
  }

  const allowedUnitKeys = new Set<string>();
  for (const unit of inventory.units) {
    if (unit.active && unit.key !== 'state:NE' && unit.countyGeoids.includes(countyFips)) {
      allowedUnitKeys.add(unit.key);
    }
  }
  if (allowedUnitKeys.size === 0) {
    return null;
  }

  const scopedParse: ParseContext = {
    ...parse,
    jurisdictions: parse.jurisdictions.filter((unit) => allowedUnitKeys.has(unit.key)),
    offices: parse.offices.filter(
      (office) => !office.placeholder && allowedUnitKeys.has(office.jurisdictionKey),
    ),
  };

  const officeSlug = resolveNe(contestRow('NE', tally, electionDate, sourceUrl), scopedParse);
  if (officeSlug === null) {
    return null;
  }

  const calendar = parse.elections.filter(
    (election) => election.officeSlug === officeSlug && election.date === electionDate,
  );
  if (NE_SPECIAL_CONTEST_TITLE_RE.test(tally.contestName)) {
    const special = calendar.find(
      (election) => election.kind === 'special' && election.party === null,
    );
    return {
      officeSlug,
      kind: 'special',
      party: null,
      electionKey: special?.key ?? null,
    };
  }
  const chosen = calendar.length === 1 ? calendar[0] : calendar.find((e) => e.party === null);
  if (chosen !== undefined) {
    return {
      officeSlug,
      kind: chosen.kind,
      party: chosen.party,
      electionKey: chosen.key,
    };
  }
  const kind = kindFromSource('NE', tally, electionDate, parse, source.id);
  if (kind === null) {
    return null;
  }
  return {
    officeSlug,
    kind,
    party: null,
    electionKey: null,
  };
}

// --- StateResultsSource Registration -------------------------------------------------------------

/** Looks up a Nebraska index county entry by county display name, slug, or 5-digit FIPS. */
export function lookupNeCountyEntry(nameOrFips: string): NeCountyIndexEntry | null {
  const trimmed = nameOrFips.trim();
  if (/^31\d{3}$/u.test(trimmed)) {
    return NE_COUNTY_BY_FIPS.get(trimmed) ?? null;
  }
  const norm = normalizeNeCountyName(trimmed).toLowerCase();
  return (
    NE_COUNTY_BY_KEY.get(trimmed.toLowerCase()) ??
    NE_COUNTY_BY_KEY.get(norm) ??
    NE_COUNTY_BY_KEY.get(trimmed.replace(/[^A-Za-z0-9]/gu, '').toLowerCase()) ??
    null
  );
}

/** Canonical official PDF URL on `countyelectionresults.nebraska.gov` for a county and year. */
export function neCountyOfficialPdfUrl(
  entry: Pick<NeCountyIndexEntry, 'indexSlug'>,
  year: number,
  kind: 'general' | 'primary' = 'general',
): string {
  const kindLabel = kind === 'primary' ? 'Primary' : 'General';
  return `${NE_COUNTY_INDEX_URL}election_files/${encodeURIComponent(entry.indexSlug)}/${String(year)}_${kindLabel}_official_results.pdf`;
}

/**
 * Secondary county-site results index URL (`<origin>/election-office/local-election-results`)
 * used when a Nebraska county publishes its local results archive on its own `.ne.gov` or
 * `*countyne.gov` website in addition to or instead of `countyelectionresults.nebraska.gov`.
 */
export function neCountySiteResultsPageUrl(countySiteUrl: string): string | null {
  try {
    const parsed = new URL(countySiteUrl);
    if (parsed.protocol !== 'https:') return null;
    if (!/(?:countyne\.gov|\.ne\.gov)$/iu.test(parsed.hostname)) return null;
    return `${parsed.origin}/election-office/local-election-results`;
  } catch {
    return null;
  }
}

/** Stored bucket filename for one Nebraska county export (`<countyFips>-<slug>-<date>.<ext>`). */
export function neCountyStoredFileName(
  entry: Pick<NeCountyIndexEntry, 'countyFips' | 'indexSlug'>,
  date: string,
  format: NeLinkFormat,
): string {
  const slug = entry.indexSlug.toLowerCase().replace(/[^a-z0-9]+/gu, '-');
  return `${entry.countyFips}-${slug}-${date}.${format}`;
}

/** Resolves county metadata and file format from a stored export's key or URL. */
export function neCountyMetaFromStored(stored: Pick<StoredExport, 'objectKey' | 'url'>): {
  readonly county: string;
  readonly countyFips: string | null;
  readonly format: NeLinkFormat;
} | null {
  const base = stored.objectKey.split('/').at(-1) ?? '';
  const fips = /^(31\d{3})-/u.exec(base)?.[1];
  const lowerUrl = stored.url.toLowerCase();
  const format: NeLinkFormat =
    lowerUrl.endsWith('.html') || lowerUrl.endsWith('.htm') || base.endsWith('.html')
      ? 'html'
      : 'pdf';
  if (fips !== undefined) {
    const entry = NE_COUNTY_BY_FIPS.get(fips);
    if (entry !== undefined) {
      return { county: entry.county, countyFips: entry.countyFips, format };
    }
  }
  try {
    const decodedPath = decodeURIComponent(new URL(stored.url).pathname);
    const match = PATH_COUNTY_RE.exec(decodedPath);
    if (match?.[1] !== undefined) {
      const entry =
        lookupNeCountyEntry(splitCamelCounty(match[1])) ?? lookupNeCountyEntry(match[1]);
      if (entry !== null) {
        return { county: entry.county, countyFips: entry.countyFips, format };
      }
      const normalized = normalizeNeCountyName(splitCamelCounty(match[1]));
      if (normalized !== '') {
        return { county: normalized, countyFips: null, format };
      }
    }
  } catch {
    // Fall through when URL is not parseable.
  }
  return null;
}

function neGeneralYearOfDate(date: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(date)) return null;
  const year = Number(date.slice(0, 4));
  if (!Number.isInteger(year) || year < NE_MIN_YEAR || year % 2 !== 0) return null;
  return novemberElectionDay(year) === date ? year : null;
}

function isUrlUnofficial(url: string): boolean {
  return /\b(?:unofficial|preliminary|incomplete|draft)\b/iu.test(decodeURIComponent(url));
}

function officialTargetsForDate(
  date: string,
  indexLinks: readonly NeCountyResultLink[] | null,
): readonly {
  readonly entry: NeCountyIndexEntry;
  readonly url: string;
  readonly format: NeLinkFormat;
}[] {
  const year = neGeneralYearOfDate(date);
  const matchingIndex =
    indexLinks?.filter((link) => link.electionDate === date && link.status !== 'unofficial') ?? [];

  if (matchingIndex.length > 0) {
    const targets: { entry: NeCountyIndexEntry; url: string; format: NeLinkFormat }[] = [];
    for (const link of matchingIndex) {
      const entry = lookupNeCountyEntry(link.countySlug) ?? lookupNeCountyEntry(link.county);
      if (entry === null) continue;
      if (date === '2026-11-03' && entry.form2026 !== 'pdf_text') continue;
      targets.push({ entry, url: link.url, format: link.format });
    }
    return targets;
  }

  if (year === null) return [];
  const counties =
    date === '2026-11-03'
      ? NE_COUNTY_INDEX_COUNTIES.filter((entry) => entry.form2026 === 'pdf_text')
      : NE_COUNTY_INDEX_COUNTIES;
  return counties.map((entry) => ({
    entry,
    url: neCountyOfficialPdfUrl(entry, year, 'general'),
    format: 'pdf' as const,
  }));
}

export const neCountyResults: StateResultsSource = {
  id: NE_COUNTY_SOURCE_ID,
  state: 'NE',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: null,
  severalPerDate: true,
  countyScoped: true,
  backfillListedDates: true,
  parserVersion: 4,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    const dates = new Set<string>(NE_COUNTY_GENERAL_DATES);
    try {
      const page = await fetchPage(ctx, neCountyResults, NE_COUNTY_INDEX_URL);
      if (page !== null) {
        const links = parseNeCountyIndexHtml(decodeText(page.bytes), NE_COUNTY_INDEX_URL, {
          maxYear: Math.max(NE_MAX_YEAR, Number(ctx.today.slice(0, 4))),
        });
        for (const link of links) {
          if (link.electionDate !== null) dates.add(link.electionDate);
        }
      }
    } catch (error) {
      if (
        !(error instanceof FetcherUnavailableError) &&
        !(error instanceof ForbiddenHostError) &&
        !(error instanceof ResultsFetchError)
      ) {
        throw error;
      }
    }
    return [...dates].sort();
  },

  expectedExportUrls(date: string): readonly string[] {
    if (date !== '2026-11-03') return [];
    return officialTargetsForDate(date, null).map((target) => target.url);
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    let indexLinks: readonly NeCountyResultLink[] | null = null;
    try {
      const page = await fetchPage(ctx, neCountyResults, NE_COUNTY_INDEX_URL);
      if (page !== null) {
        indexLinks = parseNeCountyIndexHtml(decodeText(page.bytes), NE_COUNTY_INDEX_URL, {
          maxYear: Math.max(NE_MAX_YEAR, Number(ctx.today.slice(0, 4))),
        });
      }
    } catch (error) {
      if (error instanceof ForbiddenHostError) throw error;
      if (!(error instanceof ResultsFetchError)) throw error;
    }

    const targets = officialTargetsForDate(date, indexLinks);
    if (targets.length === 0) return null;

    const existing = await listStoredExports(ctx, neCountyResults);
    const previousByUrl = new Map<string, StoredExport>(
      existing.filter((item) => item.date === date).map((item) => [item.url, item] as const),
    );

    let first: StoredExport | null = null;
    for (const target of targets) {
      if (isUrlUnofficial(target.url)) continue;
      try {
        const stored = await downloadExport(ctx, neCountyResults, {
          date,
          url: target.url,
          fileName: neCountyStoredFileName(target.entry, date, target.format),
          previous:
            previousByUrl.get(target.url) ?? (previous?.url === target.url ? previous : null),
          notPublished: [404],
        });
        first ??= stored;
      } catch (error) {
        if (error instanceof ForbiddenHostError) {
          ctx.log.warn('results_export.refused', {
            state: 'NE',
            source: NE_COUNTY_SOURCE_ID,
            county: target.entry.county,
            host: error.host,
          });
          continue;
        }
        if (error instanceof ResultsFetchError) {
          ctx.log.warn('results_export.fetch_failed', {
            state: 'NE',
            source: NE_COUNTY_SOURCE_ID,
            county: target.entry.county,
            error: error.name,
          });
          continue;
        }
        throw error;
      }
    }
    return first;
  },

  async parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
    if (isUrlUnofficial(stored.url)) return [];
    const meta = neCountyMetaFromStored(stored);
    if (meta === null) {
      throw new ResultsFormatError(
        NE_COUNTY_SOURCE_ID,
        'cannot determine Nebraska county for stored export',
      );
    }
    const parsed = await parseNeCountyResultFile(raw, meta.format, {
      county: meta.county,
      requireExplicitCertification: false,
      skipBallotQuestions: true,
    });
    return parsed.status === 'ok' ? parsed.tallies : [];
  },

  async parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    const looksPdf =
      raw.length >= 4 && raw[0] === 0x25 && raw[1] === 0x50 && raw[2] === 0x44 && raw[3] === 0x46;
    const parsed = await parseNeCountyResultFile(raw, looksPdf ? 'pdf' : 'html', {
      county: '',
      requireExplicitCertification: false,
      skipBallotQuestions: true,
    });
    return parsed.status === 'ok' ? parsed.tallies : [];
  },

  async certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    if (isUrlUnofficial(stored.url)) return false;
    const meta = neCountyMetaFromStored(stored);
    if (meta === null) return false;
    try {
      const parsed = await parseNeCountyResultFile(raw, meta.format, {
        county: meta.county,
        requireExplicitCertification: false,
        skipBallotQuestions: true,
      });
      return (
        parsed.status === 'ok' &&
        parsed.tallies.length > 0 &&
        parsed.certification?.accepted === true &&
        parsed.certification.certified
      );
    } catch {
      return false;
    }
  },
};

export const SOURCE: StateResultsSource = neCountyResults;
