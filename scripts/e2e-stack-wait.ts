// The seeded end-to-end stack's wait for the score jobs before the API starts (D-453). The seed's
// load sends score.issues and score.offices together; the one that finds the civic lock busy sends
// itself again 120 seconds later, which would outlast the wait. Only this stack re-drives it.
// Importing this file starts nothing.

/** The queues the seeded stack waits on before it starts the API. */
export const SCORE_QUEUES = ['score.issues', 'score.offices'] as const;

/** One pending job of pgboss.job as the wait reads it. */
export type QueuedJob = { name: string; state: 'created' | 'retry' | 'active'; startAfter: Date };

/** 'done' when no score job is pending; 'redrive' when none is active and every pending one waits on a future start; else 'wait'. */
export function scoreWaitAction(
  jobs: readonly QueuedJob[],
  now: Date,
): 'done' | 'wait' | 'redrive' {
  const queues: readonly string[] = SCORE_QUEUES;
  const pending = jobs.filter((job) => queues.includes(job.name));
  if (pending.length === 0) {
    return 'done';
  }
  if (pending.some((job) => job.state === 'active')) {
    return 'wait';
  }
  return pending.every((job) => job.startAfter.getTime() > now.getTime()) ? 'redrive' : 'wait';
}

// From milestone 3 the seeded stack also waits for the tile pre-warm that every scoring run queues,
// and for one current tile version, since every tile answers 404 until the pre-warm switches one.

/** Every queue the seeded stack's wait reads. */
export const STACK_WAIT_QUEUES = ['score.issues', 'score.offices', 'tiles.prewarm'] as const;
export const STACK_WAIT_LIMIT_MS = 120_000; // D-453, D-709: one limit for all three conditions
export type StackWaitInput = { jobs: readonly QueuedJob[]; currentTileVersions: number };

const PREWARM_QUEUE = 'tiles.prewarm';

/** scoreWaitAction's answer while it is not 'done'; then 'wait' while a tiles.prewarm job is pending or the current tile versions are not exactly 1; else 'done'. */
export function stackWaitAction(input: StackWaitInput, now: Date): 'done' | 'wait' | 'redrive' {
  const score = scoreWaitAction(input.jobs, now);
  if (score !== 'done') {
    return score;
  }
  // A pre-warm is never re-driven: its retry delay is the job's own.
  if (input.jobs.some((job) => job.name === PREWARM_QUEUE)) {
    return 'wait';
  }
  return input.currentTileVersions === 1 ? 'done' : 'wait';
}

/** The first condition that does not hold, as one line; '' when every one holds. */
export function stackWaitReason(input: StackWaitInput, now: Date): string {
  if (scoreWaitAction(input.jobs, now) !== 'done') {
    const queues: readonly string[] = SCORE_QUEUES;
    const names = [
      ...new Set(input.jobs.map((job) => job.name).filter((name) => queues.includes(name))),
    ].sort();
    return `score jobs pending: ${names.join(', ')}`;
  }
  if (input.jobs.some((job) => job.name === PREWARM_QUEUE)) {
    return `${PREWARM_QUEUE} pending`;
  }
  if (input.currentTileVersions !== 1) {
    return `no current tile version (found ${String(input.currentTileVersions)})`;
  }
  return '';
}
