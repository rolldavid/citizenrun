import * as wire from '@citizenrun/messaging/schemas/protected';
import type { Handler } from 'hono';
import type { z } from 'zod';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import type { ApiEnv as RouterEnv, ApiRoute } from '../../router.ts';
import {
  askAgain,
  clearChat,
  listQueues,
  markFetched,
  markRead,
  readChatPeople,
  readMessageState,
  readOwnInvitation,
  readWaiting,
  sendChange,
  sendText,
  startChat,
  startPeriod,
  takeBack,
  takeInvitation,
} from '../../services/protected/chats.ts';
import { givePieces } from '../../services/protected/trees.ts';
import {
  CHANGE_BODY_BYTES,
  GROUP_BODY_BYTES,
  TREES_BODY_BYTES,
  openTo,
  protectedRoute,
} from '../protected-route.ts';

// Protected chats of two people, of private groups and of the own devices. The server can read nothing of
// what they carry.

/** `POST /v1/protected-chats`: a new chat with its first group and its first text, or nothing of it. */
const startProtectedChatRoute = protectedRoute({
  method: 'post',
  path: '/protected-chats',
  operationId: 'startProtectedChat',
  says: 'The new chat, or the one that was there already.',
  rateLimit: 'protected.send',
  bodyLimitBytes: CHANGE_BODY_BYTES,
  largeBodyLimitBytes: GROUP_BODY_BYTES,
  body: wire.ProtectedChatBodySchema,
  answer: wire.ProtectedQueueSchema,
  errors: [
    'device_not_active',
    'device_not_in_chat',
    'not_found',
    'period_over',
    'epoch_over',
    'state_old',
    'list_changed',
    'members_changed',
    'room_restricted',
    'messages_not_allowed',
    'request_not_accepted',
    'awaiting_reply',
    'tree_missing',
    'cannot_message_self',
    'daily_limit_reached',
    'id_out_of_window',
    'upload_invalid',
    'request_text_only',
    'uploads_paused',
  ],
});

const startProtectedChatHandler =
  (
    deps: Deps,
  ): Handler<
    RouterEnv,
    string,
    {
      in: { json: unknown };
      out: { json: z.infer<typeof wire.ProtectedChatBodySchema> };
    }
  > =>
  async (c) => {
    const viewer = await openTo(deps, c);
    const body = c.req.valid('json');
    return respond(c, wire.ProtectedQueueSchema, await startChat(deps, viewer, body));
  };

/** `POST /v1/chat-trees`: pieces of a large tree, ahead of the start or the change that names them. */
const keepChatTreeRoute = protectedRoute({
  method: 'post',
  path: '/chat-trees',
  operationId: 'keepChatTree',
  says: 'They are kept for a day, and for as long as an invitation names them.',
  rateLimit: 'protected.write',
  largeBodyLimitBytes: TREES_BODY_BYTES,
  body: wire.ProtectedTreesBodySchema,
  errors: ['device_not_active', 'daily_limit_reached'],
});

const keepChatTreeHandler =
  (
    deps: Deps,
  ): Handler<
    RouterEnv,
    string,
    { in: { json: unknown }; out: { json: z.infer<typeof wire.ProtectedTreesBodySchema> } }
  > =>
  async (c) => {
    const viewer = await openTo(deps, c);
    await givePieces(deps, viewer, c.req.valid('json'));
    return c.body(null, 204);
  };

/** `GET /v1/chat-queues`: the chats by id. */
const listChatQueuesRoute = protectedRoute({
  method: 'get',
  path: '/chat-queues',
  operationId: 'listChatQueues',
  says: 'The chats of the account as this device finds them.',
  rateLimit: 'protected.read',
  query: wire.ProtectedQueuesQuerySchema,
  answer: wire.ProtectedQueuePageSchema,
  errors: ['device_not_active', 'invalid_cursor'],
});

const listChatQueuesHandler =
  (
    deps: Deps,
  ): Handler<
    RouterEnv,
    string,
    {
      in: { query: Record<string, string> };
      out: { query: z.infer<typeof wire.ProtectedQueuesQuerySchema> };
    }
  > =>
  async (c) => {
    const viewer = await openTo(deps, c);
    const { cursor } = c.req.valid('query');
    return respond(c, wire.ProtectedQueuePageSchema, await listQueues(deps, viewer, cursor));
  };

/** `POST /v1/chat-queues/envelopes`: what waits in many chats. */
const readChatEnvelopesRoute = protectedRoute({
  method: 'post',
  path: '/chat-queues/envelopes',
  operationId: 'readChatEnvelopes',
  says: 'What waits, up to about 1 MB. With `more` there is more.',
  rateLimit: 'protected.chatRead',
  body: wire.ProtectedFetchBodySchema,
  answer: wire.ProtectedEnvelopesSchema,
  errors: ['device_not_active'],
});

const readChatEnvelopesHandler =
  (
    deps: Deps,
  ): Handler<
    RouterEnv,
    string,
    {
      in: { json: unknown };
      out: { json: z.infer<typeof wire.ProtectedFetchBodySchema> };
    }
  > =>
  async (c) => {
    const viewer = await openTo(deps, c);
    const body = c.req.valid('json');
    return respond(c, wire.ProtectedEnvelopesSchema, await readWaiting(deps, viewer, body));
  };

/** `POST /v1/chat-queues/fetched`: up to where this device has read. */
const markChatFetchedRoute = protectedRoute({
  method: 'post',
  path: '/chat-queues/fetched',
  operationId: 'markChatFetched',
  says: 'Noted, never back.',
  rateLimit: 'protected.write',
  body: wire.ProtectedFetchedBodySchema,
  errors: ['device_not_active'],
});

const markChatFetchedHandler =
  (
    deps: Deps,
  ): Handler<
    RouterEnv,
    string,
    {
      in: { json: unknown };
      out: { json: z.infer<typeof wire.ProtectedFetchedBodySchema> };
    }
  > =>
  async (c) => {
    const viewer = await openTo(deps, c);
    const body = c.req.valid('json');
    await markFetched(deps, viewer, body);
    return c.body(null, 204);
  };

/** `GET /v1/chat-queues/{id}/people`: the people of a chat and their devices. */
const listChatPeopleRoute = protectedRoute({
  method: 'get',
  path: '/chat-queues/{id}/people',
  operationId: 'listChatPeople',
  says: 'Who is in the chat, or of a group only who moved; null when nothing moved since `known`.',
  rateLimit: 'protected.chatRead',
  params: wire.ProtectedIdParamsSchema,
  query: wire.ProtectedPeopleQuerySchema,
  answer: wire.ProtectedPeopleSchema,
  errors: ['device_not_active', 'not_found'],
});

const listChatPeopleHandler =
  (
    deps: Deps,
  ): Handler<
    RouterEnv,
    string,
    {
      in: { param: Record<string, string>; query: Record<string, string> };
      out: { param: { id: string }; query: z.infer<typeof wire.ProtectedPeopleQuerySchema> };
    }
  > =>
  async (c) => {
    const viewer = await openTo(deps, c);
    const { id } = c.req.valid('param');
    const people = await readChatPeople(deps, viewer, id, c.req.valid('query'));
    return respond(c, wire.ProtectedPeopleSchema, people);
  };

/** `POST /v1/chat-queues/{id}/texts`: an encrypted text. */
const sendChatTextRoute = protectedRoute({
  method: 'post',
  path: '/chat-queues/{id}/texts',
  operationId: 'sendChatText',
  says: 'The text has its place. Sent twice, it has the same one.',
  rateLimit: 'protected.send',
  params: wire.ProtectedIdParamsSchema,
  body: wire.ProtectedTextBodySchema,
  answer: wire.ProtectedTextTakenSchema,
  errors: [
    'device_not_active',
    'device_not_in_chat',
    'not_found',
    'period_over',
    'epoch_over',
    'state_old',
    'list_changed',
    'members_changed',
    'room_restricted',
    'messages_not_allowed',
    'request_not_accepted',
    'awaiting_reply',
    'id_out_of_window',
    'upload_invalid',
    'request_text_only',
    'uploads_paused',
    'daily_limit_reached',
    'later',
  ],
});

const sendChatTextHandler =
  (
    deps: Deps,
  ): Handler<
    RouterEnv,
    string,
    {
      in: { param: Record<string, string>; json: unknown };
      out: { param: { id: string }; json: z.infer<typeof wire.ProtectedTextBodySchema> };
    }
  > =>
  async (c) => {
    const viewer = await openTo(deps, c);
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    return respond(c, wire.ProtectedTextTakenSchema, await sendText(deps, viewer, id, body));
  };

/** `POST /v1/chat-queues/{id}/read`: how far somebody has read a chat of two. */
const markChatReadRoute = protectedRoute({
  method: 'post',
  path: '/chat-queues/{id}/read',
  operationId: 'markChatRead',
  says: 'Noted. The same when it was read further already.',
  rateLimit: 'protected.write',
  params: wire.ProtectedIdParamsSchema,
  body: wire.ProtectedReadBodySchema,
  errors: ['device_not_active', 'not_found', 'id_out_of_window'],
});

const markChatReadHandler =
  (
    deps: Deps,
  ): Handler<
    RouterEnv,
    string,
    {
      in: { param: Record<string, string>; json: unknown };
      out: { param: { id: string }; json: z.infer<typeof wire.ProtectedReadBodySchema> };
    }
  > =>
  async (c) => {
    const viewer = await openTo(deps, c);
    const { id } = c.req.valid('param');
    await markRead(deps, viewer, id, c.req.valid('json').message);
    return c.body(null, 204);
  };

/** `POST /v1/chat-queues/{id}/cleared`: deletes a chat of two for this person. */
const clearChatRoute = protectedRoute({
  method: 'post',
  path: '/chat-queues/{id}/cleared',
  operationId: 'clearChat',
  says: 'Deleted for this person. The other one keeps their copy.',
  rateLimit: 'protected.write',
  params: wire.ProtectedIdParamsSchema,
  body: wire.ProtectedPlaceBodySchema,
  errors: ['device_not_active', 'not_found'],
});

const clearChatHandler =
  (
    deps: Deps,
  ): Handler<
    RouterEnv,
    string,
    {
      in: { param: Record<string, string>; json: unknown };
      out: { param: { id: string }; json: z.infer<typeof wire.ProtectedPlaceBodySchema> };
    }
  > =>
  async (c) => {
    const viewer = await openTo(deps, c);
    const { id } = c.req.valid('param');
    await clearChat(deps, viewer, id, c.req.valid('json').place);
    return c.body(null, 204);
  };

/** `POST /v1/chat-queues/{id}/removals`: takes an own text back. */
const removeChatTextRoute = protectedRoute({
  method: 'post',
  path: '/chat-queues/{id}/removals',
  operationId: 'removeChatText',
  says: 'Whoever has not fetched it gets nothing. The same when there was none.',
  rateLimit: 'protected.write',
  params: wire.ProtectedIdParamsSchema,
  body: wire.ProtectedRemovalBodySchema,
  errors: ['device_not_active', 'not_found'],
});

const removeChatTextHandler =
  (
    deps: Deps,
  ): Handler<
    RouterEnv,
    string,
    {
      in: { param: Record<string, string>; json: unknown };
      out: { param: { id: string }; json: z.infer<typeof wire.ProtectedRemovalBodySchema> };
    }
  > =>
  async (c) => {
    const viewer = await openTo(deps, c);
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    await takeBack(deps, viewer, id, body);
    return c.body(null, 204);
  };

/** `POST /v1/chat-queues/{id}/changes`: devices that come or go, or new keys. */
const changeChatGroupRoute = protectedRoute({
  method: 'post',
  path: '/chat-queues/{id}/changes',
  operationId: 'changeChatGroup',
  says: 'The change has its place, and the next epoch begins.',
  rateLimit: 'protected.write',
  bodyLimitBytes: CHANGE_BODY_BYTES,
  largeBodyLimitBytes: GROUP_BODY_BYTES,
  params: wire.ProtectedIdParamsSchema,
  body: wire.ProtectedChangeBodySchema,
  answer: wire.ProtectedPlaceSchema,
  errors: [
    'device_not_active',
    'device_not_in_chat',
    'not_found',
    'period_over',
    'epoch_over',
    'state_old',
    'list_changed',
    'members_changed',
    'room_restricted',
    'messages_not_allowed',
    'request_not_accepted',
    'awaiting_reply',
    'tree_missing',
    'too_many_changes',
    'later',
    'daily_limit_reached',
  ],
});

const changeChatGroupHandler =
  (
    deps: Deps,
  ): Handler<
    RouterEnv,
    string,
    {
      in: { param: Record<string, string>; json: unknown };
      out: { param: { id: string }; json: z.infer<typeof wire.ProtectedChangeBodySchema> };
    }
  > =>
  async (c) => {
    const viewer = await openTo(deps, c);
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    return respond(c, wire.ProtectedPlaceSchema, await sendChange(deps, viewer, id, body));
  };

/** `GET /v1/chat-queues/{id}/invitation`: the invitation that waits for this device. */
const getChatInvitationRoute = protectedRoute({
  method: 'get',
  path: '/chat-queues/{id}/invitation',
  operationId: 'getChatInvitation',
  says: 'What this device needs to enter.',
  rateLimit: 'protected.chatRead',
  params: wire.ProtectedIdParamsSchema,
  query: wire.ProtectedInvitationQuerySchema,
  answer: wire.ProtectedInvitationSchema,
  errors: ['device_not_active', 'not_found'],
});

const getChatInvitationHandler =
  (
    deps: Deps,
  ): Handler<
    RouterEnv,
    string,
    {
      in: { param: Record<string, string>; query: Record<string, string> };
      out: { param: { id: string }; query: z.infer<typeof wire.ProtectedInvitationQuerySchema> };
    }
  > =>
  async (c) => {
    const viewer = await openTo(deps, c);
    const { id } = c.req.valid('param');
    const { place } = c.req.valid('query');
    return respond(
      c,
      wire.ProtectedInvitationSchema,
      await readOwnInvitation(deps, viewer, id, place),
    );
  };

/** `POST /v1/chat-queues/{id}/invitation/taken`: the device has stored its invitation. */
const takeChatInvitationRoute = protectedRoute({
  method: 'post',
  path: '/chat-queues/{id}/invitation/taken',
  operationId: 'takeChatInvitation',
  says: 'The invitation is gone.',
  rateLimit: 'protected.write',
  params: wire.ProtectedIdParamsSchema,
  body: wire.ProtectedPlaceBodySchema,
  errors: ['device_not_active', 'not_found'],
});

const takeChatInvitationHandler =
  (
    deps: Deps,
  ): Handler<
    RouterEnv,
    string,
    {
      in: { param: Record<string, string>; json: unknown };
      out: { param: { id: string }; json: z.infer<typeof wire.ProtectedPlaceBodySchema> };
    }
  > =>
  async (c) => {
    const viewer = await openTo(deps, c);
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    await takeInvitation(deps, viewer, id, body.place);
    return c.body(null, 204);
  };

/** `POST /v1/chat-queues/{id}/periods`: a new group for a chat whose old one nobody can follow. */
const startChatPeriodRoute = protectedRoute({
  method: 'post',
  path: '/chat-queues/{id}/periods',
  operationId: 'startChatPeriod',
  says: 'The chat goes on with a new group.',
  rateLimit: 'protected.write',
  bodyLimitBytes: CHANGE_BODY_BYTES,
  largeBodyLimitBytes: GROUP_BODY_BYTES,
  params: wire.ProtectedIdParamsSchema,
  body: wire.ProtectedStartBodySchema,
  answer: wire.ProtectedQueueSchema,
  errors: [
    'device_not_active',
    'device_not_in_chat',
    'not_found',
    'period_over',
    'epoch_over',
    'state_old',
    'list_changed',
    'members_changed',
    'room_restricted',
    'messages_not_allowed',
    'request_not_accepted',
    'awaiting_reply',
    'tree_missing',
    'id_out_of_window',
    'upload_invalid',
    'request_text_only',
    'uploads_paused',
    'daily_limit_reached',
    'later',
  ],
});

const startChatPeriodHandler =
  (
    deps: Deps,
  ): Handler<
    RouterEnv,
    string,
    {
      in: { param: Record<string, string>; json: unknown };
      out: { param: { id: string }; json: z.infer<typeof wire.ProtectedStartBodySchema> };
    }
  > =>
  async (c) => {
    const viewer = await openTo(deps, c);
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    return respond(c, wire.ProtectedQueueSchema, await startPeriod(deps, viewer, id, body));
  };

/** `POST /v1/chat-queues/{id}/rejoin`: a device that cannot follow asks to be taken in again. */
const askChatRejoinRoute = protectedRoute({
  method: 'post',
  path: '/chat-queues/{id}/rejoin',
  operationId: 'askChatRejoin',
  says: 'The others see that this device asks.',
  rateLimit: 'protected.write',
  params: wire.ProtectedIdParamsSchema,
  body: wire.ProtectedRejoinBodySchema,
  errors: [
    'signature_invalid',
    'clock_wrong',
    'device_not_active',
    'device_not_in_chat',
    'not_found',
    'awaiting_reply',
    'request_not_accepted',
    'daily_limit_reached',
  ],
});

const askChatRejoinHandler =
  (
    deps: Deps,
  ): Handler<
    RouterEnv,
    string,
    {
      in: { param: Record<string, string>; json: unknown };
      out: { param: { id: string }; json: z.infer<typeof wire.ProtectedRejoinBodySchema> };
    }
  > =>
  async (c) => {
    const viewer = await openTo(deps, c);
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    await askAgain(deps, viewer, id, body);
    return c.body(null, 204);
  };

/** `GET /v1/messages/{id}/state`: looks an id up, however old it is. */
const getMessageStateRoute = protectedRoute({
  method: 'get',
  path: '/messages/{id}/state',
  operationId: 'getMessageState',
  says: 'Whether it is stored, and where.',
  rateLimit: 'protected.read',
  params: wire.ProtectedIdParamsSchema,
  answer: wire.ProtectedMessageStateSchema,
  errors: ['not_found'],
});

const getMessageStateHandler =
  (
    deps: Deps,
  ): Handler<
    RouterEnv,
    string,
    {
      in: { param: Record<string, string> };
      out: { param: { id: string } };
    }
  > =>
  async (c) => {
    const viewer = await openTo(deps, c);
    const { id } = c.req.valid('param');
    return respond(c, wire.ProtectedMessageStateSchema, await readMessageState(deps, viewer, id));
  };

export const chatsRoutes: readonly (readonly [ApiRoute, (deps: Deps) => Handler<RouterEnv>])[] = [
  [startProtectedChatRoute, startProtectedChatHandler],
  [keepChatTreeRoute, keepChatTreeHandler],
  [listChatQueuesRoute, listChatQueuesHandler],
  [readChatEnvelopesRoute, readChatEnvelopesHandler],
  [markChatFetchedRoute, markChatFetchedHandler],
  [listChatPeopleRoute, listChatPeopleHandler],
  [sendChatTextRoute, sendChatTextHandler],
  [markChatReadRoute, markChatReadHandler],
  [clearChatRoute, clearChatHandler],
  [removeChatTextRoute, removeChatTextHandler],
  [changeChatGroupRoute, changeChatGroupHandler],
  [getChatInvitationRoute, getChatInvitationHandler],
  [takeChatInvitationRoute, takeChatInvitationHandler],
  [startChatPeriodRoute, startChatPeriodHandler],
  [askChatRejoinRoute, askChatRejoinHandler],
  [getMessageStateRoute, getMessageStateHandler],
];
