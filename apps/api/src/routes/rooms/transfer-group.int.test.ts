import { describe, expect, it } from 'vitest';
import {
  call,
  doors,
  expectInvalid,
  expectMembersOnly,
  expectUnknown,
  refOf,
} from '../../services/rooms/testing/doors.ts';

describe('POST /v1/rooms/{id}/transfer', () => {
  it('is for the owner, to somebody in the group', async () => {
    const world = await doors();
    const { testApp, roomId, owner, member, stranger } = world;

    const sent = {
      method: 'post',
      path: `/rooms/${roomId}/transfer`,
      body: { toRef: await refOf(world, member) },
    } as const;
    await expectMembersOnly(testApp, sent);
    await expectUnknown(testApp, [stranger, member], sent);
    await expectInvalid(testApp, owner, [{ ...sent, body: { toRef: 'x' } }]);
    expect((await call(testApp, owner, sent)).status).toBe(204);
    const theirs = await call(testApp, member, { method: 'get', path: `/rooms/${roomId}` });
    expect(theirs.json).toMatchObject({ room: { role: 'owner' } });
  });
});
