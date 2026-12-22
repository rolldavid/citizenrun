import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  PersonDetailSchema,
  UpdatePersonLinksBodySchema,
  UpdatePersonLinksParamsSchema,
} from '@citizenrun/shared';
import type { UpdatePersonLinksBody, UpdatePersonLinksParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { updatePersonLinks } from '../../services/people/update-person-links.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-PPL-06 `PATCH /v1/people/:id/links`: the claimed owner's links, waiting for an admin. */
export const updatePersonLinksRoute = defineRoute({
  method: 'patch',
  path: '/people/{id}/links',
  operationId: 'updatePersonLinks',
  tags: ['people'],
  request: {
    params: UpdatePersonLinksParamsSchema,
    body: {
      required: true,
      content: { 'application/json': { schema: UpdatePersonLinksBodySchema } },
    },
  },
  responses: {
    200: {
      description:
        'The person, with the proposed links in pendingLinks; the live links are unchanged.',
      content: { 'application/json': { schema: PersonDetailSchema } },
    },
    400: {
      description: 'The request is not valid, or the client header is missing.',
      content: ERROR_RESPONSE,
    },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description:
        "The viewer is not the person's claimed owner, candidate tools are off in the person's state, the request-forgery check failed, or the account is suspended.",
      content: ERROR_RESPONSE,
    },
    404: {
      description: 'No person has that id, or the person has no profile.',
      content: ERROR_RESPONSE,
    },
    422: { description: 'A link is not a safe https link.', content: ERROR_RESPONSE },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'user', rateLimit: 'links' },
  errors: [
    'invalid_request',
    'client_header_required',
    'unauthenticated',
    'origin_rejected',
    'account_suspended',
    'forbidden',
    'candidate_tools_off',
    'not_found',
    'link_invalid',
    'upgrade_required',
    'rate_limited',
  ],
});

type UpdatePersonLinksInput = {
  in: { param: Record<string, string>; json: unknown };
  out: { param: UpdatePersonLinksParams; json: UpdatePersonLinksBody };
};

/** The handler of E-PPL-06. The links are never fetched. */
export function updatePersonLinksHandler(
  deps: Deps,
): Handler<RouterEnv, string, UpdatePersonLinksInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const detail = await updatePersonLinks(deps, {
      viewerId: viewer.userId,
      personId: id,
      body,
      now: deps.clock.now(),
    });
    return respond(c, PersonDetailSchema, detail);
  };
}
