import { resolveNotificationSettings } from '@citizenrun/shared';
import type { Me, NotificationSettings } from '@citizenrun/shared';
import { getMe } from '@citizenrun/shared/api';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { meQueryKey, readMeFromCache, writeMeToCache } from '@/features/system';
import { resetNavigationState } from '@/lib/navigation';
import { resetPushRegistration } from '@/lib/push-registration';
import { resetSessionPresence } from '@/lib/session-state';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import type { ViewState } from '@/lib/view-state';
import { push } from '@/platform/push';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, RecordedRequest, StubReply, StubRoute } from '@/test/api-stub';
import { linksFake } from '@/test/platform/links';
import { pushFake } from '@/test/platform/push';
import { queryClientFake } from '@/test/platform/query-client';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock } from '@/test/router-mock';

import type { SettingsNotificationsViewModel } from './settings-notifications.types';
import { useSettingsNotificationsViewModel } from './use-settings-notifications-view-model';

type SettingsNotificationsData = Extract<
  SettingsNotificationsViewModel,
  { status: 'ready' }
>['data'];

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));
vi.mock('expo-splash-screen', () => ({ hideAsync: () => Promise.resolve() }));
// The system feature's index loads its screens: the web builds of these two libraries, as its own
// tests use.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a view-model test loads no asset');
  },
}));

const SETTINGS = '/v1/me/notification-settings';
const PUSH_TOKENS = '/v1/me/push-tokens';
const DEFAULTS = resolveNotificationSettings({});

let stub: ApiStub;

function answer(routes: readonly StubRoute[]): void {
  stub.use(routes);
}

function answerSave(reply: StubReply | ((request: RecordedRequest) => StubReply)): void {
  answer([{ method: 'PATCH', path: SETTINGS, reply }]);
}

function requestsTo(method: string, path: string): RecordedRequest[] {
  return stub.requests.filter((request) => request.method === method && request.path === path);
}

function dataOf<D>(view: ViewState<D>): D {
  if (view.status !== 'ready') throw new Error(`expected ready, got ${view.status}`);
  return view.data;
}

/** The settings with the given pushes switched. */
function withPush(types: readonly string[], push: boolean): NotificationSettings {
  return {
    ...DEFAULTS,
    items: DEFAULTS.items.map((item) => (types.includes(item.type) ? { ...item, push } : item)),
  };
}

async function mount(me: Me = fixtureMe()) {
  writeMeToCache(queryClient.get(), me);
  const hook = renderHookWithClient(() => useSettingsNotificationsViewModel());
  await waitFor(() => {
    expect(hook.result.current.status).toBe('ready');
  });
  return hook;
}

type Hook = Awaited<ReturnType<typeof mount>>;

/** Calls the ready data's callbacks inside act. */
function press(hook: Hook, call: (data: SettingsNotificationsData) => void): void {
  act(() => {
    call(dataOf(hook.result.current));
  });
}

beforeEach(() => {
  // Denied: the device state registers nothing unless a test grants the permission.
  pushFake.scriptPermission('denied');
  stub = installApiStub([]);
  configureTestApiClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetPushRegistration();
  resetRouterMock();
  resetNavigationState();
  resetSessionPresence();
  queryClientFake.setOnline(true);
});

describe('useSettingsNotificationsViewModel', () => {
  it('reads the settings from Me', async () => {
    const hook = await mount();

    expect(dataOf(hook.result.current)).toMatchObject({
      settings: DEFAULTS,
      push: { supported: true, permission: 'denied', registered: false },
      emailStatus: 'ok',
      hasEmail: true,
      saving: null,
      errorCode: null,
      accountHref: '/settings/account',
    });
    expect(stub.requests).toEqual([]);
  });

  it("a row's push switch writes its types and updates Me", async () => {
    const answered = withPush(
      ['new_filing', 'public_declaration', 'claim_prompt', 'new_registration'],
      false,
    );
    answerSave(json(200, answered));
    const hook = await mount();

    press(hook, (data) => {
      data.onSetPush('offices', false);
    });

    await waitFor(() => {
      expect(dataOf(hook.result.current).saving).toBeNull();
    });
    expect(requestsTo('PATCH', SETTINGS).map((request) => request.body)).toEqual([
      {
        items: [
          { type: 'new_filing', push: false },
          { type: 'public_declaration', push: false },
          { type: 'claim_prompt', push: false },
          { type: 'new_registration', push: false },
        ],
      },
    ]);
    expect(readMeFromCache(hook.client)?.notificationSettings).toEqual(answered);
    expect(dataOf(hook.result.current).settings).toEqual(answered);
  });

  it('writes the answer into Me, not the request', async () => {
    // The server answers the resolved settings, which can differ from what was sent.
    const answered = withPush(['message'], false);
    answerSave(json(200, answered));
    const hook = await mount();

    press(hook, (data) => {
      data.onSetPush('followers', false);
    });

    await waitFor(() => {
      expect(readMeFromCache(hook.client)?.notificationSettings).toEqual(answered);
    });
  });

  it('busy while saving, one save at a time', async () => {
    answerSave({ kind: 'hang' });
    const hook = await mount();

    press(hook, (data) => {
      data.onSetPush('offices', false);
    });
    expect(dataOf(hook.result.current).saving).toBe('push:offices');

    press(hook, (data) => {
      data.onSetPush('followers', false);
      data.onSetEmail('account', false);
      data.onSetPreviews(false);
    });

    expect(requestsTo('PATCH', SETTINGS)).toHaveLength(1);
    expect(dataOf(hook.result.current).saving).toBe('push:offices');
  });

  it('a failed save keeps the old value and reports its code', async () => {
    let calls = 0;
    answerSave(() => {
      calls += 1;
      return calls === 1 ? apiError(500, 'internal') : { kind: 'hang' };
    });
    const hook = await mount();

    press(hook, (data) => {
      data.onSetPush('messages', false);
    });

    await waitFor(() => {
      expect(dataOf(hook.result.current).errorCode).toBe('internal');
    });
    expect(dataOf(hook.result.current).saving).toBeNull();
    expect(dataOf(hook.result.current).settings).toEqual(DEFAULTS);
    expect(readMeFromCache(hook.client)?.notificationSettings).toEqual(DEFAULTS);

    press(hook, (data) => {
      data.onSetPreviews(false);
    });
    expect(dataOf(hook.result.current)).toMatchObject({ errorCode: null, saving: 'previews' });
  });

  it('email needs an email', async () => {
    answerSave(json(200, DEFAULTS));
    const hook = await mount(fixtureMe({ email: null, signInMethods: ['apple'] }));
    expect(dataOf(hook.result.current).hasEmail).toBe(false);

    press(hook, (data) => {
      data.onSetEmail('deadline_reminder', true);
    });

    expect(stub.requests).toEqual([]);
    expect(dataOf(hook.result.current).saving).toBeNull();
  });

  it('turning an email off needs no email', async () => {
    answerSave(json(200, DEFAULTS));
    const hook = await mount(fixtureMe({ email: null, signInMethods: ['apple'] }));

    press(hook, (data) => {
      data.onSetEmail('deadline_changed', false);
    });

    await waitFor(() => {
      expect(dataOf(hook.result.current).saving).toBeNull();
    });
    expect(requestsTo('PATCH', SETTINGS).map((request) => request.body)).toEqual([
      { items: [{ type: 'deadline_changed', email: false }] },
    ]);
  });

  it('an email switch writes its one type, and a row without one sends nothing', async () => {
    answerSave(json(200, DEFAULTS));
    const hook = await mount();

    press(hook, (data) => {
      data.onSetEmail('followers', true);
    });
    expect(stub.requests).toEqual([]);

    press(hook, (data) => {
      data.onSetEmail('account', false);
    });
    expect(dataOf(hook.result.current).saving).toBe('email:account');
    await waitFor(() => {
      expect(dataOf(hook.result.current).saving).toBeNull();
    });
    expect(requestsTo('PATCH', SETTINGS).map((request) => request.body)).toEqual([
      { items: [{ type: 'account_notice', email: false }] },
    ]);
  });

  it('the server can still refuse email', async () => {
    answerSave(apiError(422, 'email_required'));
    const hook = await mount();

    press(hook, (data) => {
      data.onSetEmail('deadline_reminder', true);
    });

    await waitFor(() => {
      expect(dataOf(hook.result.current).errorCode).toBe('email_required');
    });
    expect(dataOf(hook.result.current).settings).toEqual(DEFAULTS);
  });

  it('previews', async () => {
    answerSave(json(200, { ...DEFAULTS, messagePreviews: false }));
    const hook = await mount();

    press(hook, (data) => {
      data.onSetPreviews(false);
    });
    expect(dataOf(hook.result.current).saving).toBe('previews');

    await waitFor(() => {
      expect(dataOf(hook.result.current).settings.messagePreviews).toBe(false);
    });
    expect(requestsTo('PATCH', SETTINGS).map((request) => request.body)).toEqual([
      { messagePreviews: false },
    ]);
  });

  it('this device registered', async () => {
    pushFake.scriptPermission('granted');
    answer([{ method: 'POST', path: PUSH_TOKENS, reply: { kind: 'empty', status: 204 } }]);
    const hook = await mount();

    await waitFor(() => {
      expect(dataOf(hook.result.current).push.registered).toBe(true);
    });
    expect(dataOf(hook.result.current).push).toEqual({
      supported: true,
      permission: 'granted',
      registered: true,
    });
    expect(requestsTo('POST', PUSH_TOKENS)).toHaveLength(1);
  });

  it("this device without the owner's push inputs", async () => {
    pushFake.scriptPermission('granted');
    pushFake.scriptRegister({ kind: 'failed', code: 'push.not_configured' });
    const hook = await mount();

    await waitFor(() => {
      expect(pushFake.calls).toContainEqual({ op: 'register' });
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(dataOf(hook.result.current).push).toEqual({
      supported: true,
      permission: 'granted',
      registered: false,
    });
    expect(requestsTo('POST', PUSH_TOKENS)).toEqual([]);
  });

  it('blocked opens the system settings', async () => {
    pushFake.scriptPermission('blocked');
    const hook = await mount();
    expect(dataOf(hook.result.current).push.permission).toBe('blocked');

    press(hook, (data) => {
      data.onOpenSettings();
    });
    press(hook, (data) => {
      data.onEnablePush();
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(linksFake.calls).toEqual([{ op: 'openAppSettings' }]);
    expect(pushFake.calls).not.toContainEqual({ op: 'requestPermission' });
  });

  it('enabling asks for the permission, then registers', async () => {
    pushFake.scriptPermission('undetermined');
    answer([{ method: 'POST', path: PUSH_TOKENS, reply: { kind: 'empty', status: 204 } }]);
    const hook = await mount();
    expect(dataOf(hook.result.current).push).toMatchObject({
      permission: 'undetermined',
      registered: false,
    });

    press(hook, (data) => {
      data.onEnablePush();
    });

    await waitFor(() => {
      expect(dataOf(hook.result.current).push).toEqual({
        supported: true,
        permission: 'granted',
        registered: true,
      });
    });
    expect(pushFake.calls).toContainEqual({ op: 'requestPermission' });
  });

  it('the web', async () => {
    pushFake.setSupported(false);
    const hook = await mount();

    expect(dataOf(hook.result.current).push).toEqual({
      supported: false,
      permission: 'unsupported',
      registered: false,
    });
  });

  it('loading until the permission is known', async () => {
    let release: (permission: 'denied') => void = () => undefined;
    vi.spyOn(push, 'getPermission').mockReturnValue(
      new Promise((resolve) => {
        release = resolve;
      }),
    );
    writeMeToCache(queryClient.get(), fixtureMe());
    const hook = renderHookWithClient(() => useSettingsNotificationsViewModel());
    expect(hook.result.current.status).toBe('loading');

    await act(async () => {
      release('denied');
      await Promise.resolve();
    });

    expect(dataOf(hook.result.current).push.permission).toBe('denied');
  });

  it('generic states', async () => {
    // No Me cached and the request refused: error.
    answer([{ method: 'GET', path: '/v1/me', reply: apiError(500, 'internal') }]);
    await queryClient
      .get()
      .query({ queryKey: meQueryKey(), queryFn: () => getMe() })
      .catch(() => undefined);
    const failed = renderHookWithClient(() => useSettingsNotificationsViewModel());
    await waitFor(() => {
      expect(failed.result.current).toMatchObject({ status: 'error', code: 'internal' });
    });
    failed.unmount();

    // No Me cached and no connection: offline.
    queryClient.get().clear();
    queryClientFake.setOnline(false);
    const offline = renderHookWithClient(() => useSettingsNotificationsViewModel());
    await waitFor(() => {
      expect(offline.result.current.status).toBe('offline');
    });
    offline.unmount();

    // Me cached and no connection: stale, and no switch writes.
    answerSave(json(200, DEFAULTS));
    writeMeToCache(queryClient.get(), fixtureMe());
    const stale = renderHookWithClient(() => useSettingsNotificationsViewModel());
    await waitFor(() => {
      expect(stale.result.current).toMatchObject({ status: 'ready', stale: true });
    });
    act(() => {
      dataOf(stale.result.current).onSetPush('followers', false);
      dataOf(stale.result.current).onSetPreviews(false);
    });
    expect(requestsTo('PATCH', SETTINGS)).toEqual([]);
    expect(dataOf(stale.result.current).saving).toBeNull();
  });
});
