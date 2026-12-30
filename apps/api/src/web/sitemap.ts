// E-WEB-24 and E-WEB-25: the sitemap index and its parts, as J-sitemap.build writes them.
import { GetObjectCommand, NoSuchKey } from '@aws-sdk/client-s3';
import { Hono } from 'hono';
import type { Context } from 'hono';
import { compress } from 'hono/compress';
import type { Deps } from '../deps.ts';
import { OUTBOUND_TIMEOUT_MS } from '../lib/outbound-fetch.ts';
import { limit } from '../middleware/rate-limit.ts';
import type { ApiEnv as RouterEnv } from '../router.ts';

const PLAIN_TEXT = 'text/plain; charset=utf-8';
const CACHE_CONTROL = 'public, max-age=3600'; // E-WEB-24, E-WEB-25
const INDEX_KEY = 'sitemaps/sitemap.xml';
const PART_NAME = /^(pages|offices|people|records)-[0-9]{4}\.xml\.gz$/;
const HTTP_NOT_FOUND = 404;

/** How long a replica keeps the index it read (E-WEB-24). */
export const SITEMAP_INDEX_TTL_MS = 600_000;

type CachedIndex = { bytes: Uint8Array; at: number };

// Per dependencies object, so each replica and each test app keeps its own copy.
const indexCache = new WeakMap<Deps, CachedIndex>();

function notFound(c: Context<RouterEnv>): Response {
  c.set('errorCode', 'not_found');
  return c.text('Not found', 404, { 'Content-Type': PLAIN_TEXT, 'Cache-Control': 'no-store' });
}

function isMissingObject(error: unknown): boolean {
  if (error instanceof NoSuchKey) {
    return true;
  }
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const named = error as { name?: unknown; $metadata?: { httpStatusCode?: unknown } }; // the SDK's service error shape
  return named.name === 'NoSuchKey' || named.$metadata?.httpStatusCode === HTTP_NOT_FOUND;
}

/** The bytes of a media object, or null when there is no such object; other errors throw. */
async function readObject(deps: Deps, key: string): Promise<Uint8Array | null> {
  const { client, bucket } = deps.storage.media;
  try {
    const object = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }), {
      abortSignal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS.bucket),
    });
    return object.Body === undefined ? new Uint8Array(0) : await object.Body.transformToByteArray();
  } catch (error) {
    if (isMissingObject(error)) {
      return null;
    }
    throw error;
  }
}

// The cached index while it is fresh, else the stored one; a missing index is not cached, so the
// first build shows on the next request.
async function currentIndex(deps: Deps): Promise<Uint8Array | null> {
  const now = deps.clock.now().getTime();
  const cached = indexCache.get(deps);
  if (cached !== undefined && now - cached.at < SITEMAP_INDEX_TTL_MS) {
    return cached.bytes;
  }
  const bytes = await readObject(deps, INDEX_KEY);
  if (bytes === null) {
    indexCache.delete(deps);
    return null;
  }
  indexCache.set(deps, { bytes, at: now });
  return bytes;
}

/**
 * `GET /sitemap.xml` and `GET /sitemaps/:file`, mounted at the root in the route registry: level
 * `none`, no session read, the `web_seo` limiter in memory. A site closed to robots has none.
 */
export function sitemapRoutes(deps: Deps): Hono<RouterEnv> {
  const router = new Hono<RouterEnv>();

  router.get('/sitemap.xml', limit(deps, 'web_seo'), compress({ encoding: 'gzip' }), async (c) => {
    if (deps.env.closedToRobots) {
      return notFound(c);
    }
    const bytes = await currentIndex(deps);
    if (bytes === null) {
      return notFound(c);
    }
    // A copy over its own ArrayBuffer, the body type Hono takes.
    return c.body(new Uint8Array(bytes), 200, {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': CACHE_CONTROL,
    });
  });

  // The parts are already gzip: served as stored, never compressed again and with no encoding.
  router.get('/sitemaps/:file', limit(deps, 'web_seo'), async (c) => {
    const file = c.req.param('file');
    if (deps.env.closedToRobots || !PART_NAME.test(file)) {
      return notFound(c);
    }
    const bytes = await readObject(deps, `sitemaps/${file}`);
    if (bytes === null) {
      return notFound(c);
    }
    return c.body(new Uint8Array(bytes), 200, {
      'Content-Type': 'application/gzip',
      'Cache-Control': CACHE_CONTROL,
    });
  });

  return router;
}
