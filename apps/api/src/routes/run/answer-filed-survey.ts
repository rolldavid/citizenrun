import type { Handler } from 'hono';
import { AnswerFiledSurveyBodySchema, ErrorEnvelopeSchema } from '@citizenrun/shared';
import type { AnswerFiledSurveyBody } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { answerFiledSurvey } from '../../services/run/answer-filed-survey.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-RUN-06 `POST /v1/surveys/filed-using-app`: one anonymous answer to the monthly tally. */
export const answerFiledSurveyRoute = defineRoute({
  method: 'post',
  path: '/surveys/filed-using-app',
  operationId: 'answerFiledSurvey',
  tags: ['run'],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: AnswerFiledSurveyBodySchema } },
    },
  },
  responses: {
    204: { description: 'The answer is counted; nothing ties it to the viewer.' },
    400: {
      description: 'The request is not valid, or the client header is missing.',
      content: ERROR_RESPONSE,
    },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description: 'The request-forgery check failed, or the account is suspended.',
      content: ERROR_RESPONSE,
    },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'user', rateLimit: 'survey' },
  errors: [
    'invalid_request',
    'client_header_required',
    'unauthenticated',
    'origin_rejected',
    'account_suspended',
    'upgrade_required',
    'rate_limited',
  ],
});

type AnswerFiledSurveyInput = {
  in: { json: unknown };
  out: { json: AnswerFiledSurveyBody };
};

/** The handler of E-RUN-06. The answer is never logged. */
export function answerFiledSurveyHandler(
  deps: Deps,
): Handler<RouterEnv, string, AnswerFiledSurveyInput> {
  return async (c) => {
    const body = c.req.valid('json');
    await answerFiledSurvey(deps, { body, now: deps.clock.now() });
    return c.body(null, 204);
  };
}
