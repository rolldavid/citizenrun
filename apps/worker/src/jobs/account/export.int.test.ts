import { HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import {
  claims,
  dataExports,
  markAccountDeleting,
  postMedia,
  posts,
  pushTickets,
  users,
} from '@citizenrun/db';
import {
  captureLogs,
  getTestBucket,
  getTestDb,
  getTestObject,
  insertBannedIdentity,
  insertClaim,
  insertConversation,
  insertConversationMember,
  insertDataExport,
  insertLegalHold,
  insertMessage,
  insertPerson,
  insertPost,
  insertPostMedia,
  insertRecordReport,
  insertUser,
  listTestKeys,
  noJobs,
  resetStorage,
  insertReport,
} from '@citizenrun/db/testing';
import { BRAND, EXPORT_FILE_TTL_MS, ExportFileSchema, newId } from '@citizenrun/shared';
import { loadKeyRing } from '@citizenrun/shared/crypto';
import type { KeyRing } from '@citizenrun/shared/crypto';
import {
  exportIdOfKey,
  exportUserPrefix,
  mediaUrl,
  postMediaKeys,
} from '@citizenrun/shared/storage';
import { FakeClock, marker, slideDesign, slideSticker } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { testWorkerEnv } from '../../testing/env.ts';
import { insertEveryKind } from '../../testing/every-kind.ts';
import type { EveryKind } from '../../testing/every-kind.ts';
import { peekQueue, runJob } from '../../testing/job.ts';
import { accountExport } from './export.ts';

// TEST-account-export: the job over the deletion test's scenario, read back from the bucket.

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

function testKeys(): KeyRing {
  const env = testWorkerEnv();
  return loadKeyRing(env.APP_SECRET, env.APP_SECRET_PREVIOUS);
}

async function scenario(clock: FakeClock): Promise<EveryKind> {
  return insertEveryKind(getTestDb(), await getTestBucket('media'), testKeys(), clock.now());
}

async function queuedExport(userId: string): Promise<string> {
  return (await insertDataExport(getTestDb(), { userId, status: 'queued' })).id;
}

async function exportRow(id: string): Promise<typeof dataExports.$inferSelect | undefined> {
  const [row] = await getTestDb().select().from(dataExports).where(eq(dataExports.id, id));
  return row;
}

async function objectText(key: string): Promise<string | null> {
  const bytes = await getTestObject('media', key);
  return bytes === null ? null : new TextDecoder().decode(bytes);
}

// The file the export is ready with; null when it names none.
async function exportedText(exportId: string): Promise<string | null> {
  const key = (await exportRow(exportId))?.objectKey ?? null;
  return key === null ? null : objectText(key);
}

// Every file under the user's prefix that is of this export, whatever its row says.
async function filesOf(userId: string, exportId: string): Promise<string[]> {
  const keys = await listTestKeys('media', exportUserPrefix(userId));
  return keys.filter((key) => exportIdOfKey(key) === exportId);
}

async function handleOf(userId: string): Promise<string | null> {
  const [row] = await getTestDb()
    .select({ handle: users.handle })
    .from(users)
    .where(eq(users.id, userId));
  return row?.handle ?? null;
}

// Runs one export of the user's data and returns the parsed file.
async function exportedFile(
  userId: string,
  clock: FakeClock,
): Promise<{ file: ReturnType<typeof ExportFileSchema.parse>; text: string }> {
  const exportId = await queuedExport(userId);
  expect((await runJob(accountExport, { exportId }, { clock })).outcome).toBe('completed');
  const text = (await exportedText(exportId)) ?? '';
  return { file: ExportFileSchema.parse(JSON.parse(text)), text };
}

function lines(event: string): Record<string, unknown>[] {
  return captureLogs()
    .lines.filter((line) => line.parsed.event === event)
    .map((line) => line.parsed);
}

beforeEach(async () => {
  await resetStorage();
});

describe('J-account.export', () => {
  it('holds every exported section', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const exportId = await queuedExport(kind.user.id);

    const result = await runJob(accountExport, { exportId }, { clock });

    expect(result.outcome).toBe('completed');
    const text = await exportedText(exportId);
    expect(text).not.toBeNull();
    const file = ExportFileSchema.parse(JSON.parse(text ?? ''));
    expect(Object.keys(file).sort()).toEqual([
      'account',
      'affinities',
      'blocks',
      'bookmarks',
      'claimedPerson',
      'claims',
      'comments',
      'consents',
      'conversations',
      'copyrightStrikes',
      'declarations',
      'districts',
      'feedHides',
      'fieldReportsFiled',
      'follows',
      'formatVersion',
      'generatedAt',
      'helpOffersMade',
      'issues',
      'likes',
      'posts',
      'recordReportsFiled',
      'repliesWritten',
      'reportsFiled',
      'roomMessages',
      'rooms',
      'signInMethods',
    ]);
    expect(file.account.id).toBe(kind.user.id);
    expect(file.account.email).toBe(kind.user.email);
    expect(file.account.handle).toBe(kind.user.handle);
    expect(file.account.avatarUrl).not.toBeNull();
    expect(file.account.age).not.toBeNull();
    expect(file.signInMethods.map((method) => method.provider)).toEqual([
      'email',
      'apple',
      'google',
      'passkey',
      'removed_passkey',
      'waiting_passkey',
    ]);
    expect(file.consents).toHaveLength(3);
    expect(file.issues).toHaveLength(3);
    expect(file.districts.map((district) => district.id)).toEqual(kind.civic.districtIds);
    expect(file.districts.map((district) => district.name)).toEqual([
      'Fixture District One',
      'Fixture District Two',
    ]);
    expect(file.follows).toEqual([
      expect.objectContaining({ targetType: 'office', targetId: kind.civic.officeId }),
      expect.objectContaining({ targetType: 'user', targetId: kind.social.friendId }),
    ]);
    expect(file.bookmarks).toEqual([expect.objectContaining({ officeId: kind.civic.officeId })]);
    expect(file.fieldReportsFiled).toEqual([
      expect.objectContaining({
        officeId: kind.civic.officeId,
        sourceUrl: 'https://example.test/fixture-report',
        status: 'open',
      }),
    ]);
    expect(file.repliesWritten).toEqual([
      {
        personSlug: kind.civic.replyPersonSlug,
        issueId: expect.any(String) as string,
        body: kind.civic.replyBody,
        createdAt: clock.now().toISOString(),
        updatedAt: clock.now().toISOString(),
      },
    ]);
    // The user's own rooms, the one they left without its name: its person has no page.
    const at = clock.now().toISOString();
    const own = { joinedAt: at, muted: false };
    expect(file.rooms).toHaveLength(3);
    expect(file.rooms).toEqual(
      expect.arrayContaining([
        {
          ...own,
          kind: 'discussion',
          title: expect.any(String) as string,
          role: 'member',
          leftAt: null,
        },
        { ...own, kind: 'discussion', title: null, role: 'member', leftAt: at },
        { ...own, kind: 'group', title: 'Fixture group one', role: 'owner', leftAt: null },
      ]),
    );
    // Their own two messages, and nothing of the one they took back or of the other user's.
    expect(file.roomMessages.map(({ id }) => id).sort()).toEqual(
      [kind.rooms.answerId, kind.rooms.groupMessageId].sort(),
    );
    expect(file.repliesWritten[0]?.body).toContain(marker());
    expect(lines('account.exported')).toEqual([
      expect.objectContaining({ bytes: new TextEncoder().encode(text ?? '').length }),
    ]);
  });

  it('holds nothing that is not exported', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const exportId = await queuedExport(kind.user.id);
    const [other] = await getTestDb().select().from(users).where(eq(users.id, kind.other.id));

    await runJob(accountExport, { exportId }, { clock });

    const text = (await exportedText(exportId)) ?? '';
    expect(text.length).toBeGreaterThan(0);
    expect(kind.forbidden.length).toBeGreaterThan(10);
    for (const value of kind.forbidden) {
      expect(text.includes(value), 'a forbidden value').toBe(false);
    }
    expect(text).not.toContain('incoming/');
    expect(text).not.toContain(`u:${kind.user.id}:`);
    expect(text).not.toContain('calendar');
    expect(text).not.toContain('refresh');
    expect(text).not.toContain(kind.other.id);
    expect(text).not.toContain(other?.email ?? kind.other.id);
    // The other user's handle is in the file only as the other member of the conversation they
    // share with the user (`otherHandle`, 03a ExportFile).
    const file = ExportFileSchema.parse(JSON.parse(text));
    const handle = other?.handle ?? kind.other.id;
    expect(JSON.stringify({ ...file, conversations: [] })).not.toContain(`"${handle}"`);
    const shared = file.conversations.filter((conversation) => conversation.otherHandle === handle);
    expect(shared.map((conversation) => conversation.id)).toEqual([
      kind.social.activeConversationId,
    ]);
    // Notifications, push tokens and push tickets are not exported.
    const tickets = await getTestDb()
      .select({ ticketId: pushTickets.ticketId })
      .from(pushTickets)
      .where(eq(pushTickets.token, kind.run.userPushToken));
    expect(tickets).toHaveLength(1);
    for (const value of [
      kind.run.userPushToken,
      ...tickets.map((ticket) => ticket.ticketId),
      kind.run.reminderId,
      kind.run.toUserId,
      kind.run.userTicketId,
    ]) {
      expect(text.includes(value), 'a value of a table that is not exported').toBe(false);
    }
    // The keys of a stored notification target.
    for (const key of ['threshold', 'closes_on', 'dedupe', 'office_id', 'declaration_id']) {
      expect(text).not.toContain(key);
    }
  });

  it('holds no copy of a reported profile, for neither of the two', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const copied = { name: 'Copied name', handle: null, bio: 'Copied bio', link: null };
    for (const [reporterId, targetId] of [
      [kind.user.id, kind.other.id],
      [kind.other.id, kind.user.id],
    ]) {
      await insertReport(getTestDb(), {
        reporterId: reporterId ?? '',
        targetType: 'user',
        targetId: targetId ?? '',
        context: { ...copied, avatar_key: null },
      });
    }
    const exportId = await queuedExport(kind.user.id);

    expect((await runJob(accountExport, { exportId }, { clock })).outcome).toBe('completed');

    const text = (await exportedText(exportId)) ?? '';
    const filed = ExportFileSchema.parse(JSON.parse(text)).reportsFiled;
    expect(filed.map((one) => one.targetId)).toContain(kind.other.id);
    expect(filed.map((one) => one.targetId)).not.toContain(kind.user.id);
    expect(text).not.toContain('Copied');
  });

  it('holds every exported row', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const [slideMedia = ''] = kind.social.postMediaIds;
    const slide = slideDesign('Fixture slide');
    slide.boxes.push(slideSticker('Fixture sticker', { sticker: 'place' }));
    await getTestDb().update(postMedia).set({ slide }).where(eq(postMedia.id, slideMedia));
    const exportId = await queuedExport(kind.user.id);
    const media = await getTestBucket('media');
    const at = clock.now().toISOString();

    expect((await runJob(accountExport, { exportId }, { clock })).outcome).toBe('completed');

    const file = ExportFileSchema.parse(JSON.parse((await exportedText(exportId)) ?? ''));
    const [first, second] = kind.social.postIds;
    const [firstMedia, secondMedia] = kind.social.postMediaIds;
    const urlOf = async (postId: string, mediaId: string): Promise<string> =>
      mediaUrl(
        media.client,
        media.bucket,
        postMediaKeys(postId, mediaId, 'image').object,
        clock.now(),
      );
    const expectedPosts = [
      {
        id: first ?? '',
        kind: 'post',
        caption: `Fixture caption ${marker()}`,
        status: 'live',
        createdAt: at,
        repostOf: null,
        sharedOfficeId: null,
        shared: null,
        tags: [{ targetType: 'office', targetId: kind.social.taggedOfficeId }],
        mediaUrls: [await urlOf(first ?? '', firstMedia ?? '')],
        slides: [{ position: 0, design: slide }],
      },
      {
        id: second ?? '',
        kind: 'post',
        caption: `Fixture caption ${marker()}`,
        status: 'live',
        createdAt: at,
        repostOf: null,
        sharedOfficeId: null,
        shared: null,
        tags: [],
        mediaUrls: [await urlOf(second ?? '', secondMedia ?? '')],
        slides: [],
      },
      {
        id: kind.social.repostId,
        kind: 'repost',
        caption: null,
        status: 'live',
        createdAt: at,
        repostOf: kind.social.otherPostId,
        sharedOfficeId: null,
        shared: null,
        tags: [],
        mediaUrls: [],
        slides: [],
      },
    ].sort((a, b) => a.id.localeCompare(b.id));
    expect(file.posts).toEqual(expectedPosts);
    expect(file.comments).toEqual([
      {
        id: kind.social.userCommentId,
        postId: kind.social.otherPostId,
        body: `Fixture comment ${marker()}`,
        status: 'live',
        createdAt: at,
      },
    ]);
    expect(file.likes).toEqual([{ postId: kind.social.otherPostId, createdAt: at }]);
    expect(file.blocks).toEqual([{ handle: kind.social.blockedHandle, createdAt: at }]);
    expect(file.reportsFiled).toEqual([
      {
        targetType: 'post',
        targetId: kind.social.otherPostId,
        reason: 'spam',
        note: `Fixture report ${marker()}`,
        status: 'open',
        createdAt: at,
      },
    ]);
    expect(file.copyrightStrikes).toEqual([
      { noticeRef: kind.social.noticeRef, upheldAt: at, withdrawnAt: null },
    ]);
    // The hidden item with when it was hidden, and the feed weight with its kind and key.
    expect(file.feedHides).toEqual([
      { itemKey: kind.feed.hiddenKey, createdAt: kind.feed.hiddenAt },
    ]);
    expect(file.affinities).toEqual([
      { kind: kind.feed.affinity.kind, key: kind.feed.affinity.key, weight: expect.any(Number) },
    ]);
    expect(file.affinities[0]?.weight).toBeCloseTo(0.1, 6);
  });

  it('a share names what was shared, with its note and no copy of the fact', async () => {
    const clock = new FakeClock();
    const db = getTestDb();
    const user = await insertUser(db);
    const person = await insertPerson(db);
    const share = await insertPost(
      db,
      {
        authorId: user.id,
        shareType: 'person',
        shareKey: person.id,
        sharePersonId: person.id,
        shareDigest: 'a'.repeat(64),
        caption: 'A fixture note.',
      },
      { now: clock.now() },
    );
    const exportId = await queuedExport(user.id);

    expect((await runJob(accountExport, { exportId }, { clock })).outcome).toBe('completed');

    const text = (await exportedText(exportId)) ?? '';
    expect(ExportFileSchema.parse(JSON.parse(text)).posts).toMatchObject([
      {
        id: share.id,
        kind: 'share',
        caption: 'A fixture note.',
        shared: { type: 'person', key: person.id },
      },
    ]);
    expect(text).not.toContain('a'.repeat(64));
  });

  it('media URLs only for live and held posts not under a hold', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const db = getTestDb();
    const [heldPost, heldUnderHold] = kind.social.postIds;
    const [, mediaUnderHold] = kind.social.postMediaIds;
    // A held post keeps its URLs; a live one whose medium is under an active hold has none.
    await db
      .update(posts)
      .set({ status: 'held' })
      .where(eq(posts.id, heldPost ?? ''));
    await insertLegalHold(db, {
      targetType: 'post_media',
      targetId: mediaUnderHold ?? '',
      userId: kind.user.id,
    });
    // A destroyed hold keeps nothing back.
    const destroyed = await insertPost(db, { authorId: kind.user.id }, { now: clock.now() });
    await insertPostMedia(db, { postId: destroyed.id });
    await insertLegalHold(db, { targetType: 'post', targetId: destroyed.id, status: 'destroyed' });
    // Removed, failed and processing posts have none.
    for (const status of ['removed', 'failed', 'processing'] as const) {
      const post = await insertPost(db, { authorId: kind.user.id, status }, { now: clock.now() });
      await insertPostMedia(db, { postId: post.id });
    }
    const exportId = await queuedExport(kind.user.id);

    expect((await runJob(accountExport, { exportId }, { clock })).outcome).toBe('completed');

    const file = ExportFileSchema.parse(JSON.parse((await exportedText(exportId)) ?? ''));
    const urls = Object.fromEntries(file.posts.map((post) => [post.id, post.mediaUrls.length]));
    expect(urls).toEqual(
      expect.objectContaining({
        [heldPost ?? '']: 1,
        [heldUnderHold ?? '']: 0,
        [destroyed.id]: 1,
        [kind.social.repostId]: 0,
      }),
    );
    const byStatus = file.posts
      .filter((post) => ['removed', 'failed', 'processing'].includes(post.status))
      .map((post) => [post.status, post.mediaUrls]);
    expect(byStatus.sort()).toEqual([
      ['failed', []],
      ['processing', []],
      ['removed', []],
    ]);
    expect(file.posts.find((post) => post.id === heldPost)?.status).toBe('held');
  });

  it('holds nothing marked No', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const db = getTestDb();
    const hold = await insertLegalHold(db, {
      targetType: 'post',
      targetId: kind.social.postIds[0] ?? '',
      userId: kind.user.id,
    });
    const ban = await insertBannedIdentity(db);
    const exportId = await queuedExport(kind.user.id);

    expect((await runJob(accountExport, { exportId }, { clock })).outcome).toBe('completed');

    const text = (await exportedText(exportId)) ?? '';
    expect(text.length).toBeGreaterThan(0);
    // Moderation flags, admin actions, legal holds and bans.
    for (const value of [
      ...kind.social.flagIds,
      kind.social.otherFlagId,
      kind.civic.adminActionId,
      hold.id,
      ban.identityHash,
    ]) {
      expect(text.includes(value), 'a moderation or legal record').toBe(false);
    }
    for (const key of ['verdict', 'identityHash', 'objectKeys', 'userSnapshot', 'decidedBy']) {
      expect(text).not.toContain(`"${key}"`);
    }
    // Another user's report about the user, their comments and their posts' content.
    for (const value of [
      kind.social.reportAboutId,
      kind.social.reportAboutNote,
      kind.social.otherReplyId,
      kind.social.otherCommentId,
      kind.social.blockedId,
    ]) {
      expect(text.includes(value), "another user's data").toBe(false);
    }
    // The feed logs, the items shown, the snapshot and the feed session are not exported.
    for (const value of [
      kind.feed.eventKey,
      kind.feed.featureKey,
      kind.feed.seenKey,
      kind.feed.snapshotId,
      kind.feed.sessionId,
    ]) {
      expect(value).not.toBe(kind.feed.hiddenKey);
      expect(text.includes(value), 'a feed log value').toBe(false);
    }
    expect(text).toContain(kind.feed.hiddenKey);
    expect(ExportFileSchema.safeParse(JSON.parse(text)).success).toBe(true);
  });

  it('the file parses with ExportFile', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const exportId = await queuedExport(kind.user.id);

    expect((await runJob(accountExport, { exportId }, { clock })).outcome).toBe('completed');

    const parsed: unknown = JSON.parse((await exportedText(exportId)) ?? '');
    const result = ExportFileSchema.safeParse(parsed);
    expect(result.success).toBe(true);
    // The written file is the parsed file: no key outside the schema, in the schema's order.
    expect(JSON.stringify(result.data)).toBe(JSON.stringify(parsed));
    for (const key of [
      'posts',
      'comments',
      'likes',
      'blocks',
      'reportsFiled',
      'copyrightStrikes',
      'conversations',
    ]) {
      expect(Object.keys(result.data ?? {})).toContain(key);
    }
    expect(result.data?.conversations.length).toBeGreaterThan(0);
  });

  it('messages through the module', async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const at = (minutesAgo: number): Date => new Date(now.getTime() - minutesAgo * MINUTE_MS);
    const user = await insertUser(getTestDb(), {}, { now });
    const other = await insertUser(getTestDb(), {}, { now });
    const third = await insertUser(getTestDb(), {}, { now });
    const db = getTestDb();
    const first = await insertConversation(db, {
      users: [user.id, other.id],
      createdAt: at(30),
    });
    // Before the user cleared the conversation: absent.
    await insertMessage(db, { conversationId: first.id, senderId: other.id, createdAt: at(20) });
    await insertConversationMember(db, {
      conversationId: first.id,
      userId: user.id,
      clearedAt: at(19),
    });
    // Removed: absent.
    await insertMessage(db, {
      conversationId: first.id,
      senderId: user.id,
      createdAt: at(18),
      deletedAt: at(17),
    });
    const theirs = await insertMessage(db, {
      conversationId: first.id,
      senderId: other.id,
      createdAt: at(16),
    });
    // The other member's unfinished photo: absent.
    await insertMessage(db, {
      conversationId: first.id,
      senderId: other.id,
      photo: true,
      status: 'processing',
      createdAt: at(15),
    });
    const ownBlocked = await insertMessage(db, {
      conversationId: first.id,
      senderId: user.id,
      photo: true,
      status: 'blocked',
      createdAt: at(14),
    });
    const delivered = await insertMessage(db, {
      conversationId: first.id,
      senderId: other.id,
      photo: true,
      createdAt: at(13),
    });
    const post = await insertPost(db, { authorId: other.id, status: 'live' });
    const sharedPost = await insertMessage(db, {
      conversationId: first.id,
      senderId: user.id,
      shared: { type: 'post', id: post.id },
      createdAt: at(12),
    });
    const second = await insertConversation(db, {
      users: [user.id, third.id],
      status: 'request',
      requestedBy: user.id,
      createdAt: at(11),
    });
    const toThird = await insertMessage(db, {
      conversationId: second.id,
      senderId: user.id,
      createdAt: at(10),
    });
    // A conversation the user is not in: absent.
    const elsewhere = await insertConversation(db, { users: [other.id, third.id] });
    await insertMessage(db, { conversationId: elsewhere.id, senderId: other.id });

    const { file } = await exportedFile(user.id, clock);

    const message = (
      fixture: { id: string; body: string | null; createdAt: Date },
      fromMe: boolean,
      extra: { hasPhoto?: boolean; sharedType?: string; sharedId?: string } = {},
    ) => ({
      id: fixture.id,
      fromMe,
      body: fixture.body,
      hasPhoto: extra.hasPhoto ?? false,
      attachment: null,
      sharedType: extra.sharedType ?? null,
      sharedId: extra.sharedId ?? null,
      createdAt: fixture.createdAt.toISOString(),
    });
    const expected = [
      {
        id: first.id,
        otherHandle: await handleOf(other.id),
        messages: [
          message(theirs, false),
          message(ownBlocked, true, { hasPhoto: true }),
          message(delivered, false, { hasPhoto: true }),
          message(sharedPost, true, { sharedType: 'post', sharedId: post.id }),
        ],
      },
      {
        id: second.id,
        otherHandle: await handleOf(third.id),
        messages: [message(toThird, true)],
      },
    ].sort((left, right) => left.id.localeCompare(right.id));
    expect(file.conversations).toEqual(expected);
    expect(expected[0]?.otherHandle).not.toBeNull();
  });

  it('no message photo link or key in the file', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);

    const { file } = await exportedFile(kind.user.id, clock);

    const photos = file.conversations
      .flatMap((conversation) => conversation.messages)
      .filter((message) => message.hasPhoto);
    // The user's delivered photo is there, as a flag.
    expect(photos.map((message) => message.id)).toContain(kind.social.userPhotoMessageId);
    const section = JSON.stringify(file.conversations);
    expect(section).not.toContain('X-Amz-Signature');
    expect(section).not.toContain('messages/');
    for (const key of kind.social.userPhotoKeys) {
      expect(section).not.toContain(key);
    }
    // The posts section of the same file does carry signed links: the check would see one.
    expect(JSON.stringify(file.posts)).toContain('X-Amz-Signature');
  });

  it('grows with the deletion test', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);

    const { file } = await exportedFile(kind.user.id, clock);

    // The scenario's two conversations of the user, and not the other user's conversation that
    // only shares the user's profile.
    expect(file.conversations.map((conversation) => conversation.id).sort()).toEqual(
      [kind.social.activeConversationId, kind.social.requestConversationId].sort(),
    );
    const active = file.conversations.find(
      (conversation) => conversation.id === kind.social.activeConversationId,
    );
    expect(active?.otherHandle).toBe(await handleOf(kind.other.id));
    const ids = active?.messages.map((message) => message.id) ?? [];
    expect(ids).toEqual([...ids].sort());
    expect(ids).toContain(kind.social.otherMessageId);
    expect(ids).toContain(kind.social.userPhotoMessageId);
    // The other user's blocked photo is theirs alone.
    expect(ids).not.toContain(kind.social.otherBlockedMessageId);
    expect(ids).not.toContain(kind.social.sharedCardMessageId);
  });

  it("the export holds the user's record reports", async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const exportId = await queuedExport(kind.user.id);

    expect((await runJob(accountExport, { exportId }, { clock })).outcome).toBe('completed');

    const text = (await exportedText(exportId)) ?? '';
    const file = ExportFileSchema.parse(JSON.parse(text));
    // The user's own report, with its note; the report the user decided as an admin is another's.
    expect(file.recordReportsFiled).toEqual([
      {
        targetType: 'money_row',
        targetKey: expect.stringMatching(/^fixture:every-kind-\d+:reported$/),
        sourceUrl: expect.stringMatching(/^https:\/\/www\.fec\.gov\//),
        reason: 'wrong_value',
        note: expect.stringContaining(marker()),
        status: 'open',
        resolution: null,
        createdAt: clock.now().toISOString(),
        decidedAt: null,
      },
    ]);
    expect(text).not.toContain(kind.civic.decidedRecordReportId);
  });

  it("a reply written by another user is in no one else's export", async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const exportId = await queuedExport(kind.user.id);

    expect((await runJob(accountExport, { exportId }, { clock })).outcome).toBe('completed');

    const text = (await exportedText(exportId)) ?? '';
    const file = ExportFileSchema.parse(JSON.parse(text));
    expect(file.repliesWritten.map((reply) => reply.body)).toEqual([kind.civic.replyBody]);
    expect(text).not.toContain(kind.civic.otherReplyBody);
  });

  it("it never holds the admin's id or note", async () => {
    const clock = new FakeClock();
    const user = await insertUser(getTestDb());
    const admin = await insertUser(getTestDb(), { role: 'admin' });
    const report = await insertRecordReport(getTestDb(), { reporterId: user.id });
    const decidedAt = new Date(clock.now().getTime() - HOUR_MS);
    await getTestDb().execute(
      sql`update record_reports
          set status = 'rejected', decided_at = ${decidedAt.toISOString()}::timestamptz,
              decided_by = ${admin.id}::uuid, decision_note = 'Fixture decision note'
          where id = ${report.id}::uuid`,
    );
    const exportId = await queuedExport(user.id);

    expect((await runJob(accountExport, { exportId }, { clock })).outcome).toBe('completed');

    const text = (await exportedText(exportId)) ?? '';
    const file = ExportFileSchema.parse(JSON.parse(text));
    expect(file.recordReportsFiled).toEqual([
      expect.objectContaining({
        status: 'rejected',
        resolution: null,
        decidedAt: decidedAt.toISOString(),
        note: report.note,
      }),
    ]);
    expect(Object.keys(file.recordReportsFiled[0] ?? {}).sort()).toEqual([
      'createdAt',
      'decidedAt',
      'note',
      'reason',
      'resolution',
      'sourceUrl',
      'status',
      'targetKey',
      'targetType',
    ]);
    expect(text).not.toContain(admin.id);
    expect(text).not.toContain('Fixture decision note');
    expect(text).not.toContain('decidedBy');
    expect(text).not.toContain('decisionNote');
  });

  it("a /support report is in no user's export", async () => {
    const clock = new FakeClock();
    const user = await insertUser(getTestDb());
    await insertRecordReport(getTestDb(), {
      reporterId: null,
      channel: 'support_form',
      note: 'Fixture support note',
    });
    const own = await insertRecordReport(getTestDb(), {
      reporterId: user.id,
      targetKey: 'fec:2026:C99999801:C99999902:direct',
    });
    const exportId = await queuedExport(user.id);

    expect((await runJob(accountExport, { exportId }, { clock })).outcome).toBe('completed');

    const text = (await exportedText(exportId)) ?? '';
    const file = ExportFileSchema.parse(JSON.parse(text));
    expect(file.recordReportsFiled.map((entry) => entry.targetKey)).toEqual([own.targetKey]);
    expect(text).not.toContain('Fixture support note');
  });

  it('holds the declarations and the resolved settings', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const exportId = await queuedExport(kind.user.id);

    await runJob(accountExport, { exportId }, { clock });

    const text = (await exportedText(exportId)) ?? '';
    const file = ExportFileSchema.parse(JSON.parse(text));
    expect(file.declarations.map((entry) => entry.id).sort()).toEqual(
      [kind.run.privateDeclarationId, kind.run.publicDeclarationId].sort(),
    );
    expect(file.declarations.find((entry) => entry.id === kind.run.privateDeclarationId)).toEqual(
      expect.objectContaining({ isPublic: false, ballotLine: 'independent' }),
    );
    expect(text).not.toContain(kind.run.otherDeclarationId);
    expect(file.account.notificationSettings.items).toHaveLength(21);
  });

  it('raises the export notice once', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const exportId = await queuedExport(kind.user.id);

    await runJob(accountExport, { exportId }, { clock });
    const notice = {
      event: 'account_notice',
      userId: kind.user.id,
      kind: 'export_ready',
      subjectType: 'export',
      subjectId: exportId,
    };
    expect((await peekQueue('notify.event')).map((job) => job.data)).toEqual([notice]);

    clock.advance(HOUR_MS);
    await runJob(accountExport, { exportId }, { clock });
    expect((await peekQueue('notify.event')).map((job) => job.data)).toEqual([notice]);

    // An export that ends failed raises none.
    const media = await getTestBucket('media');
    const failing = await queuedExport(kind.user.id);
    const result = await runJob(
      accountExport,
      { exportId: failing },
      { clock, media: { client: media.client, bucket: `${media.bucket}_gone` }, retryCount: 2 },
    );
    expect(result.outcome).toBe('failed');
    expect((await exportRow(failing))?.status).toBe('failed');
    expect((await peekQueue('notify.event')).map((job) => job.data)).toEqual([notice]);
  });

  it('marks the export ready for a day', async () => {
    const clock = new FakeClock('2027-03-05T23:30:00.000Z');
    const kind = await scenario(new FakeClock());
    const exportId = await queuedExport(kind.user.id);

    await runJob(accountExport, { exportId }, { clock });

    const row = await exportRow(exportId);
    const key = row?.objectKey ?? '';
    expect(row?.status).toBe('ready');
    expect(exportIdOfKey(key)).toBe(exportId);
    expect(key.startsWith(exportUserPrefix(kind.user.id))).toBe(true);
    expect(row?.readyAt?.toISOString()).toBe('2027-03-05T23:30:00.000Z');
    expect(row?.expiresAt?.getTime()).toBe(clock.now().getTime() + 24 * HOUR_MS);
    expect(EXPORT_FILE_TTL_MS).toBe(24 * HOUR_MS);
    const media = await getTestBucket('media');
    const head = await media.client.send(new HeadObjectCommand({ Bucket: media.bucket, Key: key }));
    expect(head.ContentType).toBe('application/json');
    expect(head.CacheControl).toBe('private, no-store');
    expect(head.ContentDisposition).toBe(
      `attachment; filename="${BRAND.slug}-export-2027-03-05.json"`,
    );
  });

  it('is idempotent', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const exportId = await queuedExport(kind.user.id);
    await runJob(accountExport, { exportId }, { clock });
    const rowBefore = await exportRow(exportId);
    const key = rowBefore?.objectKey ?? '';
    const textBefore = await objectText(key);

    clock.advance(HOUR_MS);
    const second = await runJob(accountExport, { exportId }, { clock });

    expect(second.outcome).toBe('completed');
    expect(await exportRow(exportId)).toEqual(rowBefore);
    expect(await objectText(key)).toBe(textBefore);
    expect(lines('account.exported')).toHaveLength(1);
  });

  it('fails the export of an account being deleted', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const exportId = await queuedExport(kind.user.id);
    await getTestDb().transaction((tx) => markAccountDeleting(tx, kind.user.id, noJobs));

    const result = await runJob(accountExport, { exportId }, { clock });

    expect(result.outcome).toBe('completed');
    expect((await exportRow(exportId))?.status).toBe('failed');
    expect(await filesOf(kind.user.id, exportId)).toEqual([]);
  });

  it('removes its file when the account starts being deleted during the upload', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const exportId = await queuedExport(kind.user.id);
    const media = await getTestBucket('media');
    // The deletion request arrives while the file is being uploaded; presigning reads the rest.
    const send = media.client.send.bind(media.client) as (c: unknown, o?: unknown) => unknown;
    const deleting = new Proxy(media.client, {
      get(target, property, receiver): unknown {
        if (property !== 'send') {
          return Reflect.get(target, property, receiver) as unknown;
        }
        return async (command: unknown, options?: unknown): Promise<unknown> => {
          if (command instanceof PutObjectCommand) {
            await getTestDb().transaction((tx) => markAccountDeleting(tx, kind.user.id, noJobs));
          }
          return send(command, options);
        };
      },
    });

    captureLogs().clear();

    const result = await runJob(
      accountExport,
      { exportId },
      { clock, media: { client: deleting, bucket: media.bucket } },
    );

    expect(result.outcome).toBe('completed');
    expect((await exportRow(exportId))?.status).toBe('failed');
    expect(await filesOf(kind.user.id, exportId)).toEqual([]);
    expect(lines('account.exported')).toHaveLength(0);
    // The file of an account being deleted leaves no trash copy (OPS-media-trash).
    expect(await listTestKeys('media', 'trash/')).toEqual([]);
    expect(lines('media.deleted').map((line) => line['reason'])).toEqual(['account_deletion']);
  });

  it('marks the row failed on the last attempt', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const media = await getTestBucket('media');
    // A bucket that does not exist. The local store creates a bucket on its first write, so the
    // name is one no bucket can have: the store refuses every write to it.
    const missing = { client: media.client, bucket: `${media.bucket}_gone` };

    const early = await queuedExport(kind.user.id);
    const first = await runJob(
      accountExport,
      { exportId: early },
      {
        clock,
        media: missing,
        retryCount: 0,
      },
    );
    expect(first.outcome).toBe('failed');
    expect((await exportRow(early))?.status).toBe('queued');

    const last = await queuedExport(kind.user.id);
    const final = await runJob(
      accountExport,
      { exportId: last },
      {
        clock,
        media: missing,
        retryCount: 2,
      },
    );
    expect(final.outcome).toBe('failed');
    expect((await exportRow(last))?.status).toBe('failed');
  });

  it('does nothing for a missing row', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const exportId = await queuedExport(kind.user.id);
    const before = await getTestDb().select().from(dataExports);

    const result = await runJob(accountExport, { exportId: newId() }, { clock });

    expect(result.outcome).toBe('completed');
    expect(await getTestDb().select().from(dataExports)).toEqual(before);
    expect((await exportRow(exportId))?.status).toBe('queued');
    expect(lines('account.exported')).toHaveLength(0);
  });

  it('holds the claims, the claimed person and the help offers made', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const [approved] = await getTestDb()
      .select()
      .from(claims)
      .where(eq(claims.id, kind.candidate.approvedClaimId));
    const [pending] = await getTestDb()
      .select()
      .from(claims)
      .where(eq(claims.id, kind.candidate.pendingClaimId));

    const { file } = await exportedFile(kind.user.id, clock);

    // A claim's website, sender address and code are the user's own (D-798).
    const exported = (row: typeof approved) => ({
      personId: row?.personId,
      evidence: row?.evidence,
      website: row?.website,
      senderEmail: row?.senderEmail,
      code: row?.code,
      status: row?.status,
      createdAt: row?.createdAt.toISOString(),
      decidedAt: row?.decidedAt === null ? null : row?.decidedAt.toISOString(),
    });
    expect(file.claims).toEqual(
      [approved, pending]
        .sort((a, b) => ((a?.id ?? '') < (b?.id ?? '') ? -1 : 1))
        .map((row) => exported(row)),
    );
    expect(file.claims.find((claim) => claim.status === 'approved')).toMatchObject({
      website: kind.candidate.ownerWebsite,
      code: approved?.code,
      senderEmail: approved?.senderEmail,
    });
    // Only the help offers the user made, by the candidate's handle.
    expect(file.helpOffersMade).toEqual([
      {
        candidateHandle: kind.candidate.helpedHandle,
        createdAt: expect.any(String) as string,
        withdrawnAt: null,
      },
    ]);
  });

  it('claimedPerson lists only the links the user set', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);

    const { file, text } = await exportedFile(kind.user.id, clock);

    expect(file.claimedPerson).toEqual({
      slug: kind.candidate.personSlug,
      website: kind.candidate.ownerWebsite,
      donateUrl: kind.candidate.ownerDonateUrl,
      // An admin set the Volunteer link.
      volunteerUrl: null,
    });
    expect(text).not.toContain(kind.candidate.adminVolunteerUrl);
    // The other user owns no person.
    expect((await exportedFile(kind.other.id, clock)).file.claimedPerson).toBeNull();
  });

  it("another user's claim evidence never appears", async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const theirs = await insertClaim(getTestDb(), {
      userId: kind.other.id,
      evidence: `Their evidence ${newId()}`,
      senderEmail: `their.${newId()}@campaign.example.test`,
    });

    const { text } = await exportedFile(kind.user.id, clock);

    expect(text).not.toContain(theirs.evidence ?? '');
    expect(text).not.toContain(theirs.senderEmail);
  });
});
