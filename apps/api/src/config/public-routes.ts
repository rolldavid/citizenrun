/**
 * The routes reachable without a session (L-public-routes): every `/v1` route of level `none` or
 * `optional`, as `<METHOD> <path pattern>`, sorted. Adding one is a contract change. The local
 * development mailbox is not listed: no deployed process registers it.
 */
export const PUBLIC_ROUTES = [
  'GET /v1/calendar/:file',
  'GET /v1/comments/:id/replies',
  'GET /v1/committees/:fecId',
  'GET /v1/corrections',
  'GET /v1/coverage',
  'GET /v1/issues',
  'GET /v1/map/meta',
  'GET /v1/measures/:idOrSlug',
  'GET /v1/money/method',
  'GET /v1/money/topics/:issueId',
  'GET /v1/office-types',
  'GET /v1/offices/:id/candidates',
  'GET /v1/offices/:id/declarations',
  'GET /v1/offices/:id/executive-actions',
  'GET /v1/offices/:id/posts',
  'GET /v1/offices/:idOrSlug',
  'GET /v1/openapi.json',
  'GET /v1/people/:id/documents',
  'GET /v1/people/:id/executive-actions',
  'GET /v1/people/:id/money',
  'GET /v1/people/:id/money/rows',
  'GET /v1/people/:id/posts',
  'GET /v1/people/:id/quotes',
  'GET /v1/people/:id/record',
  'GET /v1/people/:id/record/:issueId/votes',
  'GET /v1/people/:id/service',
  'GET /v1/people/:idOrSlug',
  'GET /v1/posts/:id',
  'GET /v1/posts/:id/comments',
  'GET /v1/records/coverage',
  'GET /v1/rubric',
  'GET /v1/users/:handle',
  'GET /v1/users/:handle/posts',
  'POST /v1/auth/apple',
  'POST /v1/auth/apple/callback',
  'POST /v1/auth/apple/handoff',
  'POST /v1/auth/apple/notifications',
  'POST /v1/auth/email/start',
  'POST /v1/auth/email/verify',
  'POST /v1/auth/google',
  'POST /v1/auth/logout',
  'POST /v1/auth/nonce',
  'POST /v1/client-errors',
  'POST /v1/webhooks/resend',
] as const;

/** One entry of `PUBLIC_ROUTES`. */
export type PublicRoute = (typeof PUBLIC_ROUTES)[number];
