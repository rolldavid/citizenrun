import {
  FILE_EXTENSIONS,
  NEW_ACCOUNT_DAYS,
  PHOTO_MAX_BYTES,
  UPLOAD_EXTENSIONS,
  newId,
} from '@citizenrun/shared';
import type { UploadContentType } from '@citizenrun/shared';
import { incomingUploadKey } from '@citizenrun/shared/storage';
import { marker } from '@citizenrun/shared/testing';
import { and, eq, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import sharp from 'sharp';
import type { Db } from '../../client.ts';
import { users } from '../../schema/accounts.ts';
import {
  blocks,
  claims,
  comments,
  helpOffers,
  likes,
  postMedia,
  postTags,
  posts,
  uploads,
} from '../../schema/social.ts';
import type {
  BlockRow,
  ClaimRow,
  CommentRow,
  HelpOfferRow,
  LikeRow,
  NewBlockRow,
  NewClaimRow,
  NewCommentRow,
  NewHelpOfferRow,
  NewLikeRow,
  NewPostMediaRow,
  NewPostRow,
  NewPostTagRow,
  NewUploadRow,
  PostMediaRow,
  PostRow,
  PostTagRow,
  UploadRow,
} from '../../schema/social.ts';
import { idAt } from '../ids.ts';
import { putTestObject } from '../storage.ts';
import { insertUser } from './accounts.ts';
import { insertOffice } from './civic.ts';
import { defaultFactoryContext } from './context.ts';
import type { FactoryContext } from './context.ts';
import { insertPerson } from './people.ts';

function isUploadContentType(value: string): value is UploadContentType {
  return Object.hasOwn(UPLOAD_EXTENSIONS, value) || Object.hasOwn(FILE_EXTENSIONS, value);
}

/** A user-data row's id: `idAt(createdAt)` when the time is given, otherwise a new id. */
function userRowId(id: string | undefined, createdAt: Date | undefined): string {
  return id ?? (createdAt === undefined ? newId() : idAt(createdAt));
}

/**
 * An unconsumed avatar photo upload from iOS: `image/jpeg`, 500,000 bytes declared under the
 * photo limit, keyed by L-object-keys unless the overrides give a `key`. Without a `userId` the
 * row names a fresh id; insertUpload then creates that user.
 */
export function makeUpload(overrides: Partial<NewUploadRow> = {}): NewUploadRow {
  const id =
    overrides.id ?? (overrides.createdAt === undefined ? newId() : idAt(overrides.createdAt));
  const userId = overrides.userId ?? newId();
  const contentType = overrides.contentType ?? 'image/jpeg';
  let key = overrides.key;
  if (key === undefined) {
    if (!isUploadContentType(contentType)) {
      throw new RangeError('An upload of an unknown content type needs an explicit key.');
    }
    key = incomingUploadKey(userId, id, contentType);
  }
  return {
    kind: 'photo',
    purpose: 'avatar',
    platform: 'ios',
    maxBytes: PHOTO_MAX_BYTES,
    declaredBytes: 500_000,
    consumedAt: null,
    objectDeletedAt: null,
    ...overrides,
    id,
    userId,
    contentType,
    key,
  };
}

/** Writes makeUpload(overrides), creating its user when none is given; returns the stored row. */
export async function insertUpload(
  db: Db,
  overrides: Partial<NewUploadRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<UploadRow> {
  const userId = overrides.userId ?? (await insertUser(db, {}, ctx)).id;
  const [row] = await db
    .insert(uploads)
    .values(makeUpload({ ...overrides, userId }))
    .returning();
  if (row === undefined) {
    throw new Error('The uploads insert returned no row.');
  }
  return row;
}

// ---------------------------------------------------------------------------------------------------
// Counters: they move in the statement that inserts their row (TEST-harness-factories)

type CounterColumns = {
  /** The plain counter on the post, and its ranked twin. */
  readonly plain: 'like_count' | 'comment_count' | 'repost_count';
  readonly ranked: 'ranked_like_count' | 'ranked_comment_count' | 'ranked_repost_count';
  /** The inserted row's column holding the user who acted. */
  readonly maker: 'user_id' | 'author_id';
  /** The inserted row's column holding the counted post. */
  readonly post: 'post_id' | 'repost_of';
};

/**
 * Runs `insert` (an insert ... returning, which may do nothing on a conflict) and, in the same
 * statement, adds 1 to the counted post's plain counter and 1 or 0 to its ranked twin for each
 * row it inserted. The row counts toward the ranked twin when its `created_at` is at least its
 * maker's `users.created_at` plus NEW_ACCOUNT_DAYS (T-posts). True when a row was inserted.
 */
async function insertCounting(
  db: Db,
  insert: { getSQL(): SQL },
  columns: CounterColumns,
): Promise<boolean> {
  const plain = sql.identifier(columns.plain);
  const ranked = sql.identifier(columns.ranked);
  const maker = sql.identifier(columns.maker);
  const post = sql.identifier(columns.post);
  const rows = await db.execute<{ inserted: number }>(
    sql`with ins as (${insert.getSQL()}),
counted as (
  select ins.${post} as post_id,
    case when ins.created_at >= u.created_at + make_interval(days => ${NEW_ACCOUNT_DAYS}) then 1 else 0 end as ranked
  from ins join ${users} u on u.id = ins.${maker}
),
bump as (
  update ${posts} set ${plain} = ${plain} + 1, ${ranked} = ${ranked} + counted.ranked
  from counted where ${posts.id} = counted.post_id
)
select count(*)::int as inserted from ins`,
    'objects',
  );
  return (rows[0]?.inserted ?? 0) > 0;
}

async function postById(db: Db, id: string): Promise<PostRow> {
  const [row] = await db.select().from(posts).where(eq(posts.id, id));
  if (row === undefined) {
    throw new Error('The posts insert stored no row.');
  }
  return row;
}

// ---------------------------------------------------------------------------------------------------
// Posts

/**
 * A complete `posts` row: a live post with the caption `Fixture caption <marker>`, counters 0, no
 * screening result, `removed_at` at `ctx.now` when the status is `removed`. With a
 * `sharedOfficeId` it is an office share: kind `repost` with no caption unless given. With a
 * `shareType` it is a share, whose key, digest and target the caller names. Without an
 * `authorId` the row names a new id; insertPost then creates the author. Throws when given a
 * `repostOf`: a repost moves its original's counters, so it is made with insertRepost.
 */
export function makePost(
  overrides: Partial<NewPostRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewPostRow {
  if (overrides.repostOf !== undefined && overrides.repostOf !== null) {
    throw new Error('makePost takes no repostOf; use insertRepost');
  }
  const share = overrides.sharedOfficeId !== undefined && overrides.sharedOfficeId !== null;
  const thing = overrides.shareType !== undefined && overrides.shareType !== null;
  const status = overrides.status ?? 'live';
  return {
    authorId: newId(),
    kind: thing ? 'share' : share ? 'repost' : 'post',
    repostOf: null,
    sharedOfficeId: null,
    shareType: null,
    shareKey: null,
    sharePersonId: null,
    shareOfficeId: null,
    shareDigest: null,
    caption: share || thing ? null : `Fixture caption ${marker()}`,
    status,
    aiScreenStatus: null,
    likeCount: 0,
    commentCount: 0,
    repostCount: 0,
    rankedLikeCount: 0,
    rankedCommentCount: 0,
    rankedRepostCount: 0,
    removedAt: status === 'removed' ? ctx.now : null,
    ...overrides,
    id: userRowId(overrides.id, overrides.createdAt),
  };
}

/** Writes makePost(overrides), creating its author when none is given; moves no counter. */
export async function insertPost(
  db: Db,
  overrides: Partial<NewPostRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<PostRow> {
  const values = makePost(overrides, ctx);
  const authorId = overrides.authorId ?? (await insertUser(db, {}, ctx)).id;
  const [row] = await db
    .insert(posts)
    .values({ ...values, authorId })
    .returning();
  if (row === undefined) {
    throw new Error('The posts insert returned no row.');
  }
  return row;
}

/** The overrides of the Repost factory: a post's columns but its target, and the `original`. */
export type RepostOverrides = Omit<Partial<NewPostRow>, 'kind' | 'repostOf' | 'sharedOfficeId'> & {
  /** The reposted post, or its id. */
  original?: string | { readonly id: string };
};

function originalIdOf(original: RepostOverrides['original']): string | undefined {
  return typeof original === 'string' ? original : original?.id;
}

/**
 * A complete repost row: kind `repost`, `repost_of` the original, no caption, live, counters 0.
 * Without an `original` or an `authorId` the row names new ids; insertRepost creates them.
 */
export function makeRepost(
  overrides: RepostOverrides = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewPostRow {
  const { original, ...columns } = overrides;
  const status = columns.status ?? 'live';
  return {
    authorId: newId(),
    caption: null,
    status,
    aiScreenStatus: null,
    likeCount: 0,
    commentCount: 0,
    repostCount: 0,
    rankedLikeCount: 0,
    rankedCommentCount: 0,
    rankedRepostCount: 0,
    removedAt: status === 'removed' ? ctx.now : null,
    ...columns,
    id: userRowId(columns.id, columns.createdAt),
    kind: 'repost',
    repostOf: originalIdOf(original) ?? newId(),
    sharedOfficeId: null,
  };
}

/**
 * The post a repost of `id` points at: a repost of a repost points at the original. Throws for an
 * office share, which cannot be reposted.
 */
async function repostTargetOf(db: Db, id: string): Promise<string> {
  const [row] = await db
    .select({ repostOf: posts.repostOf, sharedOfficeId: posts.sharedOfficeId })
    .from(posts)
    .where(eq(posts.id, id));
  if (row === undefined) {
    return id;
  }
  if (row.repostOf !== null) {
    return row.repostOf;
  }
  if (row.sharedOfficeId !== null) {
    throw new Error('an office share cannot be reposted');
  }
  return id;
}

/**
 * Writes makeRepost, creating the original with insertPost and the author with insertUser when
 * not given. A repost of a repost points at that repost's original; an office share as the
 * original throws. A live repost raises the original's `repost_count` by 1, and its
 * `ranked_repost_count` by 1 when the reposter was 7 days old at the repost's time, in the
 * statement that inserts it; any other status moves neither.
 */
export async function insertRepost(
  db: Db,
  overrides: RepostOverrides = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<PostRow> {
  const givenId = originalIdOf(overrides.original);
  const originalId =
    givenId === undefined ? (await insertPost(db, {}, ctx)).id : await repostTargetOf(db, givenId);
  const authorId = overrides.authorId ?? (await insertUser(db, {}, ctx)).id;
  const values = makeRepost({ ...overrides, original: originalId, authorId }, ctx);
  if (values.status !== 'live') {
    const [row] = await db.insert(posts).values(values).returning();
    if (row === undefined) {
      throw new Error('The posts insert returned no row.');
    }
    return row;
  }
  await insertCounting(db, db.insert(posts).values(values).returning(), {
    plain: 'repost_count',
    ranked: 'ranked_repost_count',
    maker: 'author_id',
    post: 'repost_of',
  });
  return postById(db, values.id);
}

// ---------------------------------------------------------------------------------------------------
// Post media

/** The BlurHash every finished fixture media row carries. */
export const FIXTURE_BLURHASH = 'LEHV6nWB2yk8pyo0adR*.7kCMdnj';

const IMAGE_SIZE = { width: 1080, height: 1350 } as const;
const IMAGE_THUMB_SIZE = { width: 320, height: 400 } as const;
const VIDEO_SIZE = { width: 720, height: 1280 } as const;
const VIDEO_DURATION_MS = 10_000;
// A mid grey: the fixture's pixels mean nothing.
const FIXTURE_PIXEL = { r: 128, g: 128, b: 128 } as const;

/** The overrides of the PostMedia factory: any column, `unfinished` and `withObject`. */
export type PostMediaOverrides = Partial<NewPostMediaRow> & {
  /** Leaves width, height, blurhash and duration null, as before J-media.process. */
  unfinished?: boolean;
  /** Writes real JPEGs at the object and thumbnail keys in the media test bucket (images only). */
  withObject?: boolean;
};

/**
 * A complete `post_media` row at position 0: an image, 1080 by 1350, with its keys under
 * `posts/<post>/<media>/` (L-object-keys: `1080.jpg` and `320.jpg`; a video `720.mp4`, `320.jpg`
 * and `poster.jpg`, 720 by 1280, 10 seconds), FIXTURE_BLURHASH, and no upload, scores or hashes.
 * Without a `postId` the row names a new id; insertPostMedia then creates the post. A video
 * with `withObject` throws.
 */
export function makePostMedia(overrides: PostMediaOverrides = {}): NewPostMediaRow {
  const { unfinished = false, withObject = false, ...columns } = overrides;
  const id = userRowId(columns.id, columns.createdAt);
  const postId = columns.postId ?? newId();
  const kind = columns.kind ?? 'image';
  const video = kind === 'video';
  if (withObject && video) {
    throw new Error('withObject supports images only');
  }
  const prefix = `posts/${postId}/${id}`;
  const size = video ? VIDEO_SIZE : IMAGE_SIZE;
  return {
    uploadId: null,
    position: 0,
    objectKey: video ? `${prefix}/720.mp4` : `${prefix}/1080.jpg`,
    thumbKey: `${prefix}/320.jpg`,
    posterKey: video ? `${prefix}/poster.jpg` : null,
    width: unfinished ? null : size.width,
    height: unfinished ? null : size.height,
    durationMs: unfinished || !video ? null : VIDEO_DURATION_MS,
    blurhash: unfinished ? null : FIXTURE_BLURHASH,
    nsfwScore: null,
    nsflScore: null,
    originalSha256: null,
    sha256: null,
    dhash: null,
    ...columns,
    id,
    postId,
    kind,
  };
}

async function fixtureJpeg(size: { width: number; height: number }): Promise<Uint8Array> {
  const jpeg = await sharp({
    create: { width: size.width, height: size.height, channels: 3, background: FIXTURE_PIXEL },
  })
    .jpeg()
    .toBuffer();
  return new Uint8Array(jpeg);
}

/**
 * Writes makePostMedia, creating its post when none is given, at the post's next free position
 * unless one is given. With `withObject` it also writes a 1080 by 1350 JPEG at `object_key` and a
 * 320 by 400 JPEG at `thumb_key` in the media test bucket; a video with `withObject` throws.
 */
export async function insertPostMedia(
  db: Db,
  overrides: PostMediaOverrides = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<PostMediaRow> {
  if (overrides.withObject === true && (overrides.kind ?? 'image') !== 'image') {
    throw new Error('withObject supports images only');
  }
  const postId = overrides.postId ?? (await insertPost(db, {}, ctx)).id;
  const values = makePostMedia({ ...overrides, postId });
  const position =
    overrides.position ??
    sql`(select coalesce(max(${postMedia.position}) + 1, 0) from ${postMedia} where ${postMedia.postId} = ${postId})`;
  const [row] = await db
    .insert(postMedia)
    .values({ ...values, position })
    .returning();
  if (row === undefined) {
    throw new Error('The post_media insert returned no row.');
  }
  if (overrides.withObject === true) {
    await putTestObject('media', row.objectKey, await fixtureJpeg(IMAGE_SIZE), 'image/jpeg');
    if (row.thumbKey !== null) {
      await putTestObject('media', row.thumbKey, await fixtureJpeg(IMAGE_THUMB_SIZE), 'image/jpeg');
    }
  }
  return row;
}

// ---------------------------------------------------------------------------------------------------
// Tags, likes, comments and blocks

/**
 * A tag of an office on a post. Without a `postId` or a `targetId` the row names new ids;
 * insertPostTag then creates the post and the target of the tag's type.
 */
export function makePostTag(overrides: Partial<NewPostTagRow> = {}): NewPostTagRow {
  return { postId: newId(), targetType: 'office', targetId: newId(), ...overrides };
}

async function insertTagTarget(db: Db, targetType: string, ctx: FactoryContext): Promise<string> {
  switch (targetType) {
    case 'person':
      return (await insertPerson(db)).id;
    case 'user':
      return (await insertUser(db, {}, ctx)).id;
    default:
      return (await insertOffice(db)).id;
  }
}

/** Writes makePostTag, creating its post and its target (office, person or user) when not given. */
export async function insertPostTag(
  db: Db,
  overrides: Partial<NewPostTagRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<PostTagRow> {
  const postId = overrides.postId ?? (await insertPost(db, {}, ctx)).id;
  const targetType = overrides.targetType ?? 'office';
  const targetId = overrides.targetId ?? (await insertTagTarget(db, targetType, ctx));
  const [row] = await db
    .insert(postTags)
    .values(makePostTag({ ...overrides, postId, targetType, targetId }))
    .returning();
  if (row === undefined) {
    throw new Error('The post_tags insert returned no row.');
  }
  return row;
}

/** A like. Without a `userId` or a `postId` the row names new ids; insertLike creates them. */
export function makeLike(overrides: Partial<NewLikeRow> = {}): NewLikeRow {
  return { userId: newId(), postId: newId(), ...overrides };
}

/**
 * Writes makeLike, creating the user and the post when not given. In one statement the insert
 * does nothing on a conflict, and only when it inserted a row does the post's `like_count` rise by
 * 1 and its `ranked_like_count` by 1 for a liker 7 days old at the like's time. Returns the row.
 */
export async function insertLike(
  db: Db,
  overrides: Partial<NewLikeRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<LikeRow> {
  const userId = overrides.userId ?? (await insertUser(db, {}, ctx)).id;
  const postId = overrides.postId ?? (await insertPost(db, {}, ctx)).id;
  const values = makeLike({ ...overrides, userId, postId });
  await insertCounting(db, db.insert(likes).values(values).onConflictDoNothing().returning(), {
    plain: 'like_count',
    ranked: 'ranked_like_count',
    maker: 'user_id',
    post: 'post_id',
  });
  const [row] = await db
    .select()
    .from(likes)
    .where(and(eq(likes.userId, userId), eq(likes.postId, postId)));
  if (row === undefined) {
    throw new Error('The likes insert stored no row.');
  }
  return row;
}

/**
 * A live top-level comment `Fixture comment <marker>` with no screening result; `removed_at` at
 * `ctx.now` when the status is `removed`. Without a `postId` or an `authorId` the row names new
 * ids; insertComment creates them.
 */
export function makeComment(
  overrides: Partial<NewCommentRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewCommentRow {
  const status = overrides.status ?? 'live';
  return {
    postId: newId(),
    authorId: newId(),
    parentId: null,
    body: `Fixture comment ${marker()}`,
    status,
    aiScreenStatus: null,
    removedAt: status === 'removed' ? ctx.now : null,
    ...overrides,
    id: userRowId(overrides.id, overrides.createdAt),
  };
}

/**
 * Writes makeComment, creating the post and the author when not given. A live comment raises the
 * post's `comment_count` by 1, and `ranked_comment_count` by 1 for an author 7 days old at the
 * comment's time, in the statement that inserts it; other statuses move nothing (T-comments).
 */
export async function insertComment(
  db: Db,
  overrides: Partial<NewCommentRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<CommentRow> {
  const postId = overrides.postId ?? (await insertPost(db, {}, ctx)).id;
  const authorId = overrides.authorId ?? (await insertUser(db, {}, ctx)).id;
  const values = makeComment({ ...overrides, postId, authorId }, ctx);
  if (values.status === 'live') {
    await insertCounting(db, db.insert(comments).values(values).returning(), {
      plain: 'comment_count',
      ranked: 'ranked_comment_count',
      maker: 'author_id',
      post: 'post_id',
    });
    const [row] = await db.select().from(comments).where(eq(comments.id, values.id));
    if (row === undefined) {
      throw new Error('The comments insert stored no row.');
    }
    return row;
  }
  const [row] = await db.insert(comments).values(values).returning();
  if (row === undefined) {
    throw new Error('The comments insert returned no row.');
  }
  return row;
}

/** A block. Without a `blockerId` or a `blockedId` the row names new ids; insertBlock creates them. */
export function makeBlock(overrides: Partial<NewBlockRow> = {}): NewBlockRow {
  return { blockerId: newId(), blockedId: newId(), ...overrides };
}

/**
 * Writes the block row only, creating two distinct users when not given; the clean-up a block
 * causes is the service's, not the factory's.
 */
export async function insertBlock(
  db: Db,
  overrides: Partial<NewBlockRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<BlockRow> {
  const blockerId = overrides.blockerId ?? (await insertUser(db, {}, ctx)).id;
  const blockedId = overrides.blockedId ?? (await insertUser(db, {}, ctx)).id;
  const [row] = await db
    .insert(blocks)
    .values(makeBlock({ ...overrides, blockerId, blockedId }))
    .returning();
  if (row === undefined) {
    throw new Error('The blocks insert returned no row.');
  }
  return row;
}

/**
 * A pending claim with its proof: evidence `Fixture evidence <marker>`, website
 * `https://campaign.example.test`, sender address `press.<marker>@campaign.example.test` and the
 * code `FIXT-2345`, undecided. Without a `userId` or a `personId` the row names new ids;
 * insertClaim then creates the user and the person.
 */
export function makeClaim(overrides: Partial<NewClaimRow> = {}): NewClaimRow {
  return {
    userId: newId(),
    personId: newId(),
    evidence: `Fixture evidence ${marker()}`,
    website: 'https://campaign.example.test',
    senderEmail: `press.${marker()}@campaign.example.test`,
    code: 'FIXT-2345',
    status: 'pending',
    decidedBy: null,
    decidedAt: null,
    ...overrides,
    id: userRowId(overrides.id, overrides.createdAt),
  };
}

/** Writes makeClaim(overrides), creating its user and person when not given; returns the stored row. */
export async function insertClaim(
  db: Db,
  overrides: Partial<NewClaimRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<ClaimRow> {
  const userId = overrides.userId ?? (await insertUser(db, {}, ctx)).id;
  const personId = overrides.personId ?? (await insertPerson(db)).id;
  const [row] = await db
    .insert(claims)
    .values(makeClaim({ ...overrides, userId, personId }))
    .returning();
  if (row === undefined) {
    throw new Error('The claims insert returned no row.');
  }
  return row;
}

/**
 * A standing help offer, neither withdrawn nor notified. Without a `userId` or a
 * `candidateUserId` the row names new ids; insertHelpOffer then creates two distinct users.
 */
export function makeHelpOffer(overrides: Partial<NewHelpOfferRow> = {}): NewHelpOfferRow {
  return {
    userId: newId(),
    candidateUserId: newId(),
    withdrawnAt: null,
    notifiedAt: null,
    ...overrides,
  };
}

/** Writes makeHelpOffer(overrides), creating the two users when not given; returns the stored row. */
export async function insertHelpOffer(
  db: Db,
  overrides: Partial<NewHelpOfferRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<HelpOfferRow> {
  const userId = overrides.userId ?? (await insertUser(db, {}, ctx)).id;
  const candidateUserId = overrides.candidateUserId ?? (await insertUser(db, {}, ctx)).id;
  const [row] = await db
    .insert(helpOffers)
    .values(makeHelpOffer({ ...overrides, userId, candidateUserId }))
    .returning();
  if (row === undefined) {
    throw new Error('The help_offers insert returned no row.');
  }
  return row;
}
