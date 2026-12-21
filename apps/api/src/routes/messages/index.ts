import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Deps } from '../../deps.ts';
import { registerRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv, RouteContext } from '../../router.ts';
import { acceptConversationHandler, acceptConversationRoute } from './accept-conversation.ts';
import { declineConversationHandler, declineConversationRoute } from './decline-conversation.ts';
import { deleteConversationHandler, deleteConversationRoute } from './delete-conversation.ts';
import { getConversationHandler, getConversationRoute } from './get-conversation.ts';
import {
  getUnreadMessageCountsHandler,
  getUnreadMessageCountsRoute,
} from './get-unread-message-counts.ts';
import { listConversationsHandler, listConversationsRoute } from './list-conversations.ts';
import { listMessagesHandler, listMessagesRoute } from './list-messages.ts';
import { lookupConversationHandler, lookupConversationRoute } from './lookup-conversation.ts';
import {
  markConversationReadHandler,
  markConversationReadRoute,
} from './mark-conversation-read.ts';
import { removeMessageHandler, removeMessageRoute } from './remove-message.ts';
import { sendMessageHandler, sendMessageRoute } from './send-message.ts';
import { startConversationHandler, startConversationRoute } from './start-conversation.ts';
import { updateConversationHandler, updateConversationRoute } from './update-conversation.ts';

type AreaRegistration = (router: OpenAPIHono<RouterEnv>, deps: Deps, ctx: RouteContext) => void;

/** Attaches the message routes (E-MSG) to the `/v1` router. Registration reads nothing from `deps`. */
export const registerMessageRoutes: AreaRegistration = (router, deps, ctx) => {
  registerRoute(router, listConversationsRoute, listConversationsHandler(deps), ctx);
  registerRoute(router, startConversationRoute, startConversationHandler(deps), ctx);
  // `/conversations/with/{userId}` before `/conversations/{id}`.
  registerRoute(router, lookupConversationRoute, lookupConversationHandler(deps), ctx);
  registerRoute(router, getConversationRoute, getConversationHandler(deps), ctx);
  registerRoute(router, listMessagesRoute, listMessagesHandler(deps), ctx);
  registerRoute(router, sendMessageRoute, sendMessageHandler(deps), ctx);
  registerRoute(router, updateConversationRoute, updateConversationHandler(deps), ctx);
  registerRoute(router, deleteConversationRoute, deleteConversationHandler(deps), ctx);
  registerRoute(router, acceptConversationRoute, acceptConversationHandler(deps), ctx);
  registerRoute(router, declineConversationRoute, declineConversationHandler(deps), ctx);
  registerRoute(router, markConversationReadRoute, markConversationReadHandler(deps), ctx);
  registerRoute(router, getUnreadMessageCountsRoute, getUnreadMessageCountsHandler(deps), ctx);
  registerRoute(router, removeMessageRoute, removeMessageHandler(deps), ctx);
};
