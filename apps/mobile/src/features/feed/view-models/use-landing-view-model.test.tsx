import type { PublicPageData } from '@citizenrun/shared';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppEnv } from '@/lib/env';
import { getI18n } from '@/lib/i18n';
import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { resetPublicPageDataForTests } from '@/lib/public-page-data';
import { setSignUpRequest, signUpRequest } from '@/lib/sign-up-request';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { clearVisitorZip, setVisitorZip, useVisitorZip } from '@/lib/visitor-zip';
import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { links } from '@/platform/links';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { linksFake } from '@/test/platform/links';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock, routerCalls } from '@/test/router-mock';

import { useLandingViewModel } from './use-landing-view-model';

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
    appStoreUrl: null,
    playStoreUrl: null,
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

const NOTHING = {
  method: 'GET',
  path: '/v1/landing',
  reply: json(200, { offices: [], strip: [] }),
} as const;
const PLACE = { zip: '00501', state: 'ZZ' };

let stub: ApiStub;

beforeAll(async () => {
  // It loads on demand: loaded late, a request of one test would reach the stub of the next.
  await import('@/lib/method-pages-request');
});

beforeEach(() => {
  getI18n(); // the prompt's words are the catalog's
  resetPublicPageDataForTests();
  resetRouterMock();
  resetNavigationState();
  markNavigationReady();
  clearVisitorZip();
  setSessionPresence('absent'); // the landing's reader is a visitor
  setSignUpRequest(null);
  linksFake.appPromotionSupported = true;
  linksFake.scriptPublicPageData(LANDING_PAGE);
  stub = installApiStub([NOTHING]);
  configureTestApiClient();
});

afterEach(() => {
  resetSessionPresence();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** The view-model, with the ZIP code the visitor's Explore would read. */
function open(next: string | null = null) {
  return renderHookWithClient(() => ({ vm: useLandingViewModel(next), kept: useVisitorZip() }))
    .result;
}

function lookups(): number {
  return stub.requests.filter((request) => request.path.startsWith('/v1/geo/')).length;
}

describe('useLandingViewModel', () => {
  it('reads the page data once', () => {
    const read = vi.spyOn(links, 'readPublicPageData');
    const first = open('/explore');
    expect(first.current.vm.featured?.office).toEqual(CLERK);
    expect(first.current.vm.logInHref).toBe('/sign-in?next=%2Fexplore');
    // A second hook instance in the same page load still gets the landing answer (PC6B-33).
    expect(open().current.vm.featured?.office).toEqual(CLERK);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('offers the app only while a store has it', () => {
    expect(open().current.vm.publicPage.onOpenInApp).not.toBeNull();
    linksFake.appOffered = false;
    expect(open().current.vm.publicPage.onOpenInApp).toBeNull();
  });

  it.each([
    ['the server lists corrections', json(200, { items: [], nextCursor: null }), true],
    ['the pages are not open', apiError(404, 'not_found'), false],
    ['nobody can say', apiError(503, 'unavailable'), false],
  ] as const)('links the pages about the numbers only where %s', async (_name, reply, linked) => {
    stub.use([NOTHING, { method: 'GET', path: '/v1/corrections', reply }]);
    const asked = () => stub.requests.filter(({ path }) => path === '/v1/corrections');
    const result = open();
    expect(result.current.vm.methodLinks).toBe(false);
    await waitFor(() => {
      expect(asked()).toHaveLength(1);
      expect(result.current.vm.methodLinks).toBe(linked);
    });
    expect(asked()[0]?.query).toEqual({ limit: '1' });
  });

  it('asks the API where the page carried no answer', async () => {
    linksFake.scriptPublicPageData(null);
    stub.use([{ ...NOTHING, reply: json(200, { offices: [COUNCIL], strip: [] }) }]);
    const result = open();
    expect(result.current.vm.sample).toBe('loading');
    await waitFor(() => {
      expect(result.current.vm.featured?.office.id).toBe(COUNCIL.id);
    });
  });

  it('shows no sample where the API has none to give', async () => {
    linksFake.scriptPublicPageData(null);
    stub.use([{ ...NOTHING, reply: apiError(503, 'unavailable') }]);
    const result = open();
    await waitFor(() => {
      expect(result.current.vm.sample).toBe('none');
    });
  });

  it('a press on the card asks in place, with the office, its place and its date', () => {
    const result = open();
    act(() => {
      result.current.vm.featured?.actions.onToggleFollow();
    });
    const request = signUpRequest();
    expect(request?.action).toEqual({
      kind: 'follow_office',
      officeId: CLERK.id,
      slug: CLERK.slug,
    });
    expect(request?.subject).toMatchObject({ kind: 'office', title: CLERK.title });
    expect(request?.subject?.detail).toContain(CLERK.jurisdiction.name);
    expect(routerCalls).toEqual([]);
  });

  it('passes the chrome callbacks on', () => {
    const result = open();
    act(() => {
      result.current.vm.publicPage.onReady();
    });
    expect(linksFake.calls).toContainEqual({ op: 'removePublicHero' });
    expect(result.current.vm.publicPage.qr.open).toBe(false);
  });
});

describe('the ZIP field', () => {
  const type = (result: ReturnType<typeof open>, value: string): void => {
    act(() => {
      result.current.vm.zip.onChange(value);
    });
    act(() => {
      result.current.vm.zip.onSubmit();
    });
  };

  it('opens Explore for a code the app knows, and never puts the code in the address', async () => {
    stub.use([NOTHING, { method: 'POST', path: '/v1/geo/zip', reply: json(200, PLACE) }]);
    const result = open();
    type(result, '00501');
    expect(result.current.vm.zip.status).toBe('looking');
    await waitFor(() => {
      expect(routerCalls).toEqual([{ op: 'push', path: '/explore' }]);
    });
    expect(result.current.kept).toBe('00501');
    expect(
      stub.requests.some(({ body: _body, ...rest }) => JSON.stringify(rest).includes('00501')),
    ).toBe(false);
  });

  it('opens Explore for a code the app does not know, which says so there', async () => {
    stub.use([
      NOTHING,
      {
        method: 'POST',
        path: '/v1/geo/zip',
        reply: apiError(400, 'invalid_request', { fields: { zip: 'invalid_value' } }),
      },
    ]);
    const result = open();
    type(result, '00000');
    await waitFor(() => {
      expect(routerCalls).toHaveLength(1);
    });
    expect(result.current.kept).toBe('00000');
  });

  it('keeps the page and the code where the request fails', async () => {
    stub.use([
      NOTHING,
      { method: 'POST', path: '/v1/geo/zip', reply: apiError(503, 'unavailable') },
    ]);
    const result = open();
    type(result, '00501');
    await waitFor(() => {
      expect(result.current.vm.zip).toMatchObject({ status: 'failed', value: '00501' });
    });
    expect(routerCalls).toEqual([]);
    expect(result.current.kept).toBeNull();
  });

  it('asks for five digits, and asks nobody about anything else', () => {
    const result = open();
    type(result, '005');
    expect(result.current.vm.zip.status).toBe('invalid');
    act(() => {
      result.current.vm.zip.onChange('0050');
    });
    expect(result.current.vm.zip.status).toBe('idle');
    expect(lookups()).toBe(0);
    expect(routerCalls).toEqual([]);
  });

  it('with nothing typed, or by its link, opens the whole country', () => {
    setVisitorZip('00501');
    const result = open();
    expect(result.current.kept).toBe('00501');
    act(() => {
      result.current.vm.zip.onWholeCountry();
    });
    expect(result.current.kept).toBeNull();
    act(() => {
      setVisitorZip('00501');
    });
    type(result, ' ');
    expect(result.current.kept).toBeNull();
    expect(routerCalls).toEqual([{ op: 'push', path: '/explore' }]);
    expect(lookups()).toBe(0);
  });
});
