// The job durations BUD-ci-duration reads from a GitHub run (D-013, D-1038). With the unit suite
// in shards, its time is the span from the first shard's start to the last shard's end, and the
// runner time is the shards' sum; the fast aggregating `unit` job is never counted.
export type GhJob = {
  readonly name: string;
  readonly startedAt: string;
  readonly completedAt: string | null;
  readonly conclusion?: string | null | undefined;
};

export type Span = { readonly wallSeconds: number; readonly runnerSeconds: number };

const UNIT_SHARD = /^unit-shard-\d+$/;

function ran(job: GhJob): job is GhJob & { completedAt: string } {
  return job.completedAt !== null && job.conclusion !== 'skipped';
}

function seconds(from: string, to: string): number | null {
  const value = (Date.parse(to) - Date.parse(from)) / 1000;
  return Number.isFinite(value) && value >= 0 ? value : null;
}

/** The span of the jobs that ran, or null when none did. */
export function spanOf(jobs: readonly GhJob[]): Span | null {
  const done = jobs.filter(ran);
  if (done.length === 0) {
    return null;
  }
  const start = Math.min(...done.map((job) => Date.parse(job.startedAt)));
  const end = Math.max(...done.map((job) => Date.parse(job.completedAt)));
  const wall = seconds(new Date(start).toISOString(), new Date(end).toISOString());
  const runner = done.reduce((sum, job) => sum + (seconds(job.startedAt, job.completedAt) ?? 0), 0);
  return wall === null ? null : { wallSeconds: wall, runnerSeconds: runner };
}

/** The `static` job's time, or null when it was skipped or has not finished. */
export function staticSpan(jobs: readonly GhJob[]): Span | null {
  return spanOf(jobs.filter((job) => job.name === 'static'));
}

/**
 * The unit suite's time: its shards when they ran, else the unsplit `unit-full` job, else, in a
 * run from before the plan job existed, the `unit` job itself; null for a run that reused an
 * earlier verdict.
 */
export function unitSpan(jobs: readonly GhJob[]): Span | null {
  const shards = jobs.filter((job) => UNIT_SHARD.test(job.name));
  const shardSpan = spanOf(shards);
  if (shardSpan !== null) {
    return shardSpan;
  }
  const full = spanOf(jobs.filter((job) => job.name === 'unit-full'));
  if (full !== null) {
    return full;
  }
  if (jobs.some((job) => job.name === 'plan')) {
    return null;
  }
  return spanOf(jobs.filter((job) => job.name === 'unit'));
}
