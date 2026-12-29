import type { Handler } from 'hono';
import {
  CreateReportResponseSchema,
  ErrorEnvelopeSchema,
  ReportInputSchema,
} from '@citizenrun/shared';
import type { ReportInput } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { createReport } from '../../services/safety/create-report.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-SAFE-01 `POST /v1/reports`: one report per reporter and target; a repeat answers the first. */
export const createReportRoute = defineRoute({
  method: 'post',
  path: '/reports',
  operationId: 'createReport',
  tags: ['safety'],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: ReportInputSchema } },
    },
  },
  responses: {
    200: {
      description: 'The reporter already reported this target: the existing report.',
      content: { 'application/json': { schema: CreateReportResponseSchema } },
    },
    201: {
      description: 'The report was stored.',
      content: { 'application/json': { schema: CreateReportResponseSchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description: 'The request-forgery check failed, or the account is suspended.',
      content: ERROR_RESPONSE,
    },
    404: {
      description:
        'No target the reporter may see has that id, or the reporter is not a member of the conversation or room.',
      content: ERROR_RESPONSE,
    },
    422: {
      description:
        "The target is the reporter's own, or the conversation has no message to report.",
      content: ERROR_RESPONSE,
    },
    429: {
      description: 'The daily report limit is reached, or too many requests.',
      content: ERROR_RESPONSE,
    },
    503: {
      description: 'The room is busy; `Retry-After` says when to try again.',
      content: ERROR_RESPONSE,
    },
  },
  meta: { auth: 'user', rateLimit: 'report.create' },
  errors: [
    'invalid_request',
    'unauthenticated',
    'origin_rejected',
    'account_suspended',
    'not_found',
    'cannot_report_self',
    'report_target_empty',
    'daily_limit_reached',
    'rate_limited',
    'unavailable',
  ],
});

type CreateReportInput = {
  in: { json: unknown };
  out: { json: ReportInput };
};

/** The handler of E-SAFE-01. It hands on the context's address hash and never reads the address. */
export function createReportHandler(deps: Deps): Handler<RouterEnv, string, CreateReportInput> {
  return async (c) => {
    const body = c.req.valid('json');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const result = await createReport(
      deps,
      { userId: viewer.userId, createdAt: viewer.createdAt },
      body,
      c.get('addrHash'),
    );
    return respond(c, CreateReportResponseSchema, { id: result.id }, result.created ? 201 : 200);
  };
}
