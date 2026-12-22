import { createLogger, startMode } from '@citizenrun/shared';
import type { DmPolicy } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../../client.ts';
import { createEnqueue } from '../../queue/enqueue.ts';
import {
  createTestBoss,
  getTestBucket,
  getTestDb,
  getTestObject,
  listTestKeys,
  resetStorage,
} from '../../testing/index.ts';
import { restorePowersAfterEach } from '../../testing/keep-powers.ts';
import { SEED_USER_IDS, seedId } from '../ids.ts';
import type { SeedUserKey } from '../ids.ts';
import { SEED_STEPS, runSeed } from '../index.ts';
import type { SeedStep } from '../index.ts';

// The sample bundle holds power_phrases, which write the kept powers table.
restorePowersAfterEach();

// TEST-seed-social: steps 000 to 070 on the committed sample. Every expectation is recomputed here
// from the seed's formulas, never read back from the step's own helpers. This is a test file, so message
// bodies are read raw.

const NOW = new Date('2027-03-05T12:00:30.000Z');
const ANCHOR = new Date('2027-03-05T12:00:00.000Z');
const SEED_TIMEOUT_MS = 300_000;
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const STEPS: readonly SeedStep[] = SEED_STEPS.filter((step) => step.name < '080');
const MESSAGE_TEMPLATE = /^Seed message (\d+)\.$/;
const NOTE_TEMPLATE = /^Seed repost note (\d+)\.$/;

function key(n: number): SeedUserKey {
  return String(n).padStart(2, '0') as SeedUserKey;
}

function user(n: number): string {
  return SEED_USER_IDS[key(n)];
}

const NUMBER_OF = new Map<string, number>(
  Array.from({ length: 49 }, (_, index): [string, number] => [user(index + 1), index + 1]),
);

function numberOf(id: string): number {
  const n = NUMBER_OF.get(id);
  if (n === undefined) {
    throw new Error('not a numbered seed user');
  }
  return n;
}

function authorOf(k: number): number {
  return ((k - 1) % 30) + 1;
}

function postId(k: number, anchor: Date = ANCHOR): string {
  return seedId('post', k, new Date(anchor.getTime() - k * HOUR_MS));
}

type ExpectedRepost = {
  ordinal: number;
  reposter: number;
  k: number;
  note: string | null;
  at: Date;
};

/** The 34 seed reposts, recomputed. */
function expectedReposts(anchor: Date = ANCHOR): ExpectedRepost[] {
  const out: ExpectedRepost[] = [];
  for (let r = 1; r <= 30; r += 1) {
    const reposter = ((3 * r) % 49) + 1;
    const k = authorOf(4 * r) === reposter ? 4 * r + 1 : 4 * r;
    out.push({
      ordinal: r,
      reposter,
      k,
      note: r % 3 === 0 ? `Seed repost note ${String(r)}.` : null,
      at: new Date(anchor.getTime() - r * 30 * MINUTE_MS),
    });
  }
  [2, 3, 4].forEach((reposter, index) => {
    out.push({
      ordinal: 31 + index,
      reposter,
      k: 8,
      note: null,
      at: new Date(anchor.getTime() - (index + 1) * 10 * MINUTE_MS),
    });
  });
  out.push({
    ordinal: 34,
    reposter: 5,
    k: 31,
    note: null,
    at: new Date(anchor.getTime() - 45 * MINUTE_MS),
  });
  return out;
}

type ExpectedConversation = {
  i: number;
  requester: number;
  recipient: number;
  status: 'active' | 'request' | 'declined';
  count: number;
};

const CONVERSATIONS: readonly ExpectedConversation[] = [
  { i: 1, requester: 1, recipient: 2, status: 'active', count: 12 },
  { i: 2, requester: 1, recipient: 3, status: 'active', count: 12 },
  { i: 3, requester: 1, recipient: 4, status: 'active', count: 12 },
  { i: 4, requester: 3, recipient: 2, status: 'active', count: 12 },
  { i: 5, requester: 6, recipient: 5, status: 'active', count: 12 },
  { i: 6, requester: 8, recipient: 7, status: 'active', count: 12 },
  { i: 7, requester: 9, recipient: 8, status: 'active', count: 12 },
  { i: 8, requester: 30, recipient: 20, status: 'request', count: 2 },
  { i: 9, requester: 40, recipient: 21, status: 'request', count: 3 },
  { i: 10, requester: 35, recipient: 22, status: 'declined', count: 1 },
];

function messageAt(c: ExpectedConversation, n: number, anchor: Date = ANCHOR): Date {
  if (c.status === 'declined') {
    return new Date(anchor.getTime() - 3 * DAY_MS);
  }
  return new Date(anchor.getTime() - c.i * 2 * HOUR_MS - (c.count - n) * 3 * MINUTE_MS);
}

function senderOf(c: ExpectedConversation, n: number): number {
  if (c.status !== 'active') {
    return c.requester;
  }
  return n % 2 === 1 ? c.recipient : c.requester;
}

function messageIdOf(c: ExpectedConversation, n: number, anchor: Date = ANCHOR): string {
  return seedId('message', c.i * 100 + n, messageAt(c, n, anchor));
}

function conversationIdOf(c: ExpectedConversation, anchor: Date = ANCHOR): string {
  return seedId('conversation', c.i, messageAt(c, 1, anchor));
}

function conversationNumbered(i: number): ExpectedConversation {
  const found = CONVERSATIONS.find((c) => c.i === i);
  if (found === undefined) {
    throw new Error('no such seed conversation');
  }
  return found;
}

async function seed(now: Date = NOW): Promise<void> {
  await runSeed(getTestDb(), {
    appEnv: 'local',
    allowStaging: false,
    now,
    media: await getTestBucket('media'),
    enqueue: createEnqueue(await createTestBoss()),
    log: createLogger({ service: 'api', level: 'error', sink: () => undefined }),
    steps: STEPS,
  });
}

async function rows<T extends Record<string, unknown>>(
  db: Db,
  query: ReturnType<typeof sql>,
): Promise<T[]> {
  return db.execute<T>(query, 'objects');
}

type RepostRow = {
  id: string;
  author_id: string;
  repost_of: string | null;
  shared_office_id: string | null;
  caption: string | null;
  status: string;
  ai_screen_status: string | null;
  created_at: string;
};

async function repostRows(db: Db): Promise<RepostRow[]> {
  return rows<RepostRow>(
    db,
    sql`select id::text as id, author_id::text as author_id, repost_of::text as repost_of,
               shared_office_id::text as shared_office_id, caption, status, ai_screen_status,
               created_at::text as created_at
        from posts where kind = 'repost' order by id`,
  );
}

type MessageRow = {
  id: string;
  conversation_id: string;
  sender_id: string;
  body: string | null;
  media_key: string | null;
  media: Record<string, unknown> | null;
  shared_type: string | null;
  shared_id: string | null;
  status: string;
  deleted_at: string | null;
  created_at: string;
};

async function messageRows(db: Db): Promise<MessageRow[]> {
  return rows<MessageRow>(
    db,
    sql`select id::text as id, conversation_id::text as conversation_id,
               sender_id::text as sender_id, body, media_key, media, shared_type,
               shared_id::text as shared_id, status, deleted_at::text as deleted_at,
               created_at::text as created_at
        from messages order by id`,
  );
}

function messageOf(found: readonly MessageRow[], i: number, n: number): MessageRow {
  const id = messageIdOf(conversationNumbered(i), n);
  const row = found.find((m) => m.id === id);
  if (row === undefined) {
    throw new Error(`seed message ${String(i)}:${String(n)} is missing`);
  }
  return row;
}

async function counts(db: Db): Promise<Record<string, number>> {
  const [found] = await rows<Record<string, number>>(
    db,
    sql`select (select count(*)::int from posts where kind = 'repost' and repost_of is not null) as reposts,
               (select count(*)::int from posts where shared_office_id is not null) as shares,
               (select count(*)::int from conversations) as conversations,
               (select count(*)::int from conversation_members) as members,
               (select count(*)::int from messages) as messages,
               (select count(*)::int from notifications where type = 'repost') as notifications,
               (select coalesce(sum(repost_count), 0)::int from posts) as repost_count,
               (select coalesce(sum(ranked_repost_count), 0)::int from posts) as ranked_repost_count`,
  );
  return found ?? {};
}

beforeEach(async () => {
  await resetStorage();
});

describe('seed step 070-reposts-conversations', () => {
  it('34 reposts and 10 office shares', { timeout: SEED_TIMEOUT_MS }, async () => {
    await seed();
    const db = getTestDb();
    const found = await repostRows(db);
    const reposts = found.filter((row) => row.repost_of !== null);
    const shares = found.filter((row) => row.shared_office_id !== null);
    expect(reposts).toHaveLength(34);
    expect(shares).toHaveLength(10);
    expect(found).toHaveLength(44);
    for (const want of expectedReposts()) {
      const row = reposts.find((r) => r.id === seedId('repost', want.ordinal, want.at));
      expect(row, `repost ${String(want.ordinal)}`).toBeDefined();
      expect(row?.author_id).toBe(user(want.reposter));
      expect(row?.repost_of).toBe(postId(want.k));
      expect(row?.caption ?? null).toBe(want.note);
      expect(row?.status).toBe('live');
      expect(new Date(row?.created_at ?? '')).toEqual(want.at);
      // A note by an account under 7 days old was screened, as step 050's new posts were.
      expect(row?.ai_screen_status ?? null).toBe(
        want.note !== null && want.reposter >= 45 ? 'ok' : null,
      );
    }
    expect(reposts.filter((row) => row.caption !== null)).toHaveLength(10);
    // r = 1: user 04 wrote post 4 and reposts post 5.
    expect(reposts.find((row) => row.author_id === user(4))?.repost_of).toBe(postId(5));
    // Users 01 to 10 share the office they bookmarked with the smallest slug.
    const bookmarked = await rows<{ user_id: string; office_id: string }>(
      db,
      sql`select distinct on (b.user_id) b.user_id::text as user_id, o.id::text as office_id
          from bookmarks b join offices o on o.id = b.office_id
          order by b.user_id, o.slug collate "C"`,
    );
    for (let nn = 1; nn <= 10; nn += 1) {
      const at = new Date(ANCHOR.getTime() - nn * 20 * MINUTE_MS);
      const share = shares.find((row) => row.id === seedId('share', nn, at));
      expect(share, `share ${String(nn)}`).toBeDefined();
      expect(share?.author_id).toBe(user(nn));
      expect(share?.repost_of).toBeNull();
      expect(share?.caption).toBeNull();
      expect(share?.status).toBe('live');
      expect(share?.shared_office_id).toBe(
        bookmarked.find((row) => row.user_id === user(nn))?.office_id,
      );
    }
  });

  it(
    'every repost points at a live post its reposter did not write',
    { timeout: SEED_TIMEOUT_MS },
    async () => {
      await seed();
      const found = await rows<{
        author_id: string;
        original_author: string;
        status: string;
        kind: string;
      }>(
        getTestDb(),
        sql`select r.author_id::text as author_id, o.author_id::text as original_author,
                   o.status, o.kind
            from posts r join posts o on o.id = r.repost_of
            where r.kind = 'repost'`,
      );
      expect(found).toHaveLength(34);
      for (const row of found) {
        expect(row.status).toBe('live');
        expect(row.kind).toBe('post');
        expect(row.author_id).not.toBe(row.original_author);
      }
    },
  );

  it('no repost or conversation joins the block pair', { timeout: SEED_TIMEOUT_MS }, async () => {
    await seed();
    const db = getTestDb();
    const pair = [user(10), user(11)];
    const [joined] = await rows<{ reposts: number; conversations: number }>(
      db,
      sql`select (select count(*)::int from posts r join posts o on o.id = r.repost_of
                  where r.author_id = any(${sql.param(pair)}::uuid[])
                    and o.author_id = any(${sql.param(pair)}::uuid[])) as reposts,
                 (select count(*)::int from conversations
                  where user_a = any(${sql.param(pair)}::uuid[])
                    and user_b = any(${sql.param(pair)}::uuid[])) as conversations`,
    );
    expect(joined).toEqual({ reposts: 0, conversations: 0 });
    // The block itself is still there.
    const [blocked] = await rows<{ n: number }>(
      db,
      sql`select count(*)::int as n from blocks
          where blocker_id = ${user(10)}::uuid and blocked_id = ${user(11)}::uuid`,
    );
    expect(blocked?.n).toBe(1);
  });

  it('post 8 holds the collapse case', { timeout: SEED_TIMEOUT_MS }, async () => {
    await seed();
    const found = await rows<{ author_id: string; created_at: string }>(
      getTestDb(),
      sql`select author_id::text as author_id, created_at::text as created_at from posts
          where repost_of = ${postId(8)}::uuid order by created_at desc`,
    );
    expect(found.map((row) => numberOf(row.author_id))).toEqual([2, 3, 4, 7]);
    expect(found.slice(0, 3).map((row) => new Date(row.created_at))).toEqual(
      [10, 20, 30].map((minutes) => new Date(ANCHOR.getTime() - minutes * MINUTE_MS)),
    );
    // seed_user_01 follows the three newest reposters.
    const [followed] = await rows<{ n: number }>(
      getTestDb(),
      sql`select count(*)::int as n from follows
          where follower_id = ${user(1)}::uuid and target_type = 'user'
            and target_id = any(${sql.param([user(2), user(3), user(4)])}::uuid[])`,
    );
    expect(followed?.n).toBe(3);
  });

  it('seed_user_05 reposted post 31', { timeout: SEED_TIMEOUT_MS }, async () => {
    await seed();
    const found = await rows<{ id: string; created_at: string; original_author: string }>(
      getTestDb(),
      sql`select r.id::text as id, r.created_at::text as created_at,
                 o.author_id::text as original_author
          from posts r join posts o on o.id = r.repost_of
          where r.author_id = ${user(5)}::uuid and r.repost_of = ${postId(31)}::uuid`,
    );
    const at = new Date(ANCHOR.getTime() - 45 * MINUTE_MS);
    expect(found).toEqual([
      { id: seedId('repost', 34, at), created_at: expect.any(String), original_author: user(1) },
    ]);
    expect(new Date(found[0]?.created_at ?? '')).toEqual(at);
  });

  it('repost counters equal the live reposts', { timeout: SEED_TIMEOUT_MS }, async () => {
    await seed();
    const found = await rows<{
      id: string;
      repost_count: number;
      ranked_repost_count: number;
      live: number;
      ranked: number;
    }>(
      getTestDb(),
      sql`select o.id::text as id, o.repost_count, o.ranked_repost_count,
                 count(r.id) filter (where r.status = 'live')::int as live,
                 count(r.id) filter (where r.status = 'live'
                   and r.created_at >= u.created_at + interval '7 days')::int as ranked
          from posts o
          left join posts r on r.repost_of = o.id
          left join users u on u.id = r.author_id
          where o.kind = 'post'
          group by o.id`,
    );
    expect(found.length).toBeGreaterThanOrEqual(125);
    for (const row of found) {
      expect(row.repost_count, row.id).toBe(row.live);
      expect(row.ranked_repost_count, row.id).toBe(row.ranked);
    }
    // The new accounts 46 and 49 repost without moving a ranked counter.
    const totals = found.reduce(
      (sum, row) => ({ live: sum.live + row.live, ranked: sum.ranked + row.ranked }),
      { live: 0, ranked: 0 },
    );
    expect(totals).toEqual({ live: 34, ranked: 32 });
  });

  it('ten conversations in the stated states', { timeout: SEED_TIMEOUT_MS }, async () => {
    await seed();
    const db = getTestDb();
    const found = await rows<{
      id: string;
      user_a: string;
      user_b: string;
      status: string;
      requested_by: string;
      declined_at: string | null;
      created_at: string;
      last_message_id: string | null;
      last_message_at: string | null;
    }>(
      db,
      sql`select id::text as id, user_a::text as user_a, user_b::text as user_b, status,
                 requested_by::text as requested_by, declined_at::text as declined_at,
                 created_at::text as created_at, last_message_id::text as last_message_id,
                 last_message_at::text as last_message_at
          from conversations`,
    );
    expect(found).toHaveLength(10);
    expect(found.filter((c) => c.status === 'active')).toHaveLength(7);
    expect(found.filter((c) => c.status === 'request')).toHaveLength(2);
    expect(found.filter((c) => c.status === 'declined')).toHaveLength(1);
    for (const want of CONVERSATIONS) {
      const label = `conversation ${String(want.i)}`;
      const row = found.find((c) => c.id === conversationIdOf(want));
      expect(row, label).toBeDefined();
      const pair = [user(want.requester), user(want.recipient)].sort();
      expect([row?.user_a, row?.user_b], label).toEqual(pair);
      expect(row?.status, label).toBe(want.status);
      expect(row?.requested_by, label).toBe(user(want.requester));
      expect(new Date(row?.created_at ?? ''), label).toEqual(messageAt(want, 1));
      expect(row?.declined_at === null ? null : new Date(row?.declined_at ?? ''), label).toEqual(
        want.status === 'declined' ? new Date(ANCHOR.getTime() - 2 * DAY_MS) : null,
      );
      // The newest message is the conversation's last.
      expect(row?.last_message_id, label).toBe(messageIdOf(want, want.count));
      expect(new Date(row?.last_message_at ?? ''), label).toEqual(messageAt(want, want.count));
    }
    const [members] = await rows<{ n: number }>(
      db,
      sql`select count(*)::int as n from conversation_members`,
    );
    expect(members?.n).toBe(20);
  });

  it('each conversation obeys the start rules', { timeout: SEED_TIMEOUT_MS }, async () => {
    await seed();
    const db = getTestDb();
    for (const want of CONVERSATIONS) {
      const [policy] = await rows<{ dm_policy: DmPolicy }>(
        db,
        sql`select dm_policy from users where id = ${user(want.recipient)}::uuid`,
      );
      const [follows] = await rows<{ n: number }>(
        db,
        sql`select count(*)::int as n from follows
            where follower_id = ${user(want.recipient)}::uuid and target_type = 'user'
              and target_id = ${user(want.requester)}::uuid`,
      );
      expect(policy, `conversation ${String(want.i)}`).toBeDefined();
      const mode = startMode(policy?.dm_policy ?? 'none', (follows?.n ?? 0) > 0);
      expect(mode, `conversation ${String(want.i)}`).toBe(
        want.status === 'active' ? 'active' : 'request',
      );
    }
  });

  it('90 messages with the template text', { timeout: SEED_TIMEOUT_MS }, async () => {
    await seed();
    const found = await messageRows(getTestDb());
    expect(found).toHaveLength(90);
    for (const want of CONVERSATIONS) {
      for (let n = 1; n <= want.count; n += 1) {
        const label = `message ${String(want.i)}:${String(n)}`;
        const row = messageOf(found, want.i, n);
        expect(row.conversation_id, label).toBe(conversationIdOf(want));
        expect(row.sender_id, label).toBe(user(senderOf(want, n)));
        expect(new Date(row.created_at), label).toEqual(messageAt(want, n));
        if (want.i === 1 && n === 6) {
          expect(row.body, label).toBeNull();
        } else {
          expect(row.body, label).toBe(`Seed message ${String(n)}.`);
          expect(row.body, label).toMatch(MESSAGE_TEMPLATE);
        }
      }
    }
    // In an active conversation message 12, the newest, is the requester's.
    for (const want of CONVERSATIONS.filter((c) => c.status === 'active')) {
      expect(messageOf(found, want.i, 12).sender_id).toBe(user(want.requester));
    }
  });

  it(
    'the photo, the two shared items, the removed message and the hidden request message are as stated',
    { timeout: SEED_TIMEOUT_MS },
    async () => {
      await seed();
      const db = getTestDb();
      const found = await messageRows(db);
      // 01 to 02, message 6: a delivered photo with its two objects.
      const photo = messageOf(found, 1, 6);
      const prefix = `messages/${conversationIdOf(conversationNumbered(1))}/${photo.id}/`;
      expect(photo.sender_id).toBe(user(1));
      expect(photo.status).toBe('sent');
      expect(photo.media_key).toBe(`${prefix}1080.jpg`);
      expect(photo.media).toEqual({
        thumb_key: `${prefix}320.jpg`,
        width: 1080,
        height: 1350,
        blurhash: expect.any(String),
        original_sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
        sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
        dhash: expect.stringMatching(/^-?[0-9]{1,19}$/),
      });
      expect(await getTestObject('media', `${prefix}1080.jpg`)).not.toBeNull();
      expect(await getTestObject('media', `${prefix}320.jpg`)).not.toBeNull();
      expect((await listTestKeys('media', 'messages/')).sort()).toEqual([
        `${prefix}1080.jpg`,
        `${prefix}320.jpg`,
      ]);
      // 01 to 03, message 4: shares post 1.
      const sharedPost = messageOf(found, 2, 4);
      expect(sharedPost).toMatchObject({
        sender_id: user(1),
        shared_type: 'post',
        shared_id: postId(1),
        status: 'sent',
        body: 'Seed message 4.',
      });
      // 03 to 02, message 2: shares the office user 03 follows with the smallest slug.
      const [office] = await rows<{ id: string }>(
        db,
        sql`select o.id::text as id from follows f join offices o on o.id = f.target_id
            where f.follower_id = ${user(3)}::uuid and f.target_type = 'office'
            order by o.slug collate "C" limit 1`,
      );
      expect(messageOf(found, 4, 2)).toMatchObject({
        sender_id: user(3),
        shared_type: 'office',
        shared_id: office?.id,
        status: 'sent',
        body: 'Seed message 2.',
      });
      // 06 to 05, message 9: removed a minute after it was sent, by user 05.
      const removed = messageOf(found, 5, 9);
      expect(removed.sender_id).toBe(user(5));
      expect(new Date(removed.deleted_at ?? '')).toEqual(
        new Date(new Date(removed.created_at).getTime() + MINUTE_MS),
      );
      expect(found.filter((m) => m.deleted_at !== null)).toHaveLength(1);
      // 40 to 21, message 3: a hidden request message; every other message is sent.
      expect(messageOf(found, 9, 3).status).toBe('hidden');
      expect(found.filter((m) => m.status !== 'sent').map((m) => m.id)).toEqual([
        messageIdOf(conversationNumbered(9), 3),
      ]);
      expect(found.filter((m) => m.shared_type !== null)).toHaveLength(2);
      expect(found.filter((m) => m.media_key !== null)).toHaveLength(1);
    },
  );

  it('read state and settings', { timeout: SEED_TIMEOUT_MS }, async () => {
    await seed();
    const db = getTestDb();
    const members = await rows<{
      conversation_id: string;
      user_id: string;
      last_read_id: string | null;
      muted: boolean;
    }>(
      db,
      sql`select conversation_id::text as conversation_id, user_id::text as user_id,
                 last_read_id::text as last_read_id, muted
          from conversation_members`,
    );
    const memberOf = (i: number, n: number) =>
      members.find(
        (m) =>
          m.conversation_id === conversationIdOf(conversationNumbered(i)) && m.user_id === user(n),
      );
    for (const want of CONVERSATIONS) {
      const last = messageIdOf(want, want.count);
      const requester = memberOf(want.i, want.requester);
      const recipient = memberOf(want.i, want.recipient);
      expect(requester?.last_read_id, `conversation ${String(want.i)}`).toBe(last);
      const recipientMarker =
        want.status === 'request' ? null : want.i === 1 ? messageIdOf(want, 10) : last;
      expect(recipient?.last_read_id, `conversation ${String(want.i)}`).toBe(recipientMarker);
    }
    // User 02 has read all but the last 2 of 01 to 02; user 05 muted 06 to 05, and nobody else.
    expect(memberOf(1, 2)?.last_read_id).toBe(messageIdOf(conversationNumbered(1), 10));
    expect(members.filter((m) => m.muted).map((m) => [m.conversation_id, m.user_id])).toEqual([
      [conversationIdOf(conversationNumbered(5)), user(5)],
    ]);
    const policies = await rows<{ handle: string; dm_policy: string }>(
      db,
      sql`select handle::text as handle, dm_policy from users order by handle`,
    );
    expect(policies).toHaveLength(50);
    for (const row of policies) {
      const want =
        row.handle === 'seed_user_47'
          ? 'none'
          : row.handle === 'seed_user_48'
            ? 'following'
            : 'everyone';
      expect(row.dm_policy, row.handle).toBe(want);
    }
  });

  it('seed_user_01 holds the repost notification', { timeout: SEED_TIMEOUT_MS }, async () => {
    await seed();
    const found = await rows<Record<string, unknown>>(
      getTestDb(),
      sql`select id::text as id, user_id::text as user_id, actor_id::text as actor_id, target,
                 group_key, dedupe_key, pinned, read_at, created_at::text as created_at
          from notifications where type = 'repost'`,
    );
    const at = new Date(ANCHOR.getTime() - 45 * MINUTE_MS);
    const repostId = seedId('repost', 34, at);
    expect(found).toEqual([
      {
        id: seedId('notification_repost', 1, at),
        user_id: user(1),
        actor_id: user(5),
        target: { type: 'post', id: postId(31), repost_id: repostId },
        group_key: `repost:${postId(31)}`,
        dedupe_key: `repost:${postId(31)}:${user(5)}:${at.toISOString().slice(0, 10)}`,
        pinned: false,
        read_at: null,
        created_at: expect.any(String),
      },
    ]);
    expect(new Date(String(found[0]?.created_at))).toEqual(at);
  });

  it(
    'running the seed twice with two anchors leaves one copy of each row',
    { timeout: SEED_TIMEOUT_MS },
    async () => {
      const db = getTestDb();
      await seed();
      const first = await counts(db);
      const firstKeys = (await listTestKeys('media', 'messages/')).length;
      expect(first).toEqual({
        reposts: 34,
        shares: 10,
        conversations: 10,
        members: 20,
        messages: 90,
        notifications: 1,
        repost_count: 34,
        ranked_repost_count: 32,
      });
      expect(firstKeys).toBe(2);
      const later = new Date(NOW.getTime() + 90 * MINUTE_MS);
      const secondAnchor = new Date(ANCHOR.getTime() + 90 * MINUTE_MS);
      await seed(later);
      expect(await counts(db)).toEqual(first);
      // Every row is dated from the second anchor, and the objects follow the new photo's row.
      const reposts = await repostRows(db);
      for (const want of expectedReposts(secondAnchor)) {
        expect(
          reposts.some((row) => row.id === seedId('repost', want.ordinal, want.at)),
          `repost ${String(want.ordinal)}`,
        ).toBe(true);
      }
      const messages = await messageRows(db);
      for (const want of CONVERSATIONS) {
        for (let n = 1; n <= want.count; n += 1) {
          expect(messages.some((m) => m.id === messageIdOf(want, n, secondAnchor))).toBe(true);
        }
      }
      const photo = messages.find((m) => m.media_key !== null);
      const thumb = photo?.media?.['thumb_key'];
      expect(typeof thumb).toBe('string');
      const keys = (await listTestKeys('media', 'messages/')).sort();
      expect(keys).toEqual([photo?.media_key ?? '', typeof thumb === 'string' ? thumb : ''].sort());
      // Every repost note and message body is one of the templates.
      for (const row of reposts.filter((r) => r.caption !== null)) {
        expect(row.caption).toMatch(NOTE_TEMPLATE);
      }
      for (const row of messages.filter((m) => m.body !== null)) {
        expect(row.body).toMatch(MESSAGE_TEMPLATE);
      }
    },
  );
});
