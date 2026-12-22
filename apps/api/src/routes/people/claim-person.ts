import type { Handler, MiddlewareHandler } from 'hono';
import {
  ApiError,
  ClaimPersonBodySchema,
  ClaimPersonParamsSchema,
  ClaimPersonResponseSchema,
  ErrorEnvelopeSchema,
} from '@citizenrun/shared';
import type { ClaimPersonBody, ClaimPersonParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { claimPerson } from '../../services/people/claim-person.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-PPL-05 `POST /v1/people/:id/claims`: a claim on a candidate's profile, waiting for an admin. */
export const claimPersonRoute = defineRoute({
  method: 'post',
  path: '/people/{id}/claims',
  operationId: 'claimPerson',
  tags: ['people'],
  request: {
    params: ClaimPersonParamsSchema,
    body: {
      required: true,
      content: { 'application/json': { schema: ClaimPersonBodySchema } },
    },
  },
  responses: {
    201: {
      description: 'The pending claim, its code and the address to email the code to.',
      content: { 'application/json': { schema: ClaimPersonResponseSchema } },
    },
    400: {
      description: 'The request is not valid, or the client header is missing.',
      content: ERROR_RESPONSE,
    },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description:
        "Onboarding is not finished, the request-forgery check failed, the account is suspended, or candidate tools are off in the person's state.",
      content: ERROR_RESPONSE,
    },
    404: {
      description: 'No person has that id, or the person has no profile.',
      content: ERROR_RESPONSE,
    },
    409: {
      description:
        'The person is already claimed, the viewer already owns a person, or the viewer has a claim pending.',
      content: ERROR_RESPONSE,
    },
    422: {
      description:
        "The website is not a safe https link, the sender address is not at the website's domain, the account is under a day old, or the person has no candidacy.",
      content: ERROR_RESPONSE,
    },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: {
      description: 'Three claims in 30 days, or too many requests.',
      content: ERROR_RESPONSE,
    },
    503: { description: 'Claims are off.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'onboarded', rateLimit: 'claim' },
  errors: [
    'invalid_request',
    'client_header_required',
    'unauthenticated',
    'onboarding_incomplete',
    'origin_rejected',
    'account_suspended',
    'unavailable',
    'not_found',
    'candidate_tools_off',
    'link_invalid',
    'claim_email_domain_mismatch',
    'account_too_new',
    'not_a_candidate',
    'already_claimed',
    'already_owner',
    'claim_pending',
    'claim_limit',
    'upgrade_required',
    'rate_limited',
  ],
});

/**
 * Claims are off while the claims address is unset (D-798): 503 `unavailable` after the session
 * and onboarding checks and before the body is read, so nothing is validated or written.
 */
export function claimsOpenMiddleware(deps: Deps): MiddlewareHandler<RouterEnv> {
  return async (_c, next) => {
    if (deps.env.CLAIMS_EMAIL === null) {
      throw new ApiError('unavailable');
    }
    await next();
  };
}

type ClaimPersonInput = {
  in: { param: Record<string, string>; json: unknown };
  out: { param: ClaimPersonParams; json: ClaimPersonBody };
};

/** The handler of E-PPL-05. The body is never logged. */
export function claimPersonHandler(deps: Deps): Handler<RouterEnv, string, ClaimPersonInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const claim = await claimPerson(deps, {
      viewer: { userId: viewer.userId, createdAt: viewer.createdAt },
      personId: id,
      body,
      now: deps.clock.now(),
    });
    return respond(c, ClaimPersonResponseSchema, claim, 201);
  };
}
