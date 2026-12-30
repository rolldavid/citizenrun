import { getConnInfo } from '@hono/node-server/conninfo';
import type { Context, MiddlewareHandler } from 'hono';
import { ApiError } from '@citizenrun/shared';
import { ipv6NetworkOf, keyedHash } from '@citizenrun/shared/crypto';
import type { KeyRing } from '@citizenrun/shared/crypto';
import { RATE_LIMIT_POLICIES } from '../config/rate-limits.ts';
import type { RateLimitPolicyName, RateLimitRule } from '../config/rate-limits.ts';
import type { Deps } from '../deps.ts';
import type { ApiEnv as RouterEnv } from '../router.ts';
import {
  addrKey,
  countWindow,
  networkKey,
  readWindow,
  retryAfterSeconds,
  uncountWindow,
  userKey,
  windowEnd,
  windowStart,
} from './rate-limit-store.ts';
import type { RouteMetaIndex } from './route-meta.ts';

/** The policy of a `/v1` request that no route's metadata matches; every table given to `rateLimitV1` holds it. */
export const UNMATCHED_V1_POLICY = 'v1.unmatched' satisfies RateLimitPolicyName; // D-854

/** The most keys one memory store holds for each window length. */
export const MEMORY_STORE_MAX_KEYS = 100_000; // D-422

type Window = RateLimitRule['window'];

/** Per-replica counts for the current window of each key (L-rate-limit-memory). */
export type MemoryStore = {
  /** Counts one request and returns the window's count with it. */
  hit(key: string, window: Window, now: Date): { count: number; windowEnd: Date };
  /** The window's count of `key`, unchanged; 0 when the store does not hold it. */
  read(key: string, window: Window, now: Date): number;
};

/** A policy table in the rule format of L-rate-limit-memory: the API's own, or another server's. */
export type RateLimitPolicyTable = Readonly<Record<string, readonly RateLimitRule[]>>;

type CheckInput = {
  policy: string;
  userId: string | null;
  // Only a `session` rule reads it.
  sessionId?: string | null;
  addrHash: string | null;
  // Only a `network` rule reads it; without one, as for IPv4, the rule does not apply.
  networkHash?: string | null;
  now: Date;
};
type CheckResult = { ok: true } | { ok: false; retryAfterSeconds: number };

// The key segment of a check made with no address hash, which therefore shares one bucket.
const NO_ADDRESS = 'none';
// The address of a request with no configured header and no socket (an in-process request).
const UNKNOWN_ADDRESS = 'unknown';
const PLAIN_TEXT = 'text/plain; charset=utf-8';

// The counts of the open window of one length, in two halves by last use.
type WindowCounts = { start: number; recent: Map<string, number>; older: Map<string, number> };

/**
 * A memory store of at most `maxKeys` keys for each window length (CTL-39). A full store never
 * refuses a new key: it lets go of the half used longest ago, so a key is lost only after
 * `maxKeys / 2` other keys of its window length have been used since its own last use. Each length
 * has its own room, so keys of one never push out those of another. When a window ends its counts
 * go at once; nothing is ever walked.
 */
export function createMemoryStore(maxKeys: number = MEMORY_STORE_MAX_KEYS): MemoryStore {
  const half = Math.max(1, Math.floor(maxKeys / 2));
  const byWindow = new Map<Window, WindowCounts>();
  function countsOf(window: Window, now: Date): WindowCounts {
    const start = windowStart(window, now).getTime();
    const open = byWindow.get(window);
    // A request that read the clock just before the window ended counts in the one now open.
    if (open !== undefined && start <= open.start) {
      return open;
    }
    const fresh: WindowCounts = { start, recent: new Map(), older: new Map() };
    byWindow.set(window, fresh);
    return fresh;
  }
  return {
    hit(key, window, now) {
      const counts = countsOf(window, now);
      const recent = counts.recent.get(key);
      const count = (recent ?? counts.older.get(key) ?? 0) + 1;
      if (recent === undefined && counts.recent.size >= half) {
        counts.older = counts.recent;
        counts.recent = new Map();
      }
      counts.recent.set(key, count);
      return { count, windowEnd: windowEnd(window, new Date(counts.start)) };
    },
    read(key, window, now) {
      const counts = countsOf(window, now);
      return counts.recent.get(key) ?? counts.older.get(key) ?? 0;
    },
  };
}

// The networks have a store of their own, which addresses, however many, cannot fill.
type Stores = { subjects: MemoryStore; networks: MemoryStore };

// One pair of stores per dependencies object (each app, each replica), made on first use.
const storesByDeps = new WeakMap<Deps, Stores>();

function storesFor(deps: Deps): Stores {
  let stores = storesByDeps.get(deps);
  if (stores === undefined) {
    stores = { subjects: createMemoryStore(), networks: createMemoryStore() };
    storesByDeps.set(deps, stores);
  }
  return stores;
}

/** The daily-salted keyed hash of the client address (CTL-07): `keyedHash(ring, { kind: 'addr', addr, now })`. */
export function addressHashOf(ring: KeyRing, addr: string, now: Date): string {
  return keyedHash(ring, { kind: 'addr', addr, now });
}

/** The daily-salted keyed hash of the /48 an IPv6 address is in; null for any other address (D-1093). */
export function networkHashOf(ring: KeyRing, addr: string, now: Date): string | null {
  const network = ipv6NetworkOf(addr);
  return network === null ? null : keyedHash(ring, { kind: 'network', network, now });
}

/**
 * The client address: the last comma-separated element of the `headerName` header when it is set
 * and present, else the socket's remote address, else `unknown`. Read here and nowhere else; it
 * never leaves this file except as its hash (CTL-39).
 */
export function clientAddress(c: Context, headerName: string | null): string {
  if (headerName !== null) {
    const value = c.req.header(headerName);
    if (value !== undefined) {
      const last = value.split(',').at(-1)?.trim() ?? '';
      if (last !== '') {
        return last;
      }
    }
  }
  try {
    return getConnInfo(c).remote.address ?? UNKNOWN_ADDRESS;
  } catch {
    // A request made in process has no socket.
    return UNKNOWN_ADDRESS;
  }
}

/**
 * Puts the address hash on the context as `addrHash` for every request (D-441), and the hash of its
 * IPv6 network as `networkHash`.
 */
export function addressHash(deps: Deps): MiddlewareHandler<RouterEnv> {
  return async (c, next) => {
    const now = deps.clock.now();
    const address = clientAddress(c, deps.env.CLIENT_IP_HEADER);
    c.set('addrHash', addressHashOf(deps.keyRing, address, now));
    c.set('networkHash', networkHashOf(deps.keyRing, address, now));
    await next();
  };
}

/**
 * The verdict over every rule's count (L-rate-limit-db): refused when any count is over its limit,
 * with the largest wait of the refusing rules.
 */
export function decideRateLimit(
  results: readonly { count: number; limit: number; retryAfter: number }[],
): { refused: boolean; retryAfter: number } {
  let refused = false;
  let retryAfter = 0;
  for (const result of results) {
    if (result.count > result.limit) {
      refused = true;
      retryAfter = Math.max(retryAfter, result.retryAfter);
    }
  }
  return { refused, retryAfter };
}

type CountedRule = { limit: number; count: number; retryAfter: number };

// A memory rule allows half its limit, rounded down, on each replica (D-240).
function limitOf(rule: RateLimitRule): number {
  return rule.store === 'db' ? rule.limit : Math.floor(rule.limit / 2);
}

// The action segment of a key of the viewer: a `session` rule has one for each session.
function actionOf(rule: RateLimitRule, sessionId: string | null): string {
  return rule.subject === 'session' && sessionId !== null
    ? `${rule.action}_${sessionId}`
    : rule.action;
}

/**
 * Checks every rule of the named policy of `policies`. A `db` rule counts in `rate_limits` with one
 * upsert (D-240); a `memory` rule allows half its limit, rounded down, per replica. A `user` rule
 * applies only with a viewer, a `session` rule does too and counts each session for itself, a `logged_out` rule only without one, a `network` rule only with the
 * hash of an IPv6 network. The user and address rules count every request, refused ones included,
 * and none is skipped once another refuses. A network that is already at its limit is refused
 * before them, so it adds no more keys, and it counts only the requests they let through, so one
 * address cannot use up its neighbours' share. When rules refuse, `retryAfterSeconds` is the
 * largest of their waits.
 */
export async function checkRateLimitPolicyIn(
  deps: Deps,
  policies: RateLimitPolicyTable,
  input: CheckInput,
): Promise<CheckResult> {
  const rules = Object.hasOwn(policies, input.policy) ? policies[input.policy] : undefined;
  if (rules === undefined) {
    throw new Error(`unknown rate-limit policy ${input.policy}`);
  }
  const { now, userId, networkHash = null } = input;
  const applying = rules.filter((rule) => rule.when !== 'logged_out' || userId === null);
  const stores = storesFor(deps);
  const verdictOf = (results: readonly CountedRule[]): CheckResult => {
    const { refused, retryAfter } = decideRateLimit(results);
    return refused ? { ok: false, retryAfterSeconds: retryAfter } : { ok: true };
  };

  const networkRules =
    networkHash === null
      ? []
      : applying
          .filter((rule) => rule.subject === 'network')
          .map((rule) => ({ rule, key: networkKey(networkHash, rule.action, rule.window) }));
  const before: CountedRule[] = [];
  for (const { rule, key } of networkRules) {
    const known =
      rule.store === 'db'
        ? await readWindow(deps.db, key, rule.window, now)
        : stores.networks.read(key, rule.window, now);
    // This request would be the next one.
    const retryAfter = retryAfterSeconds(rule.window, now);
    before.push({ limit: limitOf(rule), count: known + 1, retryAfter });
  }
  const network = verdictOf(before);
  if (!network.ok) {
    return network;
  }

  const results: CountedRule[] = [];
  for (const rule of applying) {
    const isOfViewer = rule.subject === 'user' || rule.subject === 'session';
    if (rule.subject === 'network' || (isOfViewer && userId === null)) {
      continue;
    }
    const key =
      isOfViewer && userId !== null
        ? userKey(userId, actionOf(rule, input.sessionId ?? null), rule.window)
        : addrKey(input.addrHash ?? NO_ADDRESS, rule.action, rule.window);
    const count =
      rule.store === 'db'
        ? await countWindow(deps.db, key, rule.window, now)
        : stores.subjects.hit(key, rule.window, now).count;
    results.push({ limit: limitOf(rule), count, retryAfter: retryAfterSeconds(rule.window, now) });
  }
  const own = verdictOf(results);
  if (!own.ok) {
    return own;
  }

  const after: CountedRule[] = [];
  for (const { rule, key } of networkRules) {
    const count =
      rule.store === 'db'
        ? await countWindow(deps.db, key, rule.window, now)
        : stores.networks.hit(key, rule.window, now).count;
    after.push({ limit: limitOf(rule), count, retryAfter: retryAfterSeconds(rule.window, now) });
  }
  return verdictOf(after);
}

/** Checks one of the API's own policies. */
export function checkRateLimitPolicy(
  deps: Deps,
  input: {
    policy: RateLimitPolicyName;
    userId: string | null;
    sessionId?: string | null;
    addrHash: string | null;
    networkHash: string | null;
    now: Date;
  },
): Promise<CheckResult> {
  return checkRateLimitPolicyIn(deps, RATE_LIMIT_POLICIES, input);
}

// Gives back the count of a request that was let through and ended in 503. It comes after the answer,
// so a user has at most `limit` such requests in work at one time.
async function giveBack(
  deps: Deps,
  rules: readonly RateLimitRule[],
  userId: string | null,
  now: Date,
): Promise<void> {
  for (const rule of rules) {
    if (
      rule.freeWhenUnavailable === true &&
      rule.subject === 'user' &&
      rule.store === 'db' &&
      userId !== null
    ) {
      await uncountWindow(deps.db, userKey(userId, rule.action, rule.window), rule.window, now);
    }
  }
}

/**
 * The `/v1` limiter over the table it is given (D-801): the matched route's policy, or
 * `v1.unmatched` when no route's metadata matched (D-854), counted for the viewer, the address
 * hash and the hash of its IPv6 network, refused with 429 `rate_limited` and `Retry-After`. A
 * request answered 503 does not count for a rule with `freeWhenUnavailable`.
 */
export function rateLimitV1(
  deps: Deps,
  index: RouteMetaIndex,
  policies: RateLimitPolicyTable,
): MiddlewareHandler<RouterEnv> {
  return async (c, next) => {
    const policy = index.match(c)?.rateLimit ?? UNMATCHED_V1_POLICY;
    const viewer = c.get('viewer');
    const userId = viewer?.userId ?? null;
    const now = deps.clock.now();
    const result = await checkRateLimitPolicyIn(deps, policies, {
      policy,
      userId,
      sessionId: viewer?.sessionId ?? null,
      addrHash: c.get('addrHash'),
      networkHash: c.get('networkHash'),
      now,
    });
    if (!result.ok) {
      throw new ApiError('rate_limited', { retryAfterSeconds: result.retryAfterSeconds });
    }
    await next();
    if (c.res.status === 503) {
      await giveBack(deps, policies[policy] ?? [], userId, now);
    }
  };
}

/** The limiter of one web route outside `/v1`: a refusal is a plain-text 429 with `Retry-After`. */
export function limit(deps: Deps, policy: RateLimitPolicyName): MiddlewareHandler<RouterEnv> {
  return async (c, next) => {
    const result = await checkRateLimitPolicy(deps, {
      policy,
      userId: null,
      addrHash: c.get('addrHash'),
      networkHash: c.get('networkHash'),
      now: deps.clock.now(),
    });
    if (!result.ok) {
      c.set('errorCode', 'rate_limited');
      return c.text('Too many requests', 429, {
        'Content-Type': PLAIN_TEXT,
        'Retry-After': String(result.retryAfterSeconds),
      });
    }
    await next();
  };
}
