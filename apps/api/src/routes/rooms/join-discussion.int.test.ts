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

describe('POST /v1/discussions/{kind}/{id}/join', () => {
  it('takes a finished account into the discussion of a public record', async () => {
    const { testApp, stranger } = await doors();
    const { id } = await insertOffice(testApp.deps.db);
    const sent = { method: 'post', path: `/discussions/office/${id}/join` } as const;
    await expectMembersOnly(testApp, sent);
    await expectInvalid(testApp, stranger, [{ ...sent, path: `/discussions/town/${id}/join` }]);
    const door = await call(testApp, stranger, sent);
    expect(door.status).toBe(200);
    expect(door.json).toMatchObject({ state: 'joined', epoch: 1, subject: { id } });
    await expectUnknown(testApp, [stranger], {
      ...sent,
      path: `/discussions/office/${newId()}/join`,
    });
  });
});
