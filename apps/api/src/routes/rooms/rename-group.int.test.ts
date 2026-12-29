import { describe, expect, it } from 'vitest';
import {
  call,
  doors,
  expectInvalid,
  expectMembersOnly,
  expectUnknown,
} from '../../services/rooms/testing/doors.ts';

describe('PATCH /v1/rooms/{id}', () => {
  it('is for those who run the group', async () => {
    const { testApp, roomId, owner, member, stranger } = await doors();
    const sent = {
      method: 'patch',
      path: `/rooms/${roomId}`,
      body: { name: 'Another name' },
    } as const;
    await expectMembersOnly(testApp, sent);
    await expectUnknown(testApp, [stranger, member], sent);
    await expectInvalid(testApp, owner, [
      { ...sent, body: { name: ' ' } },
      { ...sent, body: { name: 'x'.repeat(200) } },
    ]);
    const answer = await call(testApp, owner, sent);
    expect(answer.status).toBe(200);
    expect(answer.json).toMatchObject({ id: roomId, title: 'Another name' });
  });
});
