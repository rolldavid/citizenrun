import { newId } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  call,
  doors,
  expectInvalid,
  expectMembersOnly,
} from '../../services/rooms/testing/doors.ts';

describe('POST /v1/groups', () => {
  it('makes a group for a finished account, and takes only what it knows', async () => {
    const { testApp, stranger, member } = await doors();
    const sent = {
      method: 'post',
      path: '/groups',
      body: { createKey: newId(), name: 'Fixture group', inviteeIds: [member.id] },
    } as const;
    await expectMembersOnly(testApp, sent);
    await expectInvalid(testApp, stranger, [
      { ...sent, body: { ...sent.body, name: ' ' } },
      { ...sent, body: { ...sent.body, color: 'red' } },
      { ...sent, body: { ...sent.body, inviteeIds: [] } },
    ]);
    const answer = await call(testApp, stranger, sent);
    expect(answer.status).toBe(201);
    expect(answer.json).toMatchObject({
      room: { kind: 'group', title: 'Fixture group', role: 'owner', memberCount: 1 },
      invitations: [{ invitee: { id: member.id } }],
    });
  });
});
