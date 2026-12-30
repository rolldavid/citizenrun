import type { Handler } from 'hono';
import { ErrorEnvelopeSchema, RoomParamsSchema, TransferGroupBodySchema } from '@citizenrun/shared';
import type { RoomParams, TransferGroupBody } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { giveGroup } from '../../services/rooms/groups.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** `POST /v1/rooms/{id}/transfer`: puts a group into other hands. */
export const transferGroupRoute = defineRoute({
  method: 'post',
  path: '/rooms/{id}/transfer',
  operationId: 'transferGroup',
  tags: ['rooms'],
  request: {
    params: RoomParamsSchema,
    body: { required: true, content: { 'application/json': { schema: TransferGroupBodySchema } } },
  },
  responses: {
    204: { description: 'The group has its new owner.' },
    400: {
      description: 'The request is not valid, or the client header is missing.',
      content: ERROR_RESPONSE,
    },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description:
        'Onboarding is not finished, the request-forgery check failed, or the account is suspended.',
      content: ERROR_RESPONSE,
    },
    404: { description: 'Nothing with that id is open to the viewer.', content: ERROR_RESPONSE },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: {
      description: 'Too many requests, or the daily limit is reached.',
      content: ERROR_RESPONSE,
    },
    503: {
      description: 'The room is busy or sending is paused; `Retry-After` says when to try again.',
      content: ERROR_RESPONSE,
    },
  },
  meta: { auth: 'onboarded', rateLimit: 'rooms.write' },
  errors: [
    'invalid_request',
    'client_header_required',
    'unauthenticated',
    'onboarding_incomplete',
    'origin_rejected',
    'account_suspended',
    'not_found',
    'unavailable',
    'payload_too_large',
    'upgrade_required',
    'rate_limited',
  ],
});

type Input = {
  in: { param: Record<string, string>; json: unknown };
  out: { param: RoomParams; json: TransferGroupBody };
};

/** The handler of `POST /v1/rooms/{id}/transfer`. */
export function transferGroupHandler(deps: Deps): Handler<RouterEnv, string, Input> {
  return async (c) => {
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const now = deps.clock.now();
    const actor = { userId: viewer.userId, createdAt: viewer.createdAt };
    const { id } = c.req.valid('param');
    const json = c.req.valid('json');
    await giveGroup(deps, { actor, id, now }, json.toRef);
    return c.body(null, 204);
  };
}
