// E-WEB-14 and L-og-input: the share image of an office, rendered on a miss of both caches and
// stored in the media bucket under a key that changes with everything drawn.
import { createHash } from 'node:crypto';
import { GetObjectCommand, NoSuchKey, PutObjectCommand } from '@aws-sdk/client-s3';
import { CANVAS, canvasColorsFrom } from '@citizenrun/cards';
import type { CanvasColors, CardTheme, RunAgainstData } from '@citizenrun/cards';
import {
  buildPreviewElement,
  PREVIEW_TEMPLATE_VERSION,
  renderCardPng,
} from '@citizenrun/cards/server';
import type { PreviewInput, PreviewLink } from '@citizenrun/cards/server';
import { people } from '@citizenrun/db';
import { BRAND, color, createI18n, issue, localDateTimeIn, RESOURCES } from '@citizenrun/shared';
import type { PersonSummary, TFunction } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import type { Context } from 'hono';
import type { Deps } from '../deps.ts';
import { errorClassOf } from '../lib/process-errors.ts';
import { OUTBOUND_TIMEOUT_MS } from '../lib/outbound-fetch.ts';
import { checkRateLimitPolicy, limit } from '../middleware/rate-limit.ts';
import type { ApiEnv as RouterEnv } from '../router.ts';
import {
  civicReadContextOf,
  loadOfficeSummaries,
  loadPersonSummaries,
} from '../services/civic/loaders.ts';
import { featuredPersonIds } from '../services/feed/featured-person.ts';
import { currentTileVersion } from '../services/tiles/tile-version.ts';
import {
  createLru,
  createRenderSlots,
  createSingleFlight,
  OG_LRU_ENTRIES,
  OG_LRU_MAX_ENTRY_BYTES,
  OG_RENDERS_PER_REPLICA,
  OG_SLOT_WAIT_MS,
  RenderSlotTimeoutError,
} from './og-cache.ts';
import { choosePhoto, photoDataUri } from './og-photo.ts';
import type { OgPhoto } from './og-photo.ts';

export type OgType = 'office' | 'person' | 'user' | 'post' | 'default';
export type OgParams = {
  type: OgType;
  id: string;
  format: 'preview' | 'share';
  theme: CardTheme;
  locale: string;
  now: Date;
};
/** What the caller may decide; the default is `{ photoSlotEnabled: CANVAS.photoSlotEnabled }`. */
export type OgOptions = { photoSlotEnabled: boolean };
export type OgSource = {
  data: RunAgainstData;
  photo: OgPhoto | null;
  asOf: string;
  link: PreviewLink;
};
export type OgInput =
  | { found: false }
  | {
      found: true;
      render: () => Promise<Uint8Array>;
      dataHash: string;
      bundleVersion: string;
      noindex: boolean;
    };

const OG_TYPES: readonly OgType[] = ['office', 'person', 'user', 'post', 'default'];
const FILE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.png$/;
const VERSION_PARAM = /^[0-9a-f]{16}$/;
/** The locales the API's catalogs hold: `en` at launch. */
const LOCALES: ReadonlySet<string> = new Set(Object.keys(RESOURCES));
const DEFAULTS = { format: 'preview', theme: 'light', locale: 'en' } as const;

const PLAIN_TEXT = 'text/plain; charset=utf-8';
const PNG = 'image/png';
/** The header of an image whose URL carries its current hash, and of every stored object (E-WEB-14). */
const IMMUTABLE = 'public, max-age=31536000, immutable';
/** The header of an office image fetched without its current hash (E-WEB-14). */
const OFFICE_MAX_AGE = 'public, max-age=3600, s-maxage=3600';
const HASH_LENGTH = 16;
const HTTP_NOT_FOUND = 404;

/** The route's registered pattern inside `/og`: a request line logs `/og/:type/:file`, never the path. */
export const OG_ROUTE_PATH = '/:type/:file';

/**
 * E-WEB-14 step 1: the request's parts, or `bad` (400) for a malformed one, or `notServed` (404)
 * for a well-formed request this build does not draw.
 */
export function parseOgRequest(
  type: string,
  file: string,
  query: Record<string, string | undefined>,
):
  | { kind: 'ok'; params: Omit<OgParams, 'now'>; v: string | null }
  | { kind: 'bad' }
  | { kind: 'notServed' } {
  const ogType = OG_TYPES.find((known) => known === type);
  if (ogType === undefined) {
    return { kind: 'bad' };
  }
  // The fixed default path is drawn with the preview frame.
  if (ogType === 'default') {
    return { kind: 'notServed' };
  }
  const id = FILE.exec(file)?.[1];
  if (id === undefined) {
    return { kind: 'bad' };
  }
  const { format = DEFAULTS.format, theme = DEFAULTS.theme, locale = DEFAULTS.locale } = query;
  const v = query['v'] ?? null;
  if (format !== 'preview' && format !== 'share') {
    return { kind: 'bad' };
  }
  if (theme !== 'light' && theme !== 'dark') {
    return { kind: 'bad' };
  }
  if (!LOCALES.has(locale)) {
    return { kind: 'bad' };
  }
  if (v !== null && !VERSION_PARAM.test(v)) {
    return { kind: 'bad' };
  }
  if (format === 'share' && ogType !== 'office') {
    return { kind: 'bad' };
  }
  // E-WEB-14 step 1: only the office share is drawn yet.
  if (!(ogType === 'office' && format === 'share')) {
    return { kind: 'notServed' };
  }
  return { kind: 'ok', params: { type: ogType, id, format, theme, locale }, v };
}

/** The photo columns of one person, for choosePhoto. */
async function photoColumnsOf(
  deps: Deps,
  personId: string,
): Promise<Parameters<typeof choosePhoto>[0]> {
  // index: people_pkey
  const [row] = await deps.db
    .select({
      photoKey: people.photoKey,
      photoWidth: people.photoWidth,
      photoHeight: people.photoHeight,
      photoLicense: people.photoLicense,
    })
    .from(people)
    .where(eq(people.id, personId));
  return row ?? null;
}

/**
 * L-og-input's `office` row with no viewer (logged-out semantics; blocks do not apply): the office's
 * CARD-run-against data with its featured officeholder (D-485) and no result, the photo the image
 * may draw, the jurisdiction-local date, and the office's link. Null when no office has the id.
 */
export async function loadOgSource(
  deps: Deps,
  params: OgParams,
  options: OgOptions = { photoSlotEnabled: CANVAS.photoSlotEnabled },
): Promise<OgSource | null> {
  if (params.type !== 'office') {
    throw new Error(`og source not served: ${params.type}`);
  }
  const ctx = civicReadContextOf(deps);
  const offices = await loadOfficeSummaries(deps.db, {
    ids: [params.id],
    viewerId: null,
    now: params.now,
    ctx,
  });
  const office = offices.get(params.id);
  if (office === undefined) {
    return null;
  }
  const featuredId = (await featuredPersonIds(deps.db, [office.id])).get(office.id) ?? null;
  let featuredPerson: PersonSummary | null = null;
  let photo: OgPhoto | null = null;
  if (featuredId !== null) {
    const persons = await loadPersonSummaries(deps.db, {
      ids: [featuredId],
      viewerId: null,
      now: params.now,
      ctx,
    });
    featuredPerson = persons.get(featuredId) ?? null;
    photo = choosePhoto(await photoColumnsOf(deps, featuredId), options);
  }
  return {
    // No feed item exists in a shared image, so there is no result to state.
    data: { office, featuredPerson, lastResult: null },
    photo,
    asOf: localDateTimeIn(office.jurisdiction.timezone, params.now).date,
    link: { host: new URL(deps.env.PUBLIC_URL).host, path: `/office/${office.slug}` },
  };
}

/** The element input of the office share (07a section 10.2). */
export function ogPreviewInput(
  source: OgSource,
  params: OgParams,
  photoDataUri: string | null,
): PreviewInput {
  return {
    type: 'office',
    format: 'share',
    theme: params.theme,
    data: source.data,
    photoDataUri,
    link: source.link,
  };
}

/** The canvas colors of each theme, from the token module, as the golden files draw them. */
const OG_COLORS: Readonly<Record<CardTheme, CanvasColors>> = {
  light: canvasColorsFrom('light', color.light, issue, color.light),
  dark: canvasColorsFrom('dark', color.dark, issue, color.light),
};

const OG_BRAND = { displayName: BRAND.displayName, slug: BRAND.slug } as const;

// One instance per process, made on the first render: importing this file creates nothing.
let i18n: ReturnType<typeof createI18n> | null = null;

function translatorFor(locale: string): TFunction {
  i18n ??= createI18n({ lng: 'en' });
  // The typed t accepts catalog keys only; the card builders pass each key as a plain string.
  return i18n.getFixedT(locale) as unknown as TFunction;
}

/** The canonical JSON of a value: keys sorted at every depth, arrays in order, no white space, absent keys left out. */
function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : canonicalJson(item))).join(',')}]`;
  }
  const entries = Object.entries(value)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`;
}

/** The first 16 hex characters of the SHA-256 of the canonical JSON of the drawn input (03e section 9.6). */
export function ogDataHash(parts: {
  type: OgType;
  format: string;
  theme: CardTheme;
  locale: string;
  asOf: string | null;
  data: unknown;
}): string {
  const hashed = {
    type: parts.type,
    format: parts.format,
    theme: parts.theme,
    locale: parts.locale,
    asOf: parts.asOf,
    data: parts.data,
  };
  return createHash('sha256')
    .update(canonicalJson(hashed), 'utf8')
    .digest('hex')
    .slice(0, HASH_LENGTH);
}

/** The object key of a stored image (03e section 9.6). */
export function ogCacheKey(parts: {
  type: OgType;
  id: string;
  format: string;
  theme: CardTheme;
  locale: string;
  bundleVersion: string;
  dataHash: string;
}): string {
  const file = [
    String(PREVIEW_TEMPLATE_VERSION),
    parts.format,
    parts.theme,
    parts.locale,
    parts.bundleVersion,
    parts.dataHash,
  ].join('-');
  return `og/${parts.type}/${parts.id}/${file}.png`;
}

/** A person's photo named by its object key and size: a presigned URL changes every 12 hours (D-249). */
function photoByKey(person: PersonSummary | null): unknown {
  if (person === null) {
    return null;
  }
  const { photo } = person;
  return {
    ...person,
    photo: photo === null ? null : { key: photo.key, width: photo.width, height: photo.height },
  };
}

/** What the hash covers of a source: the drawn data with photos named by key, the chosen photo and the link. */
function hashedDataOf(source: OgSource): unknown {
  const { office, featuredPerson, lastResult } = source.data;
  return {
    run: {
      office: { ...office, featuredOfficeholder: photoByKey(office.featuredOfficeholder) },
      featuredPerson: photoByKey(featuredPerson),
      lastResult,
    },
    photoKey: source.photo?.key ?? null,
    link: source.link,
  };
}

/**
 * L-og-input: the drawn input of a request with no viewer, its hash and the bundle version, and a
 * render that reads the photo bytes only when it is called. `{ found: false }` when no office has
 * the id.
 */
export async function buildOgInput(
  deps: Deps,
  params: OgParams,
  options?: OgOptions,
): Promise<OgInput> {
  const source = await loadOgSource(deps, params, options);
  if (source === null) {
    return { found: false };
  }
  const bundleVersion = await currentTileVersion(deps);
  const dataHash = ogDataHash({
    type: params.type,
    format: params.format,
    theme: params.theme,
    locale: params.locale,
    asOf: source.asOf,
    data: hashedDataOf(source),
  });
  const render = async (): Promise<Uint8Array> => {
    const uri = await photoDataUri(deps, source.photo, { type: 'office', id: params.id });
    const preview = buildPreviewElement(
      ogPreviewInput(source, params, uri),
      OG_COLORS,
      translatorFor(params.locale),
      // The same instant as asOf, so the day count and the key's day agree (07a section 10.4).
      { locale: params.locale, now: params.now },
      OG_BRAND,
    );
    return renderCardPng(preview.element, {
      width: preview.width,
      height: preview.height,
      fontDir: deps.fontDir,
    });
  };
  return { found: true, render, dataHash, bundleVersion, noindex: false };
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

/** The stored image of a key, or null on a miss; a bucket error other than a missing key is logged and is a miss. */
async function readStored(deps: Deps, key: string): Promise<Uint8Array | null> {
  const { client, bucket } = deps.storage.media;
  try {
    const object = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }), {
      abortSignal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS.bucket),
    });
    return object.Body === undefined ? null : await object.Body.transformToByteArray();
  } catch (error) {
    if (!isMissingObject(error)) {
      deps.logger.warn('og.cache_read_failed', { errorClass: errorClassOf(error) });
    }
    return null;
  }
}

/** Stores a rendered image; a failed write is logged and the bytes are still served. */
async function writeStored(deps: Deps, key: string, bytes: Uint8Array): Promise<void> {
  const { client, bucket } = deps.storage.media;
  try {
    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: bytes,
        ContentType: PNG,
        CacheControl: IMMUTABLE,
      }),
      { abortSignal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS.bucket) },
    );
  } catch (error) {
    deps.logger.warn('og.cache_write_failed', { errorClass: errorClassOf(error) });
  }
}

function plain(c: Context<RouterEnv>, status: 400 | 404 | 429 | 503, body: string): Response {
  return c.text(body, status, { 'Content-Type': PLAIN_TEXT });
}

function notFound(c: Context<RouterEnv>): Response {
  c.set('errorCode', 'not_found');
  return c.text('Not found', 404, { 'Content-Type': PLAIN_TEXT, 'Cache-Control': 'no-store' });
}

/** Whether an If-None-Match header names the entity tag. */
function matchesEtag(header: string | undefined, etag: string): boolean {
  if (header === undefined) {
    return false;
  }
  return header
    .split(',')
    .map((part) => part.trim())
    .some((part) => part === etag || part === `W/${etag}`);
}

/**
 * The `/og` router (E-WEB-14): one `GET` (and so `HEAD`) route at level `none` under the `web_og`
 * policy, outside `/v1`, so no session is read. Its LRU, its flights and its render slots belong
 * to this router, one per app and so one per replica. Any other path under `/og` is 404.
 */
export function ogRoutes(deps: Deps): Hono<RouterEnv> {
  const router = new Hono<RouterEnv>();
  const lru = createLru(OG_LRU_ENTRIES, OG_LRU_MAX_ENTRY_BYTES);
  const flights = createSingleFlight<Uint8Array>();
  const slots = createRenderSlots({ max: OG_RENDERS_PER_REPLICA, waitMs: OG_SLOT_WAIT_MS });

  router.get(OG_ROUTE_PATH, limit(deps, 'web_og'), async (c) => {
    const parsed = parseOgRequest(c.req.param('type'), c.req.param('file'), c.req.query());
    if (parsed.kind === 'bad') {
      c.set('errorCode', 'invalid_request');
      return plain(c, 400, 'Bad request');
    }
    if (parsed.kind === 'notServed') {
      return notFound(c);
    }
    const now = deps.clock.now();
    const params: OgParams = { ...parsed.params, now };
    const input = await buildOgInput(deps, params);
    if (!input.found) {
      return notFound(c);
    }
    const etag = `"${input.dataHash}"`;
    const cacheControl = parsed.v === input.dataHash ? IMMUTABLE : OFFICE_MAX_AGE;
    if (matchesEtag(c.req.header('if-none-match'), etag)) {
      return c.body(null, 304, { ETag: etag, 'Cache-Control': cacheControl });
    }

    const key = ogCacheKey({
      type: params.type,
      id: params.id,
      format: params.format,
      theme: params.theme,
      locale: params.locale,
      bundleVersion: input.bundleVersion,
      dataHash: input.dataHash,
    });
    let bytes = lru.get(key) ?? null;
    if (bytes === null) {
      bytes = await readStored(deps, key);
      if (bytes !== null) {
        lru.set(key, bytes);
      }
    }
    if (bytes === null) {
      // Every request that misses both caches counts, one that joins a render in flight included.
      const allowed = await checkRateLimitPolicy(deps, {
        policy: 'web_og_render',
        userId: null,
        addrHash: c.get('addrHash'),
        now,
      });
      if (!allowed.ok) {
        c.set('errorCode', 'rate_limited');
        return c.text('Too many requests', 429, {
          'Content-Type': PLAIN_TEXT,
          'Retry-After': String(allowed.retryAfterSeconds),
        });
      }
      try {
        bytes = await flights.run(key, async () => {
          const release = await slots.acquire();
          let rendered: Uint8Array;
          try {
            const start = performance.now();
            rendered = await input.render();
            deps.logger.info('og.render', {
              type: params.type,
              format: params.format,
              theme: params.theme,
              durationMs: Math.round(performance.now() - start),
            });
          } finally {
            release();
          }
          await writeStored(deps, key, rendered);
          lru.set(key, rendered);
          return rendered;
        });
      } catch (error) {
        if (error instanceof RenderSlotTimeoutError) {
          c.set('errorCode', 'unavailable');
          return plain(c, 503, 'Service unavailable');
        }
        deps.logger.error('og.render_failed', { errorClass: errorClassOf(error) });
        throw error;
      }
    }
    // The bytes go out as they are, never compressed again (D-503), in a copy over its own
    // ArrayBuffer, the body type Hono takes.
    return c.body(new Uint8Array(bytes), 200, {
      'Content-Type': PNG,
      ETag: etag,
      'Cache-Control': cacheControl,
    });
  });

  // Nothing else under /og reaches the static files or the shell.
  router.all('*', (c) => notFound(c));
  return router;
}
