import type { Handler } from 'hono';
import {
  ChatCursorQuerySchema,
  ErrorEnvelopeSchema,
  RoomParamsSchema,
  SentInvitationsPageSchema,
} from '@citizenrun/shared';
import type { ChatCursorQuery, RoomParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { listSentInvitations } from '../../services/rooms/groups.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** `GET /v1/rooms/{id}/invitations`: the open invitations of a group. */
export const listSentInvitationsRoute = defineRoute({
  method: 'get',
  path: '/rooms/{id}/invitations',
  operationId: 'listSentInvitations',
  tags: ['rooms'],
  request: { params: RoomParamsSchema, query: ChatCursorQuerySchema },
  responses: {
    200: {
      description: 'The invitations as those who run the group see them.',
      content: { 'application/json': { schema: SentInvitationsPageSchema } },
    },
    400: {
      description: 'The request is not valid, or the client header is missing.',
      content: ERROR_RESPONSE,
    },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: { description: 'Onboarding is not finished.', content: ERROR_RESPONSE },
    404: { description: 'Nothing with that id is open to the viewer.', content: ERROR_RESPONSE },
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
  meta: { auth: 'onboarded', rateLimit: 'rooms.read' },
  errors: [
    'invalid_request',
    'client_header_required',
    'unauthenticated',
    'onboarding_incomplete',
    'invalid_cursor',
    'not_found',
    'upgrade_required',
    'rate_limited',
    'unavailable',
  ],
});

type Input = {
  in: { param: Record<string, string>; query: Record<string, string> };
  out: { param: RoomParams; query: ChatCursorQuery };
};

/** The handler of `GET /v1/rooms/{id}/invitations`. */
export function listSentInvitationsHandler(deps: Deps): Handler<RouterEnv, string, Input> {
  return async (c) => {
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const now = deps.clock.now();
    const actor = { userId: viewer.userId, createdAt: viewer.createdAt };
    const { id } = c.req.valid('param');
    const { cursor } = c.req.valid('query');
    return respond(
      c,
      SentInvitationsPageSchema,
      await listSentInvitations(deps, { actor, id, now, cursor }),
    );
  };
}
