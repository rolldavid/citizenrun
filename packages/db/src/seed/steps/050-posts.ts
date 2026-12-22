import { DeleteObjectsCommand, ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3';
import { canTagUser, color } from '@citizenrun/shared';
import type { TagPolicy } from '@citizenrun/shared';
import { postMediaKeys, postPrefix } from '@citizenrun/shared/storage';
import { sql } from 'drizzle-orm';
import type { Tx } from '../../client.ts';
import {
  adminAlertRow,
  commentRow,
  followRow,
  likeRow,
  replyRow,
  reportOutcomeRow,
  tagRow,
} from '../../notifications/storage.ts';
import type { NotificationRowInput } from '../../notifications/storage.ts';
import { moderationFlags, reports } from '../../schema/moderation.ts';
import { notifications } from '../../schema/notifications.ts';
import { people } from '../../schema/people.ts';
import { issues } from '../../schema/reference.ts';
import {
  blocks,
  comments,
  follows,
  likes,
  postMedia,
  postTags,
  posts,
} from '../../schema/social.ts';
import type { NewPostMediaRow } from '../../schema/social.ts';
import { activePeople } from '../../sql/civic.ts';
import { SEED_USER_IDS, seedId } from '../ids.ts';
import type { SeedUserKey } from '../ids.ts';
import { seedPostImage, seedVideoObjects } from '../post-media.ts';
import type { SeedImage, SeedVideo } from '../post-media.ts';
import { SeedError } from '../step.ts';
import type { SeedContext, SeedStep } from '../index.ts';

// Seed step 050-posts (TEST-seed-posts): 127 posts by seed users with their media, tags, likes,
// comments, user follows, one block, two reports, one keyword flag and the social notifications,
// all dated from the anchor. Every object is written before the first row write, so no row lock
// is held while the bucket answers. Logs carry counts only, never a caption or a key.

/** The live posts; posts 126 (held) and 127 (removed) follow them. */
export const LIVE_POSTS = 125;
/** Every post the step writes. */
export const SEED_POSTS = 127;
/** The posts that carry the committed clip. */
export const VIDEO_POSTS = [7, 37, 67, 97] as const;
/** The notification types this step owns for the seed users. */
export const POST_NOTIFICATION_TYPES = [
  'like',
  'comment',
  'reply',
  'follow',
  'tag',
  'report_outcome',
  'admin_alert',
] as const;
/** The block pair: the first blocks the second. */
export const BLOCK_PAIR = [10, 11] as const;

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
// "mod 49" numbers run 1 to 49.
const MEMBERS = 49;
// The reference list's length, which the color formula counts around (T-issues).
const ISSUE_COUNT = 19;
const DURHAM = '37063';
const MAX_TAGS = 3;
const VIDEO_ORDINAL_BASE = 200;
// This step's notifications are numbered from 501, apart from step 040's: a re-run at a later
// anchor writes 040's rows before this step removes its previous ones, so the ids must never meet.
const NOTIFICATION_ORDINAL_BASE = 500;
const MEDIA_CACHE_CONTROL = 'public, max-age=31536000, immutable'; // D-249
const DELETE_BATCH = 1000;
const PUT_CONCURRENCY = 8;

export type SeedPost = {
  k: number;
  id: string;
  author: number;
  authorId: string;
  createdAt: Date;
  caption: string | null;
  status: 'live' | 'held' | 'removed';
  aiScreenStatus: 'ok' | null;
  removedAt: Date | null;
};

type SeedComment = {
  n: number;
  id: string;
  postId: string;
  author: number;
  parentId: string | null;
  createdAt: Date;
};

type PutObject = { key: string; body: Buffer; contentType: 'image/jpeg' | 'video/mp4' };

function userKey(n: number): SeedUserKey {
  return String(n).padStart(2, '0') as SeedUserKey; // 1 to 49 are keys of SEED_USER_IDS
}

function userId(n: number): string {
  return SEED_USER_IDS[userKey(n)];
}

/** The member number `step` places after `n`, counted 1 to 49. */
function after(n: number, step: number): number {
  return ((n - 1 + step) % MEMBERS) + 1;
}

function at(anchor: Date, offsetMs: number): Date {
  return new Date(anchor.getTime() + offsetMs);
}

function utcDate(when: Date): string {
  return when.toISOString().slice(0, 10);
}

function idList(ids: readonly string[]): string {
  return `{${ids.join(',')}}`;
}

/** Every post the step writes, with its id, author and time at `anchor`. */
export function seedPosts(anchor: Date): SeedPost[] {
  const out: SeedPost[] = [];
  for (let k = 1; k <= SEED_POSTS; k += 1) {
    let author: number;
    let createdAt: Date;
    if (k <= 120) {
      author = ((k - 1) % 30) + 1;
      createdAt = at(anchor, -k * HOUR_MS);
    } else if (k <= LIVE_POSTS) {
      author = k - 76;
      createdAt = at(anchor, -(k - 120) * 10 * MINUTE_MS);
    } else {
      author = k === 126 ? 29 : 30;
      createdAt = at(anchor, -k * HOUR_MS);
    }
    const status = k === 126 ? 'held' : k === 127 ? 'removed' : 'live';
    out.push({
      k,
      id: seedId('post', k, createdAt),
      author,
      authorId: userId(author),
      createdAt,
      caption: k <= LIVE_POSTS && k % 10 === 3 ? null : `Seed post ${String(k)}.`,
      status,
      aiScreenStatus: k > 120 && k <= LIVE_POSTS ? 'ok' : null,
      removedAt: status === 'removed' ? at(anchor, -2 * DAY_MS) : null,
    });
  }
  return out;
}

/** The media of each post in order: 'video', or the number of images. */
function mediaPlan(k: number): 'video' | 1 | 3 {
  if ((VIDEO_POSTS as readonly number[]).includes(k)) {
    return 'video';
  }
  return k <= LIVE_POSTS && k % 6 === 0 ? 3 : 1;
}

/** The user follows as `follower:target` member numbers, each pair once, none in the block pair. */
function userFollowPairs(): Array<[number, number]> {
  const seen = new Set<string>();
  const out: Array<[number, number]> = [];
  const add = (from: number, to: number): void => {
    const [a, b] = BLOCK_PAIR;
    if ((from === a && to === b) || (from === b && to === a)) {
      return;
    }
    const key = `${String(from)}:${String(to)}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push([from, to]);
    }
  };
  for (let n = 1; n <= MEMBERS; n += 1) {
    for (let d = 1; d <= 5; d += 1) {
      add(n, after(n, d));
    }
  }
  for (let n = 2; n <= MEMBERS; n += 1) {
    add(n, 1);
  }
  return out;
}

function tagPolicyOf(n: number): TagPolicy {
  return n === 46 ? 'following' : n === 49 ? 'none' : 'everyone';
}

// Each author's first followed office that has issues, so a tagged post can match a viewer's
// issues in Explore. The seed runs before J-score.issues fills office_issues, so an office's issues
// are read from the powers that office_issues is built from.
async function firstFollowedOffices(tx: Tx, ids: readonly string[]): Promise<Map<string, string>> {
  const rows = await tx.execute<{ follower_id: string; office_id: string }>(
    sql`select distinct on (f.follower_id) f.follower_id::text as follower_id, o.id::text as office_id
        from follows f
        join offices o on o.id = f.target_id
        where f.follower_id = any(${idList(ids)}::uuid[]) and f.target_type = 'office'
          and exists (select 1 from office_powers op join issue_powers ip on ip.power_id = op.power_id
                      where op.office_id = o.id)
        order by f.follower_id, o.slug collate "C"`,
    'objects',
  );
  return new Map(rows.map((row) => [row.follower_id, row.office_id]));
}

async function firstDurhamOffice(tx: Tx): Promise<string> {
  const [row] = await tx.execute<{ id: string }>(
    sql`select o.id::text as id from offices o
        join districts d on d.source_key = ${`tiger:county:${DURHAM}`} and d.retired_at is null
        where o.retired_at is null and o.jurisdiction_id = d.jurisdiction_id
        order by o.slug collate "C"
        limit 1`,
    'objects',
  );
  if (row === undefined) {
    throw new SeedError('the sample has no Durham County office');
  }
  return row.id;
}

/** The smallest active person id holding the office now, or null. */
async function currentHolder(tx: Tx, officeId: string): Promise<string | null> {
  const [row] = await tx.execute<{ id: string }>(
    sql`select oh.person_id::text as id from officeholders oh
        join ${people} on ${people.id} = oh.person_id
        where oh.office_id = ${officeId}::uuid and oh.until is null and ${activePeople(people)}
        order by oh.person_id
        limit 1`,
    'objects',
  );
  return row?.id ?? null;
}

async function deletePostObjects(ctx: SeedContext, postIds: readonly string[]): Promise<void> {
  const { client, bucket } = ctx.media;
  for (const postId of postIds) {
    const keys: string[] = [];
    let token: string | undefined;
    do {
      const page = await client.send(
        new ListObjectsV2Command({
          Bucket: bucket,
          Prefix: postPrefix(postId),
          ...(token === undefined ? {} : { ContinuationToken: token }),
        }),
      );
      for (const item of page.Contents ?? []) {
        if (item.Key !== undefined) {
          keys.push(item.Key);
        }
      }
      token = page.IsTruncated === true ? page.NextContinuationToken : undefined;
    } while (token !== undefined);
    for (let start = 0; start < keys.length; start += DELETE_BATCH) {
      const batch = keys.slice(start, start + DELETE_BATCH).map((key) => ({ Key: key }));
      const result = await client.send(
        new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: batch, Quiet: true } }),
      );
      if ((result.Errors ?? []).length > 0) {
        throw new SeedError('the store refused to delete some seed post objects');
      }
    }
  }
}

async function putObjects(ctx: SeedContext, objects: readonly PutObject[]): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < objects.length) {
      const object = objects[next];
      next += 1;
      if (object === undefined) {
        return;
      }
      await ctx.media.client.send(
        new PutObjectCommand({
          Bucket: ctx.media.bucket,
          Key: object.key,
          Body: object.body,
          ContentType: object.contentType,
          CacheControl: MEDIA_CACHE_CONTROL,
        }),
      );
    }
  };
  await Promise.all(Array.from({ length: PUT_CONCURRENCY }, worker));
}

async function seedPostsStep(tx: Tx, ctx: SeedContext): Promise<void> {
  const { anchor } = ctx;
  const seedIds = Object.values(SEED_USER_IDS);

  // 1. Clean up: the objects of the posts a previous run wrote, before any row write.
  const old = await tx.execute<{ id: string }>(
    sql`select id::text as id from posts where author_id = any(${idList(seedIds)}::uuid[])`,
    'objects',
  );
  const oldIds = old.map((row) => row.id);
  await deletePostObjects(ctx, oldIds);

  // The reads the rows are computed from.
  const issueRows = await tx
    .select({ colorLight: issues.colorLight })
    .from(issues)
    .orderBy(issues.sort);
  if (issueRows.length < ISSUE_COUNT) {
    throw new SeedError('The issues table has fewer than 19 rows');
  }
  const all = seedPosts(anchor);
  const followedOffice = await firstFollowedOffices(tx, [
    ...new Set(all.map((post) => post.authorId)),
  ]);
  const durhamOffice = await firstDurhamOffice(tx);
  const followPairs = userFollowPairs();
  const followsAuthor = new Set(followPairs.map(([from, to]) => `${String(from)}:${String(to)}`));
  const [blocker, blocked] = BLOCK_PAIR;

  // 4. Media, drawn once per distinct color, and every object to write.
  const images = new Map<string, Promise<SeedImage>>();
  const imageOf = (colorLight: string): Promise<SeedImage> => {
    let image = images.get(colorLight);
    if (image === undefined) {
      image = seedPostImage({ issueColorLight: colorLight, bgLight: color.light.bg });
      images.set(colorLight, image);
    }
    return image;
  };
  let video: SeedVideo | null = null;
  const mediaRows: NewPostMediaRow[] = [];
  const objects: PutObject[] = [];
  let imageNumber = 0;
  let videoNumber = 0;
  for (const post of all) {
    const plan = mediaPlan(post.k);
    if (plan === 'video') {
      videoNumber += 1;
      video ??= await seedVideoObjects();
      const id = seedId('post-media', VIDEO_ORDINAL_BASE + videoNumber, post.createdAt);
      const keys = postMediaKeys(post.id, id, 'video');
      if (keys.poster === null) {
        throw new SeedError('a video has no poster key');
      }
      mediaRows.push({
        id,
        postId: post.id,
        uploadId: null,
        position: 0,
        kind: 'video',
        objectKey: keys.object,
        thumbKey: keys.thumb,
        posterKey: keys.poster,
        width: video.width,
        height: video.height,
        durationMs: video.durationMs,
        blurhash: video.blurhash,
        sha256: video.sha256,
        createdAt: post.createdAt,
      });
      objects.push(
        { key: keys.object, body: video.mp4, contentType: 'video/mp4' },
        { key: keys.poster, body: video.poster, contentType: 'image/jpeg' },
        { key: keys.thumb, body: video.w320, contentType: 'image/jpeg' },
      );
      continue;
    }
    for (let position = 0; position < plan; position += 1) {
      imageNumber += 1;
      const issue = issueRows[imageNumber % ISSUE_COUNT];
      if (issue === undefined) {
        throw new SeedError('The issues table has fewer than 19 rows');
      }
      const image = await imageOf(issue.colorLight);
      const id = seedId('post-media', imageNumber, post.createdAt);
      const keys = postMediaKeys(post.id, id, 'image');
      mediaRows.push({
        id,
        postId: post.id,
        uploadId: null,
        position,
        kind: 'image',
        objectKey: keys.object,
        thumbKey: keys.thumb,
        posterKey: null,
        width: image.width,
        height: image.height,
        durationMs: null,
        blurhash: image.blurhash,
        sha256: image.sha256,
        createdAt: post.createdAt,
      });
      objects.push(
        { key: keys.object, body: image.w1080, contentType: 'image/jpeg' },
        { key: keys.thumb, body: image.w320, contentType: 'image/jpeg' },
      );
    }
  }
  await putObjects(ctx, objects);

  // 5. Tags, computed with the policies of step 2, the follows of step 6 and the block of step 9.
  const tagRows: Array<{ postId: string; targetType: string; targetId: string; createdAt: Date }> =
    [];
  const userTagAllowed = (author: number, target: number): boolean =>
    canTagUser({
      blockedEitherWay:
        (author === blocker && target === blocked) || (author === blocked && target === blocker),
      targetTagPolicy: tagPolicyOf(target),
      targetFollowsAuthor: followsAuthor.has(`${String(target)}:${String(author)}`),
      targetActive: true,
      self: author === target,
    });
  for (const post of all.filter((p) => p.k <= LIVE_POSTS)) {
    const tags: Array<{ targetType: string; targetId: string }> = [];
    let office: string | null = null;
    if (post.k % 4 === 0) {
      office = followedOffice.get(post.authorId) ?? durhamOffice;
      tags.push({ targetType: 'office', targetId: office });
    }
    if (post.k % 12 === 0) {
      const target = ((post.k / 12) % MEMBERS) + 1;
      if (userTagAllowed(post.author, target)) {
        tags.push({ targetType: 'user', targetId: userId(target) });
      }
    }
    if (post.k % 20 === 0 && office !== null) {
      const holder = await currentHolder(tx, office);
      if (holder !== null) {
        tags.push({ targetType: 'person', targetId: holder });
      }
    }
    if (post.k === 12 && userTagAllowed(post.author, 1)) {
      tags.push({ targetType: 'user', targetId: userId(1) });
    }
    if (tags.length > MAX_TAGS) {
      throw new SeedError('a seed post would carry more than three tags');
    }
    for (const tag of tags) {
      tagRows.push({ postId: post.id, ...tag, createdAt: post.createdAt });
    }
  }

  // 7. Likes.
  const likeRows: Array<{ userId: string; postId: string; createdAt: Date }> = [];
  const likersOf = new Map<number, number[]>();
  for (const post of all.filter((p) => p.k <= LIVE_POSTS)) {
    const likers: number[] = [];
    for (let j = 1; j <= post.k % 9; j += 1) {
      const liker = ((post.k + j) % MEMBERS) + 1;
      if (liker === post.author) {
        continue;
      }
      likers.push(liker);
      likeRows.push({
        userId: userId(liker),
        postId: post.id,
        createdAt: at(post.createdAt, j * MINUTE_MS),
      });
    }
    likersOf.set(post.k, likers);
  }

  // 8. Comments: the three after the author on every fourth post, the author's replies, post 2's pair.
  const byK = new Map(all.map((post) => [post.k, post]));
  const commentList: SeedComment[] = [];
  const firstComment = new Map<number, SeedComment>();
  const addComment = (
    post: SeedPost,
    author: number,
    parentId: string | null,
    minutes: number,
  ): SeedComment => {
    const n = commentList.length + 1;
    const createdAt = at(post.createdAt, minutes * MINUTE_MS);
    const comment = {
      n,
      id: seedId('comment', n, createdAt),
      postId: post.id,
      author,
      parentId,
      createdAt,
    };
    commentList.push(comment);
    return comment;
  };
  const commented = all.filter((p) => p.k <= 120 && p.k % 4 === 1);
  for (const post of commented) {
    for (let i = 1; i <= 3; i += 1) {
      const comment = addComment(post, after(post.author, i), null, i);
      if (i === 1) {
        firstComment.set(post.k, comment);
      }
    }
  }
  for (const post of commented.filter((p) => p.k % 8 === 1)) {
    const first = firstComment.get(post.k);
    if (first === undefined) {
      throw new SeedError('a seed reply has no first comment');
    }
    addComment(post, post.author, first.id, 4);
  }
  const second = byK.get(2);
  if (second === undefined) {
    throw new SeedError('seed post 2 is missing');
  }
  const onSecond = addComment(second, 1, null, 1);
  const replyOnSecond = addComment(second, 2, onSecond.id, 2);

  // 11. Reports.
  const post40 = byK.get(40);
  const post41 = byK.get(41);
  if (post40 === undefined || post41 === undefined) {
    throw new SeedError('seed posts 40 and 41 are missing');
  }
  const openReportAt = at(anchor, -21 * HOUR_MS);
  const dismissedReportAt = at(anchor, -2 * HOUR_MS);
  const openReportId = seedId('report', 1, openReportAt);
  const dismissedReportId = seedId('report', 2, dismissedReportAt);

  // 12. Notifications, all at the anchor so they fall in its UTC day.
  const day = utcDate(anchor);
  const post31 = byK.get(31);
  const post1 = byK.get(1);
  const post12 = byK.get(12);
  const onFirst = firstComment.get(1);
  if (
    post31 === undefined ||
    post1 === undefined ||
    post12 === undefined ||
    onFirst === undefined
  ) {
    throw new SeedError('the posts the seed notifications name are missing');
  }
  const firstLikers = (likersOf.get(31) ?? []).slice(0, 3);
  if (firstLikers.length !== 3) {
    throw new SeedError('seed post 31 has fewer than three likers');
  }
  const written: Array<{ recipient: string; row: NotificationRowInput }> = [
    ...firstLikers.map((liker) => ({
      recipient: userId(1),
      row: likeRow({ postId: post31.id, actorId: userId(liker), utcDate: day }),
    })),
    {
      recipient: userId(1),
      row: commentRow({
        commentId: onFirst.id,
        postId: post1.id,
        actorId: userId(onFirst.author),
        utcDate: day,
      }),
    },
    {
      recipient: userId(1),
      row: replyRow({
        replyId: replyOnSecond.id,
        postId: second.id,
        parentId: onSecond.id,
        actorId: userId(2),
        utcDate: day,
      }),
    },
    ...[2, 3].map((follower) => ({
      recipient: userId(1),
      row: followRow({ recipientId: userId(1), actorId: userId(follower), utcDate: day }),
    })),
    { recipient: userId(1), row: tagRow({ postId: post12.id, authorId: post12.authorId }) },
    {
      recipient: userId(13),
      row: reportOutcomeRow({ reportId: dismissedReportId, outcome: 'dismissed' }),
    },
    {
      recipient: SEED_USER_IDS.admin,
      row: adminAlertRow({
        kind: 'report_sla',
        subjectType: 'report',
        subjectId: openReportId,
        utcDate: day,
        window: null,
      }),
    },
  ];

  // Row writes start here.
  // 1. Clean up the rows a previous run wrote.
  await tx.execute(sql`delete from posts where author_id = any(${idList(seedIds)}::uuid[])`);
  await tx.execute(
    sql`delete from follows where follower_id = any(${idList(seedIds)}::uuid[])
          and target_type = 'user' and target_id = any(${idList(seedIds)}::uuid[])`,
  );
  await tx.execute(
    sql`delete from blocks where blocker_id = any(${idList(seedIds)}::uuid[])
          and blocked_id = any(${idList(seedIds)}::uuid[])`,
  );
  await tx.execute(sql`delete from reports where reporter_id = any(${idList(seedIds)}::uuid[])`);
  if (oldIds.length > 0) {
    await tx.execute(
      sql`delete from moderation_flags where target_type = 'post'
            and target_id = any(${idList(oldIds)}::uuid[])`,
    );
  }
  await tx.execute(
    sql`delete from notifications where user_id = any(${idList(seedIds)}::uuid[])
          and type = any(${idList([...POST_NOTIFICATION_TYPES])}::text[])`,
  );
  await tx.execute(
    sql`update users set tag_policy = 'everyone' where id = any(${idList(seedIds)}::uuid[])`,
  );

  // 2. Tag policies.
  for (const n of [46, 49]) {
    await tx.execute(
      sql`update users set tag_policy = ${tagPolicyOf(n)} where id = ${userId(n)}::uuid`,
    );
  }

  // 3 and 4. Posts and their media.
  await tx.insert(posts).values(
    all.map((post) => ({
      id: post.id,
      authorId: post.authorId,
      kind: 'post',
      caption: post.caption,
      status: post.status,
      aiScreenStatus: post.aiScreenStatus,
      removedAt: post.removedAt,
      createdAt: post.createdAt,
    })),
  );
  await tx.insert(postMedia).values(mediaRows);

  // 5. Tags.
  if (tagRows.length > 0) {
    await tx.insert(postTags).values(tagRows);
  }

  // 6. User follows.
  const followedAt = at(anchor, -7 * DAY_MS);
  await tx.insert(follows).values(
    followPairs.map(([from, to]) => ({
      followerId: userId(from),
      targetType: 'user',
      targetId: userId(to),
      createdAt: followedAt,
    })),
  );

  // 7. Likes, then the counters from the rows; a new account adds nothing to the ranked ones.
  const liveIds = idList(all.filter((p) => p.k <= LIVE_POSTS).map((post) => post.id));
  await tx.insert(likes).values(likeRows);
  await tx.execute(
    sql`update posts p set like_count = s.n, ranked_like_count = s.r
        from (select l.post_id, count(*)::int as n,
                     count(*) filter (where l.created_at >= u.created_at + interval '7 days')::int as r
              from likes l join users u on u.id = l.user_id
              where l.post_id = any(${liveIds}::uuid[])
              group by l.post_id) s
        where p.id = s.post_id`,
  );

  // 8. Comments, then their counters.
  await tx.insert(comments).values(
    commentList.map((comment) => ({
      id: comment.id,
      postId: comment.postId,
      authorId: userId(comment.author),
      parentId: comment.parentId,
      body: `Seed comment ${String(comment.n)}.`,
      status: 'live',
      createdAt: comment.createdAt,
    })),
  );
  await tx.execute(
    sql`update posts p set comment_count = s.n, ranked_comment_count = s.r
        from (select c.post_id, count(*)::int as n,
                     count(*) filter (where c.created_at >= u.created_at + interval '7 days')::int as r
              from comments c join users u on u.id = c.author_id
              where c.post_id = any(${liveIds}::uuid[]) and c.status = 'live'
              group by c.post_id) s
        where p.id = s.post_id`,
  );

  // 9. The block pair.
  await tx.insert(blocks).values({
    blockerId: userId(blocker),
    blockedId: userId(blocked),
    createdAt: at(anchor, -3 * DAY_MS),
  });

  // 10. Post 126's keyword flag; post 127 was written removed above.
  const held = byK.get(126);
  if (held === undefined) {
    throw new SeedError('seed post 126 is missing');
  }
  await tx.insert(moderationFlags).values({
    id: seedId('flag', 1, anchor),
    targetType: 'post',
    targetId: held.id,
    field: 'caption',
    source: 'keyword',
    label: 'threats',
    verdict: 'hold',
    reason: null,
    createdAt: anchor,
  });

  // 11. One open report, past the SLA threshold, and one dismissed.
  await tx.insert(reports).values([
    {
      id: openReportId,
      reporterId: userId(12),
      targetType: 'post',
      targetId: post40.id,
      reason: 'spam',
      note: 'Seed report.',
      countsTowardHide: true,
      reporterAddrHash: null,
      status: 'open',
      createdAt: openReportAt,
    },
    {
      id: dismissedReportId,
      reporterId: userId(13),
      targetType: 'post',
      targetId: post41.id,
      reason: 'spam',
      note: null,
      status: 'dismissed',
      decidedBy: SEED_USER_IDS.admin,
      decidedAt: at(anchor, -30 * MINUTE_MS),
      createdAt: dismissedReportAt,
    },
  ]);

  // 12. Notifications, unread, written directly: no fan-out rule is replayed.
  await tx.insert(notifications).values(
    written.map(({ recipient, row }, index) => ({
      id: seedId('notification', NOTIFICATION_ORDINAL_BASE + index + 1, anchor),
      userId: recipient,
      type: row.type,
      actorId: row.actorId,
      target: row.target,
      groupKey: row.groupKey,
      dedupeKey: row.dedupeKey,
      pinned: row.pinned,
      readAt: null,
      createdAt: anchor,
    })),
  );

  // Counts only.
  ctx.log.info('seed.step_done', {
    step: '050-posts',
    posts: all.length,
    media: mediaRows.length,
    objects: objects.length,
    tags: tagRows.length,
    likes: likeRows.length,
    comments: commentList.length,
    notifications: written.length,
  });
}

/** Seed step `050-posts`. */
export const step: SeedStep = { name: '050-posts', run: seedPostsStep };
