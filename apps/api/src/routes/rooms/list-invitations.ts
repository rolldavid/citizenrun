import type { Handler } from 'hono';
import {
  ChatCursorQuerySchema,
  ErrorEnvelopeSchema,
  InvitationsPageSchema,
} from '@citizenrun/shared';
import type { ChatCursorQuery } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { listInvitations } from '../../services/rooms/groups.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** `GET /v1/invitations`: what the viewer was invited to. */
export const listInvitationsRoute = defineRoute({
  method: 'get',
  path: '/invitations',
  operationId: 'listInvitations',
  tags: ['rooms'],
  request: { query: ChatCursorQuerySchema },
  responses: {
    200: {
      description: 'The open invitations, the newest first.',
      content: { 'application/json': { schema: InvitationsPageSchema } },
    },
    400: {
      description: 'The request is not valid, or the client header is missing.',
      content: ERROR_RESPONSE,
    },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: { description: 'Onboarding is not finished.', content: ERROR_RESPONSE },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: {
      description: 'Too many requests, or the daily limit is reached.',
      content: ERROR_RESPONSE,
    },
    503: {
      description: 'The rooms are busy; `Retry-After` says when to try again.',
      content: ERROR_RESPONSE,
    },
  },
  meta: { auth: 'onboarded', rateLimit: 'chats.read' },
  errors: [
    'invalid_request',
    'client_header_required',
    'unauthenticated',
    'onboarding_incomplete',
    'invalid_cursor',
    'upgrade_required',
    'rate_limited',
    'unavailable',
  ],
});

type Input = {
  in: { query: Record<string, string> };
  out: { query: ChatCursorQuery };
};

/** The handler of `GET /v1/invitations`. */
export function listInvitationsHandler(deps: Deps): Handler<RouterEnv, string, Input> {
  return async (c) => {
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const now = deps.clock.now();
    const viewerId = viewer.userId;
    const query = c.req.valid('query');
    return respond(
      c,
      InvitationsPageSchema,
      await listInvitations(deps, { viewerId, cursor: query.cursor, now }),
    );
  };
}
