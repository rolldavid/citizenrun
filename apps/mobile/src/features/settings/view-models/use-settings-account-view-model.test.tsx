import type { Me } from '@citizenrun/shared';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readMeFromCache, writeMeToCache } from '@/features/system';
import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { fixtureMe, fixtureSessionInfo } from '@/lib/view-models/__fixtures__/common';
import type { ViewState } from '@/lib/view-state';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';
import { MADE, passkeyFake } from '@/test/platform/passkey';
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

    expect(dataOf(hook.result.current).logoutAll).toEqual({ status: 'idle', errorCode: null });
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
    expect(requestsTo('POST', '/v1/auth/logout-all').map((request) => request.body)).toEqual([{}]);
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
    expect(dataOf(hook.result.current).ways.errorCode).toBeNull();
  });

  it.each([
    ['closed', null],
    ['here', 'passkey_here'],
    ['failed', 'generic'],
  ] as const)('adds nothing where the browser says %s', async (kind, errorCode) => {
    const me = person({ signInMethods: ['email'] });
    const hook = open(me, me, []);
    passkeyFake.scriptMade({ kind });
    act(() => {
      dataOf(hook.result.current).ways.onAddPasskey?.();
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).ways.change).toBeNull();
    });
    expect(dataOf(hook.result.current).ways.errorCode).toBe(errorCode);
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

    it('sends the same code again after the touch, where the time ran out meanwhile', async () => {
      const hook = await start(LATE, [apiError(403, 'recent_sign_in_required')]);
      await toCode(hook);
      submitCode(hook);
      await waitFor(() => {
        expect(dataOf(hook.result.current).reauth.open).toBe(true);
      });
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

  it('takes a passkey off after the touch of one', async () => {
    const before = person({ signInMethods: ['email'], passkeyCount: 1 });
    const hook = open(before, { ...before, passkeyCount: 0 }, [
      { method: 'POST', path: '/v1/auth/passkey/prove', reply: done },
      { method: 'DELETE', path: `/v1/me/passkeys/${PASSKEY.id}`, reply: done },
    ]);
    await waitFor(() => {
      expect(dataOf(hook.result.current).ways.passkeys).toHaveLength(1);
    });
    act(() => {
      dataOf(hook.result.current).ways.passkeys[0]?.onRemove?.();
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).ways.passkeys).toEqual([]);
    });
    expect(asked().slice(1, 4)).toEqual([
      'POST /v1/auth/passkey/challenge',
      'POST /v1/auth/passkey/prove',
      `DELETE /v1/me/passkeys/${PASSKEY.id}`,
    ]);
    expect(passkeyFake.calls).toMatchObject([{ op: 'touch', passkeys: [PASSKEY.id] }]);
  });

  it('takes nothing off where the window is closed', async () => {
    const me = person({ signInMethods: ['email'], passkeyCount: 1 });
    const hook = open(me, me, []);
    passkeyFake.scriptTouches({ kind: 'closed' });
    await waitFor(() => {
      expect(dataOf(hook.result.current).ways.passkeys).toHaveLength(1);
    });
    act(() => {
      dataOf(hook.result.current).ways.passkeys[0]?.onRemove?.();
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).ways.change).toBeNull();
    });
    expect(dataOf(hook.result.current).ways.errorCode).toBeNull();
    expect(asked().filter((request) => !request.endsWith('/challenge'))).toEqual([
      'GET /v1/me/passkeys',
    ]);
  });

  it('takes the address off, and says why where the server does not', async () => {
    const before = person({ signInMethods: ['email'], passkeyCount: 1 });
    const hook = open(before, { ...before, email: null, signInMethods: [] }, [
      { method: 'DELETE', path: '/v1/me/sign-in-methods/email', reply: done },
    ]);
    await waitFor(() => {
      expect(hook.result.current.status).toBe('ready');
    });
    act(() => {
      dataOf(hook.result.current).ways.onRemoveEmail?.();
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).me.email).toBeNull();
    });
    // What is left cannot be taken off.
    expect(dataOf(hook.result.current).ways.onRemoveEmail).toBeNull();
    expect(dataOf(hook.result.current).ways.passkeys[0]?.onRemove).toBeNull();
  });

  it('says why the server refused', async () => {
    const me = person({ signInMethods: ['email'], passkeyCount: 1 });
    const hook = open(me, me, [
      {
        method: 'DELETE',
        path: '/v1/me/sign-in-methods/email',
        reply: apiError(409, 'last_sign_in_method'),
      },
    ]);
    await waitFor(() => {
      expect(hook.result.current.status).toBe('ready');
    });
    act(() => {
      dataOf(hook.result.current).ways.onRemoveEmail?.();
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).ways.errorCode).toBe('last_sign_in_method');
    });
  });
});
