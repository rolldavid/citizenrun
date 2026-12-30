import type { Handler } from 'hono';
import {
  DiscussionParamsSchema,
  ErrorEnvelopeSchema,
  ReportDiscussionBodySchema,
  ReportDiscussionResponseSchema,
} from '@citizenrun/shared';
import type { DiscussionParams, ReportDiscussionBody } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { reportDiscussion } from '../../services/safety/report-room.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** `POST /v1/discussions/{kind}/{id}/report`: reports a discussion from the page of its record. */
export const reportDiscussionRoute = defineRoute({
  method: 'post',
  path: '/discussions/{kind}/{id}/report',
  operationId: 'reportDiscussion',
  tags: ['rooms'],
  request: {
    params: DiscussionParamsSchema,
    body: {
      required: true,
      content: { 'application/json': { schema: ReportDiscussionBodySchema } },
    },
  },
  responses: {
    202: {
      description: 'The report was received. The answer is the same whatever it is about.',
      content: { 'application/json': { schema: ReportDiscussionResponseSchema } },
    },
    400: {
      description: 'The request is not valid, or the client header is missing.',
      content: ERROR_RESPONSE,
    },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description: 'The request-forgery check failed, or the account is suspended.',
      content: ERROR_RESPONSE,
    },
    404: { description: 'That record has no public page.', content: ERROR_RESPONSE },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: {
      description: 'The daily report limit is reached, or too many requests.',
      content: ERROR_RESPONSE,
    },
    503: {
      description: 'The rooms are busy; `Retry-After` says when to try again.',
      content: ERROR_RESPONSE,
    },
  },
  meta: { auth: 'user', rateLimit: 'report.create' },
  errors: [
    'invalid_request',
    'client_header_required',
    'unauthenticated',
    'origin_rejected',
    'account_suspended',
    'not_found',
    'daily_limit_reached',
    'upgrade_required',
    'rate_limited',
    'unavailable',
  ],
});

type Input = {
  in: { param: Record<string, string>; json: unknown };
  out: { param: DiscussionParams; json: ReportDiscussionBody };
};

/** The handler of `POST /v1/discussions/{kind}/{id}/report`. */
export function reportDiscussionHandler(deps: Deps): Handler<RouterEnv, string, Input> {
  return async (c) => {
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    await reportDiscussion(
      deps,
      { userId: viewer.userId, createdAt: viewer.createdAt },
      { subject: c.req.valid('param'), body: c.req.valid('json'), addrHash: c.get('addrHash') },
    );
    return respond(c, ReportDiscussionResponseSchema, { received: true as const }, 202);
  };
}
