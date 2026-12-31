import { NONCE_TTL_MS } from '@citizenrun/shared';
import type { NonceResult } from '@citizenrun/shared';
import { act, render } from '@testing-library/react';
import { useEffect } from 'react';
import type { JSX } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import { fixtureSessionInfo } from '@/lib/view-models/__fixtures__/common';
import { auth } from '@/platform/auth';
import type {
  AppleSignInButtonProps,
  GoogleSignInButtonProps,
  ProviderButtonAppearance,
} from '@/platform/auth';
import { PlatformNotReadyError } from '@/platform/shared';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { authFake } from '@/test/platform/auth';
import { queryClientFake } from '@/test/platform/query-client';

import type { SignInIntent } from '../data/sign-in-requests';

import { PROVIDER_BUSY_LIMIT_MS, useProviders } from './use-providers';
import type { ProviderAttempt } from './use-providers';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));

const APPEARANCE: ProviderButtonAppearance = {
  appleStyle: 'black',
  googleTheme: 'outline',
  googleShape: 'rectangular',
  googleSize: 'large',
  width: 320,
  height: 44,
};
const T0 = Date.parse('2027-01-15T12:00:00.000Z');

function nonceResult(n: number, expiresAt: string): NonceResult {
  return {
    nonce: String(n).repeat(43),
    nonceHash: `hash-${String(n)}`,
    state: `state-${String(n)}`,
    expiresAt,
  };
}

function inTenMinutes(): string {
  return new Date(Date.now() + 600_000).toISOString();
}

let stub: ApiStub;
let appleSpy: MockInstance<typeof auth.AppleSignInButton>;
let googleSpy: MockInstance<typeof auth.GoogleSignInButton>;
let current: ReturnType<typeof useProviders> | null = null;
const onStart = vi.fn<() => void>();
const onEnded = vi.fn<() => void>();
const onAttempt = vi.fn<(attempt: ProviderAttempt) => void>();

function report(providers: ReturnType<typeof useProviders>): void {
  current = providers;
}

function Harness({ intent }: { intent: SignInIntent }): JSX.Element {
  const providers = useProviders({
    intent,
    enabled: true,
    disabled: false,
    back: () => null,
    onStart,
    onEnded,
    onAttempt,
  });
  useEffect(() => {
    report(providers);
  });
  const Apple = providers.appleButton;
  const Google = providers.googleButton;
  return (
    <>
      {Apple === null ? null : (
        <Apple appearance={APPEARANCE} testID="apple" accessibilityLabel="Continue with Apple" />
      )}
      {Google === null ? null : (
        <Google appearance={APPEARANCE} testID="google" accessibilityLabel="Continue with Google" />
      )}
    </>
  );
}

function routes(post: StubReply = json(200, fixtureSessionInfo())): void {
  stub.use([
    {
      method: 'POST',
      path: '/v1/auth/nonce',
      reply: (_request, index) => json(200, nonceResult(index + 1, inTenMinutes())),
    },
    { method: 'POST', path: '/v1/auth/apple', reply: post },
    { method: 'POST', path: '/v1/auth/apple/handoff', reply: post },
    { method: 'POST', path: '/v1/auth/google', reply: post },
  ]);
}

function nonceRequests() {
  return stub.requests.filter((request) => request.path === '/v1/auth/nonce');
}

function lastAppleProps(): AppleSignInButtonProps {
  const props = appleSpy.mock.lastCall?.[0];
  if (props === undefined) throw new Error('the Apple button never rendered');
  return props;
}

function lastGoogleProps(): GoogleSignInButtonProps {
  const props = googleSpy.mock.lastCall?.[0];
  if (props === undefined) throw new Error('the Google button never rendered');
  return props;
}

function busy(): boolean {
  return current?.busy ?? false;
}

/** One turn of the event loop, with the updates it brings. */
async function turn(): Promise<void> {
  await act(async () => {
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
  });
}

/** Lets the stubbed requests answer while setTimeout is faked. */
async function settle(): Promise<void> {
  for (let round = 0; round < 10; round += 1) {
    await turn();
  }
}

// A press answers after a count of turns, not after a time, so a busy machine cannot fail a case.
const MAX_TURNS = 200;

/** Runs `check` after each turn of the event loop until it passes; its last failure is thrown. */
async function until(check: () => void): Promise<void> {
  for (let round = 1; round < MAX_TURNS; round += 1) {
    try {
      check();
      return;
    } catch {
      await turn();
    }
  }
  check();
}

async function mounted(intent: SignInIntent = 'sign_in'): Promise<ReturnType<typeof render>> {
  const view = render(<Harness intent={intent} />);
  // Each button is bound on its own render, so a test that presses Google waits for Google too.
  await until(() => {
    expect(lastAppleProps().disabled).toBe(false);
    expect(lastGoogleProps().disabled).toBe(false);
  });
  return view;
}

beforeEach(() => {
  stub = installApiStub([]);
  routes();
  configureTestApiClient();
  appleSpy = vi.spyOn(auth, 'AppleSignInButton');
  googleSpy = vi.spyOn(auth, 'GoogleSignInButton');
  current = null;
  onStart.mockReset();
  onEnded.mockReset();
  onAttempt.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('useProviders', () => {
  it('draws no button the build cannot offer', async () => {
    authFake.scriptAvailability({ apple: false, google: true });
    render(<Harness intent="sign_in" />);
    await until(() => {
      expect(current?.googleButton).not.toBeNull();
    });
    expect(current?.appleButton).toBeNull();
  });

  it('draws no button while the module is not ready', async () => {
    const prepare = vi
      .spyOn(auth, 'prepare')
      .mockRejectedValue(new PlatformNotReadyError('auth', 'prepare'));
    render(<Harness intent="sign_in" />);
    await until(() => {
      expect(nonceRequests()).toHaveLength(1);
    });
    await until(() => {
      expect(prepare).toHaveBeenCalledTimes(1);
    });
    await settle();
    expect(current?.appleButton).toBeNull();
    expect(current?.googleButton).toBeNull();
  });

  it('says its buttons are drawn only once the server has answered', async () => {
    const answer: { ok: boolean } = { ok: false };
    stub.use([
      {
        method: 'POST',
        path: '/v1/auth/nonce',
        reply: (_request, index) =>
          answer.ok
            ? json(200, nonceResult(index + 1, inTenMinutes()))
            : apiError(503, 'unavailable'),
      },
    ]);
    const view = render(<Harness intent="sign_in" />);
    await until(() => {
      expect(current?.appleButton).not.toBeNull();
      expect(nonceRequests()).toHaveLength(1);
    });
    await settle();
    expect(current?.drawn).toBe(false);
    expect(view.container.innerHTML).toBe('');

    answer.ok = true;
    act(() => {
      queryClientFake.setFocused(true);
    });
    await until(() => {
      expect(current?.drawn).toBe(true);
      expect(lastAppleProps().disabled).toBe(false);
    });
  });

  it('asks for a nonce and binds its hash', async () => {
    await mounted();
    expect(nonceRequests()).toHaveLength(1);
    expect(nonceRequests()[0]?.body).toEqual({});
    expect(authFake.calls).toEqual(
      expect.arrayContaining([
        { op: 'mount', provider: 'apple', nonceHash: 'hash-1', state: 'state-1' },
        { op: 'mount', provider: 'google', nonceHash: 'hash-1' },
      ]),
    );
    expect(lastGoogleProps()).toMatchObject({ nonceHash: 'hash-1', disabled: false });
  });

  it('asks for a new nonce when the old one expires', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(T0);
    const expiries = [T0 + NONCE_TTL_MS, T0 + 2 * NONCE_TTL_MS].map((at) =>
      new Date(at).toISOString(),
    );
    stub.use([
      {
        method: 'POST',
        path: '/v1/auth/nonce',
        reply: (_request, index) =>
          json(200, nonceResult(index + 1, expiries[index] ?? inTenMinutes())),
      },
    ]);
    const view = render(<Harness intent="sign_in" />);
    await settle();
    expect(lastAppleProps().nonceHash).toBe('hash-1');
    const node = view.getByTestId('apple');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(NONCE_TTL_MS - 1);
    });
    expect(nonceRequests()).toHaveLength(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    await settle();

    expect(nonceRequests()).toHaveLength(2);
    expect(lastAppleProps()).toMatchObject({ nonceHash: 'hash-2', state: 'state-2' });
    // The same mounted button took the new hash: its element was never replaced.
    expect(view.getByTestId('apple')).toBe(node);
    expect(
      authFake.calls.filter((call) => call.op === 'mount' && call.provider === 'apple'),
    ).toEqual([
      { op: 'mount', provider: 'apple', nonceHash: 'hash-1', state: 'state-1' },
      { op: 'mount', provider: 'apple', nonceHash: 'hash-2', state: 'state-2' },
    ]);
  });

  it.each([
    ['24 days ahead of', 24 * 24 * 3_600_000],
    ['five seconds short of a nonce ahead of', NONCE_TTL_MS - 5_000],
    ['an hour behind', -3_600_000],
    // Longer than a timer can wait, which fires it at once.
    ['30 days behind', -30 * 24 * 3_600_000],
  ])('asks once per nonce life when the device clock is %s the server', async (_name, skewMs) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(T0 + skewMs);
    stub.use([
      {
        method: 'POST',
        path: '/v1/auth/nonce',
        reply: (_request, index) =>
          json(
            200,
            nonceResult(index + 1, new Date(Date.now() - skewMs + NONCE_TTL_MS).toISOString()),
          ),
      },
    ]);
    render(<Harness intent="sign_in" />);
    await settle();
    for (let second = 0; second < 10; second += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000);
      });
      await settle();
    }
    expect(nonceRequests()).toHaveLength(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(NONCE_TTL_MS - 10_001);
    });
    await settle();
    expect(nonceRequests()).toHaveLength(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    await settle();
    expect(nonceRequests()).toHaveLength(2);
    expect(lastAppleProps()).toMatchObject({ nonceHash: 'hash-2', disabled: false });
  });

  it('posts an Apple token with the raw nonce', async () => {
    await mounted();
    act(() => {
      authFake.emitApple({ kind: 'token', idToken: 'fixture-id-token', code: null, name: null });
    });
    await until(() => {
      expect(onAttempt).toHaveBeenCalledTimes(1);
    });

    const post = stub.requests.find((request) => request.path === '/v1/auth/apple');
    expect(post?.body).toEqual({
      idToken: 'fixture-id-token',
      code: null,
      nonce: '1'.repeat(43),
      intent: 'sign_in',
    });
    expect(post?.body).not.toHaveProperty('name');
    expect(onAttempt).toHaveBeenCalledWith({ kind: 'session', info: fixtureSessionInfo() });
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it('keeps the pending credential when sign-up details are needed', async () => {
    routes(apiError(422, 'signup_details_required'));
    await mounted();
    act(() => {
      authFake.emitApple({
        kind: 'token',
        idToken: 'fixture-id-token',
        code: 'fixture-code',
        name: { givenName: 'Fixture', familyName: null },
      });
    });
    await until(() => {
      expect(onAttempt).toHaveBeenCalledTimes(1);
    });
    expect(onAttempt).toHaveBeenCalledWith({
      kind: 'signupRequired',
      pending: {
        kind: 'apple',
        idToken: 'fixture-id-token',
        code: 'fixture-code',
        nonce: '1'.repeat(43),
        name: { givenName: 'Fixture', familyName: null },
      },
    });
    const post = stub.requests.find((request) => request.path === '/v1/auth/apple');
    expect(post?.body).toMatchObject({ name: { givenName: 'Fixture', familyName: null } });
  });

  it('posts the Android hand-off at once', async () => {
    await mounted();
    const code = 'h'.repeat(43);
    act(() => {
      authFake.emitApple({ kind: 'handoff', code });
    });
    await until(() => {
      expect(onAttempt).toHaveBeenCalledTimes(1);
    });
    const post = stub.requests.find((request) => request.path === '/v1/auth/apple/handoff');
    expect(post?.body).toEqual({ code, nonce: '1'.repeat(43), intent: 'sign_in' });
  });

  it('shows a refused Apple callback as the contract maps it', async () => {
    await mounted();
    act(() => {
      authFake.emitApple({ kind: 'server_refused', reason: 'state_invalid' });
    });
    expect(onAttempt).toHaveBeenLastCalledWith({
      kind: 'refused',
      code: 'identity_token_invalid',
      retryAfterSeconds: null,
    });
    await until(() => {
      expect(lastAppleProps()).toMatchObject({ nonceHash: 'hash-2', disabled: false });
    });
    act(() => {
      authFake.emitApple({ kind: 'server_refused', reason: 'signup_limit_reached' });
    });
    expect(onAttempt).toHaveBeenLastCalledWith({
      kind: 'refused',
      code: 'signup_limit_reached',
      retryAfterSeconds: null,
    });
    await until(() => {
      expect(lastAppleProps()).toMatchObject({ nonceHash: 'hash-3', disabled: false });
    });
    act(() => {
      authFake.emitApple({ kind: 'server_refused', reason: 'signups_closed' });
    });
    expect(onAttempt).toHaveBeenLastCalledWith({
      kind: 'refused',
      code: 'signups_closed',
      retryAfterSeconds: null,
    });
    expect(stub.requests.filter((request) => request.path === '/v1/auth/apple')).toEqual([]);
  });

  it('maps provider failures', async () => {
    await mounted();
    act(() => {
      authFake.emitApple({ kind: 'failed', code: 'auth.not_configured' });
    });
    expect(onAttempt).toHaveBeenLastCalledWith({
      kind: 'refused',
      code: 'provider_unavailable',
      retryAfterSeconds: null,
    });
    await until(() => {
      expect(lastGoogleProps()).toMatchObject({ nonceHash: 'hash-2', disabled: false });
    });
    act(() => {
      authFake.emitGoogle({ kind: 'failed', code: 'auth.provider_error' });
    });
    expect(onAttempt).toHaveBeenLastCalledWith({
      kind: 'refused',
      code: 'generic',
      retryAfterSeconds: null,
    });
  });

  it('answers a refused post with its code and wait', async () => {
    routes(apiError(429, 'rate_limited', { retryAfterSeconds: 30 }));
    await mounted();
    act(() => {
      authFake.emitGoogle({ kind: 'token', idToken: 'fixture-id-token' });
    });
    await until(() => {
      expect(onAttempt).toHaveBeenCalledWith({
        kind: 'refused',
        code: 'rate_limited',
        retryAfterSeconds: 30,
      });
    });
  });

  it('says nothing when the person cancels', async () => {
    await mounted();
    act(() => {
      authFake.emitGoogle({ kind: 'cancelled' });
    });
    expect(onAttempt).not.toHaveBeenCalled();
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onEnded).toHaveBeenCalledTimes(1);
    expect(busy()).toBe(false);
  });

  it('ends the busy state after thirty seconds', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(T0);
    render(<Harness intent="sign_in" />);
    await settle();
    expect(lastAppleProps().disabled).toBe(false);

    act(() => {
      lastAppleProps().onStart();
    });
    expect(busy()).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PROVIDER_BUSY_LIMIT_MS - 1);
    });
    expect(busy()).toBe(true);
    expect(onEnded).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(PROVIDER_BUSY_LIMIT_MS).toBe(30_000);
    expect(busy()).toBe(false);
    expect(onEnded).toHaveBeenCalledTimes(1);
    expect(onAttempt).not.toHaveBeenCalled();
  });

  it('ends no attempt once it has stopped', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(T0);
    const view = render(<Harness intent="sign_in" />);
    await settle();
    act(() => {
      lastAppleProps().onStart();
    });
    expect(onStart).toHaveBeenCalledTimes(1);

    view.unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PROVIDER_BUSY_LIMIT_MS);
    });

    expect(onEnded).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('disables the buttons while busy', async () => {
    await mounted();
    act(() => {
      lastGoogleProps().onStart();
    });
    expect(busy()).toBe(true);
    expect(lastAppleProps().disabled).toBe(true);
    expect(lastGoogleProps().disabled).toBe(true);
    // A second press while busy starts nothing.
    act(() => {
      lastAppleProps().onStart();
    });
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it('asks for a new nonce after every attempt', async () => {
    await mounted();
    expect(nonceRequests()).toHaveLength(1);
    act(() => {
      authFake.emitGoogle({ kind: 'cancelled' });
    });
    expect(lastGoogleProps().disabled).toBe(true);
    await until(() => {
      expect(nonceRequests()).toHaveLength(2);
    });
    await until(() => {
      expect(lastGoogleProps()).toMatchObject({ nonceHash: 'hash-2', disabled: false });
    });
  });

  it('posts with the re-authentication intent', async () => {
    await mounted('reauth');
    act(() => {
      authFake.emitGoogle({ kind: 'token', idToken: 'fixture-id-token' });
    });
    await until(() => {
      expect(onAttempt).toHaveBeenCalledTimes(1);
    });
    const post = stub.requests.find((request) => request.path === '/v1/auth/google');
    expect(post?.body).toEqual({
      idToken: 'fixture-id-token',
      nonce: '1'.repeat(43),
      intent: 'reauth',
    });
  });
});
