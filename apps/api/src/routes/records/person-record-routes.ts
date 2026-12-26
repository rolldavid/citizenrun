import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Handler } from 'hono';
import type { Deps } from '../../deps.ts';
import { createRouter, registerRoute } from '../../router.ts';
import type { ApiEnv, ApiRoute, RouteContext } from '../../router.ts';
import { getPersonDocumentsHandler, getPersonDocumentsRoute } from './get-person-documents.ts';
import { getPersonIssueLensHandler, getPersonIssueLensRoute } from './get-person-issue-lens.ts';
import { getPersonRecordHandler, getPersonRecordRoute } from './get-person-record.ts';
import { getPersonServiceHandler, getPersonServiceRoute } from './get-person-service.ts';
import {
  listOfficeExecutiveActionsHandler,
  listOfficeExecutiveActionsRoute,
} from './list-office-executive-actions.ts';
import {
  listPersonExecutiveActionsHandler,
  listPersonExecutiveActionsRoute,
} from './list-person-executive-actions.ts';
import { listPersonQuotesHandler, listPersonQuotesRoute } from './list-person-quotes.ts';
import {
  listPersonRecordVotesHandler,
  listPersonRecordVotesRoute,
} from './list-person-record-votes.ts';
import { listPersonVotesHandler, listPersonVotesRoute } from './list-person-votes.ts';

/** A route of this sub-router and the factory of its handler. */
type RecordRouteEntry = { route: ApiRoute; handler: (deps: Deps) => Handler<ApiEnv> };

/** The routes of this sub-router, in registration order. */
const ROUTES: readonly RecordRouteEntry[] = [
  { route: getPersonRecordRoute, handler: getPersonRecordHandler },
  { route: listPersonRecordVotesRoute, handler: listPersonRecordVotesHandler },
  { route: listPersonVotesRoute, handler: listPersonVotesHandler },
  { route: listPersonQuotesRoute, handler: listPersonQuotesHandler },
  { route: getPersonDocumentsRoute, handler: getPersonDocumentsHandler },
  { route: listPersonExecutiveActionsRoute, handler: listPersonExecutiveActionsHandler },
  { route: listOfficeExecutiveActionsRoute, handler: listOfficeExecutiveActionsHandler },
  { route: getPersonServiceRoute, handler: getPersonServiceHandler },
  { route: getPersonIssueLensRoute, handler: getPersonIssueLensHandler },
];

/**
 * The record sub-router of a person's record, its votes, its quotes and its documents (E-REC-01,
 * E-REC-02, E-REC-08, E-REC-11), built for each app with the one router factory and mounted inside the record
 * routes' no-store middleware, of a person's and an office's executive actions (E-REC-12,
 * E-REC-13), which the `/v1` cache rule sends with `no-store`, and of a person's committee seats and
 * attendance (E-REC-14), of a person's issue lens (E-REC-15), and of all of a person's votes
 * (E-REC-16). Registration reads nothing from `deps`.
 */
export function personRecordRoutes(deps: Deps, ctx: RouteContext): OpenAPIHono<ApiEnv> {
  const router = createRouter();
  for (const entry of ROUTES) {
    registerRoute(router, entry.route, entry.handler(deps), ctx);
  }
  return router;
}
