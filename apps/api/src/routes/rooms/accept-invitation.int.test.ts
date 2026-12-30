import { describe, expect, it } from 'vitest';
import {
  call,
  doors,
  expectInvalid,
  expectMembersOnly,
  expectUnknown,
} from '../../services/rooms/testing/doors.ts';

describe('POST /v1/invitations/{id}/accept', () => {
  it('lets the invited person in, and is nothing to anybody else', async () => {
    const { testApp, invited, invitationId, stranger, owner, roomId } = await doors();
    const sent = { method: 'post', path: `/invitations/${invitationId}/accept` } as const;
    await expectMembersOnly(testApp, sent);
    await expectUnknown(testApp, [stranger, owner], sent);
    await expectInvalid(testApp, invited, [{ ...sent, path: '/invitations/1/accept' }]);
    const answer = await call(testApp, invited, sent);
    expect(answer.status).toBe(200);
    expect(answer.json).toMatchObject({ room: { id: roomId, role: 'member' } });
  });
});
