import { isQuietHour, nextQuietEnd } from '@citizenrun/shared';

/** One device's push token as the quiet-hours split reads it. */
export type QuietTokenRow = { token: string; sessionId: string; timezone: string | null };

/** The devices to push now, and the sessions to push again at the end of their quiet hours. */
export type QuietSplit = {
  awake: QuietTokenRow[];
  deferred: Array<{ at: Date; sessionIds: string[] }>;
};

// The sessions one re-sent push carries (NotifyPushSchema).
const MAX_SESSIONS_PER_JOB = 10;

/**
 * Splits tokens by isQuietHour(now, zone); quiet tokens are grouped by nextQuietEnd(now, zone),
 * earliest first, at most 10 distinct session ids a group (NotifyPushSchema). Session ids in a
 * group are distinct and sorted; more than 10 make consecutive groups with the same `at`.
 */
export function splitByQuietHours(tokens: readonly QuietTokenRow[], now: Date): QuietSplit {
  const awake: QuietTokenRow[] = [];
  const quiet = new Map<number, Set<string>>();
  for (const token of tokens) {
    if (!isQuietHour(now, token.timezone)) {
      awake.push(token);
      continue;
    }
    const at = nextQuietEnd(now, token.timezone).getTime();
    const sessions = quiet.get(at) ?? new Set<string>();
    sessions.add(token.sessionId);
    quiet.set(at, sessions);
  }
  const deferred: QuietSplit['deferred'] = [];
  for (const [at, sessions] of [...quiet.entries()].sort((a, b) => a[0] - b[0])) {
    const sorted = [...sessions].sort();
    for (let start = 0; start < sorted.length; start += MAX_SESSIONS_PER_JOB) {
      deferred.push({
        at: new Date(at),
        sessionIds: sorted.slice(start, start + MAX_SESSIONS_PER_JOB),
      });
    }
  }
  return { awake, deferred };
}
