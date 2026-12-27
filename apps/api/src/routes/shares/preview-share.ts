import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  SharePreviewQuerySchema,
  SharePreviewSchema,
} from '@citizenrun/shared';
import type { SharePreviewQuery } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { previewShare } from '../../services/shares/preview-share.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-SHR-02 `GET /v1/shares/preview`: the card of a thing before it is shared, logged out or signed in. */
export const previewShareRoute = defineRoute({
  method: 'get',
  path: '/shares/preview',
  operationId: 'previewShare',
  tags: ['shares'],
  request: { query: SharePreviewQuerySchema },
  responses: {
    200: {
      description:
        "The card as followers would see it, why it cannot be shared if it cannot, and the viewer's earlier share of it.",
      content: { 'application/json': { schema: SharePreviewSchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    404: { description: 'The key names nothing the app shows.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'optional', public: true, rateLimit: 'record.read' },
  errors: ['invalid_request', 'not_found', 'rate_limited', 'daily_limit_reached'],
});

type PreviewShareInput = {
  in: { query: Record<string, string> };
  out: { query: SharePreviewQuery };
};

/** The handler of E-SHR-02. */
export function previewShareHandler(deps: Deps): Handler<RouterEnv, string, PreviewShareInput> {
  return async (c) => {
    const query = c.req.valid('query');
    const preview = await previewShare(deps, c.get('viewer'), query);
    return respond(c, SharePreviewSchema, preview);
  };
}
