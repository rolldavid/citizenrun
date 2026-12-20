import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  MarkConversationReadBodySchema,
  MarkConversationReadParamsSchema,
} from '@citizenrun/shared';
import type { MarkConversationReadBody, MarkConversationReadParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { markConversationRead } from '../../services/messages/state.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-MSG-09 `POST /v1/conversations/:id/read`: moves the viewer's read marker forward. */
export const markConversationReadRoute = defineRoute({
  method: 'post',
  path: '/conversations/{id}/read',
  operationId: 'markConversationRead',
  tags: ['messages'],
  request: {
    params: MarkConversationReadParamsSchema,
    body: {
      required: true,
      content: { 'application/json': { schema: MarkConversationReadBodySchema } },
    },
  },
  responses: {
    204: { description: 'The read marker is at that message or newer.' },
    400: {
      description: 'The request is not valid, or the message is not one the viewer may see here.',
      content: ERROR_RESPONSE,
    },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description:
        'Onboarding is not finished, the request-forgery check failed, or the account is suspended.',
      content: ERROR_RESPONSE,
    },
    404: {
      description: 'No conversation the viewer may see has that id.',
      content: ERROR_RESPONSE,
    },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'onboarded', rateLimit: 'messages.write' },
  errors: [
    'invalid_request',
    'client_header_required',
    'unauthenticated',
    'onboarding_incomplete',
    'origin_rejected',
    'account_suspended',
    'not_found',
    'upgrade_required',
    'rate_limited',
  ],
});

type MarkConversationReadInput = {
  in: { param: Record<string, string>; json: unknown };
  out: { param: MarkConversationReadParams; json: MarkConversationReadBody };
};

/** The handler of E-MSG-09. */
export function markConversationReadHandler(
  deps: Deps,
): Handler<RouterEnv, string, MarkConversationReadInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { messageId } = c.req.valid('json');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    await markConversationRead(deps, viewer, id, messageId);
    return c.body(null, 204);
  };
}
