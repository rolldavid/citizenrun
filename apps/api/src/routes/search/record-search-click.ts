import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  RecordSearchClickBodySchema,
  RecordSearchClickParamsSchema,
} from '@citizenrun/shared';
import type { RecordSearchClickBody, RecordSearchClickParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { recordSearchClick } from '../../services/search/record-search-click.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-EXP-05 `POST /v1/search/:searchId/click`: records the office tapped from a search (D-406). */
export const recordSearchClickRoute = defineRoute({
  method: 'post',
  path: '/search/{searchId}/click',
  operationId: 'recordSearchClick',
  tags: ['explore'],
  request: {
    params: RecordSearchClickParamsSchema,
    body: {
      required: true,
      content: { 'application/json': { schema: RecordSearchClickBodySchema } },
    },
  },
  responses: {
    204: { description: 'The click is recorded, or the search already has its first click.' },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description: 'The request-forgery check failed, or the account is suspended.',
      content: ERROR_RESPONSE,
    },
    404: {
      description: 'The searchId is not a valid, unexpired token, or its search is gone.',
      content: ERROR_RESPONSE,
    },
    422: { description: 'The search did not show the office.', content: ERROR_RESPONSE },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'user', rateLimit: 'search_click' },
  errors: [
    'invalid_request',
    'unauthenticated',
    'client_header_required',
    'upgrade_required',
    'origin_rejected',
    'account_suspended',
    'not_found',
    'not_in_results',
    'rate_limited',
  ],
});

type RecordSearchClickInput = {
  in: { param: Record<string, string>; json: unknown };
  out: { param: RecordSearchClickParams; json: RecordSearchClickBody };
};

/** The handler of E-EXP-05: answers 204 with no body. Nothing about the viewer is written. */
export function recordSearchClickHandler(
  deps: Deps,
): Handler<RouterEnv, string, RecordSearchClickInput> {
  return async (c) => {
    const { searchId } = c.req.valid('param');
    const { officeId } = c.req.valid('json');
    await recordSearchClick(
      { db: deps.db, keyRing: deps.keyRing },
      { searchId, officeId, now: deps.clock.now() },
    );
    return c.body(null, 204);
  };
}
