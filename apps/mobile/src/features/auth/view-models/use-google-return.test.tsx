import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { handConfirmed, handedToSignIn, handToSignIn, takeConfirmed } from '@/lib/google-answer';
import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { getSessionPresence, resetSessionPresence } from '@/lib/session-state';
import { fixtureSessionInfo } from '@/lib/view-models/__fixtures__/common';
import { storage } from '@/platform/storage';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { authFake } from '@/test/platform/auth';
import { storageFake } from '@/test/platform/storage';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock, routerCalls } from '@/test/router-mock';

import { keepGoogleRedirect } from '../data/google-return';
import type { SignInIntent } from '../data/sign-in-requests';

import { useGoogleReturn } from './use-google-return';

// The system feature's index loads its screens: the web builds of these two libraries, as its own tests use.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));
vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));

const TOKEN = { kind: 'token', idToken: 'fixture-id-token' } as const;
const NONCE = 'n'.repeat(43);

let stub: ApiStub;

function answer(reply: StubReply): void {
  stub.use([{ method: 'POST', path: '/v1/auth/google', reply }]);
}

/** What was kept as the page was left for Google. */
function left(intent: SignInIntent, back: string | null, confirms?: string): void {
  storageFake.seed({
    'google.redirect': {
      nonce: NONCE,
      nonceHash: 'fixture-hash',
      state: 'fixture-state',
      intent,
      back,
      ...(confirms === undefined ? {} : { confirms }),
      startedAt: new Date().toISOString(),
    },
  });
}

beforeEach(() => {
  stub = installApiStub([]);
  answer(json(200, fixtureSessionInfo()));
  configureTestApiClient();
  markNavigationReady();
});

afterEach(() => {
  handToSignIn(null);
  handConfirmed(null);
  vi.unstubAllGlobals();
  resetRouterMock();
  resetNavigationState();
  resetSessionPresence();
});

describe('keepGoogleRedirect', () => {
  const KEPT = { nonce: NONCE, nonceHash: 'fixture-hash', state: 'fixture-state' };

  it.each([
    ['/activity', '/activity'],
    ['activity', null],
    ['//other.example', null],
    ['https://other.example', null],
  ])('goes on after %s at %s', (back, kept) => {
    keepGoogleRedirect(KEPT, { intent: 'sign_in', back, confirms: null });
    expect(storage.get('google.redirect')).toMatchObject({ ...KEPT, back: kept });
  });
});

describe('useGoogleReturn', () => {
  it('hands a sign-in to its screen, with the page it was for', () => {
    left('sign_in', '/office/one');
    authFake.scriptGoogleReturn(TOKEN);
    renderHookWithClient(useGoogleReturn);
    expect(handedToSignIn()).toEqual({
      intent: 'sign_in',
      back: '/office/one',
      confirms: null,
      nonce: NONCE,
      result: TOKEN,
    });
    expect(routerCalls).toEqual([{ op: 'replace', path: '/sign-in?next=%2Foffice%2Fone' }]);
    expect(stub.requests).toEqual([]);
    // What the answer was checked against is good once.
    expect(storageFake.calls).toContainEqual({ op: 'remove', key: 'google.redirect' });
  });

  it('leads to sign-in where somebody opens the address by itself', () => {
    renderHookWithClient(useGoogleReturn);
    expect(handedToSignIn()).toBeNull();
    expect(routerCalls).toEqual([{ op: 'replace', path: '/sign-in' }]);
  });

  it('signs in again here and leads back to the page that asked', async () => {
    left('reauth', '/settings/account');
    authFake.scriptGoogleReturn(TOKEN);
    renderHookWithClient(useGoogleReturn);
    await waitFor(() => {
      expect(routerCalls).toEqual([{ op: 'replace', path: '/settings/account' }]);
    });
    const sent = stub.requests.filter(({ path }) => path === '/v1/auth/google');
    expect(sent.map(({ body }) => body)).toEqual([
      { idToken: 'fixture-id-token', nonce: NONCE, intent: 'reauth' },
    ]);
    expect(getSessionPresence()).toBe('present');
  });

  it('signs in for one thing, which the page that asked finishes', async () => {
    left('reauth', '/settings/account', 'google');
    authFake.scriptGoogleReturn(TOKEN);
    renderHookWithClient(useGoogleReturn);
    await waitFor(() => {
      expect(routerCalls).toEqual([{ op: 'replace', path: '/settings/account' }]);
    });
    const [sent] = stub.requests.filter(({ path }) => path === '/v1/auth/google');
    expect(sent?.body).toMatchObject({ intent: 'reauth', confirms: 'google' });
    expect(takeConfirmed('/settings/account')).toBe('google');
  });

  it('finishes nothing where signing in again failed', async () => {
    left('reauth', '/settings/account', 'google');
    answer(apiError(403, 'reauth_mismatch'));
    authFake.scriptGoogleReturn(TOKEN);
    const hook = renderHookWithClient(useGoogleReturn);
    await waitFor(() => {
      expect(hook.result.current.notice?.code).toBe('reauth_mismatch');
    });
    expect(takeConfirmed('/settings/account')).toBeNull();
  });

  it('says why signing in again failed, and leads back', async () => {
    left('reauth', '/settings/account');
    answer(apiError(403, 'reauth_mismatch'));
    authFake.scriptGoogleReturn(TOKEN);
    const hook = renderHookWithClient(useGoogleReturn);
    await waitFor(() => {
      expect(hook.result.current.notice).toEqual({
        code: 'reauth_mismatch',
        retryAfterSeconds: null,
      });
    });
    expect(routerCalls).toEqual([]);
    act(() => {
      hook.result.current.onBack();
    });
    expect(routerCalls).toEqual([{ op: 'replace', path: '/settings/account' }]);
  });

  it('leads back without a word where the person changed their mind', () => {
    left('reauth', '/settings/account');
    authFake.scriptGoogleReturn({ kind: 'cancelled' });
    renderHookWithClient(useGoogleReturn);
    expect(routerCalls).toEqual([{ op: 'replace', path: '/settings/account' }]);
    expect(stub.requests).toEqual([]);
  });

  it('sends no answer that was not asked for here', () => {
    // Nothing is kept: the module says that the state does not fit.
    authFake.scriptGoogleReturn({ kind: 'failed', code: 'auth.state_mismatch' });
    renderHookWithClient(useGoogleReturn);
    expect(handedToSignIn()?.result).toEqual({ kind: 'failed', code: 'auth.state_mismatch' });
    expect(stub.requests).toEqual([]);
  });
});
