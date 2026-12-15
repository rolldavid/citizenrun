// The fetch of `fec-history`: no request to the FEC. It reads the candidate masters `cn<yy>` of the
// past cycles that money-bulk stored (`datasets/fec-cn/<edition>/cn<yy>.zip`, its status cache
// naming the edition), the past districts of each state with a House row and their two-way 99%
// overlap with today's (P8-23, in a scratch database as stage 7 computes it), and the federal
// elections the results history certified. It writes them as one snapshot body; the runner treats a
// body equal to the last one as not modified. A cycle money-bulk has not stored is left out.
import { BGeometrySchema, BResultSchema } from '@citizenrun/shared';
import { bucketKeys } from '../../../lib/bucket.ts';
import { scratchServerUrl, withScratchDb } from '../../../lib/scratch-db.ts';
import { PIPELINE_STATES } from '../../../lib/states.ts';
import { StatusCacheSchema } from '../../../money/types.ts';
import { cycleSuffix } from '../../../sources/fec/common.ts';
import { loadPastLayer } from '../../../sources/tiger-past.ts';
import { computeOverlap } from '../../../stages/s07-results-overlap.ts';
import type { CurrentShape, PastShape } from '../../../stages/s07-results-overlap.ts';
import { loadStageRows } from '../../../stages/shared/stage-io.ts';
import { rawSnapshotKey, recordRawSnapshot } from '../../raw-snapshot.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { AdapterContext, FilingAdapter, RawSnapshot } from '../../types.ts';
import { readCandidateMaster } from './candidate-master.ts';
import {
  FEC_BULK_PAGE,
  FEC_HISTORY_CYCLES,
  FEC_HISTORY_SOURCE_ID,
  keptRecord,
  parseFecHistory,
} from './history.ts';
import type { FecHistoryBody } from './history.ts';

/** What the fetch reads besides the bucket; replaced in tests. */
export type FecHistoryDeps = {
  readonly loadPastLayer: typeof loadPastLayer;
  readonly withScratchDb: typeof withScratchDb;
};

export const FEC_HISTORY_LIVE_DEPS: FecHistoryDeps = { loadPastLayer, withScratchDb };

const CURRENT_CD = /^tiger:cd:/;
const FEDERAL_TYPES: ReadonlySet<string> = new Set(['us-house', 'us-senate']);

type Cycle = FecHistoryBody['cycles'][number];

/** The stored candidate master of each past cycle money-bulk has, with its edition. */
async function storedCycles(ctx: AdapterContext): Promise<Cycle[]> {
  const run = ctx.run;
  const cache = await run.bucket.getJson(
    bucketKeys.fundingStateKey('status-cache.json'),
    StatusCacheSchema,
  );
  const cycles: Cycle[] = [];
  for (const cycle of FEC_HISTORY_CYCLES) {
    const entry = cache?.datasets[`fec-cn@${String(cycle)}`];
    if (entry === undefined) {
      run.log.warn('fec_history.cycle_missing', { cycle, reason: 'not_in_status_cache' });
      continue;
    }
    const file = `cn${cycleSuffix(cycle)}.zip`;
    const bytes = await run.bucket.getBytes(bucketKeys.dataset('fec-cn', entry.edition, file));
    if (bytes === null) {
      run.log.warn('fec_history.cycle_missing', { cycle, reason: 'file_missing' });
      continue;
    }
    try {
      const records = readCandidateMaster(bytes).filter((record) => keptRecord(record, cycle));
      cycles.push({ cycle, edition: entry.edition, records });
    } catch (error) {
      if (!(error instanceof FilingFormatError)) {
        throw error;
      }
      run.log.warn('fec_history.cycle_missing', { cycle, reason: 'format' });
    }
  }
  return cycles;
}

/** The state's past House districts of the cycles that have one of its House rows, matched to today's. */
async function stateOverlap(
  ctx: AdapterContext,
  deps: FecHistoryDeps,
  state: string,
  years: readonly number[],
): Promise<Map<string, string>> {
  const run = ctx.run;
  const fips = PIPELINE_STATES.find((each) => each.code === state)?.fips;
  const geometry = await loadStageRows(run, 's01-base', state, 'geometry', BGeometrySchema);
  if (fips === undefined || geometry === null) {
    run.log.warn('fec_history.overlap_skipped', { state, reason: 'no_current_districts' });
    return new Map();
  }
  const current: CurrentShape[] = geometry.flatMap((row) =>
    CURRENT_CD.test(row.source_key) && row.lookup_wkb !== null
      ? [{ layer: 'cd' as const, key: row.source_key, wkbHex: row.lookup_wkb }]
      : [],
  );
  const past: PastShape[] = [];
  for (const year of years) {
    const loaded = await deps.loadPastLayer(run, year, 'cd', fips);
    if (loaded.status !== 'ok') {
      run.log.warn('fec_history.past_layer', { state, year, status: loaded.status });
      continue;
    }
    for (const feature of loaded.features) {
      past.push({ year, layer: 'cd', geoid: feature.geoid, wkbHex: feature.wkbHex });
    }
  }
  if (past.length === 0 || current.length === 0) {
    return new Map();
  }
  return deps.withScratchDb(
    'results',
    state,
    run.runId,
    (db) => computeOverlap(db, past, current),
    {
      server: scratchServerUrl(run.env),
      log: run.log,
    },
  );
}

/** The certified results history's elections of the state's federal offices. */
async function stateElections(
  ctx: AdapterContext,
  state: string,
): Promise<FecHistoryBody['elections']> {
  const federal = new Set(
    ctx.parse.offices
      .filter(
        (office) =>
          FEDERAL_TYPES.has(office.officeTypeId) && office.jurisdictionKey === `state:${state}`,
      )
      .map((office) => office.slug),
  );
  const results =
    (await loadStageRows(ctx.run, 's07-results', state, 'results', BResultSchema)) ?? [];
  return results
    .filter((result) => result.certified && federal.has(result.office_key))
    .map((result) => ({
      key: result.source_key,
      officeSlug: result.office_key,
      date: result.election_date,
      kind: result.kind,
      party: result.party,
    }));
}

/** The body of the past cycles: what `parseFecHistory` reads. */
export async function buildFecHistoryBody(
  ctx: AdapterContext,
  deps: FecHistoryDeps,
): Promise<FecHistoryBody | null> {
  const cycles = await storedCycles(ctx);
  if (cycles.length === 0) {
    return null;
  }
  const houseYears = new Map<string, Set<number>>();
  const states = new Set<string>();
  for (const { cycle, records } of cycles) {
    for (const record of records) {
      states.add(record.officeState);
      if (record.office === 'H') {
        const years = houseYears.get(record.officeState) ?? new Set<number>();
        years.add(cycle);
        houseYears.set(record.officeState, years);
      }
    }
  }
  const overlap: Record<string, string> = {};
  for (const [state, years] of [...houseYears].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const matched = await stateOverlap(
      ctx,
      deps,
      state,
      [...years].sort((a, b) => a - b),
    );
    for (const [key, value] of [...matched].sort(([a], [b]) => (a < b ? -1 : 1))) {
      overlap[key] = value;
    }
  }
  const elections: FecHistoryBody['elections'] = [];
  for (const state of [...states].sort()) {
    elections.push(...(await stateElections(ctx, state)));
  }
  elections.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return { version: 1, cycles, house_overlap: overlap, elections };
}

/** The fetch: the body written under raw/filings/US/, or FilingFetchError when no past cycle is stored. */
export async function fetchFecHistory(
  ctx: AdapterContext,
  deps: FecHistoryDeps,
): Promise<RawSnapshot> {
  const body = await buildFecHistoryBody(ctx, deps);
  if (body === null) {
    throw new FilingFetchError('fetch_failed', 'money-bulk has stored no past candidate master');
  }
  const bodyKey = rawSnapshotKey('US', FEC_HISTORY_SOURCE_ID, ctx.run.now, 'txt');
  const written = await ctx.run.bucket.putBytes(
    bodyKey,
    Buffer.from(JSON.stringify(body), 'utf8'),
    'text/plain',
  );
  return recordRawSnapshot(ctx.run.bucket, {
    bodyKey,
    url: FEC_BULK_PAGE,
    fetchedAt: ctx.run.now.toISOString(),
    status: 200,
    etag: null,
    lastModified: null,
    sha256: written.sha256,
    bytes: written.bytes,
  });
}

/** The past cycles' adapter with the given reads. */
export function createFecHistory(deps: FecHistoryDeps): FilingAdapter {
  return {
    id: FEC_HISTORY_SOURCE_ID,
    state: 'US',
    class: 'single_file',
    conditional: false,
    coversLocalOffices: false,
    fetch: (ctx) => fetchFecHistory(ctx, deps),
    parse: parseFecHistory,
  };
}

/** The past cycles' adapter (D-1024): candidacies of the cycles 2018 to 2024 from money-bulk's `cn<yy>`. */
export const fecHistoryAdapter: FilingAdapter = createFecHistory(FEC_HISTORY_LIVE_DEPS);
