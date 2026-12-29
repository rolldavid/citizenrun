import { describe, expect, it } from 'vitest';
import {
  call,
  doors,
  expectInvalid,
  expectMembersOnly,
  expectUnknown,
} from '../../services/rooms/testing/doors.ts';
import { say } from '../../services/rooms/testing/world.ts';

describe('POST /v1/rooms/{id}/read', () => {
  it('moves the mark of a member, never past the last message', async () => {
    const { testApp, roomId, owner, member, stranger } = await doors();
    await say(testApp, owner, roomId, 'Fixture words');
    const sent = {
      method: 'post',
      path: `/rooms/${roomId}/read`,
      body: { epoch: 1, position: 9 },
    } as const;
    await expectMembersOnly(testApp, sent);
    await expectUnknown(testApp, [stranger], sent);
    await expectInvalid(testApp, member, [
      { ...sent, body: { epoch: 1 } },
      { ...sent, body: { epoch: 1, position: -1 } },
    ]);
    const answer = await call(testApp, member, sent);
    expect([answer.status, answer.json]).toEqual([200, { position: 1 }]);
  });
});
