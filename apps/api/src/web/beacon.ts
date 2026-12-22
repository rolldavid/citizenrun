// E-WEB-34: the logged-out nudge click beacon. One `nudge_clicked` row with no user id per click;
// the session cookie is never read, and the beacon never redirects (D-167, D-470).
import { NUDGE_IDS } from '@citizenrun/shared';
import type { NudgeId } from '@citizenrun/shared';
import { Hono } from 'hono';
import type { Context } from 'hono';
import type { Deps } from '../deps.ts';
import { limit } from '../middleware/rate-limit.ts';
import type { ApiEnv as RouterEnv } from '../router.ts';
import { writeAppEvent } from '../services/events/app-events.ts';

const PLAIN_TEXT = 'text/plain; charset=utf-8';
const MAX_BODY_BYTES = 200;
const ACCEPTED_MEDIA_TYPES: ReadonlySet<string> = new Set(['application/json', 'text/plain']);
const TARGETS: ReadonlySet<string> = new Set(['ios', 'android', 'desktop']);
const NUDGE_ID_SET: ReadonlySet<string> = new Set(NUDGE_IDS);

type BeaconTarget = 'ios' | 'android' | 'desktop';

function isNudgeId(value: string): value is NudgeId {
  return NUDGE_ID_SET.has(value);
}

function isTarget(value: unknown): value is BeaconTarget {
  return typeof value === 'string' && TARGETS.has(value);
}

function refuse(c: Context<RouterEnv>, status: 400 | 403, errorCode: string): Response {
  c.set('errorCode', errorCode);
  return c.text(status === 403 ? 'Forbidden' : 'Bad request', status, {
    'Content-Type': PLAIN_TEXT,
    'Cache-Control': 'no-store',
  });
}

/** The body as bytes, or null when it is longer than the limit (read no further than one byte past it). */
async function readCappedBody(request: Request): Promise<Uint8Array | null> {
  const declared = request.headers.get('Content-Length');
  if (declared !== null && !(Number(declared) <= MAX_BODY_BYTES)) {
    return null;
  }
  if (request.body === null) {
    return new Uint8Array(0);
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/**
 * The target of a click body: null for an empty body or `{}`, the class for `{ "target": … }`,
 * and undefined for anything else (a refusal).
 */
function targetOf(
  contentType: string | undefined,
  bytes: Uint8Array,
): BeaconTarget | null | undefined {
  if (contentType === undefined) {
    return bytes.byteLength === 0 ? null : undefined;
  }
  const mediaType = (contentType.split(';')[0] ?? '').trim().toLowerCase();
  if (!ACCEPTED_MEDIA_TYPES.has(mediaType)) {
    return undefined;
  }
  if (bytes.byteLength === 0) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return undefined;
  }
  const keys = Object.keys(parsed);
  if (keys.length === 0) {
    return null;
  }
  if (keys.length !== 1 || keys[0] !== 'target') {
    return undefined;
  }
  const target: unknown = (parsed as { target: unknown }).target;
  return isTarget(target) ? target : undefined;
}

/**
 * `POST /r/:nudgeId`, mounted at the root in the route registry: level `none`, the session cookie
 * is never read, the `web_beacon` limiter in memory. Nothing beyond the request line is logged.
 */
export function beaconRoutes(deps: Deps): Hono<RouterEnv> {
  const router = new Hono<RouterEnv>();
  router.post('/r/:nudgeId', limit(deps, 'web_beacon'), async (c) => {
    // A write from a page of this site only (D-231).
    if (c.req.header('Origin') !== deps.env.PUBLIC_URL) {
      return refuse(c, 403, 'origin_rejected');
    }
    const nudgeId = c.req.param('nudgeId');
    if (!isNudgeId(nudgeId)) {
      return refuse(c, 400, 'invalid_request');
    }
    const bytes = await readCappedBody(c.req.raw);
    if (bytes === null) {
      return refuse(c, 400, 'invalid_request');
    }
    const target = targetOf(c.req.header('Content-Type'), bytes);
    if (target === undefined) {
      return refuse(c, 400, 'invalid_request');
    }
    await deps.db.transaction((tx) =>
      writeAppEvent(tx, {
        userId: null,
        name: 'nudge_clicked',
        props: { nudge: nudgeId, target, logged_out: true },
        platform: 'web',
      }),
    );
    return c.body(null, 204, { 'Cache-Control': 'no-store' });
  });
  return router;
}
