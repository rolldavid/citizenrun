import { ERROR_CODES, ISSUE_IDS, newId } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { PUBLIC_ROUTES } from '../config/public-routes.ts';
import { RATE_LIMIT_POLICIES } from '../config/rate-limits.ts';
import type { RateLimitRule } from '../config/rate-limits.ts';
import { buildOpenApiDocument } from '../openapi.ts';
import { WS_ROUTE_META } from '../realtime/ws-route.ts';
import { createTestApp } from '../testing/app.ts';
import type { TestApp } from '../testing/app.ts';
import type { TestRequestOptions, TestResponse } from '../testing/request.ts';

// TEST-api-access-matrix with TEST-public-routes: one table-driven pass over the operations of the
// document, so a later route is covered by adding nothing. The app is built as production runs,
// with the development routes off.

const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;
type Method = (typeof METHODS)[number];

type Operation = {
  method: Method;
  /** The document's path, `{param}` as OpenAPI writes it. */
  path: string;
  operationId: string;
  route: Record<string, unknown>;
};

const IOS = 'ios/1.4.0';
// The socket upgrade (E-WS-01), registered without createRoute.
const WS_PATH = '/v1/ws';
const WEB = 'web/1.4.0';
const FOREIGN_ORIGIN = 'https://evil.example.test';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// The writes a suspended account may still make (L-suspension) that exist so far.
const ALLOW_WHEN_SUSPENDED = [
  'appleSignInHandoff',
  'cancelWayIn',
  'createRestoreKey',
  'deleteMe',
  'logout',
  'logoutAll',
  'provePasskey',
  'recordAgeSignal',
  'recordConsent',
  'registerPushToken',
  'requestExport',
  'signInWithApple',
  'signInWithGoogle',
  'signInWithPasskey',
  'signUpWithPasskey',
  'startEmailSignIn',
  'startPasskey',
  'updateNotificationSettings',
  'verifyEmailSignIn',
];
// The routes that need a sign-in within 15 minutes: export, its download, deletion and a change of
// the ways to sign in. Removing a passkey asks for the touch of one instead.
const RECENT_SIGN_IN = [
  'addPasskey',
  'deleteMe',
  'getExportDownload',
  'removeSignInMethod',
  'requestExport',
];
// The reads a visitor has beside a signed-in person, whose view can hold less: a session that ended
// is refused there and never becomes a visitor (D-1088).
const STALE_SESSION_REFUSED = [
  'findNearestZip',
  'getLanding',
  'getMapPlace',
  'listExplore',
  'listOffices',
  'lookupZip',
  'queryExplore',
  'queryOffices',
  'search',
];
// The provider routes verified by signature, which skip the request-forgery check (D-169, D-242,
// D-246).
const ORIGIN_EXEMPT = ['appleSignInCallback', 'receiveAppleNotification', 'receiveResendWebhook'];

// The level and policy of each civic route: operation id, x-route.auth and x-route.rateLimit.
const CIVIC_ROUTES: ReadonlyArray<readonly [string, string, string]> = [
  ['suggestPlaces', 'user', 'geo.suggest'],
  ['lookupZip', 'optional', 'geo.zip'],
  ['findNearestZip', 'optional', 'geo.zip'],
  ['listOfficeTypes', 'optional', 'ref.read'],
  ['setLocation', 'user', 'me.location'],
  ['clearLocation', 'user', 'me.location'],
  ['queryCampaigns', 'onboarded', 'campaigns_read'],
  ['clearUnavailableCampaigns', 'onboarded', 'me.write'],
  ['listOffices', 'optional', 'explore_list'],
  ['queryOffices', 'optional', 'explore_list'],
  ['listExplore', 'optional', 'explore_list'],
  ['queryExplore', 'optional', 'explore_list'],
  ['getLanding', 'optional', 'explore_list'],
  ['search', 'optional', 'search'],
  ['recordSearchClick', 'user', 'search_click'],
  ['getOffice', 'optional', 'civic_read'],
  ['listOfficeCandidates', 'optional', 'civic_read'],
  ['listOfficePastHolders', 'optional', 'civic_read'],
  ['followOffice', 'onboarded', 'office_toggle'],
  ['bookmarkOffice', 'onboarded', 'office_toggle'],
  ['unfollowOffice', 'user', 'office_toggle'],
  ['unbookmarkOffice', 'user', 'office_toggle'],
  ['createFieldReport', 'onboarded', 'field_report'],
  ['getPerson', 'optional', 'civic_read'],
];

// The level and policy of each notification and push route: operation id, x-route.auth and
// x-route.rateLimit (E-NOTIF-01 to E-NOTIF-03, E-ME-15, E-ME-16, E-AUTH-10).
const NOTIFICATION_ROUTES: ReadonlyArray<readonly [string, string, string]> = [
  ['listNotifications', 'user', 'notifications'],
  ['markNotificationsRead', 'user', 'notifications'],
  ['receiveResendWebhook', 'none', 'notifications.webhook'],
  ['registerPushToken', 'user', 'me.pushToken'],
  ['updateNotificationSettings', 'user', 'me.write'],
  ['logoutAll', 'user', 'auth.logout'],
];

// The level and policy of each funding and dispute route (E-FND-01 to E-FND-04, E-REC-05,
// E-REC-06): operation id, x-route.auth and x-route.rateLimit.
const FUNDING_ROUTES: ReadonlyArray<readonly [string, string, string]> = [
  ['getPersonMoney', 'optional', 'funding.read'],
  ['listPersonMoneyRows', 'optional', 'funding.read'],
  ['getCommittee', 'optional', 'funding.read'],
  ['getMoneyMethod', 'optional', 'funding.read'],
  ['createRecordReport', 'onboarded', 'record.report'],
  ['listCorrections', 'optional', 'record.read'],
];
// The logged-out routes the funding feature adds: the five reads, and no write.
const FUNDING_PUBLIC_ROUTES = [
  'GET /v1/committees/:fecId',
  'GET /v1/corrections',
  'GET /v1/money/method',
  'GET /v1/people/:id/money',
  'GET /v1/people/:id/money/rows',
];

// The level and policy of each record route (E-REC-01 to E-REC-04, E-REC-07 to E-REC-13,
// E-REC-16, and E-FND-05): operation id, x-route.auth and x-route.rateLimit.
const RECORD_ROUTES: ReadonlyArray<readonly [string, string, string]> = [
  ['getPersonRecord', 'optional', 'record.read'],
  ['listPersonRecordVotes', 'optional', 'record.read'],
  ['listPersonVotes', 'optional', 'record.read'],
  ['getMeasure', 'optional', 'record.read'],
  ['getRubric', 'optional', 'record.read'],
  ['getRecordCoverage', 'optional', 'record.read'],
  ['listPersonQuotes', 'optional', 'record.read'],
  ['getPersonDocuments', 'optional', 'record.read'],
  ['listPersonExecutiveActions', 'optional', 'record.read'],
  ['listOfficeExecutiveActions', 'optional', 'record.read'],
  ['putPersonReply', 'onboarded', 'record.reply'],
  ['deletePersonReply', 'onboarded', 'record.reply'],
  ['getTopicMoneyList', 'optional', 'funding.read'],
];
// The logged-out routes the record feature adds: the eleven reads, and no write.
const RECORD_PUBLIC_ROUTES = [
  'GET /v1/measures/:idOrSlug',
  'GET /v1/money/topics/:issueId',
  'GET /v1/offices/:id/executive-actions',
  'GET /v1/people/:id/documents',
  'GET /v1/people/:id/executive-actions',
  'GET /v1/people/:id/quotes',
  'GET /v1/people/:id/record',
  'GET /v1/people/:id/record/:issueId/votes',
  'GET /v1/people/:id/record/votes',
  'GET /v1/records/coverage',
  'GET /v1/rubric',
];

// The level and policy of each candidate and help route (E-PPL-03 to E-PPL-07, E-RUN-06,
// E-HELP-01 to E-HELP-03): operation id, x-route.auth and x-route.rateLimit. None is public and
// none is exempt from the request-forgery check.
const CANDIDATE_ROUTES: ReadonlyArray<readonly [string, string, string]> = [
  ['followPerson', 'onboarded', 'people_write'],
  ['unfollowPerson', 'user', 'people_write'],
  ['claimPerson', 'onboarded', 'claim'],
  ['updatePersonLinks', 'user', 'links'],
  ['setPersonPhoto', 'onboarded', 'people_write'],
  ['answerFiledSurvey', 'user', 'survey'],
  ['offerHelp', 'onboarded', 'help.write'],
  ['withdrawHelp', 'user', 'help.write'],
  ['listHelpOffers', 'user', 'social.list'],
];
// Each candidate and help route as `"<METHOD> <path>"`, its path parameters filled by the matrix.
const CANDIDATE_ROUTE_KEYS = [
  'DELETE /v1/people/:id/follow',
  'DELETE /v1/users/:id/help',
  'GET /v1/me/help-offers',
  'PATCH /v1/people/:id/links',
  'POST /v1/people/:id/claims',
  'POST /v1/people/:id/follow',
  'POST /v1/surveys/filed-using-app',
  'POST /v1/users/:id/help',
  'PUT /v1/people/:id/photo',
];

// The per-address rule each logged-out civic read holds, as the contracts write it.
const CIVIC_IP_RULE: RateLimitRule = {
  subject: 'ip',
  action: 'civic',
  limit: 240,
  window: '1m',
  store: 'memory',
  when: 'logged_out',
};
const REF_READ_IP_RULE: RateLimitRule = {
  subject: 'ip',
  action: 'ref_read',
  limit: 120,
  window: '1m',
  store: 'memory',
};
// The private calendar feed's per-address rule (D-481); its per-token count is the service's.
const CALENDAR_FEED_IP_RULE: RateLimitRule = {
  subject: 'ip',
  action: 'calfeed',
  limit: 120,
  window: '1h',
  store: 'memory',
};
// Resend's webhook: 600 an hour per address, counted in the database (E-NOTIF-03).
const RESEND_WEBHOOK_IP_RULE: RateLimitRule = {
  subject: 'ip',
  action: 'resend_hook',
  limit: 600,
  window: '1h',
  store: 'db',
};
// The per-address rules of the funding and correction reads.
const FUNDING_IP_RULE: RateLimitRule = {
  subject: 'ip',
  action: 'funding_read',
  limit: 240,
  window: '1m',
  store: 'memory',
  when: 'logged_out',
};
const RECORD_IP_RULE: RateLimitRule = {
  subject: 'ip',
  action: 'record_read',
  limit: 240,
  window: '1m',
  store: 'memory',
  when: 'logged_out',
};
// The `when` values under which a rule counts a logged-out request.
const LOGGED_OUT_WHEN: ReadonlyArray<RateLimitRule['when']> = [undefined, 'logged_out'];
const VISITOR_HOUR_RULE: RateLimitRule = {
  subject: 'ip',
  action: 'visitor_hour',
  limit: 6000,
  window: '1h',
  store: 'memory',
  when: 'logged_out',
};
const EXPLORE_IP_RULE: RateLimitRule = { ...CIVIC_IP_RULE, action: 'explore', limit: 240 };
const SEARCH_IP_RULE: RateLimitRule = { ...CIVIC_IP_RULE, action: 'search', limit: 120 };
const ZIP_IP_RULE: RateLimitRule = { ...CIVIC_IP_RULE, action: 'geo_zip', limit: 60 };
// The reads outside the shared hour: the reference lists, the map's own files, a feed held by its
// token, the document, a room's link, which names one public record, and the key log, whose watcher
// has hours of its own.
const OUTSIDE_VISITOR_HOUR: ReadonlySet<string> = new Set([
  'followChatLog',
  'getCalendarFeed',
  'getCoverage',
  'getMapMeta',
  'getOpenApiDocument',
  'getRoom',
  'listIssues',
  'listOfficeTypes',
  'readChatLogState',
]);
const EXACT_IP_RULES: Readonly<Record<string, RateLimitRule>> = {
  listOffices: EXPLORE_IP_RULE,
  queryOffices: EXPLORE_IP_RULE,
  listExplore: EXPLORE_IP_RULE,
  queryExplore: EXPLORE_IP_RULE,
  getLanding: EXPLORE_IP_RULE,
  search: SEARCH_IP_RULE,
  lookupZip: ZIP_IP_RULE,
  findNearestZip: ZIP_IP_RULE,
  getOffice: CIVIC_IP_RULE,
  listOfficeCandidates: CIVIC_IP_RULE,
  listOfficePastHolders: CIVIC_IP_RULE,
  getPerson: CIVIC_IP_RULE,
  listOfficeTypes: REF_READ_IP_RULE,
  listOfficeDeclarations: CIVIC_IP_RULE,
  getCalendarFeed: CALENDAR_FEED_IP_RULE,
  receiveResendWebhook: RESEND_WEBHOOK_IP_RULE,
  getPersonMoney: FUNDING_IP_RULE,
  listPersonMoneyRows: FUNDING_IP_RULE,
  getCommittee: FUNDING_IP_RULE,
  getMoneyMethod: FUNDING_IP_RULE,
  listCorrections: RECORD_IP_RULE,
  getPersonRecord: RECORD_IP_RULE,
  listPersonRecordVotes: RECORD_IP_RULE,
  listPersonVotes: RECORD_IP_RULE,
  getMeasure: RECORD_IP_RULE,
  getRubric: RECORD_IP_RULE,
  getRecordCoverage: RECORD_IP_RULE,
  listPersonQuotes: RECORD_IP_RULE,
  getPersonDocuments: RECORD_IP_RULE,
  listPersonExecutiveActions: RECORD_IP_RULE,
  listOfficeExecutiveActions: RECORD_IP_RULE,
  getTopicMoneyList: FUNDING_IP_RULE,
};

// Every request comes from its own address, so no case nears a per-address limit.
let nextHost = 1;
function freshIp(): string {
  const ip = `198.51.100.${String(nextHost)}`;
  nextHost += 1;
  return ip;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Every operation of the document built as production runs. */
function documentOperations(): Operation[] {
  const paths = buildOpenApiDocument()['paths'];
  if (!isRecord(paths)) {
    throw new Error('The document has no paths.');
  }
  const operations: Operation[] = [];
  for (const [path, item] of Object.entries(paths)) {
    for (const method of METHODS) {
      const operation = isRecord(item) ? item[method] : undefined;
      if (!isRecord(operation)) {
        continue;
      }
      const operationId = operation['operationId'];
      const route = operation['x-route'];
      if (typeof operationId !== 'string' || !isRecord(route)) {
        throw new Error(`${method} ${path} has no operation id or x-route.`);
      }
      operations.push({ method, path, operationId, route });
    }
  }
  return operations;
}

/** `"<METHOD> <path>"` with OpenAPI's `{param}` written `:param`, as `PUBLIC_ROUTES` lists it. */
function routeKey(operation: Operation): string {
  return `${operation.method.toUpperCase()} ${operation.path.replaceAll(/\{(.+?)\}/g, ':$1')}`;
}

function isV1(operation: Operation): boolean {
  return operation.path.startsWith('/v1/');
}

function idsWhere(predicate: (operation: Operation) => boolean): string[] {
  return documentOperations()
    .filter(predicate)
    .map((operation) => operation.operationId)
    .sort();
}

/** A logged-out request to `operation`, every path parameter filled with a fresh id. */
function sendLoggedOut(testApp: TestApp, operation: Operation): Promise<TestResponse> {
  const path = operation.path.replaceAll(/\{.+?\}/g, () => newId());
  const options: TestRequestOptions = { auth: null, client: IOS, ip: freshIp() };
  if (operation.method !== 'get') {
    options.body = {};
  }
  return testApp.request[operation.method](path, options);
}

async function expectError(response: TestResponse, code: 'unauthenticated' | 'origin_rejected') {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  expect(await response.json()).toEqual({
    error: { code, message: ERROR_CODES[code].message, fields: {} },
  });
}

describe('the access matrix', () => {
  it('logged-out routes are exactly the allow-list', () => {
    const loggedOut = documentOperations()
      .filter(isV1)
      .filter(
        (operation) => operation.route['auth'] === 'none' || operation.route['auth'] === 'optional',
      )
      .map(routeKey)
      .sort();
    expect(loggedOut).toEqual([...PUBLIC_ROUTES].sort());
    // Every such route also says so in its metadata (L-public-routes).
    const unmarked = documentOperations()
      .filter(isV1)
      .filter((operation) => PUBLIC_ROUTES.some((entry) => entry === routeKey(operation)))
      .filter((operation) => operation.route['public'] !== true)
      .map(routeKey);
    expect(unmarked).toEqual([]);
    // The development mailbox is hidden, so the comparison runs as production builds the app.
    expect(loggedOut).not.toContain('POST /v1/dev/mailbox');
    // Resend's webhook reads no session: its credential is the signature (E-NOTIF-03).
    expect(loggedOut).toContain('POST /v1/webhooks/resend');
    // The unsubscribe pages are outside /v1 and so outside the document.
    expect(
      documentOperations().filter((operation) => operation.path.includes('unsubscribe')),
    ).toEqual([]);
  });

  it('every other route refuses a logged-out request', async () => {
    const testApp = await createTestApp();
    const listed: ReadonlySet<string> = new Set(PUBLIC_ROUTES);
    // GET /v1/ws is skipped by path: createTestApp has no hub, so the route answers 503 here, and
    // realtime.int.test.ts holds its logged-out case. It is no operation of the document either.
    const guarded = documentOperations()
      .filter(isV1)
      .filter((operation) => operation.path !== WS_PATH)
      .filter((operation) => !listed.has(routeKey(operation)));
    expect(guarded.length).toBeGreaterThan(0);
    const answered: string[] = [];
    for (const operation of guarded) {
      const response = await sendLoggedOut(testApp, operation);
      await expectError(response, 'unauthenticated');
      answered.push(operation.operationId);
    }
    expect(answered).toContain('getMe');
    expect(answered).toContain('createUpload');
    // Reporting a problem needs a session (E-REC-05), and so does a reply (E-REC-09, E-REC-10).
    expect(answered).toContain('createRecordReport');
    expect(answered).toContain('putPersonReply');
    expect(answered).toContain('deletePersonReply');
    // The candidate and help routes, each reached with its path parameters filled.
    for (const [operationId] of CANDIDATE_ROUTES) {
      expect(answered).toContain(operationId);
    }
    for (const operationId of [
      'listNotifications',
      'markNotificationsRead',
      'registerPushToken',
      'updateNotificationSettings',
      'logoutAll',
    ]) {
      expect(answered).toContain(operationId);
    }
  });

  it('exempt routes are exactly three kinds', async () => {
    // The provider routes verified by signature, and the socket upgrade, which checks Origin itself
    // and is no operation of the document (00 section 6.7, CTL-10).
    expect(idsWhere((operation) => operation.route['originCheck'] === 'exempt')).toEqual(
      ORIGIN_EXEMPT,
    );
    expect(WS_ROUTE_META.originCheck).toBe('exempt');
    expect(documentOperations().some((operation) => operation.path === WS_PATH)).toBe(false);

    // The pre-session sign-in calls pass the check by its third row: a phone with no Origin and no
    // cookie is allowed, a browser from another site is refused.
    const testApp = await createTestApp();
    const fromPhone = await testApp.request.post('/v1/auth/email/start', {
      client: IOS,
      origin: null,
      ip: freshIp(),
      body: { email: 'access.phone@example.test' },
    });
    expect(fromPhone.status).toBe(200);
    expect(testApp.fakes.mailer.sent).toHaveLength(1);

    const fromForeignSite = await testApp.request.post('/v1/auth/email/start', {
      client: WEB,
      origin: FOREIGN_ORIGIN,
      ip: freshIp(),
      body: { email: 'access.browser@example.test' },
    });
    await expectError(fromForeignSite, 'origin_rejected');
    expect(testApp.fakes.mailer.sent).toHaveLength(1);
  });

  it('no route is in the admin area', () => {
    const operations = documentOperations();
    expect(operations.length).toBeGreaterThan(0);
    expect(operations.filter((operation) => operation.route['auth'] === 'admin')).toEqual([]);
    expect(operations.filter((operation) => operation.path.startsWith('/v1/admin'))).toEqual([]);
  });

  it('civic routes declare their levels and policies', () => {
    const byId = new Map(
      documentOperations().map((operation) => [operation.operationId, operation]),
    );
    const declared = CIVIC_ROUTES.map(([operationId]) => {
      const route = byId.get(operationId)?.route;
      return [operationId, route?.['auth'], route?.['rateLimit']];
    });
    expect(declared).toEqual(CIVIC_ROUTES);
  });

  it('funding and dispute routes declare their levels and policies', () => {
    const byId = new Map(
      documentOperations().map((operation) => [operation.operationId, operation]),
    );
    const declared = FUNDING_ROUTES.map(([operationId]) => {
      const route = byId.get(operationId)?.route;
      return [operationId, route?.['auth'], route?.['rateLimit']];
    });
    expect(declared).toEqual(FUNDING_ROUTES);
  });

  it('the funding and correction reads are exactly the new logged-out routes', () => {
    const listed: ReadonlySet<string> = new Set(PUBLIC_ROUTES);
    const feature = documentOperations()
      .filter(isV1)
      .filter((operation) =>
        FUNDING_ROUTES.some(([operationId]) => operationId === operation.operationId),
      );
    expect(feature).toHaveLength(FUNDING_ROUTES.length);
    expect(
      feature
        .map(routeKey)
        .filter((key) => listed.has(key))
        .sort(),
    ).toEqual(FUNDING_PUBLIC_ROUTES);
    expect(listed.has('POST /v1/record-reports')).toBe(false);
  });

  it('record routes declare their levels and policies', () => {
    const byId = new Map(
      documentOperations().map((operation) => [operation.operationId, operation]),
    );
    const declared = RECORD_ROUTES.map(([operationId]) => {
      const route = byId.get(operationId)?.route;
      return [operationId, route?.['auth'], route?.['rateLimit']];
    });
    expect(declared).toEqual(RECORD_ROUTES);
  });

  it('the record reads are exactly the new logged-out routes', () => {
    const listed: ReadonlySet<string> = new Set(PUBLIC_ROUTES);
    const feature = documentOperations()
      .filter(isV1)
      .filter((operation) =>
        RECORD_ROUTES.some(([operationId]) => operationId === operation.operationId),
      );
    expect(feature).toHaveLength(RECORD_ROUTES.length);
    expect(
      feature
        .map(routeKey)
        .filter((key) => listed.has(key))
        .sort(),
    ).toEqual(RECORD_PUBLIC_ROUTES);
    for (const write of feature.filter((operation) => operation.method !== 'get')) {
      expect(listed.has(routeKey(write)), routeKey(write)).toBe(false);
    }
  });

  it('a reply answers 401 logged out', async () => {
    const testApp = await createTestApp();
    const path = `/v1/people/${newId()}/replies/${ISSUE_IDS[0]}`;
    for (const method of ['put', 'delete'] as const) {
      const response = await testApp.request[method](path, {
        auth: null,
        client: IOS,
        ip: freshIp(),
        ...(method === 'put' ? { body: { text: 'Fixture reply.' } } : {}),
      });
      await expectError(response, 'unauthenticated');
    }
  });

  it('no public route is an admin route', () => {
    const byKey = new Map(
      documentOperations().map((operation) => [routeKey(operation), operation]),
    );
    for (const entry of PUBLIC_ROUTES) {
      expect(entry.split(' ')[1]?.startsWith('/v1/admin'), entry).toBe(false);
      expect(byKey.get(entry)?.route['auth'], entry).not.toBe('admin');
    }
  });

  it('candidate and help routes declare their levels and policies', () => {
    const operations = documentOperations();
    const byId = new Map(operations.map((operation) => [operation.operationId, operation]));
    const declared = CANDIDATE_ROUTES.map(([operationId]) => {
      const route = byId.get(operationId)?.route;
      return [operationId, route?.['auth'], route?.['rateLimit']];
    });
    expect(declared).toEqual(CANDIDATE_ROUTES);
    const keys = CANDIDATE_ROUTES.map(([operationId]) => {
      const operation = byId.get(operationId);
      return operation === undefined ? operationId : routeKey(operation);
    }).sort();
    expect(keys).toEqual(CANDIDATE_ROUTE_KEYS);
    const listed: ReadonlySet<string> = new Set(PUBLIC_ROUTES);
    for (const key of CANDIDATE_ROUTE_KEYS) {
      expect(listed.has(key), key).toBe(false);
    }
    for (const [operationId] of CANDIDATE_ROUTES) {
      expect(byId.get(operationId)?.route['originCheck'], operationId).not.toBe('exempt');
      expect(byId.get(operationId)?.route['public'], operationId).not.toBe(true);
    }
  });

  it('notification routes declare their levels and policies', () => {
    const byId = new Map(
      documentOperations().map((operation) => [operation.operationId, operation]),
    );
    const declared = NOTIFICATION_ROUTES.map(([operationId]) => {
      const route = byId.get(operationId)?.route;
      return [operationId, route?.['auth'], route?.['rateLimit']];
    });
    expect(declared).toEqual(NOTIFICATION_ROUTES);
  });

  it('logged-out routes are limited per address', () => {
    const policies: Readonly<Record<string, readonly RateLimitRule[]>> = RATE_LIMIT_POLICIES;
    const byKey = new Map(
      documentOperations().map((operation) => [routeKey(operation), operation]),
    );
    const checked: string[] = [];
    for (const entry of PUBLIC_ROUTES) {
      const operation = byKey.get(entry);
      expect(operation, entry).toBeDefined();
      if (operation === undefined) {
        continue;
      }
      const policy = operation.route['rateLimit'];
      const label = `${operation.operationId} (${String(policy)})`;
      expect(typeof policy, label).toBe('string');
      const rules = typeof policy === 'string' ? policies[policy] : undefined;
      expect(rules, label).toBeDefined();
      const perAddress = (rules ?? []).filter(
        (rule) => rule.subject === 'ip' && LOGGED_OUT_WHEN.includes(rule.when),
      );
      expect(
        perAddress.length,
        `${label} counts no logged-out request per address`,
      ).toBeGreaterThan(0);
      const exact = EXACT_IP_RULES[operation.operationId];
      if (exact !== undefined) {
        expect(perAddress, label).toContainEqual(exact);
      }
      checked.push(operation.operationId);
    }
    expect(checked.sort()).toEqual(expect.arrayContaining(Object.keys(EXACT_IP_RULES).sort()));
  });

  it('every logged-out read counts in the one hourly budget of its address', () => {
    const policies: Readonly<Record<string, readonly RateLimitRule[]>> = RATE_LIMIT_POLICIES;
    const reads = documentOperations().filter(
      (operation) =>
        operation.path.startsWith('/v1/') &&
        (operation.method === 'get' ||
          ['findNearestZip', 'lookupZip', 'queryExplore', 'queryOffices'].includes(
            operation.operationId,
          )) &&
        (operation.route['auth'] === 'optional' || operation.route['auth'] === 'none'),
    );
    expect(reads.length).toBeGreaterThan(20);
    for (const read of reads) {
      const rules = policies[String(read.route['rateLimit'])] ?? [];
      const counted = rules.some((rule) => rule.action === VISITOR_HOUR_RULE.action);
      expect(counted, read.operationId).toBe(!OUTSIDE_VISITOR_HOUR.has(read.operationId));
      if (counted) {
        expect(rules, read.operationId).toContainEqual(VISITOR_HOUR_RULE);
      }
    }
  });

  it('allowWhenSuspended routes are exactly the listed writes', () => {
    expect(idsWhere((operation) => operation.route['allowWhenSuspended'] === true)).toEqual(
      ALLOW_WHEN_SUSPENDED,
    );
  });

  it('the reads opened to visitors refuse a session that ended', () => {
    expect(idsWhere((operation) => operation.route['staleSession'] === 'refuse')).toEqual(
      STALE_SESSION_REFUSED,
    );
  });

  it('recent sign-in routes are exactly export and deletion', () => {
    expect(idsWhere((operation) => operation.route['recentSignIn'] === '15m')).toEqual(
      RECENT_SIGN_IN,
    );
  });
});
