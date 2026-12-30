import { createHash } from 'node:crypto';
import { DeleteObjectsCommand, ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3';
import { color } from '@citizenrun/shared';
import { messageMediaKeys } from '@citizenrun/shared/storage';
import { sql } from 'drizzle-orm';
import type { Tx } from '../../client.ts';
import { insertMessage, markMessageDelivered, removeMessage } from '../../message-body.ts';
import { repostRow } from '../../notifications/storage.ts';
import { notifications } from '../../schema/notifications.ts';
import { issues } from '../../schema/reference.ts';
import { conversationMembers, conversations } from '../../schema/messages.ts';
import { posts } from '../../schema/social.ts';
import { SEED_USER_IDS, seedId } from '../ids.ts';
import type { SeedUserKey } from '../ids.ts';
import { seedPhotoDhash, seedPostImage } from '../post-media.ts';
import { SeedError } from '../step.ts';
import type { SeedContext, SeedStep } from '../index.ts';
import { BLOCK_PAIR, seedPosts } from './050-posts.ts';
import type { SeedPost } from './050-posts.ts';

// Seed step 070-reposts-conversations (TEST-seed-social): the message settings, 34 reposts with
// their counters, 10 office shares, 10 conversations with 90 messages (test data of a local stack: none
// where `withoutChats` is set) and one repost notification,
// all dated from the anchor. Message text is written only through the message-body module. Every
// object is deleted and written before the first row write. Logs carry counts only.

/** The reposts of the formula; the collapse case adds four more. */
export const FORMULA_REPOSTS = 30;
/** Every repost the step writes. */
export const SEED_REPOSTS = 34;
/** Every office share the step writes, one by each of users 01 to 10. */
export const SEED_SHARES = 10;

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
// "mod 49" numbers run 1 to 49.
const MEMBERS = 49;
// The reference list's length, which the color formula counts around (T-issues).
const ISSUE_COUNT = 19;
// A message's seed ordinal: conversation i, message n.
const MESSAGE_ORDINALS_PER_CONVERSATION = 100;
const ACTIVE_MESSAGES = 12;
const MEDIA_CACHE_CONTROL = 'public, max-age=31536000, immutable'; // D-249
const DELETE_BATCH = 1000;

type MessageStatus = 'sent' | 'hidden';
type Special =
  | { kind: 'photo' }
  | { kind: 'shared'; sharedType: 'post' | 'office'; sharedId: string }
  | { kind: 'removed' };

type SeedConversation = {
  i: number;
  requester: number;
  recipient: number;
  status: 'active' | 'request' | 'declined';
  /** Message n's sender and status, n from 1. */
  messages: Array<{ sender: number; status: MessageStatus; at: Date }>;
  declinedAt: Date | null;
};

type SeedRepost = {
  ordinal: number;
  reposter: number;
  post: SeedPost;
  note: string | null;
  at: Date;
};

function userKey(n: number): SeedUserKey {
  return String(n).padStart(2, '0') as SeedUserKey; // 1 to 49 are keys of SEED_USER_IDS
}

function userId(n: number): string {
  return SEED_USER_IDS[userKey(n)];
}

function at(anchor: Date, offsetMs: number): Date {
  return new Date(anchor.getTime() + offsetMs);
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** The 34 reposts: the formula's 30, then the three reposts of post 8 and user 05's of post 31. */
function seedReposts(anchor: Date, byK: ReadonlyMap<number, SeedPost>): SeedRepost[] {
  const post = (k: number): SeedPost => {
    const found = byK.get(k);
    if (found === undefined) {
      throw new SeedError('a post a seed repost names is missing');
    }
    return found;
  };
  const out: SeedRepost[] = [];
  for (let r = 1; r <= FORMULA_REPOSTS; r += 1) {
    const reposter = ((3 * r) % MEMBERS) + 1;
    const first = post(4 * r);
    out.push({
      ordinal: r,
      reposter,
      post: first.author === reposter ? post(4 * r + 1) : first,
      note: r % 3 === 0 ? `Seed repost note ${String(r)}.` : null,
      at: at(anchor, -r * 30 * MINUTE_MS),
    });
  }
  [2, 3, 4].forEach((reposter, index) => {
    out.push({
      ordinal: FORMULA_REPOSTS + index + 1,
      reposter,
      post: post(8),
      note: null,
      at: at(anchor, -(index + 1) * 10 * MINUTE_MS),
    });
  });
  out.push({
    ordinal: SEED_REPOSTS,
    reposter: 5,
    post: post(31),
    note: null,
    at: at(anchor, -45 * MINUTE_MS),
  });
  // No reposter wrote its post, and no repost joins the block pair.
  const [blocker, blocked] = BLOCK_PAIR;
  for (const repost of out) {
    if (repost.post.author === repost.reposter) {
      throw new SeedError('a seed repost would repost its own post');
    }
    const pair = [repost.reposter, repost.post.author];
    if (pair.includes(blocker) && pair.includes(blocked)) {
      throw new SeedError('a seed repost would join the block pair');
    }
  }
  return out;
}

/** The ten conversations, numbered i, with every message's sender, status and time. */
function seedConversations(anchor: Date): SeedConversation[] {
  const active: Array<[number, number]> = [
    [1, 2],
    [1, 3],
    [1, 4],
    [3, 2],
    [6, 5],
    [8, 7],
    [9, 8],
  ];
  const timeOf = (i: number, n: number, count: number): Date =>
    at(anchor, -i * 2 * HOUR_MS - (count - n) * 3 * MINUTE_MS);
  const out: SeedConversation[] = active.map(([requester, recipient], index) => {
    const i = index + 1;
    return {
      i,
      requester,
      recipient,
      status: 'active',
      messages: Array.from({ length: ACTIVE_MESSAGES }, (_, m) => {
        const n = m + 1;
        return {
          sender: n % 2 === 1 ? recipient : requester,
          status: 'sent' as const,
          at: timeOf(i, n, ACTIVE_MESSAGES),
        };
      }),
      declinedAt: null,
    };
  });
  out.push({
    i: 8,
    requester: 30,
    recipient: 20,
    status: 'request',
    messages: [1, 2].map((n) => ({ sender: 30, status: 'sent' as const, at: timeOf(8, n, 2) })),
    declinedAt: null,
  });
  out.push({
    i: 9,
    requester: 40,
    recipient: 21,
    status: 'request',
    messages: [1, 2, 3].map((n) => ({
      sender: 40,
      // A keyword-tripped request is delivered collapsed.
      status: n === 3 ? ('hidden' as const) : ('sent' as const),
      at: timeOf(9, n, 3),
    })),
    declinedAt: null,
  });
  out.push({
    i: 10,
    requester: 35,
    recipient: 22,
    status: 'declined',
    messages: [{ sender: 35, status: 'sent', at: at(anchor, -3 * DAY_MS) }],
    declinedAt: at(anchor, -2 * DAY_MS),
  });
  return out;
}

function messageId(conversation: SeedConversation, n: number): string {
  const message = conversation.messages[n - 1];
  if (message === undefined) {
    throw new SeedError('a seed message is missing');
  }
  return seedId('message', conversation.i * MESSAGE_ORDINALS_PER_CONVERSATION + n, message.at);
}

function conversationId(conversation: SeedConversation): string {
  const first = conversation.messages[0];
  if (first === undefined) {
    throw new SeedError('a seed conversation has no message');
  }
  return seedId('conversation', conversation.i, first.at);
}

/** The office each user follows (`follows`) or bookmarks (`bookmarks`) with the smallest slug. */
async function firstOffices(
  tx: Tx,
  table: 'follows' | 'bookmarks',
  ids: readonly string[],
): Promise<Map<string, string>> {
  const rows =
    table === 'bookmarks'
      ? await tx.execute<{ user_id: string; office_id: string }>(
          sql`select distinct on (b.user_id) b.user_id::text as user_id, o.id::text as office_id
              from bookmarks b join offices o on o.id = b.office_id
              where b.user_id = any(${sql.param([...ids])}::uuid[])
              order by b.user_id, o.slug collate "C"`,
          'objects',
        )
      : await tx.execute<{ user_id: string; office_id: string }>(
          sql`select distinct on (f.follower_id) f.follower_id::text as user_id,
                     o.id::text as office_id
              from follows f join offices o on o.id = f.target_id
              where f.follower_id = any(${sql.param([...ids])}::uuid[]) and f.target_type = 'office'
              order by f.follower_id, o.slug collate "C"`,
          'objects',
        );
  return new Map(rows.map((row) => [row.user_id, row.office_id]));
}

/** The repost counter statement: the original's counters move with the repost row (INV-30). */
async function moveRepostCounters(tx: Tx, repostId: string, delta: 1 | -1): Promise<void> {
  await tx.execute(
    sql`update posts o
        set repost_count = o.repost_count + ${delta},
            ranked_repost_count = o.ranked_repost_count + ${delta} * (r.created_at >= au.created_at + interval '7 days')::int
        from posts r join users au on au.id = r.author_id
        where r.id = ${repostId}::uuid and o.id = r.repost_of`,
  );
}

async function deletePrefix(ctx: SeedContext, prefix: string): Promise<void> {
  const { client, bucket } = ctx.media;
  const keys: string[] = [];
  let token: string | undefined;
  do {
    const page = await client.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: prefix,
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
      throw new SeedError('the store refused to delete some seed message objects');
    }
  }
}

async function putJpeg(ctx: SeedContext, key: string, body: Buffer): Promise<void> {
  await ctx.media.client.send(
    new PutObjectCommand({
      Bucket: ctx.media.bucket,
      Key: key,
      Body: body,
      ContentType: 'image/jpeg',
      CacheControl: MEDIA_CACHE_CONTROL,
    }),
  );
}

async function seedSocialStep(tx: Tx, ctx: SeedContext): Promise<void> {
  const { anchor } = ctx;
  const seedIds = Object.values(SEED_USER_IDS);
  const seedParam = sql`${sql.param(seedIds)}::uuid[]`;

  // The reads the rows are computed from.
  const byK = new Map(seedPosts(anchor).map((post) => [post.k, post]));
  const reposts = seedReposts(anchor, byK);
  const bookmarked = await firstOffices(
    tx,
    'bookmarks',
    Array.from({ length: SEED_SHARES }, (_, index) => userId(index + 1)),
  );
  const followedBy03 = (await firstOffices(tx, 'follows', [userId(3)])).get(userId(3));
  if (followedBy03 === undefined) {
    throw new SeedError('seed_user_03 follows no office');
  }
  const post1 = byK.get(1);
  const post31 = byK.get(31);
  if (post1 === undefined || post31 === undefined) {
    throw new SeedError('seed posts 1 and 31 are missing');
  }
  const conversationList = seedConversations(anchor);
  // The special messages: conversation i, message n.
  const specials = new Map<string, Special>([
    ['1:6', { kind: 'photo' }],
    ['2:4', { kind: 'shared', sharedType: 'post', sharedId: post1.id }],
    ['4:2', { kind: 'shared', sharedType: 'office', sharedId: followedBy03 }],
    ['5:9', { kind: 'removed' }],
  ]);

  // 1. Clean up, objects first: every object of the conversations a previous run wrote.
  const old = await tx.execute<{ id: string }>(
    sql`select id::text as id from conversations
        where user_a = any(${seedParam}) and user_b = any(${seedParam})`,
    'objects',
  );
  for (const row of old) {
    await deletePrefix(ctx, `messages/${row.id}/`);
  }

  // The photo of 01 to 02, message 6: drawn and written before any row write.
  const photoConversation = conversationList[0];
  if (photoConversation === undefined) {
    throw new SeedError('the first seed conversation is missing');
  }
  const photoOrdinal = photoConversation.i * MESSAGE_ORDINALS_PER_CONVERSATION + 6;
  const issueRows = await tx
    .select({ colorLight: issues.colorLight })
    .from(issues)
    .orderBy(issues.sort);
  const issue = issueRows[photoOrdinal % ISSUE_COUNT];
  if (issue === undefined) {
    throw new SeedError('The issues table has fewer than 19 rows');
  }
  const image = await seedPostImage({ issueColorLight: issue.colorLight, bgLight: color.light.bg });
  const photoConversationId = conversationId(photoConversation);
  const photoMessageId = messageId(photoConversation, 6);
  const photoKeys = messageMediaKeys(photoConversationId, photoMessageId);
  const dhash = await seedPhotoDhash(image.w1080);
  const written = ctx.withoutChats === true ? [] : conversationList;
  if (written.length > 0) {
    await putJpeg(ctx, photoKeys.full, image.w1080);
    await putJpeg(ctx, photoKeys.thumb, image.w320);
  }

  // Row writes start here.
  // 1. The reposts' counters, then the reposts and shares, the conversations and the notification.
  const live = await tx.execute<{ id: string }>(
    sql`select r.id::text as id from posts r
        where r.kind = 'repost' and r.status = 'live' and r.author_id = any(${seedParam})
          and exists (select 1 from posts o where o.id = r.repost_of)`,
    'objects',
  );
  for (const row of live) {
    await moveRepostCounters(tx, row.id, -1);
  }
  await tx.execute(sql`delete from posts where kind = 'repost' and author_id = any(${seedParam})`);
  if (old.length > 0) {
    await tx.execute(
      sql`delete from conversations where id = any(${sql.param(old.map((row) => row.id))}::uuid[])`,
    );
  }
  await tx.execute(
    sql`delete from notifications where type = 'repost'
          and user_id = any(${seedParam}) and actor_id = any(${seedParam})`,
  );

  // 2. Message settings.
  await tx.execute(
    sql`update users set dm_policy = case id
          when ${userId(47)}::uuid then 'none'
          when ${userId(48)}::uuid then 'following'
          else 'everyone' end
        where id = any(${seedParam})`,
  );

  // 3 and 4. Reposts, each followed by the counter statement; a new account's note was screened.
  for (const repost of reposts) {
    const id = seedId('repost', repost.ordinal, repost.at);
    await tx.insert(posts).values({
      id,
      authorId: userId(repost.reposter),
      kind: 'repost',
      repostOf: repost.post.id,
      caption: repost.note,
      status: 'live',
      aiScreenStatus: repost.note !== null && repost.reposter >= 45 ? 'ok' : null,
      createdAt: repost.at,
    });
    await moveRepostCounters(tx, id, 1);
  }

  // 5. Office shares: no counter moves.
  for (let nn = 1; nn <= SEED_SHARES; nn += 1) {
    const officeId = bookmarked.get(userId(nn));
    if (officeId === undefined) {
      throw new SeedError('a sharing seed user bookmarks no office');
    }
    const sharedAt = at(anchor, -nn * 20 * MINUTE_MS);
    await tx.insert(posts).values({
      id: seedId('share', nn, sharedAt),
      authorId: userId(nn),
      kind: 'repost',
      sharedOfficeId: officeId,
      caption: null,
      status: 'live',
      createdAt: sharedAt,
    });
  }

  // 6. Conversations, their members and messages, then the read markers.
  let messageCount = 0;
  for (const conversation of written) {
    const id = conversationId(conversation);
    const first = conversation.messages[0];
    if (first === undefined) {
      throw new SeedError('a seed conversation has no message');
    }
    const requester = userId(conversation.requester);
    const recipient = userId(conversation.recipient);
    const [userA, userB] = requester < recipient ? [requester, recipient] : [recipient, requester];
    await tx.insert(conversations).values({
      id,
      userA,
      userB,
      status: conversation.status,
      requestedBy: requester,
      declinedAt: conversation.declinedAt,
      createdAt: first.at,
    });
    await tx.insert(conversationMembers).values([
      { conversationId: id, userId: userA, createdAt: first.at },
      { conversationId: id, userId: userB, createdAt: first.at },
    ]);
    for (const [index, message] of conversation.messages.entries()) {
      const n = index + 1;
      const mid = messageId(conversation, n);
      const special = specials.get(`${String(conversation.i)}:${String(n)}`);
      const photo = special?.kind === 'photo';
      const shared = special?.kind === 'shared' ? special : null;
      await insertMessage(tx, {
        id: mid,
        conversationId: id,
        senderId: userId(message.sender),
        body: photo ? null : `Seed message ${String(n)}.`,
        uploadId: null,
        mediaKey: photo ? photoKeys.full : null,
        sharedType: shared?.sharedType ?? null,
        sharedId: shared?.sharedId ?? null,
        status: photo ? 'processing' : message.status,
      });
      await tx.execute(
        sql`update messages set created_at = ${message.at.toISOString()}::timestamptz
            where id = ${mid}::uuid`,
      );
      if (photo) {
        await markMessageDelivered(tx, mid, {
          thumb_key: photoKeys.thumb,
          width: image.width,
          height: image.height,
          blurhash: image.blurhash,
          // The seed draws its source as the 1080-wide JPEG itself.
          original_sha256: sha256Hex(image.w1080),
          sha256: image.sha256,
          dhash,
        });
      }
      await tx.execute(
        sql`update conversations set last_message_at = ${message.at.toISOString()}::timestamptz
            where id = ${id}::uuid and last_message_id = ${mid}::uuid`,
      );
      if (special?.kind === 'removed') {
        await removeMessage(tx, mid);
        await tx.execute(
          sql`update messages set deleted_at = ${at(message.at, MINUTE_MS).toISOString()}::timestamptz
              where id = ${mid}::uuid`,
        );
        await tx.execute(
          sql`update conversation_members set muted = true
              where conversation_id = ${id}::uuid and user_id = ${userId(message.sender)}::uuid`,
        );
      }
      messageCount += 1;
    }
    // Read markers: in an active conversation both at the newest message, except user 02 in
    // 01 to 02 at message 10; in a request the requester at its last and the recipient none; in
    // the declined conversation both at its one message.
    const last = messageId(conversation, conversation.messages.length);
    const markers: Array<[string, string | null]> =
      conversation.status === 'request'
        ? [
            [requester, last],
            [recipient, null],
          ]
        : [
            [requester, last],
            [recipient, conversation.i === 1 ? messageId(conversation, 10) : last],
          ];
    for (const [member, marker] of markers) {
      await tx.execute(
        sql`update conversation_members set last_read_id = ${marker}::uuid
            where conversation_id = ${id}::uuid and user_id = ${member}::uuid`,
      );
    }
  }

  // 7. seed_user_01's repost notification: user 05's repost of post 31.
  const notified = reposts.find((repost) => repost.ordinal === SEED_REPOSTS);
  if (notified === undefined) {
    throw new SeedError("user 05's repost is missing");
  }
  const row = repostRow({
    originalId: post31.id,
    repostId: seedId('repost', notified.ordinal, notified.at),
    actorId: userId(notified.reposter),
    utcDate: notified.at.toISOString().slice(0, 10),
  });
  await tx.insert(notifications).values({
    id: seedId('notification_repost', 1, notified.at),
    userId: userId(1),
    type: row.type,
    actorId: row.actorId,
    target: row.target,
    groupKey: row.groupKey,
    dedupeKey: row.dedupeKey,
    pinned: row.pinned,
    readAt: null,
    createdAt: notified.at,
  });

  // Counts only.
  ctx.log.info('seed.step_done', {
    step: '070-reposts-conversations',
    reposts: reposts.length,
    shares: SEED_SHARES,
    conversations: written.length,
    messages: messageCount,
    notifications: 1,
  });
}

/** Seed step `070-reposts-conversations`. */
export const step: SeedStep = { name: '070-reposts-conversations', run: seedSocialStep };
