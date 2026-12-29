import { describe, expect, it } from 'vitest';
import {
  call,
  doors,
  expectInvalid,
  expectMembersOnly,
  expectUnknown,
} from '../../services/rooms/testing/doors.ts';

describe('DELETE /v1/invitations/{id}', () => {
  it('is for those who run the group', async () => {
    const { testApp, invited, invitationId, stranger, member, owner } = await doors();
    const sent = { method: 'delete', path: `/invitations/${invitationId}` } as const;
    await expectMembersOnly(testApp, sent);
    await expectUnknown(testApp, [stranger, member, invited], sent);
    await expectInvalid(testApp, owner, [{ ...sent, path: '/invitations/1' }]);
    expect((await call(testApp, owner, sent)).status).toBe(204);
    const left = await call(testApp, invited, { method: 'get', path: '/invitations' });
    expect(left.json).toMatchObject({ invitations: [] });
  });
});
