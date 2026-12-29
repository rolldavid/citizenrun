import {
  lockRoom,
  roomMembers,
  roomMessages,
  roomSanctions,
  rooms,
  suppressions,
  users,
} from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import { captureOsEvents, insertPerson, makeSuppression } from '@citizenrun/db/testing';
import {
  DISCUSSION_MESSAGES_PER_DAY_NEW_ACCOUNT,
  DiscussionDoorSchema,
  RoomAccessSchema,
  RoomViewSchema,
  newId,
} from '@citizenrun/shared';
import { and, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FIXTURE_SLUR } from '../../services/moderation/__fixtures__/keyword-lists.fixtures.ts';
import {
  ask,
  block,
  changesOf,
  discussionOf,
  errorOf,
  pageOf,
  pass,
  personOf,
  say,
  trySend,
  turn,
} from '../../services/rooms/testing/world.ts';
import type { Person } from '../../services/rooms/testing/world.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { queuedJobs } from '../../testing/jobs.ts';

vi.mock('../../services/moderation/keyword-lists/index.ts', async () => {
  const fixtures = await import('../../services/moderation/__fixtures__/keyword-lists.fixtures.ts');
  return { KEYWORD_LISTS: fixtures.FIXTURE_KEYWORD_LISTS };
});

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

let testApp: TestApp;
let [ann, ben, cam]: Person[] = [];

const db = () => testApp.deps.db;

beforeEach(async () => {
  testApp = await createTestApp();
  await turn(testApp, 'room_joins_open', true);
  await turn(testApp, 'room_sends_open', true);
  ann = await personOf(testApp);
  ben = await personOf(testApp);
  cam = await personOf(testApp);
});

function people(): [Person, Person, Person] {
  if (ann === undefined || ben === undefined || cam === undefined) {
    throw new Error('The people of the test are missing.');
  }
  return [ann, ben, cam];
}

const bodies = (messages: readonly { body: string | null }[]): (string | null)[] =>
  messages.map((message) => message.body);
const remove = async (by: Person, messageId: string) =>
  ask(testApp.request.delete(`/v1/room-messages/${messageId}`, { auth: by.auth }));
const roomRow = async (roomId: string) =>
  (await db().select().from(rooms).where(eq(rooms.id, roomId)))[0];
const memberRow = async (roomId: string, person: Person) =>
  (
    await db()
      .select()
      .from(roomMembers)
      .where(and(eq(roomMembers.roomId, roomId), eq(roomMembers.userId, person.id)))
  )[0];

describe('sending into a discussion', () => {
  it('stores one row in order, tells its author the key, and marks it read for them only', async () => {
    const [a, b] = people();
    const { roomId } = await discussionOf(testApp, [a, b]);
    const first = await say(testApp, a, roomId, 'Words of the first message');
    const second = await say(testApp, b, roomId, { body: 'An answer', replyToId: first.id });

    expect(first).toMatchObject({ position: 1, own: true, status: 'sent', canRemove: true });
    expect(first.sendKey).not.toBeNull();
    const page = await pageOf(testApp, a, roomId);
    expect(page).toMatchObject({ hasBefore: false, hasAfter: false, pending: [], revision: 2 });
    expect(page.messages).toHaveLength(2);
    expect(page.messages[1]).toMatchObject({
      id: second.id,
      position: 2,
      sendKey: null,
      own: false,
      canRemove: false,
      author: { id: b.id, handle: b.handle },
      replyTo: {
        messageId: first.id,
        position: 1,
        author: { id: a.id },
        text: 'Words of the first message',
      },
    });
    expect((await memberRow(roomId, a))?.lastReadPosition).toBe(1);
    expect((await memberRow(roomId, b))?.lastReadPosition).toBe(2);
    expect(testApp.logs.map((line) => line.raw).join('\n')).not.toContain(
      'Words of the first message',
    );
  });

  it('is repeated safely: the same key with the same words is the same message', async () => {
    const [a] = people();
    const { roomId } = await discussionOf(testApp, [a]);
    const words = { body: 'Once', sendKey: newId() };
    const stored = await say(testApp, a, roomId, words);

    const again = await trySend(testApp, a, roomId, words);
    expect([again.status, again.json]).toEqual([200, stored]);
    expect(errorOf(await trySend(testApp, a, roomId, { ...words, body: 'Twice' }))).toEqual([
      409,
      'id_conflict',
    ]);
    // Also when sending is closed by now: it was stored.
    await turn(testApp, 'room_sends_open', false);
    expect((await trySend(testApp, a, roomId, words)).status).toBe(200);
    expect(await db().select().from(roomMessages)).toHaveLength(1);
  });

  it('gives many at once their own place each, without a hole', async () => {
    const [a, b] = people();
    const { roomId } = await discussionOf(testApp, [a, b]);
    const answers = await Promise.all(
      Array.from({ length: 12 }, async (_, n) =>
        trySend(testApp, n % 2 === 0 ? a : b, roomId, { body: `Message ${String(n)}` }),
      ),
    );
    expect(answers.map((answer) => answer.status)).toEqual(answers.map(() => 201));
    const { messages } = await pageOf(testApp, a, roomId);
    expect(messages.map((message) => message.position)).toEqual(messages.map((_, n) => n + 1));
    expect((await roomRow(roomId))?.lastMessageId).toBe(messages.at(-1)?.id);
  });

  it('is refused to everybody who is not in it, with one answer', async () => {
    const [a, b, c] = people();
    const { roomId } = await discussionOf(testApp, [a, b]);
    await ask(
      testApp.request.post(`/v1/rooms/${roomId}/leave`, { auth: b.auth, body: { epoch: 1 } }),
    );
    for (const person of [b, c]) {
      expect(errorOf(await trySend(testApp, person, roomId, { body: 'No' }))).toEqual([
        404,
        'not_found',
      ]);
      for (const path of ['messages', 'changes?after=0']) {
        const answer = await ask(
          testApp.request.get(`/v1/rooms/${roomId}/${path}`, { auth: person.auth }),
        );
        expect(errorOf(answer)).toEqual([404, 'not_found']);
      }
    }
    expect(errorOf(await trySend(testApp, a, newId(), { body: 'No' }))).toEqual([404, 'not_found']);
  });

  describe('that waits for the room', () => {
    /** Sends while `change` holds the room, and answers once it has been done. */
    async function sendBehind(
      from: Person,
      roomId: string,
      change: (tx: Tx) => Promise<unknown>,
    ): Promise<[number, string]> {
      const { sent } = await db().transaction(async (tx) => {
        await lockRoom(tx, roomId);
        const sending = trySend(testApp, from, roomId, { body: 'Too late' });
        await expect
          .poll(async () => {
            const [row] = await db().execute<{ waiters: number }>(
              sql`select count(*)::int as waiters from pg_stat_activity
                  where datname = current_database() and wait_event_type = 'Lock'`,
              'objects',
            );
            return row?.waiters;
          })
          .toBe(1);
        await change(tx);
        return { sent: sending };
      });
      const answer = errorOf(await sent);
      expect(await db().select().from(roomMessages)).toEqual([]);
      return answer;
    }

    it('is judged by the membership it finds then', async () => {
      const [a, b] = people();
      const { roomId } = await discussionOf(testApp, [a, b]);
      expect(
        await sendBehind(b, roomId, (tx) =>
          tx
            .update(roomMembers)
            .set({ status: 'removed', endedAt: testApp.deps.clock.now() })
            .where(eq(roomMembers.userId, b.id)),
        ),
      ).toEqual([404, 'not_found']);
      expect(
        await sendBehind(a, roomId, (tx) =>
          tx.insert(roomSanctions).values({
            id: newId(),
            roomId,
            userId: a.id,
            kind: 'read_only',
            reason: 'abuse',
            until: null,
          }),
        ),
      ).toEqual([403, 'room_restricted']);
    });

    it('is refused when sending was closed meanwhile', async () => {
      const [a] = people();
      const { roomId } = await discussionOf(testApp, [a]);
      expect(
        await sendBehind(a, roomId, (tx) =>
          tx.execute(sql`update app_flags set enabled = false where key = 'room_sends_open'`),
        ),
      ).toEqual([503, 'room_paused']);
    });

    it('is refused when the record has ended meanwhile, or the person was taken down', async () => {
      const [a] = people();
      const { roomId, officeId } = await discussionOf(testApp, [a]);
      expect(
        await sendBehind(a, roomId, (tx) =>
          tx.execute(sql`update offices set retired_at = now() where id = ${officeId}::uuid`),
        ),
      ).toEqual([403, 'room_read_only']);

      const person = await insertPerson(db());
      const joined = await ask(
        testApp.request.post(`/v1/discussions/person/${person.id}/join`, { auth: a.auth }),
      );
      const about = DiscussionDoorSchema.parse(joined.json).roomId ?? '';
      expect(
        await sendBehind(a, about, (tx) =>
          tx.insert(suppressions).values(makeSuppression({ targetKey: person.sourceKey })),
        ),
      ).toEqual([404, 'not_found']);
    });
  });

  it('is refused under an older membership', async () => {
    const [a] = people();
    const { roomId } = await discussionOf(testApp, [a]);
    expect(errorOf(await trySend(testApp, a, roomId, { body: 'No', epoch: 2 }))).toEqual([
      409,
      'membership_changed',
    ]);
  });

  it('says why nothing can be written, and the room says the same', async () => {
    const [a] = people();
    const { roomId } = await discussionOf(testApp, [a]);
    const sendOf = async () => {
      const answer = await ask(testApp.request.get(`/v1/rooms/${roomId}`, { auth: a.auth }));
      const access = RoomAccessSchema.parse(answer.json);
      return access.access === 'member' ? access.room.send : null;
    };
    const refusal = async () => errorOf(await trySend(testApp, a, roomId, { body: 'No' }));

    expect(await sendOf()).toEqual({
      can: true,
      attachments: ['photo'],
      links: true,
      slowModeSeconds: 0,
      nextAt: null,
    });

    await turn(testApp, 'room_sends_open', false);
    expect(await refusal()).toEqual([503, 'room_paused']);
    expect(await sendOf()).toEqual({ can: false, reason: 'paused', until: null });
    await turn(testApp, 'room_sends_open', true);

    await db().update(rooms).set({ state: 'read_only' }).where(eq(rooms.id, roomId));
    expect(await refusal()).toEqual([403, 'room_read_only']);
    expect(await sendOf()).toEqual({ can: false, reason: 'read_only', until: null });

    await db().update(rooms).set({ state: 'open' }).where(eq(rooms.id, roomId));
    const until = new Date(testApp.deps.clock.now().getTime() + DAY_MS);
    await db()
      .insert(roomSanctions)
      .values({ id: newId(), roomId, userId: a.id, kind: 'read_only', reason: 'abuse', until });
    expect(await refusal()).toEqual([403, 'room_restricted']);
    expect(await sendOf()).toEqual({
      can: false,
      reason: 'restricted',
      until: until.toISOString(),
    });
    pass(testApp, DAY_MS);
    expect((await trySend(testApp, a, roomId, { body: 'Yes' })).status).toBe(201);
  });

  it('keeps the pause between two messages of a person when the room has one', async () => {
    const [a, b] = people();
    const { roomId } = await discussionOf(testApp, [a, b]);
    await db().update(rooms).set({ slowModeSeconds: 60 }).where(eq(rooms.id, roomId));
    await say(testApp, a, roomId, 'First');
    const refused = await trySend(testApp, a, roomId, { body: 'Too soon' });
    expect(errorOf(refused)).toEqual([429, 'slow_mode']);
    expect(Number(refused.headers.get('Retry-After'))).toBeGreaterThan(50);
    expect((await trySend(testApp, b, roomId, { body: 'Another person' })).status).toBe(201);
    pass(testApp, MINUTE_MS);
    expect((await trySend(testApp, a, roomId, { body: 'Later' })).status).toBe(201);
  });

  it('holds a new account to its number of messages and to no links', async () => {
    const fresh = await personOf(testApp, { ageMs: MINUTE_MS });
    const { roomId } = await discussionOf(testApp, [fresh]);
    expect(
      errorOf(await trySend(testApp, fresh, roomId, { body: 'See https://example.org/a' })),
    ).toEqual([422, 'account_too_new']);
    const now = testApp.deps.clock.now().toISOString();
    await db().execute(
      sql`insert into room_messages (id, room_id, sender_id, send_key, body, status, revision, created_at)
          select gen_random_uuid(), ${roomId}::uuid, ${fresh.id}::uuid, gen_random_uuid(), 'x', 'blocked', 0,
                 ${now}::timestamptz
          from generate_series(1, ${DISCUSSION_MESSAGES_PER_DAY_NEW_ACCOUNT})`,
    );
    expect(errorOf(await trySend(testApp, fresh, roomId, { body: 'One more' }))).toEqual([
      429,
      'daily_limit_reached',
    ]);
  });

  it('tells the one person it answers beside the room, and not for a held or an own message', async () => {
    const [a, b] = people();
    const { roomId } = await discussionOf(testApp, [a, b]);
    const asked = await say(testApp, a, roomId, 'Who is coming?');
    const capture = await captureOsEvents(db());
    try {
      await say(testApp, b, roomId, { body: 'I am', replyToId: asked.id });
      await say(testApp, b, roomId, { body: `You ${FIXTURE_SLUR}`, replyToId: asked.id });
      await say(testApp, a, roomId, { body: 'Good', replyToId: asked.id });
      await say(testApp, b, roomId, 'To all');
      await capture.flush();
      const told = capture.events.filter(({ t }) => t === 'room' || t === 'room_reply');
      expect(told.filter(({ t }) => t === 'room')).toHaveLength(4);
      expect(told.filter(({ t }) => t === 'room_reply')).toEqual([
        { u: a.id, t: 'room_reply', r: roomId, v: 2 },
      ]);
    } finally {
      await capture.stop();
    }
  });

  it('takes no reply to what is not there, and only public records', async () => {
    const [a] = people();
    const { roomId, officeId } = await discussionOf(testApp, [a]);
    const elsewhere = await discussionOf(testApp, [a]);
    const other = await say(testApp, a, elsewhere.roomId, 'In another room');

    for (const replyToId of [newId(), other.id]) {
      expect(errorOf(await trySend(testApp, a, roomId, { body: 'Re', replyToId }))).toEqual([
        400,
        'invalid_request',
      ]);
    }
    expect(errorOf(await trySend(testApp, a, roomId, {}))).toEqual([400, 'invalid_request']);
    expect(
      errorOf(await trySend(testApp, a, roomId, { shared: { type: 'office', id: newId() } })),
    ).toEqual([422, 'shared_item_unavailable']);
    const shared = await say(testApp, a, roomId, { shared: { type: 'office', id: officeId } });
    expect(shared).toMatchObject({ body: null, shared: { type: 'office' } });
  });

  it('holds what hits a word list: its author sees that, nobody else sees anything', async () => {
    const [a, b] = people();
    const { roomId } = await discussionOf(testApp, [a, b]);
    const before = await say(testApp, b, roomId, 'Before');
    const held = await say(testApp, a, roomId, `A ${FIXTURE_SLUR} here`);
    expect(held).toMatchObject({ status: 'held', position: 2 });

    expect((await pageOf(testApp, a, roomId)).messages.at(-1)).toMatchObject({ id: held.id });
    expect((await pageOf(testApp, b, roomId)).messages.map(({ id }) => id)).toEqual([before.id]);
    expect(await changesOf(testApp, b, roomId, 1)).toMatchObject({ changed: [], removedIds: [] });
    expect((await roomRow(roomId))?.lastMessageId).toBe(before.id);
  });
});

describe('reading a room', () => {
  it('pages both ways and around a place, with stable edges', async () => {
    const [a, b] = people();
    const { roomId } = await discussionOf(testApp, [a, b]);
    for (let n = 1; n <= 7; n += 1) {
      await say(testApp, a, roomId, `m${String(n)}`);
    }
    const newest = await pageOf(testApp, b, roomId, '?limit=3');
    expect(bodies(newest.messages)).toEqual(['m5', 'm6', 'm7']);
    expect(newest).toMatchObject({ hasBefore: true, hasAfter: false, before: 5, after: null });
    const older = await pageOf(testApp, b, roomId, '?limit=3&before=5');
    expect(bodies(older.messages)).toEqual(['m2', 'm3', 'm4']);
    expect(older).toMatchObject({ hasBefore: true, hasAfter: true });
    const newer = await pageOf(testApp, b, roomId, '?limit=3&after=4');
    expect(bodies(newer.messages)).toEqual(['m5', 'm6', 'm7']);
    expect(newer.hasAfter).toBe(false);
    const around = await pageOf(testApp, b, roomId, '?limit=4&around=4');
    expect(bodies(around.messages)).toEqual(['m3', 'm4', 'm5', 'm6']);
    const both = await ask(
      testApp.request.get(`/v1/rooms/${roomId}/messages?before=5&after=1`, { auth: b.auth }),
    );
    expect(errorOf(both)).toEqual([400, 'invalid_request']);
  });

  it('gives a discussion’s whole history to a new member, and an ended one nothing', async () => {
    const [a, b] = people();
    const { roomId, officeId } = await discussionOf(testApp, [a]);
    await say(testApp, a, roomId, 'Before they came');
    await ask(testApp.request.post(`/v1/discussions/office/${officeId}/join`, { auth: b.auth }));
    expect(bodies((await pageOf(testApp, b, roomId)).messages)).toEqual(['Before they came']);
    await db().execute(sql`update offices set retired_at = now() where id = ${officeId}::uuid`);
    // The record is gone from public view: its members keep what they read and write no more.
    expect(bodies((await pageOf(testApp, b, roomId)).messages)).toEqual(['Before they came']);
    expect(errorOf(await trySend(testApp, b, roomId, { body: 'Late' }))).toEqual([
      403,
      'room_read_only',
    ]);
  });

  it('leaves out who is blocked either way, also in answers, and brings them back', async () => {
    const [a, b, c] = people();
    const { roomId } = await discussionOf(testApp, [a, b, c]);
    const first = await say(testApp, a, roomId, 'From the blocked one');
    await say(testApp, c, roomId, { body: 'An answer', replyToId: first.id });
    await block(testApp, b, a);

    for (const [reader, other] of [
      [b, a],
      [a, b],
    ] as const) {
      const { messages } = await pageOf(testApp, reader, roomId);
      expect(messages.some((message) => message.author?.id === other.id)).toBe(false);
    }
    const [answer] = (await pageOf(testApp, b, roomId)).messages;
    expect(answer?.replyTo).toEqual({
      messageId: first.id,
      attachment: null,
      position: null,
      author: null,
      text: null,
    });
    expect((await pageOf(testApp, c, roomId)).messages).toHaveLength(2);

    await ask(testApp.request.delete(`/v1/users/${a.id}/block`, { auth: b.auth }));
    expect((await pageOf(testApp, b, roomId)).messages).toHaveLength(2);
  });

  it('leaves out a suspended account while it is suspended', async () => {
    const [a, b] = people();
    const { roomId } = await discussionOf(testApp, [a, b]);
    await say(testApp, a, roomId, 'Soon hidden');
    await db()
      .update(users)
      .set({ status: 'suspended', suspendedAt: testApp.deps.clock.now() })
      .where(eq(users.id, a.id));
    expect((await pageOf(testApp, b, roomId)).messages).toEqual([]);
    await db().update(users).set({ status: 'active', suspendedAt: null }).where(eq(users.id, a.id));
    expect((await pageOf(testApp, b, roomId)).messages).toHaveLength(1);
  });
});

describe('catching up', () => {
  it('names what is new, what changed and what is gone, and nothing never seen', async () => {
    const [a, b] = people();
    const { roomId } = await discussionOf(testApp, [a, b]);
    const first = await say(testApp, a, roomId, 'First');
    const { revision } = await pageOf(testApp, b, roomId);
    const second = await say(testApp, a, roomId, 'Second');
    await remove(a, first.id);

    const changes = await changesOf(testApp, b, roomId, revision);
    expect(changes).toMatchObject({ removedIds: [], more: false, reset: false, revision: 3 });
    expect(changes.changed.map(({ id, status }) => [id, status])).toEqual([
      [second.id, 'sent'],
      [first.id, 'removed'],
    ]);
    expect(changes.changed[1]).toMatchObject({ body: null, author: null });
    expect(await changesOf(testApp, b, roomId, 3)).toMatchObject({ changed: [], revision: 3 });

    // Taken out of sight after it was read: named. Written and taken away in between: not a word.
    await say(testApp, a, roomId, 'Third');
    await db().execute(
      sql`with r as (update rooms set revision = revision + 1 where id = ${roomId}::uuid returning revision)
          update room_messages set status = 'held', revision = (select revision from r)
          where body in ('Second', 'Third')`,
    );
    expect(await changesOf(testApp, b, roomId, 3)).toMatchObject({
      changed: [],
      removedIds: [second.id],
    });
  });

  it('goes on in steps, and asks for a new start when too much or the membership changed', async () => {
    const [a, b] = people();
    const { roomId } = await discussionOf(testApp, [a, b]);
    for (let n = 1; n <= 5; n += 1) {
      await say(testApp, a, roomId, `m${String(n)}`);
    }
    const step = await changesOf(testApp, b, roomId, 0, '&limit=2');
    expect(step).toMatchObject({ more: true, revision: 2 });
    const rest = await changesOf(testApp, b, roomId, step.revision, '&limit=100');
    expect(bodies(rest.changed)).toEqual(['m3', 'm4', 'm5']);

    const reset = { changed: [], removedIds: [], more: false, reset: true };
    expect(await changesOf(testApp, b, roomId, 5, '&epoch=2')).toMatchObject(reset);
    expect(await changesOf(testApp, b, roomId, 99)).toMatchObject(reset);
    await db().update(rooms).set({ resetRevision: 4 }).where(eq(rooms.id, roomId));
    expect(await changesOf(testApp, b, roomId, 3)).toMatchObject(reset);
    expect((await changesOf(testApp, b, roomId, 4)).reset).toBe(false);
    await db().update(rooms).set({ revision: 700 }).where(eq(rooms.id, roomId));
    expect(await changesOf(testApp, b, roomId, 5)).toMatchObject({ ...reset, revision: 700 });
  });
});

describe('the read mark, the notices and removing', () => {
  it('moves the mark on and never back', async () => {
    const [a, b] = people();
    const { roomId } = await discussionOf(testApp, [a, b]);
    await say(testApp, a, roomId, 'One');
    await say(testApp, a, roomId, 'Two');
    const mark = async (position: number, epoch = 1) =>
      ask(
        testApp.request.post(`/v1/rooms/${roomId}/read`, {
          auth: b.auth,
          body: { epoch, position },
        }),
      );
    expect((await mark(1)).json).toEqual({ position: 1 });
    expect((await mark(99)).json).toEqual({ position: 2 });
    expect((await mark(1)).json).toEqual({ position: 2 });
    expect(errorOf(await mark(1, 2))).toEqual([409, 'membership_changed']);
  });

  it('turns the notices of a room off for the person alone', async () => {
    const [a, b] = people();
    const { roomId } = await discussionOf(testApp, [a, b]);
    const answer = await ask(
      testApp.request.patch(`/v1/rooms/${roomId}/me`, { auth: a.auth, body: { muted: true } }),
    );
    expect(RoomViewSchema.parse(answer.json).muted).toBe(true);
    expect((await memberRow(roomId, b))?.muted).toBe(false);
  });

  it('a message goes away by its author and by nobody else', async () => {
    const [a, b, c] = people();
    const { roomId } = await discussionOf(testApp, [a, b]);
    const kept = await say(testApp, a, roomId, 'Stays');
    const message = await say(testApp, a, roomId, 'Goes');
    expect(errorOf(await remove(b, message.id))).toEqual([404, 'not_found']);
    expect(errorOf(await remove(c, message.id))).toEqual([404, 'not_found']);
    expect((await remove(a, message.id)).status).toBe(204);
    expect((await remove(a, message.id)).status).toBe(204);
    expect((await pageOf(testApp, b, roomId)).messages.at(-1)).toMatchObject({
      status: 'removed',
      body: null,
      author: null,
      sendKey: null,
    });
    expect(await roomRow(roomId)).toMatchObject({ lastMessageId: kept.id, lastPosition: 1 });
  });
});

/** What the notifications were told of one kind, oldest first. */
async function told(event: string): Promise<unknown[]> {
  const jobs = await queuedJobs(db(), 'notify.event');
  return jobs.map((job) => job.data).filter((data) => (data as { event: string }).event === event);
}

describe('what a message tells the notifications', () => {
  it('an answer to another member, unless they muted the room or left it', async () => {
    const [a, b] = people();
    const { roomId } = await discussionOf(testApp, [a, b]);
    const original = await say(testApp, a, roomId, 'A question');
    await say(testApp, a, roomId, { body: 'To myself', replyToId: original.id });
    expect(await told('room_reply')).toEqual([]);
    const answer = await say(testApp, b, roomId, { body: 'An answer', replyToId: original.id });
    const once = [{ event: 'room_reply', messageId: answer.id }];
    expect(await told('room_reply')).toEqual(once);
    // Held for a look: nobody sees it, so nobody is told.
    await say(testApp, b, roomId, { body: `A ${FIXTURE_SLUR}`, replyToId: original.id });
    expect(await told('room_reply')).toEqual(once);

    await ask(
      testApp.request.patch(`/v1/rooms/${roomId}/me`, { auth: a.auth, body: { muted: true } }),
    );
    await say(testApp, b, roomId, { body: 'Again', replyToId: original.id });
    await ask(
      testApp.request.patch(`/v1/rooms/${roomId}/me`, { auth: a.auth, body: { muted: false } }),
    );
    await ask(
      testApp.request.post(`/v1/rooms/${roomId}/leave`, { auth: a.auth, body: { epoch: 1 } }),
    );
    await say(testApp, b, roomId, { body: 'And again', replyToId: original.id });
    expect(await told('room_reply')).toEqual(once);
  });

  it('nothing of a change that did not happen', async () => {
    const [a, b] = people();
    const { roomId } = await discussionOf(testApp, [a, b]);
    const original = await say(testApp, a, roomId, 'A question');
    await turn(testApp, 'room_sends_open', false);
    const refused = await ask(
      testApp.request.post(`/v1/rooms/${roomId}/messages`, {
        auth: b.auth,
        body: { sendKey: original.id, epoch: 1, body: 'No', replyToId: original.id },
      }),
    );
    expect(refused.status).toBe(503);
    expect(await told('room_reply')).toEqual([]);
  });
});
