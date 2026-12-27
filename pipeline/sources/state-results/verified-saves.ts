// Read-only attachments to the results store. A hand save's sidecar proves neither origin nor
// completeness. These are the hashes of the original exports, never the shortened test samples.
// Each reviewed entry binds the whole file to its source URL, date and ballot. No requests.
import { REVIEWED_RETURNS } from './reviewed-returns.ts';
import { createHash } from 'node:crypto';
import type { OwnerSaveEntry } from '@citizenrun/shared';
import { bucketKeys } from '../../lib/bucket.ts';
import type { RunContext } from '../../lib/runner.ts';
import { readOwnerSavesIndex } from '../../owner-saves/index-file.ts';
import { extOf } from '../../owner-saves/match.ts';
import type { ResultsSourceId, StateResultsSource, StoredExport } from './types.ts';

const ITEMS = {
  AK: 'ak-doe-results-precinct',
  FL: 'fl-dos-results-files',
  HI: 'hi-election-results-media',
  LA: 'la-sos-results-workbooks',
  MD: 'md-sbe-results-files',
  ME: 'me-sos-results-workbooks',
  MI: 'mi-sos-results-files',
  MN: 'mn-sos-results-files',
  NE: 'ne-sos-results-exports',
  NH: 'nh-sos-results-workbooks',
  NY: 'ny-sboe-results-workbooks',
  OH: 'oh-sos-results-workbooks',
  OK: 'ok-sos-results-exports',
} as const;

type Reviewed = {
  readonly state: keyof typeof ITEMS;
  readonly source: ResultsSourceId;
  readonly name: string;
  readonly date: string;
  readonly url: string;
  readonly sha256: string;
  readonly fetchedAt: string;
};

/** Original captures. Check each entry against the saved sample metadata and the state's reader. */
export const SAMPLED_EXPORTS: readonly Reviewed[] = [
  {
    state: 'LA',
    source: 'la-results',
    name: 'Election Results (06-27-2026).xlsx',
    date: '2026-06-27',
    url: 'https://s3-us-west-2.amazonaws.com/mediaresults.sos.la.gov/HumanReadableElectionResults/20260627/Election+Results+(06-27-2026).xlsx',
    sha256: 'f16e7cff0bfead552d75fd199c4dc2330afa30f30bb4540d409c05734bf0775c',
    fetchedAt: '2026-12-04T06:05:18.795Z',
  },
  {
    state: 'HI',
    source: 'hi-oe-results',
    name: 'hi-media-2024-general.txt',
    date: '2024-11-05',
    url: 'https://elections.hawaii.gov/wp-content/results/2024%20General/media.txt',
    sha256: 'd0a1cf58c7def1ccca8792c6e6545b9b485c33f893ba95aed59fa060daa9f247',
    fetchedAt: '2026-12-14T15:27:00.000Z',
  },
  {
    state: 'HI',
    source: 'hi-oe-results',
    name: 'hi-media-2026-general.txt',
    date: '2026-11-03',
    url: 'https://elections.hawaii.gov/wp-content/results/2026%20General/media.txt',
    sha256: 'c8cc8576e80bd32161118111e1d353460d0b58a6b0fdd34bddb6e56639ae1a5a',
    fetchedAt: '2026-12-14T15:05:00.000Z',
  },
  {
    state: 'MD',
    source: 'md-sbe-results',
    name: 'All_By_Precinct_2020_General.csv',
    date: '2020-11-03',
    url: 'https://elections.maryland.gov/elections/archive/2020/election_data/All_By_Precinct_2020_General.csv',
    sha256: 'fee5ab062d4f87803dfd360838b0a441f65ba2aa6daed32ebf08556766228e2b',
    fetchedAt: '2026-12-14T15:16:00.000Z',
  },
  {
    state: 'MD',
    source: 'md-sbe-results',
    name: 'GG22_AllPrecincts.csv',
    date: '2022-11-08',
    url: 'https://elections.maryland.gov/elections/archive/2022/election_data/GG22_AllPrecincts.csv',
    sha256: '2110e1768a2aa28cc6020af721934f36c0809530e56475685415d3d7997064ad',
    fetchedAt: '2026-12-14T15:01:00.000Z',
  },
  {
    state: 'MD',
    source: 'md-sbe-results-dem',
    name: 'GP22_AllPrecinctsDemocratic.csv',
    date: '2022-07-19',
    url: 'https://elections.maryland.gov/elections/archive/2022/election_data/GP22_AllPrecinctsDemocratic.csv',
    sha256: '7b70a1b1f951c46d30aefb4e400c811c054e73575d7613d5585c1905892ace36',
    fetchedAt: '2026-12-14T15:20:00.000Z',
  },
  {
    state: 'MD',
    source: 'md-sbe-results-np',
    name: 'GP22_AllPrecinctsNon-partisian.csv',
    date: '2022-07-19',
    url: 'https://elections.maryland.gov/elections/archive/2022/election_data/GP22_AllPrecinctsNon-partisian.csv',
    sha256: '28aea482d9ee8358f68cef9b4f86c2ca65887331c4b57c3191e23768d54d87ef',
    fetchedAt: '2026-12-14T15:19:00.000Z',
  },
];

export const REVIEWED_EXPORTS: readonly Reviewed[] = [...SAMPLED_EXPORTS, ...REVIEWED_RETURNS];

/** Permission to read stored results never grants permission to fetch. */
export function canReadStored(source: StateResultsSource): boolean {
  return (
    source.status === 'export' ||
    (source.status === 'terms' &&
      ((source.state === 'HI' && source.id === 'hi-oe-results') ||
        (source.state === 'FL' && source.id === 'fl-dos-results') ||
        (source.state === 'MN' && source.id === 'mn-sos-results') ||
        (source.state === 'NE' && source.id === 'ne-sos-results'))) ||
    (source.status === 'robots' &&
      ((source.state === 'OK' && source.id === 'ok-sos-results') ||
        (source.state === 'ME' && source.id === 'me-sos-results') ||
        (source.state === 'MI' && source.id === 'mi-sos-results') ||
        (source.state === 'NH' && source.id === 'nh-sos-results') ||
        (source.state === 'NY' && source.id === 'ny-sboe-results') ||
        (source.state === 'OH' && source.id === 'oh-sos-results')))
  );
}

export function fromOwnerSave(stored: StoredExport): boolean {
  return stored.objectKey.startsWith(bucketKeys.ownerSavesPrefix());
}

export function reviewedFor(
  source: StateResultsSource,
  date: string,
  stored: StoredExport,
): boolean {
  return (
    stored.date === date &&
    REVIEWED_EXPORTS.some(
      (entry) =>
        entry.state === source.state &&
        entry.source === source.id &&
        entry.date === date &&
        entry.sha256 === stored.sha256 &&
        entry.url === stored.url,
    )
  );
}

export function matchesHash(bytes: Uint8Array, hash: string): boolean {
  return createHash('sha256').update(bytes).digest('hex') === hash;
}

function evidence(state: keyof typeof ITEMS, save: OwnerSaveEntry): Reviewed | undefined {
  return REVIEWED_EXPORTS.find(
    (entry) =>
      entry.state === state &&
      entry.name.toLowerCase() === save.name.trim().toLowerCase() &&
      entry.sha256 === save.sha256,
  );
}

/** The native store wins for the full date of each source, even for a newer hand save. */
export async function withVerifiedSaves(
  ctx: RunContext,
  source: StateResultsSource,
  native: readonly StoredExport[],
  maxBytes: number,
): Promise<readonly StoredExport[]> {
  const { state, id } = source;
  if (
    state !== 'LA' &&
    state !== 'HI' &&
    state !== 'MD' &&
    state !== 'ME' &&
    state !== 'MI' &&
    state !== 'OK' &&
    state !== 'AK' &&
    state !== 'FL' &&
    state !== 'MN' &&
    state !== 'NE' &&
    state !== 'NH' &&
    state !== 'NY' &&
    state !== 'OH'
  )
    return native;
  if (!REVIEWED_EXPORTS.some((e) => e.source === id && e.state === state)) return native;
  const index = await readOwnerSavesIndex(ctx);
  // Hosts closed to automated collection may consume only reviewed hand saves.
  const exports = source.status !== 'export' ? [] : [...native];
  if (index === null) return exports;
  const slotOf = (date: string, url: string): string =>
    source.severalPerDate === true ? `${date}\u0000${url}` : date;
  const occupied = new Set(exports.map((e) => slotOf(e.date, e.url)));
  let held = 0;
  let added = 0;
  let covered = 0;
  for (const save of index.saves) {
    if (save.item_id !== ITEMS[state]) continue;
    const entry = evidence(state, save);
    if (entry === undefined) {
      // Report unreviewed Maryland saves once, on the general reader.
      if (state !== 'MD' || id === 'md-sbe-results') held += 1;
      continue;
    }
    if (entry.source !== id) continue;
    const slot = slotOf(entry.date, entry.url);
    if (occupied.has(slot)) {
      covered += 1;
      continue;
    }
    if (
      save.folder !== state.toLowerCase() ||
      save.bytes > maxBytes ||
      Date.parse(save.saved_at) > ctx.now.getTime() ||
      Date.parse(entry.fetchedAt) > ctx.now.getTime() ||
      entry.date >= ctx.today
    ) {
      held += 1;
      continue;
    }
    const objectKey = bucketKeys.ownerSave(save.folder, save.save_id, extOf(save.name));
    const info = await ctx.bucket.head(objectKey);
    if (info?.size !== save.bytes) {
      held += 1;
      continue;
    }
    const raw = await ctx.bucket.getBytes(objectKey);
    if (raw === null || raw.length !== save.bytes || !matchesHash(raw, entry.sha256)) {
      held += 1;
      continue;
    }
    exports.push({
      date: entry.date,
      url: entry.url,
      fetchedAt: entry.fetchedAt,
      sha256: entry.sha256,
      objectKey,
      etag: null,
      lastModified: null,
    });
    occupied.add(slot);
    added += 1;
  }
  if (held > 0 || added > 0 || covered > 0) {
    ctx.log.info('results_export.owner_saves', { state, source: id, added, covered, held });
  }
  return exports.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}
