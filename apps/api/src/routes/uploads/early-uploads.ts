import type { Handler } from 'hono';
import { ErrorEnvelopeSchema, ReadyUploadBodySchema, UploadParamsSchema } from '@citizenrun/shared';
import type { ReadyUploadBody, UploadParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { discardUpload, readyUpload } from '../../services/uploads/early-uploads.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-UPL-02 `POST /v1/uploads/:id/ready`: the file has arrived and is processed before its post. */
export const readyUploadRoute = defineRoute({
  method: 'post',
  path: '/uploads/{id}/ready',
  operationId: 'readyUpload',
  tags: ['uploads'],
  request: {
    params: UploadParamsSchema,
    body: {
      required: true,
      content: { 'application/json': { schema: ReadyUploadBodySchema } },
    },
  },
  responses: {
    204: { description: 'The file is being processed, or already was.' },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description:
        'Onboarding is not finished, the request-forgery check failed, the account is suspended, or posting or uploads are paused.',
      content: ERROR_RESPONSE,
    },
    404: { description: 'The viewer has no post upload with that id.', content: ERROR_RESPONSE },
    409: {
      description: 'The post exists, or the file was announced for another post.',
      content: ERROR_RESPONSE,
    },
    422: {
      description: 'The post id is outside its time window, or the upload cannot be used.',
      content: ERROR_RESPONSE,
    },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'onboarded', rateLimit: 'uploads.ready' },
  errors: [
    'invalid_request',
    'unauthenticated',
    'onboarding_incomplete',
    'origin_rejected',
    'account_suspended',
    'posting_paused',
    'uploads_paused',
    'not_found',
    'id_conflict',
    'id_out_of_window',
    'upload_invalid',
    'rate_limited',
  ],
});

/** E-UPL-03 `DELETE /v1/uploads/:id`: a post's file is thrown away before it is used. */
export const discardUploadRoute = defineRoute({
  method: 'delete',
  path: '/uploads/{id}',
  operationId: 'discardUpload',
  tags: ['uploads'],
  request: { params: UploadParamsSchema },
  responses: {
    204: { description: 'The file is thrown away.' },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description: 'The request-forgery check failed, or the account is suspended.',
      content: ERROR_RESPONSE,
    },
    404: { description: 'The viewer has no post upload with that id.', content: ERROR_RESPONSE },
    422: { description: 'The file is in a post.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'user', rateLimit: 'uploads.discard' },
  errors: [
    'invalid_request',
    'unauthenticated',
    'origin_rejected',
    'account_suspended',
    'not_found',
    'upload_invalid',
    'rate_limited',
  ],
});

type ReadyUploadInput = {
  in: { param: Record<string, string>; json: unknown };
  out: { param: UploadParams; json: ReadyUploadBody };
};
type DiscardUploadInput = {
  in: { param: Record<string, string> };
  out: { param: UploadParams };
};

/** The handler of E-UPL-02. */
export function readyUploadHandler(deps: Deps): Handler<RouterEnv, string, ReadyUploadInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { postId } = c.req.valid('json');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    await readyUpload(deps, viewer, { uploadId: id, postId });
    return c.body(null, 204);
  };
}

/** The handler of E-UPL-03. */
export function discardUploadHandler(deps: Deps): Handler<RouterEnv, string, DiscardUploadInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    await discardUpload(deps, viewer, id);
    return c.body(null, 204);
  };
}
