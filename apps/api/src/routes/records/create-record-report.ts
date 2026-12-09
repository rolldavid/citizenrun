import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  RecordReportCreatedSchema,
  RecordReportInputSchema,
} from '@citizenrun/shared';
import type { RecordReportInput } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { createAppReport } from '../../services/records/create-report.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-REC-05 `POST /v1/record-reports`: a sourced dispute on a record or money item, held at once. */
export const createRecordReportRoute = defineRoute({
  method: 'post',
  path: '/record-reports',
  operationId: 'createRecordReport',
  tags: ['records'],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: RecordReportInputSchema } },
    },
  },
  responses: {
    201: {
      description: 'The report is stored, with its hold when the source places one.',
      content: { 'application/json': { schema: RecordReportCreatedSchema } },
    },
    400: {
      description:
        'The request is not valid, the target does not take the reason, or a measure is named on a target that is not a claim.',
      content: ERROR_RESPONSE,
    },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description:
        'Onboarding is not finished, the request-forgery check failed, or the account is suspended.',
      content: ERROR_RESPONSE,
    },
    404: {
      description: 'The target does not resolve, or its item does not show.',
      content: ERROR_RESPONSE,
    },
    409: {
      description:
        'A report on the measure was rejected in the last 30 days with the same official page.',
      content: ERROR_RESPONSE,
    },
    422: {
      description:
        'The account is under a day old, the link is not a safe https link, or its host is not an official source for the target.',
      content: ERROR_RESPONSE,
    },
    429: {
      description: 'The daily report limit is reached, or too many requests.',
      content: ERROR_RESPONSE,
    },
  },
  meta: { auth: 'onboarded', rateLimit: 'record.report' },
  errors: [
    'invalid_request',
    'unauthenticated',
    'onboarding_incomplete',
    'origin_rejected',
    'account_suspended',
    'not_found',
    'account_too_new',
    'link_invalid',
    'source_not_official',
    'measure_recently_reviewed',
    'daily_limit_reached',
    'rate_limited',
  ],
});

type CreateRecordReportInput = {
  in: { json: unknown };
  out: { json: RecordReportInput };
};

/**
 * The handler of E-REC-05. The router sends it with `Cache-Control: no-store`; the cited link, the
 * note and the measure key are never logged.
 */
export function createRecordReportHandler(
  deps: Deps,
): Handler<RouterEnv, string, CreateRecordReportInput> {
  return async (c) => {
    const body = c.req.valid('json');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const created = await createAppReport(deps, { viewer, body, now: deps.clock.now() });
    return respond(c, RecordReportCreatedSchema, created, 201);
  };
}
