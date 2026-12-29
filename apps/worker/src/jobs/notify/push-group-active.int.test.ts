import {
  getTestDb,
  insertDiscussion,
  insertGroup,
  insertOffice,
  insertPushToken,
  insertRoomMember,
  insertRoomMessage,
  insertUser,
} from '@citizenrun/db/testing';
import type { JobPayload } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { FakePush } from '../../testing/fakes/push.ts';
import { runJob } from '../../testing/job.ts';
import { notifyPush } from './push.ts';

// The push of a group in which something is new; chats.int.test.ts has who gets one, and when.

const DAY = '2026-03-02T18:00:00.000Z';
const MIN = { ios: '1.4.0', android: '1.4.0', web: '1.4.0' };
const db = () => getTestDb();

/** The recipient on two devices, each of a session of its own, in a room with one new message. */
async function scene(roomId: string) {
  const [me, other] = [await insertUser(db()), await insertUser(db())];
  const device = () =>
    insertPushToken(db(), {
      userId: me.id,
      timezone: 'America/Chicago',
      platform: 'ios',
      clientVersion: '1.4.0',
    });
  const devices = [await device(), await device()];
  await insertRoomMember(db(), roomId, me.id);
  await insertRoomMember(db(), roomId, other.id);
  await insertRoomMessage(db(), { roomId, senderId: other.id });
  return { me, devices };
}

async function sentTo(payload: JobPayload<'notify.push'>): Promise<unknown[]> {
  const push = new FakePush();
  const deps = { clock: new FakeClock(DAY), push, chatsClientMin: MIN };
  const result = await runJob(notifyPush, payload, deps);
  expect(result.outcome, String(result.error)).toBe('completed');
  return push.messages.map(({ to }) => to).sort();
}

describe('pushGroupActive', () => {
  it('goes to every device, or to those alone that the job names', async () => {
    const { id: roomId } = await insertGroup(db());
    const { me, devices } = await scene(roomId);
    const asked = { kind: 'group_active', roomId, recipientId: me.id } as const;
    const [phone] = devices;
    expect(await sentTo({ ...asked, sessionIds: null })).toEqual(
      devices.map(({ token }) => token).sort(),
    );
    expect(await sentTo({ ...asked, sessionIds: [phone?.sessionId ?? ''] })).toEqual([
      phone?.token,
    ]);
  });

  it('is never sent of a discussion', async () => {
    const office = await insertOffice(db());
    const { id: roomId } = await insertDiscussion(db(), { kind: 'office', id: office.id });
    const { me } = await scene(roomId);
    expect(
      await sentTo({ kind: 'group_active', roomId, recipientId: me.id, sessionIds: null }),
    ).toEqual([]);
  });
});
