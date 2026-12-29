import { describe, expect, it } from 'vitest';
import { call, doors, expectMembersOnly } from '../../services/rooms/testing/doors.ts';
import { errorOf } from '../../services/rooms/testing/world.ts';

describe('GET /v1/invitations', () => {
  it('lists what waits for the person who asks', async () => {
    const { testApp, invited, invitationId, stranger } = await doors();
    const sent = { method: 'get', path: '/invitations' } as const;
    await expectMembersOnly(testApp, sent);
    const waiting = await call(testApp, invited, sent);
    expect(waiting.json).toMatchObject({ invitations: [{ id: invitationId }], nextCursor: null });
    expect((await call(testApp, stranger, sent)).json).toEqual({
      invitations: [],
      nextCursor: null,
    });
    const wrong = await call(testApp, invited, { ...sent, path: '/invitations?cursor=x' });
    expect(errorOf(wrong)).toEqual([400, 'invalid_cursor']);
  });
});
