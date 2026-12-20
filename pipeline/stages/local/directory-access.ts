// Shared by the daily planner and the local collector. An access refusal or
// changed file format needs its own review before any additional attempts.
export function classifyAccess(status: string) {
  if (status === 'terms_refused') return 'terms-stop';
  if (status === 'refused' || status === 'ok_partly_refused') return 'owner-review';
  if (status === 'format' || status === 'not_found') return 'reader-repair';
  if (status === 'deferred' || status === 'failed' || status === 'fetch_error') return 'retry';
  return null;
}

// Directory snapshots currently have one batch timestamp. Retrying a mixed batch
// would also re-read successful or access-restricted sources before their cadence.
export function retryDirectoryBatch(outcomes: Readonly<Record<string, string>>) {
  const results = Object.values(outcomes);
  return results.length > 0 && results.every((status) => classifyAccess(status) === 'retry');
}
