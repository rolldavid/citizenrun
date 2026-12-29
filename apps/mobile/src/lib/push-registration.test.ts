import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { push } from '@/platform/push';
import type { PushErrorCode } from '@/platform/push';
import { session } from '@/platform/session';
import { apiError, configureTestApiClient, installApiStub } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { pushFake } from '@/test/platform/push';
import { storageFake } from '@/test/platform/storage';

import {
  lastPushRegistration,
  registerThisDevice,
  resetPushRegistration,
} from './push-registration';

// The hook is exercised in push-wiring.test.tsx; here AppState is never subscribed.
vi.mock('react-native', () => ({
  AppState: { addEventListener: () => ({ remove: () => undefined }) },
}));

const PATH = '/v1/me/push-tokens';

let stub: ApiStub;

function route(reply: StubReply | ((request: unknown, index: number) => StubReply)) {
  return [{ method: 'POST' as const, path: PATH, reply }];
}

function registerCalls() {
  return pushFake.calls.filter((call) => call.op === 'register');
}

beforeEach(() => {
  stub = installApiStub(route({ kind: 'empty', status: 204 }));
  configureTestApiClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetPushRegistration();
});

describe('registerThisDevice', () => {
  it('a registered device sends its token and zone', async () => {
    pushFake.scriptRegister({
      kind: 'registered',
      token: 'ExponentPushToken[fake]',
      timezone: 'America/Chicago',
    });
    await expect(registerThisDevice()).resolves.toEqual({ kind: 'sent' });
    expect(stub.requests).toHaveLength(1);
    expect(stub.requests[0]?.method).toBe('POST');
    expect(stub.requests[0]?.path).toBe(PATH);
    expect(stub.requests[0]?.body).toStrictEqual({
      token: 'ExponentPushToken[fake]',
      timezone: 'America/Chicago',
    });
  });

  it('nothing is sent without a token', async () => {
    pushFake.scriptRegister({ kind: 'denied', state: 'denied' });
    await expect(registerThisDevice()).resolves.toEqual({ kind: 'not_sent', reason: 'denied' });

    pushFake.scriptRegister({ kind: 'unsupported' });
    await expect(registerThisDevice()).resolves.toEqual({
      kind: 'not_sent',
      reason: 'unsupported',
    });

    const codes: PushErrorCode[] = [
      'push.not_configured',
      'push.token_failed',
      'push.not_initialized',
    ];
    for (const code of codes) {
      pushFake.scriptRegister({ kind: 'failed', code });
      await expect(registerThisDevice()).resolves.toEqual({ kind: 'not_sent', reason: code });
    }
    expect(registerCalls()).toHaveLength(5);
    expect(stub.requests).toEqual([]);
  });

  it('a refused request is quiet', async () => {
    const consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
      vi.spyOn(console, method),
    );
    const replies: StubReply[] = [
      apiError(429, 'rate_limited', { retryAfterSeconds: 60 }),
      apiError(422, 'push_not_supported'),
      { kind: 'network_error' },
    ];
    stub.use(route((_request, index) => replies[index] ?? { kind: 'network_error' }));
    for (let index = 0; index < replies.length; index += 1) {
      await expect(registerThisDevice()).resolves.toEqual({ kind: 'send_failed' });
    }
    expect(stub.requests).toHaveLength(3);
    for (const spy of consoleSpies) {
      expect(spy).not.toHaveBeenCalled();
    }
  });

  it('a token read for one session is not sent in the next', async () => {
    vi.spyOn(push, 'register').mockImplementationOnce(async () => {
      await session.endLocal('logout');
      return { kind: 'registered', token: 'ExponentPushToken[fake]', timezone: 'America/Chicago' };
    });
    await expect(registerThisDevice()).resolves.toEqual({ kind: 'send_failed' });
    expect(stub.requests).toEqual([]);
  });

  it('one call at a time', async () => {
    const first = registerThisDevice();
    const second = registerThisDevice();
    expect(second).toBe(first);
    const [a, b] = await Promise.all([first, second]);
    expect(a).toEqual({ kind: 'sent' });
    expect(b).toEqual(a);
    expect(registerCalls()).toHaveLength(1);
    expect(stub.requests).toHaveLength(1);

    // Once settled, the next call asks again.
    await registerThisDevice();
    expect(registerCalls()).toHaveLength(2);
  });

  it('the token is never stored', async () => {
    await expect(registerThisDevice()).resolves.toEqual({ kind: 'sent' });
    expect(storageFake.calls.filter((call) => call.op === 'set')).toEqual([]);
  });
});

describe('lastPushRegistration', () => {
  it('remembers the last outcome', async () => {
    expect(lastPushRegistration()).toBeNull();

    await registerThisDevice();
    expect(stub.requests).toHaveLength(1);
    expect(lastPushRegistration()).toEqual({ kind: 'sent' });

    pushFake.scriptRegister({ kind: 'failed', code: 'push.not_configured' });
    await registerThisDevice();
    expect(lastPushRegistration()).toEqual({ kind: 'not_sent', reason: 'push.not_configured' });

    resetPushRegistration();
    expect(lastPushRegistration()).toBeNull();
  });

  it('the store holds no token', async () => {
    await expect(registerThisDevice()).resolves.toEqual({ kind: 'sent' });
    expect(JSON.stringify(lastPushRegistration())).not.toContain('ExponentPushToken');
  });
});
