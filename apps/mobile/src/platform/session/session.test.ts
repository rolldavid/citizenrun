import * as shared from '@citizenrun/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import { auth } from '@/platform/auth';
import { pdf } from '@/platform/pdf';
import { push } from '@/platform/push';
import { queryClient } from '@/platform/query-client';
import { restoreKey } from '@/platform/restore-key';
import { PlatformNotReadyError } from '@/platform/shared';
import { storage } from '@/platform/storage';
import { authFake } from '@/test/platform/auth';
import { pdfFake } from '@/test/platform/pdf';
import { queryClientFake } from '@/test/platform/query-client';
import { restoreKeyFake } from '@/test/platform/restore-key';
import { storageFake } from '@/test/platform/storage';

import { phoneClientInfo, resolvePhoneApiOrigin, webClientInfo } from './origin';
import type * as NativeIndex from './index.native';
import type * as WebIndex from './index.web';
import type { Session } from './types';

type FixtureConfig = {
  version?: string;
  hostUri?: string;
  extra?: Record<string, unknown>;
};

const constants = vi.hoisted(() => {
  const state: { expoConfig: FixtureConfig | null } = { expoConfig: null };
  return state;
});
const rn = vi.hoisted(() => {
  const Platform: { OS: string } = { OS: 'ios' };
  return { Platform };
});

// expo-secure-store as an in-memory map. Every call records its options; a count of failures makes the next
// calls of one kind throw.
type StoreOptions = { keychainAccessible?: number };
const secure = vi.hoisted(() => {
  const AFTER_FIRST_UNLOCK = 7; // a fixture value: the real constant comes from the native module
  const values = new Map<string, string>();
  const failures = { get: 0, set: 0, delete: 0 };
  function fail(kind: 'get' | 'set' | 'delete'): void {
    if (failures[kind] > 0) {
      failures[kind] -= 1;
      throw new Error('fixture keychain failure');
    }
  }
  return {
    AFTER_FIRST_UNLOCK,
    values,
    failures,
    getItemAsync: vi.fn((key: string, _options?: StoreOptions): Promise<string | null> => {
      fail('get');
      return Promise.resolve(values.get(key) ?? null);
    }),
    setItemAsync: vi.fn((key: string, value: string, _options?: StoreOptions): Promise<void> => {
      fail('set');
      values.set(key, value);
      return Promise.resolve();
    }),
    deleteItemAsync: vi.fn((key: string, _options?: StoreOptions): Promise<void> => {
      fail('delete');
      values.delete(key);
      return Promise.resolve();
    }),
  };
});

// expo-file-system's File over an in-memory set of names in the document directory.
const fs = vi.hoisted(() => ({ files: new Set<string>(), created: [] as string[] }));

vi.mock('expo-constants', () => ({ default: constants }));
vi.mock('react-native', () => rn);
vi.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK: secure.AFTER_FIRST_UNLOCK,
  getItemAsync: secure.getItemAsync,
  setItemAsync: secure.setItemAsync,
  deleteItemAsync: secure.deleteItemAsync,
}));
vi.mock('expo-file-system', () => {
  class File {
    private readonly name: string;
    constructor(_directory: unknown, name: string) {
      this.name = name;
    }
    get exists(): boolean {
      return fs.files.has(this.name);
    }
    create(): void {
      fs.created.push(this.name);
      fs.files.add(this.name);
    }
    delete(): void {
      fs.files.delete(this.name);
    }
  }
  return { File, Paths: { document: { uri: 'fixture-document-directory' } } };
});
// The private chats of a phone whose app has the encryption; null as in an app without it.
type Chats = { accounts: () => Promise<string[]>; forget: (person: string) => Promise<boolean> };
const phoneChats = vi.hoisted(() => ({ onPhone: null as Chats | null }));
vi.mock('@/platform/private-core/on-phone', () => phoneChats);
// The web file's configured socket origin, settable per case; null unless a case sets it.
const envState = vi.hoisted(() => ({ wsOrigin: null as string | null }));
vi.mock('@/lib/env', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    get wsOrigin() {
      return envState.wsOrigin;
    },
  };
});
vi.mock('@citizenrun/shared', async (importOriginal) => {
  const actual = await importOriginal<typeof shared>();
  return {
    ...actual,
    configureApiClient: vi.fn(actual.configureApiClient),
    brandVariant: vi.fn(actual.brandVariant),
    siteOrigin: vi.fn(actual.siteOrigin),
  };
});

const DEV_HOST_URI = '192.168.1.20:8081';
const DEV_ORIGIN = 'http://192.168.1.20:8080';

type Loaded = { session: Session; api: typeof shared };

async function load(file: 'native' | 'web'): Promise<Loaded> {
  vi.resetModules();
  const session =
    file === 'native'
      ? (await vi.importActual<typeof NativeIndex>('./index.native')).session
      : (await vi.importActual<typeof WebIndex>('./index.web')).session;
  const api = await import('@citizenrun/shared');
  // the mocked package keeps its instance across resetModules; each load starts with no recorded call
  vi.mocked(api.configureApiClient).mockClear();
  return { session, api };
}

function thrown(call: () => unknown): unknown {
  try {
    call();
  } catch (error: unknown) {
    return error;
  }
  return null;
}

function callbacks(): { onUnauthorized: () => void; onUpgradeRequired: () => void } {
  return { onUnauthorized: vi.fn(), onUpgradeRequired: vi.fn() };
}

function respond(status: number): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response(null, { status }))),
  );
}

async function request(api: typeof shared, init: RequestInit = { method: 'GET' }): Promise<void> {
  try {
    await api.apiFetch('/v1/fixture', init);
  } catch {
    // an error answer throws ApiError; the callbacks are what these cases check
  }
}

function fetchInit(): RequestInit {
  const fetchMock = vi.mocked(globalThis.fetch);
  const init = fetchMock.mock.calls[0]?.[1];
  if (init === undefined) {
    throw new Error('fetch was not called with an init');
  }
  return init;
}

const TOKEN_KEY = 'session.token';
const MARKER = 'session-install-v1';
const STORE_OPTIONS = { keychainAccessible: secure.AFTER_FIRST_UNLOCK };
// 43 characters of the token alphabet; a fixture, never a real token
const TOKEN = 'fixtureToken-' + 'x'.repeat(30);
const NEXT_TOKEN = 'fixtureToken_' + 'y'.repeat(30);
const EXPIRES_AT = '2026-12-25T00:00:00.000Z';

const ENDED = 'session-ended-v1';
const CONSOLE_METHODS = ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const;
let consoleSpies: MockInstance[] = [];

beforeEach(() => {
  secure.values.clear();
  secure.failures.get = 0;
  secure.failures.set = 0;
  secure.failures.delete = 0;
  secure.getItemAsync.mockClear();
  secure.setItemAsync.mockClear();
  secure.deleteItemAsync.mockClear();
  fs.files = new Set([MARKER]);
  fs.created = [];
  consoleSpies = CONSOLE_METHODS.map((method) => vi.spyOn(console, method));
  rn.Platform.OS = 'ios';
  envState.wsOrigin = null;
  constants.expoConfig = {
    version: '1.4.0',
    hostUri: DEV_HOST_URI,
    extra: { variant: 'development', apiOrigin: null },
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
  // nothing is logged, in any case of this file
  const logged = consoleSpies.filter((spy) => spy.mock.calls.length > 0).length;
  vi.restoreAllMocks();
  expect(logged).toBe(0);
});

/** The configured mutator's getAuthorization, after configure on a freshly loaded file. */
function authorizationOf(loaded: Loaded): () => string | null {
  loaded.session.configure(callbacks());
  const options = vi.mocked(loaded.api.configureApiClient).mock.calls[0]?.[0];
  if (options === undefined) {
    throw new Error('configureApiClient was not called');
  }
  return options.getAuthorization;
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error: unknown) {
    return error;
  }
  return null;
}

function callOrder(spy: MockInstance): number {
  const order = spy.mock.invocationCallOrder[0];
  if (order === undefined) {
    throw new Error('the step was not called');
  }
  return order;
}

describe('session', () => {
  it('client header', async () => {
    expect(phoneClientInfo('ios', '1.4.0')).toEqual({
      platform: 'ios',
      appVersion: '1.4.0',
      header: 'ios/1.4.0',
    });
    expect(phoneClientInfo('android', '2.0.10')?.header).toBe('android/2.0.10');
    expect(webClientInfo('0.1.0')).toEqual({
      platform: 'web',
      appVersion: '0.1.0',
      header: 'web/0.1.0',
    });
    expect(webClientInfo(undefined)).toEqual({
      platform: 'web',
      appVersion: '0.0.0',
      header: 'web',
    });
    expect(phoneClientInfo('ios', '1.4')).toBeNull();
    expect(phoneClientInfo('ios', '12345.0.0')).toBeNull();

    const ios = await load('native');
    expect(ios.session.client).toEqual({
      platform: 'ios',
      appVersion: '1.4.0',
      header: 'ios/1.4.0',
    });

    rn.Platform.OS = 'android';
    constants.expoConfig = { version: '2.0.10' };
    const android = await load('native');
    expect(android.session.client.header).toBe('android/2.0.10');

    constants.expoConfig = { version: '0.1.0' };
    expect((await load('web')).session.client.header).toBe('web/0.1.0');
    constants.expoConfig = {};
    const bareWeb = (await load('web')).session.client;
    expect(bareWeb).toEqual({ platform: 'web', appVersion: '0.0.0', header: 'web' });

    for (const config of [{}, { version: '1.4' }, null]) {
      constants.expoConfig = config;
      const phone = await load('native');
      expect(thrown(() => phone.session.client)).toMatchObject({
        name: 'PlatformError',
        module: 'session',
        code: 'session.no_version',
      });
    }
  });

  it('api origin order', async () => {
    expect(
      resolvePhoneApiOrigin({
        extraApiOrigin: 'http://api.example.test:9000',
        variant: 'development',
        apiVariant: undefined,
        hostUri: DEV_HOST_URI,
      }),
    ).toBe('http://api.example.test:9000');

    const variants = {
      development: shared.brandVariant('development'),
      staging: shared.brandVariant('staging'),
      production: shared.brandVariant('production'),
    };
    vi.mocked(shared.brandVariant).mockImplementation((name) =>
      name === 'staging' ? { ...variants.staging, host: 'example.test' } : variants[name],
    );
    vi.mocked(shared.siteOrigin).mockImplementation(() => 'https://example.test');
    expect(
      resolvePhoneApiOrigin({
        extraApiOrigin: null,
        variant: 'staging',
        apiVariant: undefined,
        hostUri: DEV_HOST_URI,
      }),
    ).toBe('https://example.test');
    // A blank origin is none, and a build for another variant's API asks that variant's site.
    expect(
      resolvePhoneApiOrigin({
        extraApiOrigin: ' ',
        variant: 'production',
        apiVariant: 'staging',
        hostUri: DEV_HOST_URI,
      }),
    ).toBe('https://example.test');
    expect(shared.siteOrigin).toHaveBeenLastCalledWith('staging');
    expect(
      resolvePhoneApiOrigin({
        extraApiOrigin: '',
        variant: 'production',
        apiVariant: 'fixture',
        hostUri: DEV_HOST_URI,
      }),
    ).toBeNull();
    vi.mocked(shared.siteOrigin).mockRestore();

    // From here no variant has a host, whatever brand.json holds.
    vi.mocked(shared.brandVariant).mockImplementation((name) => ({
      ...variants[name],
      host: null,
      adminHost: null,
    }));

    expect(
      resolvePhoneApiOrigin({
        extraApiOrigin: null,
        variant: 'development',
        apiVariant: undefined,
        hostUri: DEV_HOST_URI,
      }),
    ).toBe(DEV_ORIGIN);
    expect(
      resolvePhoneApiOrigin({
        extraApiOrigin: undefined,
        variant: 'development',
        apiVariant: undefined,
        hostUri: 'exp://localhost:8081/--/x',
      }),
    ).toBe('http://localhost:8080');
    // the evaluated config can carry an unset value as {}
    expect(
      resolvePhoneApiOrigin({
        extraApiOrigin: {},
        variant: 'development',
        apiVariant: undefined,
        hostUri: DEV_HOST_URI,
      }),
    ).toBe(DEV_ORIGIN);
    expect(
      resolvePhoneApiOrigin({
        extraApiOrigin: '',
        variant: 'development',
        apiVariant: undefined,
        hostUri: DEV_HOST_URI,
      }),
    ).toBe(DEV_ORIGIN);
    expect(
      resolvePhoneApiOrigin({
        extraApiOrigin: null,
        variant: 'staging',
        apiVariant: undefined,
        hostUri: DEV_HOST_URI,
      }),
    ).toBeNull();
    expect(
      resolvePhoneApiOrigin({
        extraApiOrigin: null,
        variant: 'development',
        apiVariant: undefined,
        hostUri: 'exp://',
      }),
    ).toBeNull();
    expect(
      resolvePhoneApiOrigin({
        extraApiOrigin: null,
        variant: 'toString',
        apiVariant: undefined,
        hostUri: DEV_HOST_URI,
      }),
    ).toBeNull();
    expect(
      resolvePhoneApiOrigin({
        extraApiOrigin: undefined,
        variant: undefined,
        apiVariant: undefined,
        hostUri: undefined,
      }),
    ).toBeNull();

    const phone = await load('native');
    expect(phone.session.apiOrigin).toBe(DEV_ORIGIN);

    constants.expoConfig = {
      version: '1.4.0',
      extra: { apiOrigin: 'http://api.example.test:9000' },
    };
    expect((await load('native')).session.apiOrigin).toBe('http://api.example.test:9000');

    constants.expoConfig = { version: '1.4.0' };
    const nowhere = await load('native');
    expect(thrown(() => nowhere.session.apiOrigin)).toMatchObject({
      name: 'PlatformError',
      module: 'session',
      code: 'session.no_origin',
    });
    vi.mocked(shared.brandVariant).mockRestore();
  });

  it('the web origin is empty', async () => {
    const web = await load('web');
    expect(web.session.apiOrigin).toBe('');
    expect(web.session.credential).toBe('cookie');
    expect((await load('native')).session.credential).toBe('bearer');
  });

  it('configure', async () => {
    const phone = await load('native');
    const first = callbacks();
    phone.session.configure(first);
    const configure = vi.mocked(phone.api.configureApiClient);
    expect(configure).toHaveBeenCalledTimes(1);
    const options = configure.mock.calls[0]?.[0];
    expect(options).toMatchObject({
      origin: DEV_ORIGIN,
      clientHeader: 'ios/1.4.0',
      credentials: 'omit',
    });
    expect(options?.getAuthorization()).toBeNull();

    respond(200);
    await request(phone.api);
    expect(vi.mocked(globalThis.fetch).mock.calls[0]?.[0]).toBe(`${DEV_ORIGIN}/v1/fixture`);
    const headers = new Headers(fetchInit().headers);
    expect(headers.get('X-OS-Client')).toBe('ios/1.4.0');
    expect(headers.has('Authorization')).toBe(false);

    respond(401);
    await request(phone.api);
    expect(first.onUnauthorized).toHaveBeenCalledTimes(1);
    respond(426);
    await request(phone.api);
    expect(first.onUpgradeRequired).toHaveBeenCalledTimes(1);

    const second = callbacks();
    phone.session.configure(second);
    expect(configure).toHaveBeenCalledTimes(1);
    respond(401);
    await request(phone.api);
    expect(second.onUnauthorized).toHaveBeenCalledTimes(1);
    expect(first.onUnauthorized).toHaveBeenCalledTimes(1);

    constants.expoConfig = { version: '0.1.0' };
    const web = await load('web');
    const webCallbacks = callbacks();
    web.session.configure(webCallbacks);
    const webConfigure = vi.mocked(web.api.configureApiClient);
    expect(webConfigure).toHaveBeenCalledTimes(1);
    const webOptions = webConfigure.mock.calls[0]?.[0];
    expect(webOptions).toMatchObject({
      origin: '',
      clientHeader: 'web/0.1.0',
      credentials: 'same-origin',
    });
    expect(webOptions?.getAuthorization()).toBeNull();
    respond(401);
    await request(web.api);
    expect(webCallbacks.onUnauthorized).toHaveBeenCalledTimes(1);
    respond(426);
    await request(web.api);
    expect(webCallbacks.onUpgradeRequired).toHaveBeenCalledTimes(1);
    web.session.configure(callbacks());
    expect(webConfigure).toHaveBeenCalledTimes(1);
  });

  it('keepalive', async () => {
    const web = await load('web');
    web.session.configure(callbacks());
    respond(204);
    await web.api.apiFetch('/v1/fixture', { method: 'POST', keepalive: true });
    expect(vi.mocked(globalThis.fetch).mock.calls[0]?.[0]).toBe('/v1/fixture');
    expect(fetchInit()).toMatchObject({ keepalive: true, credentials: 'same-origin' });
  });
});

describe('session tokens', () => {
  it('configure (extended)', async () => {
    const phone = await load('native');
    const getAuthorization = authorizationOf(phone);
    expect(getAuthorization()).toBeNull();
    await phone.session.adopt({ token: TOKEN, expiresAt: EXPIRES_AT });
    expect(getAuthorization()).toBe('Bearer ' + TOKEN);

    respond(200);
    await request(phone.api);
    expect(new Headers(fetchInit().headers).get('Authorization')).toBe('Bearer ' + TOKEN);
  });

  it('token storage', async () => {
    const first = await load('native');
    await first.session.adopt({ token: TOKEN, expiresAt: EXPIRES_AT });
    expect(secure.setItemAsync).toHaveBeenCalledTimes(1);
    expect(secure.setItemAsync).toHaveBeenCalledWith(TOKEN_KEY, TOKEN, STORE_OPTIONS);

    const fresh = await load('native');
    const getAuthorization = authorizationOf(fresh);
    expect(getAuthorization()).toBeNull();
    expect(await fresh.session.hydrate()).toBe('present');
    expect(secure.getItemAsync).toHaveBeenCalledWith(TOKEN_KEY, STORE_OPTIONS);
    expect(getAuthorization()).toBe('Bearer ' + TOKEN);
    expect(secure.deleteItemAsync).not.toHaveBeenCalled();
  });

  it('a missing token is absent', async () => {
    const phone = await load('native');
    const getAuthorization = authorizationOf(phone);
    expect(await phone.session.hydrate()).toBe('absent');
    expect(getAuthorization()).toBeNull();
    expect(secure.deleteItemAsync).not.toHaveBeenCalled();
  });

  it('a malformed token is cleared', async () => {
    for (const malformed of ['abc', TOKEN + 'z', TOKEN.slice(1) + '.', '']) {
      secure.values.set(TOKEN_KEY, malformed);
      secure.deleteItemAsync.mockClear();
      const phone = await load('native');
      const getAuthorization = authorizationOf(phone);
      expect(await phone.session.hydrate()).toBe('absent');
      expect(secure.deleteItemAsync).toHaveBeenCalledWith(TOKEN_KEY, STORE_OPTIONS);
      expect(secure.values.has(TOKEN_KEY)).toBe(false);
      expect(getAuthorization()).toBeNull();
    }

    // a delete that fails still answers absent
    secure.values.set(TOKEN_KEY, 'abc');
    secure.failures.delete = 1;
    await expect((await load('native')).session.hydrate()).resolves.toBe('absent');
  });

  it('a read error is absent', async () => {
    secure.values.set(TOKEN_KEY, TOKEN);
    secure.failures.get = 1;
    const phone = await load('native');
    const getAuthorization = authorizationOf(phone);
    await expect(phone.session.hydrate()).resolves.toBe('absent');
    expect(getAuthorization()).toBeNull();
  });

  it('adopt refuses a malformed token', async () => {
    const phone = await load('native');
    const getAuthorization = authorizationOf(phone);
    for (const malformed of ['short', TOKEN + 'z', TOKEN.slice(1) + '/', TOKEN.slice(1) + ' ']) {
      const error = await rejection(
        phone.session.adopt({ token: malformed, expiresAt: EXPIRES_AT }),
      );
      expect(error).toMatchObject({
        name: 'PlatformError',
        module: 'session',
        code: 'session.store_failed',
        message: 'session.store_failed',
      });
    }
    expect(secure.setItemAsync).not.toHaveBeenCalled();
    expect(secure.values.size).toBe(0);
    expect(getAuthorization()).toBeNull();
  });

  it('adopt keeps the old state on a store failure', async () => {
    const phone = await load('native');
    const getAuthorization = authorizationOf(phone);
    await phone.session.adopt({ token: TOKEN, expiresAt: EXPIRES_AT });

    secure.failures.set = 1;
    const error = await rejection(
      phone.session.adopt({ token: NEXT_TOKEN, expiresAt: EXPIRES_AT }),
    );
    expect(error).toMatchObject({ name: 'PlatformError', code: 'session.store_failed' });
    // the library's own error never leaves the module
    expect(String(error)).not.toContain('fixture keychain failure');
    expect(getAuthorization()).toBe('Bearer ' + TOKEN);
    expect(secure.values.get(TOKEN_KEY)).toBe(TOKEN);

    // with nothing adopted before, a failure leaves no token
    const fresh = await load('native');
    const freshAuthorization = authorizationOf(fresh);
    secure.failures.set = 1;
    expect(
      await rejection(fresh.session.adopt({ token: NEXT_TOKEN, expiresAt: EXPIRES_AT })),
    ).toMatchObject({ code: 'session.store_failed' });
    expect(freshAuthorization()).toBeNull();
  });

  it('adopt with no token', async () => {
    const phone = await load('native');
    const getAuthorization = authorizationOf(phone);
    await phone.session.adopt({ token: TOKEN, expiresAt: EXPIRES_AT });
    secure.setItemAsync.mockClear();

    await expect(
      phone.session.adopt({ token: null, expiresAt: EXPIRES_AT }),
    ).resolves.toBeUndefined();
    expect(secure.setItemAsync).not.toHaveBeenCalled();
    expect(secure.deleteItemAsync).not.toHaveBeenCalled();
    expect(getAuthorization()).toBe('Bearer ' + TOKEN);
  });

  it('reinstall', async () => {
    fs.files = new Set();
    secure.values.set(TOKEN_KEY, TOKEN);
    const phone = await load('native');
    const getAuthorization = authorizationOf(phone);

    expect(await phone.session.hydrate()).toBe('absent');
    expect(secure.deleteItemAsync).toHaveBeenCalledWith(TOKEN_KEY, STORE_OPTIONS);
    expect(secure.values.has(TOKEN_KEY)).toBe(false);
    expect(fs.created).toEqual([ENDED, MARKER]);
    expect(getAuthorization()).toBeNull();

    // the next start finds the marker and keeps a token adopted since
    await phone.session.adopt({ token: TOKEN, expiresAt: EXPIRES_AT });
    secure.deleteItemAsync.mockClear();
    expect(await (await load('native')).session.hydrate()).toBe('present');
    expect(secure.deleteItemAsync).not.toHaveBeenCalled();
    expect(fs.created).toEqual([ENDED, MARKER]);
  });

  it('a reinstalled app whose keychain refuses once opens for nobody, and gets rid of the token later', async () => {
    fs.files = new Set();
    secure.values.set(TOKEN_KEY, TOKEN);
    secure.failures.delete = 1;
    expect(await (await load('native')).session.hydrate()).toBe('absent');
    expect(await (await load('native')).session.hydrate()).toBe('absent');
    expect(secure.values.has(TOKEN_KEY)).toBe(false);

    // The same where it refuses all through the first start.
    fs.files = new Set();
    secure.values.set(TOKEN_KEY, TOKEN);
    secure.failures.delete = 9;
    expect(await (await load('native')).session.hydrate()).toBe('absent');
    secure.failures.delete = 0;
    expect(await (await load('native')).session.hydrate()).toBe('absent');
    expect(secure.values.has(TOKEN_KEY)).toBe(false);
  });

  describe('the marks of the addresses proved on this phone', () => {
    const MARKS_KEY = 'session.marks';
    const DAY_MS = 86_400_000;
    const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((digit) => digit.repeat(64)) as [
      string,
      string,
      string,
      string,
    ];
    const marksOf = ({ api }: Loaded): string | null =>
      vi.mocked(api.configureApiClient).mock.lastCall?.[0].getMarks?.() ?? null;
    const started = async (): Promise<Loaded> => {
      const phone = await load('native');
      phone.session.configure(callbacks());
      return phone;
    };
    const signIn = (phone: Loaded, mark: string | null) =>
      phone.session.adopt({ token: TOKEN, mark, expiresAt: EXPIRES_AT });

    it('are three at most, the newest last, and stay after logging out', async () => {
      const phone = await started();
      await phone.session.hydrate();
      expect(marksOf(phone)).toBeNull();
      for (const mark of [a, b, c, a, null, d]) await signIn(phone, mark);
      expect(marksOf(phone)).toBe([c, a, d].join(','));
      await phone.session.endLocal('logout');
      const later = await started();
      expect(await later.session.hydrate()).toBe('absent');
      expect(marksOf(later)).toBe([c, a, d].join(','));
    });

    it('of one number take the place of one another', async () => {
      const phone = await started();
      await phone.session.hydrate();
      const [old, renewed] = [
        `${'n'.repeat(43)}.1800000000.${a}`,
        `${'n'.repeat(43)}.1800086400.${b}`,
      ];
      for (const mark of [old, c, renewed]) await signIn(phone, mark);
      expect(marksOf(phone)).toBe([c, renewed].join(','));
      const later = await started();
      await later.session.hydrate();
      expect(marksOf(later)).toBe([c, renewed].join(','));
    });

    it('last 180 days from the last sign-in', async () => {
      const phone = await started();
      await phone.session.hydrate();
      await signIn(phone, a);
      const now = Date.now();
      const time = vi.spyOn(Date, 'now');
      time.mockReturnValue(now + 179 * DAY_MS);
      expect(marksOf(phone)).toBe(a);
      time.mockReturnValue(now + 181 * DAY_MS);
      expect(marksOf(phone)).toBeNull();
      time.mockRestore();
    });

    it('are gone in an app that was installed again', async () => {
      fs.files = new Set();
      secure.values.set(MARKS_KEY, `${a}@${String(Date.now())}`);
      const phone = await started();
      await phone.session.hydrate();
      expect(marksOf(phone)).toBeNull();
      expect(secure.values.has(MARKS_KEY)).toBe(false);
    });
  });

  it('marker present keeps the token', async () => {
    secure.values.set(TOKEN_KEY, TOKEN);
    const phone = await load('native');
    expect(await phone.session.hydrate()).toBe('present');
    expect(secure.deleteItemAsync).not.toHaveBeenCalled();
    expect(fs.created).toEqual([]);
  });

  it('reinstall forgets remembered details', async () => {
    fs.files = new Set();
    secure.values.set(TOKEN_KEY, TOKEN);
    const phone = await load('native');
    // what the device held when the details were forgotten
    const seen: { tokenStored: boolean; markerCreated: boolean }[] = [];
    const forgetRemembered = vi.spyOn(pdf, 'forgetRemembered').mockImplementation(() => {
      seen.push({ tokenStored: secure.values.has(TOKEN_KEY), markerCreated: fs.files.has(MARKER) });
      return Promise.resolve();
    });

    expect(await phone.session.hydrate()).toBe('absent');
    expect(forgetRemembered).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([{ tokenStored: false, markerCreated: false }]);
    expect(fs.created).toEqual([ENDED, MARKER]);
    expect(secure.values.has(TOKEN_KEY)).toBe(false);

    // a forget that fails still creates the marker
    fs.files = new Set();
    fs.created = [];
    forgetRemembered.mockRestore();
    pdfFake.scriptForgetThrows(true);
    expect(await (await load('native')).session.hydrate()).toBe('absent');
    expect(pdfFake.calls).toEqual([{ op: 'forgetRemembered' }]);
    expect(fs.created).toEqual([ENDED, MARKER]);
  });

  it('marker present forgets nothing', async () => {
    secure.values.set(TOKEN_KEY, TOKEN);
    const phone = await load('native');
    expect(await phone.session.hydrate()).toBe('present');
    expect(pdfFake.calls).toEqual([]);
  });

  it('endLocal clears in order', async () => {
    const phone = await load('native');
    const getAuthorization = authorizationOf(phone);
    await phone.session.adopt({ token: TOKEN, expiresAt: EXPIRES_AT });
    const clearUserData = vi.spyOn(storage, 'clearUserData');
    const forgetRemembered = vi.spyOn(pdf, 'forgetRemembered');
    const clear = vi.spyOn(queryClient, 'clear');
    const clearProviderState = vi.spyOn(auth, 'clearProviderState');
    secure.failures.delete = 2;

    await expect(phone.session.endLocal('logout')).resolves.toBeUndefined();

    expect(getAuthorization()).toBeNull();
    expect(secure.deleteItemAsync).toHaveBeenCalledTimes(2);
    expect(secure.deleteItemAsync).toHaveBeenCalledWith(TOKEN_KEY, STORE_OPTIONS);
    expect(storageFake.calls).toEqual([{ op: 'clearUserData' }]);
    expect(pdfFake.calls).toEqual([{ op: 'forgetRemembered' }]);
    expect(queryClientFake.calls).toEqual([{ op: 'clear' }]);
    expect(authFake.calls).toEqual([{ op: 'clearProviderState' }]);
    // What the screens read goes before the keychain is waited for: cleared after it, the cache could be
    // the next person's already. The mark on disk holds the token back meanwhile.
    expect(callOrder(clearUserData)).toBeLessThan(callOrder(clear));
    const deleteOrder = secure.deleteItemAsync.mock.invocationCallOrder;
    expect(deleteOrder.every((order) => order > callOrder(clear))).toBe(true);
    expect(deleteOrder.every((order) => order > callOrder(forgetRemembered))).toBe(true);
    expect(deleteOrder.every((order) => order < callOrder(clearProviderState))).toBe(true);

    // a delete that works the first time is not repeated
    secure.deleteItemAsync.mockClear();
    await phone.session.endLocal('unauthorized');
    expect(secure.deleteItemAsync).toHaveBeenCalledTimes(1);
  });

  it('adopt drops the marks of the key before the token changes', async () => {
    const phone = await load('native');
    restoreKey.setRegistered(true);
    restoreKey.setGivenUp(true);
    const setRegistered = vi.spyOn(restoreKey, 'setRegistered');

    // no new session, no new key
    await phone.session.adopt({ token: null, expiresAt: EXPIRES_AT });
    expect(restoreKey.isRegistered()).toBe(true);
    expect(restoreKey.isGivenUp()).toBe(true);

    await phone.session.adopt({ token: TOKEN, expiresAt: EXPIRES_AT });
    expect(setRegistered.mock.calls).toEqual([[false]]);
    expect(restoreKey.isGivenUp()).toBe(false);
    expect(callOrder(setRegistered)).toBeLessThan(callOrder(secure.setItemAsync));
  });

  it('endLocal forgets the restore key first and does not wait for it', async () => {
    const phone = await load('native');
    await phone.session.adopt({ token: TOKEN, expiresAt: EXPIRES_AT });
    const clear = vi.spyOn(restoreKey, 'clear').mockReturnValue(new Promise(() => undefined));

    await expect(phone.session.endLocal('logout')).resolves.toBeUndefined();

    expect(clear).toHaveBeenCalledTimes(1);
    expect(callOrder(clear)).toBeLessThan(callOrder(secure.deleteItemAsync));
    expect(authFake.calls).toEqual([{ op: 'clearProviderState' }]);
  });

  it('every way a session ends forgets the restore key', async () => {
    const phone = await load('native');
    for (const reason of [
      'logout',
      'logout_all',
      'unauthorized',
      'account_deleted',
      'account_minor',
    ] as const) {
      restoreKeyFake.reset();
      await phone.session.endLocal(reason);
      expect(restoreKeyFake.calls, reason).toEqual([{ op: 'clear' }]);
    }
  });

  it('endLocal survives a failing forget', async () => {
    const phone = await load('native');
    const getAuthorization = authorizationOf(phone);
    await phone.session.adopt({ token: TOKEN, expiresAt: EXPIRES_AT });
    pdfFake.scriptForgetThrows(true);

    await expect(phone.session.endLocal('logout')).resolves.toBeUndefined();
    expect(getAuthorization()).toBeNull();
    expect(secure.values.has(TOKEN_KEY)).toBe(false);
    expect(storageFake.calls).toEqual([{ op: 'clearUserData' }]);
    expect(pdfFake.calls).toEqual([{ op: 'forgetRemembered' }]);
    expect(queryClientFake.calls).toEqual([{ op: 'clear' }]);
    expect(authFake.calls).toEqual([{ op: 'clearProviderState' }]);
  });

  it('the private chats noted for a person stay for them after a session, and go with the account', async () => {
    const phone = await load('native');
    const ada = '01890000-0000-7000-8000-000000004101';
    const ben = '01890000-0000-7000-8000-000000004102';
    const signIn = (id: string) =>
      phone.session.adopt({
        token: TOKEN,
        expiresAt: EXPIRES_AT,
        person: { id, signedInAt: '2026-11-16T12:00:00.000Z' },
      });
    const noted = () =>
      Object.fromEntries(
        storage.privateChatsNotes().map(({ person, until }) => [person, until === null]),
      );
    storage.set(`privateChats:of:${ada}`, { until: null });
    // Somebody else signs in where she still was.
    await phone.session.endLocal('replaced');
    await signIn(ben);
    expect(noted()).toEqual({ [ada]: false });
    // Her own sign-in alone opens them again.
    await phone.session.endLocal('unauthorized');
    await signIn(ada);
    expect(noted()).toEqual({ [ada]: true });
    for (const reason of ['unauthorized', 'logout', 'logout_all'] as const) {
      storage.set(`privateChats:of:${ada}`, { until: null });
      await phone.session.endLocal(reason);
      expect(noted(), reason).toEqual({ [ada]: false });
    }
    for (const reason of ['account_deleted', 'account_minor'] as const) {
      storage.set(`privateChats:of:${ada}`, { until: null });
      await phone.session.endLocal(reason);
      expect(noted(), reason).toEqual({});
    }
  });

  describe('with the private chats of a phone', () => {
    const ada = '01890000-0000-7000-8000-000000004101';
    const ben = '01890000-0000-7000-8000-000000004102';
    let held: string[];
    let isRefused: boolean;
    const noted = () =>
      storage.privateChatsNotes().map(({ person, until }) => [person, until === null]);

    beforeEach(() => {
      held = [ada];
      isRefused = false;
      phoneChats.onPhone = {
        accounts: () => Promise.resolve(held),
        forget: (person) => {
          if (isRefused) return Promise.resolve(false);
          held = held.filter((one) => one !== person);
          return Promise.resolve(true);
        },
      };
      storage.set(`privateChats:of:${ada}`, { until: null });
    });
    afterEach(() => {
      phoneChats.onPhone = null;
    });

    it('keeps them closed after a session, and says for whom it has some', async () => {
      const phone = await load('native');
      expect(await phone.session.hasPrivateChats(ada)).toBe(true);
      expect(await phone.session.hasPrivateChats(ben)).toBe(false);
      for (const reason of ['logout', 'logout_all', 'unauthorized', 'replaced'] as const) {
        await phone.session.endLocal(reason);
        expect(held, reason).toEqual([ada]);
        expect(noted(), reason).toEqual([[ada, false]]);
      }
    });

    it.each(['account_deleted', 'account_minor'] as const)(
      'takes them away with the account: %s',
      async (reason) => {
        const phone = await load('native');
        await phone.session.endLocal(reason);
        expect(held).toEqual([]);
        expect(noted()).toEqual([]);
      },
    );

    it('takes them away while the person stays', async () => {
      const phone = await load('native');
      phone.session.removePrivateChats();
      await vi.waitFor(() => {
        expect(noted()).toEqual([]);
      });
      expect(held).toEqual([]);
    });

    it('ends at the next start what was cut short', async () => {
      const phone = await load('native');
      isRefused = true;
      await phone.session.endLocal('account_deleted');
      expect(held).toEqual([ada]);
      isRefused = false;
      await phone.session.hydrate();
      await vi.waitFor(() => {
        expect(noted()).toEqual([]);
      });
      expect(held).toEqual([]);
    });

    it('takes them away where somebody closed the session from another device, and for no other reason', async () => {
      const phone = await load('native');
      const { onUnauthorized, onUpgradeRequired } = callbacks();
      phone.session.configure({ onUnauthorized, onUpgradeRequired });
      const refuse = (code: shared.ErrorCode): void => {
        vi.mocked(phone.api.configureApiClient).mock.calls[0]?.[0].onUnauthorized(code);
      };
      refuse('unauthenticated');
      refuse('session_closed_way_removed');
      // This phone has asked for the end of every session itself.
      storage.set(`privateChats:of:${ada}`, { until: null, isEndAsked: true });
      refuse('session_closed');
      expect(held).toEqual([ada]);
      storage.set(`privateChats:of:${ada}`, { until: null });
      refuse('session_closed');
      await vi.waitFor(() => {
        expect(noted()).toEqual([]);
      });
      expect(held).toEqual([]);
      expect(onUnauthorized).toHaveBeenCalledTimes(4);
    });

    it('notes those it finds without a note, once nobody is here', async () => {
      const phone = await load('native');
      storage.remove(`privateChats:of:${ada}`);
      await phone.session.hydrate();
      await vi.waitFor(() => {
        expect(noted()).toEqual([[ada, false]]);
      });
    });
  });

  it('endLocal survives a failing step', async () => {
    const phone = await load('native');
    const getAuthorization = authorizationOf(phone);
    await phone.session.adopt({ token: TOKEN, expiresAt: EXPIRES_AT });
    vi.spyOn(storage, 'clearUserData').mockImplementation(() => {
      throw new Error('fixture storage failure');
    });

    await expect(phone.session.endLocal('account_deleted')).resolves.toBeUndefined();
    expect(getAuthorization()).toBeNull();
    expect(secure.values.has(TOKEN_KEY)).toBe(false);
    expect(queryClientFake.calls).toEqual([{ op: 'clear' }]);
    expect(authFake.calls).toEqual([{ op: 'clearProviderState' }]);

    // the query cache failing, and provider state rejecting as the sign-in stub does, end nothing early
    vi.spyOn(queryClient, 'clear').mockImplementation(() => {
      throw new Error('fixture cache failure');
    });
    const clearProviderState = vi
      .spyOn(auth, 'clearProviderState')
      .mockRejectedValue(new PlatformNotReadyError('auth', 'clearProviderState'));
    secure.failures.delete = 2;
    await expect(phone.session.endLocal('account_minor')).resolves.toBeUndefined();
    expect(clearProviderState).toHaveBeenCalledTimes(1);
  });

  it('nothing is logged', async () => {
    // Every path of the phone file once more, the failing ones included.
    fs.files = new Set();
    secure.values.set(TOKEN_KEY, 'abc');
    const phone = await load('native');
    phone.session.configure(callbacks());
    await phone.session.hydrate();
    secure.values.set(TOKEN_KEY, 'abc');
    await phone.session.hydrate();
    secure.failures.get = 1;
    await phone.session.hydrate();
    await rejection(phone.session.adopt({ token: 'short', expiresAt: EXPIRES_AT }));
    secure.failures.set = 1;
    await rejection(phone.session.adopt({ token: TOKEN, expiresAt: EXPIRES_AT }));
    await phone.session.adopt({ token: TOKEN, expiresAt: EXPIRES_AT });
    await phone.session.adopt({ token: null, expiresAt: EXPIRES_AT });
    secure.failures.delete = 2;
    vi.spyOn(storage, 'clearUserData').mockImplementation(() => {
      throw new Error('fixture storage failure');
    });
    vi.spyOn(auth, 'clearProviderState').mockRejectedValue(
      new PlatformNotReadyError('auth', 'clearProviderState'),
    );
    await phone.session.endLocal('logout_all');
    for (const spy of consoleSpies) {
      expect(spy).not.toHaveBeenCalled();
    }
  });
});

/** Every RecordingWebSocket constructed, oldest first. */
const sockets: { readonly args: unknown[] }[] = [];

/** Stands in for the global WebSocket: keeps its constructor's arguments and opens nothing. */
class RecordingWebSocket {
  readonly args: unknown[];
  constructor(...args: unknown[]) {
    this.args = args;
    sockets.push(this);
  }
}

/** The arguments of every construction, oldest first. */
function constructions(): unknown[][] {
  return sockets.map((socket) => socket.args);
}

describe('the end of a session', () => {
  const ENDING_KEY = 'session.ending';

  async function tokensLeft(session: Session): Promise<(string | null)[]> {
    const ends = await session.unconfirmedEnds();
    return ends.map((end) => new Headers(end.init.headers).get('Authorization'));
  }

  it('moves the session on before anything is cleared, and at each new one', async () => {
    const phone = await load('native');
    const { sessionGeneration } = await import('@/lib/session-generation');
    await phone.session.adopt({ token: TOKEN, expiresAt: EXPIRES_AT });
    const signedIn = sessionGeneration();
    expect(signedIn).toBeGreaterThan(0);
    // no new session: an email was added to this one
    await phone.session.adopt({ token: null, expiresAt: EXPIRES_AT });
    expect(sessionGeneration()).toBe(signedIn);
    const seen: number[] = [];
    vi.spyOn(restoreKey, 'clear').mockImplementation(() => {
      seen.push(sessionGeneration());
      return new Promise(() => undefined);
    });
    await phone.session.endLocal('logout');
    expect(seen).toEqual([signedIn + 1]);
    await phone.session.adopt({ token: TOKEN, expiresAt: EXPIRES_AT });
    expect(sessionGeneration()).toBe(signedIn + 2);
  });

  it('a reinstalled app ends the session that survived in the keychain, once there is a network', async () => {
    fs.files = new Set();
    secure.values.set(TOKEN_KEY, TOKEN);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const removed: { key: string; isMarked: boolean; isKept: boolean }[] = [];
    secure.deleteItemAsync.mockImplementationOnce((key) => {
      const isKept = secure.values.get(ENDING_KEY) === TOKEN;
      removed.push({ key, isMarked: fs.files.has(ENDED), isKept });
      secure.values.delete(key);
      return Promise.resolve();
    });
    const phone = await load('native');
    const getAuthorization = authorizationOf(phone);
    expect(await phone.session.hydrate()).toBe('absent');
    expect(getAuthorization()).toBeNull();
    // Marked as ended and kept for the server before the keychain is asked to delete it.
    expect(removed).toEqual([{ key: TOKEN_KEY, isMarked: true, isKept: true }]);
    expect(secure.values.has(TOKEN_KEY)).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await tokensLeft(phone.session)).toEqual(['Bearer ' + TOKEN]);

    // Nobody is taken up at the next start, and the server is still to be told.
    const later = await load('native');
    expect(await later.session.hydrate()).toBe('absent');
    const [end] = await later.session.unconfirmedEnds();
    expect(end).toMatchObject({ signedInAt: null, personId: null });
    await end?.settle();
    expect(await tokensLeft(later.session)).toEqual([]);
    expect(secure.values.size).toBe(0);
  });

  it('a reinstalled app whose keychain refuses keeps the session to end, once', async () => {
    fs.files = new Set();
    secure.values.set(TOKEN_KEY, TOKEN);
    secure.failures.delete = 9;
    const phone = await load('native');
    expect(await phone.session.hydrate()).toBe('absent');
    expect(await tokensLeft(phone.session)).toEqual(['Bearer ' + TOKEN]);
    secure.failures.delete = 0;
    const later = await load('native');
    expect(await later.session.hydrate()).toBe('absent');
    expect(await tokensLeft(later.session)).toEqual(['Bearer ' + TOKEN]);
    expect(secure.values.has(TOKEN_KEY)).toBe(false);

    // A keychain that cannot be read yet: the token waits, marked, for a start that can.
    fs.files = new Set();
    secure.values.clear();
    secure.values.set(TOKEN_KEY, TOKEN);
    secure.failures.get = 2;
    expect(await (await load('native')).session.hydrate()).toBe('absent');
    secure.failures.get = 0;
    const third = await load('native');
    expect(await third.session.hydrate()).toBe('absent');
    expect(await tokensLeft(third.session)).toEqual(['Bearer ' + TOKEN]);
    expect(secure.values.has(TOKEN_KEY)).toBe(false);
  });

  it('two failed deletions and a restart: the token is not taken up again', async () => {
    const phone = await load('native');
    await phone.session.adopt({ token: TOKEN, expiresAt: EXPIRES_AT });
    secure.failures.delete = 2;
    await phone.session.endLocal('logout');
    expect(secure.values.get(TOKEN_KEY)).toBe(TOKEN);

    // The phone still refuses at the next start, and gives way at the one after it.
    secure.failures.delete = 2;
    const next = await load('native');
    const getAuthorization = authorizationOf(next);
    expect(await next.session.hydrate()).toBe('absent');
    expect(getAuthorization()).toBeNull();
    const later = await load('native');
    expect(await later.session.hydrate()).toBe('absent');
    expect(secure.values.has(TOKEN_KEY)).toBe(false);
    expect(fs.files.has(ENDED)).toBe(false);
    // Its session can still be ended on the server.
    expect(await tokensLeft(later.session)).toEqual(['Bearer ' + TOKEN]);
  });

  it('a logout is told to the server until it is settled, whoever signs in meanwhile', async () => {
    const phone = await load('native');
    const getAuthorization = authorizationOf(phone);
    await phone.session.adopt({ token: TOKEN, expiresAt: EXPIRES_AT });
    await phone.session.endLocal('logout');
    await phone.session.adopt({ token: NEXT_TOKEN, expiresAt: EXPIRES_AT });
    expect(getAuthorization()).toBe('Bearer ' + NEXT_TOKEN);

    const next = await load('native');
    expect(await next.session.hydrate()).toBe('present');
    expect(await tokensLeft(next.session)).toEqual(['Bearer ' + TOKEN]);
    for (const end of await next.session.unconfirmedEnds()) await end.settle();
    expect(await next.session.unconfirmedEnds()).toEqual([]);
    expect(secure.values.has(ENDING_KEY)).toBe(false);
    expect(secure.values.get(TOKEN_KEY)).toBe(NEXT_TOKEN);
    expect(await (await load('native')).session.unconfirmedEnds()).toEqual([]);
  });

  it('a store that fails holds back no try in this process', async () => {
    const phone = await load('native');
    await phone.session.adopt({ token: TOKEN, expiresAt: EXPIRES_AT });
    secure.failures.set = 1;
    await phone.session.endLocal('logout');
    expect(secure.values.has(TOKEN_KEY)).toBe(false);
    expect(await tokensLeft(phone.session)).toEqual(['Bearer ' + TOKEN]);
  });

  it('only a logout leaves the server something to be told', async () => {
    for (const reason of ['logout_all', 'unauthorized', 'account_deleted', 'replaced'] as const) {
      const phone = await load('native');
      await phone.session.adopt({ token: TOKEN, expiresAt: EXPIRES_AT });
      await phone.session.endLocal(reason);
      expect(await phone.session.unconfirmedEnds(), reason).toEqual([]);
    }
  });

  it('a sign-in during a slow end keeps its token', async () => {
    const phone = await load('native');
    await phone.session.adopt({ token: TOKEN, expiresAt: EXPIRES_AT });
    const ending = phone.session.endLocal('logout');
    const adopting = phone.session.adopt({ token: NEXT_TOKEN, expiresAt: EXPIRES_AT });
    await Promise.all([ending, adopting]);
    expect(secure.values.get(TOKEN_KEY)).toBe(NEXT_TOKEN);
    expect(await (await load('native')).session.hydrate()).toBe('present');
  });

  it('a slow end takes nothing from the person who signs in meanwhile', async () => {
    const phone = await load('native');
    await phone.session.adopt({ token: TOKEN, expiresAt: EXPIRES_AT });
    let release: () => void = () => undefined;
    secure.setItemAsync.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const ending = phone.session.endLocal('logout');
    const adopting = phone.session.adopt({ token: NEXT_TOKEN, expiresAt: EXPIRES_AT });
    expect(queryClientFake.calls).toEqual([{ op: 'clear' }]);
    expect(storageFake.calls).toEqual([{ op: 'clearUserData' }]);
    await vi.waitFor(() => {
      expect(secure.setItemAsync).toHaveBeenCalledTimes(2);
    });
    release();
    await Promise.all([ending, adopting]);
    expect(queryClientFake.calls).toEqual([{ op: 'clear' }]);
    expect(storageFake.calls).toEqual([{ op: 'clearUserData' }]);
  });

  it('a store that fails once still keeps the token to end its session after a restart', async () => {
    const phone = await load('native');
    await phone.session.adopt({ token: TOKEN, expiresAt: EXPIRES_AT });
    secure.failures.set = 1;
    await phone.session.endLocal('logout');
    expect(await tokensLeft((await load('native')).session)).toEqual(['Bearer ' + TOKEN]);
  });

  it('takes the notifications of the person who left off the phone', async () => {
    const phone = await load('native');
    const clearDelivered = vi.spyOn(push, 'clearDelivered');
    await phone.session.endLocal('logout');
    expect(clearDelivered).toHaveBeenCalledTimes(1);
  });

  it('removes the filled forms too', async () => {
    const phone = await load('native');
    await phone.session.endLocal('logout');
    expect(pdfFake.discardedAll()).toBe(1);
  });
});

describe('session realtime', () => {
  beforeEach(() => {
    sockets.length = 0;
    vi.stubGlobal('WebSocket', RecordingWebSocket);
  });

  async function signedInPhone(apiOrigin: string): Promise<Loaded> {
    constants.expoConfig = { version: '1.4.0', extra: { apiOrigin } };
    const phone = await load('native');
    await phone.session.adopt({ token: TOKEN, expiresAt: EXPIRES_AT });
    return phone;
  }

  it('phones open the socket at the API origin with the bearer header', async () => {
    const phone = await signedInPhone('https://api.example.test');
    const socket = phone.session.openRealtimeSocket('ios/1.4.0');
    expect(socket).toBeInstanceOf(RecordingWebSocket);
    expect(constructions()).toEqual([
      [
        'wss://api.example.test/v1/ws',
        [],
        { headers: { Authorization: 'Bearer ' + TOKEN, 'X-OS-Client': 'ios/1.4.0' } },
      ],
    ]);
  });

  it('the token never appears in the socket URL', async () => {
    const phone = await signedInPhone('https://api.example.test');
    phone.session.openRealtimeSocket('android/1.4.0');
    const [url] = constructions()[0] ?? [];
    expect(typeof url).toBe('string');
    expect(String(url)).not.toContain(TOKEN);
    expect(String(url)).not.toContain('?');
  });

  it('an http API origin becomes ws', async () => {
    const phone = await signedInPhone('http://192.168.1.20:8080');
    phone.session.openRealtimeSocket('ios/1.4.0');
    expect(constructions()[0]?.[0]).toBe('ws://192.168.1.20:8080/v1/ws');
  });

  it('without a token the socket carries only the client header', async () => {
    constants.expoConfig = { version: '1.4.0', extra: { apiOrigin: 'https://api.example.test' } };
    const phone = await load('native');
    phone.session.openRealtimeSocket('ios/1.4.0');
    expect(constructions()).toEqual([
      ['wss://api.example.test/v1/ws', [], { headers: { 'X-OS-Client': 'ios/1.4.0' } }],
    ]);

    // After a session end the token in memory is gone, so the header goes too.
    sockets.length = 0;
    await phone.session.adopt({ token: TOKEN, expiresAt: EXPIRES_AT });
    await phone.session.endLocal('logout');
    phone.session.openRealtimeSocket('ios/1.4.0');
    expect(constructions()).toEqual([
      ['wss://api.example.test/v1/ws', [], { headers: { 'X-OS-Client': 'ios/1.4.0' } }],
    ]);
  });

  it('a phone with no API origin throws session.no_origin', async () => {
    constants.expoConfig = { version: '1.4.0' };
    const phone = await load('native');
    expect(thrown(() => phone.session.openRealtimeSocket('ios/1.4.0'))).toMatchObject({
      name: 'PlatformError',
      module: 'session',
      code: 'session.no_origin',
    });
    expect(constructions()).toEqual([]);
  });

  it('the web opens the socket at the page origin with the client value', async () => {
    vi.stubGlobal('window', { location: { origin: 'https://app.example.test' } });
    const web = await load('web');
    web.session.openRealtimeSocket('web/1.4.0');
    expect(constructions()).toEqual([['wss://app.example.test/v1/ws?client=web%2F1.4.0']]);
  });

  it('an http page origin becomes ws on the web', async () => {
    vi.stubGlobal('window', { location: { origin: 'http://localhost:8080' } });
    const web = await load('web');
    web.session.openRealtimeSocket('web');
    expect(constructions()).toEqual([['ws://localhost:8080/v1/ws?client=web']]);
  });

  it('the configured socket origin wins on the web', async () => {
    envState.wsOrigin = 'ws://localhost:8080';
    vi.stubGlobal('window', { location: { origin: 'http://localhost:8081' } });
    const web = await load('web');
    web.session.openRealtimeSocket('web');
    expect(constructions()).toEqual([['ws://localhost:8080/v1/ws?client=web']]);
  });
});
