import { insertOffice } from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  call,
  doors,
  expectInvalid,
  expectMembersOnly,
  expectUnknown,
} from '../../services/rooms/testing/doors.ts';

describe('GET /v1/discussions/{kind}/{id}', () => {
  it('says to a member account whether it is in the discussion, and joins nobody', async () => {
    const { testApp, stranger } = await doors();
    const { id } = await insertOffice(testApp.deps.db);
    const sent = { method: 'get', path: `/discussions/office/${id}` } as const;
    await expectMembersOnly(testApp, sent);
    await expectInvalid(testApp, stranger, [{ ...sent, path: `/discussions/town/${id}` }]);
    for (let time = 0; time < 2; time += 1) {
      const door = await call(testApp, stranger, sent);
      expect(door.json).toMatchObject({ state: 'none', roomId: null, subject: { id } });
    }
    await expectUnknown(testApp, [stranger], { ...sent, path: `/discussions/office/${newId()}` });
  });
});
