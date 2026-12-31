import { MAP_LEGEND } from '@citizenrun/shared';
import type { LocationResult, MapMeta } from '@citizenrun/shared';
import {
  getGetMeQueryKey,
  getGetMyDistrictsQueryKey,
  getListOfficesInfiniteQueryKey,
  getListOfficesQueryKey,
} from '@citizenrun/shared/api';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readMeFromCache, writeMeToCache } from '@/features/system';
import { markNavigationReady, resetNavigationState, useRevealShowing } from '@/lib/navigation';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { queryClientFake } from '@/test/platform/query-client';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock, routerCalls } from '@/test/router-mock';

import {
  FIXTURE_REVEAL_APPROXIMATE,
  FIXTURE_REVEAL_DISTRICTS,
  fixtureLocationResult,
} from './__fixtures__/reveal-districts';
import type { OnboardingLocationViewModel } from './location.types';
import type { DistrictRevealViewModel } from './reveal.types';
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
const ZIP = '00001';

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
      hook.result.current.onSubmitZip(ZIP);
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
      hook.result.current.onSubmitZip(ZIP);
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
      hook.result.current.onSubmitZip(ZIP);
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

  it('sends nothing for a text that is no ZIP code', () => {
    const hook = renderHookWithClient(() => useOnboardingLocationViewModel());
    for (const text of ['', '1234', '123456', '100 Fixture Street', '00001-12']) {
      act(() => {
        expect(hook.result.current.onSubmitZip(text), text).toBe(false);
      });
    }
    expect(stub.requests).toEqual([]);
    expect(hook.result.current.submit.status).toBe('idle');
  });

  it('drops what was said of a ZIP code once another is typed, and asks for no suggestion', async () => {
    stub.use([
      { method: 'PUT', path: '/v1/me/location', reply: apiError(422, 'address_not_found') },
    ]);
    const hook = renderHookWithClient(() => useOnboardingLocationViewModel());
    act(() => {
      hook.result.current.onSubmitZip(ZIP);
    });
    await waitFor(() => {
      expect(hook.result.current.submit.errorCode).toBe('address_not_found');
    });
    act(() => {
      hook.result.current.onZipChange();
    });
    expect(hook.result.current.submit.errorCode).toBeNull();
    expect(stub.requests.map((request) => request.path)).toEqual(['/v1/me/location']);
  });

  it('leaves the cached account alone after a refusal', async () => {
    stub.use([
      { method: 'PUT', path: '/v1/me/location', reply: apiError(422, 'address_not_found') },
    ]);
    const hook = renderHookWithClient(() => useOnboardingLocationViewModel());

    act(() => {
      hook.result.current.onSubmitZip(ZIP);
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
      hook.result.current.onSubmitZip(ZIP);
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

/** E-TILE-05 as the stub answers it. */
const MAP_META: MapMeta = {
  tileVersion: 'ab12cd34',
  styles: {
    light: 'https://api.example.test/map/style-light.json',
    dark: 'https://api.example.test/map/style-dark.json',
  },
  sources: [],
  clusterBelowZoom: 11,
  legend: {
    opportunity: [...MAP_LEGEND.opportunity],
    ease: [...MAP_LEGEND.ease],
    payBandsCents: [...MAP_LEGEND.payBandsCents],
    deadlineDays: [...MAP_LEGEND.deadlineDays],
  },
};

/** A match with the fourteen exact districts and two approximate ones; the account is at 'done'. */
const REVEAL_RESULT: LocationResult = {
  ...fixtureLocationResult(
    [...FIXTURE_REVEAL_DISTRICTS, ...FIXTURE_REVEAL_APPROXIMATE],
    38,
    'exact',
  ),
  me: DONE,
};

function revealOf(vm: OnboardingLocationViewModel): DistrictRevealViewModel {
  if (vm.result?.kind !== 'reveal')
    throw new Error(`expected the reveal, got ${vm.result?.kind ?? 'none'}`);
  return vm.result.reveal;
}

/** The step's view-model with the reveal flag beside it, and every value the flag took. */
function mountWithFlag() {
  const flags: boolean[] = [];
  const hook = renderHookWithClient(() => {
    const showing = useRevealShowing();
    flags.push(showing);
    return { vm: useOnboardingLocationViewModel(), showing };
  });
  return Object.assign(hook, { flags });
}

function answerReveal(meta: ReturnType<typeof json> = json(200, MAP_META)): void {
  stub.use([
    { method: 'PUT', path: '/v1/me/location', reply: json(200, REVEAL_RESULT) },
    { method: 'GET', path: '/v1/map/meta', reply: meta },
  ]);
}

describe('useOnboardingLocationViewModel and the district reveal', () => {
  it('an exact match shows the reveal and keeps the person on the step', async () => {
    answerReveal();
    const hook = mountWithFlag();

    act(() => {
      hook.result.current.vm.onSubmitZip(ZIP);
    });
    await waitFor(() => {
      expect(hook.result.current.vm.result?.kind).toBe('reveal');
    });
    expect(hook.result.current.showing).toBe(true);
    const reveal = revealOf(hook.result.current.vm);
    expect(reveal).toMatchObject({
      exactDistrictCount: 14,
      officeCount: 38,
      precision: 'exact',
      sequence: true,
    });
    expect(reveal.districts).toHaveLength(14);
    expect(reveal.mayInclude).toHaveLength(2);
    await waitFor(() => {
      expect(revealOf(hook.result.current.vm).map).toEqual({
        status: 'ready',
        styleUrl: 'https://api.example.test/map/style-light.json?v=ab12cd34',
        styleUrlDark: 'https://api.example.test/map/style-dark.json?v=ab12cd34',
        sources: [],
      });
    });
    // The answer's account is held, not cached, so the guard does not leave the step.
    expect(readMeFromCache(hook.client)?.onboardingStep).toBe('location');
    expect(routerCalls).toEqual([]);
  });

  it('See them moves on through the guard', async () => {
    answerReveal();
    const hook = mountWithFlag();
    act(() => {
      hook.result.current.vm.onSubmitZip(ZIP);
    });
    await waitFor(() => {
      expect(hook.result.current.vm.result?.kind).toBe('reveal');
    });
    const spy = vi.spyOn(hook.client, 'invalidateQueries');

    act(() => {
      revealOf(hook.result.current.vm).onDone();
    });

    expect(readMeFromCache(hook.client)?.onboardingStep).toBe('done');
    const keys = spy.mock.calls.map(([filters]) => filters?.queryKey);
    expect(keys).toContainEqual(getGetMeQueryKey());
    expect(keys).toContainEqual(getListOfficesQueryKey());
    expect(keys).toContainEqual(getGetMyDistrictsQueryKey());
    expect(hook.result.current.showing).toBe(false);
    // Guard row 10 leaves the step; the view-model navigates nowhere.
    expect(routerCalls).toEqual([]);

    const calls = spy.mock.calls.length;
    writeMeToCache(hook.client, AT_LOCATION);
    act(() => {
      revealOf(hook.result.current.vm).onDone();
    });
    expect(spy.mock.calls).toHaveLength(calls);
    expect(readMeFromCache(hook.client)?.onboardingStep).toBe('location');
    expect(hook.result.current.showing).toBe(false);
    spy.mockRestore();
  });

  it('no exact district skips the reveal', async () => {
    stub.use([
      {
        method: 'PUT',
        path: '/v1/me/location',
        reply: json(200, {
          ...REVEAL_RESULT,
          districts: FIXTURE_REVEAL_APPROXIMATE,
          exactDistrictCount: 0,
        }),
      },
    ]);
    const hook = mountWithFlag();
    act(() => {
      hook.result.current.vm.onSubmitZip(ZIP);
    });
    await waitFor(() => {
      expect(readMeFromCache(hook.client)?.onboardingStep).toBe('done');
    });
    expect(hook.result.current.vm.result).toBeNull();
    expect(hook.flags.every((flag) => !flag)).toBe(true);
    expect(stub.requests.map((request) => request.path)).toEqual(['/v1/me/location']);
  });

  it('not covered is unchanged', async () => {
    stub.use([
      {
        method: 'PUT',
        path: '/v1/me/location',
        reply: json(
          200,
          resultWith({
            outcome: 'not_covered_yet',
            territory: 'PR',
            districts: FIXTURE_REVEAL_DISTRICTS.slice(0, 2),
            exactDistrictCount: 2,
          }),
        ),
      },
    ]);
    const hook = mountWithFlag();
    act(() => {
      hook.result.current.vm.onSubmitZip(ZIP);
    });
    await waitFor(() => {
      expect(hook.result.current.vm.result).toEqual({ kind: 'notCoveredYet', territory: 'PR' });
    });
    expect(hook.flags.every((flag) => !flag)).toBe(true);
    expect(readMeFromCache(hook.client)?.onboardingStep).toBe('location');
  });

  it('leaving clears the flag', async () => {
    answerReveal();
    const hook = mountWithFlag();
    act(() => {
      hook.result.current.vm.onSubmitZip(ZIP);
    });
    await waitFor(() => {
      expect(hook.result.current.showing).toBe(true);
    });

    hook.unmount();

    const after = renderHookWithClient(() => useRevealShowing());
    expect(after.result.current).toBe(false);
    expect(readMeFromCache(hook.client)?.onboardingStep).toBe('location');
  });

  it('a map failure never blocks sign-up', async () => {
    answerReveal(apiError(500, 'internal'));
    const hook = mountWithFlag();
    act(() => {
      hook.result.current.vm.onSubmitZip(ZIP);
    });
    await waitFor(() => {
      expect(revealOf(hook.result.current.vm).map.status).toBe('error');
    });
    expect(revealOf(hook.result.current.vm).map).toMatchObject({
      styleUrl: null,
      styleUrlDark: null,
    });
    // The rows and counts are there without the map.
    expect(revealOf(hook.result.current.vm).rows).toHaveLength(14);

    act(() => {
      revealOf(hook.result.current.vm).onDone();
    });
    expect(readMeFromCache(hook.client)?.onboardingStep).toBe('done');
    expect(hook.result.current.showing).toBe(false);
  });

  it('the ZIP code goes in the request body alone, and is held nowhere', async () => {
    answerReveal();
    const hook = mountWithFlag();

    act(() => {
      expect(hook.result.current.vm.onSubmitZip(' 00001-1234 ')).toBe(true);
    });
    await waitFor(() => {
      expect(hook.result.current.vm.result?.kind).toBe('reveal');
    });
    await waitFor(() => {
      expect(revealOf(hook.result.current.vm).map.status).toBe('ready');
    });
    // The five digits are all that is sent, and no point goes with them.
    expect(stub.requests.find((request) => request.method === 'PUT')?.body).toEqual({
      address: '00001',
    });
    expect(stub.requests.every((request) => !request.path.includes('00001'))).toBe(true);
    const text = JSON.stringify(hook.result.current.vm);
    expect(text).not.toContain('00001-');
    expect(text).not.toContain('"00001"');
  });
});
