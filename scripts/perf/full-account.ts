// One made-up person who has used everything a lot: follows, chats, messages and files. The measurements
// of a member's first load, of a like and of an export all look at such an account. It is written straight
// into a database of this machine; nobody in it is real. Importing this file runs nothing.
import { createHash, randomBytes } from 'node:crypto';
import {
  createDb,
  insertAttachment,
  insertMessage,
  insertRoomMessage,
  markMessageDelivered,
  uploads,
} from '@citizenrun/db';
import type { createPool } from '@citizenrun/db';
import { DISCUSSION_MEMBER_LIMIT, LEGAL_VERSIONS, newId } from '@citizenrun/shared';

type Pool = ReturnType<typeof createPool>;

export type AccountSize = {
  /** Offices and people; where the database holds too few, made-up offices are added. */
  follows: number;
  /** One half between two people, the other half written by the account in discussions. */
  messages: number;
  /** Files sent with these messages. */
  files: number;
  /** One half with one other person, the other half discussions of offices. */
  chats: number;
};

export const FULL_ACCOUNT: AccountSize = {
  follows: 5_000,
  messages: 20_000,
  files: 200,
  chats: 200,
};

export type FilledAccount = { userId: string; token: string };

type Db = ReturnType<typeof createDb>;
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

const CHATS_AT_ONCE = 4;
const FILE = { contentType: 'application/pdf', sizeBytes: 200_000 };

/** What message number `n` of a chat says: 60 to 310 letters. */
const bodyOf = (n: number): string =>
  `Made-up message ${String(n)}.${' The council meets again on Tuesday.'.repeat(1 + (n % 8))}`;

/** The part of `total` that place `n` of `places` gets when it is shared out evenly. */
export const shareOf = (total: number, places: number, n: number): number =>
  Math.floor(total / places) + (n < total % places ? 1 : 0);

/** Fills one account named `name` (letters only) and signs it in; returns its id and its session. */
export async function fillAccount(
  pool: Pool,
  name: string,
  size: AccountSize,
): Promise<FilledAccount> {
  const [userId, jurisdictionId, districtId] = [newId(), newId(), newId()];
  const token = randomBytes(32).toString('base64url');
  await insertPeople(pool, { name, userId, token, others: Math.ceil(size.chats / 2) });
  await pool.query(
    `insert into jurisdictions (id, source_key, kind, state, name)
     values ($1, 'load:' || $2, 'county', 'ZZ', 'Made-up County')`,
    [jurisdictionId, name],
  );
  await pool.query(
    `insert into districts (id, source_key, jurisdiction_id, level, geometry_quality, name)
     values ($1, 'load:' || $2, $3, 'county', 'county_approx', 'Made-up District')`,
    [districtId, name, jurisdictionId],
  );
  await pool.query(
    `insert into offices (id, source_key, title, slug, placeholder, seats, office_type_id,
                          jurisdiction_id, district_id, state)
     select gen_random_uuid(), 'load:' || $2 || ':' || n, 'Made-up Office ' || n,
            'load-' || $2 || '-' || n, false, 1, (select id from office_types order by id limit 1),
            $3, $4, 'ZZ'
     from generate_series(1, $1::int - (select count(*)::int from offices)) n`,
    [size.follows, name, jurisdictionId, districtId],
  );
  // What was in the database before is followed last, so that the first page of a list shows it.
  await pool.query(
    `insert into follows (follower_id, target_type, target_id, created_at)
     select $1, type, id, now() - row_number() over (order by added, id) * interval '10 minutes'
     from (select 'office' as type, id, source_key like 'load:%' as added from offices
           where retired_at is null
           union all select 'person', id, false from people) every_one
     order by added, id limit $2`,
    [userId, size.follows],
  );
  await fillDiscussions(pool, userId, size);
  await fillConversations(pool, userId, { ...size, name });
  await pool.query(
    `update chat_attachments set state = 'ready' where object_key like 'chats/%/made-up.pdf'`,
  );
  await pool.query(
    `update app_flags set enabled = true
     where key in ('room_joins_open', 'room_sends_open', 'room_files_open')`,
  );
  await pool.query('vacuum analyze');
  return { userId, token };
}

async function insertPeople(
  pool: Pool,
  { name, userId, token, others }: { name: string; userId: string; token: string; others: number },
): Promise<void> {
  await pool.query(
    `insert into users (id, handle, name, email, age_method, age_checked_at, onboarding_step,
                        onboarded_at, created_at)
     select case when n = 0 then $1::uuid else gen_random_uuid() end, $2 || n, 'Made-up Person ' || n,
            $2 || n || '@example.test', 'none', now() - interval '60 days', 'done',
            now() - interval '60 days', now() - interval '60 days'
     from generate_series(0, $3::int) n`,
    [userId, name, others],
  );
  await pool.query(
    `insert into sessions (id, user_id, token_hash, platform, last_seen_at, expires_at)
     values ($1, $2, $3, 'web', now(), now() + interval '30 days')`,
    [newId(), userId, createHash('sha256').update(token).digest('hex')],
  );
  for (const kind of ['terms', 'content_policy', 'privacy_policy'] as const) {
    await pool.query(
      `insert into user_consents (id, user_id, kind, version, granted, platform)
       values ($1, $2, $3, $4, true, 'web')`,
      [newId(), userId, kind, LEGAL_VERSIONS[kind]],
    );
  }
}

/** Discussions of the offices followed last, in which the account wrote all there is. */
async function fillDiscussions(pool: Pool, userId: string, size: AccountSize): Promise<void> {
  const chats = Math.floor(size.chats / 2);
  const { rows } = await pool.query<{ id: string }>(
    `insert into rooms (id, kind, subject_kind, subject_id)
     select gen_random_uuid(), 'discussion', 'office', target_id
     from follows f where follower_id = $1 and target_type = 'office'
       and not exists (select 1 from rooms r where r.subject_id = f.target_id)
     order by f.created_at desc limit $2 returning id`,
    [userId, chats],
  );
  const rooms = rows.map(({ id }) => id);
  await pool.query(
    `insert into room_seats (room_id, member_limit, active_count) select unnest($1::uuid[]), $2, 1`,
    [rooms, DISCUSSION_MEMBER_LIMIT],
  );
  await pool.query(
    `insert into room_members (room_id, user_id, role, entry)
     select unnest($1::uuid[]), $2, 'member', 'follow'`,
    [rooms, userId],
  );
  const [messages, files] = [Math.floor(size.messages / 2), Math.floor(size.files / 2)];
  await inEachChat(pool, rooms, async (tx, roomId, n) => {
    const count = shareOf(messages, rooms.length, n);
    for (let at = 0; at < count; at += 1) {
      const id = newId();
      await insertRoomMessage(tx, {
        id,
        roomId,
        senderId: userId,
        epoch: 1,
        sendKey: newId(),
        body: bodyOf(at),
        replyToId: null,
        shared: null,
        status: 'sent',
        now: new Date(),
      });
      if (at >= count - shareOf(files, rooms.length, n)) {
        await attachFile(tx, userId, { roomMessageId: id });
      }
    }
  });
}

/** Writes each chat in a transaction of its own, a few at once. */
async function inEachChat(
  pool: Pool,
  chats: readonly string[],
  write: (tx: Tx, id: string, n: number) => Promise<void>,
): Promise<void> {
  const db = createDb(pool);
  const waiting = [...chats.entries()];
  const work = async (): Promise<void> => {
    for (let next = waiting.pop(); next !== undefined; next = waiting.pop()) {
      const [n, id] = next;
      await db.transaction((tx) => write(tx, id, n));
    }
  };
  await Promise.all(Array.from({ length: CHATS_AT_ONCE }, work));
}

/** A file on a message, still to be marked as checked; the object itself is not stored, and nothing measured here reads it. */
async function attachFile(
  tx: Tx,
  senderId: string,
  message: { roomMessageId: string } | { messageId: string },
): Promise<void> {
  const [id, uploadId] = [newId(), newId()];
  const object = `chats/${id}/made-up.pdf`;
  await tx.insert(uploads).values({
    id: uploadId,
    userId: senderId,
    key: `incoming/${uploadId}`,
    kind: 'file',
    purpose: 'chat',
    platform: 'web',
    contentType: FILE.contentType,
    maxBytes: FILE.sizeBytes,
    declaredBytes: FILE.sizeBytes,
    consumedAt: new Date(),
  });
  await insertAttachment(tx, {
    id,
    message,
    uploadId,
    kind: 'file',
    keys: { object, thumb: null, poster: null },
    name: 'Minutes.pdf',
    ...FILE,
    now: new Date(),
  });
}

/** Conversations with one other person each, in which both write in turn. */
async function fillConversations(
  pool: Pool,
  userId: string,
  { name, ...size }: AccountSize & { name: string },
): Promise<void> {
  const { rows } = await pool.query<{ id: string; other: string }>(
    `insert into conversations (id, user_a, user_b, status, requested_by)
     select gen_random_uuid(), least(id, $1::uuid), greatest(id, $1::uuid), 'active', $1
     from users where handle::text ~ ('^' || $2 || '[0-9]+$') and id <> $1
     returning id, case when user_a = $1 then user_b else user_a end as other`,
    [userId, name],
  );
  const conversations = rows.map(({ id }) => id);
  await pool.query(
    `insert into conversation_members (conversation_id, user_id)
     select id, unnest(array[user_a, user_b]) from conversations where id = any($1::uuid[])`,
    [conversations],
  );
  const [messages, files] = [Math.ceil(size.messages / 2), Math.ceil(size.files / 2)];
  await inEachChat(pool, conversations, async (tx, conversationId, n) => {
    const count = shareOf(messages, rows.length, n);
    for (let at = 0; at < count; at += 1) {
      const id = newId();
      const senderId = at % 2 === 0 ? userId : (rows[n]?.other ?? userId);
      const hasFile = at >= count - shareOf(files, rows.length, n);
      // A message with a file is stored as one that is being checked, and is delivered then.
      await insertMessage(tx, {
        id,
        conversationId,
        senderId,
        body: bodyOf(at),
        uploadId: null,
        mediaKey: hasFile ? `chats/${id}/made-up.pdf` : null,
        sharedType: null,
        sharedId: null,
        status: hasFile ? 'processing' : 'sent',
      });
      if (hasFile) {
        await attachFile(tx, senderId, { messageId: id });
        await markMessageDelivered(tx, id, null);
      }
    }
  });
}
