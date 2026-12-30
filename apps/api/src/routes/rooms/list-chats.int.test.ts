import { describe, expect, it } from 'vitest';
import {
  call,
  doors,
  expectInvalid,
  expectMembersOnly,
} from '../../services/rooms/testing/doors.ts';
import { errorOf } from '../../services/rooms/testing/world.ts';

describe('GET /v1/chats', () => {
  it('lists the chats of the person who asks', async () => {
    const { testApp, member, roomId, stranger } = await doors();
    const sent = { method: 'get', path: '/chats' } as const;
    await expectMembersOnly(testApp, sent);
    await expectInvalid(testApp, member, [{ ...sent, path: '/chats?filter=x' }]);
    const mine = await call(testApp, member, sent);
    expect(mine.json).toMatchObject({ threads: [{ id: roomId, kind: 'group' }] });
    expect((await call(testApp, stranger, sent)).json).toMatchObject({ threads: [] });
    const wrong = await call(testApp, member, { ...sent, path: '/chats?cursor=x' });
    expect(errorOf(wrong)).toEqual([400, 'invalid_cursor']);
  });
});
