import { describe, expect, it } from 'vitest';
import {
  call,
  doors,
  expectMembersOnly,
  expectUnknown,
} from '../../services/rooms/testing/doors.ts';

describe('GET /v1/rooms/{id}/members', () => {
  it('is for the members of the group', async () => {
    const { testApp, roomId, owner, member, stranger, invited } = await doors();
    const sent = { method: 'get', path: `/rooms/${roomId}/members` } as const;
    await expectMembersOnly(testApp, sent);
    await expectUnknown(testApp, [stranger, invited], sent);
    const answer = await call(testApp, member, sent);
    expect(answer.json).toMatchObject({
      members: [
        { user: { id: owner.id }, role: 'owner' },
        { user: { id: member.id }, role: 'member' },
      ],
      nextCursor: null,
    });
  });
});
