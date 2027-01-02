import { randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { eq, sql } from 'drizzle-orm';
import {
  claims,
  comments,
  declarations,
  fieldReports,
  people,
  posts,
  pushTokens,
  reports,
  roomMessages,
  surveyCounts,
  userDistricts,
  users,
} from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import {
  getTestDb,
  idAt,
  insertBlock,
  insertCandidacy,
  insertComment,
  insertConsents,
  insertConversation,
  insertElection,
  insertFeedSnapshot,
  insertFilingTrack,
  insertFollow,
  insertJurisdiction,
  insertMessage,
  insertMoneySurfaceFixture,
  insertOffice,
  insertPasskey,
  insertPerson,
  insertPost,
  insertRecordSurfaceFixture,
  insertRoom,
  insertUpload,
  insertUser,
  itWithFeedOpen,
  registerScanValue,
} from '@citizenrun/db/testing';
import type { MoneySurfaceFixture, RecordSurfaceFixture } from '@citizenrun/db/testing';
import {
  ProtectedChatBodySchema,
  ProtectedRemovalBodySchema,
  ProtectedTextBodySchema,
} from '@citizenrun/messaging/schemas/protected';
import { addDays } from '@citizenrun/rules';
import {
  AnswerFiledSurveyBodySchema,
  AppleCallbackFormSchema,
  AppleHandoffBodySchema,
  AppleNotificationBodySchema,
  CalendarFeedLinkSchema,
  CheckHandleQuerySchema,
  ClaimPersonBodySchema,
  CreateClientErrorBodySchema,
  CreateCommentBodySchema,
  CreateGroupBodySchema,
  CreateGroupResponseSchema,
  CreatePostBodySchema,
  CreateRestoreKeyBodySchema,
  CreateShareBodySchema,
  DeclarationDetailSchema,
  ERROR_CODES,
  FieldReportInputSchema,
  ISSUE_IDS,
  InvitationsPageSchema,
  LEGAL_VERSIONS,
  ListOfficesQuerySchema,
  LogoutBodySchema,
  MessageViewSchema,
  ModerateTextPayloadSchema,
  PutPersonReplyBodySchema,
  QueryCampaignsBodySchema,
  QueryOfficesBodySchema,
  ReceiveResendWebhookBodySchema,
  RecordReportInputSchema,
  RegisterPushTokenBodySchema,
  RenameGroupBodySchema,
  ReportDiscussionBodySchema,
  ReportInputSchema,
  RepostPostBodySchema,
  RestoreSessionBodySchema,
  RoomMessageInputSchema,
  RoomMessageViewSchema,
  RunForOfficeBodySchema,
  SearchQuerySchema,
  SendMessageBodySchema,
  SetHandleBodySchema,
  SetPersonPhotoBodySchema,
  SetLocationBodySchema,
  ShareOfficeBodySchema,
  SignInWithAppleBodySchema,
  SignInWithGoogleBodySchema,
  StartConversationBodySchema,
  StartConversationResponseSchema,
  StartEmailSignInBodySchema,
  SuggestPlacesBodySchema,
  UpdateDeclarationBodySchema,
  UpdateMeBodySchema,
  UpdatePersonLinksBodySchema,
  VerifyEmailSignInBodySchema,
  brandVariant,
  localDateTimeIn,
  newId,
  variantForAppEnv,
} from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { loadKeyRing, randomToken, signNotMe, signToken } from '@citizenrun/shared/crypto';
import { itemUrl as recordItemUrl } from '@citizenrun/shared/record';
import { FakeClock, marker } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { OPENAPI_FILE } from './scripts/gen-openapi.ts';
import { calendarTokenHash } from './services/calendar/calendar-token.ts';
import { issueFormToken, validateFormFields } from './web/documents/forms.ts';
import type { FormValues, PublicFormName } from './web/documents/forms.ts';
import { resetRecordContextCache, resolveRecordContext } from './services/records/context.ts';
import {
  createSupportItemRequest,
  createSupportMoneyRequest,
} from './services/records/support-report.ts';
import { createTestApp } from './testing/app.ts';
import { testApiEnv } from './testing/env.ts';
import type { TestApp } from './testing/app.ts';
import { signIn } from './testing/auth.ts';
import { insertIdentity, insertSession } from './testing/factories.ts';
import { queuedJobs } from './testing/jobs.ts';
import { fakeAddressSuggestions, fakeCensusGeocoder } from './testing/fakes/geocoder.ts';
import { FIXTURE_APPLE, FakeIdentityProviders } from './testing/fakes/identity.ts';
import { FIXTURE_CERT_FINGERPRINT, FakeRestoreKey } from './testing/fakes/restore-key.ts';
import { postSnapshotItem, runAgainstSnapshotItem } from './testing/feed-items.ts';
import { findTextInTables } from './testing/find-in-tables.ts';
import { TestPhone, hashOfText, some, wire } from './testing/protected-phone.ts';
import {
  DEFAULT_FIXTURE_POINT,
  FIXTURE_ADDRESS,
  fixtureCensusMatch,
  insertLocationFixture,
  locationBody,
} from './testing/location.ts';
import type { TestAuth, TestResponse } from './testing/request.ts';
import { turn } from './services/rooms/testing/world.ts';
import { insertSearchWorld } from './services/search/testing/search-world.fixtures.ts';
import {
  restorePowersAfterEachTest,
  seedSearchVocabulary,
} from './services/search/testing/search-vocabulary.fixtures.ts';

// TEST-privacy-logscan's API suite. The always-on scan of the harness runs after every case as well.

// The search rows write the committed sample's phrases into powers; they are put back after each case.
restorePowersAfterEachTest();

/** How a row's request is sent. */
type Transport = {
  /** JSON (the default), or Apple's url-encoded form post from Apple's origin with no client header. */
  body?: 'json' | 'form';
  /** A form post's Origin: Apple's (the default), or this site's own for the public forms. */
  origin?: 'apple' | 'public';
  /** The X-OS-Client value of a JSON request; null sends none (a provider's server call). */
  client?: string | null;
  /** A signed-in phone's request by this method (default a logged-out POST); a `get` row's fields travel in the query. */
  method?: 'get' | 'put' | 'patch';
};

/** One run's request: the app it went to, the answer, and the secrets the scan looks for besides the marker. */
type Sent = { testApp: TestApp; response: TestResponse; secrets: readonly string[] };

/** One operation that takes text a user typed or a secret, and how to run it three ways. */
type SensitiveInput = {
  path: string;
  transport?: Transport;
  /** The body fields, as dot paths, that get the marker or carry a secret of the run. */
  fields: readonly string[];
  /** A valid body without any marker, for the validation failures. */
  validBody: () => Record<string, unknown>;
  /** Whether a body is valid, so the marker goes only into values the schema admits. */
  isValid: (body: unknown) => boolean;
  /** The validation failures are sent signed in, because the route reads a session before its input. */
  signedIn?: true;
  /** The app the validation failures are sent to, when the route needs a setting the default lacks. */
  app?: () => Promise<TestApp>;
  successStatus: number;
  /** Success: the fields carry the marker where the schema admits it, or a secret the run made. */
  success: () => Promise<Sent>;
  /** The text of every stored row the success path writes, when no stored row may hold the marker. */
  storedText?: () => Promise<string>;
  /** Asserts the answer to a body with one invalid marked field; default 400 `invalid_request`. */
  expectInvalid?: (response: TestResponse) => Promise<void>;
  /** A failure inside the operation; asserts its answer and returns what it sent. */
  failInside: () => Promise<Sent>;
};

const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const IOS = 'ios/1.4.0';
const ANDROID = 'android/1.4.0';
const APPLE_ORIGIN = 'https://appleid.apple.com';
const APPLE_RETURN_PREFIX = `${brandVariant(variantForAppEnv('ci')).scheme}://auth/apple?`;
// The lengths an over-long marked value tries in turn: one past each maximum of the listed schemas.
const OVER_MAXIMUM_LENGTHS = [101, 201, 257, 513, 1025, 4097, 8193];

const START_EMAIL = '/v1/auth/email/start';
const VERIFY_EMAIL = '/v1/auth/email/verify';
const NONCE = '/v1/auth/nonce';
const APPLE = '/v1/auth/apple';
const APPLE_CALLBACK = '/v1/auth/apple/callback';
const APPLE_HANDOFF = '/v1/auth/apple/handoff';
const APPLE_NOTIFICATIONS = '/v1/auth/apple/notifications';
const GOOGLE = '/v1/auth/google';
const RESTORE_KEY = '/v1/auth/restore-key';
const RESTORE = '/v1/auth/restore';
const LOGOUT = '/v1/auth/logout';
const ME = '/v1/me';
const CHECK_HANDLE = '/v1/handles/check';
const SET_HANDLE = '/v1/me/handle';
const SUGGEST_PLACES = '/v1/geo/autocomplete';
const SET_LOCATION = '/v1/me/location';
const LIST_OFFICES = '/v1/offices';
const QUERY_OFFICES = '/v1/offices/query';
const QUERY_CAMPAIGNS = '/v1/me/campaigns/query';
const SEARCH = '/v1/search';
// A field report's path: validation answers before the office is read, so any office id serves.
const FIELD_REPORTS_OF_UNKNOWN = '/v1/offices/00000000-0000-7000-8000-00000000ffff/field-reports';
// Run and declaration paths whose validation answers before the office or declaration is read.
const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';
const RUN_FOR_UNKNOWN = `/v1/offices/${UNKNOWN_ID}/run`;
const UNKNOWN_DECLARATION = `/v1/declarations/${UNKNOWN_ID}`;
// The marked party's primary: a fixture jurisdiction's zone, and days from today to its dates.
const PARTY_ZONE = 'America/Chicago';

const PUSH_TOKENS = '/v1/me/push-tokens';
const PERMANENT_BOUNCE = { type: 'Permanent', subType: 'General' } as const;
const RESEND_WEBHOOK = '/v1/webhooks/resend';
const CALENDAR_TOKEN = '/v1/me/calendar-token';
const CALENDAR_FEED_PREFIX = '/v1/calendar/';
const WEB = 'web/1.4.0';
// A device zone no other value of a run holds, so a line that carried it would be found.
const PUSH_ZONE = 'Pacific/Chatham';
const UNSUBSCRIBE_SECONDS = 31_536_000;
const PRIMARY_IN_DAYS = 120;
const PRIMARY_FILING_CLOSES_IN_DAYS = 74;
const PETITION_COLLECTED = 7;
// A fixture key, never a real one: Geoapify with the suggestion fake behind it.
const FIXTURE_GEO_KEY = 'fixture-geo-key';
const GEOAPIFY_ENV = { GEO_PROVIDER: 'geoapify', GEO_API_KEY: FIXTURE_GEO_KEY } as const;

// Every request comes from its own address, so no case nears a per-replica limit.
const TEST_NETS = ['203.0.113', '198.51.100'];
const HOSTS_PER_NET = 254;
let nextHost = 0;
function freshIp(): string {
  const net = TEST_NETS[Math.floor(nextHost / HOSTS_PER_NET) % TEST_NETS.length] ?? '203.0.113';
  const ip = `${net}.${String((nextHost % HOSTS_PER_NET) + 1)}`;
  nextHost += 1;
  return ip;
}

// Each provider row signs in a subject of its own.
let nextSubject = 1;
function freshSubject(): string {
  const subject = `000555.privacy.${String(nextSubject)}`;
  nextSubject += 1;
  return subject;
}

/** A test address holding the lower-cased marker; the email schema lower-cases what it admits. */
function markedEmail(prefix: string): string {
  return `${prefix}${marker().toLowerCase()}@example.test`;
}

/** A marked value of exactly `length` characters. */
function markerOfLength(length: number): string {
  const value = marker();
  return value.repeat(Math.ceil(length / value.length)).slice(0, length);
}

function clientErrorBody(): Record<string, unknown> {
  return {
    name: 'TypeError',
    code: 'render.failed',
    route: '/office/[slug]',
    component: 'OfficeScreen',
    appVersion: '1.4.0',
    platform: 'web',
    frames: [{ file: 'src/features/office/office-screen.tsx', line: 42, column: 7 }],
    requestId: newId(),
  };
}

function signupDetails(): Record<string, unknown> {
  return {
    age: { method: 'none', sourceTier: null },
    agreements: {
      termsVersion: LEGAL_VERSIONS.terms,
      contentPolicyVersion: LEGAL_VERSIONS.content_policy,
      privacyPolicyVersion: LEGAL_VERSIONS.privacy_policy,
    },
    state: 'TX',
  };
}

// A database whose every insert rejects with the marker in the error's message; nothing else of it
// is read by the operations listed here.
function insertRejectingDb(): Db {
  const rejectingInsert = {
    values: () => Promise.reject(new Error(`insert failed ${marker()}`)),
  };
  return new Proxy(
    {},
    {
      get(_target, property) {
        if (property === 'insert') {
          return () => rejectingInsert;
        }
        throw new Error(`db.${String(property)} is not part of this fake`);
      },
    },
  ) as Db; // a fake with only the insert path the operations use
}

/** A test app with the fixture Apple and Google settings and the fake key sets behind them. */
async function providerApp(): Promise<{ testApp: TestApp; identity: FakeIdentityProviders }> {
  const clock = new FakeClock();
  const identity = new FakeIdentityProviders(clock);
  const testApp = await createTestApp({
    clock,
    identity,
    env: { ...identity.appleEnv(), ...identity.googleEnv() },
  });
  return { testApp, identity };
}

function wrapResponse(response: Response): TestResponse {
  return {
    status: response.status,
    headers: response.headers,
    json: async <T = unknown>(): Promise<T> => {
      const parsed: unknown = await response.json();
      return parsed as T; // the caller names the shape it expects
    },
    text: () => response.text(),
  };
}

async function post(
  testApp: TestApp,
  path: string,
  body: unknown,
  transport: Transport = {},
): Promise<TestResponse> {
  if (transport.body === 'form') {
    const fields = Object.entries(body as Record<string, unknown>).map(
      ([name, value]): [string, string] => [name, String(value)],
    ); // a form row's body holds strings only
    const response = await testApp.app.request(
      new URL(path, testApp.deps.env.PUBLIC_URL).toString(),
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Origin: transport.origin === 'public' ? testApp.deps.env.PUBLIC_URL : APPLE_ORIGIN,
          'x-real-ip': freshIp(),
        },
        body: new URLSearchParams(fields).toString(),
      },
    );
    return wrapResponse(response);
  }
  return testApp.request.post(path, {
    client: transport.client === undefined ? IOS : transport.client,
    ip: freshIp(),
    body,
  });
}

/** A signed-in phone's request by `transport.method`: the fields in the query for `get`, else the JSON body. */
async function sendSignedIn(
  testApp: TestApp,
  path: string,
  fields: Record<string, unknown>,
  transport: Transport,
  auth: TestAuth,
): Promise<TestResponse> {
  const options = { auth, client: transport.client ?? IOS, ip: freshIp() };
  if (transport.method === 'get') {
    const query = Object.fromEntries(
      Object.entries(fields).map(([name, value]): [string, string] => [name, String(value)]),
    );
    return testApp.request.get(path, { ...options, query });
  }
  if (transport.method === 'put') {
    return testApp.request.put(path, { ...options, body: fields });
  }
  if (transport.method === 'patch') {
    return testApp.request.patch(path, { ...options, body: fields });
  }
  return testApp.request.post(path, { ...options, body: fields });
}

/** A user with the four sign-up agreements (so a bio needs no other answer), signed in by bearer. */
async function signedInUser(testApp: TestApp): Promise<TestAuth> {
  const user = await insertUser(testApp.deps.db);
  await insertConsents(testApp.deps.db, user.id);
  return signIn(testApp.deps.db, user, 'bearer');
}

/** The lower-cased marker: 20 characters a handle admits, stored as typed. */
function markedHandle(): string {
  return marker().toLowerCase();
}

/** Removes any user an earlier run left holding the marked handle (the rows share one database). */
async function freeMarkedHandle(testApp: TestApp): Promise<void> {
  await testApp.deps.db.delete(users).where(eq(users.handle, markedHandle()));
}

type NonceResult = { nonce: string; nonceHash: string; state: string; expiresAt: string };

async function issueNonce(testApp: TestApp, client: string): Promise<NonceResult> {
  const response = await post(testApp, NONCE, {}, { client });
  expect(response.status).toBe(200);
  return response.json<NonceResult>();
}

/** E-AUTH-01 for `email` on `testApp`: the pending token and the code the capture mailer holds. */
async function startEmail(
  testApp: TestApp,
  email: string,
): Promise<{ pendingToken: string; code: string }> {
  const response = await post(testApp, START_EMAIL, { email });
  expect(response.status).toBe(200);
  const { pendingToken } = await response.json<{ pendingToken: string }>();
  const code = testApp.fakes.mailer.codeFor(email) ?? '';
  expect(code).toMatch(/^[0-9]{6}$/);
  return { pendingToken, code };
}

/** A test app whose certificate setting names the fixture signing certificate. */
function restoreKeyApp(): Promise<TestApp> {
  return createTestApp({ env: { ANDROID_CERT_FINGERPRINTS: FIXTURE_CERT_FINGERPRINT } });
}

/** A user signed in on an Android phone. */
async function androidUser(testApp: TestApp): Promise<TestAuth> {
  const user = await insertUser(testApp.deps.db);
  const { token } = await insertSession(testApp.deps.db, { userId: user.id, platform: 'android' });
  return { kind: 'bearer', token };
}

/** E-AUTH-12 for a new Android session: the key, the answer and every secret on the way. */
async function registeredKey(
  testApp: TestApp,
): Promise<{ key: FakeRestoreKey; response: TestResponse; secrets: string[] }> {
  const auth = await androidUser(testApp);
  const nonce = await issueNonce(testApp, ANDROID);
  const key = new FakeRestoreKey();
  const credential = key.create(nonce.nonce);
  const body = { nonce: nonce.nonce, credential };
  const response = await sendSignedIn(testApp, RESTORE_KEY, body, { client: ANDROID }, auth);
  expect(response.status).toBe(204);
  const { clientDataJSON, attestationObject } = credential.response;
  const secrets = [clientDataJSON, attestationObject, nonce.nonce, nonce.nonceHash, auth.token];
  return { key, response, secrets };
}

/** A string field of a log line or row equal to the code: the code as JSON writes it. */
function asJsonString(value: string): string {
  return JSON.stringify(value);
}

function returnQuery(response: TestResponse): URLSearchParams {
  expect(response.status).toBe(302);
  const location = response.headers.get('location') ?? '';
  expect(location.startsWith(APPLE_RETURN_PREFIX)).toBe(true);
  expectNoMarkerIn(location);
  return new URLSearchParams(location.slice(APPLE_RETURN_PREFIX.length));
}

async function expectReturnError(response: TestResponse, error: string): Promise<void> {
  expect(returnQuery(response).get('error')).toBe(error);
  expect(await response.text()).toBe('');
}

/** Apple's form post for a fresh nonce on `testApp`, with the marker in `code` and in `user`. */
async function markedCallbackForm(
  testApp: TestApp,
  identity: FakeIdentityProviders,
): Promise<{ form: Record<string, string>; nonce: NonceResult; idToken: string }> {
  const nonce = await issueNonce(testApp, ANDROID);
  const email = markedEmail('c');
  const idToken = await identity.appleIdToken({
    aud: FIXTURE_APPLE.servicesId,
    nonce: nonce.nonceHash,
    sub: freshSubject(),
    email,
    email_verified: true,
  });
  const user = JSON.stringify({ name: { firstName: marker(), lastName: marker() }, email });
  return {
    form: { state: nonce.state, code: marker(), id_token: idToken, user },
    nonce,
    idToken,
  };
}

/** E-AUTH-03 then E-AUTH-05 on `testApp`: the redirect's hand-off code and every secret on the way. */
async function appleHandoffCode(
  testApp: TestApp,
  identity: FakeIdentityProviders,
): Promise<{ code: string; nonce: NonceResult; secrets: string[] }> {
  const { form, nonce, idToken } = await markedCallbackForm(testApp, identity);
  const response = await post(testApp, APPLE_CALLBACK, form, { body: 'form' });
  const code = returnQuery(response).get('code') ?? '';
  expect(code).toMatch(TOKEN_PATTERN);
  return { code, nonce, secrets: [code, nonce.nonce, nonce.nonceHash, nonce.state, idToken] };
}

function base64Url(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64url');
}

/** The typed text of an address or place query, with the marker in it. */
function markedQuery(): string {
  return `Fixture ${marker()}`;
}

/** A test app on Geoapify whose suggestion fake answers the marked query with one suggestion. */
async function geoapifyApp(): Promise<TestApp> {
  const testApp = await createTestApp({ env: GEOAPIFY_ENV });
  fakeAddressSuggestions(testApp.fakes.outbound, {
    [markedQuery()]: [{ formatted: `1 Fixture Way ${marker()}`, lat: 30.1, lon: -39.9 }],
  });
  return testApp;
}

let nextUnmarked = 1;

/** A user whose email holds no marker, signed in by bearer, so a table scan for it means something. */
async function unmarkedUserWithId(testApp: TestApp): Promise<{ userId: string; auth: TestAuth }> {
  const email = `fixture.places.${String(nextUnmarked)}@example.test`;
  nextUnmarked += 1;
  const user = await insertUser(testApp.deps.db, { email });
  return { userId: user.id, auth: await signIn(testApp.deps.db, user, 'bearer') };
}

async function unmarkedUser(testApp: TestApp): Promise<TestAuth> {
  return (await unmarkedUserWithId(testApp)).auth;
}

/** A typed street address with the marker in it. */
function markedAddress(): string {
  return `${marker()} Fixture Road`;
}

/** The default point's body; both coordinates are registered with the always-on scan. */
function markedPoint(): Record<string, unknown> {
  return locationBody(DEFAULT_FIXTURE_POINT.lat, DEFAULT_FIXTURE_POINT.lng);
}

/** A `near` filter around the default point; both coordinates are registered with the always-on scan. */
function nearPoint(): Record<string, unknown> {
  const { lat, lng } = locationBody(DEFAULT_FIXTURE_POINT.lat, DEFAULT_FIXTURE_POINT.lng);
  return { lat, lng, radiusKm: 25 };
}

/** The coordinates of the default point as six-decimal text, the form the scan looks for. */
function pointTexts(): string[] {
  return [DEFAULT_FIXTURE_POINT.lat.toFixed(6), DEFAULT_FIXTURE_POINT.lng.toFixed(6)];
}

/** A report's note with the marker in it. */
function markedNote(): string {
  return `Fixture note ${marker()}`;
}

/** Sealed bytes as they come from a device; here they are the marked note, so that a trace of them is found. */
const sealedNote = (): string => wire(Buffer.from(markedNote(), 'utf8'));

/** Two people with a device each, and the chat between them with its first text. */
async function protectedPair() {
  const testApp = await createTestApp();
  await testApp.deps.db.execute(
    sql`update app_flags set enabled = true where key = 'protected_chats'`,
  );
  const [ann, ben] = [await TestPhone.ready(testApp), await TestPhone.ready(testApp)];
  const { chat, text, token } = ann.chatWith(ben);
  const body = { ...chat, start: { ...chat.start, text: { ...text, envelope: sealedNote() } } };
  const begin = (): Promise<TestResponse> => ann.post('/protected-chats', body);
  return { testApp, ann, ben, body, token, begin };
}

/** A sealed text with bytes that mean nothing. */
const unmarkedText = () => ({
  message: newId(),
  period: 1,
  epoch: 1,
  envelope: some(),
  sendNumber: 1,
  lists: 1,
  removeHash: hashOfText(some(32)),
  files: [],
});

/** A group, open for sending, with one signed-in member, whose email holds no marker. */
async function groupMember(
  testApp: TestApp,
): Promise<{ roomId: string; userId: string; auth: TestAuth }> {
  await turn(testApp, 'room_joins_open', true);
  await turn(testApp, 'room_sends_open', true);
  await turn(testApp, 'room_files_open', true);
  const { userId, auth } = await unmarkedUserWithId(testApp);
  const room = await insertRoom(testApp.deps.db, {
    kind: 'group',
    name: 'Fixture group',
    members: [userId],
  });
  return { roomId: room.id, userId, auth };
}

/** A new group of a signed-in user, made with this name. */
async function groupNamed(
  testApp: TestApp,
  auth: TestAuth,
  name: string,
  inviteeIds: readonly string[],
): Promise<TestResponse> {
  return sendSignedIn(
    testApp,
    '/v1/groups',
    { createKey: newId(), name, inviteeIds: [...inviteeIds] },
    {},
    auth,
  );
}

/** A link whose host holds the marker; the API stores it lower-cased and never requests it. */
function markedLink(): string {
  return `https://${marker()}.example.test/page`;
}

/** An office and a signed-in user whose email holds no marker. */
async function reportingUser(
  testApp: TestApp,
): Promise<{ path: string; userId: string; auth: TestAuth }> {
  const office = await insertOffice(testApp.deps.db);
  const { userId, auth } = await unmarkedUserWithId(testApp);
  return { path: `/v1/offices/${office.id}/field-reports`, userId, auth };
}

/** An official FEC page with the marker in its query: on the money rows' allow-list. */
function markedFecSource(): string {
  return `https://www.fec.gov/data/committee/C99997000/?fixture=${marker()}`;
}

// The money fixture of the current test: one case may make several apps over one database.
let moneyFixture: MoneySurfaceFixture | null = null;

async function moneyFixtureOnce(testApp: TestApp): Promise<MoneySurfaceFixture> {
  if (moneyFixture !== null) {
    const [present] = await getTestDb().execute<{ id: string }>(
      sql`select id from people where id = ${moneyFixture.personIds[0] ?? ''}::uuid`,
      'objects',
    );
    if (present !== undefined) {
      return moneyFixture;
    }
  }
  moneyFixture = await insertMoneySurfaceFixture(testApp.deps.db);
  return moneyFixture;
}

/** A test app holding the money surface fixture with Funding on, and a reporter a month old. */
async function moneyReportApp(): Promise<{
  testApp: TestApp;
  fixture: MoneySurfaceFixture;
  userId: string;
  auth: TestAuth;
}> {
  const testApp = await createTestApp();
  const fixture = await moneyFixtureOnce(testApp);
  resetRecordContextCache();
  testApp.deps.clock.advance(30_000);
  const createdAt = new Date(testApp.deps.clock.now().getTime() - 30 * 24 * 60 * 60 * 1000);
  const email = `fixture.reporter.${String(nextUnmarked)}@example.test`;
  nextUnmarked += 1;
  const user = await insertUser(testApp.deps.db, { email, createdAt, onboardedAt: createdAt });
  return { testApp, fixture, userId: user.id, auth: await signIn(testApp.deps.db, user, 'bearer') };
}

// The record fixture of the current test, over the money fixture: one case may make several apps
// over one database.
let recordFixture: RecordSurfaceFixture | null = null;

async function recordFixtureOnce(testApp: TestApp): Promise<RecordSurfaceFixture> {
  await moneyFixtureOnce(testApp);
  if (recordFixture !== null) {
    const [present] = await getTestDb().execute<{ id: string }>(
      sql`select id from people where id = ${recordFixture.holderId}::uuid`,
      'objects',
    );
    if (present !== undefined) {
      return recordFixture;
    }
  }
  recordFixture = await insertRecordSurfaceFixture(testApp.deps.db);
  return recordFixture;
}

/** The path of E-REC-09 and E-REC-10 for a person and an issue. */
function replyPath(personId: string, issueId: string): string {
  return `/v1/people/${personId}/replies/${issueId}`;
}

/**
 * A test app holding the record surface fixture with records on, whose officeholder is claimed
 * by `owner` (a finished user whose email holds no marker), and a second such user who is not
 * the owner.
 */
async function replyApp(): Promise<{
  testApp: TestApp;
  record: RecordSurfaceFixture;
  owner: { userId: string; auth: TestAuth };
  other: { userId: string; auth: TestAuth };
}> {
  const testApp = await createTestApp();
  const record = await recordFixtureOnce(testApp);
  resetRecordContextCache();
  testApp.deps.clock.advance(30_000);
  const owner = await unmarkedUserWithId(testApp);
  const other = await unmarkedUserWithId(testApp);
  await testApp.deps.db.execute(
    sql`update people set claimed_by = ${owner.userId}::uuid where id = ${record.holderId}::uuid`,
  );
  return { testApp, record, owner, other };
}

function markedReply(): string {
  return `Fixture reply ${marker()}`;
}

/** The text of every stored reply. */
async function storedReplies(): Promise<string> {
  const rows = await getTestDb().execute<{ text: string }>(
    sql`select coalesce(string_agg(body, ' '), '') as text from person_replies`,
    'objects',
  );
  return rows[0]?.text ?? '';
}

/** The tables and columns that hold the marker, other than the fixture's own report note. */
async function markedColumns(): Promise<string[]> {
  return findTextInTables(getTestDb(), marker());
}

/** A test app holding TEST-search's fixture world and the committed sample's search vocabulary. */
async function searchApp(): Promise<TestApp> {
  const testApp = await createTestApp();
  await seedSearchVocabulary(testApp.deps.db);
  await insertSearchWorld(testApp.deps.db);
  return testApp;
}

/** A question that finds offices on the search world, with the marker in it. */
function markedSearch(): string {
  return `who sets my electric rates ${marker()}`;
}

/** The search_log rows' query text, joined. */
async function searchLogText(): Promise<string> {
  const rows = await getTestDb().execute<{ text: string }>(
    sql`select coalesce(string_agg(query, ' '), '') as text from search_log`,
    'objects',
  );
  return rows[0]?.text ?? '';
}

/** A test app with the location fixture and a Census fake that matches the marked address. */
async function locationApp(): Promise<TestApp> {
  const testApp = await createTestApp();
  await insertLocationFixture(testApp.deps.db, testApp.deps.clock.now());
  fakeCensusGeocoder(testApp.fakes.outbound, { [markedAddress()]: fixtureCensusMatch('99001') });
  return testApp;
}

/** The ballot line of the marked party: the line pattern admits only the lower-cased marker. */
function markedLine(): string {
  return `party:${marker().toLowerCase()}`;
}

function runPath(officeId: string): string {
  return `/v1/offices/${officeId}/run`;
}

/** A partisan office whose upcoming primary's party is the lower-cased marker, so it offers `markedLine()`. */
async function markedPartyOffice(testApp: TestApp): Promise<string> {
  const { db, clock } = testApp.deps;
  const now = clock.now();
  const today = localDateTimeIn(PARTY_ZONE, now).date;
  const jurisdiction = await insertJurisdiction(db, { timezone: PARTY_ZONE });
  const office = await insertOffice(db, { jurisdictionId: jurisdiction.id, partisan: true });
  const primary = await insertElection(
    db,
    {
      officeId: office.id,
      kind: 'primary',
      party: marker().toLowerCase(),
      electionDate: addDays(today, PRIMARY_IN_DAYS),
    },
    { now },
  );
  await insertFilingTrack(
    db,
    {
      electionId: primary.id,
      track: 'party_primary',
      closesOn: addDays(today, PRIMARY_FILING_CLOSES_IN_DAYS),
    },
    { now },
  );
  return office.id;
}

/** Runs for the office with no ballot line; returns the declaration id and the plan's first step id. */
async function runWithoutLine(
  testApp: TestApp,
  officeId: string,
  auth: TestAuth,
): Promise<{ declarationId: string; stepId: string }> {
  const response = await sendSignedIn(testApp, runPath(officeId), {}, {}, auth);
  expect(response.status).toBe(201);
  const detail = DeclarationDetailSchema.parse(await response.json());
  const stepId = detail.plan.steps[0]?.id;
  if (stepId === undefined) {
    throw new Error('The plan has no step.');
  }
  return { declarationId: detail.declaration.id, stepId };
}

/** The stored declarations of a user as text, the columns a refused change may not have touched. */
async function declarationText(userId: string): Promise<string> {
  const rows = await getTestDb()
    .select({ ballotLine: declarations.ballotLine, planState: declarations.planState })
    .from(declarations)
    .where(eq(declarations.userId, userId));
  return JSON.stringify(rows);
}

/** Every operation with a string field in its body or query that gets the marker. */
let pushTokenCount = 0;

/** An Expo push token carrying the marker, unique in the run (the token is the table's key). */
function markedPushToken(): string {
  pushTokenCount += 1;
  return `ExponentPushToken[${marker()}-${String(pushTokenCount)}]`;
}

/** The zones stored with `token`: one row once registered, none before or after its session. */
async function pushTokenZones(token: string): Promise<(string | null)[]> {
  const rows = await getTestDb()
    .select({ timezone: pushTokens.timezone })
    .from(pushTokens)
    .where(eq(pushTokens.token, token));
  return rows.map((row) => row.timezone);
}

/** A webhook signing secret made in the test: 32 random bytes, never a real credential. */
function webhookSecret(): string {
  return `whsec_${randomBytes(32).toString('base64')}`;
}

async function webhookApp(): Promise<{ testApp: TestApp; secret: string }> {
  const secret = webhookSecret();
  return { testApp: await createTestApp({ env: { RESEND_WEBHOOK_SECRET: secret } }), secret };
}

/** Resend's call: the body signed with `secret`, with no client header, no Origin and no session. */
async function deliverWebhook(
  testApp: TestApp,
  secret: string,
  event: unknown,
): Promise<TestResponse> {
  const signed = testApp.fakes.mailer.signWebhook(event, secret, {
    timestamp: Math.floor(testApp.deps.clock.now().getTime() / 1000),
  });
  const response = await testApp.app.request(
    new URL(RESEND_WEBHOOK, testApp.deps.env.PUBLIC_URL).toString(),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-real-ip': freshIp(), ...signed.headers },
      body: signed.body,
    },
  );
  return wrapResponse(response);
}

async function emailStatusOf(userId: string): Promise<string | null> {
  const [row] = await getTestDb()
    .select({ emailStatus: users.emailStatus })
    .from(users)
    .where(eq(users.id, userId));
  return row?.emailStatus ?? null;
}

/** A request to the server-rendered unsubscribe page, outside /v1, as a browser sends it. */
async function unsubscribePage(
  testApp: TestApp,
  method: 'GET' | 'POST',
  token: string,
): Promise<TestResponse> {
  const url = new URL(
    `/unsubscribe?token=${encodeURIComponent(token)}`,
    testApp.deps.env.PUBLIC_URL,
  );
  const headers: Record<string, string> = { 'x-real-ip': freshIp() };
  if (method === 'POST') {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    headers['Origin'] = testApp.deps.env.PUBLIC_URL;
  }
  const response = await testApp.app.request(url.toString(), {
    method,
    headers,
    ...(method === 'POST' ? { body: '' } : {}),
  });
  return wrapResponse(response);
}

// The claims address of the apps a claim is sent to (D-798), and the campaign site of a claim.
const CLAIMS_EMAIL = 'claims@example.test';
const CAMPAIGN_SITE = 'https://campaign.example.test';

async function claimsApp(): Promise<TestApp> {
  return createTestApp({ env: { CLAIMS_EMAIL } });
}

/** A filed candidate nobody has claimed, in the test state. */
async function claimableCandidate(testApp: TestApp): Promise<string> {
  const election = await insertElection(testApp.deps.db);
  const person = await insertPerson(testApp.deps.db);
  await insertCandidacy(testApp.deps.db, { personId: person.id, electionId: election.id });
  return person.id;
}

/** The claim's marked evidence. */
function markedEvidence(): string {
  return `Fixture evidence ${marker()}`;
}

/** A sender address at the campaign's domain, its local part the marker. */
function markedSender(): string {
  return `press.${marker()}@campaign.example.test`;
}

async function storedClaims(
  userId: string,
): Promise<{ evidence: string | null; sender: string }[]> {
  return getTestDb()
    .select({ evidence: claims.evidence, sender: claims.senderEmail })
    .from(claims)
    .where(eq(claims.userId, userId));
}

/** A claimed candidate of the test state and its owner, signed in. */
async function ownedCandidate(
  testApp: TestApp,
): Promise<{ personId: string; userId: string; auth: TestAuth }> {
  const { userId, auth } = await unmarkedUserWithId(testApp);
  const election = await insertElection(testApp.deps.db);
  const person = await insertPerson(testApp.deps.db, { claimedBy: userId });
  await insertCandidacy(testApp.deps.db, { personId: person.id, electionId: election.id });
  return { personId: person.id, userId, auth };
}

/** An https link on the synthetic domain whose path is the marker. */
function markedPersonLink(): string {
  return `https://example.test/${marker()}`;
}

async function pendingLinksOf(personId: string): Promise<unknown> {
  const [row] = await getTestDb()
    .select({ pending: people.pendingLinks })
    .from(people)
    .where(eq(people.id, personId));
  return row?.pending ?? null;
}

// The two public forms (E-WEB-31, E-WEB-33): outside /v1 and the OpenAPI document, keyed by their
// method and path, with a url-encoded body from this site's own origin.
const SUPPORT_FORM = '/support';
const IMAGE_FORM = '/report-intimate-image';
const PUBLIC_FORM_ROWS: readonly string[] = [`POST ${SUPPORT_FORM}`, `POST ${IMAGE_FORM}`];
const PUBLIC_FORM_TRANSPORT: Transport = { body: 'form', origin: 'public' };
// The fixed time of the validation runs' app, so a token signed beforehand is valid when sent.
const PUBLIC_FORM_VALIDATION_NOW = '2030-03-04T15:00:00.000Z';
// A day of its own for the ceiling run, so its full counter is seen by no other run.
const PUBLIC_FORM_CEILING_NOW = '2031-05-06T15:00:00.000Z';
const PUBLIC_FORM_MIN_AGE_MS = 60_000;

/** A token of `form` signed a minute before `now` with the test environment's key ring. */
function publicFormToken(form: PublicFormName, now: string): string {
  const env = testApiEnv();
  const ring = loadKeyRing(env.APP_SECRET, env.APP_SECRET_PREVIOUS ?? null);
  return issueFormToken(ring, form, new Date(Date.parse(now) - PUBLIC_FORM_MIN_AGE_MS));
}

/** A form page's token on `testApp`, read from the page; the clock then moves 3 seconds. */
async function publicFormTokenFrom(testApp: TestApp, path: string): Promise<string> {
  const page = await testApp.app.request(new URL(path, testApp.deps.env.PUBLIC_URL).toString(), {
    headers: { 'x-real-ip': freshIp() },
  });
  expect(page.status).toBe(200);
  const token = /name="formToken" value="([^"]+)"/.exec(await page.text())?.[1] ?? '';
  expect(token).not.toBe('');
  testApp.fakes.clock.advance(3000);
  return token;
}

/** The string fields of a form row's body, as the form reads them. */
function formValuesOf(body: unknown): FormValues {
  const values: Record<string, string> = {};
  for (const [name, value] of Object.entries(body as Record<string, unknown>)) {
    values[name] = String(value); // a form row's body holds strings only
  }
  return values;
}

/** The fields of a public form with the marker in every listed field. */
function markedFormFields(form: PublicFormName, token: string): Record<string, string> {
  return {
    formToken: token,
    ...(form === 'support' ? { kind: 'photo' } : { affirm: 'yes' }),
    fullName: `Fixture ${marker()}`,
    contact: markedEmail('f'),
    url: `https://app.example.test/p/${marker()}`,
    description: `Fixture ${marker()}`,
    website: '',
  };
}

async function expectFormPage(response: TestResponse, status: number): Promise<void> {
  expect(response.status).toBe(status);
  expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
  expect(response.headers.get('cache-control')).toBe('no-store');
  await response.text();
}

/** The SENSITIVE_INPUTS row of one public form. */
function publicFormRow(form: PublicFormName, path: string): SensitiveInput {
  const validBody = (): Record<string, unknown> => ({
    formToken: publicFormToken(form, PUBLIC_FORM_VALIDATION_NOW),
    ...(form === 'support' ? { kind: 'photo' } : { affirm: 'yes' }),
    fullName: 'Fixture Name',
    contact: 'person@example.test',
    url: '',
    description: 'Fixture description.',
    website: '',
  });
  return {
    path,
    transport: PUBLIC_FORM_TRANSPORT,
    fields: ['fullName', 'contact', 'url', 'description'],
    validBody,
    isValid: (body) => Object.keys(validateFormFields(form, formValuesOf(body))).length === 0,
    app: () => createTestApp({ clock: new FakeClock(PUBLIC_FORM_VALIDATION_NOW) }),
    successStatus: 200,
    success: async () => {
      const testApp = await createTestApp();
      const token = await publicFormTokenFrom(testApp, path);
      const response = await post(
        testApp,
        path,
        markedFormFields(form, token),
        PUBLIC_FORM_TRANSPORT,
      );
      return { testApp, response, secrets: [] };
    },
    // The form is shown again with the values, a 400 page and never a JSON envelope.
    expectInvalid: (response) => expectFormPage(response, 400),
    // The daily ceiling reached: a 503 page, nothing stored.
    failInside: async () => {
      const testApp = await createTestApp({ clock: new FakeClock(PUBLIC_FORM_CEILING_NOW) });
      const token = await publicFormTokenFrom(testApp, path);
      const day = PUBLIC_FORM_CEILING_NOW.slice(0, 10);
      const counter = form === 'support' ? 'removal.public.day' : 'removal.intimate.day';
      await getTestDb().execute(
        sql`insert into usage_counters (name, period, count) values (${counter}, ${day}, 500)
            on conflict (name, period) do update set count = excluded.count`,
      );
      const response = await post(
        testApp,
        path,
        markedFormFields(form, token),
        PUBLIC_FORM_TRANSPORT,
      );
      await expectFormPage(response, 503);
      await getTestDb().execute(
        sql`delete from usage_counters where name = ${counter} and period = ${day}`,
      );
      return { testApp, response, secrets: [] };
    },
  };
}

/** Sharing starts switched off. */
async function openSharing(): Promise<void> {
  await getTestDb().execute(sql`update app_flags set enabled = true where key = 'shares_open'`);
}

const SENSITIVE_INPUTS: Readonly<Record<string, SensitiveInput>> = {
  [`POST ${SUPPORT_FORM}`]: publicFormRow('support', SUPPORT_FORM),
  [`POST ${IMAGE_FORM}`]: publicFormRow('intimate_image', IMAGE_FORM),
  createClientError: {
    path: '/v1/client-errors',
    transport: { client: 'web' },
    fields: ['name', 'code', 'route', 'component', 'appVersion', 'frames.0.file', 'requestId'],
    validBody: clientErrorBody,
    isValid: (body) => CreateClientErrorBodySchema.safeParse(body).success,
    successStatus: 204,
    // The marker goes only into keys the schema drops.
    success: async () => {
      const testApp = await createTestApp();
      const body = {
        ...clientErrorBody(),
        message: marker(),
        stack: `Error: ${marker()}\n    at fixture (src/app.ts:1:1)`,
      };
      const response = await post(testApp, '/v1/client-errors', body, { client: 'web' });
      return { testApp, response, secrets: [] };
    },
    storedText: async () => {
      const rows = await getTestDb().execute<{ text: string }>(
        sql`select coalesce(string_agg(t::text, ''), '') as text from client_errors t`,
        'objects',
      );
      return rows[0]?.text ?? '';
    },
    // Valid fields carry the marker where the schema admits it, and the write throws.
    failInside: async () => {
      const testApp = await createTestApp({ db: insertRejectingDb() });
      const fields = SENSITIVE_INPUTS['createClientError']?.fields ?? [];
      const body = clientErrorBody();
      let marked = 0;
      for (const field of fields) {
        for (const candidate of [marker(), `/${marker()}`]) {
          const tried = structuredClone(body);
          setAt(tried, field, candidate);
          if (CreateClientErrorBodySchema.safeParse(tried).success) {
            setAt(body, field, candidate);
            marked += 1;
            break;
          }
        }
      }
      expect(marked).toBeGreaterThan(0);
      const response = await post(testApp, '/v1/client-errors', body, { client: 'web' });
      await expectEnvelope(response, 'internal');
      const errorLines = testApp.logs.filter((line) => line.parsed['event'] === 'request.error');
      expect(errorLines).toHaveLength(1);
      return { testApp, response, secrets: [] };
    },
  },
  startEmailSignIn: {
    path: START_EMAIL,
    fields: ['email'],
    validBody: () => ({ email: 'person@example.test' }),
    isValid: (body) => StartEmailSignInBodySchema.safeParse(body).success,
    successStatus: 200,
    success: async () => {
      const testApp = await createTestApp();
      const email = markedEmail('m');
      const response = await post(testApp, START_EMAIL, { email });
      const { pendingToken } = await response.json<{ pendingToken: string }>();
      const code = testApp.fakes.mailer.codeFor(email) ?? '';
      expect(code).toMatch(/^[0-9]{6}$/);
      return { testApp, response, secrets: [pendingToken, asJsonString(code)] };
    },
    // The capture mailer's provider 5xx.
    failInside: async () => {
      const testApp = await createTestApp();
      testApp.fakes.mailer.failNext('5xx');
      const response = await post(testApp, START_EMAIL, { email: markedEmail('m') });
      await expectEnvelope(response, 'unavailable');
      expect(testApp.fakes.mailer.sent).toHaveLength(0);
      return { testApp, response, secrets: [] };
    },
  },
  verifyEmailSignIn: {
    path: VERIFY_EMAIL,
    fields: ['pendingToken', 'code', 'signup.state'],
    validBody: () => ({ pendingToken: randomToken(), code: '123456', signup: signupDetails() }),
    isValid: (body) => VerifyEmailSignInBodySchema.safeParse(body).success,
    successStatus: 200,
    success: async () => {
      const testApp = await createTestApp();
      const { pendingToken, code } = await startEmail(testApp, markedEmail('v'));
      const response = await post(testApp, VERIFY_EMAIL, {
        pendingToken,
        code,
        signup: signupDetails(),
      });
      return { testApp, response, secrets: [pendingToken, asJsonString(code)] };
    },
    // A wrong code.
    failInside: async () => {
      const testApp = await createTestApp();
      const { pendingToken, code } = await startEmail(testApp, markedEmail('w'));
      const wrong = code === '000000' ? '000001' : '000000';
      const response = await post(testApp, VERIFY_EMAIL, {
        pendingToken,
        code: wrong,
        signup: signupDetails(),
      });
      await expectEnvelope(response, 'code_invalid');
      return {
        testApp,
        response,
        secrets: [pendingToken, asJsonString(code), asJsonString(wrong)],
      };
    },
  },
  signInWithApple: {
    path: APPLE,
    fields: ['idToken', 'nonce', 'code', 'name.givenName', 'name.familyName'],
    validBody: () => ({
      idToken: 'header.payload.signature',
      code: 'fixture-code',
      nonce: randomToken(),
      name: { givenName: 'Given', familyName: 'Family' },
    }),
    isValid: (body) => SignInWithAppleBodySchema.safeParse(body).success,
    successStatus: 200,
    success: async () => {
      const { testApp, identity } = await providerApp();
      identity.registerAppleEndpoints(testApp.fakes.outbound);
      const nonce = await issueNonce(testApp, IOS);
      const idToken = await identity.appleIdToken({
        nonce: nonce.nonceHash,
        sub: freshSubject(),
        email: markedEmail('a'),
        email_verified: true,
      });
      const response = await post(testApp, APPLE, {
        idToken,
        code: marker(),
        nonce: nonce.nonce,
        name: { givenName: marker(), familyName: marker() },
        signup: signupDetails(),
      });
      expect(identity.exchanges.map((exchange) => exchange.code)).toEqual([marker()]);
      return { testApp, response, secrets: [idToken, nonce.nonce, nonce.nonceHash] };
    },
    // Apple's token endpoint answers 500 with the marker in its body; the sign-in still succeeds.
    failInside: async () => {
      const { testApp, identity } = await providerApp();
      testApp.fakes.outbound.on('appleid.apple.com', 'POST', '/auth/token', () => ({
        status: 500,
        body: `token endpoint failed ${marker()}`,
      }));
      const nonce = await issueNonce(testApp, IOS);
      const idToken = await identity.appleIdToken({
        nonce: nonce.nonceHash,
        sub: freshSubject(),
        email: markedEmail('b'),
        email_verified: true,
      });
      const response = await post(testApp, APPLE, {
        idToken,
        code: marker(),
        nonce: nonce.nonce,
        name: { givenName: marker(), familyName: marker() },
        signup: signupDetails(),
      });
      expect(response.status).toBe(200);
      expect(testApp.fakes.outbound.calls.map((call) => call.path)).toEqual(['/auth/token']);
      return { testApp, response, secrets: [idToken, nonce.nonce, nonce.nonceHash] };
    },
  },
  appleSignInCallback: {
    path: APPLE_CALLBACK,
    transport: { body: 'form' },
    fields: ['id_token', 'code', 'state', 'user'],
    validBody: () => ({ state: 'x', code: 'fixture-code', id_token: 'x', user: '{}' }),
    isValid: (body) => AppleCallbackFormSchema.safeParse(body).success,
    successStatus: 302,
    success: async () => {
      const { testApp, identity } = await providerApp();
      identity.registerAppleEndpoints(testApp.fakes.outbound);
      const { form, nonce, idToken } = await markedCallbackForm(testApp, identity);
      const response = await post(testApp, APPLE_CALLBACK, form, { body: 'form' });
      const code = returnQuery(response).get('code') ?? '';
      expect(code).toMatch(TOKEN_PATTERN);
      return {
        testApp,
        response,
        secrets: [idToken, nonce.state, nonce.nonce, nonce.nonceHash, code],
      };
    },
    // Every refusal of Apple's form post is a redirect, a malformed form included.
    expectInvalid: (response) => expectReturnError(response, 'invalid_request'),
    // A state that fails verification.
    failInside: async () => {
      const { testApp, identity } = await providerApp();
      identity.registerAppleEndpoints(testApp.fakes.outbound);
      const { form, nonce, idToken } = await markedCallbackForm(testApp, identity);
      const response = await post(
        testApp,
        APPLE_CALLBACK,
        { ...form, state: marker() },
        { body: 'form' },
      );
      await expectReturnError(response, 'state_invalid');
      expect(testApp.fakes.outbound.calls).toHaveLength(0);
      return { testApp, response, secrets: [idToken, nonce.state, nonce.nonce, nonce.nonceHash] };
    },
  },
  appleSignInHandoff: {
    path: APPLE_HANDOFF,
    transport: { client: ANDROID },
    fields: ['code', 'nonce'],
    validBody: () => ({ code: randomToken(), nonce: randomToken() }),
    isValid: (body) => AppleHandoffBodySchema.safeParse(body).success,
    successStatus: 200,
    success: async () => {
      const { testApp, identity } = await providerApp();
      identity.registerAppleEndpoints(testApp.fakes.outbound);
      const { code, nonce, secrets } = await appleHandoffCode(testApp, identity);
      const response = await post(
        testApp,
        APPLE_HANDOFF,
        { code, nonce: nonce.nonce, signup: signupDetails() },
        { client: ANDROID },
      );
      return { testApp, response, secrets };
    },
    // A used hand-off code.
    failInside: async () => {
      const { testApp, identity } = await providerApp();
      identity.registerAppleEndpoints(testApp.fakes.outbound);
      const { code, nonce, secrets } = await appleHandoffCode(testApp, identity);
      const body = { code, nonce: nonce.nonce, signup: signupDetails() };
      const first = await post(testApp, APPLE_HANDOFF, body, { client: ANDROID });
      expect(first.status).toBe(200);
      const response = await post(testApp, APPLE_HANDOFF, body, { client: ANDROID });
      await expectEnvelope(response, 'handoff_invalid');
      return { testApp, response, secrets };
    },
  },
  receiveAppleNotification: {
    path: APPLE_NOTIFICATIONS,
    transport: { client: null },
    fields: ['payload'],
    validBody: () => ({ payload: 'header.payload.signature' }),
    isValid: (body) => AppleNotificationBodySchema.safeParse(body).success,
    successStatus: 200,
    success: async () => {
      const { testApp, identity } = await providerApp();
      const email = markedEmail('n');
      const subject = freshSubject();
      const user = await insertUser(testApp.deps.db, { email });
      await insertIdentity(testApp.deps.db, {
        userId: user.id,
        provider: 'apple',
        subject,
        email,
        emailVerified: true,
      });
      const payload = await identity.appleNotification({
        type: 'email-disabled',
        sub: subject,
        email: `${marker()}@example.test`,
      });
      const response = await post(testApp, APPLE_NOTIFICATIONS, { payload }, { client: null });
      return { testApp, response, secrets: [payload, subject] };
    },
    // An unsigned payload.
    failInside: async () => {
      const { testApp } = await providerApp();
      const claims = {
        iss: APPLE_ORIGIN,
        aud: FIXTURE_APPLE.bundleId,
        events: JSON.stringify({
          type: 'email-disabled',
          sub: marker(),
          email: `${marker()}@example.test`,
        }),
      };
      const payload = `${base64Url(JSON.stringify({ alg: 'none', typ: 'JWT' }))}.${base64Url(
        JSON.stringify(claims),
      )}.`;
      const response = await post(testApp, APPLE_NOTIFICATIONS, { payload }, { client: null });
      await expectEnvelope(response, 'signature_invalid');
      return { testApp, response, secrets: [payload] };
    },
  },
  signInWithGoogle: {
    path: GOOGLE,
    fields: ['idToken', 'nonce'],
    validBody: () => ({ idToken: 'header.payload.signature', nonce: randomToken() }),
    isValid: (body) => SignInWithGoogleBodySchema.safeParse(body).success,
    successStatus: 200,
    success: async () => {
      const { testApp, identity } = await providerApp();
      const nonce = await issueNonce(testApp, IOS);
      const idToken = await identity.googleIdToken({
        nonce: nonce.nonceHash,
        sub: freshSubject(),
        email: markedEmail('g'),
        email_verified: true,
      });
      const response = await post(testApp, GOOGLE, {
        idToken,
        nonce: nonce.nonce,
        signup: signupDetails(),
      });
      return { testApp, response, secrets: [idToken, nonce.nonce, nonce.nonceHash] };
    },
    // A token for another audience.
    failInside: async () => {
      const { testApp, identity } = await providerApp();
      const nonce = await issueNonce(testApp, IOS);
      const idToken = await identity.googleIdToken({
        nonce: nonce.nonceHash,
        aud: FIXTURE_APPLE.bundleId,
        sub: freshSubject(),
        email: markedEmail('h'),
        email_verified: true,
      });
      const response = await post(testApp, GOOGLE, {
        idToken,
        nonce: nonce.nonce,
        signup: signupDetails(),
      });
      await expectEnvelope(response, 'identity_token_invalid');
      return { testApp, response, secrets: [idToken, nonce.nonce, nonce.nonceHash] };
    },
  },
  createRestoreKey: {
    path: RESTORE_KEY,
    transport: { client: ANDROID },
    fields: [
      'nonce',
      'credential.id',
      'credential.response.clientDataJSON',
      'credential.response.attestationObject',
    ],
    validBody: () => {
      const nonce = randomToken();
      return { nonce, credential: new FakeRestoreKey().create(nonce) };
    },
    isValid: (body) => CreateRestoreKeyBodySchema.safeParse(body).success,
    signedIn: true,
    successStatus: 204,
    success: async () => {
      const testApp = await restoreKeyApp();
      const { key, secrets, response } = await registeredKey(testApp);
      return { testApp, response, secrets: [key.id, ...secrets] };
    },
    // A key made for another app; the marker stands in for its certificate.
    failInside: async () => {
      const testApp = await restoreKeyApp();
      const nonce = await issueNonce(testApp, ANDROID);
      const auth = await androidUser(testApp);
      const credential = new FakeRestoreKey().create(nonce.nonce, {
        origin: `android:apk-key-hash:${marker()}`,
      });
      const body = { nonce: nonce.nonce, credential };
      const response = await sendSignedIn(testApp, RESTORE_KEY, body, { client: ANDROID }, auth);
      await expectEnvelope(response, 'provider_not_configured');
      const secrets = [credential.id, ...Object.values(credential.response), nonce.nonce];
      return { testApp, response, secrets: [...secrets, nonce.nonceHash, auth.token] };
    },
  },
  restoreSession: {
    path: RESTORE,
    transport: { client: ANDROID },
    fields: [
      'nonce',
      'credential.id',
      'credential.response.clientDataJSON',
      'credential.response.authenticatorData',
      'credential.response.signature',
    ],
    validBody: () => {
      const nonce = randomToken();
      return { nonce, credential: new FakeRestoreKey().get(nonce) };
    },
    isValid: (body) => RestoreSessionBodySchema.safeParse(body).success,
    successStatus: 200,
    success: async () => {
      const testApp = await restoreKeyApp();
      const { key } = await registeredKey(testApp);
      const nonce = await issueNonce(testApp, ANDROID);
      const credential = key.get(nonce.nonce);
      const body = { nonce: nonce.nonce, credential };
      const response = await post(testApp, RESTORE, body, { client: ANDROID });
      const secrets = [key.id, ...Object.values(credential.response)];
      return { testApp, response, secrets: [...secrets, nonce.nonce, nonce.nonceHash] };
    },
    // A signature made for another app.
    failInside: async () => {
      const testApp = await restoreKeyApp();
      const { key } = await registeredKey(testApp);
      const nonce = await issueNonce(testApp, ANDROID);
      const credential = key.get(nonce.nonce, { origin: `android:apk-key-hash:${marker()}` });
      const body = { nonce: nonce.nonce, credential };
      const response = await post(testApp, RESTORE, body, { client: ANDROID });
      await expectEnvelope(response, 'provider_not_configured');
      const secrets = [key.id, ...Object.values(credential.response)];
      return { testApp, response, secrets: [...secrets, nonce.nonce, nonce.nonceHash] };
    },
  },
  logout: {
    path: LOGOUT,
    fields: ['pushToken'],
    validBody: () => ({ pushToken: 'fixture-push-token' }),
    isValid: (body) => LogoutBodySchema.safeParse(body).success,
    signedIn: true,
    successStatus: 204,
    // This device's push token is marked; the session token is a secret of the run.
    success: async () => {
      const testApp = await createTestApp();
      const auth = await signedInUser(testApp);
      const response = await sendSignedIn(testApp, LOGOUT, { pushToken: marker() }, {}, auth);
      return { testApp, response, secrets: [auth.token] };
    },
    // A bearer token that resolves to no session, beside a marked push token.
    failInside: async () => {
      const testApp = await createTestApp();
      const auth: TestAuth = { kind: 'bearer', token: randomToken() };
      const response = await sendSignedIn(testApp, LOGOUT, { pushToken: marker() }, {}, auth);
      await expectEnvelope(response, 'unauthenticated');
      return { testApp, response, secrets: [auth.token] };
    },
  },
  updateMe: {
    path: ME,
    transport: { method: 'patch' },
    fields: ['name', 'bio', 'link'],
    validBody: () => ({
      name: 'Fixture Name',
      bio: 'Fixture bio.',
      link: 'https://example.test/fixture',
    }),
    isValid: (body) => UpdateMeBodySchema.safeParse(body).success,
    signedIn: true,
    successStatus: 200,
    success: async () => {
      const testApp = await createTestApp();
      const auth = await signedInUser(testApp);
      const link = `https://example.test/${marker()}`;
      const response = await sendSignedIn(
        testApp,
        ME,
        { name: marker(), bio: marker(), link },
        { method: 'patch' },
        auth,
      );
      expect(await response.json()).toMatchObject({ name: marker(), bio: marker(), link });
      return { testApp, response, secrets: [] };
    },
    // An upload key that names no upload, beside a marked bio.
    failInside: async () => {
      const testApp = await createTestApp();
      const auth = await signedInUser(testApp);
      const response = await sendSignedIn(
        testApp,
        ME,
        { bio: marker(), avatarUploadKey: `incoming/${newId()}/${marker()}.jpg` },
        { method: 'patch' },
        auth,
      );
      await expectEnvelope(response, 'upload_invalid');
      return { testApp, response, secrets: [] };
    },
  },
  checkHandle: {
    path: CHECK_HANDLE,
    transport: { method: 'get' },
    fields: ['handle'],
    validBody: () => ({ handle: 'fixture_handle' }),
    isValid: (body) => CheckHandleQuerySchema.safeParse(body).success,
    signedIn: true,
    successStatus: 200,
    success: async () => {
      const testApp = await createTestApp();
      await freeMarkedHandle(testApp);
      const auth = await signedInUser(testApp);
      const response = await sendSignedIn(
        testApp,
        CHECK_HANDLE,
        { handle: markedHandle() },
        { method: 'get' },
        auth,
      );
      expect(await response.json()).toEqual({
        handle: markedHandle(),
        available: true,
        reason: null,
      });
      return { testApp, response, secrets: [] };
    },
    // Another user holds the handle.
    failInside: async () => {
      const testApp = await createTestApp();
      await freeMarkedHandle(testApp);
      await insertUser(testApp.deps.db, { handle: markedHandle() });
      const auth = await signedInUser(testApp);
      const response = await sendSignedIn(
        testApp,
        CHECK_HANDLE,
        { handle: markedHandle() },
        { method: 'get' },
        auth,
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        handle: markedHandle(),
        available: false,
        reason: 'taken',
      });
      return { testApp, response, secrets: [] };
    },
  },
  setHandle: {
    path: SET_HANDLE,
    transport: { method: 'put' },
    fields: ['handle'],
    validBody: () => ({ handle: 'fixture_handle' }),
    isValid: (body) => SetHandleBodySchema.safeParse(body).success,
    signedIn: true,
    successStatus: 200,
    success: async () => {
      const testApp = await createTestApp();
      await freeMarkedHandle(testApp);
      const auth = await signedInUser(testApp);
      const response = await sendSignedIn(
        testApp,
        SET_HANDLE,
        { handle: markedHandle() },
        { method: 'put' },
        auth,
      );
      expect(await response.json()).toMatchObject({ handle: markedHandle() });
      return { testApp, response, secrets: [] };
    },
    // Another user holds the handle: the unique key refuses it.
    failInside: async () => {
      const testApp = await createTestApp();
      await freeMarkedHandle(testApp);
      await insertUser(testApp.deps.db, { handle: markedHandle() });
      const auth = await signedInUser(testApp);
      const response = await sendSignedIn(
        testApp,
        SET_HANDLE,
        { handle: markedHandle() },
        { method: 'put' },
        auth,
      );
      await expectEnvelope(response, 'handle_taken');
      return { testApp, response, secrets: [] };
    },
  },
  suggestPlaces: {
    path: SUGGEST_PLACES,
    fields: ['q'],
    validBody: () => ({ q: 'Fixture City', kind: 'place' }),
    isValid: (body) => SuggestPlacesBodySchema.safeParse(body).success,
    signedIn: true,
    successStatus: 200,
    // The marked text as a place query, then as an address query sent to the provider.
    success: async () => {
      const testApp = await geoapifyApp();
      const auth = await signedInUser(testApp);
      const place = await sendSignedIn(
        testApp,
        SUGGEST_PLACES,
        { q: markedQuery(), kind: 'place' },
        {},
        auth,
      );
      expect(place.status).toBe(200);
      const response = await sendSignedIn(
        testApp,
        SUGGEST_PLACES,
        { q: markedQuery(), kind: 'address' },
        {},
        auth,
      );
      expect(await response.json()).toMatchObject({ attribution: 'geoapify' });
      expect(testApp.fakes.outbound.calls).toHaveLength(1);
      return { testApp, response, secrets: [FIXTURE_GEO_KEY] };
    },
    // The provider answers 5xx with the marker in its body.
    failInside: async () => {
      const testApp = await createTestApp({ env: GEOAPIFY_ENV });
      testApp.fakes.outbound.on(
        'api.geoapify.com',
        'GET',
        /^\/v1\/geocode\/autocomplete\?/,
        () => ({
          status: 503,
          body: `Unavailable ${marker()}`,
        }),
      );
      const auth = await signedInUser(testApp);
      const response = await sendSignedIn(
        testApp,
        SUGGEST_PLACES,
        { q: markedQuery(), kind: 'address' },
        {},
        auth,
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ items: [], nextCursor: null, attribution: null });
      const failed = testApp.logs.filter((line) => line.parsed['event'] === 'geo.provider_failed');
      expect(failed).toHaveLength(1);
      return { testApp, response, secrets: [FIXTURE_GEO_KEY] };
    },
  },
  setLocation: {
    path: SET_LOCATION,
    transport: { method: 'put' },
    fields: ['address', 'lat', 'lng'],
    validBody: () => ({ address: FIXTURE_ADDRESS }),
    isValid: (body) => SetLocationBodySchema.safeParse(body).success,
    signedIn: true,
    successStatus: 200,
    // The marked address, answered by the Census fake with a match, then a point.
    success: async () => {
      const testApp = await locationApp();
      const auth = await unmarkedUser(testApp);
      const byAddress = await sendSignedIn(
        testApp,
        SET_LOCATION,
        { address: markedAddress() },
        { method: 'put' },
        auth,
      );
      expect(byAddress.status).toBe(200);
      const response = await sendSignedIn(
        testApp,
        SET_LOCATION,
        markedPoint(),
        { method: 'put' },
        auth,
      );
      expect(await response.json()).toMatchObject({ outcome: 'matched', exactDistrictCount: 4 });
      expect(testApp.fakes.outbound.calls).toHaveLength(1);
      return { testApp, response, secrets: pointTexts() };
    },
    // The Census Geocoder answers 5xx with the address in its body.
    failInside: async () => {
      const testApp = await createTestApp();
      fakeCensusGeocoder(testApp.fakes.outbound, { [markedAddress()]: '5xx' });
      const auth = await unmarkedUser(testApp);
      const response = await sendSignedIn(
        testApp,
        SET_LOCATION,
        { address: markedAddress() },
        { method: 'put' },
        auth,
      );
      await expectEnvelope(response, 'geocoder_unavailable');
      // One attempt and one retry.
      expect(testApp.fakes.outbound.calls).toHaveLength(2);
      return { testApp, response, secrets: [] };
    },
  },
  listOffices: {
    path: LIST_OFFICES,
    transport: { method: 'get' },
    fields: ['q'],
    validBody: () => ({ q: 'Fixture office', scope: 'nation' }),
    isValid: (body) => ListOfficesQuerySchema.safeParse(body).success,
    signedIn: true,
    successStatus: 200,
    // The marked name match on the ranked and the set path.
    success: async () => {
      const testApp = await createTestApp();
      const office = await insertOffice(testApp.deps.db);
      const auth = await unmarkedUser(testApp);
      const ranked = await sendSignedIn(
        testApp,
        LIST_OFFICES,
        { q: markedQuery(), scope: 'nation' },
        { method: 'get' },
        auth,
      );
      expect(await ranked.json()).toEqual({ items: [], nextCursor: null, total: null });
      const response = await sendSignedIn(
        testApp,
        LIST_OFFICES,
        { q: markedQuery(), jurisdiction: office.jurisdictionId },
        { method: 'get' },
        auth,
      );
      expect(await response.json()).toEqual({ items: [], nextCursor: null, total: 0 });
      return { testApp, response, secrets: [] };
    },
    // A marked name beside a cursor of another sort.
    failInside: async () => {
      const testApp = await createTestApp();
      const auth = await unmarkedUser(testApp);
      const response = await sendSignedIn(
        testApp,
        LIST_OFFICES,
        { q: markedQuery(), cursor: otherSortCursor() },
        { method: 'get' },
        auth,
      );
      await expectEnvelope(response, 'invalid_cursor');
      return { testApp, response, secrets: [] };
    },
  },
  queryCampaigns: {
    path: QUERY_CAMPAIGNS,
    fields: ['q'],
    validBody: () => ({ q: 'Fixture office' }),
    isValid: (body) => QueryCampaignsBodySchema.safeParse(body).success,
    signedIn: true,
    successStatus: 200,
    success: async () => {
      const testApp = await createTestApp();
      const auth = await unmarkedUser(testApp);
      const response = await sendSignedIn(testApp, QUERY_CAMPAIGNS, { q: markedQuery() }, {}, auth);
      expect(await response.json()).toEqual({
        items: [],
        nextCursor: null,
        hasFollows: false,
        unavailable: 0,
      });
      return { testApp, response, secrets: [] };
    },
    // A marked search beside a cursor that belongs to no search.
    failInside: async () => {
      const testApp = await createTestApp();
      const auth = await unmarkedUser(testApp);
      const response = await sendSignedIn(
        testApp,
        QUERY_CAMPAIGNS,
        { q: markedQuery(), cursor: otherSortCursor() },
        {},
        auth,
      );
      await expectEnvelope(response, 'invalid_cursor');
      return { testApp, response, secrets: [] };
    },
  },
  queryOffices: {
    path: QUERY_OFFICES,
    fields: ['q', 'near.lat', 'near.lng'],
    validBody: () => ({ q: 'Fixture office', near: nearPoint() }),
    isValid: (body) => QueryOfficesBodySchema.safeParse(body).success,
    signedIn: true,
    successStatus: 200,
    // A marked name match inside the offices around the fixture point.
    success: async () => {
      const testApp = await createTestApp();
      await insertOffice(testApp.deps.db);
      const auth = await unmarkedUser(testApp);
      const response = await sendSignedIn(
        testApp,
        QUERY_OFFICES,
        { q: markedQuery(), near: nearPoint() },
        {},
        auth,
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ items: [], nextCursor: null, total: 0 });
      return { testApp, response, secrets: pointTexts() };
    },
    // A marked name beside a box over 12 degrees wide: refused before any statement.
    failInside: async () => {
      const testApp = await createTestApp();
      const auth = await unmarkedUser(testApp);
      const response = await sendSignedIn(
        testApp,
        QUERY_OFFICES,
        { q: markedQuery(), bbox: { west: -100, south: 40, east: -87, north: 42 } },
        {},
        auth,
      );
      await expectEnvelope(response, 'area_too_large');
      return { testApp, response, secrets: [] };
    },
  },
  search: {
    path: SEARCH,
    transport: { method: 'get' },
    fields: ['q'],
    validBody: () => ({ q: 'Fixture office' }),
    isValid: (body) => SearchQuerySchema.safeParse(body).success,
    signedIn: true,
    successStatus: 200,
    // A marked question that finds offices: logged in search_log, its one store.
    success: async () => {
      const testApp = await searchApp();
      const auth = await unmarkedUser(testApp);
      const response = await sendSignedIn(
        testApp,
        SEARCH,
        { q: markedSearch() },
        { method: 'get' },
        auth,
      );
      expect(response.status).toBe(200);
      const body = await response.json<{ searchId: string | null; items: unknown[] }>();
      expect(body.items.length).toBeGreaterThan(0);
      expect(body.searchId).not.toBeNull();
      expect(await searchLogText()).toContain(marker().toLowerCase());
      return { testApp, response, secrets: [] };
    },
    // The marker alone finds no office, so nothing is stored.
    failInside: async () => {
      const testApp = await searchApp();
      const auth = await unmarkedUser(testApp);
      // The rows of this test so far (the success run's among them) stay as they were.
      const before = await searchLogText();
      const response = await sendSignedIn(
        testApp,
        SEARCH,
        { q: marker() },
        { method: 'get' },
        auth,
      );
      expect(response.status).toBe(200);
      const body = await response.json<{ searchId: string | null; items: { kind: string }[] }>();
      // Accounts the earlier inputs named with the marker may match it; no civic item does.
      expect(body.searchId).toBeNull();
      expect(body.items.filter((item) => item.kind !== 'user')).toEqual([]);
      expect(await searchLogText()).toBe(before);
      return { testApp, response, secrets: [] };
    },
  },
  createFieldReport: {
    path: FIELD_REPORTS_OF_UNKNOWN,
    fields: ['message', 'sourceUrl'],
    validBody: () => ({ field: 'pay_annual_cents', message: 'Fixture note.' }),
    isValid: (body) => FieldReportInputSchema.safeParse(body).success,
    signedIn: true,
    successStatus: 201,
    // The marked note and link reach field_reports, their one store.
    success: async () => {
      const testApp = await createTestApp();
      const { path, userId, auth } = await reportingUser(testApp);
      const response = await sendSignedIn(
        testApp,
        path,
        { field: 'pay_annual_cents', message: markedNote(), sourceUrl: markedLink() },
        {},
        auth,
      );
      expect(response.status).toBe(201);
      const [row] = await getTestDb()
        .select()
        .from(fieldReports)
        .where(eq(fieldReports.userId, userId));
      expect(row?.message).toBe(markedNote());
      expect(row?.sourceUrl).toBe(markedLink().toLowerCase());
      expect(testApp.fakes.outbound.calls).toEqual([]);
      return { testApp, response, secrets: [] };
    },
    // An http link beside the marked note: refused as text, never requested.
    failInside: async () => {
      const testApp = await createTestApp();
      const { path, userId, auth } = await reportingUser(testApp);
      const response = await sendSignedIn(
        testApp,
        path,
        { field: null, message: markedNote(), sourceUrl: `http://${marker()}.example.test` },
        {},
        auth,
      );
      await expectEnvelope(response, 'link_invalid');
      expect(
        await getTestDb().select().from(fieldReports).where(eq(fieldReports.userId, userId)),
      ).toEqual([]);
      expect(testApp.fakes.outbound.calls).toEqual([]);
      return { testApp, response, secrets: [] };
    },
  },
  createRecordReport: {
    path: '/v1/record-reports',
    fields: ['note', 'sourceUrl', 'measureKey'],
    validBody: () => ({
      targetType: 'money_row',
      targetKey: 'fec:2026:C99997001:C99997003:direct',
      sourceUrl: 'https://www.fec.gov/data/committee/C99997003/',
      reason: 'wrong_value',
      note: 'Fixture note.',
    }),
    isValid: (body) => RecordReportInputSchema.safeParse(body).success,
    signedIn: true,
    successStatus: 201,
    // The marked note and link reach record_reports, their one store; nothing is fetched.
    success: async () => {
      const { testApp, fixture, userId, auth } = await moneyReportApp();
      const response = await sendSignedIn(
        testApp,
        '/v1/record-reports',
        {
          targetType: 'money_row',
          targetKey: fixture.heldRowKey,
          sourceUrl: markedFecSource(),
          reason: 'wrong_value',
          note: markedNote(),
        },
        {},
        auth,
      );
      expect(response.status).toBe(201);
      const [row] = await getTestDb().execute<{ note: string | null }>(
        sql`select note from record_reports where reporter_id = ${userId}::uuid`,
        'objects',
      );
      expect(row?.note).toBe(markedNote());
      expect(testApp.fakes.outbound.calls).toEqual([]);
      return { testApp, response, secrets: [] };
    },
    // A cited page off the allow-list, its host the marker: refused as text, never requested.
    failInside: async () => {
      const { testApp, fixture, userId, auth } = await moneyReportApp();
      const response = await sendSignedIn(
        testApp,
        '/v1/record-reports',
        {
          targetType: 'money_row',
          targetKey: fixture.heldRowKey,
          sourceUrl: markedLink(),
          reason: 'wrong_value',
          note: markedNote(),
        },
        {},
        auth,
      );
      await expectEnvelope(response, 'source_not_official');
      const rows = await getTestDb().execute<{ id: string }>(
        sql`select id from record_reports where reporter_id = ${userId}::uuid`,
        'objects',
      );
      expect(rows).toEqual([]);
      expect(testApp.fakes.outbound.calls).toEqual([]);
      return { testApp, response, secrets: [] };
    },
  },
  putPersonReply: {
    path: replyPath('00000000-0000-7000-8000-00000000ffff', ISSUE_IDS[0]),
    transport: { method: 'put' },
    fields: ['text'],
    validBody: () => ({ text: 'Fixture reply.' }),
    isValid: (body) => PutPersonReplyBodySchema.safeParse(body).success,
    signedIn: true,
    successStatus: 200,
    // The marked reply reaches person_replies, its one store; it is never logged.
    success: async () => {
      const { testApp, record, owner } = await replyApp();
      const response = await sendSignedIn(
        testApp,
        replyPath(record.holderId, record.issueId),
        { text: markedReply() },
        { method: 'put' },
        owner.auth,
      );
      expect(response.status).toBe(200);
      expect(await storedReplies()).toContain(markedReply());
      return { testApp, response, secrets: [] };
    },
    // A user who is not the claimed owner: refused inside, and nothing stored.
    failInside: async () => {
      const { testApp, record, other } = await replyApp();
      const before = await storedReplies();
      const response = await sendSignedIn(
        testApp,
        replyPath(record.holderId, record.issueId),
        { text: `Another ${markedReply()}` },
        { method: 'put' },
        other.auth,
      );
      await expectEnvelope(response, 'forbidden');
      expect(await storedReplies()).toBe(before);
      return { testApp, response, secrets: [] };
    },
  },
  runForOffice: {
    path: RUN_FOR_UNKNOWN,
    fields: ['ballotLine'],
    validBody: () => ({ ballotLine: 'independent' }),
    isValid: (body) => RunForOfficeBodySchema.safeParse(body).success,
    signedIn: true,
    successStatus: 201,
    // The marked line of the office's marked primary reaches the declaration, its one store.
    success: async () => {
      const testApp = await createTestApp();
      const officeId = await markedPartyOffice(testApp);
      const { userId, auth } = await unmarkedUserWithId(testApp);
      const response = await sendSignedIn(
        testApp,
        runPath(officeId),
        { ballotLine: markedLine() },
        {},
        auth,
      );
      expect(response.status).toBe(201);
      expect(await declarationText(userId)).toContain(markedLine());
      return { testApp, response, secrets: [] };
    },
    // A line the office does not offer: refused inside, and nothing stored.
    failInside: async () => {
      const testApp = await createTestApp();
      const office = await insertOffice(testApp.deps.db);
      const { userId, auth } = await unmarkedUserWithId(testApp);
      const response = await sendSignedIn(
        testApp,
        runPath(office.id),
        { ballotLine: markedLine() },
        {},
        auth,
      );
      await expectEnvelope(response, 'ballot_line_invalid');
      expect(await declarationText(userId)).toBe('[]');
      return { testApp, response, secrets: [] };
    },
  },
  updateDeclaration: {
    path: UNKNOWN_DECLARATION,
    transport: { method: 'patch' },
    fields: ['ballotLine', 'steps'],
    validBody: () => ({ ballotLine: null, steps: { check_eligibility: true } }),
    isValid: (body) => UpdateDeclarationBodySchema.safeParse(body).success,
    signedIn: true,
    successStatus: 200,
    // The marked line, a step of the plan and the petition count reach the declaration only.
    success: async () => {
      const testApp = await createTestApp();
      const officeId = await markedPartyOffice(testApp);
      const { userId, auth } = await unmarkedUserWithId(testApp);
      const { declarationId, stepId } = await runWithoutLine(testApp, officeId, auth);
      const response = await sendSignedIn(
        testApp,
        `/v1/declarations/${declarationId}`,
        {
          ballotLine: markedLine(),
          steps: { [stepId]: true },
          petitionCollected: PETITION_COLLECTED,
        },
        { method: 'patch' },
        auth,
      );
      expect(response.status).toBe(200);
      expect(await declarationText(userId)).toContain(markedLine());
      return { testApp, response, secrets: [] };
    },
    // A line the office does not offer is 422; a marked step id outside the plan is 400 with the
    // step named in `fields`, which only the owner is answered. Neither changes the row.
    failInside: async () => {
      const testApp = await createTestApp();
      const office = await insertOffice(testApp.deps.db);
      const { userId, auth } = await unmarkedUserWithId(testApp);
      const { declarationId } = await runWithoutLine(testApp, office.id, auth);
      const path = `/v1/declarations/${declarationId}`;
      const before = await declarationText(userId);
      const line = await sendSignedIn(
        testApp,
        path,
        { ballotLine: markedLine() },
        { method: 'patch' },
        auth,
      );
      await expectEnvelope(line, 'ballot_line_invalid');
      const stepKey = marker().toLowerCase();
      const response = await sendSignedIn(
        testApp,
        path,
        { steps: { [stepKey]: true } },
        { method: 'patch' },
        auth,
      );
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        error: {
          code: 'invalid_request',
          message: ERROR_CODES.invalid_request.message,
          fields: { [`steps.${stepKey}`]: 'invalid_value' },
        },
      });
      expect(await declarationText(userId)).toBe(before);
      expectNoMarkerIn(before);
      return { testApp, response, secrets: [] };
    },
  },
  registerPushToken: {
    path: PUSH_TOKENS,
    fields: ['token', 'timezone'],
    validBody: () => ({ token: 'ExponentPushToken[fixture-token]', timezone: PUSH_ZONE }),
    isValid: (body) => RegisterPushTokenBodySchema.safeParse(body).success,
    signedIn: true,
    successStatus: 204,
    // The marked token and the device's zone reach push_tokens, their one store.
    success: async () => {
      const testApp = await createTestApp();
      const auth = await signedInUser(testApp);
      const token = markedPushToken();
      const response = await sendSignedIn(
        testApp,
        PUSH_TOKENS,
        { token, timezone: PUSH_ZONE },
        {},
        auth,
      );
      expect(await pushTokenZones(token)).toEqual([PUSH_ZONE]);
      return { testApp, response, secrets: [auth.token, PUSH_ZONE] };
    },
    // A web client has no push: refused inside, and nothing stored.
    failInside: async () => {
      const testApp = await createTestApp();
      const auth = await signedInUser(testApp);
      const token = markedPushToken();
      const response = await sendSignedIn(
        testApp,
        PUSH_TOKENS,
        { token, timezone: PUSH_ZONE },
        { client: WEB },
        auth,
      );
      await expectEnvelope(response, 'push_not_supported');
      expect(await pushTokenZones(token)).toEqual([]);
      return { testApp, response, secrets: [auth.token, PUSH_ZONE] };
    },
  },
  receiveResendWebhook: {
    path: RESEND_WEBHOOK,
    transport: { client: null },
    fields: ['data.to.0', 'type', 'data.bounce.type', 'data.bounce.subType'],
    validBody: () => ({
      type: 'email.bounced',
      data: { to: ['fixture.bounce@example.test'], bounce: PERMANENT_BOUNCE },
    }),
    isValid: (body) => ReceiveResendWebhookBodySchema.safeParse(body).success,
    // Without the secret every delivery is 503 before its body is read.
    app: async () => (await webhookApp()).testApp,
    successStatus: 200,
    // A signed bounce for the marked address marks the account. The event type is logged by
    // design (E-NOTIF-03 step 3), so on success the marker travels in the address.
    success: async () => {
      const { testApp, secret } = await webhookApp();
      const user = await insertUser(testApp.deps.db);
      const address = user.email ?? '';
      expect(address).toContain(marker());
      const response = await deliverWebhook(testApp, secret, {
        type: 'email.bounced',
        data: { to: [address], bounce: PERMANENT_BOUNCE },
      });
      expect(await emailStatusOf(user.id)).toBe('bounced');
      return { testApp, response, secrets: [secret, address] };
    },
    // Signed with another secret, the marked type and address beside it: refused, nothing changed.
    failInside: async () => {
      const { testApp, secret } = await webhookApp();
      const user = await insertUser(testApp.deps.db);
      const address = user.email ?? '';
      const response = await deliverWebhook(testApp, webhookSecret(), {
        type: `email.${marker()}`,
        data: { to: [address] },
      });
      await expectEnvelope(response, 'signature_invalid');
      expect(await emailStatusOf(user.id)).toBe('ok');
      return { testApp, response, secrets: [secret, address] };
    },
  },
  createPost: {
    path: '/v1/posts',
    fields: ['caption'],
    validBody: () => ({
      id: newId(),
      caption: 'Fixture caption.',
      media: [{ uploadKey: `incoming/${newId()}/${newId()}.jpg` }],
    }),
    isValid: (body) => CreatePostBodySchema.safeParse(body).success,
    signedIn: true,
    successStatus: 201,
    // The marked caption reaches posts, its one store.
    success: async () => {
      const testApp = await createTestApp();
      const { userId, auth } = await unmarkedUserWithId(testApp);
      const upload = await insertUpload(testApp.deps.db, { userId, purpose: 'post' });
      const response = await sendSignedIn(
        testApp,
        '/v1/posts',
        {
          id: idAt(testApp.deps.clock.now()),
          caption: markedNote(),
          media: [{ uploadKey: upload.key }],
        },
        {},
        auth,
      );
      expect(response.status).toBe(201);
      const [row] = await getTestDb().select().from(posts).where(eq(posts.authorId, userId));
      expect(row?.caption).toBe(markedNote());
      return { testApp, response, secrets: [] };
    },
    // A consumed upload key beside the marked caption: refused, nothing written.
    failInside: async () => {
      const testApp = await createTestApp();
      const { userId, auth } = await unmarkedUserWithId(testApp);
      const consumed = await insertUpload(testApp.deps.db, {
        userId,
        purpose: 'post',
        consumedAt: testApp.deps.clock.now(),
      });
      const response = await sendSignedIn(
        testApp,
        '/v1/posts',
        {
          id: idAt(testApp.deps.clock.now()),
          caption: markedNote(),
          media: [{ uploadKey: consumed.key }],
        },
        {},
        auth,
      );
      await expectEnvelope(response, 'upload_invalid');
      expect(await getTestDb().select().from(posts).where(eq(posts.authorId, userId))).toEqual([]);
      return { testApp, response, secrets: [] };
    },
  },
  createComment: {
    path: `/v1/posts/${UNKNOWN_ID}/comments`,
    fields: ['body'],
    validBody: () => ({ body: 'Fixture comment.' }),
    isValid: (body) => CreateCommentBodySchema.safeParse(body).success,
    signedIn: true,
    successStatus: 201,
    // The marked body reaches comments, its one store.
    success: async () => {
      const testApp = await createTestApp();
      const { userId, auth } = await unmarkedUserWithId(testApp);
      const post = await insertPost(testApp.deps.db, { caption: 'Fixture post.' });
      const response = await sendSignedIn(
        testApp,
        `/v1/posts/${post.id}/comments`,
        { body: markedNote() },
        {},
        auth,
      );
      expect(response.status).toBe(201);
      const [row] = await getTestDb().select().from(comments).where(eq(comments.authorId, userId));
      expect(row?.body).toBe(markedNote());
      return { testApp, response, secrets: [] };
    },
    // A parent on another post beside the marked body: refused, nothing written.
    failInside: async () => {
      const testApp = await createTestApp();
      const { userId, auth } = await unmarkedUserWithId(testApp);
      const { db } = testApp.deps;
      const elsewhere = await insertPost(db, { caption: 'Fixture post.' });
      const parent = await insertComment(db, { postId: elsewhere.id, body: 'Fixture comment.' });
      const post = await insertPost(db, { caption: 'Fixture post.' });
      const response = await sendSignedIn(
        testApp,
        `/v1/posts/${post.id}/comments`,
        { body: markedNote(), parentId: parent.id },
        {},
        auth,
      );
      await expectEnvelope(response, 'invalid_parent');
      expect(
        await getTestDb().select().from(comments).where(eq(comments.authorId, userId)),
      ).toEqual([]);
      return { testApp, response, secrets: [] };
    },
  },
  repostPost: {
    path: `/v1/posts/${UNKNOWN_ID}/repost`,
    fields: ['note'],
    validBody: () => ({ note: 'Fixture note.' }),
    isValid: (body) => RepostPostBodySchema.safeParse(body).success,
    signedIn: true,
    successStatus: 201,
    // The marked note reaches posts, its one store.
    success: async () => {
      const testApp = await createTestApp();
      const { userId, auth } = await unmarkedUserWithId(testApp);
      const original = await insertPost(testApp.deps.db, { caption: 'Fixture post.' });
      const response = await sendSignedIn(
        testApp,
        `/v1/posts/${original.id}/repost`,
        { note: markedNote() },
        {},
        auth,
      );
      expect(response.status).toBe(201);
      const [row] = await getTestDb().select().from(posts).where(eq(posts.authorId, userId));
      expect(row?.caption).toBe(markedNote());
      return { testApp, response, secrets: [] };
    },
    // One's own post beside the marked note: refused, nothing written.
    failInside: async () => {
      const testApp = await createTestApp();
      const { userId, auth } = await unmarkedUserWithId(testApp);
      const own = await insertPost(testApp.deps.db, { authorId: userId, caption: 'Fixture post.' });
      const response = await sendSignedIn(
        testApp,
        `/v1/posts/${own.id}/repost`,
        { note: markedNote() },
        {},
        auth,
      );
      await expectEnvelope(response, 'repost_not_allowed');
      const rows = await getTestDb().select().from(posts).where(eq(posts.authorId, userId));
      expect(rows.map((row) => row.id)).toEqual([own.id]);
      return { testApp, response, secrets: [] };
    },
  },
  shareOffice: {
    path: `/v1/offices/${UNKNOWN_ID}/share`,
    fields: ['note'],
    validBody: () => ({ note: 'Fixture note.' }),
    isValid: (body) => ShareOfficeBodySchema.safeParse(body).success,
    signedIn: true,
    successStatus: 201,
    // The marked note reaches posts, its one store.
    success: async () => {
      const testApp = await createTestApp();
      const { userId, auth } = await unmarkedUserWithId(testApp);
      const office = await insertOffice(testApp.deps.db);
      const response = await sendSignedIn(
        testApp,
        `/v1/offices/${office.id}/share`,
        { note: markedNote() },
        {},
        auth,
      );
      expect(response.status).toBe(201);
      const [row] = await getTestDb().select().from(posts).where(eq(posts.authorId, userId));
      expect(row?.caption).toBe(markedNote());
      return { testApp, response, secrets: [] };
    },
    // A retired office beside the marked note: refused, nothing written.
    failInside: async () => {
      const testApp = await createTestApp();
      const { userId, auth } = await unmarkedUserWithId(testApp);
      const office = await insertOffice(testApp.deps.db, {
        retiredAt: testApp.deps.clock.now(),
      });
      const response = await sendSignedIn(
        testApp,
        `/v1/offices/${office.id}/share`,
        { note: markedNote() },
        {},
        auth,
      );
      await expectEnvelope(response, 'not_found');
      expect(await getTestDb().select().from(posts).where(eq(posts.authorId, userId))).toEqual([]);
      return { testApp, response, secrets: [] };
    },
  },
  createShare: {
    path: '/v1/shares',
    fields: ['note', 'key'],
    validBody: () => ({ id: newId(), type: 'office', key: UNKNOWN_ID, note: 'Fixture note.' }),
    isValid: (body) => CreateShareBodySchema.safeParse(body).success,
    signedIn: true,
    successStatus: 201,
    // The marked note reaches posts, its one store.
    success: async () => {
      const testApp = await createTestApp();
      await openSharing();
      const { userId, auth } = await unmarkedUserWithId(testApp);
      const office = await insertOffice(testApp.deps.db);
      const response = await sendSignedIn(
        testApp,
        '/v1/shares',
        {
          id: idAt(testApp.deps.clock.now()),
          type: 'office',
          key: office.id,
          note: markedNote(),
        },
        {},
        auth,
      );
      expect(response.status).toBe(201);
      const [row] = await getTestDb().select().from(posts).where(eq(posts.authorId, userId));
      expect(row?.caption).toBe(markedNote());
      return { testApp, response, secrets: [] };
    },
    // A key nobody made, the marker, beside the marked note: refused, nothing written.
    failInside: async () => {
      const testApp = await createTestApp();
      await openSharing();
      const { userId, auth } = await unmarkedUserWithId(testApp);
      const response = await sendSignedIn(
        testApp,
        '/v1/shares',
        {
          id: idAt(testApp.deps.clock.now()),
          type: 'vote',
          key: markedNote(),
          note: markedNote(),
        },
        {},
        auth,
      );
      await expectEnvelope(response, 'not_found');
      expect(await getTestDb().select().from(posts).where(eq(posts.authorId, userId))).toEqual([]);
      return { testApp, response, secrets: [] };
    },
  },
  createReport: {
    path: '/v1/reports',
    fields: ['note'],
    validBody: () => ({
      targetType: 'post',
      targetId: UNKNOWN_ID,
      reason: 'spam',
      note: 'Fixture note.',
    }),
    isValid: (body) => ReportInputSchema.safeParse(body).success,
    signedIn: true,
    successStatus: 201,
    // The marked note reaches reports, its one store.
    success: async () => {
      const testApp = await createTestApp();
      const { userId, auth } = await unmarkedUserWithId(testApp);
      const post = await insertPost(testApp.deps.db, { caption: 'Fixture post.' });
      const response = await sendSignedIn(
        testApp,
        '/v1/reports',
        { targetType: 'post', targetId: post.id, reason: 'spam', note: markedNote() },
        {},
        auth,
      );
      expect(response.status).toBe(201);
      const [row] = await getTestDb().select().from(reports).where(eq(reports.reporterId, userId));
      expect(row?.note).toBe(markedNote());
      return { testApp, response, secrets: [] };
    },
    // A post whose author blocked the reporter: 404 like a missing post, nothing written.
    failInside: async () => {
      const testApp = await createTestApp();
      const { userId, auth } = await unmarkedUserWithId(testApp);
      const { db } = testApp.deps;
      const author = await insertUser(db);
      await insertBlock(db, { blockerId: author.id, blockedId: userId });
      const post = await insertPost(db, { authorId: author.id, caption: 'Fixture post.' });
      const response = await sendSignedIn(
        testApp,
        '/v1/reports',
        { targetType: 'post', targetId: post.id, reason: 'spam', note: markedNote() },
        {},
        auth,
      );
      await expectEnvelope(response, 'not_found');
      expect(
        await getTestDb().select().from(reports).where(eq(reports.reporterId, userId)),
      ).toEqual([]);
      return { testApp, response, secrets: [] };
    },
  },
  startConversation: {
    path: '/v1/conversations',
    fields: ['message.body'],
    validBody: () => ({ userId: UNKNOWN_ID, message: { id: newId(), body: 'Fixture message.' } }),
    isValid: (body) => StartConversationBodySchema.safeParse(body).success,
    signedIn: true,
    successStatus: 201,
    // The marked body reaches messages, its one store; the push job holds ids only.
    success: async () => {
      const testApp = await createTestApp();
      const { userId, auth } = await unmarkedUserWithId(testApp);
      const recipient = await unmarkedUserWithId(testApp);
      await insertFollow(testApp.deps.db, {
        followerId: recipient.userId,
        targetType: 'user',
        targetId: userId,
      });
      const response = await sendSignedIn(
        testApp,
        '/v1/conversations',
        { userId: recipient.userId, message: { id: newId(), body: markedNote() } },
        {},
        auth,
      );
      expect(response.status).toBe(201);
      const started = StartConversationResponseSchema.parse(await response.json());
      expect(started.message.body).toBe(markedNote());
      const pushes = (await queuedJobs(testApp.deps.db, 'notify.push')).map((job) => job.data);
      expect(pushes).toContainEqual({
        kind: 'message',
        messageId: started.message.id,
        recipientId: recipient.userId,
        sessionIds: null,
      });
      return { testApp, response, secrets: [] };
    },
    // The id another user sent first: refused, nothing written.
    failInside: async () => {
      const testApp = await createTestApp();
      const { auth } = await unmarkedUserWithId(testApp);
      const recipient = await unmarkedUserWithId(testApp);
      const first = await unmarkedUserWithId(testApp);
      const elsewhere = await insertConversation(testApp.deps.db, {
        users: [first.userId, recipient.userId],
      });
      const taken = await insertMessage(testApp.deps.db, {
        conversationId: elsewhere.id,
        senderId: first.userId,
        body: 'Fixture message.',
      });
      const response = await sendSignedIn(
        testApp,
        '/v1/conversations',
        { userId: recipient.userId, message: { id: taken.id, body: markedNote() } },
        {},
        auth,
      );
      await expectEnvelope(response, 'id_conflict');
      return { testApp, response, secrets: [] };
    },
  },
  sendMessage: {
    // Validation answers before the conversation is read, so any conversation id serves.
    path: `/v1/conversations/${UNKNOWN_ID}/messages`,
    fields: ['body'],
    validBody: () => ({ id: newId(), body: 'Fixture message.' }),
    isValid: (body) => SendMessageBodySchema.safeParse(body).success,
    signedIn: true,
    successStatus: 201,
    // The marked body reaches messages, its one store; the push job holds ids only.
    success: async () => {
      const testApp = await createTestApp();
      const { userId, auth } = await unmarkedUserWithId(testApp);
      const other = await unmarkedUserWithId(testApp);
      const conversation = await insertConversation(testApp.deps.db, {
        users: [userId, other.userId],
      });
      const response = await sendSignedIn(
        testApp,
        `/v1/conversations/${conversation.id}/messages`,
        { id: newId(), body: markedNote() },
        {},
        auth,
      );
      expect(response.status).toBe(201);
      const sent = MessageViewSchema.parse(await response.json());
      expect(sent.body).toBe(markedNote());
      const pushes = (await queuedJobs(testApp.deps.db, 'notify.push')).map((job) => job.data);
      expect(pushes).toContainEqual({
        kind: 'message',
        messageId: sent.id,
        recipientId: other.userId,
        sessionIds: null,
      });
      return { testApp, response, secrets: [] };
    },
    // The id another user sent first: refused, nothing written.
    failInside: async () => {
      const testApp = await createTestApp();
      const { userId, auth } = await unmarkedUserWithId(testApp);
      const other = await unmarkedUserWithId(testApp);
      const conversation = await insertConversation(testApp.deps.db, {
        users: [userId, other.userId],
      });
      const taken = await insertMessage(testApp.deps.db, {
        conversationId: conversation.id,
        senderId: other.userId,
        body: 'Fixture message.',
      });
      const response = await sendSignedIn(
        testApp,
        `/v1/conversations/${conversation.id}/messages`,
        { id: taken.id, body: markedNote() },
        {},
        auth,
      );
      await expectEnvelope(response, 'id_conflict');
      return { testApp, response, secrets: [] };
    },
  },
  startProtectedChat: {
    path: '/v1/protected-chats',
    fields: ['start.text.envelope'],
    validBody: () => ({
      chat: randomUUID(),
      kind: 'dm',
      person: UNKNOWN_ID,
      room: null,
      start: { period: 1, epoch: 0, previousPlace: null, invitation: null, text: unmarkedText() },
    }),
    isValid: (body) => ProtectedChatBodySchema.safeParse(body).success,
    signedIn: true,
    successStatus: 200,
    success: async () => {
      const { testApp, ann, ben, body, token, begin } = await protectedPair();
      const response = await begin();
      return { testApp, response, secrets: [token, ann.device, ben.device, body.chat] };
    },
    // A period that a new chat cannot have: refused, nothing written.
    failInside: async () => {
      const { testApp, ann, body, token } = await protectedPair();
      const late = { ...body, start: { ...body.start, period: 7 } };
      const response = await ann.post('/protected-chats', late);
      await expectEnvelope(response, 'period_over');
      return { testApp, response, secrets: [token, ann.device, body.chat] };
    },
  },
  sendChatText: {
    path: `/v1/chat-queues/${UNKNOWN_ID}/texts`,
    fields: ['envelope', 'removeHash'],
    validBody: unmarkedText,
    isValid: (body) => ProtectedTextBodySchema.safeParse(body).success,
    signedIn: true,
    successStatus: 200,
    success: async () => {
      const { testApp, ann, body, begin } = await protectedPair();
      await ann.took(await begin());
      const text = { ...ann.text().body, envelope: sealedNote() };
      const response = await ann.post(`/chat-queues/${body.chat}/texts`, text);
      return { testApp, response, secrets: [text.message, text.removeHash, body.chat, ann.device] };
    },
    failInside: async () => {
      const { testApp, ann, body, begin } = await protectedPair();
      await ann.took(await begin());
      const text = { ...ann.text().body, envelope: sealedNote(), epoch: 7 };
      const response = await ann.post(`/chat-queues/${body.chat}/texts`, text);
      await expectEnvelope(response, 'epoch_over');
      return { testApp, response, secrets: [text.message, text.removeHash, body.chat, ann.device] };
    },
  },
  removeChatText: {
    path: `/v1/chat-queues/${UNKNOWN_ID}/removals`,
    fields: ['token'],
    validBody: () => ({ message: newId(), token: some(32) }),
    isValid: (body) => ProtectedRemovalBodySchema.safeParse(body).success,
    signedIn: true,
    successStatus: 204,
    success: async () => {
      const { testApp, ann, body, token, begin } = await protectedPair();
      await ann.took(await begin());
      const { message } = body.start.text;
      const response = await ann.post(`/chat-queues/${body.chat}/removals`, { message, token });
      return { testApp, response, secrets: [token, message, body.chat] };
    },
    // From a session that belongs to no device.
    failInside: async () => {
      const { testApp, ann, body, token } = await protectedPair();
      const { message } = body.start.text;
      const other = await ann.another();
      const response = await other.post(`/chat-queues/${body.chat}/removals`, { message, token });
      await expectEnvelope(response, 'device_not_active');
      return { testApp, response, secrets: [token, message, body.chat] };
    },
  },
  sendRoomMessage: {
    path: `/v1/rooms/${UNKNOWN_ID}/messages`,
    fields: ['body', 'fileName'],
    validBody: () => ({
      sendKey: newId(),
      epoch: 1,
      body: 'Fixture message.',
      uploadId: newId(),
      fileName: 'Fixture.pdf',
    }),
    isValid: (body) => RoomMessageInputSchema.safeParse(body).success,
    signedIn: true,
    successStatus: 201,
    // The marked body reaches room_messages and the marked name chat_attachments; the job holds ids.
    success: async () => {
      const testApp = await createTestApp();
      const { roomId, userId, auth } = await groupMember(testApp);
      const file = { purpose: 'chat', kind: 'file', contentType: 'application/pdf' } as const;
      const { id: uploadId } = await insertUpload(testApp.deps.db, { userId, ...file });
      const fileName = `${marker()}.pdf`;
      const response = await sendSignedIn(
        testApp,
        `/v1/rooms/${roomId}/messages`,
        { sendKey: newId(), epoch: 1, body: markedNote(), uploadId, fileName },
        {},
        auth,
      );
      expect(response.status).toBe(201);
      const sent = RoomMessageViewSchema.parse(await response.json());
      expect([sent.body, sent.attachment?.name]).toEqual([markedNote(), fileName]);
      expect(await findTextInTables(getTestDb(), fileName)).toEqual(['chat_attachments.name']);
      return { testApp, response, secrets: [] };
    },
    // Under another membership than the one they have: refused, nothing written.
    failInside: async () => {
      const testApp = await createTestApp();
      const { roomId, auth } = await groupMember(testApp);
      const response = await sendSignedIn(
        testApp,
        `/v1/rooms/${roomId}/messages`,
        { sendKey: newId(), epoch: 7, body: markedNote() },
        {},
        auth,
      );
      expect(response.status).toBeGreaterThanOrEqual(400);
      expect(await getTestDb().$count(roomMessages, eq(roomMessages.roomId, roomId))).toBe(0);
      return { testApp, response, secrets: [] };
    },
  },
  createGroup: {
    path: '/v1/groups',
    fields: ['name'],
    validBody: () => ({ createKey: newId(), name: 'Fixture group', inviteeIds: [UNKNOWN_ID] }),
    isValid: (body) => CreateGroupBodySchema.safeParse(body).success,
    signedIn: true,
    successStatus: 201,
    // The marked name reaches rooms, and the invitations sent under it.
    success: async () => {
      const testApp = await createTestApp();
      const { auth } = await unmarkedUserWithId(testApp);
      const invited = await unmarkedUserWithId(testApp);
      const response = await groupNamed(testApp, auth, markedNote(), [invited.userId]);
      return { testApp, response, secrets: [] };
    },
    // An invited id that is nobody's.
    failInside: async () => {
      const testApp = await createTestApp();
      const { auth } = await unmarkedUserWithId(testApp);
      const response = await groupNamed(testApp, auth, markedNote(), ['not an id']);
      await expectEnvelope(response, 'invalid_request');
      return { testApp, response, secrets: [] };
    },
  },
  renameGroup: {
    path: `/v1/rooms/${UNKNOWN_ID}`,
    transport: { method: 'patch' },
    fields: ['name'],
    validBody: () => ({ name: 'Fixture group' }),
    isValid: (body) => RenameGroupBodySchema.safeParse(body).success,
    signedIn: true,
    successStatus: 200,
    success: async () => {
      const testApp = await createTestApp();
      const { userId, auth } = await unmarkedUserWithId(testApp);
      const group = await insertRoom(testApp.deps.db, {
        kind: 'group',
        name: 'Fixture group',
        members: [userId],
      });
      const response = await sendSignedIn(
        testApp,
        `/v1/rooms/${group.id}`,
        { name: markedNote() },
        { method: 'patch' },
        auth,
      );
      return { testApp, response, secrets: [] };
    },
    // A group they are not in: 404 like none.
    failInside: async () => {
      const testApp = await createTestApp();
      const { auth } = await unmarkedUserWithId(testApp);
      const group = await insertRoom(testApp.deps.db, { kind: 'group', name: 'Fixture group' });
      const response = await sendSignedIn(
        testApp,
        `/v1/rooms/${group.id}`,
        { name: markedNote() },
        { method: 'patch' },
        auth,
      );
      await expectEnvelope(response, 'not_found');
      return { testApp, response, secrets: [] };
    },
  },
  reportDiscussion: {
    path: `/v1/discussions/office/${UNKNOWN_ID}/report`,
    fields: ['note'],
    validBody: () => ({ reason: 'spam', note: 'Fixture note.' }),
    isValid: (body) => ReportDiscussionBodySchema.safeParse(body).success,
    signedIn: true,
    successStatus: 202,
    // The marked note reaches reports, its one store.
    success: async () => {
      const testApp = await createTestApp();
      const { userId, auth } = await unmarkedUserWithId(testApp);
      const office = await insertOffice(testApp.deps.db);
      const response = await sendSignedIn(
        testApp,
        `/v1/discussions/office/${office.id}/report`,
        { reason: 'spam', note: markedNote() },
        {},
        auth,
      );
      expect(response.status).toBe(202);
      const [row] = await getTestDb().select().from(reports).where(eq(reports.reporterId, userId));
      expect(row?.note).toBe(markedNote());
      return { testApp, response, secrets: [] };
    },
    // A record nobody has.
    failInside: async () => {
      const testApp = await createTestApp();
      const { auth } = await unmarkedUserWithId(testApp);
      const response = await sendSignedIn(
        testApp,
        `/v1/discussions/office/${UNKNOWN_ID}/report`,
        { reason: 'spam', note: markedNote() },
        {},
        auth,
      );
      await expectEnvelope(response, 'not_found');
      return { testApp, response, secrets: [] };
    },
  },
  claimPerson: {
    path: `/v1/people/${UNKNOWN_ID}/claims`,
    fields: ['evidence', 'senderEmail'],
    validBody: () => ({
      website: CAMPAIGN_SITE,
      senderEmail: 'press@campaign.example.test',
      evidence: 'Fixture evidence.',
    }),
    isValid: (body) => ClaimPersonBodySchema.safeParse(body).success,
    signedIn: true,
    app: claimsApp,
    successStatus: 201,
    // The marked evidence and sender address reach the claim, their one store.
    success: async () => {
      const testApp = await claimsApp();
      const personId = await claimableCandidate(testApp);
      const { userId, auth } = await unmarkedUserWithId(testApp);
      const response = await sendSignedIn(
        testApp,
        `/v1/people/${personId}/claims`,
        { website: CAMPAIGN_SITE, senderEmail: markedSender(), evidence: markedEvidence() },
        {},
        auth,
      );
      expect(response.status).toBe(201);
      expect(await storedClaims(userId)).toEqual([
        { evidence: markedEvidence(), sender: markedSender().toLowerCase() },
      ]);
      return { testApp, response, secrets: [] };
    },
    // A sender address at another domain beside the marked evidence: refused, nothing stored.
    failInside: async () => {
      const testApp = await claimsApp();
      const personId = await claimableCandidate(testApp);
      const { userId, auth } = await unmarkedUserWithId(testApp);
      const response = await sendSignedIn(
        testApp,
        `/v1/people/${personId}/claims`,
        {
          website: CAMPAIGN_SITE,
          senderEmail: `press.${marker()}@elsewhere.example.test`,
          evidence: markedEvidence(),
        },
        {},
        auth,
      );
      await expectEnvelope(response, 'claim_email_domain_mismatch');
      expect(await storedClaims(userId)).toEqual([]);
      return { testApp, response, secrets: [] };
    },
  },
  updatePersonLinks: {
    path: `/v1/people/${UNKNOWN_ID}/links`,
    transport: { method: 'patch' },
    fields: ['website', 'donateUrl', 'volunteerUrl'],
    validBody: () => ({
      website: 'https://example.test/fixture-site',
      donateUrl: 'https://example.test/fixture-donate',
      volunteerUrl: 'https://example.test/fixture-volunteer',
    }),
    isValid: (body) => UpdatePersonLinksBodySchema.safeParse(body).success,
    signedIn: true,
    successStatus: 200,
    // The marked links wait in pending_links, their one store; the API fetches none of them.
    success: async () => {
      const testApp = await createTestApp();
      const { personId, auth } = await ownedCandidate(testApp);
      const response = await sendSignedIn(
        testApp,
        `/v1/people/${personId}/links`,
        {
          website: markedPersonLink(),
          donateUrl: markedPersonLink(),
          volunteerUrl: markedPersonLink(),
        },
        { method: 'patch' },
        auth,
      );
      expect(response.status).toBe(200);
      expect(JSON.stringify(await pendingLinksOf(personId))).toContain(marker());
      expect(testApp.fakes.outbound.calls).toEqual([]);
      return { testApp, response, secrets: [] };
    },
    // An http link beside two marked ones: refused as a link, nothing stored, nothing fetched.
    failInside: async () => {
      const testApp = await createTestApp();
      const { personId, auth } = await ownedCandidate(testApp);
      const response = await sendSignedIn(
        testApp,
        `/v1/people/${personId}/links`,
        {
          website: `http://example.test/${marker()}`,
          donateUrl: markedPersonLink(),
          volunteerUrl: markedPersonLink(),
        },
        { method: 'patch' },
        auth,
      );
      await expectEnvelope(response, 'link_invalid');
      expect(await pendingLinksOf(personId)).toBeNull();
      expect(testApp.fakes.outbound.calls).toEqual([]);
      return { testApp, response, secrets: [] };
    },
  },
  setPersonPhoto: {
    path: `/v1/people/${UNKNOWN_ID}/photo`,
    transport: { method: 'put' },
    fields: ['uploadKey'],
    validBody: () => ({ uploadKey: `incoming/${newId()}/${newId()}.jpg` }),
    isValid: (body) => SetPersonPhotoBodySchema.safeParse(body).success,
    signedIn: true,
    successStatus: 200,
    // The upload key is the run's secret: it is consumed and never logged or queued.
    success: async () => {
      const testApp = await createTestApp();
      const { personId, userId, auth } = await ownedCandidate(testApp);
      const upload = await insertUpload(testApp.deps.db, { userId, purpose: 'person_photo' });
      const response = await sendSignedIn(
        testApp,
        `/v1/people/${personId}/photo`,
        { uploadKey: upload.key },
        { method: 'put' },
        auth,
      );
      expect(response.status).toBe(200);
      return { testApp, response, secrets: [upload.key] };
    },
    // A consumed upload: refused, and the key is not logged either.
    failInside: async () => {
      const testApp = await createTestApp();
      const { personId, userId, auth } = await ownedCandidate(testApp);
      const consumed = await insertUpload(testApp.deps.db, {
        userId,
        purpose: 'person_photo',
        consumedAt: testApp.deps.clock.now(),
      });
      const response = await sendSignedIn(
        testApp,
        `/v1/people/${personId}/photo`,
        { uploadKey: consumed.key },
        { method: 'put' },
        auth,
      );
      await expectEnvelope(response, 'upload_invalid');
      return { testApp, response, secrets: [consumed.key] };
    },
  },
};

/** A cursor of another sort than the office list's default: refused before any statement. */
function otherSortCursor(): string {
  return base64Url(
    JSON.stringify({ v: 1, s: 'pay', k: 1, id: '00000000-0000-7000-8000-00000000ffff', p: false }),
  );
}

/** Operations with a string field that a user never types, each with its reason. */
const NO_USER_TEXT: Readonly<Record<string, string>> = {
  setIssues: 'Issue ids from the reference list and starred flags.',
  startPasskey: 'One of four enumerated purposes.',
  signUpWithPasskey:
    'A challenge the server made, public bytes a browser made, enumerated values and versions.',
  signInWithPasskey: 'A challenge the server made and a signature over it that is good once.',
  provePasskey: 'A challenge the server made and a signature over it that is good once.',
  waitForWayIn:
    'A challenge the server made, public bytes a browser made and a flag, or a token and a code of six digits.',
  addPasskey: 'A challenge the server made, public bytes a browser made and a flag.',
  listChats: 'An enumerated filter and an opaque cursor the server made.',
  listChatPeople: 'The id of a chat, the number of a change and one enumerated value.',
  addChatDeviceEntry: 'A signed entry with ids, public keys and times, and a number.',
  resetChatIdentity: 'A signed entry with ids, public keys and times.',
  giveChatPackages: 'Public keys and times.',
  openChatPairing: 'A random id and the public half of an exchange.',
  answerChatPairing: 'A signed entry, bytes sealed for the new device, and numbers.',
  answerChatDeviceValue: 'A random id, a value the server gave and a signature that is good once.',
  beginChatCopy: 'Keys sealed for devices and passkeys, their ids and two numbers.',
  listChatCopyKeys: 'The id of the own copy and a number.',
  listChatCopyFronts: 'The id of the own copy and a number.',
  listChatCopyPieces: 'The id of the own copy and two numbers.',
  writeChatCopyPieces: 'Numbers, and pieces the device has sealed; nobody can read one.',
  removeChatCopyPieces: 'Numbers of pieces, and one that the device has sealed.',
  settleChatCopyPiece: 'Two numbers, and a piece the device has sealed.',
  giveStorePart: 'The random id of a store in a browser, a number and a yes or no.',
  endStoreAsker: 'The random id of a store in a browser, and that of the session it may end.',
  openStore: 'The random id of a store in a browser, and that of the session it may open in.',
  readChatIdentities: 'User ids, hashes and numbers.',
  readChatLogState: 'The number of an epoch.',
  followChatLog: 'The numbers of two epochs.',
  readOwnChatLog: 'How many entries a device knows.',
  claimChatPackages: 'Ids of a chat, of people and of devices.',
  listChatQueues: 'An opaque cursor the server made.',
  readChatEnvelopes: 'Ids of chats, and places.',
  markChatFetched: 'Ids of chats, and places.',
  markChatRead: 'The id of a message.',
  createChatFile: 'The id of a chat and a size.',
  linkChatFiles: 'Ids of files.',
  askChatRejoin: 'Public keys.',
  changeChatGroup: 'A sealed change of the keys and bytes sealed for devices; no text is in one.',
  startChatPeriod: 'The start of a group; the text it may carry is the one of startProtectedChat.',
  reportFromProtectedChat: 'A random id and a user id.',
  reportPrivateGroup: 'The id of a group.',
  keepChatTree: 'Public keys.',
  listInvitations: 'An opaque cursor the server made.',
  listGroupMembers: 'An opaque cursor the server made.',
  listSentInvitations: 'An opaque cursor the server made.',
  inviteToGroup: 'User ids only.',
  setGroupRole: 'An enumerated role.',
  transferGroup: "The random reference of a member's place in the group.",
  changeIssues: 'Issue ids from the reference list, liked and starred flags.',
  skipOnboardingStep: 'One enumerated onboarding step.',
  recordConsent: 'An enumerated kind and a version compared with a constant.',
  recordAgeSignal: 'An enumerated age band and source tier.',
  recordAppEvents: 'Event names and nudge ids are enum values; nothing typed.',
  createUpload: 'Enumerated kind, purpose and content type, and a size.',
  readyUpload: 'The id of a post.',
  createAttachmentLinks: 'Attachment ids and an enumerated variant.',
  getOffice: 'An issue id from the reference list.',
  getMapPlace: 'A district id, an issue id, enumerated filters and numbers.',
  listOfficeCandidates: 'An election id and an opaque cursor.',
  listExplore: 'An issue id, a state code, an enumerated scope and an opaque cursor.',
  queryExplore:
    'A five-digit ZIP code; the visitor reads test that it reaches no log line and no table.',
  lookupZip:
    'A five-digit ZIP code; the visitor reads test that it reaches no log line and no table.',
  recordSearchClick:
    'searchId is a server-signed token and officeId a uuid; the request log keeps the route pattern only.',
  listMyDeclarations: 'An enumerated status and an opaque cursor the server made.',
  listOfficeDeclarations: 'An opaque cursor the server made.',
  listOfficePastHolders: 'An opaque cursor the server made.',
  listMyBookmarks: 'An opaque cursor the server made.',
  listNotifications: 'An opaque cursor and a number.',
  markNotificationsRead: 'Notification ids only.',
  updateNotificationSettings: 'Setting names from a fixed list and booleans.',
  logoutAll: 'Nothing, or the random id of a store in a browser.',
  getPersonMoney: 'Codes, keys and cursors only.',
  listPersonMoneyRows: 'Codes, keys and cursors only.',
  getCommittee: 'Codes, keys and cursors only.',
  getMoneyMethod: 'Codes, keys and cursors only.',
  listCorrections: 'Codes, keys and cursors only.',
  getPersonRecord: 'Codes, keys and cursors only.',
  listPersonRecordVotes: 'Codes, keys and cursors only.',
  listPersonVotes: 'Codes, keys and cursors only.',
  getMeasure: 'Codes, keys and cursors only.',
  getRubric: 'Codes, keys and cursors only.',
  getRecordCoverage: 'Codes, keys and cursors only.',
  listPersonQuotes: 'Codes, keys and cursors only.',
  getPersonDocuments: 'Codes, keys and cursors only.',
  listPersonExecutiveActions: 'Codes, keys and cursors only.',
  getPersonIssueLens: 'Issue ids from the reference list only.',
  listOfficeExecutiveActions: 'Codes, keys and cursors only.',
  getTopicMoneyList: 'Codes, keys and cursors only.',
  deletePersonReply: 'Codes, keys and cursors only.',
  listUserPosts: 'An opaque cursor the server made.',
  listUserFollowers: 'An opaque cursor the server made.',
  listUserFollowing: 'An opaque cursor the server made.',
  listMyBlocks: 'An opaque cursor the server made.',
  listConversations: 'Ids and enum values only.',
  listMessages: 'Ids and enum values only.',
  markConversationRead: 'An id only.',
  listComments: 'An opaque cursor the server made.',
  listReplies: 'An opaque cursor the server made.',
  listOfficePosts: 'An opaque cursor the server made.',
  listPersonPosts: 'An opaque cursor the server made and an enumerated kind.',
  previewShare: 'An enumerated kind and a key the app made.',
  getFeed: 'cursor is an opaque server-made token; limit and refresh are not user text',
  recordFeedEvents: 'ids, item keys and numbers only; no user-typed text',
  hideFeedItem: 'ids, item keys and numbers only; no user-typed text',
  listSuggestions: 'ids, item keys and numbers only; no user-typed text',
  answerFiledSurvey: 'An enum answer; covered by the named case.',
  listHelpOffers: 'An enum and an opaque cursor.',
};

function setAt(body: Record<string, unknown>, path: string, value: unknown): void {
  const keys = path.split('.');
  let target: unknown = body;
  for (const key of keys.slice(0, -1)) {
    target = (target as Record<string, unknown>)[key]; // walks a body this file built
  }
  (target as Record<string, unknown>)[keys.at(-1) ?? ''] = value; // the parent found above
}

// A value's base64 forms, one per byte alignment of the value inside the encoded text: each is the
// run of characters made of the value's bytes only, the same whatever comes before and after.
function base64Forms(value: string): string[] {
  const bytes = Buffer.from(value, 'utf8');
  return [0, 1, 2].map((offset) => {
    const shifted = Buffer.concat([Buffer.alloc(offset), bytes]);
    const encoded = shifted.toString('base64');
    const skipGroups = offset === 0 ? 0 : 1;
    const wholeGroups = Math.floor(shifted.length / 3) - skipGroups;
    return encoded.slice(skipGroups * 4, (skipGroups + wholeGroups) * 4);
  });
}

/** The marker and its lower-cased form (an email or a handle is stored lower-cased), each plain, URL-encoded and in base64. */
function markedForms(): string[] {
  return [marker(), marker().toLowerCase()].flatMap((value) => [
    value,
    encodeURIComponent(value),
    ...base64Forms(value),
  ]);
}

function expectNoMarkerIn(text: string): void {
  for (const form of markedForms()) {
    expect(text).not.toContain(form);
  }
}

/** No captured log line and no job payload holds a form of the marker or a secret of the run. */
async function expectNothingLeaked(testApp: TestApp, secrets: readonly string[]): Promise<void> {
  expect(testApp.logs.length).toBeGreaterThan(0);
  const jobs = await getTestDb().execute<{ text: string }>(
    sql`select coalesce(string_agg(data::text, ''), '') as text from pgboss.job`,
    'objects',
  );
  const texts = [...testApp.logs.map((line) => line.raw), jobs[0]?.text ?? ''];
  for (const text of texts) {
    expectNoMarkerIn(text);
    for (const secret of secrets) {
      expect(secret).not.toBe('');
      expect(text).not.toContain(secret);
    }
  }
}

async function send(
  testApp: TestApp,
  input: SensitiveInput,
  body: unknown,
  auth: TestAuth | null = null,
): Promise<TestResponse> {
  if (auth !== null) {
    const fields = body as Record<string, unknown>; // every row's body is an object this file built
    return sendSignedIn(testApp, input.path, fields, input.transport ?? {}, auth);
  }
  return post(testApp, input.path, body, input.transport);
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<void> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  const text = await response.text();
  expectNoMarkerIn(text);
  expect(JSON.parse(text)).toEqual({
    error: { code, message: ERROR_CODES[code].message, fields: expect.any(Object) },
  });
}

/** Success: the documented status; no stored row the row names holds the marker; nothing leaked. */
async function runSuccess(input: SensitiveInput): Promise<void> {
  const { testApp, response, secrets } = await input.success();
  expect(response.status).toBe(input.successStatus);
  if (input.storedText !== undefined) {
    const stored = await input.storedText();
    expect(stored).not.toBe('');
    expectNoMarkerIn(stored);
  }
  await expectNothingLeaked(testApp, secrets);
}

/** Validation failure: each field in turn holds an invalid marked value. */
async function runValidationFailures(input: SensitiveInput): Promise<void> {
  const testApp = input.app === undefined ? await createTestApp() : await input.app();
  const auth = input.signedIn === true ? await signedInUser(testApp) : null;
  const candidates = [`Bad ${marker()}`, ...OVER_MAXIMUM_LENGTHS.map(markerOfLength)];
  for (const field of input.fields) {
    const body = structuredClone(input.validBody());
    expect(input.isValid(body), field).toBe(true);
    const invalid = candidates.find((candidate) => {
      const tried = structuredClone(body);
      setAt(tried, field, candidate);
      return !input.isValid(tried);
    });
    expect(invalid, field).toBeDefined();
    setAt(body, field, invalid);
    const response = await send(testApp, input, body, auth);
    if (input.expectInvalid === undefined) {
      await expectEnvelope(response, 'invalid_request');
    } else {
      await input.expectInvalid(response);
    }
  }
  await expectNothingLeaked(testApp, []);
}

/** Inner failure: the row arranges the failure and asserts its answer; nothing leaked. */
async function runInnerFailure(input: SensitiveInput): Promise<void> {
  const { testApp, secrets } = await input.failInside();
  await expectNothingLeaked(testApp, secrets);
}

/** Every string value anywhere inside a parsed log line. */
function stringValues(value: unknown): string[] {
  if (typeof value === 'string') {
    return [value];
  }
  if (Array.isArray(value)) {
    return value.flatMap(stringValues);
  }
  if (isRecord(value)) {
    return Object.values(value).flatMap(stringValues);
  }
  return [];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Whether a schema of the document holds a string anywhere, following $ref, properties, items,
// combinators and additional properties.
function holdsString(
  document: Record<string, unknown>,
  schema: unknown,
  seen: Set<string>,
): boolean {
  if (!isRecord(schema)) {
    return false;
  }
  const ref = schema['$ref'];
  if (typeof ref === 'string') {
    if (seen.has(ref)) {
      return false;
    }
    seen.add(ref);
    const name = ref.replace('#/components/schemas/', '');
    const components = isRecord(document['components']) ? document['components'] : {};
    const schemas = isRecord(components['schemas']) ? components['schemas'] : {};
    return holdsString(document, schemas[name], seen);
  }
  const type = schema['type'];
  if (type === 'string' || (Array.isArray(type) && type.includes('string'))) {
    return true;
  }
  const nested: unknown[] = [schema['items'], schema['additionalProperties']];
  for (const key of ['anyOf', 'oneOf', 'allOf']) {
    const list = schema[key];
    if (Array.isArray(list)) {
      nested.push(...list);
    }
  }
  if (isRecord(schema['properties'])) {
    nested.push(...Object.values(schema['properties']));
  }
  return nested.some((child) => holdsString(document, child, seen));
}

function takesText(document: Record<string, unknown>, operation: Record<string, unknown>): boolean {
  const requestBody = operation['requestBody'];
  const content =
    isRecord(requestBody) && isRecord(requestBody['content']) ? requestBody['content'] : {};
  for (const media of Object.values(content)) {
    if (isRecord(media) && holdsString(document, media['schema'], new Set())) {
      return true;
    }
  }
  const parameters = operation['parameters'];
  return (Array.isArray(parameters) ? parameters : []).some(
    (parameter) =>
      isRecord(parameter) &&
      parameter['in'] === 'query' &&
      holdsString(document, parameter['schema'], new Set()),
  );
}

async function committedOperations(): Promise<{
  document: Record<string, unknown>;
  operations: Map<string, Record<string, unknown>>;
}> {
  const parsed: unknown = JSON.parse(await readFile(OPENAPI_FILE, 'utf8'));
  const document = isRecord(parsed) ? parsed : {};
  const operations = new Map<string, Record<string, unknown>>();
  const paths = isRecord(document['paths']) ? document['paths'] : {};
  for (const item of Object.values(paths)) {
    for (const method of HTTP_METHODS) {
      const operation = isRecord(item) ? item[method] : undefined;
      if (isRecord(operation) && typeof operation['operationId'] === 'string') {
        operations.set(operation['operationId'], operation);
      }
    }
  }
  return { document, operations };
}

/** Each application table of `public` and a digest of its rows, to see which a request changed. */
async function tableDigests(): Promise<Record<string, string>> {
  const db = getTestDb();
  const tables = await db.execute<{ name: string }>(
    sql`select c.relname as name
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relispartition
          and not exists (
            select 1 from pg_depend d
            where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e'
          )
        order by c.relname`,
    'objects',
  );
  const out: Record<string, string> = {};
  for (const { name } of tables) {
    const [row] = await db.execute<{ digest: string }>(
      sql`select md5(coalesce(string_agg(t::text, '|' order by t::text), '')) as digest
          from ${sql.identifier('public')}.${sql.identifier(name)} t`,
      'objects',
    );
    out[name] = row?.digest ?? '';
  }
  return out;
}

describe('the API privacy suite', () => {
  it('client error reports keep only the fixed schema', async () => {
    const input = SENSITIVE_INPUTS['createClientError'];
    if (input === undefined) {
      throw new Error('createClientError is missing from SENSITIVE_INPUTS');
    }
    await runSuccess(input);

    const refusing = await createTestApp();
    const refused = await send(refusing, input, { ...input.validBody(), name: `Bad ${marker()}` });
    await expectEnvelope(refused, 'invalid_request');
    await expectNothingLeaked(refusing, []);

    await runInnerFailure(input);
  });

  it('sign-in email and code are not logged', async () => {
    const testApp = await createTestApp();
    const email = markedEmail('s');
    const { pendingToken, code } = await startEmail(testApp, email);
    const response = await post(testApp, VERIFY_EMAIL, {
      pendingToken,
      code,
      signup: signupDetails(),
    });
    expect(response.status).toBe(200);

    // The address reached the account, its one intended store.
    const stored = await getTestDb()
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email));
    expect(stored).toHaveLength(1);

    expect(testApp.logs.length).toBeGreaterThan(0);
    for (const line of testApp.logs) {
      expect(line.raw).not.toContain(email);
      expect(line.raw).not.toContain(pendingToken);
      expect(stringValues(line.parsed)).not.toContain(code);
    }
    const jobs = await getTestDb().execute<{ text: string }>(
      sql`select coalesce(string_agg(data::text, ''), '') as text from pgboss.job`,
      'objects',
    );
    expect(jobs[0]?.text ?? '').not.toContain(email);
    await expectNothingLeaked(testApp, [pendingToken, asJsonString(code)]);
  });

  it('a minor age signal keeps the under-13 finding and nothing else', async () => {
    for (const result of ['under_18', 'under_13'] as const) {
      const testApp = await createTestApp();
      const user = await insertUser(testApp.deps.db);
      const auth = await signIn(testApp.deps.db, user, 'bearer');
      const stored = async (): Promise<Record<string, unknown>> => {
        const [row] = await testApp.deps.db.select().from(users).where(eq(users.id, user.id));
        return { ...row };
      };
      const before = await stored();
      const tables = await tableDigests();
      const body = { result, sourceTier: 'declared' };
      const response = await sendSignedIn(testApp, '/v1/me/age', body, {}, auth);
      expect(response.status).toBe(202);
      const after = await stored();

      // On the account's own row, so it goes with the account.
      const changed = Object.keys(after).filter(
        (name) => JSON.stringify(after[name]) !== JSON.stringify(before[name]),
      );
      expect(changed.sort()).toEqual(
        [
          'deletionRequestedAt',
          'status',
          'suspendedAt',
          'suspendedReason',
          ...(result === 'under_13' ? ['under13'] : []),
        ].sort(),
      );
      expect(after['under13']).toBe(result === 'under_13');
      const now = await tableDigests();
      const touched = Object.keys(now).filter((name) => now[name] !== tables[name]);
      expect(touched).toContain('users');
      expect(touched).not.toContain('admin_actions');
      expect(touched).not.toContain('user_consents');
      await expectNothingLeaked(testApp, ['declared']);
    }
  });

  it('typed address and coordinates are dropped', async () => {
    // Address suggestions: the marked text through both kinds, and beside an invalid kind.
    const testApp = await geoapifyApp();
    const auth = await unmarkedUser(testApp);
    for (const kind of ['place', 'address'] as const) {
      const response = await sendSignedIn(
        testApp,
        SUGGEST_PLACES,
        { q: markedQuery(), kind },
        {},
        auth,
      );
      expect(response.status).toBe(200);
    }
    const refused = await sendSignedIn(
      testApp,
      SUGGEST_PLACES,
      { q: markedQuery(), kind: 'street' },
      {},
      auth,
    );
    await expectEnvelope(refused, 'invalid_request');
    // The text reached the provider, its one intended recipient, and nothing else kept it.
    expect(testApp.fakes.outbound.calls).toHaveLength(1);
    await expectNothingLeaked(testApp, [FIXTURE_GEO_KEY]);
    const jobs = await getTestDb().execute<{ n: number }>(
      sql`select count(*)::int as n from pgboss.job`,
      'objects',
    );
    expect(jobs[0]?.n).toBe(0);
    for (const form of markedForms()) {
      expect(await findTextInTables(getTestDb(), form), form).toEqual([]);
    }

    // The location: a typed address and a point through PUT /v1/me/location.
    const located = await locationApp();
    const { userId, auth: locatedAuth } = await unmarkedUserWithId(located);
    for (const body of [{ address: markedAddress() }, markedPoint()]) {
      const response = await sendSignedIn(
        located,
        SET_LOCATION,
        body,
        { method: 'put' },
        locatedAuth,
      );
      expect(response.status).toBe(200);
    }
    // The address reached the Census Geocoder, its one intended recipient; the districts reached
    // user_districts, their one store.
    expect(located.fakes.outbound.calls).toHaveLength(1);
    const stored = await getTestDb()
      .select({ districtId: userDistricts.districtId })
      .from(userDistricts)
      .where(eq(userDistricts.userId, userId));
    expect(stored).toHaveLength(5);
    await expectNothingLeaked(located, pointTexts());
    const events = await getTestDb().execute<{ text: string }>(
      sql`select coalesce(string_agg(props::text, ''), '') as text from app_events`,
      'objects',
    );
    for (const text of [...pointTexts(), ...markedForms()]) {
      expect(events[0]?.text ?? '').not.toContain(text);
      expect(await findTextInTables(getTestDb(), text), text).toEqual([]);
    }
    for (const line of located.logs) {
      for (const { districtId } of stored) {
        expect(line.raw).not.toContain(districtId);
      }
    }
    const locationJobs = await getTestDb().execute<{ n: number }>(
      sql`select count(*)::int as n from pgboss.job`,
      'objects',
    );
    expect(locationJobs[0]?.n).toBe(0);
  });

  it('field report note is not logged', async () => {
    const testApp = await createTestApp();
    const { path, userId, auth } = await reportingUser(testApp);
    const response = await sendSignedIn(
      testApp,
      path,
      { field: null, message: markedNote() },
      {},
      auth,
    );
    expect(response.status).toBe(201);
    const stored = await getTestDb()
      .select({ message: fieldReports.message })
      .from(fieldReports)
      .where(eq(fieldReports.userId, userId));
    expect(stored).toEqual([{ message: markedNote() }]);
    // The validation failure of an unknown field beside the marked note keeps it out too.
    const refused = await sendSignedIn(
      testApp,
      path,
      { field: 'not_a_field', message: markedNote() },
      {},
      auth,
    );
    await expectEnvelope(refused, 'invalid_request');
    await expectNothingLeaked(testApp, []);
    const events = await getTestDb().execute<{ text: string }>(
      sql`select coalesce(string_agg(props::text, ''), '') as text from app_events`,
      'objects',
    );
    expectNoMarkerIn(events[0]?.text ?? '');
  });

  it('record report note is not logged', async () => {
    const { testApp, fixture, userId, auth } = await moneyReportApp();
    const before = await markedColumns();
    const response = await sendSignedIn(
      testApp,
      '/v1/record-reports',
      {
        targetType: 'money_row',
        targetKey: fixture.heldRowKey,
        sourceUrl: markedFecSource(),
        reason: 'wrong_value',
        note: markedNote(),
      },
      {},
      auth,
    );
    expect(response.status).toBe(201);
    const stored = await getTestDb().execute<{ note: string | null; source_url: string }>(
      sql`select note, source_url from record_reports where reporter_id = ${userId}::uuid`,
      'objects',
    );
    expect(stored).toHaveLength(1);
    expect(stored[0]?.note).toBe(markedNote());
    expect(stored[0]?.source_url.toLowerCase()).toContain(marker().toLowerCase());
    // The report's own row is the one new place the marker is stored (the fixture's users and
    // its own report held it before).
    const added = (await markedColumns()).filter((column) => !before.includes(column));
    expect(added).toEqual(['record_reports.source_url']);
    expect(testApp.fakes.outbound.calls).toEqual([]);
    await expectNothingLeaked(testApp, []);
  });

  it('support requester details are not logged', async () => {
    const { testApp, fixture } = await moneyReportApp();
    const value = marker();
    const itemUrl = `${testApp.deps.env.PUBLIC_URL}/c/fixture-moneyholder/funding?row=${encodeURIComponent(fixture.heldRowKey)}`;
    const now = testApp.deps.clock.now();
    const before = await markedColumns();
    const recordCtx = await resolveRecordContext(testApp.deps, now);
    const result = await testApp.deps.db.transaction((tx) =>
      createSupportMoneyRequest(
        tx,
        testApp.deps,
        recordCtx,
        {
          fullName: `Fixture ${value}`,
          contact: `${value.toLowerCase()}@example.test`,
          description: `The amount is wrong ${value}`,
          itemUrl,
          sourceUrl: markedFecSource(),
        },
        now,
      ),
    );
    expect(result.ok).toBe(true);
    // The requester's details are stored in the request and the report only.
    const columns = (await markedColumns()).filter((column) => !before.includes(column));
    expect(columns.length).toBeGreaterThan(0);
    for (const column of columns) {
      expect(
        column.startsWith('removal_requests.') || column.startsWith('record_reports.'),
        column,
      ).toBe(true);
    }
    expect(testApp.fakes.outbound.calls).toEqual([]);
    testApp.deps.logger.info('privacy.fixture_line', {});
    await expectNothingLeaked(testApp, []);
  });

  it('reply text is not logged', async () => {
    const { testApp, record, owner } = await replyApp();
    const before = await markedColumns();
    const response = await sendSignedIn(
      testApp,
      replyPath(record.holderId, record.issueId),
      { text: markedReply() },
      { method: 'put' },
      owner.auth,
    );
    expect(response.status).toBe(200);
    // The reply's own row is the one new place the marker is stored.
    const added = (await markedColumns()).filter((column) => !before.includes(column));
    expect(added).toEqual(['person_replies.body']);
    expect(testApp.fakes.outbound.calls).toEqual([]);
    await expectNothingLeaked(testApp, []);
  });

  it('support record request details are not logged', async () => {
    const { testApp, record } = await replyApp();
    const value = marker();
    const [measure] = await getTestDb().execute<{ source_key: string }>(
      sql`select source_key from measures where slug = ${record.measureSlug}`,
      'objects',
    );
    const itemUrl = `${testApp.deps.env.PUBLIC_URL}${recordItemUrl({
      targetType: 'measure_label',
      targetKey: measure?.source_key ?? '',
      personSlug: null,
      committeeFecId: null,
      measureSlug: record.measureSlug,
    })}`;
    const now = testApp.deps.clock.now();
    const before = await markedColumns();
    const recordCtx = await resolveRecordContext(testApp.deps, now);
    const result = await testApp.deps.db.transaction((tx) =>
      createSupportItemRequest(
        tx,
        testApp.deps,
        recordCtx,
        {
          kind: 'record',
          fullName: `Fixture ${value}`,
          contact: `${value.toLowerCase()}@example.test`,
          description: `The label is wrong ${value}`,
          itemUrl,
          sourceUrl: `https://fixture.example.test/votes/?fixture=${value}`,
        },
        now,
      ),
    );
    expect(result.ok).toBe(true);
    // The requester's details are stored in the request and the report only.
    const columns = (await markedColumns()).filter((column) => !before.includes(column));
    expect(columns.length).toBeGreaterThan(0);
    for (const column of columns) {
      expect(
        column.startsWith('removal_requests.') || column.startsWith('record_reports.'),
        column,
      ).toBe(true);
    }
    expect(testApp.fakes.outbound.calls).toEqual([]);
    testApp.deps.logger.info('privacy.fixture_line', {});
    await expectNothingLeaked(testApp, []);
  });

  it('office list text is not logged', async () => {
    const testApp = await createTestApp();
    const auth = await unmarkedUser(testApp);
    // A valid marked name beside an invalid limit.
    const invalid = await sendSignedIn(
      testApp,
      LIST_OFFICES,
      { q: markedQuery(), limit: 0 },
      { method: 'get' },
      auth,
    );
    await expectEnvelope(invalid, 'invalid_request');
    await expectNothingLeaked(testApp, []);
  });

  it('search text is not logged', async () => {
    const testApp = await searchApp();
    const auth = await unmarkedUser(testApp);
    const logged = await sendSignedIn(
      testApp,
      SEARCH,
      { q: markedSearch() },
      { method: 'get' },
      auth,
    );
    expect(logged.status).toBe(200);
    // The normalized question, marker included, is in search_log.query and nowhere else.
    const normalized = markedSearch().toLowerCase();
    expect(await searchLogText()).toBe(normalized);
    await expectNothingLeaked(testApp, [normalized]);
    const events = await getTestDb().execute<{ text: string }>(
      sql`select coalesce(string_agg(props::text, ''), '') as text from app_events`,
      'objects',
    );
    expectNoMarkerIn(events[0]?.text ?? '');
    // Neither the marker alone (no office) nor an address beside it leaves a row holding it.
    for (const q of [marker(), `123 Main St ${marker()}`]) {
      const response = await sendSignedIn(testApp, SEARCH, { q }, { method: 'get' }, auth);
      expect(response.status).toBe(200);
      expect(await response.json<{ searchId: string | null }>()).toMatchObject({ searchId: null });
    }
    expect(await searchLogText()).toBe(normalized);
    await expectNothingLeaked(testApp, [normalized]);
  });

  it('ballot line and plan state are private', async () => {
    const testApp = await createTestApp();
    const officeId = await markedPartyOffice(testApp);
    const { userId, auth } = await unmarkedUserWithId(testApp);

    // The line pattern refuses the marker in upper case before anything is read.
    const refusedRun = await sendSignedIn(
      testApp,
      runPath(officeId),
      { ballotLine: `Party:${marker()}` },
      {},
      auth,
    );
    await expectEnvelope(refusedRun, 'invalid_request');

    const ran = await sendSignedIn(
      testApp,
      runPath(officeId),
      { ballotLine: markedLine() },
      {},
      auth,
    );
    expect(ran.status).toBe(201);
    const { declaration, plan } = DeclarationDetailSchema.parse(await ran.json());
    expect(declaration.ballotLine).toBe(markedLine());
    const stepId = plan.steps[0]?.id ?? '';
    const path = `/v1/declarations/${declaration.id}`;
    const patched = await sendSignedIn(
      testApp,
      path,
      {
        isPublic: true,
        ballotLine: markedLine(),
        steps: { [stepId]: true },
        petitionCollected: PETITION_COLLECTED,
      },
      { method: 'patch' },
      auth,
    );
    expect(patched.status).toBe(200);
    const refusedPatch = await sendSignedIn(
      testApp,
      path,
      { ballotLine: `Party:${marker()}` },
      { method: 'patch' },
      auth,
    );
    await expectEnvelope(refusedPatch, 'invalid_request');
    const unknownStep = await sendSignedIn(
      testApp,
      path,
      { steps: { [marker().toLowerCase()]: true } },
      { method: 'patch' },
      auth,
    );
    expect(unknownStep.status).toBe(400);

    // The line reached declarations.ballot_line and no other column; the party is the fixture
    // election's own public value.
    expect(await findTextInTables(getTestDb(), markedLine())).toEqual(['declarations.ballot_line']);
    expect(await findTextInTables(getTestDb(), marker().toLowerCase())).toEqual([
      'declarations.ballot_line',
      'elections.party',
    ]);
    expect(await findTextInTables(getTestDb(), marker())).toEqual([]);
    const [stored] = await getTestDb()
      .select()
      .from(declarations)
      .where(eq(declarations.userId, userId));
    expect(stored?.planState).toMatchObject({
      steps: { [stepId]: { done: true } },
      petition: { collected: PETITION_COLLECTED },
    });
    const events = await getTestDb().execute<{ text: string }>(
      sql`select coalesce(string_agg(props::text, ''), '') as text from app_events`,
      'objects',
    );
    expect(events[0]?.text ?? '').not.toBe('');
    expectNoMarkerIn(events[0]?.text ?? '');

    // Another user and a logged-out caller see the public listing, never the line or the plan.
    const other = await unmarkedUser(testApp);
    for (const viewer of [null, other]) {
      const listed = await testApp.request.get(`/v1/offices/${officeId}/declarations`, {
        auth: viewer,
        client: IOS,
        ip: freshIp(),
      });
      expect(listed.status).toBe(200);
      const text = await listed.text();
      expect(text).toContain(declaration.id);
      expectNoMarkerIn(text);
      expect(text).not.toContain('ballotLine');
      expect(text).not.toContain('planState');
    }
    for (const suffix of ['', '/forms', '/calendar.ics']) {
      const response = await testApp.request.get(`${path}${suffix}`, {
        auth: other,
        client: IOS,
        ip: freshIp(),
      });
      expect(response.status, suffix).toBe(404);
      expectNoMarkerIn(await response.text());
    }
    await expectNothingLeaked(testApp, []);
  });

  it('push, calendar and unsubscribe tokens and addresses are not logged', async () => {
    const { testApp, secret } = await webhookApp();
    const user = await insertUser(testApp.deps.db);
    await insertConsents(testApp.deps.db, user.id);
    const address = user.email ?? '';
    expect(address).toContain(marker());
    const auth = await signIn(testApp.deps.db, user, 'bearer');

    // A push token registered from the phone reaches push_tokens with the device's zone.
    const pushToken = markedPushToken();
    const registered = await sendSignedIn(
      testApp,
      PUSH_TOKENS,
      { token: pushToken, timezone: PUSH_ZONE },
      {},
      auth,
    );
    expect(registered.status).toBe(204);
    expect(await pushTokenZones(pushToken)).toEqual([PUSH_ZONE]);

    // A calendar feed token made through E-CAL-04 and read through E-CAL-02: only its hash is kept.
    const created = await testApp.request.post(CALENDAR_TOKEN, {
      auth,
      client: IOS,
      ip: freshIp(),
    });
    expect(created.status).toBe(201);
    const { url } = CalendarFeedLinkSchema.parse(await created.json());
    const feedToken = url.slice(
      url.indexOf(CALENDAR_FEED_PREFIX) + CALENDAR_FEED_PREFIX.length,
      -'.ics'.length,
    );
    registerScanValue(feedToken);
    const fed = await testApp.request.get(`${CALENDAR_FEED_PREFIX}${feedToken}.ics`, {
      auth: null,
      client: null,
      ip: freshIp(),
    });
    expect(fed.status).toBe(200);
    const [account] = await getTestDb()
      .select({ hash: users.calendarTokenHash })
      .from(users)
      .where(eq(users.id, user.id));
    expect(account?.hash).toBe(calendarTokenHash(feedToken));

    // An unsubscribe token read by the page and posted by its button turns that email off.
    const unsubscribeToken = signToken(
      testApp.deps.keyRing,
      'unsubscribe',
      { u: user.id, t: 'deadline_changed' },
      UNSUBSCRIBE_SECONDS,
      testApp.deps.clock.now(),
    );
    registerScanValue(unsubscribeToken);
    expect((await unsubscribePage(testApp, 'GET', unsubscribeToken)).status).toBe(200);
    expect((await unsubscribePage(testApp, 'POST', unsubscribeToken)).status).toBe(200);
    const [settings] = await getTestDb()
      .select({ stored: users.notificationSettings })
      .from(users)
      .where(eq(users.id, user.id));
    expect(settings?.stored).toEqual({ deadline_changed: { push: true, email: false } });

    // The push token sent at logout leaves with the session.
    const loggedOut = await sendSignedIn(testApp, LOGOUT, { pushToken }, {}, auth);
    expect(loggedOut.status).toBe(204);
    expect(await pushTokenZones(pushToken)).toEqual([]);

    // The secret of the link in the email about a new way in is posted to the page's two paths.
    const now = testApp.deps.clock.now();
    const added = await insertPasskey(testApp.deps.db, { userId: user.id, createdAt: now });
    const notMeToken = signNotMe(
      testApp.deps.keyRing,
      { userId: user.id, way: added.credentialId, address, addedAt: added.createdAt },
      now,
    );
    registerScanValue(notMeToken);
    for (const path of ['/not-me/view', '/not-me']) {
      const said = await testApp.app.request(new URL(path, testApp.deps.env.PUBLIC_URL), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-real-ip': freshIp() },
        body: JSON.stringify({ token: notMeToken }),
      });
      expect(said.status, path).toBe(200);
      expect(await said.text(), path).not.toContain(address);
    }

    // A bounce listing the marked address changes its status.
    const bounced = await deliverWebhook(testApp, secret, {
      type: 'email.bounced',
      data: { to: [address], bounce: PERMANENT_BOUNCE },
    });
    expect(bounced.status).toBe(200);
    expect(await emailStatusOf(user.id)).toBe('bounced');

    const secrets = [
      pushToken,
      PUSH_ZONE,
      feedToken,
      unsubscribeToken,
      notMeToken,
      address,
      auth.token,
      secret,
    ];
    await expectNothingLeaked(testApp, secrets);
    // No stored event holds any of them; only the account and its sign-in hold the address.
    const events = await getTestDb().execute<{ text: string }>(
      sql`select coalesce(string_agg(props::text, ''), '') as text from app_events`,
      'objects',
    );
    for (const value of secrets) {
      expect(events[0]?.text ?? '').not.toContain(value);
    }
    for (const value of [pushToken, feedToken, unsubscribeToken, notMeToken]) {
      expect(await findTextInTables(getTestDb(), value)).toEqual([]);
    }
    expect(await findTextInTables(getTestDb(), address)).toEqual([
      'auth_identities.email',
      'users.email',
    ]);
  });

  itWithFeedOpen('captions, comments, bios and report notes are not logged', async () => {
    const testApp = await createTestApp();
    const { db, clock } = testApp.deps;
    // A day-old account, so its caption, comment and bio are each queued for screening.
    const createdAt = new Date(clock.now().getTime() - 24 * 60 * 60 * 1000);
    const author = await insertUser(db, {
      email: 'fixture.social.author@example.test',
      createdAt,
      onboardedAt: createdAt,
    });
    await insertConsents(db, author.id);
    const auth = await signIn(db, author, 'bearer');
    const other = await insertUser(db, { email: 'fixture.social.other@example.test' });
    const reported = await insertPost(db, { authorId: other.id, caption: 'Fixture post.' });
    const value = marker();
    const caption = `Fixture caption ${value}`;
    const body = `Fixture comment ${value}`;
    const bio = `Fixture bio ${value}`;
    const note = `Fixture report ${value}`;

    const upload = await insertUpload(db, { userId: author.id, purpose: 'post' });
    const postId = idAt(clock.now());
    const posted = await sendSignedIn(
      testApp,
      '/v1/posts',
      { id: postId, caption, media: [{ uploadKey: upload.key }] },
      {},
      auth,
    );
    expect(posted.status).toBe(201);
    const commented = await sendSignedIn(
      testApp,
      `/v1/posts/${reported.id}/comments`,
      { body },
      {},
      auth,
    );
    expect(commented.status).toBe(201);
    const edited = await sendSignedIn(testApp, ME, { bio }, { method: 'patch' }, auth);
    expect(edited.status).toBe(200);
    const filed = await sendSignedIn(
      testApp,
      '/v1/reports',
      { targetType: 'post', targetId: reported.id, reason: 'spam', note },
      {},
      auth,
    );
    expect(filed.status).toBe(201);

    // Each value reached its row.
    const [post] = await getTestDb().select().from(posts).where(eq(posts.id, postId));
    expect(post?.caption).toBe(caption);
    const [comment] = await getTestDb()
      .select()
      .from(comments)
      .where(eq(comments.authorId, author.id));
    expect(comment?.body).toBe(body);
    const [account] = await getTestDb()
      .select({ bio: users.bio })
      .from(users)
      .where(eq(users.id, author.id));
    expect(account?.bio).toBe(bio);
    const [report] = await getTestDb()
      .select()
      .from(reports)
      .where(eq(reports.reporterId, author.id));
    expect(report?.note).toBe(note);

    // The screening jobs name their text by kind and id only.
    const screens = await queuedJobs(getTestDb(), 'moderate.text');
    for (const job of screens) {
      expect(Object.keys(job.data as Record<string, unknown>).sort()).toEqual([
        'kind',
        'reason',
        'targetId',
      ]); // a job row's data is an object
      ModerateTextPayloadSchema.parse(job.data);
    }
    expect(screens.map((job) => job.data)).toEqual(
      expect.arrayContaining([
        { kind: 'caption', targetId: postId, reason: 'new_account' },
        { kind: 'comment', targetId: comment?.id, reason: 'new_account' },
        { kind: 'bio', targetId: author.id, reason: 'new_account' },
        { kind: 'caption', targetId: reported.id, reason: 'report' },
      ]),
    );
    // No log line and no job payload holds any of the four values.
    for (const text of [caption, body, bio, note]) {
      for (const line of testApp.logs) {
        expect(line.raw).not.toContain(text);
      }
    }
    await expectNothingLeaked(testApp, []);
  });

  itWithFeedOpen('feed events and hides are not logged', async () => {
    const testApp = await createTestApp();
    await getTestDb().execute(sql`select os_ensure_month_partitions('feed_events', 2)`);
    const { userId, auth } = await unmarkedUserWithId(testApp);
    const watched = postSnapshotItem(newId());
    const hidden = runAgainstSnapshotItem(newId(), { issueId: 'schools' });
    const snapshot = await insertFeedSnapshot(testApp.deps.db, {
      userId,
      items: [watched, hidden],
    });
    const sessionId = newId();
    const dwell = 424242;
    const events = await sendSignedIn(
      testApp,
      '/v1/feed/events',
      {
        sessionId,
        events: [
          {
            snapshotId: snapshot.id,
            position: 0,
            itemKey: watched.key,
            event: 'dwell',
            value: dwell,
          },
        ],
      },
      {},
      auth,
    );
    expect(events.status).toBe(200);
    const hide = await sendSignedIn(
      testApp,
      '/v1/feed/hide',
      { snapshotId: snapshot.id, position: 1, itemKey: hidden.key },
      {},
      auth,
    );
    expect(hide.status).toBe(204);
    // The stored rows hold the values.
    const stored = await testApp.deps.db.execute<{
      event: string;
      value: number | null;
      item_key: string;
      session_id: string | null;
    }>(
      sql`select event, value, item_key, session_id from feed_events
          where user_id = ${userId}::uuid order by id`,
      'objects',
    );
    expect(stored).toEqual([
      { event: 'dwell', value: dwell, item_key: watched.key, session_id: sessionId },
      { event: 'hide', value: null, item_key: hidden.key, session_id: null },
    ]);
    const hides = await testApp.deps.db.execute<{ item_key: string }>(
      sql`select item_key from feed_hides where user_id = ${userId}::uuid`,
      'objects',
    );
    expect(hides.map((row) => row.item_key)).toEqual([hidden.key]);
    // No log line holds any of them.
    await expectNothingLeaked(testApp, [
      String(dwell),
      watched.key,
      hidden.key,
      sessionId,
      snapshot.id,
    ]);
  });

  it('message bodies go nowhere but the two members', async () => {
    const testApp = await createTestApp();
    const db = getTestDb();
    const at = testApp.deps.clock.now();
    // Five seconds into a minute, so no step crosses a rate-limit window.
    testApp.deps.clock.set(new Date(Math.floor(at.getTime() / 60_000) * 60_000 + 5_000));
    const now = testApp.deps.clock.now();
    const sender = await insertUser(db, { email: 'fixture.dm.sender@example.test' });
    const recipient = await insertUser(db, { email: 'fixture.dm.recipient@example.test' });
    const stranger = await insertUser(db, { email: 'fixture.dm.stranger@example.test' });
    await insertFollow(db, { followerId: recipient.id, targetType: 'user', targetId: sender.id });
    const senderAuth = await signIn(db, sender, 'bearer', { authenticatedAt: now });
    const recipientAuth = await signIn(db, recipient, 'bearer');
    const strangerAuth = await signIn(db, stranger, 'bearer');
    const body = `Fixture message ${marker()}`;

    // Send.
    const messageId = idAt(now);
    const started = await testApp.request.post('/v1/conversations', {
      auth: senderAuth,
      body: { userId: recipient.id, message: { id: messageId, body } },
    });
    expect(started.status).toBe(201);
    const { conversation } = StartConversationResponseSchema.parse(await started.json());
    // Read: the two members see it, a third user does not.
    const thread = `/v1/conversations/${conversation.id}/messages`;
    for (const auth of [senderAuth, recipientAuth]) {
      const read = await testApp.request.get(thread, { auth });
      expect(read.status).toBe(200);
      expect((await read.text()).includes(marker())).toBe(true);
    }
    const outside = await testApp.request.get(thread, { auth: strangerAuth });
    expect(outside.status).toBe(404);
    expectNoMarkerIn(await outside.text());
    // Report.
    const reported = await testApp.request.post('/v1/reports', {
      auth: recipientAuth,
      body: { targetType: 'message', targetId: messageId, reason: 'harassment' },
    });
    expect(reported.status).toBe(201);
    // Export.
    const exported = await testApp.request.post('/v1/me/export', { auth: senderAuth, body: {} });
    expect(exported.status).toBe(202);

    // The marker reached its intended stores and no other column.
    expect((await findTextInTables(db, marker())).sort()).toEqual([
      'conversations.last_preview',
      'messages.body',
      'reports.context',
    ]);
    // J-notify.push's payload holds ids only; no screening job was queued for the message.
    const pushes = await queuedJobs(db, 'notify.push');
    expect(pushes.map((job) => job.data)).toEqual([
      { kind: 'message', messageId, recipientId: recipient.id, sessionIds: null },
    ]);
    const screens = await queuedJobs(db, 'moderate.text');
    for (const job of screens) {
      const data = JSON.stringify(job.data);
      expect(data.includes(messageId) || data.includes(conversation.id)).toBe(false);
    }
    // The export is the worker's: the API queued it by id.
    const exports = await queuedJobs(db, 'account.export');
    expect(exports).toHaveLength(1);
    // No log line and no job payload holds any form of it.
    await expectNothingLeaked(testApp, [body]);
  });

  it('the words and names of a chat go nowhere but its members', async () => {
    const testApp = await createTestApp();
    await turn(testApp, 'room_joins_open', true);
    await turn(testApp, 'room_sends_open', true);
    const db = getTestDb();
    const [owner, member, stranger] = [
      await unmarkedUserWithId(testApp),
      await unmarkedUserWithId(testApp),
      await unmarkedUserWithId(testApp),
    ];
    await insertFollow(db, {
      followerId: member.userId,
      targetType: 'user',
      targetId: owner.userId,
    });
    const words = `Fixture words ${marker()}`;
    const name = `Fixture ${marker()}`;

    const made = await groupNamed(testApp, owner.auth, name, [member.userId]);
    expect(made.status).toBe(201);
    const roomId = CreateGroupResponseSchema.parse(await made.json()).room.id;
    const invited = await testApp.request.get('/v1/invitations', { auth: member.auth });
    const [invitation] = InvitationsPageSchema.parse(await invited.json()).invitations;
    const accepted = await testApp.request.post(
      `/v1/invitations/${invitation?.id ?? UNKNOWN_ID}/accept`,
      { auth: member.auth },
    );
    expect(accepted.status).toBe(200);
    const sent = await testApp.request.post(`/v1/rooms/${roomId}/messages`, {
      auth: owner.auth,
      body: { sendKey: newId(), epoch: 1, body: words },
    });
    expect(sent.status).toBe(201);
    const { id: messageId } = RoomMessageViewSchema.parse(await sent.json());

    // The members read it, and somebody else is told of no such chat.
    const paths = [`/v1/rooms/${roomId}/messages`, `/v1/rooms/${roomId}/changes?after=0`];
    for (const path of paths) {
      const read = await testApp.request.get(path, { auth: member.auth });
      expect((await read.text()).includes(marker()), path).toBe(true);
      const outside = await testApp.request.get(path, { auth: stranger.auth });
      expect(outside.status).toBe(404);
      expectNoMarkerIn(await outside.text());
    }
    for (const target of [
      { targetType: 'room_message', targetId: messageId },
      { targetType: 'room', targetId: roomId },
    ]) {
      const reported = await testApp.request.post('/v1/reports', {
        auth: member.auth,
        body: { ...target, reason: 'child_safety' },
      });
      expect(reported.status).toBe(201);
    }
    const removed = await testApp.request.delete(`/v1/room-messages/${messageId}`, {
      auth: owner.auth,
    });
    expect(removed.status).toBe(204);

    expect((await findTextInTables(db, marker())).sort()).toEqual([
      'reports.context',
      'room_invitations.group_name',
      'room_messages.body',
      'rooms.name',
    ]);
    // No log line, no job and no screening holds any form of it.
    expect(await queuedJobs(db, 'moderate.text')).toEqual([]);
    await expectNothingLeaked(testApp, [words, name]);
  });

  it('claim evidence and sender address are not logged', async () => {
    const input = SENSITIVE_INPUTS['claimPerson'];
    if (input === undefined) {
      throw new Error('claimPerson is missing from SENSITIVE_INPUTS');
    }
    expect(input.fields).toEqual(['evidence', 'senderEmail']);
    // The success path asserts that the claim row holds both marked values.
    const { testApp, response } = await input.success();
    expect(response.status).toBe(201);
    await expectNothingLeaked(testApp, []);
    const reported = await getTestDb().execute<{ text: string }>(
      sql`select coalesce(string_agg(c::text, ''), '') as text from client_errors c`,
      'objects',
    );
    expectNoMarkerIn(reported[0]?.text ?? '');
  });

  it('survey answers are tied to no user', async () => {
    const testApp = await createTestApp();
    const { userId, auth } = await unmarkedUserWithId(testApp);
    const before = await tableDigests();
    const response = await sendSignedIn(
      testApp,
      '/v1/surveys/filed-using-app',
      { answer: 'yes' },
      {},
      auth,
    );
    expect(response.status).toBe(204);
    expect(AnswerFiledSurveyBodySchema.safeParse({ answer: 'yes' }).success).toBe(true);
    // The request's log line names no answer.
    const lines = testApp.logs.filter((line) => line.parsed['event'] === 'request.done');
    expect(lines.length).toBeGreaterThan(0);
    for (const line of testApp.logs) {
      expect(JSON.stringify(Object.keys(line.parsed))).not.toContain('answer');
    }
    // The tally holds the answer and no user; the only per-user row is the rate window.
    const tally = await getTestDb().select().from(surveyCounts);
    expect(tally).toEqual([expect.objectContaining({ answer: 'yes', n: 1 })]);
    expect(JSON.stringify(tally)).not.toContain(userId);
    const windows = await getTestDb().execute<{ key: string }>(
      sql`select key from rate_limits where key like ${`u:${userId}:%`}`,
      'objects',
    );
    expect(windows.map((row) => row.key)).toEqual([`u:${userId}:survey:1d`]);
    const after = await tableDigests();
    const changed = Object.keys(after)
      .filter((table) => after[table] !== before[table])
      .sort();
    expect(changed).toEqual(['rate_limits', 'survey_counts']);
  });

  it('every operation that takes text is listed', async () => {
    const { document, operations } = await committedOperations();
    const unlisted: string[] = [];
    for (const [operationId, operation] of operations) {
      const listed = operationId in SENSITIVE_INPUTS || operationId in NO_USER_TEXT;
      if (takesText(document, operation) && !listed) {
        unlisted.push(operationId);
      }
    }
    expect(unlisted).toEqual([]);
    const stale = [...Object.keys(SENSITIVE_INPUTS), ...Object.keys(NO_USER_TEXT)].filter(
      (operationId) => !operations.has(operationId) && !PUBLIC_FORM_ROWS.includes(operationId),
    );
    expect(stale).toEqual([]);
    for (const row of PUBLIC_FORM_ROWS) {
      expect(SENSITIVE_INPUTS[row]?.fields, row).toEqual([
        'fullName',
        'contact',
        'url',
        'description',
      ]);
    }
    for (const reason of Object.values(NO_USER_TEXT)) {
      expect(reason.trim()).not.toBe('');
    }
    expect(takesText(document, operations.get('createClientError') ?? {})).toBe(true);
    expect(takesText(document, operations.get('getReadyz') ?? {})).toBe(false);
  });

  itWithFeedOpen(
    'SENSITIVE_INPUTS run three ways',
    async () => {
      for (const input of Object.values(SENSITIVE_INPUTS)) {
        await runSuccess(input);
        await runValidationFailures(input);
        await runInnerFailure(input);
      }
    },
    60_000,
  );
});
