import * as wire from '@citizenrun/messaging/schemas/protected';
import { ProtectedGroupReportBodySchema } from '@citizenrun/shared';
import type { Handler } from 'hono';
import type { z } from 'zod';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import type { ApiEnv as RouterEnv, ApiRoute } from '../../router.ts';
import { reportGroup, reportPerson } from '../../services/protected/reports.ts';
import { openTo, protectedRoute } from '../protected-route.ts';

/** `POST /v1/protected-reports`: which account is reported, and nothing of what was written. */
const reportProtectedRoute = protectedRoute({
  method: 'post',
  path: '/protected-reports',
  operationId: 'reportFromProtectedChat',
  says: 'The report is stored. The same when this person reported the account before.',
  rateLimit: 'report.create',
  body: wire.ProtectedReportBodySchema,
  answer: wire.ProtectedReportTakenSchema,
  errors: ['not_found', 'cannot_report_self', 'daily_limit_reached'],
});

const reportProtectedHandler =
  (
    deps: Deps,
  ): Handler<
    RouterEnv,
    string,
    { in: { json: unknown }; out: { json: z.infer<typeof wire.ProtectedReportBodySchema> } }
  > =>
  async (c) => {
    const viewer = await openTo(deps, c);
    await reportPerson(deps, viewer, c.req.valid('json').person);
    return respond(c, wire.ProtectedReportTakenSchema, { received: true });
  };

/** `POST /v1/protected-reports/groups`: which group is reported, and nothing of what was written. */
const reportProtectedGroupRoute = protectedRoute({
  method: 'post',
  path: '/protected-reports/groups',
  operationId: 'reportPrivateGroup',
  says: 'The report is stored. The same when this person reported the group before.',
  rateLimit: 'report.create',
  body: ProtectedGroupReportBodySchema,
  answer: wire.ProtectedReportTakenSchema,
  errors: ['not_found', 'daily_limit_reached'],
});

const reportProtectedGroupHandler =
  (
    deps: Deps,
  ): Handler<
    RouterEnv,
    string,
    { in: { json: unknown }; out: { json: z.infer<typeof ProtectedGroupReportBodySchema> } }
  > =>
  async (c) => {
    const viewer = await openTo(deps, c);
    await reportGroup(deps, viewer, c.req.valid('json').room);
    return respond(c, wire.ProtectedReportTakenSchema, { received: true });
  };

export const reportsRoutes: readonly (readonly [
  ApiRoute,
  (deps: Deps) => Handler<RouterEnv, string>,
])[] = [
  [reportProtectedRoute, reportProtectedHandler],
  [reportProtectedGroupRoute, reportProtectedGroupHandler],
];
