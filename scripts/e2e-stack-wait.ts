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
