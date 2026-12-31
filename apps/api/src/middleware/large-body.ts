import { Buffer } from 'node:buffer';
import type { MiddlewareHandler } from 'hono';
import { ApiError } from '@citizenrun/shared';
import type { Deps } from '../deps.ts';
import type { ApiEnv as RouterEnv } from '../router.ts';
import { groupsOpen } from '../services/protected/host.ts';
import { countLargeBody } from '../services/protected/limits.ts';
import { DEFAULT_BODY_LIMIT_BYTES, holdBodyTo, saidLength } from './body-limit.ts';
import type { RouteMetaIndex } from './route-meta.ts';

/** Large bodies of one person that this process takes at once. */
export const LARGE_BODIES_OF_ONE = 2;
/** And of everybody: each is some eight megabytes, and several times that while it is read. */
export const LARGE_BODIES_AT_ONCE = 8;
/** When another try is worth it. */
const AGAIN_AFTER_SECONDS = 5;

/** So long any large body may be on its way, and a second more for each hundred kilobytes. */
const ARRIVES_WITHIN_SECONDS = 10;
const SLOWEST_BYTES_PER_SECOND = 100 * 1024;
const arrivesWithin = (bytes: number): number =>
  1_000 * (ARRIVES_WITHIN_SECONDS + Math.ceil(bytes / SLOWEST_BYTES_PER_SECOND));

const tooMany = (): ApiError =>
  new ApiError('rate_limited', { retryAfterSeconds: AGAIN_AFTER_SECONDS });

/** All of a body, or 413 above `most` bytes and 429 when it takes too long. `grown` hears how much is there. */
async function bodyOf(
  request: Request,
  { most, withinMs, grown }: { most: number; withinMs: number; grown: (bytes: number) => void },
): Promise<Buffer> {
  if (request.body === null) {
    return Buffer.alloc(0);
  }
  const reader = (request.body as ReadableStream<Uint8Array>).getReader(); // a request's body is bytes
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(tooMany());
    }, withinMs);
  });
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await Promise.race([reader.read(), late]);
      if (done) {
        return Buffer.concat(chunks, bytes);
      }
      bytes += value.length;
      if (bytes > most) {
        throw new ApiError('payload_too_large');
      }
      grown(bytes);
      chunks.push(value);
    }
  } finally {
    clearTimeout(timer);
  }
}

/** What the tests put in place of the switch, the counter of the day and the time a body may take. */
type Parts = {
  isOpen: () => Promise<boolean>;
  count: (userId: string, bytes: number) => Promise<void>;
  arrivesWithin: (bytes: number) => number;
};

/**
 * Bodies above a route's `bodyLimitBytes`, up to its `largeBodyLimitBytes`: what the largest private
 * groups need. It comes after the session and the rate limits, and before anything is read the length
 * counts to what one account sends in a day, since reading alone costs time: so nobody fills the memory
 * of the server without an account, and one account does it for a moment. While private groups are closed
 * there is no such body: 413 `payload_too_large`. One too many at once, or one that takes too long to
 * arrive, is 429 `rate_limited`. A body whose length nobody said is a usual one until more has come.
 */
export function largeBody(
  deps: Deps,
  index: RouteMetaIndex,
  parts: Partial<Parts> = {},
): MiddlewareHandler<RouterEnv> {
  const {
    isOpen,
    count,
    arrivesWithin: within,
  }: Parts = {
    isOpen: () => groupsOpen(deps),
    count: (userId, bytes) => countLargeBody(deps.db, userId, bytes, deps.clock.now()),
    arrivesWithin,
    ...parts,
  };
  const reading = new Map<string, number>();
  let all = 0;
  const take = (userId: string): void => {
    const own = reading.get(userId) ?? 0;
    if (own >= LARGE_BODIES_OF_ONE || all >= LARGE_BODIES_AT_ONCE) {
      throw tooMany();
    }
    reading.set(userId, own + 1);
    all += 1;
  };
  const free = (userId: string): void => {
    all -= 1;
    const left = (reading.get(userId) ?? 1) - 1;
    if (left === 0) {
      reading.delete(userId);
    } else {
      reading.set(userId, left);
    }
  };
  return async (c, next) => {
    const meta = index.match(c);
    const usual = meta?.bodyLimitBytes ?? DEFAULT_BODY_LIMIT_BYTES;
    const most = meta?.largeBodyLimitBytes;
    const said = saidLength(c);
    if (most === undefined || (said !== null && said <= usual)) {
      await next();
      return;
    }
    const viewer = c.get('viewer');
    if (viewer === null || !(await isOpen())) {
      // Without a length it may be a small one all the same.
      return holdBodyTo(usual)(c, next);
    }
    const { userId } = viewer;
    const place = { isHeld: false };
    const grown = (bytes: number): void => {
      if (bytes > usual && !place.isHeld) {
        take(userId);
        place.isHeld = true;
      }
    };
    try {
      grown(said ?? 0);
      if (said !== null) {
        await count(userId, said);
      }
      const body = await bodyOf(c.req.raw, { most, withinMs: within(said ?? most), grown });
      if (said === null && body.length > usual) {
        await count(userId, body.length);
      }
      c.req.raw = new Request(c.req.raw, { body: new Uint8Array(body) });
      await next();
    } finally {
      if (place.isHeld) {
        free(userId);
      }
    }
  };
}
