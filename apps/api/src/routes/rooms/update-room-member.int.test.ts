import { describe, expect, it } from 'vitest';
import {
  call,
  doors,
  expectInvalid,
  expectMembersOnly,
  expectUnknown,
} from '../../services/rooms/testing/doors.ts';

describe('PATCH /v1/rooms/{id}/me', () => {
  it('changes the notices of the person who asks', async () => {
    const { testApp, roomId, owner, member, stranger } = await doors();
    const sent = { method: 'patch', path: `/rooms/${roomId}/me`, body: { muted: true } } as const;
    await expectMembersOnly(testApp, sent);
    await expectUnknown(testApp, [stranger], sent);
    await expectInvalid(testApp, member, [
      { ...sent, body: {} },
      { ...sent, body: { muted: 'yes' } },
    ]);
    expect((await call(testApp, member, sent)).json).toMatchObject({ id: roomId, muted: true });
    const theirs = await call(testApp, owner, { method: 'get', path: `/rooms/${roomId}` });
    expect(theirs.json).toMatchObject({ room: { muted: false } });
  });
});
