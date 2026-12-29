import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Context, Next } from 'hono';
import type { Deps } from '../../deps.ts';
import { registerRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv, ApiRoute, RouteContext } from '../../router.ts';
import { atRoom } from '../../services/rooms/enter.ts';
import { readerLine, roomGateOf } from '../../services/rooms/gate.ts';
import type { RoomLane } from '../../services/rooms/gate.ts';
import { roomOfInvitation } from '../../services/rooms/groups.ts';
import { roomOfMessage } from '../../services/rooms/messages.ts';
import { acceptInvitationHandler, acceptInvitationRoute } from './accept-invitation.ts';
import {
  createAttachmentLinksHandler,
  createAttachmentLinksRoute,
} from './create-attachment-links.ts';
import { createGroupHandler, createGroupRoute } from './create-group.ts';
import { declineInvitationHandler, declineInvitationRoute } from './decline-invitation.ts';
import { getChatsUnreadHandler, getChatsUnreadRoute } from './get-chats-unread.ts';
import { getDiscussionHandler, getDiscussionRoute } from './get-discussion.ts';
import { getRoomHandler, getRoomRoute } from './get-room.ts';
import { inviteToGroupHandler, inviteToGroupRoute } from './invite-to-group.ts';
import { joinDiscussionHandler, joinDiscussionRoute } from './join-discussion.ts';
import { leaveRoomHandler, leaveRoomRoute } from './leave-room.ts';
import { listChatsHandler, listChatsRoute } from './list-chats.ts';
import { listGroupMembersHandler, listGroupMembersRoute } from './list-group-members.ts';
import { listInvitationsHandler, listInvitationsRoute } from './list-invitations.ts';
import { listRoomChangesHandler, listRoomChangesRoute } from './list-room-changes.ts';
import { listRoomMessagesHandler, listRoomMessagesRoute } from './list-room-messages.ts';
import { listSentInvitationsHandler, listSentInvitationsRoute } from './list-sent-invitations.ts';
import { readRoomHandler, readRoomRoute } from './read-room.ts';
import { rejoinRoomHandler, rejoinRoomRoute } from './rejoin-room.ts';
import { removeGroupMemberHandler, removeGroupMemberRoute } from './remove-group-member.ts';
import { removeRoomMessageHandler, removeRoomMessageRoute } from './remove-room-message.ts';
import { renameGroupHandler, renameGroupRoute } from './rename-group.ts';
import { reportDiscussionHandler, reportDiscussionRoute } from './report-discussion.ts';
import { revokeInvitationHandler, revokeInvitationRoute } from './revoke-invitation.ts';
import { sendRoomMessageHandler, sendRoomMessageRoute } from './send-room-message.ts';
import { setGroupRoleHandler, setGroupRoleRoute } from './set-group-role.ts';
import { transferGroupHandler, transferGroupRoute } from './transfer-group.ts';
import { updateRoomMemberHandler, updateRoomMemberRoute } from './update-room-member.ts';

/** The line of a request in front of the few connections that serve rooms. */
type Line = (c: Context<RouterEnv>) => string | Promise<string>;

type RoomHandler = (c: Context<RouterEnv>, next: Next) => Response | Promise<Response>;

/** Attaches the routes of the rooms to the `/v1` router. Registration reads nothing from `deps`. */
export function registerRoomRoutes(
  router: OpenAPIHono<RouterEnv>,
  deps: Deps,
  ctx: RouteContext,
): void {
  const named = (c: Context<RouterEnv>): string => c.req.param('id') ?? '';
  const viewerLine = (c: Context<RouterEnv>): string => readerLine(c.get('viewer')?.userId ?? '');
  const roomLine = (id: string): string => roomGateOf(deps.db).ofRoom(id);

  const byRoom: Line = (c) => roomLine(named(c));
  const byRecord: Line = (c) => {
    const kind = c.req.param('kind') === 'person' ? 'person' : 'office';
    return roomGateOf(deps.db).ofRecord({ kind, id: named(c) });
  };
  const byViewer: Line = viewerLine;
  // Visitors have no line of their own.
  const byDoor: Line = (c) => (c.get('viewer') === null ? byRoom(c) : viewerLine(c));
  // What names no room stands in the line of the person who asks, and is answered there.
  const byMessage: Line = async (c) => {
    const roomId = await roomOfMessage(deps.db, named(c));
    return roomId === null ? viewerLine(c) : roomLine(roomId);
  };
  const byInvitation: Line = async (c) => {
    const roomId = await roomOfInvitation(deps.db, named(c));
    return roomId === null ? viewerLine(c) : roomLine(roomId);
  };

  const inLane =
    (lane: RoomLane) =>
    (route: ApiRoute, handler: RoomHandler, line: Line): void => {
      registerRoute(
        router,
        route,
        async (c, next) =>
          atRoom(deps, lane, await line(c), () => Promise.resolve(handler(c, next))),
        ctx,
      );
    };
  const add = inLane('other');

  // What every open app asks when a room moves: these are answered together, in a lane of their own.
  registerRoute(router, listRoomChangesRoute, listRoomChangesHandler(deps), ctx);
  registerRoute(router, listRoomMessagesRoute, listRoomMessagesHandler(deps), ctx);
  registerRoute(router, readRoomRoute, readRoomHandler(deps), ctx);

  // Who writes has a lane that no reader can fill; a message stands in the line of its room only
  // while it is stored.
  registerRoute(router, sendRoomMessageRoute, sendRoomMessageHandler(deps), ctx);
  inLane('send')(removeRoomMessageRoute, removeRoomMessageHandler(deps), byMessage);

  add(getDiscussionRoute, getDiscussionHandler(deps), byViewer);
  add(joinDiscussionRoute, joinDiscussionHandler(deps), byRecord);
  add(getRoomRoute, getRoomHandler(deps), byDoor);
  add(rejoinRoomRoute, rejoinRoomHandler(deps), byRoom);
  add(leaveRoomRoute, leaveRoomHandler(deps), byRoom);
  add(acceptInvitationRoute, acceptInvitationHandler(deps), byInvitation);
  add(createAttachmentLinksRoute, createAttachmentLinksHandler(deps), byViewer);
  add(createGroupRoute, createGroupHandler(deps), byViewer);
  add(declineInvitationRoute, declineInvitationHandler(deps), byInvitation);
  add(getChatsUnreadRoute, getChatsUnreadHandler(deps), byViewer);
  add(inviteToGroupRoute, inviteToGroupHandler(deps), byRoom);
  add(listChatsRoute, listChatsHandler(deps), byViewer);
  add(listGroupMembersRoute, listGroupMembersHandler(deps), byViewer);
  add(listInvitationsRoute, listInvitationsHandler(deps), byViewer);
  add(listSentInvitationsRoute, listSentInvitationsHandler(deps), byViewer);
  add(removeGroupMemberRoute, removeGroupMemberHandler(deps), byRoom);
  add(renameGroupRoute, renameGroupHandler(deps), byRoom);
  add(reportDiscussionRoute, reportDiscussionHandler(deps), byRecord);
  add(revokeInvitationRoute, revokeInvitationHandler(deps), byInvitation);
  add(setGroupRoleRoute, setGroupRoleHandler(deps), byRoom);
  add(transferGroupRoute, transferGroupHandler(deps), byRoom);
  add(updateRoomMemberRoute, updateRoomMemberHandler(deps), byRoom);
}
