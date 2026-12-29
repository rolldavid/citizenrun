import { describe, expect, it } from 'vitest';
import {
  call,
  doors,
  expectInvalid,
  expectMembersOnly,
  expectUnknown,
} from '../../services/rooms/testing/doors.ts';

describe('POST /v1/invitations/{id}/decline', () => {
  it('is for the invited person alone', async () => {
    const { testApp, invited, invitationId, stranger, owner } = await doors();
    const sent = { method: 'post', path: `/invitations/${invitationId}/decline` } as const;
    await expectMembersOnly(testApp, sent);
    await expectUnknown(testApp, [stranger, owner], sent);
    await expectInvalid(testApp, invited, [{ ...sent, path: '/invitations/1/decline' }]);
    expect((await call(testApp, invited, sent)).status).toBe(204);
    const left = await call(testApp, invited, { method: 'get', path: '/invitations' });
    expect(left.json).toMatchObject({ invitations: [] });
  });
});
