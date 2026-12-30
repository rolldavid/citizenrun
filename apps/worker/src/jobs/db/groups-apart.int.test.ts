import {
  captureLogs,
  getTestDb,
  insertChatQueue,
  insertRoom,
  insertUser,
} from '@citizenrun/db/testing';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { peekQueue, runJob } from '../../testing/job.ts';
import { GROUPS_APART_DAYS } from './groups-apart.ts';
import { createDbSizeCheckJob } from './size-check.ts';

// Private groups in which the keys and the room differ about who is in them, as the hourly check sees them.

const db = getTestDb();
const HOUR_MS = 3_600_000;

const check = async () => {
  const one = () => Promise.resolve(1);
  const job = createDbSizeCheckJob({ databases: one, wal: () => Promise.resolve(0) }, one);
  expect((await runJob(job, {})).outcome).toBe('completed');
  return (await peekQueue('ops.alert')).map(({ data }) => data);
};

/** A group from whose keys a change took out a member, so many hours ago. */
async function apart(hours: number) {
  const [owner, member] = [(await insertUser(db)).id, (await insertUser(db)).id];
  const room = await insertRoom(db, { kind: 'group', members: [owner, member] });
  const now = new Date();
  const chat = await insertChatQueue(db, { of: { roomId: room.id }, devices: [], texts: 0, now });
  await db.execute(
    sql`insert into chat_people (queue_id, account_id, role, since, first_role, first_since)
        values (${chat.id}::uuid, ${owner}::uuid, 'owner', 1, 'owner', 1),
               (${chat.id}::uuid, ${member}::uuid, null, null, 'member', 1)`,
  );
  const since = new Date(now.getTime() - hours * HOUR_MS).toISOString();
  await db.execute(
    sql`update chat_queues set split_at = ${since}::timestamptz where id = ${chat.id}::uuid`,
  );
  return { room: room.id, member };
}

describe('private groups whose keys and members differ', () => {
  it('raise nothing in the first three days, nor once the person has left', async () => {
    await apart(GROUPS_APART_DAYS * 24 - 1);
    const { room, member } = await apart(GROUPS_APART_DAYS * 24 + 1);
    await db.execute(
      sql`update room_members set status = 'left', ended_at = now()
          where room_id = ${room}::uuid and user_id = ${member}::uuid`,
    );
    expect(await check()).toEqual([]);
  });

  it('are counted after that, and nobody is named', async () => {
    const { room, member } = await apart(GROUPS_APART_DAYS * 24 + 1);
    await apart(GROUPS_APART_DAYS * 24 + 1);
    expect(await check()).toEqual([{ kind: 'protected_groups_apart', values: { count: 2 } }]);
    const { lines } = captureLogs();
    const line = lines.find((one) => one.parsed.event === 'db.groups_apart.checked');
    expect(line?.parsed).toMatchObject({ count: 2 });
    const said = JSON.stringify(lines.map((one) => one.parsed));
    expect([said.includes(room), said.includes(member)]).toEqual([false, false]);
  });
});
