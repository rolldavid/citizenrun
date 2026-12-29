import { describe, expect, it } from 'vitest';
import { call, doors, expectMembersOnly } from '../../services/rooms/testing/doors.ts';

describe('GET /v1/chats/unread', () => {
  it('counts for the person who asks', async () => {
    const { testApp, invited, stranger } = await doors();
    const sent = { method: 'get', path: '/chats/unread' } as const;
    await expectMembersOnly(testApp, sent);
    expect((await call(testApp, invited, sent)).json).toMatchObject({ invitations: 1, threads: 0 });
    expect((await call(testApp, stranger, sent)).json).toMatchObject({
      invitations: 0,
      threads: 0,
    });
  });
});
