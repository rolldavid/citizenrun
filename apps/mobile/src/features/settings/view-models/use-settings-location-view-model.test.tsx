import type { LocationResult, Me } from '@citizenrun/shared';
import { getGetMeQueryKey } from '@citizenrun/shared/api';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FIXTURE_DISTRICTS } from '@/features/onboarding/fixtures';
import { readMeFromCache, useRootViewModel, writeMeToCache } from '@/features/system';
import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import type { ViewState } from '@/lib/view-state';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { queryClientFake } from '@/test/platform/query-client';
import { sessionFake } from '@/test/platform/session';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock } from '@/test/router-mock';

import { useSettingsLocationViewModel } from './use-settings-location-view-model';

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

const SET: Me['location'] = {
  isSet: true,
  precision: 'exact',
  districtCount: 4,
  bbox: null,
  placeName: 'Fixture City',
  officeCount: 38,
  needsConfirmation: false,
};
const WITH_PLACE = fixtureMe({ location: SET });
const ADDRESS = '100 Fixture Street, Fixture City';

let stub: ApiStub;

function dataOf<D>(view: ViewState<D>): D {
  if (view.status !== 'ready') throw new Error(`expected ready, got ${view.status}`);
  return view.data;
}

function mount(me: Me | null = WITH_PLACE) {
  if (me !== null) writeMeToCache(queryClient.get(), me);
  return renderHookWithClient(() => useSettingsLocationViewModel());
}

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
  markNavigationReady();
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetRouterMock();
  resetNavigationState();
});

describe('useSettingsLocationViewModel', () => {
  it('shows the current location', () => {
    const hook = mount();
    expect(hook.result.current).toMatchObject({ status: 'ready', stale: false });
    const data = dataOf(hook.result.current);
    expect(data.location).toEqual(SET);
    expect(data).toMatchObject({ result: null, removeStatus: 'idle' });
    expect(data.device).toEqual({
      supported: true,
      settingsSupported: true,
      status: 'idle',
      failure: null,
    });
  });

  it('saves new districts', async () => {
    const saved = fixtureMe({ location: { ...SET, districtCount: 4, officeCount: 12 } });
    const answer: LocationResult = {
      outcome: 'matched',
      territory: null,
      districts: FIXTURE_DISTRICTS,
      exactDistrictCount: 3,
      officeCount: 12,
      me: saved,
    };
    stub.use([{ method: 'PUT', path: '/v1/me/location', reply: json(200, answer) }]);
    const hook = mount(fixtureMe());

    act(() => {
      dataOf(hook.result.current).onSubmitAddress(ADDRESS);
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).result).toEqual({
        kind: 'saved',
        districts: FIXTURE_DISTRICTS,
        officeCount: 12,
      });
    });
    expect(readMeFromCache(hook.client)).toEqual(saved);
    expect(dataOf(hook.result.current).location).toEqual(saved.location);
    expect(stub.requests.map((request) => request.body)).toEqual([{ address: ADDRESS }]);
  });

  it('takes a plain ZIP code as it takes an address', async () => {
    const districts = FIXTURE_DISTRICTS.map((item, index) => ({
      ...item,
      approximate: index > 0,
    }));
    const saved = fixtureMe({
      location: { ...SET, precision: 'approx', districtCount: 4, officeCount: 3 },
    });
    const answer: LocationResult = {
      outcome: 'matched',
      territory: null,
      districts,
      exactDistrictCount: 1,
      officeCount: 3,
      me: saved,
    };
    stub.use([{ method: 'PUT', path: '/v1/me/location', reply: json(200, answer) }]);
    const hook = mount(fixtureMe());

    act(() => {
      dataOf(hook.result.current).onSubmitAddress('00001');
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).result).toEqual({
        kind: 'saved',
        districts,
        officeCount: 3,
      });
    });
    // The page says that the place is approximate, by the precision the answer brings.
    expect(dataOf(hook.result.current).location.precision).toBe('approx');
    expect(stub.requests.map((request) => request.body)).toEqual([{ address: '00001' }]);
  });

  it('shows an uncovered territory and the account without districts', async () => {
    const cleared = fixtureMe();
    stub.use([
      {
        method: 'PUT',
        path: '/v1/me/location',
        reply: json(200, {
          outcome: 'not_covered_yet',
          territory: 'PR',
          districts: [],
          exactDistrictCount: 0,
          officeCount: 0,
          me: cleared,
        }),
      },
    ]);
    const hook = mount();

    act(() => {
      dataOf(hook.result.current).onSubmitAddress(ADDRESS);
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).result).toEqual({
        kind: 'notCoveredYet',
        territory: 'PR',
      });
    });
    expect(readMeFromCache(hook.client)).toEqual(cleared);
  });

  it('shows the unavailable screen and goes back from it', async () => {
    stub.use([
      { method: 'PUT', path: '/v1/me/location', reply: apiError(403, 'unavailable_in_state') },
    ]);
    const hook = mount();

    act(() => {
      dataOf(hook.result.current).onSubmitAddress(ADDRESS);
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).result?.kind).toBe('stateUnavailable');
    });
    const result = dataOf(hook.result.current).result;
    if (result?.kind !== 'stateUnavailable') throw new Error('expected stateUnavailable');
    expect(result.view).toMatchObject({ signedIn: true, stateCode: null });
    act(() => {
      result.view.onBack();
    });
    expect(dataOf(hook.result.current).result).toBeNull();
    expect(readMeFromCache(hook.client)).toEqual(WITH_PLACE);
  });

  it('removes the location', async () => {
    stub.use([
      { method: 'DELETE', path: '/v1/me/location', reply: { kind: 'empty', status: 204 } },
    ]);
    const hook = mount();

    act(() => {
      dataOf(hook.result.current).onRemove();
    });
    expect(dataOf(hook.result.current).removeStatus).toBe('sending');
    await waitFor(() => {
      expect(dataOf(hook.result.current).removeStatus).toBe('removed');
    });
    expect(dataOf(hook.result.current).result).toBeNull();
    await waitFor(() => {
      expect(hook.client.getQueryState(getGetMeQueryKey())?.isInvalidated).toBe(true);
    });
    expect(stub.requests.map((request) => [request.method, request.path])).toEqual([
      ['DELETE', '/v1/me/location'],
    ]);
  });

  it('starts over after a removal with the next location request', async () => {
    stub.use([
      { method: 'DELETE', path: '/v1/me/location', reply: { kind: 'empty', status: 204 } },
      { method: 'PUT', path: '/v1/me/location', reply: apiError(422, 'address_not_found') },
    ]);
    const hook = mount();
    act(() => {
      dataOf(hook.result.current).onRemove();
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).removeStatus).toBe('removed');
    });

    act(() => {
      dataOf(hook.result.current).onSubmitAddress(ADDRESS);
    });
    expect(dataOf(hook.result.current).removeStatus).toBe('idle');
    await waitFor(() => {
      expect(dataOf(hook.result.current).submit.errorCode).toBe('address_not_found');
    });
  });

  it('shows a failed removal', async () => {
    stub.use([
      {
        method: 'DELETE',
        path: '/v1/me/location',
        reply: apiError(429, 'rate_limited', { retryAfterSeconds: 60 }),
      },
    ]);
    const hook = mount();

    act(() => {
      dataOf(hook.result.current).onRemove();
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).submit.errorCode).toBe('rate_limited');
    });
    expect(dataOf(hook.result.current).removeStatus).toBe('idle');
    expect(dataOf(hook.result.current).submit.retryAfterSeconds).toBe(60);
    expect(readMeFromCache(hook.client)).toEqual(WITH_PLACE);
  });

  it('shows any other failed removal as generic', async () => {
    stub.use([{ method: 'DELETE', path: '/v1/me/location', reply: apiError(503, 'unavailable') }]);
    const hook = mount();

    act(() => {
      dataOf(hook.result.current).onRemove();
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).submit).toEqual({
        status: 'idle',
        errorCode: 'generic',
        retryAfterSeconds: null,
      });
    });
    expect(dataOf(hook.result.current).removeStatus).toBe('idle');
  });

  it('writes nothing while stale', async () => {
    const hook = mount();
    act(() => {
      queryClientFake.setOnline(false);
    });
    expect(hook.result.current).toMatchObject({ status: 'ready', stale: true });

    act(() => {
      const data = dataOf(hook.result.current);
      data.onRemove();
      data.onSubmitAddress(ADDRESS);
      data.onUseDevice();
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(stub.requests).toEqual([]);
    expect(dataOf(hook.result.current).removeStatus).toBe('idle');
  });

  it('shows the generic states', async () => {
    const hook = mount(null);
    expect(hook.result.current.status).toBe('loading');
    act(() => {
      queryClientFake.setOnline(false);
    });
    expect(hook.result.current.status).toBe('offline');
    hook.unmount();

    act(() => {
      queryClientFake.setOnline(true);
    });
    queryClient.get().clear();
    // A stored session, so the root view-model starts and Me is asked
    sessionFake.scriptPresence('present');
    stub.use([{ method: 'GET', path: '/v1/me', reply: apiError(500, 'internal') }]);
    const failed = renderHookWithClient(() => {
      useRootViewModel();
      return useSettingsLocationViewModel();
    });
    await waitFor(() => {
      expect(failed.result.current).toMatchObject({ status: 'error', code: 'internal' });
    });
  });
});
