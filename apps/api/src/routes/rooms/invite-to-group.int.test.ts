import { describe, expect, it } from 'vitest';
import {
  call,
  doors,
  expectInvalid,
  expectMembersOnly,
  expectUnknown,
} from '../../services/rooms/testing/doors.ts';

describe('POST /v1/rooms/{id}/invitations', () => {
  it('is for those who run the group', async () => {
    const { testApp, roomId, owner, member, stranger, invited } = await doors();
    const sent = {
      method: 'post',
      path: `/rooms/${roomId}/invitations`,
      body: { inviteeIds: [stranger.id] },
    } as const;
    await expectMembersOnly(testApp, sent);
    await expectUnknown(testApp, [stranger, member, invited], sent);
    await expectInvalid(testApp, owner, [
      { ...sent, body: { inviteeIds: ['1'] } },
      { ...sent, body: {} },
    ]);
    const answer = await call(testApp, owner, sent);
    expect(answer.status).toBe(200);
    expect(JSON.stringify(answer.json)).toContain(stranger.id);
  });
});
