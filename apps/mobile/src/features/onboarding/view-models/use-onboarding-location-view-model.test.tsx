import type { LocationResult } from '@citizenrun/shared';
import { getListOfficesInfiniteQueryKey, getListOfficesQueryKey } from '@citizenrun/shared/api';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readMeFromCache, writeMeToCache } from '@/features/system';
import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { queryClientFake } from '@/test/platform/query-client';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock, routerCalls } from '@/test/router-mock';

import { useOnboardingLocationViewModel } from './use-onboarding-location-view-model';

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

let stub: ApiStub;

const AT_LOCATION = fixtureMe({ onboardingStep: 'location', onboardedAt: null });
const DONE = fixtureMe({ onboardingStep: 'done' });
const ADDRESS = '100 Fixture Street, Fixture City';

function resultWith(overrides: Partial<LocationResult>): LocationResult {
  return {
    outcome: 'matched',
    territory: null,
    districts: [],
    exactDistrictCount: 0,
    officeCount: 0,
    me: DONE,
    ...overrides,
  };
}

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
  markNavigationReady();
  writeMeToCache(queryClient.get(), AT_LOCATION);
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetRouterMock();
  resetNavigationState();
});

describe('useOnboardingLocationViewModel', () => {
  it('ends sign-up on a match', async () => {
    stub.use([{ method: 'PUT', path: '/v1/me/location', reply: json(200, resultWith({})) }]);
    const client = queryClient.get();
    client.setQueryData(getListOfficesQueryKey(), { items: [], nextCursor: null });
    client.setQueryData(getListOfficesInfiniteQueryKey(), {
      pages: [{ items: [], nextCursor: null }],
      pageParams: [undefined],
    });
    const hook = renderHookWithClient(() => useOnboardingLocationViewModel());

    act(() => {
      hook.result.current.onSubmitAddress(ADDRESS);
    });

    await waitFor(() => {
      expect(readMeFromCache(hook.client)?.onboardingStep).toBe('done');
    });
    await waitFor(() => {
      expect(client.getQueryState(getListOfficesQueryKey())?.isInvalidated).toBe(true);
    });
    expect(client.getQueryState(getListOfficesInfiniteQueryKey())?.isInvalidated).toBe(true);
    expect(hook.result.current.result).toBeNull();
    // Guard row 10 leaves the step; the view-model navigates nowhere
    expect(routerCalls).toEqual([]);
  });

  it('holds the notice for an uncovered territory', async () => {
    stub.use([
      {
        method: 'PUT',
        path: '/v1/me/location',
        reply: json(200, resultWith({ outcome: 'not_covered_yet', territory: 'GU' })),
      },
    ]);
    const hook = renderHookWithClient(() => useOnboardingLocationViewModel());

    act(() => {
      hook.result.current.onSubmitAddress(ADDRESS);
    });
    await waitFor(() => {
      expect(hook.result.current.result).toEqual({ kind: 'notCoveredYet', territory: 'GU' });
    });
    expect(readMeFromCache(hook.client)?.onboardingStep).toBe('location');

    act(() => {
      hook.result.current.onContinueWithoutDistricts();
    });
    expect(readMeFromCache(hook.client)?.onboardingStep).toBe('done');
    expect(routerCalls).toEqual([]);
  });

  it('continues without districts only after the notice', () => {
    const hook = renderHookWithClient(() => useOnboardingLocationViewModel());
    act(() => {
      hook.result.current.onContinueWithoutDistricts();
    });
    expect(readMeFromCache(hook.client)?.onboardingStep).toBe('location');
  });

  it('shows the unavailable screen', async () => {
    stub.use([
      { method: 'PUT', path: '/v1/me/location', reply: apiError(403, 'unavailable_in_state') },
    ]);
    const hook = renderHookWithClient(() => useOnboardingLocationViewModel());

    act(() => {
      hook.result.current.onSubmitAddress(ADDRESS);
    });
    await waitFor(() => {
      expect(hook.result.current.result?.kind).toBe('stateUnavailable');
    });
    const result = hook.result.current.result;
    if (result?.kind !== 'stateUnavailable') throw new Error('expected stateUnavailable');
    expect(result.view).toMatchObject({ signedIn: true, stateCode: null });
    expect(readMeFromCache(hook.client)?.onboardingStep).toBe('location');

    act(() => {
      result.view.onBack();
    });
    expect(hook.result.current.result).toBeNull();
  });

  it('leaves the cached account alone after a refusal', async () => {
    stub.use([
      { method: 'PUT', path: '/v1/me/location', reply: apiError(422, 'address_not_found') },
    ]);
    const hook = renderHookWithClient(() => useOnboardingLocationViewModel());

    act(() => {
      hook.result.current.onSubmitAddress(ADDRESS);
    });
    await waitFor(() => {
      expect(hook.result.current.submit.errorCode).toBe('address_not_found');
    });
    expect(readMeFromCache(hook.client)).toEqual(AT_LOCATION);
  });

  it('skips the step', async () => {
    stub.use([{ method: 'POST', path: '/v1/me/onboarding/skip', reply: json(200, DONE) }]);
    const hook = renderHookWithClient(() => useOnboardingLocationViewModel());

    act(() => {
      hook.result.current.onSkip();
    });
    expect(hook.result.current.skipStatus).toBe('sending');

    await waitFor(() => {
      expect(readMeFromCache(hook.client)?.onboardingStep).toBe('done');
    });
    expect(stub.requests.map((request) => [request.method, request.path, request.body])).toEqual([
      ['POST', '/v1/me/onboarding/skip', { step: 'location' }],
    ]);
    expect(hook.result.current).toMatchObject({ skipStatus: 'idle', skipErrorCode: null });
    expect(routerCalls).toEqual([]);
  });

  it('shows a refused skip', async () => {
    stub.use([
      {
        method: 'POST',
        path: '/v1/me/onboarding/skip',
        reply: apiError(409, 'onboarding_step_mismatch'),
      },
    ]);
    const hook = renderHookWithClient(() => useOnboardingLocationViewModel());

    act(() => {
      hook.result.current.onSkip();
    });

    await waitFor(() => {
      expect(hook.result.current.skipErrorCode).toBe('onboarding_step_mismatch');
    });
    expect(hook.result.current.skipStatus).toBe('idle');
    expect(readMeFromCache(hook.client)?.onboardingStep).toBe('location');
    expect(routerCalls).toEqual([]);
  });

  it('does not skip while offline or while a location is sending', async () => {
    stub.use([
      { method: 'PUT', path: '/v1/me/location', reply: { kind: 'hang' } },
      { method: 'POST', path: '/v1/me/onboarding/skip', reply: json(200, DONE) },
    ]);
    const hook = renderHookWithClient(() => useOnboardingLocationViewModel());
    act(() => {
      hook.result.current.onSubmitAddress(ADDRESS);
    });
    await waitFor(() => {
      expect(stub.requests).toHaveLength(1);
    });
    act(() => {
      hook.result.current.onSkip();
    });
    act(() => {
      queryClientFake.setOnline(false);
    });
    expect(hook.result.current.offline).toBe(true);
    act(() => {
      hook.result.current.onSkip();
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(stub.requests.map((request) => request.path)).toEqual(['/v1/me/location']);
    expect(hook.result.current.skipStatus).toBe('idle');
  });

  it('goes back to the issues', () => {
    const hook = renderHookWithClient(() => useOnboardingLocationViewModel());
    act(() => {
      hook.result.current.onBack();
    });
    expect(routerCalls).toEqual([{ op: 'replace', path: '/onboarding/issues' }]);
  });
});
