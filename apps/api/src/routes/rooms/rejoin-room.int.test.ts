import { describe, expect, it } from 'vitest';
import {
  call,
  doors,
  expectInvalid,
  expectMembersOnly,
  expectUnknown,
} from '../../services/rooms/testing/doors.ts';
import { discussionOf } from '../../services/rooms/testing/world.ts';

describe('POST /v1/rooms/{id}/rejoin', () => {
  it('brings back into a discussion, and never into a group', async () => {
    const { testApp, roomId, member, stranger } = await doors();
    const discussion = await discussionOf(testApp, [member]);
    const body = { epoch: 1 };
    const sent = { method: 'post', path: `/rooms/${discussion.roomId}/rejoin`, body } as const;
    await expectMembersOnly(testApp, sent);
    await expectUnknown(testApp, [stranger], sent);
    await expectInvalid(testApp, member, [{ ...sent, body: { epoch: '1' } }]);
    for (const id of [discussion.roomId, roomId]) {
      await call(testApp, member, { method: 'post', path: `/rooms/${id}/leave`, body });
    }
    const back = await call(testApp, member, sent);
    expect(back.status).toBe(200);
    expect(back.json).toMatchObject({ state: 'joined', roomId: discussion.roomId, epoch: 2 });
    await expectUnknown(testApp, [member], { ...sent, path: `/rooms/${roomId}/rejoin` });
  });
});
