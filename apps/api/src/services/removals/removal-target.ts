import { offices, people, postMedia, posts, users } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { and, eq, sql } from 'drizzle-orm';

// L-removal-target: which content a removal request's link names. The link is parsed as text and
// never fetched (INV-62), and nothing here logs it or names any part of it in an error.

/** A stored removal target (T-removal_requests has no `user` target). */
export type RemovalTarget = {
  targetType: 'post' | 'post_media' | 'person' | 'office';
  targetId: string;
};

/** What a link on the app's own origin names. */
export type ParsedRemovalUrl = {
  kind: 'post' | 'post_media' | 'person' | 'office' | 'user';
  key: string;
  postId?: string;
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function originOf(text: string): string | null {
  try {
    return new URL(text).origin;
  } catch {
    return null;
  }
}

/** The path's segments, a single trailing slash ignored. */
function segmentsOf(pathname: string): string[] {
  const segments = pathname.split('/').slice(1);
  if (segments.length > 1 && segments.at(-1) === '') {
    segments.pop();
  }
  return segments;
}

const isUuid = (value: string | undefined): value is string =>
  value !== undefined && UUID_PATTERN.test(value);

const isSegment = (value: string | undefined): value is string =>
  value !== undefined && value !== '';

/**
 * The content a link names: `/p/<uuid>` a post, `/m/posts/<post id>/<media id>/<file>` a post's
 * media item, `/c/<slug>` a person, `/office/<slug>` an office, `/u/<handle>` a user (the handle
 * lower-cased). Null for a link that does not parse, is not on `publicUrl`'s origin, or names
 * anything else. Pure.
 */
export function parseRemovalUrl(url: string, publicUrl: string): ParsedRemovalUrl | null {
  const own = originOf(publicUrl);
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (own === null || own === 'null' || parsed.origin !== own) {
    return null;
  }
  const [first, second, third, fourth, fifth, ...rest] = segmentsOf(parsed.pathname);
  switch (first) {
    case 'p':
      return isUuid(second) && third === undefined
        ? { kind: 'post', key: second.toLowerCase() }
        : null;
    case 'm':
      return second === 'posts' &&
        isUuid(third) &&
        isUuid(fourth) &&
        isSegment(fifth) &&
        rest.length === 0
        ? { kind: 'post_media', key: fourth.toLowerCase(), postId: third.toLowerCase() }
        : null;
    case 'c':
      return isSegment(second) && third === undefined ? { kind: 'person', key: second } : null;
    case 'office':
      return isSegment(second) && third === undefined ? { kind: 'office', key: second } : null;
    case 'u':
      return isSegment(second) && third === undefined
        ? { kind: 'user', key: second.toLowerCase() }
        : null;
    case undefined:
    default:
      return null;
  }
}

async function firstId(rows: Promise<{ id: string }[]>): Promise<string | null> {
  const [row] = await rows;
  return row?.id ?? null;
}

/**
 * The stored target a link names when that row exists: a post, a media item of the post the link
 * names, a person by slug or an office by slug. Never a user (a `/u/` link gives null here; see
 * resolveRemovalAvatar), and null for anything else.
 */
export async function resolveRemovalTarget(
  db: Db | Tx,
  url: string,
  publicUrl: string,
): Promise<RemovalTarget | null> {
  const parsed = parseRemovalUrl(url, publicUrl);
  if (parsed === null) {
    return null;
  }
  let id: string | null = null;
  switch (parsed.kind) {
    case 'post':
      // index: posts_pkey
      id = await firstId(
        db.select({ id: posts.id }).from(posts).where(eq(posts.id, parsed.key)).limit(1),
      );
      return id === null ? null : { targetType: 'post', targetId: id };
    case 'post_media':
      // index: post_media_pkey
      id = await firstId(
        db
          .select({ id: postMedia.id })
          .from(postMedia)
          .where(and(eq(postMedia.id, parsed.key), eq(postMedia.postId, parsed.postId ?? '')))
          .limit(1),
      );
      return id === null ? null : { targetType: 'post_media', targetId: id };
    case 'person':
      // index: people_slug_key
      id = await firstId(
        db.select({ id: people.id }).from(people).where(eq(people.slug, parsed.key)).limit(1),
      );
      return id === null ? null : { targetType: 'person', targetId: id };
    case 'office':
      // index: offices_slug_key
      id = await firstId(
        db.select({ id: offices.id }).from(offices).where(eq(offices.slug, parsed.key)).limit(1),
      );
      return id === null ? null : { targetType: 'office', targetId: id };
    case 'user':
      return null;
  }
}

/** The id of the user a `/u/<handle>` link names, when one has that handle; null for any other link. */
export async function resolveRemovalAvatar(
  db: Db | Tx,
  url: string,
  publicUrl: string,
): Promise<string | null> {
  const parsed = parseRemovalUrl(url, publicUrl);
  if (parsed?.kind !== 'user') {
    return null;
  }
  // index: users_handle_key
  return firstId(
    db
      .select({ id: users.id })
      .from(users)
      .where(sql`${users.handle} = ${parsed.key}`)
      .limit(1),
  );
}
