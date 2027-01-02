import type { Me } from '@citizenrun/shared';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readMeFromCache, writeMeToCache } from '@/features/system';
import { handConfirmed } from '@/lib/google-answer';
import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { fixtureMe, fixtureSessionInfo } from '@/lib/view-models/__fixtures__/common';
import type { ViewState } from '@/lib/view-state';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';
import { MADE, TOUCHED, passkeyFake } from '@/test/platform/passkey';
import { sessionFake } from '@/test/platform/session';
import { resetRouterMock, routerCalls } from '@/test/router-mock';

import { useSettingsAccountViewModel } from './use-settings-account-view-model';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));
vi.mock('expo-splash-screen', () => ({ hideAsync: () => Promise.resolve() }));
// The system feature's index also exports its screens. react-native-safe-area-context 5.11.1 and
// react-native-svg 15.16.0 name their CommonJS builds as `main`, which load the phone files; the module
// builds are the ones that run on the web:
// https://github.com/AppAndFlow/react-native-safe-area-context/blob/v5.11.1/package.json
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module only the app's bundler provides on the web; no
// hook of these tests draws.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a view-model test loads no asset');
  },
}));

const NEW_EMAIL = 'new@example.test';
const START = {
  pendingToken: 'p'.repeat(43),
  expiresAt: '2027-01-15T12:10:00.000Z',
  resendAvailableAt: '2020-01-01T00:00:00.000Z',
};
const LATE = '2099-01-01T00:00:00.000Z';
const LONG_AGO = '2020-01-01T00:00:00Z';

/** Somebody who signed in a moment ago, or, with `until`, whenever. */
function person(over: Partial<Me>, until = LATE): Me {
  const me = fixtureMe(over);
  return { ...me, session: { ...me.session, sensitiveActionsUntil: until } };
}

const NO_EMAIL = person({ email: null, signInMethods: ['apple'] });

let stub: ApiStub;

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
  markNavigationReady();
});

afterEach(() => {
  handConfirmed(null);
  vi.unstubAllGlobals();
  resetRouterMock();
  resetNavigationState();
});

function answerVerify(reply: StubReply, me: Me = NO_EMAIL): void {
  stub.use([
    { method: 'POST', path: '/v1/auth/email/start', reply: json(200, START) },
    { method: 'POST', path: '/v1/auth/email/verify', reply },
    { method: 'GET', path: '/v1/me', reply: json(200, me) },
  ]);
}

function dataOf<D>(view: ViewState<D>): D {
  if (view.status !== 'ready') throw new Error(`expected ready, got ${view.status}`);
  return view.data;
}

function mount() {
  writeMeToCache(queryClient.get(), NO_EMAIL);
  return renderHookWithClient(() => useSettingsAccountViewModel());
}

type Hook = ReturnType<typeof mount>;

async function toCode(hook: Hook): Promise<void> {
  act(() => {
    dataOf(hook.result.current).onOpenAddEmail();
  });
  expect(dataOf(hook.result.current).addEmail.stage).toBe('email');
  act(() => {
    dataOf(hook.result.current).addEmail.email.onSubmit(NEW_EMAIL);
  });
  await waitFor(() => {
    expect(dataOf(hook.result.current).addEmail.stage).toBe('code');
  });
}

function submitCode(hook: Hook): void {
  act(() => {
    dataOf(hook.result.current).addEmail.code?.onSubmit('123456');
  });
}

function requestsTo(method: string, path: string) {
  return stub.requests.filter((request) => request.method === method && request.path === path);
}

describe('useSettingsAccountViewModel', () => {
  it('shows the account from Me with the sheet closed', () => {
    const hook = mount();

    const data = dataOf(hook.result.current);
    expect(data.me).toEqual(NO_EMAIL);
    expect(data.addEmail).toMatchObject({ stage: 'closed', code: null });
    expect(stub.requests).toEqual([]);
  });

  it('adds an email', async () => {
    const withEmail = fixtureMe({ email: NEW_EMAIL, signInMethods: ['apple', 'email'] });
    answerVerify(json(200, fixtureSessionInfo({ token: null, me: withEmail })));
    const hook = mount();

    await toCode(hook);
    submitCode(hook);

    await waitFor(() => {
      expect(dataOf(hook.result.current).addEmail.stage).toBe('closed');
    });
    expect(requestsTo('POST', '/v1/auth/email/verify').map((request) => request.body)).toEqual([
      { pendingToken: START.pendingToken, code: '123456', intent: 'add_email' },
    ]);
    expect(readMeFromCache(hook.client)?.email).toBe(NEW_EMAIL);
    expect(dataOf(hook.result.current).me.email).toBe(NEW_EMAIL);
    expect(sessionFake.calls.filter((call) => call.op === 'adopt')).toEqual([]);
  });

  it('shows an address that belongs to another account', async () => {
    answerVerify(apiError(409, 'email_in_use'));
    const hook = mount();

    await toCode(hook);
    submitCode(hook);

    await waitFor(() => {
      expect(dataOf(hook.result.current).addEmail.email.errorCode).toBe('email_in_use');
    });
    expect(dataOf(hook.result.current).addEmail.stage).toBe('email');
    expect(readMeFromCache(hook.client)?.email).toBeNull();
  });

  it('closes the sheet when an email was added elsewhere', async () => {
    const elsewhere = fixtureMe({ email: 'fixture@example.test' });
    answerVerify(apiError(409, 'email_already_set'), elsewhere);
    const hook = mount();

    await toCode(hook);
    submitCode(hook);

    await waitFor(() => {
      expect(requestsTo('GET', '/v1/me')).toHaveLength(1);
    });
    expect(dataOf(hook.result.current).addEmail.stage).toBe('closed');
    await waitFor(() => {
      expect(dataOf(hook.result.current).me.email).toBe('fixture@example.test');
    });
  });

  describe('of private chats on other devices', () => {
    const DEVICES = '/v1/chat-devices';
    const OPEN = fixtureMe({
      flags: { ...fixtureMe().flags, protectedChats: { enabled: true, message: null } },
    });
    const listed = (...isThis: boolean[]) =>
      json(200, {
        ...{ account: 'a', identity: 'b', entries: [], proof: null, handleProof: null },
        packagesLeft: 0,
        devices: isThis.map((one, index) => ({
          ...{ device: String(index), deviceClass: 'web', lastSeenOn: null, isThis: one },
        })),
      });
    const open = (reply: StubReply, me = OPEN) => {
      stub.use([{ method: 'GET', path: DEVICES, reply }]);
      writeMeToCache(queryClient.get(), me);
      return renderHookWithClient(() => useSettingsAccountViewModel());
    };

    it.each([
      ['only this device has them', listed(true)],
      ['no device ever had any', apiError(404, 'not_found')],
    ])('says nothing where %s', async (_, reply) => {
      const hook = open(reply);
      await waitFor(() => {
        expect(dataOf(hook.result.current).chatsElsewhere).toBeNull();
      });
    });

    it('knows of another one', async () => {
      const hook = open(listed(true, false));
      await waitFor(() => {
        expect(requestsTo('GET', DEVICES)).toHaveLength(1);
      });
      await act(async () => {
        await Promise.resolve();
      });
      expect(dataOf(hook.result.current).chatsElsewhere).toBe('removed');
    });

    it('counts them as there while the server does not answer', () => {
      expect(dataOf(open({ kind: 'hang' }).result.current).chatsElsewhere).toBe('removed');
    });

    it('asks nothing where private chats are not open', () => {
      const hook = open(listed(true, false), NO_EMAIL);
      expect(dataOf(hook.result.current).chatsElsewhere).toBeNull();
      expect(requestsTo('GET', DEVICES)).toHaveLength(0);
    });
  });

  it('starts with log out everywhere idle', () => {
    const hook = mount();

    expect(dataOf(hook.result.current).logoutAll).toEqual({
      status: 'idle',
      errorCode: null,
      othersOut: false,
      stays: null,
    });
  });

  it('logs out everywhere after the server answers', async () => {
    stub.use([
      { method: 'POST', path: '/v1/auth/logout-all', reply: { kind: 'empty', status: 204 } },
    ]);
    const hook = mount();

    act(() => {
      dataOf(hook.result.current).onLogoutAll();
    });
    expect(dataOf(hook.result.current).logoutAll.status).toBe('sending');

    await waitFor(() => {
      expect(routerCalls).toEqual([{ op: 'dismissTo', path: '/' }]);
    });
    expect(requestsTo('POST', '/v1/auth/logout-all').map((request) => request.body)).toEqual([
      { store: null },
    ]);
    expect(sessionFake.calls.filter((call) => call.op === 'endLocal')).toEqual([
      { op: 'endLocal', reason: 'logout_all' },
    ]);
  });

  it('stays signed in when it fails', async () => {
    stub.use([{ method: 'POST', path: '/v1/auth/logout-all', reply: apiError(500, 'internal') }]);
    const hook = mount();

    act(() => {
      dataOf(hook.result.current).onLogoutAll();
    });

    await waitFor(() => {
      expect(dataOf(hook.result.current).logoutAll).toEqual({
        status: 'idle',
        errorCode: 'internal',
        othersOut: false,
        stays: null,
      });
    });
    expect(sessionFake.calls.filter((call) => call.op === 'endLocal')).toEqual([]);
    expect(routerCalls).toEqual([]);
    expect(dataOf(hook.result.current).me).toEqual(NO_EMAIL);
  });

  it('closes the sheet on request', async () => {
    answerVerify(json(200, fixtureSessionInfo({ token: null })));
    const hook = mount();
    await toCode(hook);

    act(() => {
      dataOf(hook.result.current).onCloseAddEmail();
    });

    expect(dataOf(hook.result.current).addEmail).toMatchObject({ stage: 'closed', code: null });
  });
});

// D-1231
describe('the ways in', () => {
  const PASSKEY = {
    id: 'Zmlyc3Q',
    manager: 'Fixture Passwords',
    syncs: true,
    createdAt: '2027-01-04T18:00:00.000Z',
    lastUsedAt: null,
  };
  const CHALLENGE = {
    challenge: 'c'.repeat(43),
    rpId: 'app.example.test',
    userHandle: 'aGFuZGxl',
    // The second was taken off a while ago: it is never asked for here.
    passkeys: [
      { id: PASSKEY.id, transports: [] },
      { id: 'cmVtb3ZlZA', transports: [] },
    ],
    expiresAt: '2099-01-15T12:05:00.000Z',
  };
  const done = { kind: 'empty', status: 204 } as const;

  function open(me: Me, after: Me, routes: Parameters<ApiStub['use']>[0]) {
    passkeyFake.support();
    stub.use([
      { method: 'POST', path: '/v1/auth/passkey/challenge', reply: json(200, CHALLENGE) },
      {
        method: 'GET',
        path: '/v1/me/passkeys',
        reply: json(200, { passkeys: [PASSKEY] }),
      },
      { method: 'GET', path: '/v1/me', reply: json(200, after) },
      ...routes,
    ]);
    writeMeToCache(queryClient.get(), me);
    return renderHookWithClient(() => useSettingsAccountViewModel());
  }

  const asked = (): string[] =>
    stub.requests
      .filter(({ path }) => path !== '/v1/me')
      .map(({ method, path }) => `${method} ${path}`);

  it('adds a passkey under the username, and shows it', async () => {
    const before = person({ handle: 'fixture_person', signInMethods: ['email'] });
    const hook = open(before, { ...before, passkeyCount: 1 }, [
      { method: 'POST', path: '/v1/me/passkeys', reply: done },
    ]);
    act(() => {
      dataOf(hook.result.current).ways.onAddPasskey?.();
    });
    expect(dataOf(hook.result.current).ways.change).toEqual({ kind: 'adding' });
    await waitFor(() => {
      expect(dataOf(hook.result.current).ways.passkeys).toMatchObject([
        { id: PASSKEY.id, manager: 'Fixture Passwords' },
      ]);
    });
    expect(passkeyFake.calls[0]).toMatchObject({ op: 'make', username: 'fixture_person' });
    expect(requestsTo('POST', '/v1/me/passkeys').map((request) => request.body)).toEqual([
      { challenge: CHALLENGE.challenge, credential: MADE.credential, givesSecret: true },
    ]);
    await waitFor(() => {
      expect(dataOf(hook.result.current).ways.change).toBeNull();
    });
    expect(dataOf(hook.result.current).ways.error).toBeNull();
  });

  it.each([
    ['closed', null],
    ['here', 'passkey_here'],
    ['failed', 'generic'],
  ] as const)('adds nothing where the browser says %s', async (kind, code) => {
    const me = person({ signInMethods: ['email'] });
    const hook = open(me, me, []);
    passkeyFake.scriptMade({ kind });
    act(() => {
      dataOf(hook.result.current).ways.onAddPasskey?.();
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).ways.change).toBeNull();
    });
    expect(dataOf(hook.result.current).ways.error?.code ?? null).toBe(code);
    expect(asked()).toEqual(['POST /v1/auth/passkey/challenge']);
  });

  it('asks for a sign-in first where the last one is too long ago', () => {
    const old = person({ signInMethods: ['email'] }, LONG_AGO);
    const hook = open(old, old, []);
    act(() => {
      dataOf(hook.result.current).ways.onAddPasskey?.();
    });
    expect(dataOf(hook.result.current).reauth.open).toBe(true);
    expect(passkeyFake.calls).toEqual([]);
    expect(requestsTo('POST', '/v1/auth/passkey/challenge')).toEqual([]);
  });

  it('asks for the passkey before every device is logged out, or logs out only the others', async () => {
    const me = person({
      email: null,
      signInMethods: [],
      passkeyCount: 1,
      mayAskForWayIn: true,
    });
    const path = '/v1/auth/logout-all';
    let answer: StubReply = apiError(403, 'recent_sign_in_required');
    const hook = open(me, me, [{ method: 'POST', path, reply: () => answer }]);
    await waitFor(() => {
      expect(hook.result.current.status).toBe('ready');
    });
    expect(dataOf(hook.result.current).reauth.onLogoutOthers).toBeNull();
    act(() => {
      dataOf(hook.result.current).onLogoutAll();
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).reauth).toMatchObject({
        open: true,
        confirms: 'sessions',
      });
    });
    expect(dataOf(hook.result.current).logoutAll.errorCode).toBeNull();
    expect(dataOf(hook.result.current).reauth.onLost).not.toBeNull();

    answer = done;
    act(() => {
      dataOf(hook.result.current).reauth.onLogoutOthers?.();
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).logoutAll.othersOut).toBe(true);
    });
    expect(dataOf(hook.result.current).reauth.open).toBe(false);
    expect(requestsTo('POST', path).at(-1)?.body).toEqual({ keepThis: true, store: null });
    expect(sessionFake.calls.filter((call) => call.op === 'endLocal')).toEqual([]);
  });

  it('says until when one device stays, and logs it out with the touch of a passkey', async () => {
    const path = '/v1/auth/logout-all';
    const keptUntil = '2027-01-15T19:04:20.000Z';
    let isProved = false;
    const me = person({ signInMethods: ['email'], passkeyCount: 1 });
    passkeyFake.scriptTouches({ kind: 'closed' }, TOUCHED);
    const hook = open(me, me, [
      { method: 'POST', path, reply: () => (isProved ? done : json(200, { keptUntil })) },
      {
        method: 'POST',
        path: '/v1/auth/passkey/prove',
        reply: () => {
          isProved = true;
          return done;
        },
      },
    ]);
    await waitFor(() => {
      expect(dataOf(hook.result.current).ways.passkeys).toHaveLength(1);
    });
    act(() => {
      dataOf(hook.result.current).ways.passkeys[0]?.onRemove?.();
    });
    act(() => {
      dataOf(hook.result.current).reauth.onLogoutOthers?.();
    });
    const stays = () => dataOf(hook.result.current).logoutAll.stays;
    await waitFor(() => {
      expect(stays()?.until).toBe(keptUntil);
    });
    expect(dataOf(hook.result.current).logoutAll.othersOut).toBe(false);

    const press = async () => {
      act(() => {
        stays()?.onTouch?.();
      });
      await waitFor(() => {
        expect(dataOf(hook.result.current).logoutAll.status).toBe('idle');
      });
    };
    // The window is closed: nothing is asked of the server, and nothing is said to have failed.
    await press();
    expect(stays()?.until).toBe(keptUntil);
    expect(dataOf(hook.result.current).logoutAll.errorCode).toBeNull();
    expect(requestsTo('POST', path)).toHaveLength(1);

    await press();
    expect(dataOf(hook.result.current).logoutAll).toMatchObject({ othersOut: true, stays: null });
    expect(requestsTo('POST', path).map(({ body }) => body)).toEqual([
      { keepThis: true, store: null },
      { keepThis: true, store: null },
    ]);
    // One that was taken off the account is not asked for, and nothing is asked for the chats.
    const touches = passkeyFake.calls.filter((call) => call.op === 'touch');
    expect(touches.map(({ passkeys }) => passkeys)).toEqual([[PASSKEY.id], [PASSKEY.id]]);
    expect(touches.some((call) => 'forChats' in call)).toBe(false);
  });

  it('makes no passkey after a sign-in with a way that is too new, and says so in the sheet', async () => {
    const me = person({ signInMethods: ['email'] });
    const hook = open(me, me, []);
    stub.use([
      {
        method: 'POST',
        path: '/v1/auth/passkey/challenge',
        reply: apiError(403, 'older_way_in_required', { retryAfterSeconds: 86_400 }),
      },
    ]);
    act(() => {
      dataOf(hook.result.current).ways.onAddPasskey?.();
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).reauth.open).toBe(true);
    });
    expect(dataOf(hook.result.current).reauth.notice).toEqual({
      code: 'older_way_in_required',
      retryAfterSeconds: 86_400,
    });
    expect(dataOf(hook.result.current).ways.error).toBeNull();
    expect(passkeyFake.calls).toEqual([]);
  });

  describe('an email for an account with a passkey alone', () => {
    const TOUCH = '/v1/auth/passkey/sign-in';
    const alone: Partial<Me> = { email: null, signInMethods: [], passkeyCount: 1 };
    const withEmail = person({ ...alone, email: NEW_EMAIL, signInMethods: ['email'] });
    const answer = (me: Me) => json(200, fixtureSessionInfo({ token: null, me }));

    async function start(until: string, verified: StubReply[]): Promise<Hook> {
      const me = person(alone, until);
      const hook = open(me, me, [
        { method: 'POST', path: TOUCH, reply: answer(person(alone)) },
        { method: 'POST', path: '/v1/auth/email/start', reply: json(200, START) },
        ...verified.map((reply) => ({
          method: 'POST' as const,
          path: '/v1/auth/email/verify',
          reply,
        })),
      ]);
      // The page waits for the list of the passkeys.
      await waitFor(() => {
        expect(dataOf(hook.result.current).ways.passkeys).toHaveLength(1);
      });
      return hook;
    }

    function touch(hook: Hook): void {
      act(() => {
        dataOf(hook.result.current).reauth.onPasskey?.();
      });
    }

    it('takes one touch and then the code, where the last sign-in is long ago', async () => {
      const hook = await start(LONG_AGO, [answer(withEmail)]);
      act(() => {
        dataOf(hook.result.current).onOpenAddEmail();
      });
      // No address is asked for yet, and nobody is sent a code for nothing.
      expect(dataOf(hook.result.current).addEmail.stage).toBe('closed');
      expect(dataOf(hook.result.current).reauth.open).toBe(true);
      touch(hook);
      await waitFor(() => {
        expect(dataOf(hook.result.current).addEmail.stage).toBe('email');
      });
      expect(dataOf(hook.result.current).reauth.open).toBe(false);
      act(() => {
        dataOf(hook.result.current).addEmail.email.onSubmit(NEW_EMAIL);
      });
      await waitFor(() => {
        expect(dataOf(hook.result.current).addEmail.stage).toBe('code');
      });
      submitCode(hook);
      await waitFor(() => {
        expect(dataOf(hook.result.current).me.email).toBe(NEW_EMAIL);
      });
      expect(dataOf(hook.result.current).addEmail.stage).toBe('closed');
      expect(requestsTo('POST', TOUCH)).toHaveLength(1);
      expect(requestsTo('POST', TOUCH)[0]?.body).toMatchObject({ intent: 'reauth' });
      expect(requestsTo('POST', '/v1/auth/email/verify')).toHaveLength(1);
    });

    it.each([
      ['the time ran out meanwhile', 'recent_sign_in_required', null],
      ['the way that signed in was too new', 'older_way_in_required', 'older_way_in_required'],
    ] as const)('sends the same code again after the touch, where %s', async (_why, code, said) => {
      const hook = await start(LATE, [apiError(403, code)]);
      await toCode(hook);
      submitCode(hook);
      await waitFor(() => {
        expect(dataOf(hook.result.current).reauth.open).toBe(true);
      });
      expect(dataOf(hook.result.current).reauth.notice?.code ?? null).toBe(said);
      stub.use([
        { method: 'POST', path: TOUCH, reply: answer(person(alone)) },
        { method: 'POST', path: '/v1/auth/passkey/challenge', reply: json(200, CHALLENGE) },
        { method: 'POST', path: '/v1/auth/email/verify', reply: answer(withEmail) },
      ]);
      touch(hook);
      await waitFor(() => {
        expect(dataOf(hook.result.current).me.email).toBe(NEW_EMAIL);
      });
      expect(dataOf(hook.result.current).reauth.open).toBe(false);
      expect(dataOf(hook.result.current).addEmail.stage).toBe('closed');
      expect(requestsTo('POST', '/v1/auth/email/verify').map(({ body }) => body)).toEqual([
        { pendingToken: START.pendingToken, code: '123456', intent: 'add_email' },
        { pendingToken: START.pendingToken, code: '123456', intent: 'add_email' },
      ]);
    });
  });

  describe('Remove', () => {
    const ME = person({ signInMethods: ['email'], passkeyCount: 1 });
    const CHECKED = json(200, fixtureSessionInfo({ token: null, me: ME }));
    const CODE_ROUTES: Parameters<ApiStub['use']>[0] = [
      { method: 'POST', path: '/v1/auth/email/start', reply: json(200, START) },
      { method: 'POST', path: '/v1/auth/email/verify', reply: CHECKED },
    ];

    async function openReady(after: Me, routes: Parameters<ApiStub['use']>[0]): Promise<Hook> {
      const hook = open(ME, after, [...CODE_ROUTES, ...routes]);
      await waitFor(() => {
        expect(dataOf(hook.result.current).ways.passkeys).toHaveLength(1);
      });
      return hook;
    }

    /** Signs in again with the code sent to the account's address. */
    async function signInAgain(hook: Hook): Promise<void> {
      act(() => {
        dataOf(hook.result.current).reauth.onSendCode();
      });
      await waitFor(() => {
        expect(dataOf(hook.result.current).reauth.code).not.toBeNull();
      });
      act(() => {
        dataOf(hook.result.current).reauth.code?.onSubmit('123456');
      });
    }

    const confirmed = () =>
      requestsTo('POST', '/v1/auth/email/verify').map(
        ({ body }) => (body as { confirms?: string }).confirms,
      );

    it('signs in for this one passkey, however late the last sign-in was, and takes it off', async () => {
      const hook = await openReady({ ...ME, passkeyCount: 0 }, [
        { method: 'DELETE', path: `/v1/me/passkeys/${PASSKEY.id}`, reply: done },
      ]);
      act(() => {
        dataOf(hook.result.current).ways.passkeys[0]?.onRemove?.();
      });
      expect(dataOf(hook.result.current).reauth).toMatchObject({
        open: true,
        confirms: `passkey:${PASSKEY.id}`,
        lostDevice: 'plain',
      });
      expect(dataOf(hook.result.current).reauth.onLogoutOthers).not.toBeNull();
      expect(requestsTo('DELETE', `/v1/me/passkeys/${PASSKEY.id}`)).toEqual([]);
      await signInAgain(hook);
      await waitFor(() => {
        expect(dataOf(hook.result.current).ways.passkeys).toEqual([]);
      });
      expect(confirmed()).toEqual([`passkey:${PASSKEY.id}`]);
      expect(dataOf(hook.result.current).reauth.open).toBe(false);
      expect(dataOf(hook.result.current).ways).toMatchObject({
        error: null,
        removed: { kind: 'passkey', manager: PASSKEY.manager },
      });
    });

    it('takes nothing off where the sheet is closed', async () => {
      const hook = await openReady(ME, []);
      act(() => {
        dataOf(hook.result.current).ways.onRemoveEmail?.();
      });
      // An address says nothing of a lost device.
      expect(dataOf(hook.result.current).reauth).toMatchObject({
        open: true,
        lostDevice: null,
        onLogoutOthers: null,
      });
      act(() => {
        dataOf(hook.result.current).reauth.onClose();
      });
      expect(dataOf(hook.result.current).reauth.open).toBe(false);
      expect(dataOf(hook.result.current).ways).toMatchObject({ change: null, removed: null });
      expect(stub.requests.filter(({ method }) => method === 'DELETE')).toEqual([]);
    });

    it('takes the address off, after which the passkey stays', async () => {
      const hook = await openReady({ ...ME, email: null, signInMethods: [] }, [
        { method: 'DELETE', path: '/v1/me/sign-in-methods/email', reply: done },
      ]);
      act(() => {
        dataOf(hook.result.current).ways.onRemoveEmail?.();
      });
      await signInAgain(hook);
      await waitFor(() => {
        expect(dataOf(hook.result.current).me.email).toBeNull();
      });
      expect(confirmed()).toEqual(['email']);
      expect(dataOf(hook.result.current).ways.removed).toEqual({ kind: 'method', method: 'email' });
      expect(dataOf(hook.result.current).ways.onRemoveEmail).toBeNull();
      expect(dataOf(hook.result.current).ways.passkeys[0]?.onRemove).toBeNull();
    });

    it('says from when a way in that is too new can do it', async () => {
      const hook = await openReady(ME, [
        {
          method: 'DELETE',
          path: '/v1/me/sign-in-methods/email',
          reply: apiError(403, 'way_in_too_new', { retryAfterSeconds: 86_400 }),
        },
      ]);
      act(() => {
        dataOf(hook.result.current).ways.onRemoveEmail?.();
      });
      await signInAgain(hook);
      await waitFor(() => {
        expect(dataOf(hook.result.current).ways.error).toEqual({
          code: 'way_in_too_new',
          retryAfterSeconds: 86_400,
        });
      });
      expect(dataOf(hook.result.current).ways.removed).toBeNull();
    });

    it("finishes what a sign-in on Google's own page was made for", async () => {
      handConfirmed({ confirms: 'email', path: '/settings/account' });
      const hook = await openReady({ ...ME, email: null, signInMethods: [] }, [
        { method: 'DELETE', path: '/v1/me/sign-in-methods/email', reply: done },
      ]);
      await waitFor(() => {
        expect(dataOf(hook.result.current).ways.removed).toEqual({
          kind: 'method',
          method: 'email',
        });
      });
      expect(requestsTo('DELETE', '/v1/me/sign-in-methods/email')).toHaveLength(1);
      expect(dataOf(hook.result.current).reauth.open).toBe(false);
    });
  });

  // D-1235
  describe('a lost passkey', () => {
    const PATH = '/v1/me/waiting-way-in';
    const alone = person(
      { email: null, signInMethods: [], passkeyCount: 1, mayAskForWayIn: true },
      LONG_AGO,
    );
    const waitingWayIn = {
      kind: 'passkey',
      startsAt: '2027-01-22T12:00:00.000Z',
      askedHere: true,
    } as const;

    async function begin(after: Me, routes: Parameters<ApiStub['use']>[0]): Promise<Hook> {
      const hook = open(alone, after, routes);
      await waitFor(() => {
        expect(dataOf(hook.result.current).ways.passkeys).toHaveLength(1);
      });
      act(() => {
        dataOf(hook.result.current).onOpenAddEmail();
      });
      act(() => {
        dataOf(hook.result.current).reauth.onLost?.();
      });
      expect(dataOf(hook.result.current).reauth.lost?.stage).toBe('choose');
      return hook;
    }

    it('asks for a new passkey, which the page then shows with its day', async () => {
      const hook = await begin({ ...alone, waitingWayIn, mayAskForWayIn: false }, [
        { method: 'POST', path: PATH, reply: done },
        { method: 'DELETE', path: PATH, reply: done },
      ]);
      act(() => {
        dataOf(hook.result.current).reauth.lost?.onPasskey?.();
      });
      await waitFor(() => {
        expect(dataOf(hook.result.current).ways.waiting).toMatchObject({
          kind: 'passkey',
          startsAt: waitingWayIn.startsAt,
        });
      });
      expect(requestsTo('POST', PATH).map(({ body }) => body)).toEqual([
        { challenge: CHALLENGE.challenge, credential: MADE.credential, givesSecret: true },
      ]);
      await waitFor(() => {
        expect(dataOf(hook.result.current).reauth.open).toBe(false);
      });
      // What the sign-in was opened for is not done.
      expect(dataOf(hook.result.current).addEmail.stage).toBe('closed');
      expect(dataOf(hook.result.current).reauth.onLost).toBeNull();
      act(() => {
        dataOf(hook.result.current).ways.waiting?.onCancel();
      });
      await waitFor(() => {
        expect(requestsTo('DELETE', PATH)).toHaveLength(1);
      });
    });

    it('asks with an address and its code', async () => {
      const hook = await begin({ ...alone, waitingWayIn: { ...waitingWayIn, kind: 'email' } }, [
        { method: 'POST', path: '/v1/auth/email/start', reply: json(200, START) },
        { method: 'POST', path: PATH, reply: done },
      ]);
      act(() => {
        dataOf(hook.result.current).reauth.lost?.onEmail?.();
      });
      act(() => {
        dataOf(hook.result.current).reauth.lost?.email.onSubmit(NEW_EMAIL);
      });
      await waitFor(() => {
        expect(dataOf(hook.result.current).reauth.lost?.stage).toBe('code');
      });
      act(() => {
        dataOf(hook.result.current).reauth.lost?.code?.onSubmit('123456');
      });
      await waitFor(() => {
        expect(dataOf(hook.result.current).ways.waiting?.kind).toBe('email');
      });
      expect(requestsTo('POST', PATH).map(({ body }) => body)).toEqual([
        { pendingToken: START.pendingToken, code: '123456' },
      ]);
      expect(requestsTo('POST', '/v1/auth/email/verify')).toEqual([]);
    });

    it('stays open with the reason where it was refused or the window closed', async () => {
      const hook = await begin(alone, [
        { method: 'POST', path: PATH, reply: apiError(503, 'unavailable') },
      ]);
      act(() => {
        dataOf(hook.result.current).reauth.lost?.onPasskey?.();
      });
      await waitFor(() => {
        expect(dataOf(hook.result.current).reauth.lost?.notice?.code).toBe('unavailable');
      });
      passkeyFake.scriptMade({ kind: 'closed' });
      act(() => {
        dataOf(hook.result.current).reauth.lost?.onPasskey?.();
      });
      await waitFor(() => {
        expect(dataOf(hook.result.current).reauth.lost).toMatchObject({
          busy: false,
          notice: null,
        });
      });
      expect(dataOf(hook.result.current).reauth.open).toBe(true);
      expect(requestsTo('POST', PATH)).toHaveLength(1);
    });
  });
});
