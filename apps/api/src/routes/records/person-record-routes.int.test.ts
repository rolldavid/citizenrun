import { ISSUE_IDS, newId } from '@citizenrun/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetRecordContextCache } from '../../services/records/context.ts';
import { turnRecordSwitches } from '../../services/records/testing/record-fixture.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { RouteContext } from '../../router.ts';
import { getPersonDocumentsRoute } from './get-person-documents.ts';
import { getPersonIssueLensRoute } from './get-person-issue-lens.ts';
import { getPersonRecordRoute } from './get-person-record.ts';
import { getPersonServiceRoute } from './get-person-service.ts';
import { listOfficeExecutiveActionsRoute } from './list-office-executive-actions.ts';
import { listPersonExecutiveActionsRoute } from './list-person-executive-actions.ts';
import { listPersonQuotesRoute } from './list-person-quotes.ts';
import { listPersonRecordVotesRoute } from './list-person-record-votes.ts';
import { listPersonVotesRoute } from './list-person-votes.ts';
import { personRecordRoutes } from './person-record-routes.ts';

// The person-record sub-router (E-REC-01, E-REC-02, E-REC-08, E-REC-11, E-REC-12, E-REC-13,
// E-REC-14, E-REC-15): its eight operations, each answering with no-store (INV-87).

const SUB_ROUTER_CONTEXT: RouteContext = {
  routeMiddleware: [],
  getOpenApiDocument: () => {
    throw new Error('registration never reads the document');
  },
};

/** An operation's path as the router matches it. */
function honoPath(path: string): string {
  return path.replace(/\{(\w+)\}/g, ':$1');
}

/** The operations a router attaches, as `METHOD path`, sorted; middleware rows left out. */
function routesOf(router: { routes: readonly { method: string; path: string }[] }): string[] {
  return [
    ...new Set(
      router.routes
        .filter((route) => route.method !== 'ALL')
        .map((route) => `${route.method} ${route.path}`),
    ),
  ].sort();
}

let app: TestApp;

beforeEach(async () => {
  app = await createTestApp();
  resetRecordContextCache();
});

afterEach(() => {
  resetRecordContextCache();
});

describe('the person-record sub-router', () => {
  it('attaches the record, votes, quotes, documents, executive actions and service reads and nothing else', () => {
    const router = personRecordRoutes(app.deps, SUB_ROUTER_CONTEXT);
    expect(routesOf(router)).toEqual(
      [
        getPersonRecordRoute,
        listPersonRecordVotesRoute,
        listPersonVotesRoute,
        listPersonQuotesRoute,
        getPersonDocumentsRoute,
        listPersonExecutiveActionsRoute,
        listOfficeExecutiveActionsRoute,
        getPersonServiceRoute,
        getPersonIssueLensRoute,
      ]
        .map((route) => `${route.method.toUpperCase()} ${honoPath(route.path)}`)
        .sort(),
    );
  });

  it('every read answers with no-store while records is off', async () => {
    await turnRecordSwitches(app.deps.db, app.deps.clock, { records: false });
    const id = newId();
    for (const path of [
      `/v1/people/${id}/record`,
      `/v1/people/${id}/record/${ISSUE_IDS[0]}/votes`,
      `/v1/people/${id}/record/votes`,
      `/v1/people/${id}/quotes`,
      `/v1/people/${id}/documents`,
      `/v1/people/${id}/executive-actions`,
      `/v1/offices/${id}/executive-actions`,
      `/v1/people/${id}/service`,
      `/v1/people/${id}/issues`,
    ]) {
      const response = await app.request.get(path);
      expect(response.status, path).toBe(404);
      expect(response.headers.get('cache-control'), path).toBe('no-store');
    }
  });
});
