import {
  ProtectedFileBodySchema,
  ProtectedFileLinksBodySchema,
  ProtectedFileLinksSchema,
  ProtectedFileTicketSchema,
} from '@citizenrun/shared';
import type { ProtectedFileBody, ProtectedFileLinksBody } from '@citizenrun/shared';
import type { Handler } from 'hono';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import type { ApiEnv as RouterEnv, ApiRoute } from '../../router.ts';
import { createSealedUpload, linkSealedFiles } from '../../services/protected/files.ts';
import { openTo, protectedRoute } from '../protected-route.ts';

// Files of protected chats. They come and go encrypted, straight between a device and the store of
// objects.

/** `POST /v1/chat-files`: a place for one encrypted file of a size that is said before. */
const createChatFileRoute = protectedRoute({
  method: 'post',
  path: '/chat-files',
  operationId: 'createChatFile',
  says: 'The file, and the form that uploads it.',
  rateLimit: 'protected.files',
  body: ProtectedFileBodySchema,
  answer: ProtectedFileTicketSchema,
  errors: [
    'device_not_active',
    'not_found',
    'request_text_only',
    'request_not_accepted',
    'awaiting_reply',
    'uploads_paused',
    'daily_limit_reached',
  ],
});

const createChatFileHandler =
  (
    deps: Deps,
  ): Handler<RouterEnv, string, { in: { json: unknown }; out: { json: ProtectedFileBody } }> =>
  async (c) => {
    const viewer = await openTo(deps, c);
    const body = c.req.valid('json');
    return respond(c, ProtectedFileTicketSchema, await createSealedUpload(deps, viewer, body));
  };

/** `POST /v1/chat-files/links`: a link to each of these files that the person may open. */
const linkChatFilesRoute = protectedRoute({
  method: 'post',
  path: '/chat-files/links',
  operationId: 'linkChatFiles',
  says: 'The links. A file that is not there or not for this person is left out.',
  rateLimit: 'protected.read',
  body: ProtectedFileLinksBodySchema,
  answer: ProtectedFileLinksSchema,
  errors: ['device_not_active'],
});

const linkChatFilesHandler =
  (
    deps: Deps,
  ): Handler<RouterEnv, string, { in: { json: unknown }; out: { json: ProtectedFileLinksBody } }> =>
  async (c) => {
    const viewer = await openTo(deps, c);
    const body = c.req.valid('json');
    return respond(c, ProtectedFileLinksSchema, await linkSealedFiles(deps, viewer, body));
  };

export const filesRoutes: readonly (readonly [ApiRoute, (deps: Deps) => Handler<RouterEnv>])[] = [
  [createChatFileRoute, createChatFileHandler],
  [linkChatFilesRoute, linkChatFilesHandler],
];
