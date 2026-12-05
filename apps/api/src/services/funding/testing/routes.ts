import { insertRateCounter, insertUser } from '@citizenrun/db/testing';
import { ERROR_CODES, ErrorEnvelopeSchema } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { findForbiddenKeys } from '@citizenrun/shared/record';
import { expect } from 'vitest';
import { signIn } from '../../../testing/auth.ts';
import type { TestApp } from '../../../testing/app.ts';
import type { TestAuth, TestResponse } from '../../../testing/request.ts';

// What every funding route suite checks: the error envelope, `no-store`, the forbidden keys and
// the `funding.read` limit.

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** funding.read: 600 a minute per signed-in user. */
export const FUNDING_PER_MINUTE = 600;
/** An id no row has. */
export const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';

/** Moves the clock to early in a minute, so a burst of requests shares one rate window. */
export function earlyInMinute(app: TestApp): void {
  const now = app.deps.clock.now();
  app.deps.clock.set(new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS));
}

/** The response is the error envelope of `code`, with a request id and `no-store`. */
export async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<unknown> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const body: unknown = await response.json();
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body).toMatchObject({ error: { code, message: ERROR_CODES[code].message } });
  return body;
}

/** The field paths of a 400 `invalid_request` body. */
export async function invalidFields(response: TestResponse): Promise<string[]> {
  const body = ErrorEnvelopeSchema.parse(await expectEnvelope(response, 'invalid_request'));
  return Object.keys(body.error.fields);
}

/** A 200 JSON body with `no-store` and no forbidden key. */
export async function okBody(response: TestResponse): Promise<unknown> {
  const text = await response.text();
  expect(response.status, text).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const body: unknown = JSON.parse(text);
  expect(findForbiddenKeys(body)).toEqual([]);
  return body;
}

/** A signed-in viewer. */
export async function viewerAuth(app: TestApp): Promise<{ userId: string; auth: TestAuth }> {
  const user = await insertUser(app.deps.db);
  return { userId: user.id, auth: await signIn(app.deps.db, user, 'bearer') };
}

/** The signed-in viewer's `funding.read` window, filled. */
export async function fillFundingWindow(app: TestApp, userId: string): Promise<number> {
  const now = app.deps.clock.now();
  const windowStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
  await insertRateCounter(app.deps.db, {
    key: `u:${userId}:funding_read:1m`,
    windowStart,
    count: FUNDING_PER_MINUTE,
  });
  return Math.ceil((windowStart.getTime() + MINUTE_MS - now.getTime()) / SECOND_MS);
}

/** Every object key of a JSON value, at any depth. */
export function keysOf(value: unknown): Set<string> {
  const keys = new Set<string>();
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(walk);
    } else if (typeof node === 'object' && node !== null) {
      for (const [key, child] of Object.entries(node)) {
        keys.add(key);
        walk(child);
      }
    }
  };
  walk(value);
  return keys;
}
