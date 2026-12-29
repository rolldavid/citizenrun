import { describe, expect, it } from 'vitest';
import {
  call,
  doors,
  expectInvalid,
  expectMembersOnly,
  expectUnknown,
} from '../../services/rooms/testing/doors.ts';
import { say } from '../../services/rooms/testing/world.ts';

describe('GET /v1/rooms/{id}/changes', () => {
  it('is for members, from a place they name', async () => {
    const { testApp, roomId, owner, member, stranger, invited } = await doors();
    const said = await say(testApp, owner, roomId, 'Fixture words');
    const sent = { method: 'get', path: `/rooms/${roomId}/changes?after=0` } as const;
    await expectMembersOnly(testApp, sent);
    await expectUnknown(testApp, [stranger, invited], sent);
    await expectInvalid(testApp, member, [
      { ...sent, path: `/rooms/${roomId}/changes` },
      { ...sent, path: `/rooms/${roomId}/changes?after=-1` },
    ]);
    const answer = await call(testApp, member, sent);
    expect(answer.json).toMatchObject({ changed: [{ id: said.id }] });
  });
});
