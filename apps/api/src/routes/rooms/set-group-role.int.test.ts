import { describe, expect, it } from 'vitest';
import {
  call,
  doors,
  expectInvalid,
  expectMembersOnly,
  expectUnknown,
  refOf,
} from '../../services/rooms/testing/doors.ts';

describe('PUT /v1/rooms/{id}/members/{ref}/role', () => {
  it('is for the owner', async () => {
    const world = await doors();
    const { testApp, roomId, owner, member, stranger } = world;

    const sent = {
      method: 'put',
      path: `/rooms/${roomId}/members/${await refOf(world, member)}/role`,
      body: { role: 'admin' },
    } as const;
    await expectMembersOnly(testApp, sent);
    await expectUnknown(testApp, [stranger, member], sent);
    await expectInvalid(testApp, owner, [{ ...sent, body: { role: 'owner' } }]);
    expect((await call(testApp, owner, sent)).status).toBe(204);
    const theirs = await call(testApp, member, { method: 'get', path: `/rooms/${roomId}` });
    expect(theirs.json).toMatchObject({ room: { role: 'admin' } });
  });
});
