import { ErrorEnvelopeSchema } from '@citizenrun/shared';
import type { Handler } from 'hono';
import { z } from 'zod';
import type { RateLimitPolicyName } from '../../config/rate-limits.ts';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv, ApiRoute } from '../../router.ts';
import { followLog, readLogState, readOwnLog } from '../../services/protected/key-log.ts';
import {
  KeyLogOwnSchema,
  KeyLogStateSchema,
  KeyLogStepsSchema,
} from '../../services/protected/wire.ts';
import { openTo, protectedRoute } from '../protected-route.ts';

// The key log of protected chats. Two routes for whoever watches it from outside, who has no account and
// no app, and one for the devices of an account. They name nobody: a state and a step are hashes.

const digits = z
  .string()
  .regex(/^\d{1,15}$/)
  .transform(Number);

const problem = (description: string) => ({
  description,
  content: { 'application/json': { schema: ErrorEnvelopeSchema } },
});

function openRoute(shape: {
  path: string;
  operationId: string;
  says: string;
  rateLimit: RateLimitPolicyName;
  query: z.ZodObject;
  answer: z.ZodType;
  mayBeMissing: boolean;
}): ApiRoute {
  const { path, operationId, says, rateLimit, query, answer, mayBeMissing } = shape;
  return defineRoute({
    method: 'get',
    path,
    operationId,
    tags: ['protected-chats'],
    request: { query },
    responses: {
      200: { description: says, content: { 'application/json': { schema: answer } } },
      400: problem('invalid_request.'),
      ...(mayBeMissing ? { 404: problem('not_found: the log has not come that far.') } : {}),
      429: problem('rate_limited.'),
      503: problem('unavailable: there is no log, or it stands still.'),
    },
    meta: { auth: 'none', rateLimit, public: true, clientHeader: 'exempt' },
    errors: [
      ...(['invalid_request', 'rate_limited', 'unavailable'] as const),
      ...(mayBeMissing ? (['not_found'] as const) : []),
    ],
  });
}

const StateQuery = z.strictObject({ epoch: digits.optional() });
/** `GET /v1/chat-log/state`: the newest state of the log, or that of an epoch. */
const readChatLogStateRoute = openRoute({
  path: '/chat-log/state',
  operationId: 'readChatLogState',
  says: 'The signed state.',
  rateLimit: 'keyLog.state',
  query: StateQuery,
  answer: KeyLogStateSchema,
  mayBeMissing: true,
});
const readChatLogStateHandler =
  (
    deps: Deps,
  ): Handler<
    RouterEnv,
    string,
    { in: { query: Record<string, string> }; out: { query: z.infer<typeof StateQuery> } }
  > =>
  async (c) => {
    const { epoch } = c.req.valid('query');
    return respond(c, KeyLogStateSchema, await readLogState(deps, epoch ?? null));
  };

const FollowQuery = z
  .strictObject({ from: digits, to: digits })
  .refine(({ from, to }) => from < to, { path: ['to'] });
/** `GET /v1/chat-log/follow`: that nothing was taken out between two epochs. */
const followChatLogRoute = openRoute({
  path: '/chat-log/follow',
  operationId: 'followChatLog',
  says: 'The steps from one epoch towards the other, as many as fit.',
  rateLimit: 'keyLog.follow',
  query: FollowQuery,
  answer: KeyLogStepsSchema,
  mayBeMissing: false,
});
const followChatLogHandler =
  (
    deps: Deps,
  ): Handler<
    RouterEnv,
    string,
    { in: { query: Record<string, string> }; out: { query: z.infer<typeof FollowQuery> } }
  > =>
  async (c) =>
    respond(c, KeyLogStepsSchema, await followLog(deps, c.req.valid('query')));

const OwnQuery = z.strictObject({ account: digits.optional(), handle: digits.optional() });
/** `GET /v1/chat-log/own`: what stands under the own account and handle, from the numbers known on. */
const readOwnChatLogRoute = protectedRoute({
  method: 'get',
  path: '/chat-log/own',
  operationId: 'readOwnChatLog',
  says: 'What the log holds of this account, with its proofs.',
  rateLimit: 'keyLog.own',
  query: OwnQuery,
  answer: KeyLogOwnSchema,
  errors: ['not_found', 'unavailable'],
});
const readOwnChatLogHandler =
  (
    deps: Deps,
  ): Handler<
    RouterEnv,
    string,
    { in: { query: Record<string, string> }; out: { query: z.infer<typeof OwnQuery> } }
  > =>
  async (c) => {
    const viewer = await openTo(deps, c);
    return respond(c, KeyLogOwnSchema, await readOwnLog(deps, viewer, c.req.valid('query')));
  };

export const keyLogRoutes: readonly (readonly [
  ApiRoute,
  (deps: Deps) => Handler<RouterEnv, string>,
])[] = [
  [readChatLogStateRoute, readChatLogStateHandler],
  [followChatLogRoute, followChatLogHandler],
  [readOwnChatLogRoute, readOwnChatLogHandler],
];
