import { ApiError } from '@citizenrun/shared';
import type { Query, QueryClient, QueryKey } from '@tanstack/react-query';

import { readHeadOnly } from './list-head';

// L-realtime-dispatch: when a read that an event asks for starts. The first starts at once. A burst
// is read together, a read is started over at most once, and an older page on its way is left to
// arrive. After a 429 nothing asks for messages again before its Retry-After is over.

/** So many reads of one query a minute start at once; those after them keep the gap. */
export type Pace = { burst: number; gapMs: number };

// Together they stay under the 120 reads a minute of the message endpoints, however fast the other
// member writes, and leave room for the older pages a reader asks for.
export const PAGE_PACE: Pace = { burst: 30, gapMs: 3_000 };
export const CONVERSATION_PACE: Pace = { burst: 20, gapMs: 4_000 };
export const LIST_PACE: Pace = { burst: 10, gapMs: 5_000 };

const PACE_WINDOW_MS = 60_000;
/** A read that has not answered for this long no longer holds back the next. */
export const READ_WAIT_MS = 10_000;
/** The pause after a 429 that names no time. */
const LIMIT_PAUSE_MS = 5_000;

/** A message query, by its path. social-cache's filter would load that module on every page. */
function isMessageRead({ queryKey }: Query): boolean {
  return queryKey
    .slice(0, 2)
    .some((part) => typeof part === 'string' && part.startsWith('/v1/conversations'));
}

type Reading = {
  starts: number[];
  restarted: boolean;
  again: boolean;
  timer: ReturnType<typeof setTimeout> | null;
};
const readings = new WeakMap<Query, Reading>();
const limits = new WeakMap<QueryClient, number>();

function readingOf(query: Query): Reading {
  let reading = readings.get(query);
  if (reading === undefined) {
    reading = { starts: [], restarted: false, again: false, timer: null };
    readings.set(query, reading);
  }
  return reading;
}

/** How long the message endpoints' limit still holds, in milliseconds. */
export function limitedFor(client: QueryClient): number {
  return Math.max(0, (limits.get(client) ?? 0) - Date.now());
}

/** Keeps a 429's Retry-After; when it is over, every message query on screen is read again. */
export function noteLimit(client: QueryClient, error: unknown): void {
  if (!(error instanceof ApiError) || error.status !== 429) return;
  const wait = error.retryAfterSeconds === null ? LIMIT_PAUSE_MS : error.retryAfterSeconds * 1_000;
  const waiting = limitedFor(client) > 0;
  limits.set(client, Math.max(limits.get(client) ?? 0, Date.now() + wait));
  if (!waiting) setTimeout(resume, limitedFor(client), client);
}

function resume(client: QueryClient): void {
  const left = limitedFor(client);
  if (left > 0) {
    setTimeout(resume, left, client);
    return;
  }
  for (const query of client
    .getQueryCache()
    .findAll({ type: 'active', predicate: isMessageRead })) {
    askRead(client, query, PAGE_PACE, {
      before: () => {
        readHeadOnly(query);
      },
    });
  }
}

function paceWait({ starts }: Reading, pace: Pace): number {
  const now = Date.now();
  while (starts[0] !== undefined && starts[0] <= now - PACE_WINDOW_MS) starts.shift();
  const last = starts.at(-1);
  if (last === undefined || starts.length < pace.burst) return 0;
  return Math.max(0, last + pace.gapMs - now);
}

function isOlderPageRead(query: Query): boolean {
  return query.state.fetchMeta?.fetchMore !== undefined;
}

/** Marks what is cached under a key as out of date and reads nothing. */
export function markStale(client: QueryClient, queryKey: QueryKey): void {
  void client.invalidateQueries({ queryKey, refetchType: 'none' });
}

export type ReadOptions = {
  /** A read under way is left to finish first. */
  join?: boolean;
  /** Runs right before the read starts. */
  before?: () => void;
};

/** Reads a mounted query because something may have changed; asked again before it could start, it is one read. */
export function askRead(
  client: QueryClient,
  query: Query,
  pace: Pace,
  options: ReadOptions = {},
): void {
  if (!query.isActive() || query.isDisabled()) return;
  // The end of the limit reads it.
  if (isMessageRead(query) && limitedFor(client) > 0) return;
  const reading = readingOf(query);
  if (reading.timer !== null || reading.again) return;

  const wait = paceWait(reading, pace);
  if (wait > 0) {
    reading.timer = setTimeout(() => {
      reading.timer = null;
      askRead(client, query, pace, options);
    }, wait);
    return;
  }

  const start = (restarted: boolean): void => {
    options.before?.();
    reading.restarted = restarted;
    reading.starts.push(Date.now());
    const settled = (): void => {
      reading.restarted = false;
    };
    query.fetch(undefined, { cancelRefetch: true }).then(settled, settled);
  };

  const busy = query.state.fetchStatus !== 'idle';
  const waits =
    query.state.data === undefined ||
    reading.restarted ||
    options.join === true ||
    isOlderPageRead(query);
  if (!busy || !waits) {
    start(busy);
    return;
  }

  // What is under way may have been answered before the event: once more when it is done.
  reading.again = true;
  const hung = setTimeout(() => {
    reading.again = false;
    if (query.isActive() && query.state.fetchStatus === 'fetching') start(true);
  }, READ_WAIT_MS);
  const done = (): void => {
    clearTimeout(hung);
    if (!reading.again) return;
    reading.again = false;
    // One that failed is read anew when it is tried again.
    if (query.state.data !== undefined) askRead(client, query, pace, options);
  };
  query.fetch(undefined, { cancelRefetch: false }).then(done, done);
}
