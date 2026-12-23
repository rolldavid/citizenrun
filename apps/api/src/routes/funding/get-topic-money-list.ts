import type { Handler } from 'hono';
import {
  ApiError,
  ErrorEnvelopeSchema,
  TopicMoneyListParamsSchema,
  TopicMoneyListQuerySchema,
  TopicMoneyListSchema,
} from '@citizenrun/shared';
import type { TopicMoneyListParams, TopicMoneyListQuery } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { buildTopicMoneyList } from '../../services/funding/topics.ts';
import { resolveRecordContext } from '../../services/records/context.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-FND-05 `GET /v1/money/topics/:issueId`: one topic's list of committees with their basis. */
export const getTopicMoneyListRoute = defineRoute({
  method: 'get',
  path: '/money/topics/{issueId}',
  operationId: 'getTopicMoneyList',
  tags: ['funding'],
  request: { params: TopicMoneyListParamsSchema, query: TopicMoneyListQuerySchema },
  responses: {
    200: {
      description: 'The listed committees in FEC id order, each with its basis.',
      content: { 'application/json': { schema: TopicMoneyListSchema } },
    },
    400: { description: 'The request or the cursor is not valid.', content: ERROR_RESPONSE },
    404: {
      description: 'No such topic list, or the topic lists are not published.',
      content: ERROR_RESPONSE,
    },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'optional', rateLimit: 'funding.read', public: true },
  errors: [
    'invalid_request',
    'invalid_cursor',
    'client_header_required',
    'not_found',
    'upgrade_required',
    'rate_limited',
    'daily_limit_reached',
  ],
});

type GetTopicMoneyListInput = {
  in: { param: Record<string, string>; query: Record<string, string> };
  out: { param: TopicMoneyListParams; query: TopicMoneyListQuery };
};

/** The handler of E-FND-05. The router sends it with `Cache-Control: no-store`. */
export function getTopicMoneyListHandler(
  deps: Deps,
): Handler<RouterEnv, string, GetTopicMoneyListInput> {
  return async (c) => {
    const { issueId } = c.req.valid('param');
    const query = c.req.valid('query');
    const record = await resolveRecordContext(deps, deps.clock.now());
    const list = await buildTopicMoneyList(
      deps.db,
      { ...record, log: deps.logger },
      { issueId, cursor: query.cursor ?? null, limit: query.limit },
    );
    if (list === 'not_found') {
      throw new ApiError('not_found');
    }
    return respond(c, TopicMoneyListSchema, list);
  };
}
