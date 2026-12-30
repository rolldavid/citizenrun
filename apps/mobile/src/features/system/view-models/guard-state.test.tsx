import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetNavigationState, setRevealShowing } from '@/lib/navigation';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock, setRoute } from '@/test/router-mock';

import { resetSystemState, setBoot } from '../data/system-state';

import { useGuardState } from './guard-state';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));

beforeEach(() => {
  installApiStub([
    { method: 'GET', path: '/v1/me', reply: json(200, fixtureMe({ onboardingStep: 'done' })) },
  ]);
  configureTestApiClient();
  setBoot('ready');
  setSessionPresence('present');
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetRouterMock();
  resetNavigationState();
  resetSessionPresence();
  resetSystemState();
});

describe('useGuardState', () => {
  it('keeps the person on the step while the reveal shows', async () => {
    setRoute('/onboarding/location');
    act(() => {
      setRevealShowing(true);
    });
    const hook = renderHookWithClient(() => useGuardState());
    await waitFor(() => {
      expect(hook.result.current.me?.onboardingStep).toBe('done');
    });
    expect(hook.result.current.input.revealShowing).toBe(true);
    expect(hook.result.current.result).toEqual({ kind: 'stay' });

    act(() => {
      setRevealShowing(false);
    });
    expect(hook.result.current.input.revealShowing).toBe(false);
    expect(hook.result.current.result).toEqual({ kind: 'redirect', to: '/explore' });
  });
});
