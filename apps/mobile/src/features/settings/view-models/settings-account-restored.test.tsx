import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadAuthSheets } from '@/features/auth';
import { readMeFromCache, writeMeToCache } from '@/features/system';
import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { fixtureMe, fixtureSessionInfo } from '@/lib/view-models/__fixtures__/common';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { authFake } from '@/test/platform/auth';
import { sessionFake } from '@/test/platform/session';
import { renderWithProviders, setViewport } from '@/test/render';

import { SettingsAccountScreen } from '../screens/settings-account-screen';

vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));
vi.mock('expo-splash-screen', () => ({ hideAsync: () => Promise.resolve() }));
// The module builds of these two libraries are the ones that run on the web, as the screen's own test uses.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

const ADD_SHEET = 'auth.add-email-sheet';
const REAUTH_SHEET = 'auth.reauth-sheet';
const NEW_EMAIL = 'new@example.test';
const PENDING = 'p'.repeat(43);
const NO_EMAIL = fixtureMe({ email: null, signInMethods: ['apple'] });
const WITH_EMAIL = fixtureMe({ email: NEW_EMAIL, signInMethods: ['apple', 'email'] });

let stub: ApiStub;

/** The server of a session that a key restored: it adds no email until the user signs in again. */
function serve(afterSignIn: StubReply): void {
  stub.use([
    {
      method: 'POST',
      path: '/v1/auth/email/start',
      reply: json(200, {
        pendingToken: PENDING,
        expiresAt: '2027-01-15T12:10:00.000Z',
        resendAvailableAt: '2020-01-01T00:00:00.000Z',
      }),
    },
    {
      method: 'POST',
      path: '/v1/auth/email/verify',
      reply: (_request, index) =>
        index === 0 ? apiError(403, 'recent_sign_in_required') : afterSignIn,
    },
    {
      method: 'POST',
      path: '/v1/auth/nonce',
      reply: json(200, {
        nonce: 'n'.repeat(43),
        nonceHash: 'h'.repeat(43),
        state: 's'.repeat(43),
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      }),
    },
    {
      method: 'POST',
      path: '/v1/auth/apple',
      reply: json(200, fixtureSessionInfo({ me: NO_EMAIL })),
    },
  ]);
}

function verifications(): unknown[] {
  return stub.requests
    .filter((request) => request.path === '/v1/auth/email/verify')
    .map((request) => request.body);
}

function type(testID: string, value: string): void {
  fireEvent.change(screen.getByTestId(testID), { target: { value } });
}

/** Asks for the code, types it and is told to sign in again. */
async function toReauth(): Promise<void> {
  writeMeToCache(queryClient.get(), NO_EMAIL);
  renderWithProviders(
    <QueryClientProvider client={queryClient.get()}>
      <SettingsAccountScreen />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByTestId('settings.account-add-email'));
  type('auth.email-field', NEW_EMAIL);
  fireEvent.click(screen.getByTestId('auth.email-continue'));
  await screen.findByTestId('auth.code-field');
  type('auth.code-field', '123456');
  fireEvent.click(screen.getByTestId('auth.code-verify'));
  await screen.findByTestId(REAUTH_SHEET);
}

async function signInWithApple(): Promise<void> {
  await waitFor(() => {
    expect(authFake.calls).toContainEqual(expect.objectContaining({ op: 'mount' }));
  });
  act(() => {
    authFake.emitApple({ kind: 'token', idToken: 'fixture-id-token', code: null, name: null });
  });
}

beforeAll(async () => {
  await loadAuthSheets();
});

beforeEach(() => {
  setViewport(390, 844);
  stub = installApiStub([]);
  configureTestApiClient();
  markNavigationReady();
  setSessionPresence('present');
});

afterEach(() => {
  resetSessionPresence();
  resetNavigationState();
  vi.unstubAllGlobals();
});

describe('adding an email in a restored session', () => {
  it('asks for a new sign-in, then sends the same code once more', async () => {
    serve(json(200, fixtureSessionInfo({ token: null, me: WITH_EMAIL })));
    await toReauth();
    // One sheet at a time.
    await waitFor(() => {
      expect(screen.queryByTestId(ADD_SHEET)).toBeNull();
    });

    await signInWithApple();

    await waitFor(() => {
      expect(readMeFromCache(queryClient.get())?.email).toBe(NEW_EMAIL);
    });
    const sent = { pendingToken: PENDING, code: '123456', intent: 'add_email' };
    expect(verifications()).toEqual([sent, sent]);
    expect(sessionFake.calls.filter((call) => call.op === 'adopt')).toHaveLength(1);
    await waitFor(() => {
      expect(screen.queryByTestId(REAUTH_SHEET)).toBeNull();
      expect(screen.queryByTestId(ADD_SHEET)).toBeNull();
    });
    expect(screen.getByTestId('settings.account-email').textContent).toBe(NEW_EMAIL);
  });

  it('gives the code back when the sign-in is closed', async () => {
    serve(json(200, fixtureSessionInfo({ token: null, me: WITH_EMAIL })));
    await toReauth();

    fireEvent.click(screen.getByTestId(`${REAUTH_SHEET}-grabber`));

    const field = await screen.findByTestId<HTMLInputElement>('auth.code-field');
    expect(field.value).toBe('123456');
    expect(verifications()).toHaveLength(1);
  });

  it('says so when the code ran out meanwhile', async () => {
    serve(apiError(422, 'code_expired'));
    await toReauth();
    await signInWithApple();
    await waitFor(() => {
      expect(verifications()).toHaveLength(2);
    });
    expect((await screen.findByTestId(ADD_SHEET)).textContent).toContain('expired');
    expect(readMeFromCache(queryClient.get())?.email).toBeNull();
  });
});
