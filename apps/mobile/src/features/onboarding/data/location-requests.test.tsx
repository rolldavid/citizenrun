import {
  getGetMeQueryKey,
  getGetMyDistrictsQueryKey,
  getListExploreInfiniteQueryKey,
  getListOfficesInfiniteQueryKey,
  getListOfficesQueryKey,
} from '@citizenrun/shared/api';
import { act, cleanup, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';

import {
  invalidateAfterLocationChange,
  useRecordAdultSignal,
  useSetLocation,
  useSuggestAddresses,
} from './location-requests';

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

const MARKER_STREET = 'Marker Street 4242';
const MARKER_LAT = 12.3456;
const ME = fixtureMe({ onboardingStep: 'done' });
const RESULT = {
  outcome: 'matched',
  territory: null,
  districts: [],
  exactDistrictCount: 0,
  officeCount: 0,
  me: ME,
};

let stub: ApiStub;

beforeEach(() => {
  stub = installApiStub([
    {
      method: 'POST',
      path: '/v1/geo/autocomplete',
      reply: json(200, { items: [], nextCursor: null, attribution: null }),
    },
    { method: 'PUT', path: '/v1/me/location', reply: json(200, RESULT) },
    { method: 'POST', path: '/v1/me/age', reply: json(200, ME) },
  ]);
  configureTestApiClient();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function mount() {
  return renderHookWithClient(() => ({
    suggest: useSuggestAddresses(),
    setLocation: useSetLocation(),
    recordAdultSignal: useRecordAdultSignal(),
  }));
}

/** Everything the two caches hold, as text. */
function cachedText(hook: ReturnType<typeof mount>): string {
  const queries = hook.client
    .getQueryCache()
    .getAll()
    .map((query) => ({ key: query.queryKey, data: query.state.data }));
  const mutations = hook.client
    .getMutationCache()
    .getAll()
    .map((mutation) => ({
      key: mutation.options.mutationKey,
      variables: mutation.state.variables,
    }));
  return JSON.stringify({ queries, mutations });
}

describe('location requests', () => {
  it('sends the suggestion text in the body', async () => {
    const hook = mount();
    let outcome: Awaited<ReturnType<typeof hook.result.current.suggest>> | undefined;
    await act(async () => {
      outcome = await hook.result.current.suggest('Fixt');
    });

    expect(outcome).toEqual({
      ok: true,
      value: { items: [], nextCursor: null, attribution: null },
    });
    expect(stub.requests).toHaveLength(1);
    expect(stub.requests[0]).toMatchObject({
      method: 'POST',
      path: '/v1/geo/autocomplete',
      query: {},
      body: { q: 'Fixt', kind: 'address' },
    });
  });

  it('sends a point in the body', async () => {
    const hook = mount();
    await act(async () => {
      await hook.result.current.setLocation({ lat: MARKER_LAT, lng: -78.9, precision: 'exact' });
    });

    expect(stub.requests).toHaveLength(1);
    expect(stub.requests[0]).toMatchObject({
      method: 'PUT',
      path: '/v1/me/location',
      query: {},
      body: { lat: MARKER_LAT, lng: -78.9, precision: 'exact' },
    });
  });

  it('sends an address in the body', async () => {
    const hook = mount();
    let outcome: Awaited<ReturnType<typeof hook.result.current.setLocation>> | undefined;
    await act(async () => {
      outcome = await hook.result.current.setLocation({ address: MARKER_STREET });
    });

    expect(outcome).toMatchObject({ ok: true, value: { outcome: 'matched' } });
    expect(stub.requests[0]).toMatchObject({
      method: 'PUT',
      path: '/v1/me/location',
      query: {},
      body: { address: MARKER_STREET },
    });
  });

  it('posts an adult signal', async () => {
    const hook = mount();
    let outcome: Awaited<ReturnType<typeof hook.result.current.recordAdultSignal>> | undefined;
    await act(async () => {
      outcome = await hook.result.current.recordAdultSignal('confirmed');
    });

    expect(outcome).toEqual({ ok: true, value: ME });
    expect(stub.requests).toHaveLength(1);
    expect(stub.requests[0]?.path).toBe('/v1/me/age');
    expect(stub.requests[0]?.body).toEqual({ result: 'adult', sourceTier: 'confirmed' });
  });

  it('takes no answer to an adult signal that is not an account', async () => {
    stub.use([{ method: 'POST', path: '/v1/me/age', reply: json(200, { unexpected: true }) }]);
    const hook = mount();
    let outcome: Awaited<ReturnType<typeof hook.result.current.recordAdultSignal>> | undefined;
    await act(async () => {
      outcome = await hook.result.current.recordAdultSignal('confirmed');
    });
    expect(outcome).toEqual({ ok: false, failure: { kind: 'network' } });
  });

  it('leaves nothing in the caches', async () => {
    const hook = mount();
    await act(async () => {
      await Promise.all([
        hook.result.current.suggest(MARKER_STREET),
        hook.result.current.setLocation({ lat: MARKER_LAT, lng: -78.9, precision: 'exact' }),
      ]);
    });
    await act(async () => {
      await hook.result.current.setLocation({ address: MARKER_STREET });
    });

    await waitFor(() => {
      expect(hook.client.getMutationCache().getAll()).toEqual([]);
    });
    const text = cachedText(hook);
    expect(text).not.toContain(MARKER_STREET);
    expect(text).not.toContain(String(MARKER_LAT));
  });

  it('refreshes Me and the office lists', async () => {
    const hook = mount();
    hook.client.setQueryData(getGetMeQueryKey(), ME);
    hook.client.setQueryData(getListOfficesQueryKey(), { items: [], nextCursor: null });
    hook.client.setQueryData(getListOfficesQueryKey({ limit: 20 }), {
      items: [],
      nextCursor: null,
    });
    hook.client.setQueryData(getListOfficesInfiniteQueryKey(), {
      pages: [{ items: [], nextCursor: null }],
      pageParams: [undefined],
    });
    hook.client.setQueryData(getListExploreInfiniteQueryKey({ limit: 24 }), {
      pages: [{ items: [], nextCursor: null }],
      pageParams: [undefined],
    });
    const invalid = () =>
      [
        getGetMeQueryKey(),
        getListOfficesQueryKey(),
        getListOfficesQueryKey({ limit: 20 }),
        getListOfficesInfiniteQueryKey(),
        getListExploreInfiniteQueryKey({ limit: 24 }),
      ].map((queryKey) => hook.client.getQueryState(queryKey)?.isInvalidated);
    expect(invalid()).toEqual([false, false, false, false, false]);

    await invalidateAfterLocationChange(hook.client);

    expect(invalid()).toEqual([true, true, true, true, true]);
    // Nothing else is touched
    expect(stub.requests).toEqual([]);
  });

  it("a location change refreshes the viewer's districts", async () => {
    const hook = mount();
    hook.client.setQueryData(getGetMyDistrictsQueryKey(), { districts: [] });
    const spy = vi.spyOn(hook.client, 'invalidateQueries');
    expect(hook.client.getQueryState(getGetMyDistrictsQueryKey())?.isInvalidated).toBe(false);

    await invalidateAfterLocationChange(hook.client);

    expect(spy.mock.calls.map(([filters]) => filters?.queryKey)).toContainEqual(
      getGetMyDistrictsQueryKey(),
    );
    expect(hook.client.getQueryState(getGetMyDistrictsQueryKey())?.isInvalidated).toBe(true);
    spy.mockRestore();
  });
});
