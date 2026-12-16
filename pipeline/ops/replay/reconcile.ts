// The completed outputs of a partition, read from the pipeline's run records: each job's run of
// one state, whatever started it, with its outcome and the safe class of its error. A record
// delivered twice counts once; the records of one job's steps form one run.
import type { RunRecord } from '@citizenrun/shared';
import type { Partition } from './catalog.ts';
import { byteOrder, iso, ms } from './operation.ts';

/** The fields of a run record the reconciler reads. */
export type RunEvidence = Pick<
  RunRecord,
  | 'record_id'
  | 'run_id'
  | 'workflow'
  | 'job'
  | 'trigger'
  | 'command'
  | 'scope'
  | 'started_at'
  | 'finished_at'
  | 'outcome'
  | 'error_class'
  | 'counts'
>;

/**
 * What a failure allows: `transient` is tried again (twice at most), `park` waits for the next
 * permitted attempt, and the rest stop the work until someone looks: a schema or format change, a
 * refused access, and any class this list does not know.
 */
export type FailureKind =
  'transient' | 'park' | 'invalid_schema' | 'access_refused' | 'unclassified';

const TRANSIENT: ReadonlySet<string> = new Set([
  'AbortError',
  'BrowserExportError',
  'FetchRequestError',
  'FetcherUnavailableError',
  'FilingFetchError',
  'Timeout',
  'TimeoutError',
  'dispatch_refused',
  'lost',
]);
const PARK: ReadonlySet<string> = new Set([
  'DailyCapError',
  'ResultsInputMissing',
  'StageOutputMissingError',
]);
const INVALID_SCHEMA: ReadonlySet<string> = new Set([
  'BucketJsonError',
  'CsvFormatError',
  'DataFileError',
  'FilingFormatError',
  'NdjsonLineError',
  'ResultsFormatError',
  'StageOutputMismatchError',
  'UnmappedStatusError',
  'XlsxFormatError',
  'ZodError',
]);
const ACCESS_REFUSED: ReadonlySet<string> = new Set([
  'FetcherRefusedError',
  'ForbiddenHostError',
  'MirrorRefusedError',
]);

export function classifyFailure(errorClass: string | null): FailureKind {
  if (errorClass === null) return 'unclassified';
  if (TRANSIENT.has(errorClass)) return 'transient';
  if (PARK.has(errorClass)) return 'park';
  if (INVALID_SCHEMA.has(errorClass)) return 'invalid_schema';
  if (ACCESS_REFUSED.has(errorClass)) return 'access_refused';
  return 'unclassified';
}

const ONE_STATE = /^state ([A-Z]{2})$/;

/** One job's run for one state: its step records together. */
export type JobRun = {
  readonly runId: string;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly result:
    | { readonly kind: 'success'; readonly counts: Readonly<Record<string, number>> }
    | { readonly kind: 'failure'; readonly errorClass: string | null }
    | { readonly kind: 'running' };
  readonly records: readonly string[];
};

/**
 * The runs of a partition's job for one state, oldest first. A run whose steps stopped short of
 * the last one with no failure is still running until the job's time limit has passed, then it
 * failed as `Timeout` (the job was cut).
 */
export function jobRuns(
  partition: Partition,
  state: string,
  records: readonly RunEvidence[],
  asOf: string,
): JobRun[] {
  const seen = new Set<string>();
  const byRun = new Map<string, RunEvidence[]>();
  for (const record of records) {
    if (seen.has(record.record_id)) continue;
    if (record.workflow !== partition.workflow || record.job !== partition.job) continue;
    if (!partition.steps.includes(record.command)) continue;
    if (ONE_STATE.exec(record.scope ?? '')?.[1] !== state) continue;
    seen.add(record.record_id);
    byRun.set(record.run_id, [...(byRun.get(record.run_id) ?? []), record]);
  }
  const last = partition.steps.at(-1);
  const runs: JobRun[] = [];
  for (const [runId, list] of byRun) {
    const sorted = [...list].sort(
      (a, b) => ms(a.started_at) - ms(b.started_at) || byteOrder(a.record_id, b.record_id),
    );
    const first = sorted[0];
    if (first === undefined) continue;
    const startedAt = first.started_at;
    const finishedAt = iso(Math.max(...sorted.map((record) => ms(record.finished_at))));
    const failed = sorted.find((record) => record.outcome !== 'success');
    const completing = sorted.filter(
      (record) => record.command === last && record.outcome === 'success',
    );
    let result: JobRun['result'];
    if (failed !== undefined) {
      result = { kind: 'failure', errorClass: failed.error_class };
    } else if (completing.length > 0) {
      // A step delivered twice (a re-run of the job) keeps its last delivery's counts.
      result = { kind: 'success', counts: completing.at(-1)?.counts ?? {} };
    } else if (ms(asOf) - ms(startedAt) > partition.minutes * 60_000) {
      result = { kind: 'failure', errorClass: 'Timeout' };
    } else {
      result = { kind: 'running' };
    }
    runs.push({
      runId,
      startedAt,
      finishedAt,
      result,
      records: sorted.map((record) => record.record_id),
    });
  }
  return runs.sort((a, b) => ms(a.startedAt) - ms(b.startedAt) || byteOrder(a.runId, b.runId));
}
