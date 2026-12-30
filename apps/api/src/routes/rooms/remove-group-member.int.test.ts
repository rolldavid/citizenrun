import { describe, expect, it } from 'vitest';
import {
  call,
  doors,
  expectInvalid,
  expectMembersOnly,
  expectUnknown,
  refOf,
} from '../../services/rooms/testing/doors.ts';

describe('DELETE /v1/rooms/{id}/members/{ref}', () => {
  it('is for those who run the group', async () => {
    const world = await doors();
    const { testApp, roomId, owner, member, stranger } = world;

    const sent = {
      method: 'delete',
      path: `/rooms/${roomId}/members/${await refOf(world, member)}`,
    } as const;
    await expectMembersOnly(testApp, sent);
    await expectUnknown(testApp, [stranger, member], sent);
    await expectInvalid(testApp, owner, [{ ...sent, path: `/rooms/${roomId}/members/1` }]);
    expect((await call(testApp, owner, sent)).status).toBe(204);
    await expectUnknown(testApp, [member], { method: 'get', path: `/rooms/${roomId}` });
  });
});
