import { ApiError } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { MEMORY_STORE_MAX_KEYS, createMemoryStore } from '../../middleware/rate-limit.ts';
import type { MemoryStore } from '../../middleware/rate-limit.ts';
import { retryAfterSeconds } from '../../middleware/rate-limit-store.ts';

/** Feed requests one token may make in an hour, across the service. */
export const CALENDAR_FEED_PER_TOKEN_PER_HOUR = 60; // D-481

// A memory-store limit is halved per replica and rounded down (D-240).
const PER_REPLICA_LIMIT = Math.floor(CALENDAR_FEED_PER_TOKEN_PER_HOUR / 2);
const WINDOW = '1h';
// The key holds a prefix of the token hash, never the token (D-481).
const HASH_PREFIX_LENGTH = 16;

// One store per dependencies object (each app, each replica), made on first use.
const storeByDeps = new WeakMap<Deps, MemoryStore>();

function storeFor(deps: Deps): MemoryStore {
  let store = storeByDeps.get(deps);
  if (store === undefined) {
    store = createMemoryStore(MEMORY_STORE_MAX_KEYS);
    storeByDeps.set(deps, store);
  }
  return store;
}

/** The memory-store key of a token hash: `cal:<first 16 hex characters>:feed:1h`. */
export function feedTokenKey(tokenHash: string): string {
  return `cal:${tokenHash.slice(0, HASH_PREFIX_LENGTH)}:feed:${WINDOW}`;
}

/** Counts one feed request for the token hash in this replica's memory store; ApiError('rate_limited') with Retry-After over the limit. */
export function checkFeedTokenLimit(deps: Deps, tokenHash: string, now: Date): void {
  const hit = storeFor(deps).hit(feedTokenKey(tokenHash), WINDOW, now);
  if (hit === 'full' || hit.count > PER_REPLICA_LIMIT) {
    throw new ApiError('rate_limited', { retryAfterSeconds: retryAfterSeconds(WINDOW, now) });
  }
}
