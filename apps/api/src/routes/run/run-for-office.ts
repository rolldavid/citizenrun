import type { Handler } from 'hono';
import {
  DeclarationDetailSchema,
  ErrorEnvelopeSchema,
  RunForOfficeBodySchema,
  RunForOfficeParamsSchema,
} from '@citizenrun/shared';
import type { RunForOfficeBody, RunForOfficeParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { runViewerOf } from '../../services/run/declaration-view.ts';
import { runForOffice } from '../../services/run/declarations.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-RUN-01 `POST /v1/offices/:id/run`: a private declaration, or the open one. */
export const runForOfficeRoute = defineRoute({
  method: 'post',
  path: '/offices/{id}/run',
  operationId: 'runForOffice',
  tags: ['run'],
  request: {
    params: RunForOfficeParamsSchema,
    body: {
      required: false,
      content: { 'application/json': { schema: RunForOfficeBodySchema } },
    },
  },
  responses: {
    200: {
      description: 'The open declaration of the office, with its run plan.',
      content: { 'application/json': { schema: DeclarationDetailSchema } },
    },
    201: {
      description: 'A new private declaration, with its run plan.',
      content: { 'application/json': { schema: DeclarationDetailSchema } },
    },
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
    404: {
      description: 'No office has that id, or `insteadOf` names no open declaration of the viewer.',
      content: ERROR_RESPONSE,
    },
    422: {
      description:
        'The office is retired or cannot be run for, the ballot line is not one it takes, or the viewer runs for as many offices as one account may.',
      content: ERROR_RESPONSE,
    },
    429: {
      description: 'The daily Run limit of a new account is reached, or too many requests.',
      content: ERROR_RESPONSE,
    },
  },
  meta: { auth: 'onboarded', rateLimit: 'run_write' },
  errors: [
    'invalid_request',
    'client_header_required',
    'unauthenticated',
    'onboarding_incomplete',
    'origin_rejected',
    'account_suspended',
    'not_found',
    'office_retired',
    'office_not_runnable',
    'ballot_line_invalid',
    'daily_limit_reached',
    'run_limit_reached',
    'rate_limited',
  ],
});

type RunForOfficeInput = {
  in: { param: Record<string, string>; json: unknown };
  out: { param: RunForOfficeParams; json: RunForOfficeBody };
};

/** The handler of E-RUN-01; an absent body or line means null. The line is never logged. */
export function runForOfficeHandler(deps: Deps): Handler<RouterEnv, string, RunForOfficeInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    const viewer = runViewerOf(c.get('viewer'), c.get('client')?.value.platform ?? null);
    const now = deps.clock.now();
    const { created, detail } = await runForOffice(
      deps,
      viewer,
      id,
      { ballotLine: body.ballotLine ?? null, insteadOf: body.insteadOf ?? null },
      now,
    );
    return respond(c, DeclarationDetailSchema, detail, created ? 201 : 200);
  };
}
