import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import type * as NativeIndex from './index.native';
import type * as WebIndex from './index.web';
import type { Push, PushChannelId } from './types';

type ExpoPermission = {
  status: 'granted' | 'denied' | 'undetermined';
  canAskAgain: boolean;
  granted: boolean;
  expires: 'never';
  ios?: { status: number };
};
type Response = {
  actionIdentifier: string;
  notification: { request: { identifier: string; content: { data?: Record<string, unknown> } } };
};
type Behavior = {
  shouldShowBanner: boolean;
  shouldShowList: boolean;
  shouldPlaySound: boolean;
  shouldSetBadge: boolean;
};
type Handler = {
  handleNotification: (n: {
    request: { content: { data?: Record<string, unknown> } };
  }) => Promise<Behavior>;
};

const DEFAULT_ACTION = 'expo.modules.notifications.actions.DEFAULT';

const lib = vi.hoisted(() => ({
  DEFAULT_ACTION_IDENTIFIER: 'expo.modules.notifications.actions.DEFAULT',
  AndroidImportance: { DEFAULT: 5, HIGH: 6 },
  IosAuthorizationStatus: {
    NOT_DETERMINED: 0,
    DENIED: 1,
    AUTHORIZED: 2,
    PROVISIONAL: 3,
    EPHEMERAL: 4,
  },
  setNotificationHandler: vi.fn<(handler: unknown) => void>(),
  setNotificationChannelAsync: vi.fn<(id: string, channel: unknown) => Promise<unknown>>(),
  addNotificationResponseReceivedListener: vi.fn<(listener: (r: unknown) => void) => unknown>(),
  getPermissionsAsync: vi.fn<() => Promise<unknown>>(),
  requestPermissionsAsync: vi.fn<(options: unknown) => Promise<unknown>>(),
  getExpoPushTokenAsync: vi.fn<(options: unknown) => Promise<unknown>>(),
  getLastNotificationResponse: vi.fn<() => unknown>(),
  dismissAllNotificationsAsync: vi.fn<() => Promise<void>>(),
}));
const localization = vi.hoisted(() => ({ getCalendars: vi.fn<() => unknown[]>() }));
const constants = vi.hoisted(() => ({
  expoConfig: null as { extra?: Record<string, unknown> } | null,
}));
const rn = vi.hoisted(() => ({ Platform: { OS: 'ios' } }));

vi.mock('expo-notifications', () => lib);
vi.mock('expo-localization', () => localization);
vi.mock('expo-constants', () => ({ default: constants }));
vi.mock('react-native', () => rn);

const NAMES: Readonly<Record<PushChannelId, string>> = {
  social: 'S',
  messages: 'M',
  civic: 'C',
  deadlines: 'D',
  account: 'A',
};
const NID = '0b6f2a52-7c1d-4e8a-9f3b-2d4c6e8a1b3c';
const TAP_DATA = { url: '/office/county-treasurer', nid: NID, t: 'deadline_changed' };
const CONSOLE_METHODS = ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const;

function permission(
  status: ExpoPermission['status'],
  extra: Partial<ExpoPermission> = {},
): ExpoPermission {
  return { status, canAskAgain: true, granted: status === 'granted', expires: 'never', ...extra };
}

function response(
  identifier: string,
  data: Record<string, unknown>,
  action = DEFAULT_ACTION,
): Response {
  return { actionIdentifier: action, notification: { request: { identifier, content: { data } } } };
}

function withProjectId(): void {
  constants.expoConfig = { extra: { eas: { projectId: 'fixture-project' } } };
}

function capturedHandler(): Handler {
  const handler = lib.setNotificationHandler.mock.calls.at(-1)?.[0];
  if (handler === undefined) throw new Error('no handler set');
  return handler as Handler;
}

function deliver(r: Response): void {
  const listener = lib.addNotificationResponseReceivedListener.mock.calls.at(-1)?.[0];
  if (listener === undefined) throw new Error('no listener added');
  listener(r);
}

let push: Push;
let consoleSpies: MockInstance[] = [];

beforeEach(async () => {
  rn.Platform.OS = 'ios';
  constants.expoConfig = null;
  for (const fn of Object.values(lib)) {
    if (typeof fn === 'function') fn.mockReset();
  }
  lib.setNotificationChannelAsync.mockResolvedValue(null);
  lib.addNotificationResponseReceivedListener.mockReturnValue({ remove: () => undefined });
  lib.getPermissionsAsync.mockResolvedValue(permission('granted'));
  lib.requestPermissionsAsync.mockResolvedValue(permission('granted'));
  lib.getExpoPushTokenAsync.mockResolvedValue({ type: 'expo', data: 'ExponentPushToken[abc]' });
  lib.getLastNotificationResponse.mockReturnValue(null);
  localization.getCalendars.mockReset().mockReturnValue([{ timeZone: 'Europe/Lisbon' }]);
  consoleSpies = CONSOLE_METHODS.map((method) =>
    vi.spyOn(console, method).mockImplementation(() => undefined),
  );
  vi.resetModules();
  push = (await vi.importActual<typeof NativeIndex>('./index.native')).push;
});

afterEach(() => {
  // The module logs nothing, whatever the outcome.
  for (const spy of consoleSpies) {
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  }
  vi.unstubAllGlobals();
});

describe('push on phones: initialize', () => {
  it('is supported', () => {
    expect(push.supported).toBe(true);
  });

  it('the handler shows a foreground notification without a badge', async () => {
    await push.initialize(NAMES);
    await expect(
      capturedHandler().handleNotification({ request: { content: { data: TAP_DATA } } }),
    ).resolves.toEqual({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    });
    await expect(
      capturedHandler().handleNotification({ request: { content: {} } }),
    ).resolves.toMatchObject({ shouldShowBanner: true, shouldSetBadge: false });
  });

  it('five channels before any permission request', async () => {
    rn.Platform.OS = 'android';
    await push.initialize({ social: 'S', messages: 'M', civic: 'C', deadlines: 'D', account: 'A' });
    expect(lib.setNotificationChannelAsync.mock.calls).toEqual([
      ['social', { name: 'S', importance: lib.AndroidImportance.DEFAULT }],
      ['messages', { name: 'M', importance: lib.AndroidImportance.HIGH }],
      ['civic', { name: 'C', importance: lib.AndroidImportance.DEFAULT }],
      ['deadlines', { name: 'D', importance: lib.AndroidImportance.HIGH }],
      ['account', { name: 'A', importance: lib.AndroidImportance.DEFAULT }],
    ]);
    expect(lib.setNotificationChannelAsync.mock.calls.map(([id]) => id)).not.toContain('admin');
    expect(lib.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(lib.getPermissionsAsync).not.toHaveBeenCalled();
  });

  it('iOS makes no channels', async () => {
    await push.initialize(NAMES);
    expect(lib.setNotificationChannelAsync).not.toHaveBeenCalled();
    expect(lib.setNotificationHandler).toHaveBeenCalledTimes(1);
    expect(lib.addNotificationResponseReceivedListener).toHaveBeenCalledTimes(1);
  });

  it('initialize runs once', async () => {
    rn.Platform.OS = 'android';
    const first = push.initialize(NAMES);
    const second = push.initialize({ ...NAMES, social: 'Other' });
    expect(second).toBe(first);
    await second;
    await push.initialize({ ...NAMES, civic: 'Other' });
    expect(lib.setNotificationHandler).toHaveBeenCalledTimes(1);
    expect(lib.setNotificationChannelAsync).toHaveBeenCalledTimes(5);
    expect(lib.setNotificationChannelAsync.mock.calls.map(([, c]) => c)).not.toContainEqual(
      expect.objectContaining({ name: 'Other' }),
    );
    expect(lib.addNotificationResponseReceivedListener).toHaveBeenCalledTimes(1);
  });

  it('a failing channel does not stop the others', async () => {
    rn.Platform.OS = 'android';
    lib.setNotificationChannelAsync.mockImplementation((id) =>
      id === 'civic' ? Promise.reject(new Error('fixture')) : Promise.resolve(null),
    );
    await expect(push.initialize(NAMES)).resolves.toBeUndefined();
    expect(lib.setNotificationChannelAsync.mock.calls.map(([id]) => id)).toEqual([
      'social',
      'messages',
      'civic',
      'deadlines',
      'account',
    ]);
    expect(lib.addNotificationResponseReceivedListener).toHaveBeenCalledTimes(1);
  });

  it('initialize never rejects', async () => {
    lib.setNotificationHandler.mockImplementation(() => {
      throw new Error('fixture');
    });
    await expect(push.initialize(NAMES)).resolves.toBeUndefined();
  });
});

describe('push on phones: the open-thread filter', () => {
  const MESSAGE_DATA = { url: '/messages/c1', nid: null, t: 'message' };
  const SHOWN: Behavior = {
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  };
  const HIDDEN: Behavior = {
    shouldShowBanner: false,
    shouldShowList: false,
    shouldPlaySound: false,
    shouldSetBadge: false,
  };

  it('the handler hides a notification the filter refuses', async () => {
    push.setForegroundFilter(() => false);
    await push.initialize(NAMES);
    await expect(
      capturedHandler().handleNotification({ request: { content: { data: MESSAGE_DATA } } }),
    ).resolves.toEqual(HIDDEN);
  });

  it('the handler shows a notification the filter accepts', async () => {
    push.setForegroundFilter(() => true);
    await push.initialize(NAMES);
    await expect(
      capturedHandler().handleNotification({ request: { content: { data: MESSAGE_DATA } } }),
    ).resolves.toEqual(SHOWN);
  });

  it("the filter receives the notification's data, and an empty object when data is null", async () => {
    const received: unknown[] = [];
    push.setForegroundFilter((data) => {
      received.push(data);
      return true;
    });
    await push.initialize(NAMES);
    const handler = capturedHandler();
    await handler.handleNotification({ request: { content: { data: MESSAGE_DATA } } });
    // the library's type says data is a record; a payload without data arrives as null
    const noData = { request: { content: { data: null } } } as unknown as Parameters<
      Handler['handleNotification']
    >[0];
    await handler.handleNotification(noData);
    await handler.handleNotification({ request: { content: {} } });
    expect(received).toEqual([MESSAGE_DATA, {}, {}]);
  });

  it('a filter set after initialize applies to the next notification', async () => {
    await push.initialize(NAMES);
    const handler = capturedHandler();
    const notification = { request: { content: { data: MESSAGE_DATA } } };
    await expect(handler.handleNotification(notification)).resolves.toEqual(SHOWN);
    push.setForegroundFilter((data) => data['url'] !== '/messages/c1');
    await expect(handler.handleNotification(notification)).resolves.toEqual(HIDDEN);
    await expect(
      handler.handleNotification({ request: { content: { data: TAP_DATA } } }),
    ).resolves.toEqual(SHOWN);
    push.setForegroundFilter(() => true);
    await expect(handler.handleNotification(notification)).resolves.toEqual(SHOWN);
    expect(lib.setNotificationHandler).toHaveBeenCalledTimes(1);
  });

  it('a filter that throws shows the notification', async () => {
    push.setForegroundFilter(() => {
      throw new Error('fixture filter failure');
    });
    await push.initialize(NAMES);
    await expect(
      capturedHandler().handleNotification({ request: { content: { data: MESSAGE_DATA } } }),
    ).resolves.toEqual(SHOWN);
  });

  it('every notification shows before a filter is set', async () => {
    await push.initialize(NAMES);
    const handler = capturedHandler();
    for (const data of [MESSAGE_DATA, TAP_DATA, {}]) {
      await expect(handler.handleNotification({ request: { content: { data } } })).resolves.toEqual(
        SHOWN,
      );
    }
  });

  it("the web's setForegroundFilter does nothing", async () => {
    vi.resetModules();
    const web = (await vi.importActual<typeof WebIndex>('./index.web')).push;
    const filter = vi.fn(() => false);
    expect(() => {
      web.setForegroundFilter(filter);
    }).not.toThrow();
    await web.initialize(NAMES);
    expect(filter).not.toHaveBeenCalled();
    expect(lib.setNotificationHandler).not.toHaveBeenCalled();
  });
});

describe('push: the notifications of a person who logged out', () => {
  it('leave the phone, and a phone that refuses is let be', async () => {
    lib.dismissAllNotificationsAsync.mockResolvedValueOnce(undefined);
    await push.clearDelivered();
    expect(lib.dismissAllNotificationsAsync).toHaveBeenCalledTimes(1);
    lib.dismissAllNotificationsAsync.mockRejectedValueOnce(new Error('fixture failure'));
    await expect(push.clearDelivered()).resolves.toBeUndefined();
  });

  it('are none on the web', async () => {
    vi.resetModules();
    const web = (await vi.importActual<typeof WebIndex>('./index.web')).push;
    await web.clearDelivered();
    expect(lib.dismissAllNotificationsAsync).not.toHaveBeenCalled();
  });
});

describe('push on phones: register and permission', () => {
  it('register before initialize', async () => {
    withProjectId();
    await expect(push.register()).resolves.toEqual({
      kind: 'failed',
      code: 'push.not_initialized',
    });
    expect(lib.getExpoPushTokenAsync).not.toHaveBeenCalled();
  });

  it('register without permission', async () => {
    withProjectId();
    await push.initialize(NAMES);
    lib.getPermissionsAsync.mockResolvedValue(permission('denied', { canAskAgain: false }));
    await expect(push.register()).resolves.toEqual({ kind: 'denied', state: 'blocked' });
    lib.getPermissionsAsync.mockResolvedValue(permission('undetermined'));
    await expect(push.register()).resolves.toEqual({ kind: 'denied', state: 'undetermined' });
    expect(lib.getExpoPushTokenAsync).not.toHaveBeenCalled();
    expect(lib.requestPermissionsAsync).not.toHaveBeenCalled();
  });

  it('register without a project id', async () => {
    await push.initialize(NAMES);
    await expect(push.register()).resolves.toEqual({ kind: 'failed', code: 'push.not_configured' });
    constants.expoConfig = { extra: { eas: { projectId: '' } } };
    await expect(push.register()).resolves.toEqual({ kind: 'failed', code: 'push.not_configured' });
    constants.expoConfig = { extra: {} };
    await expect(push.register()).resolves.toEqual({ kind: 'failed', code: 'push.not_configured' });
    expect(lib.getExpoPushTokenAsync).not.toHaveBeenCalled();
  });

  it('register with a malformed token', async () => {
    withProjectId();
    await push.initialize(NAMES);
    lib.getExpoPushTokenAsync.mockResolvedValue({ type: 'expo', data: 'not-a-token' });
    await expect(push.register()).resolves.toEqual({ kind: 'failed', code: 'push.token_failed' });
    lib.getExpoPushTokenAsync.mockResolvedValue({
      type: 'expo',
      data: `ExponentPushToken[${'a'.repeat(240)}]`,
    });
    await expect(push.register()).resolves.toEqual({ kind: 'failed', code: 'push.token_failed' });
  });

  it('register when the token call throws', async () => {
    withProjectId();
    await push.initialize(NAMES);
    lib.getExpoPushTokenAsync.mockRejectedValue(new Error('fixture'));
    await expect(push.register()).resolves.toEqual({ kind: 'failed', code: 'push.token_failed' });
  });

  it('register answers the token and the zone', async () => {
    withProjectId();
    await push.initialize(NAMES);
    await expect(push.register()).resolves.toEqual({
      kind: 'registered',
      token: 'ExponentPushToken[abc]',
      timezone: 'Europe/Lisbon',
    });
    expect(lib.getExpoPushTokenAsync).toHaveBeenCalledWith({ projectId: 'fixture-project' });
    expect(lib.requestPermissionsAsync).not.toHaveBeenCalled();
  });

  it('a provisional grant counts', async () => {
    lib.getPermissionsAsync.mockResolvedValue(
      permission('denied', { ios: { status: lib.IosAuthorizationStatus.PROVISIONAL } }),
    );
    await expect(push.getPermission()).resolves.toBe('granted');
  });

  it('a thrown permission read answers undetermined', async () => {
    lib.getPermissionsAsync.mockRejectedValue(new Error('fixture'));
    await expect(push.getPermission()).resolves.toBe('undetermined');
  });

  it('requestPermission asks without a badge and maps the answer', async () => {
    lib.requestPermissionsAsync.mockResolvedValue(permission('denied'));
    await expect(push.requestPermission()).resolves.toBe('denied');
    expect(lib.requestPermissionsAsync).toHaveBeenCalledWith({
      ios: { allowAlert: true, allowBadge: false, allowSound: true },
    });
    lib.requestPermissionsAsync.mockRejectedValue(new Error('fixture'));
    lib.getPermissionsAsync.mockResolvedValue(permission('denied', { canAskAgain: false }));
    await expect(push.requestPermission()).resolves.toBe('blocked');
  });

  it('the time zone falls back in order', () => {
    const intlZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    localization.getCalendars.mockReturnValue([{ timeZone: null }]);
    expect(push.deviceTimezone()).toBe(intlZone);
    localization.getCalendars.mockReturnValue([{ timeZone: 'Not/AZone' }]);
    expect(push.deviceTimezone()).toBe(intlZone);
    localization.getCalendars.mockReturnValue([]);
    expect(push.deviceTimezone()).toBe(intlZone);
    localization.getCalendars.mockReturnValue([{ timeZone: 'Not/AZone' }]);
    vi.stubGlobal('Intl', {
      DateTimeFormat: () => {
        throw new Error('fixture');
      },
    });
    expect(push.deviceTimezone()).toBe('America/New_York');
  });

  it('getToken', async () => {
    withProjectId();
    await expect(push.getToken()).resolves.toBe('ExponentPushToken[abc]');
    lib.getExpoPushTokenAsync.mockResolvedValue({ type: 'expo', data: 'not-a-token' });
    await expect(push.getToken()).resolves.toBeNull();
    lib.getExpoPushTokenAsync.mockRejectedValue(new Error('fixture'));
    await expect(push.getToken()).resolves.toBeNull();
    lib.getExpoPushTokenAsync.mockResolvedValue({ type: 'expo', data: 'ExponentPushToken[abc]' });
    lib.getPermissionsAsync.mockResolvedValue(permission('denied'));
    await expect(push.getToken()).resolves.toBeNull();
    lib.getPermissionsAsync.mockResolvedValue(permission('granted'));
    constants.expoConfig = null;
    await expect(push.getToken()).resolves.toBeNull();
  });
});

describe('push on phones: taps', () => {
  it('a tap delivers validated data', async () => {
    await push.initialize(NAMES);
    const listener = vi.fn();
    push.onOpen(listener);
    deliver(response('r1', TAP_DATA));
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith(TAP_DATA);
  });

  it('unsafe tap data is dropped', async () => {
    await push.initialize(NAMES);
    const listener = vi.fn();
    push.onOpen(listener);
    deliver(response('r1', { url: '//evil.test', nid: null, t: 'like' }));
    deliver(response('r2', { url: '/x', nid: 'nope', t: 'like' }));
    expect(listener).not.toHaveBeenCalled();
  });

  it('a non-default action is ignored', async () => {
    await push.initialize(NAMES);
    const listener = vi.fn();
    push.onOpen(listener);
    deliver(response('r1', TAP_DATA, 'dismiss'));
    expect(listener).not.toHaveBeenCalled();
  });

  it('a throwing listener does not stop the others', async () => {
    await push.initialize(NAMES);
    const second = vi.fn();
    push.onOpen(() => {
      throw new Error('fixture');
    });
    push.onOpen(second);
    deliver(response('r1', TAP_DATA));
    expect(second).toHaveBeenCalledWith(TAP_DATA);
  });

  it('the launch tap answers once', async () => {
    lib.getLastNotificationResponse.mockReturnValue(response('r1', TAP_DATA));
    await expect(push.takeLaunchData()).resolves.toEqual(TAP_DATA);
    await expect(push.takeLaunchData()).resolves.toBeNull();
    expect(lib.getLastNotificationResponse).toHaveBeenCalledTimes(1);
  });

  it('the launch tap is validated and ignores other actions', async () => {
    lib.getLastNotificationResponse.mockReturnValue(
      response('r1', { url: '//evil.test', nid: null, t: 'like' }),
    );
    await expect(push.takeLaunchData()).resolves.toBeNull();

    vi.resetModules();
    const fresh = (await vi.importActual<typeof NativeIndex>('./index.native')).push;
    lib.getLastNotificationResponse.mockReturnValue(response('r2', TAP_DATA, 'dismiss'));
    await expect(fresh.takeLaunchData()).resolves.toBeNull();

    vi.resetModules();
    const third = (await vi.importActual<typeof NativeIndex>('./index.native')).push;
    lib.getLastNotificationResponse.mockImplementation(() => {
      throw new Error('fixture');
    });
    await expect(third.takeLaunchData()).resolves.toBeNull();
  });

  it('the launch tap is not delivered twice', async () => {
    // The listener first, then the last-response reader.
    await push.initialize(NAMES);
    const listener = vi.fn();
    push.onOpen(listener);
    const r1 = response('r1', TAP_DATA);
    deliver(r1);
    lib.getLastNotificationResponse.mockReturnValue(r1);
    await expect(push.takeLaunchData()).resolves.toBeNull();
    expect(listener).toHaveBeenCalledTimes(1);

    // The reader first, then the listener.
    vi.resetModules();
    lib.addNotificationResponseReceivedListener.mockClear();
    const fresh = (await vi.importActual<typeof NativeIndex>('./index.native')).push;
    await fresh.initialize(NAMES);
    const later = vi.fn();
    fresh.onOpen(later);
    await expect(fresh.takeLaunchData()).resolves.toEqual(TAP_DATA);
    deliver(r1);
    expect(later).not.toHaveBeenCalled();
  });

  it('unsubscribe', async () => {
    await push.initialize(NAMES);
    const l = vi.fn();
    const off = push.onOpen(l);
    off();
    expect(() => {
      off();
    }).not.toThrow();
    deliver(response('r1', TAP_DATA));
    expect(l).not.toHaveBeenCalled();
  });

  it('nothing is logged', async () => {
    rn.Platform.OS = 'android';
    withProjectId();
    lib.setNotificationChannelAsync.mockRejectedValue(new Error('fixture'));
    lib.getExpoPushTokenAsync.mockRejectedValue(new Error('fixture'));
    lib.requestPermissionsAsync.mockRejectedValue(new Error('fixture'));
    lib.getLastNotificationResponse.mockImplementation(() => {
      throw new Error('fixture');
    });
    await push.initialize(NAMES);
    push.onOpen(() => {
      throw new Error('fixture');
    });
    deliver(response('r1', TAP_DATA));
    deliver(response('r2', { url: '//evil.test', nid: null, t: 'like' }));
    await push.register();
    await push.getToken();
    await push.requestPermission();
    await push.takeLaunchData();
    push.deviceTimezone();
    for (const spy of consoleSpies) {
      expect(spy).not.toHaveBeenCalled();
    }
  });
});
