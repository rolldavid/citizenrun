import { rosterDue } from './state.ts';
import type { RosterRead, StoredDirectories } from './state.ts';

// Shared by the daily planner and the local collector. An access refusal or
// changed file format needs its own review before any additional attempts.
export function classifyAccess(status: string) {
  if (status === 'terms_refused') return 'terms-stop';
  if (status === 'refused' || status === 'ok_partly_refused') return 'owner-review';
  if (status === 'format' || status === 'not_found') return 'reader-repair';
  if (status === 'deferred' || status === 'failed' || status === 'fetch_error') return 'retry';
  return null;
}

// Every reader keeps its own cadence. A transient error after part of a
// batch succeeded may recover on the next run without contacting those
// successful or restricted sources. The optional same-day recovery is
// bounded to one network failure retry, after at least thirty minutes.
// Deferrals, refusals, explicit terms decisions and parser failures never
// get this same-day retry. The normal fetch limits still apply.
export function directorySchedule(
  stored: RosterRead<StoredDirectories> | null,
  now: Date,
  days: number,
) {
  const skip = new Set<string>();
  const retry = new Set<string>();
  if (!stored) return { skip, retry, due: true };
  const today = now.toISOString().slice(0, 10);
  const { payload } = stored;
  const entries = Object.entries(payload.outcomes);
  const mixed = entries.some(([, status]) => status === 'ok' || status === 'ok_partly_refused');
  for (const [key, status] of entries) {
    const checked = payload.attempted_at?.[key] ?? stored.read_at;
    const day = checked.slice(0, 10);
    if (rosterDue(day, today, days)) continue;
    const sameDay =
      status === 'fetch_error' &&
      mixed &&
      day === today &&
      payload.retried_on?.[key] !== today &&
      now.getTime() - Date.parse(checked) >= 30 * 60_000;
    if (classifyAccess(status) === 'retry' && (rosterDue(day, today, 1) || sameDay)) retry.add(key);
    else skip.add(key);
  }
  const due =
    entries.length === 0 ? rosterDue(stored.read_on, today, days) : skip.size < entries.length;
  return { skip, retry, due };
}
