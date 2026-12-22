import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  PersonDetailSchema,
  SetPersonPhotoBodySchema,
  SetPersonPhotoParamsSchema,
} from '@citizenrun/shared';
import type { SetPersonPhotoBody, SetPersonPhotoParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { setPersonPhoto } from '../../services/people/set-person-photo.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-PPL-07 `PUT /v1/people/:id/photo`: the claimed owner's photo, shown once it passes screening. */
export const setPersonPhotoRoute = defineRoute({
  method: 'put',
  path: '/people/{id}/photo',
  operationId: 'setPersonPhoto',
  tags: ['people'],
  request: {
    params: SetPersonPhotoParamsSchema,
    body: {
      required: true,
      content: { 'application/json': { schema: SetPersonPhotoBodySchema } },
    },
  },
  responses: {
    200: {
      description: 'The person with the current photo unchanged and the new one pending.',
      content: { 'application/json': { schema: PersonDetailSchema } },
    },
    400: {
      description: 'The request is not valid, or the client header is missing.',
      content: ERROR_RESPONSE,
    },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description:
        "Onboarding is not finished, the viewer is not the person's claimed owner, candidate tools are off in the person's state, the request-forgery check failed, or the account is suspended.",
      content: ERROR_RESPONSE,
    },
    404: {
      description: 'No person has that id, or the person has no profile.',
      content: ERROR_RESPONSE,
    },
    422: {
      description:
        "The upload is not the viewer's person photo, was already used, or its object is gone.",
      content: ERROR_RESPONSE,
    },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'onboarded', rateLimit: 'people_write' },
  errors: [
    'invalid_request',
    'client_header_required',
    'unauthenticated',
    'onboarding_incomplete',
    'origin_rejected',
    'account_suspended',
    'forbidden',
    'candidate_tools_off',
    'not_found',
    'upload_invalid',
    'upgrade_required',
    'rate_limited',
  ],
});

type SetPersonPhotoInput = {
  in: { param: Record<string, string>; json: unknown };
  out: { param: SetPersonPhotoParams; json: SetPersonPhotoBody };
};

/** The handler of E-PPL-07. The upload key is never logged. */
export function setPersonPhotoHandler(deps: Deps): Handler<RouterEnv, string, SetPersonPhotoInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { uploadKey } = c.req.valid('json');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const detail = await setPersonPhoto(deps, {
      viewerId: viewer.userId,
      personId: id,
      uploadKey,
      now: deps.clock.now(),
    });
    return respond(c, PersonDetailSchema, detail);
  };
}
