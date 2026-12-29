import {
  getTestDb,
  insertDeclaration,
  insertDiscussion,
  insertGroup,
  insertJurisdiction,
  insertOffice,
  insertRoomInvitation,
  insertUser,
} from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { loadChatNames } from './push-chats.ts';

// What a push may call a chat (INV-46, D-1172).

const NOW = new Date('2027-03-02T18:00:00.000Z');
const db = () => getTestDb();

async function scene(settings: unknown = {}) {
  const me = await insertUser(db(), { notificationSettings: settings as never });
  const host = await insertUser(db());
  const group = await insertGroup(db(), 'Fixture canvassers');
  const invitation = await insertRoomInvitation(db(), {
    roomId: group.id,
    inviterId: host.id,
    inviteeId: me.id,
  });
  const place = await insertJurisdiction(db(), { name: 'Fixture Town', state: 'ZZ' });
  const office = await insertOffice(db(), { jurisdictionId: place.id, title: 'Fixture Seat' });
  const discussion = await insertDiscussion(db(), { kind: 'office', id: office.id });
  const names = () =>
    loadChatNames(
      db(),
      me.id,
      { roomIds: [group.id, discussion.id, newId()], invitationIds: [invitation.id] },
      NOW,
    );
  return { me, group, invitation, office, discussion, names };
}

describe('loadChatNames', () => {
  it('names a group, its invitation and a discussion, and leaves out a room that is gone', async () => {
    const { group, invitation, discussion, names } = await scene();
    const { rooms, invitations } = await names();
    expect([...rooms.keys()].sort()).toEqual([group.id, discussion.id].sort());
    expect(rooms.get(group.id)).toMatchObject({ kind: 'group', name: 'Fixture canvassers' });
    expect(rooms.get(discussion.id)?.name).toContain('Fixture Seat');
    expect(rooms.get(discussion.id)?.secret).toBe(false);
    expect([...invitations]).toEqual([[invitation.id, 'Fixture canvassers']]);
  });

  it('names nothing for a person who keeps the text of messages out of their notices', async () => {
    const { names } = await scene({ message_previews: false });
    const { rooms, invitations } = await names();
    expect([...rooms.values()].map(({ name }) => name)).toEqual([null, null]);
    expect(invitations.size).toBe(0);
  });

  it('never names the office of a run in private, and keeps the way to it out', async () => {
    const { me, office, group, discussion, names } = await scene();
    await insertDeclaration(db(), { userId: me.id, officeId: office.id, isPublic: false });
    const { rooms } = await names();
    expect(rooms.get(discussion.id)).toMatchObject({ name: null, secret: true });
    expect(rooms.get(group.id)?.secret).toBe(false);
  });
});
