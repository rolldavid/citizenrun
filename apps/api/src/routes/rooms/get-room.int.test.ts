import { describe, expect, it } from 'vitest';
import { call, doors, expectUnknown } from '../../services/rooms/testing/doors.ts';
import { errorOf } from '../../services/rooms/testing/world.ts';

describe('GET /v1/rooms/{id}', () => {
  it('is whole for a member, and a group is unknown to anybody else', async () => {
    const { testApp, roomId, member, stranger, invited } = await doors();
    const sent = { method: 'get', path: `/rooms/${roomId}` } as const;
    await expectUnknown(testApp, [stranger, invited], sent);
    expect(errorOf(await call(testApp, null, sent))).toEqual([404, 'not_found']);
    const mine = await call(testApp, member, sent);
    expect(mine.json).toMatchObject({ access: 'member', room: { id: roomId, role: 'member' } });
    await expectUnknown(testApp, [member], { ...sent, path: '/rooms/1' });
  });
});
