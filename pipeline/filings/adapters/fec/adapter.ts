// The FEC adapter (PIPE-adapter-fec, P8-51): the candidate master `cn<yy>` of the current two-year
// cycle, read daily with conditional requests for its House and Senate candidates. Every row is a
// registered campaign committee (`committee_registered`), never a filing for office. The same fetch
// records the cycle's principal campaign committees from `ccl<yy>` and `cm<yy>` (committees.ts)
// and, only with FEC_API_KEY, compares OpenFEC's new candidates with the file (openfec-check.ts);
// neither writes a row. `parse` is pure and reads no environment variable.
import type { RunContext } from '../../../lib/runner.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { AdapterContext, FilingAdapter, RawSnapshot } from '../../types.ts';
import { storedBody } from './bulk-fetch.ts';
import {
  FEC_SOURCE_ID,
  candidateIndex,
  fetchCandidateMaster,
  parseCandidateMaster,
  readCandidateMaster,
} from './candidate-master.ts';
import type { CandidateFacts } from './candidate-master.ts';
import { updateFecCommittees } from './committees.ts';
import type { CommitteesOutcome } from './committees.ts';
import { runCycle } from './cycle.ts';
import { openFecCandidateCheck } from './openfec-check.ts';
import type { OpenFecCheck } from './openfec-check.ts';

export { FEC_SOURCE_ID } from './candidate-master.ts';
export { FEC_TODAY_ZONE, fecCandidateUrl, fecCycle, parseCycle } from './cycle.ts';

/** What a run's `fec` fetch found beside its rows, for the run report: counts only. */
export type FecRunChecks = {
  readonly committees: CommitteesOutcome;
  readonly openfec: OpenFecCheck;
};

const runChecks = new WeakMap<RunContext, FecRunChecks>();

/** The committees and OpenFEC counts of the run's `fec` fetch, or null when it has not run. */
export function fecRunChecks(run: RunContext): FecRunChecks | null {
  return runChecks.get(run) ?? null;
}

/** The House and Senate candidates of a stored candidate master body, or null when it cannot be read. */
async function indexOf(
  run: RunContext,
  bodyKey: string | null,
  cycle: number,
): Promise<Map<string, CandidateFacts> | null> {
  if (bodyKey === null) {
    return null;
  }
  const body = await storedBody(run.bucket, bodyKey);
  if (body === null) {
    return null;
  }
  try {
    return candidateIndex(readCandidateMaster(body), cycle);
  } catch (error) {
    if (error instanceof FilingFormatError) {
      return null;
    }
    throw error;
  }
}

/**
 * The OpenFEC check against the newest candidate master: the downloaded copy, or the stored one
 * when the file was not modified. The ids new in the file are those the previous copy lacks; a
 * not-modified file has none.
 */
async function crossCheck(
  ctx: AdapterContext,
  snapshot: RawSnapshot | null,
  cycle: number,
): Promise<OpenFecCheck> {
  if (ctx.run.env.FEC_API_KEY === null) {
    return { status: 'skipped', reason: 'no_key' };
  }
  const file = await indexOf(ctx.run, snapshot?.bodyKey ?? ctx.previous?.rawKey ?? null, cycle);
  if (file === null) {
    return { status: 'skipped', reason: 'failed' };
  }
  const newInFile = new Set<string>();
  if (snapshot !== null) {
    const before = await indexOf(ctx.run, ctx.previous?.rawKey ?? null, cycle);
    if (before !== null) {
      for (const id of file.keys()) {
        if (!before.has(id)) {
          newInFile.add(id);
        }
      }
    }
  }
  return openFecCandidateCheck(ctx.run, { file, newInFile });
}

/**
 * The adapter's fetch: the candidate master with its stored validators (null when not modified),
 * then the committees and the OpenFEC check, whose failures never fail the candidate master.
 */
async function fetchFec(ctx: AdapterContext): Promise<RawSnapshot | null> {
  const cycle = runCycle(ctx.run.now);
  let snapshot: RawSnapshot | null = null;
  let failure: unknown = null;
  try {
    snapshot = await fetchCandidateMaster(ctx);
  } catch (error) {
    failure = error;
  }
  const committees = await updateFecCommittees(ctx.run, cycle);
  const openfec: OpenFecCheck =
    failure === null
      ? await crossCheck(ctx, snapshot, cycle)
      : { status: 'skipped', reason: 'failed' };
  runChecks.set(ctx.run, { committees, openfec });
  ctx.run.log.info('fec.registrations', {
    cycle,
    candidateMaster: failure === null ? (snapshot === null ? 'not_modified' : 'fetched') : 'failed',
    committees: committees.status,
    committeesTotal: 'committees' in committees ? committees.committees : null,
    committeesAdded: committees.status === 'written' ? committees.added : null,
    openfec: openfec.status === 'checked' ? 'checked' : openfec.reason,
    openfecApiCandidates: openfec.status === 'checked' ? openfec.apiCandidates : null,
    openfecInApiNotInFile: openfec.status === 'checked' ? openfec.inApiNotInFile : null,
    openfecInFileNotInApi: openfec.status === 'checked' ? openfec.inFileNotInApi : null,
    openfecDisagreeing: openfec.status === 'checked' ? openfec.disagreeing : null,
  });
  if (failure !== null) {
    throw failure instanceof Error ? failure : new FilingFetchError('fetch_failed');
  }
  return snapshot;
}

/** The FEC adapter: the candidate master, daily, with conditional requests (D-945). */
export const fecAdapter: FilingAdapter = {
  id: FEC_SOURCE_ID,
  state: 'US',
  class: 'single_file',
  conditional: true,
  coversLocalOffices: false,
  fetch: fetchFec,
  parse: parseCandidateMaster,
};
