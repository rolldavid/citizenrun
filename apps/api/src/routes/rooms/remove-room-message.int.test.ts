import { describe, expect, it } from 'vitest';
import {
  call,
  doors,
  expectInvalid,
  expectMembersOnly,
  expectUnknown,
} from '../../services/rooms/testing/doors.ts';
import { say } from '../../services/rooms/testing/world.ts';

describe('DELETE /v1/room-messages/{id}', () => {
  it('is for the author of the message and those who run the group', async () => {
    const { testApp, roomId, owner, member, stranger } = await doors();
    const said = await say(testApp, owner, roomId, 'Fixture words');
    const sent = { method: 'delete', path: `/room-messages/${said.id}` } as const;
    await expectMembersOnly(testApp, sent);
    await expectUnknown(testApp, [stranger, member], sent);
    await expectInvalid(testApp, owner, [{ ...sent, path: '/room-messages/1' }]);
    expect((await call(testApp, owner, sent)).status).toBe(204);
    const page = await call(testApp, member, { method: 'get', path: `/rooms/${roomId}/messages` });
    expect(JSON.stringify(page.json)).not.toContain('Fixture words');
  });
});
