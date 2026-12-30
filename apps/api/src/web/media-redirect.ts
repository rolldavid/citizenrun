// E-WEB-19 and L-media-key-resolver: the one way public pages and previews show public media
// from the private bucket. Only a key whose row allows it is ever signed (INV-54).
import { feedOpen, forms, people, personTakenDown, postMedia, posts, users } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { mediaUrl } from '@citizenrun/shared/storage';
import { and, eq, not, or, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import type { Context } from 'hono';
import type { Deps } from '../deps.ts';
import { limit } from '../middleware/rate-limit.ts';
import type { ApiEnv as RouterEnv } from '../router.ts';

const MAX_KEY_LENGTH = 300;
const KEY_CHARACTERS = /^[a-z0-9./-]+$/;
// A lower-case uuid and a lower-case SHA-256: keys are written in lower case (L-object-keys), so
// no second spelling of one object is admitted.
const U = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const H = '[0-9a-f]{64}';
const POST_MEDIA = new RegExp(
  `^posts/(${U})/(${U})/(?:1080\\.jpg|320\\.jpg|720\\.mp4|poster\\.jpg)$`,
);
const AVATAR = new RegExp(`^avatars/(${U})/(${U})/(?:320\\.jpg|1080\\.jpg)$`);
const CIVIC_PHOTO = new RegExp(`^civic/photos/${H}\\.jpg$`);
const PERSON_PHOTO = new RegExp(`^people/(${U})/${U}/320\\.jpg$`);
const BLANK_FORM = new RegExp(`^civic/forms/${H}\\.pdf$`);

const PREFIX = '/m/';
const PLAIN_TEXT = 'text/plain; charset=utf-8';
/** E-WEB-19: the `Location` is a bearer URL, so it is cached privately and briefly. */
const REDIRECT_CACHE = 'private, max-age=300';

type PublicMedia =
  | { kind: 'post'; postId: string; mediaId: string }
  | { kind: 'avatar'; userId: string; uploadId: string }
  | { kind: 'civicPhoto' }
  | { kind: 'personPhoto'; personId: string }
  | { kind: 'form' };

/** Whether a key has the shape of an object key: no traversal, no empty segment, no encoding. */
function hasKeyShape(key: string): boolean {
  return (
    key.length >= 1 &&
    key.length <= MAX_KEY_LENGTH &&
    KEY_CHARACTERS.test(key) &&
    !key.includes('..') &&
    !key.startsWith('/') &&
    !key.includes('//')
  );
}

/** The one public pattern a key matches, with its captures, or null. */
function matchPublicMedia(key: string): PublicMedia | null {
  const post = POST_MEDIA.exec(key);
  if (post?.[1] !== undefined && post[2] !== undefined) {
    return { kind: 'post', postId: post[1], mediaId: post[2] };
  }
  const avatar = AVATAR.exec(key);
  if (avatar?.[1] !== undefined && avatar[2] !== undefined) {
    return { kind: 'avatar', userId: avatar[1], uploadId: avatar[2] };
  }
  if (CIVIC_PHOTO.test(key)) {
    return { kind: 'civicPhoto' };
  }
  const person = PERSON_PHOTO.exec(key);
  if (person?.[1] !== undefined) {
    return { kind: 'personPhoto', personId: person[1] };
  }
  if (BLANK_FORM.test(key)) {
    return { kind: 'form' };
  }
  return null;
}

/** Whether the row of a matched key allows it to be shown. One query, at most one row. */
async function rowAllows(db: Db, key: string, media: PublicMedia): Promise<boolean> {
  const found = sql<number>`1`;
  switch (media.kind) {
    case 'post': {
      // index: post_media_pkey (posts and users joined by their primary keys)
      const rows = await db
        .select({ found })
        .from(postMedia)
        .innerJoin(posts, eq(posts.id, postMedia.postId))
        .innerJoin(users, eq(users.id, posts.authorId))
        .where(
          and(
            eq(postMedia.id, media.mediaId),
            eq(postMedia.postId, media.postId),
            or(
              eq(postMedia.objectKey, key),
              eq(postMedia.thumbKey, key),
              eq(postMedia.posterKey, key),
            ),
            eq(posts.status, 'live'),
            eq(users.status, 'active'),
          ),
        )
        .limit(1);
      return rows.length > 0;
    }
    case 'avatar': {
      // avatar_key holds the 320.jpg form; the 1080.jpg sibling checks against it. The pending
      // key is never compared.
      const current = `avatars/${media.userId}/${media.uploadId}/320.jpg`;
      // index: users_pkey
      const rows = await db
        .select({ found })
        .from(users)
        .where(
          and(eq(users.id, media.userId), eq(users.status, 'active'), eq(users.avatarKey, current)),
        )
        .limit(1);
      return rows.length > 0;
    }
    case 'civicPhoto': {
      // index: people_photo_key
      const rows = await db
        .select({ found })
        .from(people)
        .where(and(eq(people.photoKey, key), not(personTakenDown(sql`${people.id}`))))
        .limit(1);
      return rows.length > 0;
    }
    case 'personPhoto': {
      // index: people_pkey
      const rows = await db
        .select({ found })
        .from(people)
        .where(
          and(
            eq(people.id, media.personId),
            eq(people.photoKey, key),
            not(personTakenDown(sql`${people.id}`)),
          ),
        )
        .limit(1);
      return rows.length > 0;
    }
    case 'form': {
      // index: forms_object_key
      const rows = await db.select({ found }).from(forms).where(eq(forms.objectKey, key)).limit(1);
      return rows.length > 0;
    }
  }
}

/** L-media-key-resolver: the key when it names public media whose row allows it, else null. Reads at most one row. */
export async function resolvePublicMediaKey(db: Db, key: string): Promise<string | null> {
  if (!hasKeyShape(key)) {
    return null;
  }
  const media = matchPublicMedia(key);
  if (media === null) {
    return null;
  }
  return (await rowAllows(db, key, media)) ? key : null;
}

function notFound(c: Context<RouterEnv>): Response {
  c.set('errorCode', 'not_found');
  return c.text('Not found', 404, { 'Content-Type': PLAIN_TEXT, 'Cache-Control': 'no-store' });
}

/**
 * E-WEB-19's sub-app, mounted at /m in the route registry: one `GET` (and so `HEAD`) route at
 * level `none` under the `web_media` policy, outside `/v1`, so no session is read. It never
 * proxies bytes and never logs; any other method or path under `/m` is 404.
 */
export function mediaRedirectRoutes(deps: Deps): Hono<RouterEnv> {
  const router = new Hono<RouterEnv>();

  router.get('/*', limit(deps, 'web_media'), async (c) => {
    // The raw path, never a decoded parameter: a `%` fails the shape check, so no encoded
    // separator or traversal reaches the pattern match.
    const { pathname } = new URL(c.req.url);
    if (!pathname.startsWith(PREFIX)) {
      return notFound(c);
    }
    const resolved = await resolvePublicMediaKey(deps.db, pathname.slice(PREFIX.length));
    // The files of a post go with the feed; every other picture stays.
    if (resolved === null || (resolved.startsWith('posts/') && !feedOpen())) {
      return notFound(c);
    }
    const { client, bucket } = deps.storage.media;
    const location = await mediaUrl(client, bucket, resolved, deps.clock.now());
    const headers: Record<string, string> = {
      Location: location,
      'Cache-Control': REDIRECT_CACHE,
    };
    // User media is never indexed (INV-19).
    if (resolved.startsWith('posts/') || resolved.startsWith('avatars/')) {
      headers['X-Robots-Tag'] = 'noindex';
    }
    return c.body(null, 302, headers);
  });

  // Nothing else under /m reaches the static files or the shell.
  router.all('*', (c) => notFound(c));
  return router;
}
