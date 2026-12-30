import { newId } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  call,
  doors,
  expectInvalid,
  expectMembersOnly,
  expectUnknown,
} from '../../services/rooms/testing/doors.ts';

describe('POST /v1/rooms/{id}/messages', () => {
  it('stores the words of a member, and of nobody else', async () => {
    const { testApp, roomId, member, stranger, invited } = await doors();
    const sent = {
      method: 'post',
      path: `/rooms/${roomId}/messages`,
      body: { sendKey: newId(), epoch: 1, body: 'Fixture words' },
    } as const;
    await expectMembersOnly(testApp, sent);
    await expectUnknown(testApp, [stranger, invited], sent);
    await expectInvalid(testApp, member, [
      { ...sent, body: { ...sent.body, body: ' ' } },
      { ...sent, body: { ...sent.body, sendKey: 'x' } },
    ]);
    const answer = await call(testApp, member, sent);
    expect(answer.status).toBe(201);
    expect(answer.json).toMatchObject({ body: 'Fixture words', status: 'sent', position: 1 });
    expect((await call(testApp, member, sent)).status).toBe(200);
  });
});
