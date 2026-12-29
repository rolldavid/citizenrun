import type { Handler } from 'hono';
import { ChangeIssuesBodySchema, ErrorEnvelopeSchema, IssuePicksSchema } from '@citizenrun/shared';
import type { ChangeIssuesBody } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { changeIssues } from '../../services/me/change-issues.ts';
import { signedInOf } from './get-me.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** `PATCH /v1/me/issues`: likes, unlikes or stars the named issues and keeps every other pick. */
export const changeIssuesRoute = defineRoute({
  method: 'patch',
  path: '/me/issues',
  operationId: 'changeIssues',
  tags: ['me'],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: ChangeIssuesBodySchema } },
    },
  },
  responses: {
    200: {
      description: 'Every issue pick of the account as it stands now.',
      content: { 'application/json': { schema: IssuePicksSchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description: 'The request-forgery check failed, or the account is suspended.',
      content: ERROR_RESPONSE,
    },
    422: { description: 'An issue id is not known.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'user', rateLimit: 'me.issues' },
  errors: [
    'invalid_request',
    'unauthenticated',
    'origin_rejected',
    'account_suspended',
    'unknown_issue',
    'rate_limited',
  ],
});

type ChangeIssuesInput = {
  in: { json: unknown };
  out: { json: ChangeIssuesBody };
};

/** The handler of `PATCH /v1/me/issues`. Issue picks are never logged. */
export function changeIssuesHandler(deps: Deps): Handler<RouterEnv, string, ChangeIssuesInput> {
  return async (c) => {
    const { changes } = c.req.valid('json');
    const { userId } = signedInOf(c);
    return respond(c, IssuePicksSchema, {
      issues: await changeIssues(deps.db, { userId, changes }),
    });
  };
}
