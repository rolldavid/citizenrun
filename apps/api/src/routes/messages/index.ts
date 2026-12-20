import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Deps } from '../../deps.ts';
import { registerRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv, RouteContext } from '../../router.ts';
import { getConversationHandler, getConversationRoute } from './get-conversation.ts';
import {
  getUnreadMessageCountsHandler,
  getUnreadMessageCountsRoute,
} from './get-unread-message-counts.ts';
import { listConversationsHandler, listConversationsRoute } from './list-conversations.ts';
import { listMessagesHandler, listMessagesRoute } from './list-messages.ts';
import { lookupConversationHandler, lookupConversationRoute } from './lookup-conversation.ts';
import { sendMessageHandler, sendMessageRoute } from './send-message.ts';
import { startConversationHandler, startConversationRoute } from './start-conversation.ts';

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
  registerRoute(router, getUnreadMessageCountsRoute, getUnreadMessageCountsHandler(deps), ctx);
};
