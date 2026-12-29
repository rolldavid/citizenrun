import type { Handler } from 'hono';
import {
  AttachmentLinksBodySchema,
  AttachmentLinksResponseSchema,
  ErrorEnvelopeSchema,
} from '@citizenrun/shared';
import type { AttachmentLinksBody } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { attachmentLinks } from '../../services/rooms/attachments.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** `POST /v1/chat-attachments/links`: opens photos, videos and files of the viewer's chats. */
export const createAttachmentLinksRoute = defineRoute({
  method: 'post',
  path: '/chat-attachments/links',
  operationId: 'createAttachmentLinks',
  tags: ['rooms'],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: AttachmentLinksBodySchema } },
    },
  },
  responses: {
    200: {
      description: 'A short link for each one the viewer may open; the others are left out.',
      content: { 'application/json': { schema: AttachmentLinksResponseSchema } },
    },
    400: {
      description: 'The request is not valid, or the client header is missing.',
      content: ERROR_RESPONSE,
    },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: { description: 'Onboarding is not finished.', content: ERROR_RESPONSE },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
    503: {
      description: 'The rooms are busy; `Retry-After` says when to try again.',
      content: ERROR_RESPONSE,
    },
  },
  meta: { auth: 'onboarded', rateLimit: 'chats.links' },
  errors: [
    'invalid_request',
    'client_header_required',
    'unauthenticated',
    'onboarding_incomplete',
    'upgrade_required',
    'rate_limited',
    'unavailable',
  ],
});

type Input = {
  in: { json: unknown };
  out: { json: AttachmentLinksBody };
};

/** The handler of `POST /v1/chat-attachments/links`. */
export function createAttachmentLinksHandler(deps: Deps): Handler<RouterEnv, string, Input> {
  return async (c) => {
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const { items } = c.req.valid('json');
    const links = await attachmentLinks(deps, {
      viewerId: viewer.userId,
      items,
      now: deps.clock.now(),
    });
    // The links open what only this person may see: nothing on the way keeps them.
    c.header('Cache-Control', 'no-store');
    return respond(c, AttachmentLinksResponseSchema, links);
  };
}
