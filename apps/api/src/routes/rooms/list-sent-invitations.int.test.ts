import { describe, expect, it } from 'vitest';
import {
  call,
  doors,
  expectMembersOnly,
  expectUnknown,
} from '../../services/rooms/testing/doors.ts';

describe('GET /v1/rooms/{id}/invitations', () => {
  it('is for those who run the group', async () => {
    const { testApp, roomId, owner, member, stranger, invited, invitationId } = await doors();
    const sent = { method: 'get', path: `/rooms/${roomId}/invitations` } as const;
    await expectMembersOnly(testApp, sent);
    await expectUnknown(testApp, [stranger, member, invited], sent);
    const answer = await call(testApp, owner, sent);
    expect(answer.json).toMatchObject({
      invitations: [{ id: invitationId, invitee: { id: invited.id } }],
    });
  });
});
