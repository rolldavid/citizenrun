import * as wire from '@citizenrun/messaging/schemas/protected';
import type { Handler } from 'hono';
import { z } from 'zod';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import type { ApiEnv as RouterEnv, ApiRoute } from '../../router.ts';
import {
  beginCopyOf,
  holdPiece,
  readCopy,
  readOlderFronts,
  readOlderKeys,
  readPiecesOfCopy,
  removePieces,
  settlePiece,
  writePieces,
} from '../../services/protected/copy.ts';
import {
  CopyKeysQuerySchema,
  CopyPiecesQuerySchema,
  CopyUploadSchema,
} from '../../services/protected/wire.ts';
import type { CopyKeysQuery, CopyPiecesQuery } from '../../services/protected/wire.ts';
import { COPY_KEYS_BODY_BYTES, openTo, protectedRoute } from '../protected-route.ts';

// The sealed copy of a person's chats: numbered pieces and a key, neither of which the server can read.

/** Pieces with their front, 160 KB at the most (`COPY_WRITE_BYTES`), written in the letters of base64. */
const PIECES_BODY_BYTES = 224 * 1024;
/** A front beside another change, 64 KB at the most, or a thousand numbers with it. */
const FRONT_BODY_BYTES = 192 * 1024;

/** What is sealed is held against the list of the account, and has to name what stands beside it. */
const WRITE_ERRORS = [
  'device_not_active',
  'list_changed',
  'copy_moved',
  'copy_missing',
  'copy_invalid',
] as const;

const NumberParamsSchema = z.object({ number: z.coerce.number().int().min(1).max(2_147_483_647) });

type With<Body> = { in: { json: unknown }; out: { json: Body } };
type WithNumber<Body> = {
  in: { param: Record<string, string>; json: unknown };
  out: { param: { number: number }; json: Body };
};

/** `GET /v1/chat-copy`: the copies this device or this passkey opens. */
const getChatCopyRoute = protectedRoute({
  method: 'get',
  path: '/chat-copy',
  operationId: 'getChatCopy',
  says: 'The copy that counts, then those set aside.',
  rateLimit: 'protected.read',
  answer: wire.ProtectedCopiesSchema,
  errors: ['device_not_active', 'daily_limit_reached'],
});

const getChatCopyHandler =
  (deps: Deps): Handler<RouterEnv> =>
  async (c) => {
    const viewer = await openTo(deps, c);
    return respond(c, wire.ProtectedCopiesSchema, await readCopy(deps, viewer));
  };

/** `POST /v1/chat-copy`: keys without an entry, for a first copy or the next version of its key. */
const beginChatCopyRoute = protectedRoute({
  method: 'post',
  path: '/chat-copy',
  operationId: 'beginChatCopy',
  says: 'The copy has these keys from now on.',
  rateLimit: 'protected.entries',
  bodyLimitBytes: COPY_KEYS_BODY_BYTES,
  body: wire.ProtectedCopyBodySchema,
  errors: [
    'device_not_active',
    'list_changed',
    'wait_after_return',
    'copy_moved',
    'copy_invalid',
    'copy_full',
    'daily_limit_reached',
  ],
});

const beginChatCopyHandler =
  (deps: Deps): Handler<RouterEnv, string, With<z.infer<typeof wire.ProtectedCopyBodySchema>>> =>
  async (c) => {
    const viewer = await openTo(deps, c);
    await beginCopyOf(deps, viewer, c.req.valid('json'));
    return c.body(null, 204);
  };

/** `GET /v1/chat-copy/keys`: older keys of one, for a passkey. */
const listChatCopyKeysRoute = protectedRoute({
  method: 'get',
  path: '/chat-copy/keys',
  operationId: 'listChatCopyKeys',
  says: 'The keys below that version, the newest first.',
  rateLimit: 'protected.read',
  query: CopyKeysQuerySchema,
  answer: wire.ProtectedCopyKeysSchema,
  errors: ['device_not_active', 'not_found'],
});

const listChatCopyKeysHandler =
  (
    deps: Deps,
  ): Handler<
    RouterEnv,
    string,
    { in: { query: Record<string, string> }; out: { query: CopyKeysQuery } }
  > =>
  async (c) => {
    const viewer = await openTo(deps, c);
    const answer = await readOlderKeys(deps, viewer, c.req.valid('query'));
    return respond(c, wire.ProtectedCopyKeysSchema, answer);
  };

/** `GET /v1/chat-copy/fronts`: older front pieces of one. */
const listChatCopyFrontsRoute = protectedRoute({
  method: 'get',
  path: '/chat-copy/fronts',
  operationId: 'listChatCopyFronts',
  says: 'The last front piece of each key below that version, the newest first.',
  rateLimit: 'protected.read',
  query: CopyKeysQuerySchema,
  answer: wire.ProtectedCopyFrontsSchema,
  errors: ['device_not_active', 'not_found'],
});

const listChatCopyFrontsHandler =
  (
    deps: Deps,
  ): Handler<
    RouterEnv,
    string,
    { in: { query: Record<string, string> }; out: { query: CopyKeysQuery } }
  > =>
  async (c) => {
    const viewer = await openTo(deps, c);
    const answer = await readOlderFronts(deps, viewer, c.req.valid('query'));
    return respond(c, wire.ProtectedCopyFrontsSchema, answer);
  };

/** `GET /v1/chat-copy/pieces`: pieces of one, the newest first. */
const listChatCopyPiecesRoute = protectedRoute({
  method: 'get',
  path: '/chat-copy/pieces',
  operationId: 'listChatCopyPieces',
  says: 'The pieces below that number. A large one is a link.',
  rateLimit: 'protected.read',
  query: CopyPiecesQuerySchema,
  answer: wire.ProtectedCopyPiecesSchema,
  errors: ['device_not_active', 'not_found'],
});

const listChatCopyPiecesHandler =
  (
    deps: Deps,
  ): Handler<
    RouterEnv,
    string,
    { in: { query: Record<string, string> }; out: { query: CopyPiecesQuery } }
  > =>
  async (c) => {
    const viewer = await openTo(deps, c);
    const answer = await readPiecesOfCopy(deps, viewer, c.req.valid('query'));
    return respond(c, wire.ProtectedCopyPiecesSchema, answer);
  };

/** `POST /v1/chat-copy/pieces`: small pieces with the front that names them, all of them or none. */
const writeChatCopyPiecesRoute = protectedRoute({
  method: 'post',
  path: '/chat-copy/pieces',
  operationId: 'writeChatCopyPieces',
  says: 'With the front piece, or that alone. They stand in the places of the ones before them.',
  rateLimit: 'protected.copy',
  bodyLimitBytes: PIECES_BODY_BYTES,
  body: wire.ProtectedCopyPiecesBodySchema,
  errors: [...WRITE_ERRORS, 'copy_full', 'daily_limit_reached'],
});

const writeChatCopyPiecesHandler =
  (
    deps: Deps,
  ): Handler<RouterEnv, string, With<z.infer<typeof wire.ProtectedCopyPiecesBodySchema>>> =>
  async (c) => {
    const viewer = await openTo(deps, c);
    await writePieces(deps, viewer, c.req.valid('json'));
    return c.body(null, 204);
  };

/** `POST /v1/chat-copy/pieces/removed`: takes pieces away whole. */
const removeChatCopyPiecesRoute = protectedRoute({
  method: 'post',
  path: '/chat-copy/pieces/removed',
  operationId: 'removeChatCopyPieces',
  says: 'They are gone, and the front piece names them no more.',
  rateLimit: 'protected.copy',
  bodyLimitBytes: FRONT_BODY_BYTES,
  body: wire.ProtectedCopyRemovedBodySchema,
  errors: [...WRITE_ERRORS],
});

const removeChatCopyPiecesHandler =
  (
    deps: Deps,
  ): Handler<RouterEnv, string, With<z.infer<typeof wire.ProtectedCopyRemovedBodySchema>>> =>
  async (c) => {
    const viewer = await openTo(deps, c);
    await removePieces(deps, viewer, c.req.valid('json'));
    return c.body(null, 204);
  };

/** `POST /v1/chat-copy/pieces/{number}`: a place for a large one. */
const holdChatCopyPieceRoute = protectedRoute({
  method: 'post',
  path: '/chat-copy/pieces/{number}',
  operationId: 'holdChatCopyPiece',
  says: 'The form that uploads it. The one before it counts until it has arrived.',
  rateLimit: 'protected.copy',
  params: NumberParamsSchema,
  body: wire.ProtectedCopyUploadBodySchema,
  answer: CopyUploadSchema,
  errors: ['device_not_active', 'copy_moved', 'copy_missing', 'copy_full', 'daily_limit_reached'],
});

const holdChatCopyPieceHandler =
  (
    deps: Deps,
  ): Handler<RouterEnv, string, WithNumber<z.infer<typeof wire.ProtectedCopyUploadBodySchema>>> =>
  async (c) => {
    const viewer = await openTo(deps, c);
    const { number } = c.req.valid('param');
    const held = await holdPiece(deps, viewer, number, c.req.valid('json'));
    return respond(c, CopyUploadSchema, held);
  };

/** `POST /v1/chat-copy/pieces/{number}/arrived`: it counts from now on. */
const settleChatCopyPieceRoute = protectedRoute({
  method: 'post',
  path: '/chat-copy/pieces/{number}/arrived',
  operationId: 'settleChatCopyPiece',
  says: 'It counts, together with the front piece that names it.',
  rateLimit: 'protected.copy',
  bodyLimitBytes: FRONT_BODY_BYTES,
  params: NumberParamsSchema,
  body: wire.ProtectedCopyArrivedBodySchema,
  errors: [...WRITE_ERRORS, 'upload_invalid', 'copy_full'],
});

const settleChatCopyPieceHandler =
  (
    deps: Deps,
  ): Handler<RouterEnv, string, WithNumber<z.infer<typeof wire.ProtectedCopyArrivedBodySchema>>> =>
  async (c) => {
    const viewer = await openTo(deps, c);
    const { number } = c.req.valid('param');
    await settlePiece(deps, viewer, number, c.req.valid('json'));
    return c.body(null, 204);
  };

export const copyRoutes: readonly (readonly [ApiRoute, (deps: Deps) => Handler<RouterEnv>])[] = [
  [getChatCopyRoute, getChatCopyHandler],
  [beginChatCopyRoute, beginChatCopyHandler],
  [listChatCopyKeysRoute, listChatCopyKeysHandler],
  [listChatCopyFrontsRoute, listChatCopyFrontsHandler],
  [listChatCopyPiecesRoute, listChatCopyPiecesHandler],
  [writeChatCopyPiecesRoute, writeChatCopyPiecesHandler],
  [removeChatCopyPiecesRoute, removeChatCopyPiecesHandler],
  [holdChatCopyPieceRoute, holdChatCopyPieceHandler],
  [settleChatCopyPieceRoute, settleChatCopyPieceHandler],
];
