import {
  decidePost,
  moderationFlags,
  postMedia,
  postTags,
  posts,
  takeEarlyMedia,
  uploads,
} from '@citizenrun/db';
import type { MediaRowUpdate, Tx } from '@citizenrun/db';
import { ApiError, newId } from '@citizenrun/shared';
import type { CreatePostBody, PostView, SlideDesign } from '@citizenrun/shared';
import { postWords } from '@citizenrun/shared/slide';
import { postMediaKeys } from '@citizenrun/shared/storage';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { enqueueOf, flagsOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';
import { checkDailyLimit } from '../limits/daily-limits.ts';
import { normalizeSocialText } from '../moderation/normalize-text.ts';
import { requireFeedOpen, requireSwitch } from '../moderation/switches.ts';
import { gateText } from '../moderation/text-gate.ts';
import type { KeywordListName } from '../moderation/text-gate.ts';
import { checkClientId } from './client-id.ts';
import { loadPostViews, postViewContextOf } from './post-view.ts';
import { checkTags } from './tags.ts';
import type { TagInput } from './tags.ts';

// E-POST-01: a photo or video post with a client-generated id. The post is written `processing`
// with its media rows, and every media and screening job is enqueued in the same transaction, so
// a rollback leaves neither (D-238). A file that was checked and converted before the post comes in
// finished; a post of nothing but such files is decided here, and its answer can already be live. A photo may carry the design of the words on it, which are
// screened with the caption (D-1084). The caption, those words, the keys and the tag ids are never
// logged.

export type CreatePostResult = { created: boolean; post: PostView };

export type CreatePostWrite = {
  id: string;
  authorId: string;
  caption: string | null;
  uploads: ReadonlyArray<{
    id: string;
    kind: 'photo' | 'video';
    slide?: SlideDesign | null;
    /** The medium's id fixed when the file arrived, and its result when it is finished. */
    early?: { mediaId: string; result: MediaRowUpdate | null };
  }>;
  tags: readonly TagInput[];
  keywordList: KeywordListName | null;
  needsScreen: boolean;
  now: Date;
};

// D-288: a new account's text is released after 10 seconds unless screening holds it.
export const RELEASE_AFTER_SECONDS = 10;

function uuidArray(ids: readonly string[]) {
  return sql`${sql.param([...ids])}::uuid[]`;
}

/** The author's view of a post that exists. */
async function authorView(deps: Deps, viewerId: string, id: string, now: Date): Promise<PostView> {
  const views = await loadPostViews(deps.db, viewerId, [id], await postViewContextOf(deps, now));
  const view = views.get(id);
  if (view === undefined) {
    throw new Error('A stored post has no view.');
  }
  return view;
}

/** Step 1's lookup: the first result for the author's repeat, 409 for another author's id, else null. */
async function existingPost(
  deps: Deps,
  viewerId: string,
  id: string,
  now: Date,
): Promise<CreatePostResult | null> {
  // index: posts primary key
  const [row] = await deps.db
    .select({ authorId: posts.authorId })
    .from(posts)
    .where(eq(posts.id, id));
  if (row === undefined) {
    return null;
  }
  if (row.authorId !== viewerId) {
    // Without the feed the answer is that of a free id: none tells that a post has this one.
    requireFeedOpen('posting_paused');
    // Nothing about the other row reaches the answer (D-239).
    throw new ApiError('id_conflict');
  }
  return { created: false, post: await authorView(deps, viewerId, id, now) };
}

type LockedUpload = {
  id: string;
  kind: 'photo' | 'video';
  platform: 'ios' | 'android' | 'web';
  createdAt: Date;
};

/** The viewer's unconsumed post uploads of `keys`, locked, in the request's order. */
async function lockUploads(
  tx: Tx,
  viewerId: string,
  keys: readonly string[],
): Promise<LockedUpload[]> {
  // index: uploads_key_key
  const rows = await tx
    .select({
      id: uploads.id,
      key: uploads.key,
      kind: uploads.kind,
      platform: uploads.platform,
      createdAt: uploads.createdAt,
    })
    .from(uploads)
    .where(
      and(
        sql`${uploads.key} = any(${sql.param([...keys])}::text[])`,
        eq(uploads.userId, viewerId),
        eq(uploads.purpose, 'post'),
        isNull(uploads.consumedAt),
        isNull(uploads.objectDeletedAt),
        isNull(uploads.discardedAt),
      ),
    )
    .for('update');
  // Another user's key, an avatar key, a consumed, discarded or deleted key: one code (D-248, D-472).
  if (rows.length < keys.length) {
    throw new ApiError('upload_invalid');
  }
  const byKey = new Map(rows.map((row) => [row.key, row]));
  const ordered = keys.map((key): LockedUpload => {
    const row = byKey.get(key);
    if (row === undefined) {
      throw new ApiError('upload_invalid');
    }
    const { kind, platform } = row;
    if (kind !== 'photo' && kind !== 'video') {
      throw new Error('An uploads row has an unknown kind');
    }
    if (platform !== 'ios' && platform !== 'android' && platform !== 'web') {
      throw new Error('An uploads row has an unknown platform');
    }
    return { id: row.id, kind, platform, createdAt: row.createdAt };
  });
  // 1 to 10 photos, or exactly one video.
  const allPhotos = ordered.every((upload) => upload.kind === 'photo');
  const oneVideo = ordered.length === 1 && ordered[0]?.kind === 'video';
  if (!allPhotos && !oneVideo) {
    throw new ApiError('media_invalid');
  }
  return ordered;
}

/** Step 7's writes and jobs inside the caller's transaction. 'exists' when another request inserted the id first. */
export async function createPostInTx(
  tx: Tx,
  deps: Deps,
  write: CreatePostWrite,
): Promise<'created' | 'exists'> {
  const { id, now } = write;
  const enqueue = enqueueOf(deps);
  // index: posts primary key
  const inserted = await tx
    .insert(posts)
    .values({
      id,
      authorId: write.authorId,
      kind: 'post',
      caption: write.caption,
      status: 'processing',
      createdAt: now,
    })
    .onConflictDoNothing({ target: posts.id })
    .returning({ id: posts.id });
  if (inserted.length === 0) {
    return 'exists';
  }
  const media = write.uploads.map((upload, position) => {
    const mediaId = upload.early?.mediaId ?? newId();
    const kind = upload.kind === 'video' ? 'video' : 'image';
    const keys = postMediaKeys(id, mediaId, kind);
    return {
      id: mediaId,
      postId: id,
      uploadId: upload.id,
      position,
      kind,
      objectKey: keys.object,
      thumbKey: keys.thumb,
      posterKey: keys.poster,
      slide: upload.slide ?? null,
      createdAt: now,
      ...(upload.early?.result ?? {}),
    };
  });
  if (media.length > 0) {
    await tx.insert(postMedia).values(media);
  }
  const uploadIds = write.uploads.map((upload) => upload.id);
  // index: uploads primary key
  const consumed = await tx
    .update(uploads)
    .set({ consumedAt: now })
    .where(and(sql`${uploads.id} = any(${uuidArray(uploadIds)})`, isNull(uploads.consumedAt)))
    .returning({ id: uploads.id });
  if (consumed.length < uploadIds.length) {
    // Rolls back every write and job of the transaction.
    throw new ApiError('upload_invalid');
  }
  if (write.tags.length > 0) {
    await tx.insert(postTags).values(
      write.tags.map((tag) => ({
        postId: id,
        targetType: tag.targetType,
        targetId: tag.targetId,
        createdAt: now,
      })),
    );
  }
  if (write.keywordList !== null) {
    await tx.insert(moderationFlags).values({
      id: newId(),
      targetType: 'post',
      targetId: id,
      field: 'caption',
      source: 'keyword',
      label: write.keywordList,
      verdict: 'hold',
      createdAt: now,
    });
  }
  // Payloads hold the media id only (D-238). A finished medium has its job too, which deletes the
  // original and notes an outside account's upload.
  for (const row of media) {
    if (row.kind === 'video') {
      await enqueue('media.process.video', { target: 'post_media', mediaId: row.id }, { tx });
    } else {
      await enqueue('media.process.image', { target: 'post_media', mediaId: row.id }, { tx });
    }
  }
  if (write.needsScreen) {
    const reason = write.keywordList !== null ? 'keyword' : 'new_account';
    await enqueue('moderate.text', { kind: 'caption', targetId: id, reason }, { tx });
    if (reason === 'new_account') {
      await enqueue(
        'moderate.release',
        { kind: 'caption', targetId: id },
        { tx, startAfter: RELEASE_AFTER_SECONDS },
      );
    }
  }
  return 'created';
}

/** The tags with lower-case ids; a pair sent twice in another case is refused as the schema refuses a repeat. */
function lowerCaseTags(input: readonly TagInput[]): TagInput[] {
  const seen = new Set<string>();
  return input.map((tag, index) => {
    const targetId = tag.targetId.toLowerCase();
    const pair = `${tag.targetType}:${targetId}`;
    if (seen.has(pair)) {
      throw new ApiError('invalid_request', {
        fields: { [`tags.${String(index)}`]: 'invalid_value' },
      });
    }
    seen.add(pair);
    return { targetType: tag.targetType, targetId };
  });
}

/** E-POST-01. */
export async function createPost(
  deps: Deps,
  viewer: Viewer,
  body: CreatePostBody,
): Promise<CreatePostResult> {
  const now = deps.clock.now();
  const viewerId = viewer.userId;
  // 1. The id, and a repeat answered before any switch or limit.
  const id = checkClientId(body.id, now);
  const repeat = await existingPost(deps, viewerId, id, now);
  if (repeat !== null) {
    return repeat;
  }
  // 2. The kill switch.
  await requireSwitch(deps, 'posting_open', 'posting_paused');
  // 3. The text gate, over the caption and the words of every slide.
  const caption = normalizeSocialText(body.caption);
  const slides = body.media.map((item) => item.slide ?? null);
  const db = deps.db;
  const gate = await gateText(db, {
    kind: 'caption',
    text: postWords(caption, slides),
    author: { id: viewerId, createdAt: viewer.createdAt },
    now,
  });
  // 4. The daily limit.
  const allowed = await checkDailyLimit(db, 'posts', viewer, now);
  if (!allowed.ok) {
    throw new ApiError('daily_limit_reached', { retryAfterSeconds: allowed.retryAfterSeconds });
  }
  // 5 to 7. One transaction.
  const keys = body.media.map((item) => item.uploadKey);
  const tags = lowerCaseTags(body.tags ?? []);
  // Read before the transaction, which holds its one connection.
  const flags = await flagsOf(deps).readAhead();
  const outcome = await db.transaction(async (tx) => {
    const locked = await lockUploads(tx, viewerId, keys);
    // Words go on a photo: a video has no slide.
    if (locked.some((upload, index) => upload.kind === 'video' && slides[index] !== null)) {
      throw new ApiError('media_invalid');
    }
    await checkTags(tx, viewerId, tags);
    const early = await takeEarlyMedia(tx, id, locked, now);
    const made = await createPostInTx(tx, deps, {
      id,
      authorId: viewerId,
      caption,
      uploads: locked.map((upload, index) => {
        const taken = early.taken.get(upload.id);
        return {
          id: upload.id,
          kind: upload.kind,
          slide: slides[index] ?? null,
          ...(taken === undefined ? {} : { early: taken }),
        };
      }),
      tags,
      keywordList: gate.keywordList,
      needsScreen: gate.needsScreen,
      now,
    });
    if (made === 'exists') {
      return made;
    }
    const enqueue = enqueueOf(deps);
    for (const uploadId of early.strays) {
      await enqueue('uploads.cleanup', { scope: 'upload', uploadId }, { tx });
    }
    const [first] = locked;
    if (first !== undefined && locked.every(({ id: at }) => early.taken.get(at)?.result)) {
      await decidePost(tx, id, { now, log: deps.logger, enqueue, flags, platform: first.platform });
    }
    return made;
  });
  if (outcome === 'exists') {
    // Another request inserted the id first: answer as the lookup above would.
    const raced = await existingPost(deps, viewerId, id, now);
    if (raced === null) {
      throw new Error('A post that conflicted on insert is gone.');
    }
    return raced;
  }
  // 8. The author's view: live when every file was finished, else mostly processing, with no media
  // until J-media.process writes the sizes.
  return { created: true, post: await authorView(deps, viewerId, id, now) };
}
