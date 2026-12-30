import {
  moderationFlags,
  readRoomReportContext,
  reports,
  roomMessages,
  rooms,
} from '@citizenrun/db';
import { LIMITS, newId } from '@citizenrun/shared';
import type { ReportReason } from '@citizenrun/shared';
import { and, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FIXTURE_SLUR } from '../../services/moderation/__fixtures__/keyword-lists.fixtures.ts';
import { groupWith } from '../../services/rooms/testing/groups.ts';
import {
  ask,
  block,
  changesOf,
  discussionOf,
  errorOf,
  followPerson,
  pageOf,
  personOf,
  say,
  turn,
} from '../../services/rooms/testing/world.ts';
import type { Answer, Person } from '../../services/rooms/testing/world.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { queuedJobs } from '../../testing/jobs.ts';

vi.mock('../../services/moderation/keyword-lists/index.ts', async () => {
  const fixtures = await import('../../services/moderation/__fixtures__/keyword-lists.fixtures.ts');
  return { KEYWORD_LISTS: fixtures.FIXTURE_KEYWORD_LISTS };
});

const CANARY = 'canary-words-of-a-message';

let testApp: TestApp;

const db = () => testApp.deps.db;

beforeEach(async () => {
  testApp = await createTestApp();
  await turn(testApp, 'room_joins_open', true);
  await turn(testApp, 'room_sends_open', true);
});

/** `count` people with accounts old enough for their reports to count. */
async function peopleOf(count: number): Promise<Person[]> {
  const people: Person[] = [];
  for (let index = 0; index < count; index += 1) {
    people.push(await personOf(testApp));
  }
  return people;
}

function report(
  by: Person,
  target: { targetType: 'room_message' | 'room'; targetId: string },
  input: { reason?: ReportReason; ip?: string; note?: string } = {},
): Promise<Answer> {
  const { reason = 'harassment', ip = '203.0.113.7', note } = input;
  return ask(
    testApp.request.post('/v1/reports', {
      auth: by.auth,
      ip,
      body: { ...target, reason, ...(note === undefined ? {} : { note }) },
    }),
  );
}

const reportMessage = (by: Person, targetId: string, input = {}): Promise<Answer> =>
  report(by, { targetType: 'room_message', targetId }, input);

const idOf = (answer: Answer): string => (answer.json as { id: string }).id;
const flagsOf = (messageId: string) =>
  db()
    .select()
    .from(moderationFlags)
    .where(
      and(eq(moderationFlags.targetType, 'room_message'), eq(moderationFlags.targetId, messageId)),
    );
const messageRow = async (id: string) =>
  (await db().select().from(roomMessages).where(eq(roomMessages.id, id)))[0];
const roomRow = async (id: string) => (await db().select().from(rooms).where(eq(rooms.id, id)))[0];

describe('a report on a message of a room', () => {
  it('copies ten messages before and ten after it, and tells its author nothing', async () => {
    const [author, reporter] = (await peopleOf(2)) as [Person, Person];
    const { roomId } = await discussionOf(testApp, [author, reporter]);
    const ids: string[] = [];
    for (let index = 0; index < 25; index += 1) {
      ids.push((await say(testApp, author, roomId, `${CANARY} ${String(index)}`)).id);
    }
    // Two of them were taken back since; their text is still there for the review.
    await ask(testApp.request.delete(`/v1/room-messages/${ids[9] ?? ''}`, { auth: author.auth }));
    const before = await roomRow(roomId);

    const answer = await reportMessage(reporter, ids[12] ?? '', { note: 'Look at this' });
    expect(answer.status).toBe(201);
    const context = await readRoomReportContext(db(), idOf(answer));
    expect(context?.reported_message_id).toBe(ids[12]);
    expect(context?.room_id).toBe(roomId);
    expect(context?.messages.map((message) => message.id)).toEqual(ids.slice(2, 23));
    expect(context?.messages[7]).toMatchObject({ removed_by: 'author', body: `${CANARY} 9` });
    // One report changes nothing anybody in the room can see, its author least of all.
    expect(await roomRow(roomId)).toEqual(before);
    expect(await queuedJobs(db(), 'notify.event')).toHaveLength(0);
    // The same person again gets the first one.
    const again = await reportMessage(reporter, ids[12] ?? '');
    expect([again.status, idOf(again)]).toEqual([200, idOf(answer)]);
    expect(testApp.logs.map((line) => line.raw).join('\n')).not.toMatch(
      new RegExp(`${CANARY}|Look at this`),
    );
  });

  it('is open to members alone, and to nobody for their own message', async () => {
    const [author, reader, stranger] = (await peopleOf(3)) as [Person, Person, Person];
    const { roomId } = await discussionOf(testApp, [author, reader]);
    const message = await say(testApp, author, roomId, 'Words');

    expect(errorOf(await reportMessage(author, message.id))).toEqual([422, 'cannot_report_self']);
    expect(errorOf(await reportMessage(stranger, message.id))).toEqual([404, 'not_found']);
    expect(errorOf(await reportMessage(stranger, roomId))).toEqual([404, 'not_found']);
    expect(errorOf(await report(stranger, { targetType: 'room', targetId: roomId }))).toEqual([
      404,
      'not_found',
    ]);
    // Blocking first and reporting then works, as with a direct message.
    await block(testApp, reader, author);
    expect((await reportMessage(reader, message.id)).status).toBe(201);
    await db().update(rooms).set({ state: 'hidden' }).where(eq(rooms.id, roomId));
    expect(errorOf(await reportMessage(reader, message.id))).toEqual([404, 'not_found']);
    expect(await db().select().from(reports)).toHaveLength(1);
  });

  it('in a group reaches back to where the reporter came in and no further', async () => {
    const [owner, late] = (await peopleOf(2)) as [Person, Person];
    await followPerson(testApp, late, owner);
    const roomId = await groupWith(testApp, owner, [late]);
    const old = await say(testApp, owner, roomId, 'Before the change');
    await db().execute(
      sql`update room_members set history_floor = 1 where user_id = ${late.id}::uuid`,
    );
    const seen = await say(testApp, owner, roomId, 'After it');

    expect(errorOf(await reportMessage(late, old.id))).toEqual([404, 'not_found']);
    const context = await readRoomReportContext(db(), idOf(await reportMessage(late, seen.id)));
    expect(context?.messages.map((message) => message.id)).toEqual([seen.id]);
  });

  it('three counting ones from three addresses hold the message until it was looked at', async () => {
    const [author, ...others] = (await peopleOf(5)) as [Person, Person, Person, Person, Person];
    const { roomId } = await discussionOf(testApp, [author, ...others]);
    const kept = await say(testApp, author, roomId, 'First');
    const message = await say(testApp, author, roomId, 'Second');
    const [one, two, three, reader] = others;
    const seenAt = (await pageOf(testApp, reader, roomId)).revision;

    await reportMessage(one, message.id, { ip: '203.0.113.1' });
    await reportMessage(two, message.id, { ip: '203.0.113.1' });
    expect((await messageRow(message.id))?.status).toBe('sent');
    await reportMessage(three, message.id, { ip: '203.0.113.3', reason: 'spam' });
    // Three reports from two addresses are not enough; the third address tips it.
    expect((await messageRow(message.id))?.status).toBe('sent');
    const third = await reportMessage(reader, message.id, { ip: '203.0.113.9' });

    const held = await messageRow(message.id);
    expect(held).toMatchObject({ status: 'held', position: 2, deletedAt: null });
    expect(await roomRow(roomId)).toMatchObject({ lastMessageId: kept.id, lastPosition: 1 });
    expect(await flagsOf(message.id)).toMatchObject([
      { source: 'reports', label: 'harassment', verdict: 'hold', resolvedAt: null, field: null },
    ]);
    // A reader who had it is told it is gone; its author sees that it waits.
    const changes = await changesOf(testApp, reader, roomId, seenAt);
    expect(changes).toMatchObject({ changed: [], removedIds: [message.id] });
    const own = await pageOf(testApp, author, roomId);
    expect(own.messages.at(-1)).toMatchObject({ id: message.id, status: 'held', body: 'Second' });
    expect((await queuedJobs(db(), 'notify.event')).map((job) => job.data)).toEqual([
      {
        event: 'admin_alert',
        kind: 'auto_hidden',
        subjectType: 'report',
        subjectId: idOf(third),
      },
    ]);
  });

  it('one about a child or an intimate image holds one with a file, and never one of words', async () => {
    const [author, one, two] = (await peopleOf(3)) as [Person, Person, Person];
    const { roomId } = await discussionOf(testApp, [author, one, two]);
    const words = await say(testApp, author, roomId, 'Words');
    const photo = await say(testApp, author, roomId, 'With a photo');
    await db().execute(
      sql`insert into chat_attachments
            (id, room_message_id, kind, state, object_key, content_type, size_bytes)
          values (gen_random_uuid(), ${photo.id}::uuid, 'photo', 'ready', 'chats/x/full.jpg',
                  'image/jpeg', 10)`,
    );
    await reportMessage(one, words.id, { reason: 'child_safety' });
    const answer = await reportMessage(one, photo.id, { reason: 'child_safety' });

    expect((await messageRow(words.id))?.status).toBe('sent');
    expect((await messageRow(photo.id))?.status).toBe('held');
    const context = await readRoomReportContext(db(), idOf(answer));
    expect(context?.messages.at(-1)?.attachment).toMatchObject({
      kind: 'photo',
      object_key: 'chats/x/full.jpg',
    });
    const alerts = (await queuedJobs(db(), 'notify.event')).map(
      (job) => (job.data as { kind: string }).kind,
    );
    expect(alerts.sort()).toEqual(['auto_hidden', 'child_safety_report', 'child_safety_report']);
    // Who still had it on the screen can report it too.
    expect((await reportMessage(two, photo.id)).status).toBe(201);
  });

  it('counts on the daily limit of reports', async () => {
    const [author, reporter] = (await peopleOf(2)) as [Person, Person];
    const { roomId } = await discussionOf(testApp, [author, reporter]);
    const message = await say(testApp, author, roomId, 'Words');
    await db()
      .insert(reports)
      .values(
        Array.from({ length: LIMITS.reportsPerDay }, () => ({
          id: newId(),
          reporterId: reporter.id,
          targetType: 'person',
          targetId: newId(),
          reason: 'spam',
          createdAt: testApp.deps.clock.now(),
        })),
      );
    expect(errorOf(await reportMessage(reporter, message.id))).toEqual([
      429,
      'daily_limit_reached',
    ]);
    expect(errorOf(await report(reporter, { targetType: 'room', targetId: roomId }))).toEqual([
      429,
      'daily_limit_reached',
    ]);
  });
});

describe('a message that hits a word list', () => {
  it('is held with the list as the reason, and in the review', async () => {
    const [author, reader] = (await peopleOf(2)) as [Person, Person];
    const { roomId } = await discussionOf(testApp, [author, reader]);
    const message = await say(testApp, author, roomId, `So ${FIXTURE_SLUR} it is`);
    expect(message.status).toBe('held');
    const flags = await flagsOf(message.id);
    expect(flags).toMatchObject([{ source: 'keyword', label: 'slurs', verdict: 'hold' }]);
    // A person who never saw it cannot find out that there is one.
    expect(errorOf(await reportMessage(reader, message.id))).toEqual([404, 'not_found']);
    expect(JSON.stringify(flags)).not.toContain(FIXTURE_SLUR);
  });
});

describe('a report on a room', () => {
  it('by a member copies the newest twenty messages', async () => {
    const [author, reporter] = (await peopleOf(2)) as [Person, Person];
    const { roomId } = await discussionOf(testApp, [author, reporter]);
    const ids: string[] = [];
    for (let index = 0; index < 22; index += 1) {
      ids.push((await say(testApp, author, roomId, `Words ${String(index)}`)).id);
    }
    const answer = await report(reporter, { targetType: 'room', targetId: roomId });
    expect(answer.status).toBe(201);
    const context = await readRoomReportContext(db(), idOf(answer));
    expect(context?.reported_message_id).toBeNull();
    expect(context?.messages.map((message) => message.id)).toEqual(ids.slice(2));
  });
});
