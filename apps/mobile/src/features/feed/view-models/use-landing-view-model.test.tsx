import type { PublicPageData } from '@citizenrun/shared';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppEnv } from '@/lib/env';
import { resetPublicPageDataForTests } from '@/lib/public-page-data';
import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { links } from '@/platform/links';
import { linksFake } from '@/test/platform/links';
import { resetRouterMock } from '@/test/router-mock';

import { useLandingViewModel } from './use-landing-view-model';

const stores = vi.hoisted(() => ({
  appStoreUrl: 'https://store.example.test/apple-app',
  playStoreUrl: 'https://store.example.test/google-app',
}));

// The nudges feature's entry loads its screens. react-native-safe-area-context and react-native-svg
// name their CommonJS builds as `main`, which load the phone files; their module builds stand in, as
// in the nudge screens' own tests.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('nothing here loads an asset');
  },
}));
vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('@/lib/env', () => ({
  getAppEnv: (): AppEnv => ({
    appStoreUrl: stores.appStoreUrl,
    playStoreUrl: stores.playStoreUrl,
    googleIosClientId: null,
    googleWebClientId: null,
    appleServicesId: null,
  }),
}));

const CLERK = fixtureOfficeSummary({
  id: '01890000-0000-7000-8000-000000700001',
  slug: 'wren-county-clerk',
});
const COUNCIL = fixtureOfficeSummary({
  id: '01890000-0000-7000-8000-000000700002',
  slug: 'alder-city-council',
  level: 'local',
});

const LANDING_PAGE: PublicPageData = {
  v: 1,
  route: 'landing',
  params: {},
  mode: 'initial',
  data: { offices: [CLERK, COUNCIL] },
};

const fetchSpy = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));

beforeEach(() => {
  resetPublicPageDataForTests();
  resetRouterMock();
  linksFake.appPromotionSupported = true;
  linksFake.scriptPublicPageData(LANDING_PAGE);
  fetchSpy.mockClear();
  vi.stubGlobal('fetch', fetchSpy);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('useLandingViewModel', () => {
  it('reads the page data once', () => {
    const read = vi.spyOn(links, 'readPublicPageData');
    const first = renderHook(() => useLandingViewModel('/explore'));
    const sample = first.result.current.sample;
    expect(sample?.map((entry) => entry.office)).toEqual([CLERK, COUNCIL]);

    first.rerender();
    expect(first.result.current.sample).toBe(sample);

    // A second hook instance in the same page load still gets the landing answer (PC6B-33).
    const second = renderHook(() => useLandingViewModel(null));
    expect(second.result.current.sample?.map((entry) => entry.office)).toEqual([CLERK, COUNCIL]);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('has no sample when the page carried none', () => {
    linksFake.scriptPublicPageData(null);
    const { result } = renderHook(() => useLandingViewModel(null));
    expect(result.current.sample).toBeNull();
    expect(result.current.signUpHref).toBe('/sign-in');
  });

  it('carries next', () => {
    const { result } = renderHook(() => useLandingViewModel('/explore'));
    expect(result.current.signUpHref).toBe('/sign-in?next=%2Fexplore');
    expect(result.current.publicPage.signUpHref).toBe('/sign-in?next=%2Fexplore');
  });

  it('opens a store outside', () => {
    const { result } = renderHook(() => useLandingViewModel('/explore'));
    expect(result.current.stores.appStoreUrl).toBe(stores.appStoreUrl);
    expect(result.current.stores.playStoreUrl).toBe(stores.playStoreUrl);
    act(() => {
      result.current.stores.onOpen('apple');
    });
    expect(linksFake.calls).toContainEqual({
      op: 'openExternal',
      url: 'https://store.example.test/apple-app',
    });
  });

  it('passes the chrome callbacks on', () => {
    const { result } = renderHook(() => useLandingViewModel(null));
    act(() => {
      result.current.publicPage.onReady();
    });
    expect(linksFake.calls).toContainEqual({ op: 'removePublicHero' });
    expect(result.current.publicPage.qr.open).toBe(false);
  });

  it('makes no request', async () => {
    const { result, rerender } = renderHook(() => useLandingViewModel('/explore'));
    rerender();
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.sample).not.toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
