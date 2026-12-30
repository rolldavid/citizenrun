import { describe, expect, it } from 'vitest';
import {
  call,
  doors,
  expectInvalid,
  expectMembersOnly,
  expectUnknown,
} from '../../services/rooms/testing/doors.ts';

describe('POST /v1/rooms/{id}/leave', () => {
  it('ends the membership of the person who asks', async () => {
    const { testApp, roomId, member, stranger } = await doors();
    const sent = { method: 'post', path: `/rooms/${roomId}/leave`, body: { epoch: 1 } } as const;
    await expectMembersOnly(testApp, sent);
    await expectUnknown(testApp, [stranger], sent);
    await expectInvalid(testApp, member, [
      { ...sent, body: {} },
      { ...sent, body: { epoch: 0 } },
    ]);
    const answer = await call(testApp, member, sent);
    expect([answer.status, answer.json]).toEqual([200, { state: 'left', epoch: 1 }]);
    await expectUnknown(testApp, [member], { method: 'get', path: `/rooms/${roomId}` });
  });
});
