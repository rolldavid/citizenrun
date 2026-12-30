import { describe, expect, it } from 'vitest';
import {
  call,
  doors,
  expectInvalid,
  expectMembersOnly,
  expectUnknown,
} from '../../services/rooms/testing/doors.ts';
import { say } from '../../services/rooms/testing/world.ts';

describe('GET /v1/rooms/{id}/messages', () => {
  it('is for members, in one direction at a time', async () => {
    const { testApp, roomId, owner, member, stranger, invited } = await doors();
    const said = await say(testApp, owner, roomId, 'Fixture words');
    const sent = { method: 'get', path: `/rooms/${roomId}/messages` } as const;
    await expectMembersOnly(testApp, sent);
    await expectUnknown(testApp, [stranger, invited], sent);
    await expectInvalid(testApp, member, [
      { ...sent, path: `${sent.path}?before=x` },
      { ...sent, path: `${sent.path}?before=1&after=1` },
    ]);
    const answer = await call(testApp, member, sent);
    expect(answer.json).toMatchObject({ messages: [{ id: said.id, body: 'Fixture words' }] });
  });
});
