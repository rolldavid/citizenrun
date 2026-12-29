// E-WEB-14 and L-og-input: the link preview of an office, a candidate, a user, a post and the
// default page, and the share image of an office, rendered on a miss of both caches and stored in
// the media bucket under a key that changes with everything drawn. An image that states money or a
// record is rendered for each request and stored nowhere.
import { GetObjectCommand, NoSuchKey, PutObjectCommand } from '@aws-sdk/client-s3';
import {
  CANVAS,
  canvasColorsFrom,
  drawsMoneyOrRecord,
  PHOTO_BOX,
  runAgainstAltTextSentences,
} from '@citizenrun/cards';
import type { CanvasColors, CardTheme, RunAgainstData } from '@citizenrun/cards';
import {
  buildPreviewElement,
  PREVIEW_TEMPLATE_VERSION,
  renderCardPng,
} from '@citizenrun/cards/server';
import type { PreviewInput, PreviewLink } from '@citizenrun/cards/server';
import { feedOpen, people, postMedia, posts, users } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import {
  assertNever,
  personStanding,
  BRAND,
  color,
  createI18n,
  issue,
  localDateTimeIn,
  RESOURCES,
} from '@citizenrun/shared';
import type {
  OfficeRef,
  PageImage,
  PersonDetail,
  PersonSummary,
  TFunction,
} from '@citizenrun/shared';
import { asc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import type { Context } from 'hono';
import type { Deps } from '../deps.ts';
import { errorClassOf } from '../lib/process-errors.ts';
import { OUTBOUND_TIMEOUT_MS } from '../lib/outbound-fetch.ts';
import { checkRateLimitPolicy, limit } from '../middleware/rate-limit.ts';
import type { ApiEnv as RouterEnv } from '../router.ts';
import {
  civicReadContextOf,
  feedReadContextOf,
  loadOfficeSummaries,
} from '../services/civic/loaders.ts';
import type { CivicReadContext } from '../services/civic/loaders.ts';
import { loadFeaturedOffices } from '../services/feed/featured-person.ts';
import { loadPersonDetail } from '../services/people/get-person.ts';
import { shareRefOf } from '../services/posts/post-view.ts';
import { recordContextReader } from '../services/records/context.ts';
import { loadShared } from '../services/shares/load-shared.ts';
import type { ShareRef } from '../services/shares/load-shared.ts';
import { currentTileVersion } from '../services/tiles/tile-version.ts';
import { encodeOgImage, OG_CONTENT_TYPES } from './og-encode.ts';
import type { OgEncoding } from './og-encode.ts';
import { ogDataHash, previewLink } from './og-hash.ts';
import type { OgType } from './og-hash.ts';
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
import { choosePhoto, embedJpeg } from './og-photo.ts';
import type { OgPhoto } from './og-photo.ts';

export { ogDataHash, type OgType } from './og-hash.ts';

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
  /** Every photoDataUri and imageDataUri still null. */
  input: PreviewInput;
  /** The hashed `data`: what is drawn, photos named by object key, never bytes. */
  data: unknown;
  /** The jurisdiction-local date when the image prints days left. */
  asOf: string | null;
  /** Office, person: the featured officeholder's photo, only under the photo rule. */
  photo: OgPhoto | null;
  /** Post: the first image (1080.jpg) or the video poster. */
  imageKey: string | null;
  /** User and post. */
  noindex: boolean;
  link: PreviewLink;
};
export type OgInput =
  | { found: false }
  | {
      found: true;
      /** The image in an encoding, PNG unless asked. */
      render: (encoding?: OgEncoding) => Promise<Uint8Array>;
      dataHash: string;
      bundleVersion: string;
      noindex: boolean;
      /** False for an image that states money or a record: a hold takes effect on the next fetch (INV-82). */
      keep: boolean;
    };
export type PersonPreviewStatus =
  'committee' | 'filed' | 'won' | 'holds' | 'term_ran' | 'term_ended' | 'none';

const OG_TYPES: readonly OgType[] = ['office', 'person', 'user', 'post', 'default'];
const FILE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(png|webp)$/;
/** The one file of the default preview, and the id segment of its cache key. */
const DEFAULT_FILE = 'site.png';
const DEFAULT_ID = 'site';
const VERSION_PARAM = /^[0-9a-f]{16}$/;
/** The locales the API's catalogs hold: `en` at launch. */
const LOCALES: ReadonlySet<string> = new Set(Object.keys(RESOURCES));
const DEFAULTS = { format: 'preview', theme: 'light', locale: 'en' } as const;
/** A post preview's caption, cut at a word boundary (L-og-input). */
const CAPTION_MAX = 140;
/** The left box of the preview frame, which a post's image fills (CARD-photo-embed). */
const POST_IMAGE_BOX = { width: 504, height: 630 } as const;

const PLAIN_TEXT = 'text/plain; charset=utf-8';
/** The header of an image whose URL carries its current hash, and of every stored object (E-WEB-14). */
const IMMUTABLE = 'public, max-age=31536000, immutable';
/** The header of an office, person or default image fetched without its current hash (E-WEB-14). */
const HOURLY = 'public, max-age=3600, s-maxage=3600';
/** The header of a user or post image fetched without its current hash (E-WEB-14). */
const TEN_MINUTES = 'public, max-age=600, s-maxage=600';
const HTTP_NOT_FOUND = 404;

/** The route's registered pattern inside `/og`: a request line logs `/og/:type/:file`, never the path. */
export const OG_ROUTE_PATH = '/:type/:file';

/**
 * E-WEB-14 "Request": the request's parts and the file's encoding, or `bad` (400) for a malformed
 * one, or `notServed` (404) for a `default` path other than the one fixed file. A `.webp` file is
 * an office share only, the image a public page's hero shows.
 */
export function parseOgRequest(
  type: string,
  file: string,
  query: Record<string, string | undefined>,
):
  | { kind: 'ok'; params: Omit<OgParams, 'now'>; v: string | null; encoding: OgEncoding }
  | { kind: 'bad' }
  | { kind: 'notServed' } {
  const ogType = OG_TYPES.find((known) => known === type);
  if (ogType === undefined) {
    return { kind: 'bad' };
  }
  let id: string;
  let encoding: OgEncoding = 'png';
  if (ogType === 'default') {
    if (file !== DEFAULT_FILE) {
      return { kind: 'notServed' };
    }
    id = DEFAULT_ID;
  } else {
    const match = FILE.exec(file);
    if (match?.[1] === undefined) {
      return { kind: 'bad' };
    }
    id = match[1];
    encoding = match[2] === 'webp' ? 'webp' : 'png';
  }
  const { format = DEFAULTS.format, theme = DEFAULTS.theme, locale = DEFAULTS.locale } = query;
  const v = query['v'] ?? null;
  if (format !== 'preview' && format !== 'share') {
    return { kind: 'bad' };
  }
  if (format === 'share' && ogType !== 'office') {
    return { kind: 'bad' };
  }
  if (encoding === 'webp' && format !== 'share') {
    return { kind: 'bad' };
  }
  if (theme !== 'light' && theme !== 'dark') {
    return { kind: 'bad' };
  }
  // Every preview is drawn light: dark is a share's theme only.
  if (theme === 'dark' && format === 'preview') {
    return { kind: 'bad' };
  }
  if (!LOCALES.has(locale)) {
    return { kind: 'bad' };
  }
  if (v !== null && !VERSION_PARAM.test(v)) {
    return { kind: 'bad' };
  }
  return { kind: 'ok', params: { type: ogType, id, format, theme, locale }, v, encoding };
}

/** The photo columns of one person, for choosePhoto. */
async function photoColumnsOf(
  db: Db,
  personId: string,
): Promise<Parameters<typeof choosePhoto>[0]> {
  // index: people_pkey
  const [row] = await db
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

type RunAgainstSource = {
  data: RunAgainstData;
  /** The data as the hash covers it: every person's photo named by key and size. */
  hashed: unknown;
  photo: OgPhoto | null;
  timezone: string | null;
};

/**
 * The CARD-run-against data of an office with no viewer (logged-out semantics; blocks do not
 * apply): the office with its featured officeholder (D-485) and no result, and the photo an image
 * may draw. Null when no office has the id.
 */
async function loadRunAgainstData(
  db: Db,
  officeId: string,
  now: Date,
  options: OgOptions,
  ctx: CivicReadContext,
): Promise<RunAgainstSource | null> {
  const summaries = await loadOfficeSummaries(db, { ids: [officeId], viewerId: null, now, ctx });
  const featured = await loadFeaturedOffices(db, {
    offices: [...summaries.values()],
    viewerId: null,
    now,
    ctx,
  });
  const shown = featured.get(officeId);
  if (shown === undefined) {
    return null;
  }
  const { office, featuredPerson } = shown;
  const photo =
    featuredPerson === null
      ? null
      : choosePhoto(await photoColumnsOf(db, featuredPerson.id), options);
  // No feed item exists in a preview, so there is no result to state.
  const data: RunAgainstData = { office, featuredPerson, lastResult: null };
  return {
    data,
    hashed: {
      office: { ...office, featuredOfficeholder: photoByKey(office.featuredOfficeholder) },
      featuredPerson: photoByKey(featuredPerson),
      lastResult: null,
    },
    photo,
    timezone: office.jurisdiction.timezone,
  };
}

/**
 * The status and office a candidate preview names, as the candidate page does (D-1144); no office
 * beside a race that was lost or left, of which nothing is said.
 */
export function personPreviewStatus(
  detail: PersonDetail,
  now: Date,
): { status: PersonPreviewStatus; office: OfficeRef | null } {
  const { status, office } = personStanding(detail, now);
  return { status, office: status === 'none' ? null : office };
}

const ELLIPSIS = '…';

/** A caption cut to at most `max` code points at a word boundary, ending in U+2026 when cut. */
export function cutCaption(text: string, max: number): string {
  // Code points, so a cut never splits a surrogate pair.
  const points = Array.from(text.trim());
  if (points.length <= max) {
    return points.join('');
  }
  const head = points.slice(0, max - 1);
  const space = head.lastIndexOf(' ');
  const kept = space > 0 ? head.slice(0, space) : head;
  return kept.join('').trimEnd() + ELLIPSIS;
}

const NOT_FOUND = null;

async function officeSource(
  deps: Deps,
  params: OgParams,
  options: OgOptions,
  ctx: CivicReadContext,
): Promise<OgSource | null> {
  const run = await loadRunAgainstData(deps.db, params.id, params.now, options, ctx);
  if (run === null) {
    return NOT_FOUND;
  }
  const link = previewLink(deps.env.PUBLIC_URL, `/office/${run.data.office.slug}`);
  return {
    input: {
      type: 'office',
      format: params.format,
      theme: params.theme,
      data: run.data,
      photoDataUri: null,
      link,
    },
    data: { run: run.hashed, photoKey: run.photo?.key ?? null, link },
    asOf: localDateTimeIn(run.timezone, params.now).date,
    photo: run.photo,
    imageKey: null,
    noindex: false,
    link,
  };
}

async function personSource(
  deps: Deps,
  params: OgParams,
  options: OgOptions,
  ctx: CivicReadContext,
): Promise<OgSource | null> {
  // index: people_pkey. The image does not follow a merge, unlike the person read.
  const [row] = await deps.db
    .select({ rosterOnly: people.rosterOnly, mergedInto: people.mergedInto })
    .from(people)
    .where(eq(people.id, params.id));
  if (row === undefined || row.rosterOnly || row.mergedInto !== null) {
    return NOT_FOUND;
  }
  const detail = await loadPersonDetail(deps, {
    idOrSlug: params.id,
    viewerId: null,
    now: params.now,
    publicPage: true,
  });
  if (detail === null) {
    return NOT_FOUND;
  }
  const { status, office } = personPreviewStatus(detail, params.now);
  const officeCard =
    office === null ? null : await loadRunAgainstData(deps.db, office.id, params.now, options, ctx);
  const link = previewLink(deps.env.PUBLIC_URL, `/c/${detail.slug}`);
  const officeTitle = office?.title ?? null;
  // The office's featured officeholder under the photo rule; never the person's own photo (D-538).
  const photo = officeCard?.photo ?? null;
  return {
    input: {
      type: 'person',
      format: 'preview',
      name: detail.name,
      status,
      officeTitle,
      officeCard: officeCard?.data ?? null,
      photoDataUri: null,
      link,
    },
    data: {
      name: detail.name,
      status,
      officeTitle,
      officeCard: officeCard?.hashed ?? null,
      photoKey: photo?.key ?? null,
      link,
    },
    asOf: officeCard === null ? null : localDateTimeIn(officeCard.timezone, params.now).date,
    photo,
    imageKey: null,
    noindex: false,
    link,
  };
}

async function userSource(deps: Deps, params: OgParams): Promise<OgSource | null> {
  // index: users_pkey. No avatar column is read: a preview draws none (D-538).
  const [row] = await deps.db
    .select({ handle: users.handle, name: users.name, status: users.status })
    .from(users)
    .where(eq(users.id, params.id));
  if (row === undefined || row.status !== 'active' || row.handle === null) {
    return NOT_FOUND;
  }
  const { handle, name } = row;
  const link = previewLink(deps.env.PUBLIC_URL, `/u/${handle}`);
  return {
    input: { type: 'user', format: 'preview', handle, name, link },
    data: { handle, name, link },
    asOf: null,
    photo: null,
    imageKey: null,
    noindex: true,
    link,
  };
}

/**
 * The frame of what a share is about (D-1160): the office's or the person's own, with no vote and no
 * amount in it. A picture another site has kept cannot be called back, so a fact is in the preview's
 * text alone; the context without `deps` keeps money and record figures out of the office's card too.
 */
async function shareSource(
  deps: Deps,
  params: OgParams,
  options: OgOptions,
  ref: ShareRef,
): Promise<OgSource | null> {
  const ctx = feedReadContextOf(deps);
  const record = await recordContextReader(deps, params.now);
  const read = (
    await loadShared(deps.db, { refs: [ref], viewerId: null, now: params.now, ctx, record })
  ).get(ref.id);
  if (read === undefined || read.thing.state === 'gone') {
    return NOT_FOUND;
  }
  const source =
    read.officeId !== null
      ? await officeSource(deps, { ...params, id: read.officeId }, options, ctx)
      : read.personId !== null
        ? await personSource(deps, { ...params, id: read.personId }, options, ctx)
        : NOT_FOUND;
  return source === null ? NOT_FOUND : { ...source, noindex: true };
}

async function postSource(
  deps: Deps,
  params: OgParams,
  options: OgOptions,
): Promise<OgSource | null> {
  if (!feedOpen()) {
    return NOT_FOUND;
  }
  // index: posts_pkey, users_pkey. No avatar column is read: a preview draws none (D-538).
  const [row] = await deps.db
    .select({
      kind: posts.kind,
      status: posts.status,
      caption: posts.caption,
      handle: users.handle,
      name: users.name,
      authorStatus: users.status,
      sharedOfficeId: posts.sharedOfficeId,
      shareType: posts.shareType,
      shareKey: posts.shareKey,
      sharePersonId: posts.sharePersonId,
      shareDigest: posts.shareDigest,
    })
    .from(posts)
    .innerJoin(users, eq(users.id, posts.authorId))
    .where(eq(posts.id, params.id));
  if (
    row === undefined ||
    row.status !== 'live' ||
    row.authorStatus !== 'active' ||
    row.handle === null
  ) {
    return NOT_FOUND;
  }
  const shared = shareRefOf({ ...row, id: params.id });
  if (shared !== null) {
    return shareSource(deps, params, options, shared);
  }
  if (row.kind !== 'post') {
    return NOT_FOUND;
  }
  // index: post_media_position_key
  const [media] = await deps.db
    .select({
      kind: postMedia.kind,
      objectKey: postMedia.objectKey,
      posterKey: postMedia.posterKey,
    })
    .from(postMedia)
    .where(eq(postMedia.postId, params.id))
    .orderBy(asc(postMedia.position))
    .limit(1);
  const imageKey =
    media === undefined ? null : media.kind === 'video' ? media.posterKey : media.objectKey;
  const caption =
    row.caption === null || row.caption.trim() === '' ? null : cutCaption(row.caption, CAPTION_MAX);
  const { handle, name } = row;
  const link = previewLink(deps.env.PUBLIC_URL, `/p/${params.id}`);
  return {
    input: { type: 'post', format: 'preview', handle, name, imageDataUri: null, caption, link },
    data: { handle, name, imageKey, caption, link },
    asOf: null,
    photo: null,
    imageKey,
    noindex: true,
    link,
  };
}

function defaultSource(deps: Deps): OgSource {
  const link = previewLink(deps.env.PUBLIC_URL, '/');
  return {
    input: { type: 'default', format: 'preview', link },
    data: { link },
    asOf: null,
    photo: null,
    imageKey: null,
    noindex: false,
    link,
  };
}

/**
 * L-og-input with no viewer (logged-out semantics; blocks do not apply, live posts and active
 * users still do): what a request draws, what its hash covers, the objects a render reads and
 * whether the image is `noindex`. Null when the thing the image shows is not public.
 */
export async function loadOgSource(
  deps: Deps,
  params: OgParams,
  options: OgOptions = { photoSlotEnabled: CANVAS.photoSlotEnabled },
): Promise<OgSource | null> {
  switch (params.type) {
    case 'office':
      return officeSource(deps, params, options, civicReadContextOf(deps));
    case 'person':
      return personSource(deps, params, options, civicReadContextOf(deps));
    case 'user':
      return userSource(deps, params);
    case 'post':
      return postSource(deps, params, options);
    case 'default':
      return defaultSource(deps);
    default:
      return assertNever(params.type);
  }
}

/**
 * The element input of a source, with its photo set: an office takes the asked format and theme,
 * a person its office's photo. Nothing in it is read here.
 */
export function ogPreviewInput(
  source: OgSource,
  params: Pick<OgParams, 'format' | 'theme'>,
  photoDataUri: string | null,
): PreviewInput {
  const { input } = source;
  switch (input.type) {
    case 'office':
      return { ...input, format: params.format, theme: params.theme, photoDataUri };
    case 'person':
      return { ...input, photoDataUri };
    case 'user':
    case 'post':
    case 'default':
      return input;
    default:
      return assertNever(input);
  }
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

/**
 * Whether a drawn image may be kept outside this process: in the bucket, by a browser or by a proxy.
 * One whose win line states a figure of money or of a record is kept in the process alone, under a
 * key made from what it draws, so a held figure is under another key (12c section 10.4).
 */
function mayKeep(source: OgSource, params: Pick<OgParams, 'locale' | 'now'>): boolean {
  const { input } = source;
  let card: RunAgainstData | null = null;
  if (input.type === 'office') {
    card = input.data;
  } else if (input.type === 'person') {
    card = input.officeCard;
  }
  return (
    card === null ||
    !drawsMoneyOrRecord(card.office, translatorFor(params.locale), {
      locale: params.locale,
      now: params.now,
    })
  );
}

/** The object key of a stored image (03e section 9.6); its extension is the encoding's, PNG unless named. */
export function ogCacheKey(parts: {
  type: OgType;
  id: string;
  format: string;
  theme: CardTheme;
  locale: string;
  bundleVersion: string;
  dataHash: string;
  encoding?: OgEncoding;
}): string {
  const file = [
    String(PREVIEW_TEMPLATE_VERSION),
    parts.format,
    parts.theme,
    parts.locale,
    parts.bundleVersion,
    parts.dataHash,
  ].join('-');
  return `og/${parts.type}/${parts.id}/${file}.${parts.encoding ?? 'png'}`;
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

/**
 * The JPEG data URI of a media object cropped to the box (CARD-photo-embed), or null when the object
 * is missing (logs og.media_missing) or not an image the decoder reads (logs og.media_unreadable).
 * The lines carry the type and the id only, never the key. A bucket that cannot be reached throws.
 */
async function embeddedObject(
  deps: Deps,
  key: string,
  box: { width: number; height: number },
  ids: { type: OgType; id: string },
): Promise<string | null> {
  const { client, bucket } = deps.storage.media;
  let bytes: Uint8Array;
  try {
    const object = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }), {
      abortSignal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS.bucket),
    });
    bytes =
      object.Body === undefined ? new Uint8Array(0) : await object.Body.transformToByteArray();
  } catch (error) {
    if (isMissingObject(error)) {
      deps.logger.warn('og.media_missing', { type: ids.type, id: ids.id });
      return null;
    }
    throw error;
  }
  if (bytes.byteLength > 0) {
    try {
      return await embedJpeg(bytes, box);
    } catch {
      // An object that is not an image leaves the chair or the illustration, as a missing one does.
    }
  }
  deps.logger.warn('og.media_unreadable', { type: ids.type, id: ids.id });
  return null;
}

/**
 * Draws a source: reads its photo or post image from the media bucket (JPEG only, D-273), builds
 * the element and renders the PNG. Called only on a miss of both caches.
 */
export async function renderOg(
  deps: Deps,
  source: OgSource,
  args: {
    id: string;
    format: 'preview' | 'share';
    theme: 'light' | 'dark';
    locale: string;
    now: Date;
  },
): Promise<{ png: Uint8Array; alt: string; width: number; height: number }> {
  const ids = { type: source.input.type, id: args.id };
  const photoUri =
    source.photo === null ? null : await embeddedObject(deps, source.photo.key, PHOTO_BOX, ids);
  let input = ogPreviewInput(source, args, photoUri);
  if (input.type === 'post' && source.imageKey !== null) {
    input = {
      ...input,
      imageDataUri: await embeddedObject(deps, source.imageKey, POST_IMAGE_BOX, ids),
    };
  }
  const { element, width, height, alt } = buildPreviewElement(
    input,
    OG_COLORS,
    translatorFor(args.locale),
    // The same instant as asOf, so the day count and the key's day agree (07a section 10.4).
    { locale: args.locale, now: args.now },
    OG_BRAND,
  );
  const png = await renderCardPng(element, { width, height, fontDir: deps.fontDir });
  return { png, alt, width, height };
}

/**
 * L-og-input: the drawn input of a request with no viewer, its hash and the bundle version, and a
 * render that reads the photo bytes only when it is called. `{ found: false }` when the thing the
 * image shows is not public.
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
    data: source.data,
  });
  const render = async (encoding: OgEncoding = 'png'): Promise<Uint8Array> =>
    encodeOgImage((await renderOg(deps, source, params)).png, encoding);
  return {
    found: true,
    render,
    dataHash,
    bundleVersion,
    noindex: source.noindex,
    keep: mayKeep(source, params),
  };
}

/** The image meta of an office page (E-WEB-15): its three image hashes, the alt and the alt sentences. */
export type OfficeImageMeta = {
  previewHash: string;
  shareLightHash: string;
  shareDarkHash: string;
  alt: string;
  altSentences: readonly string[];
};

/** The locale of the public pages' images and text. */
const PAGE_LOCALE = 'en';

/** The dataHash buildOgInput computes for a loaded source at the asked format and theme. */
function sourceHash(
  source: OgSource,
  params: Pick<OgParams, 'type' | 'format' | 'theme' | 'locale'>,
): string {
  return ogDataHash({
    type: params.type,
    format: params.format,
    theme: params.theme,
    locale: params.locale,
    asOf: source.asOf,
    data: source.data,
  });
}

/** The alt text buildPreviewElement returns for a source's light preview; nothing is rendered. */
function previewAlt(source: OgSource, now: Date): string {
  return buildPreviewElement(
    ogPreviewInput(source, { format: 'preview', theme: 'light' }, null),
    OG_COLORS,
    translatorFor(PAGE_LOCALE),
    { locale: PAGE_LOCALE, now },
    OG_BRAND,
  ).alt;
}

/**
 * An office page's image meta (03e section 9.6): the preview's hash and the two share hashes, each
 * the hash E-WEB-14 answers at the same `now`, from one data load; the preview's alt text and the
 * office card's alt sentences. No PNG is rendered and no bucket is read. Null for no office.
 */
export async function officeImageMeta(
  deps: Deps,
  input: { id: string; now: Date },
): Promise<OfficeImageMeta | null> {
  const params: OgParams = {
    type: 'office',
    id: input.id,
    format: 'preview',
    theme: 'light',
    locale: PAGE_LOCALE,
    now: input.now,
  };
  const source = await loadOgSource(deps, params);
  if (source === null || source.input.type !== 'office') {
    return null;
  }
  const altSentences = runAgainstAltTextSentences(source.input.data, translatorFor(PAGE_LOCALE), {
    locale: PAGE_LOCALE,
    now: input.now,
  });
  return {
    previewHash: sourceHash(source, params),
    shareLightHash: sourceHash(source, { ...params, format: 'share', theme: 'light' }),
    shareDarkHash: sourceHash(source, { ...params, format: 'share', theme: 'dark' }),
    alt: previewAlt(source, input.now),
    altSentences,
  };
}

/**
 * The preview image of a candidate, user, post or default page (03e section 9.6): the hash E-WEB-14
 * answers at the same `now` and the preview's alt text. Null when the image is not served.
 */
export async function previewImageMeta(
  deps: Deps,
  input: { type: 'person' | 'user' | 'post' | 'default'; id: string | null; now: Date },
): Promise<PageImage | null> {
  let id = DEFAULT_ID;
  if (input.type !== 'default') {
    if (input.id === null) {
      return null;
    }
    id = input.id;
  }
  const params: OgParams = {
    type: input.type,
    id,
    format: 'preview',
    theme: 'light',
    locale: PAGE_LOCALE,
    now: input.now,
  };
  const source = await loadOgSource(deps, params);
  if (source === null) {
    return null;
  }
  return { hash: sourceHash(source, params), alt: previewAlt(source, input.now) };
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
async function writeStored(
  deps: Deps,
  key: string,
  bytes: Uint8Array,
  encoding: OgEncoding,
): Promise<void> {
  const { client, bucket } = deps.storage.media;
  try {
    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: bytes,
        ContentType: OG_CONTENT_TYPES[encoding],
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
 * How long a copy may be kept without asking again (E-WEB-14; D-146). A picture that can show a
 * person is asked for again soon, at the address with its current hash too, so that a copy kept by a
 * browser or a proxy does not outlive a takedown; only the site's own picture may be kept. Nobody
 * outside this process keeps a picture that states money or a record (12c section 10.4).
 */
function cacheOf(type: OgType, current: boolean, keep: boolean): string {
  if (!keep) {
    return 'no-store';
  }
  if (type === 'default' && current) {
    return IMMUTABLE;
  }
  return type === 'user' || type === 'post' ? TEN_MINUTES : HOURLY;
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
    const { encoding } = parsed;
    // The visibility check runs on every request before either cache is read, so a removed post or
    // a suspended user answers 404 at once although its image is still stored (INV-42).
    const input = await buildOgInput(deps, params);
    if (!input.found) {
      return notFound(c);
    }
    const etag = `"${input.dataHash}"`;
    const headers: Record<string, string> = {
      ETag: etag,
      'Cache-Control': cacheOf(params.type, parsed.v === input.dataHash, input.keep),
    };
    if (input.noindex) {
      headers['X-Robots-Tag'] = 'noindex';
    }
    if (matchesEtag(c.req.header('if-none-match'), etag)) {
      return c.body(null, 304, headers);
    }

    const key = ogCacheKey({
      type: params.type,
      id: params.id,
      format: params.format,
      theme: params.theme,
      locale: params.locale,
      bundleVersion: input.bundleVersion,
      dataHash: input.dataHash,
      encoding,
    });
    // What it draws was read above for this request, holds included, and is in the key.
    let bytes = lru.get(key) ?? null;
    if (bytes === null && input.keep) {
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
        networkHash: c.get('networkHash'),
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
            rendered = await input.render(encoding);
            deps.logger.info('og.render', {
              type: params.type,
              format: params.format,
              theme: params.theme,
              encoding,
              durationMs: Math.round(performance.now() - start),
            });
          } finally {
            release();
          }
          if (input.keep) {
            await writeStored(deps, key, rendered, encoding);
          }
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
      'Content-Type': OG_CONTENT_TYPES[encoding],
      ...headers,
    });
  });

  // Nothing else under /og reaches the static files or the shell.
  router.all('*', (c) => notFound(c));
  return router;
}
