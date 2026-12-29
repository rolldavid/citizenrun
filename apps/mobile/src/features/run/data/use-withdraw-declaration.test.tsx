import type { DeclarationDetail, OfficeSummary } from '@citizenrun/shared';
import { getGetDeclarationQueryKey, getGetOfficeQueryKey } from '@citizenrun/shared/api';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import {
  fixtureDeclarationDetail,
  fixtureOfficeSummary,
} from '@/lib/view-models/__fixtures__/civic';
import { calendar } from '@/platform/calendar';
import { session } from '@/platform/session';
import { apiError, configureTestApiClient, installApiStub } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { calendarFake } from '@/test/platform/calendar';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock, routerCalls } from '@/test/router-mock';

import { useWithdrawDeclaration } from './use-withdraw-declaration';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
vi.mock('expo-splash-screen', () => ({ hideAsync: () => Promise.resolve() }));
// The office feature's index also exports its screen. react-native-safe-area-context 5.11.1 and
// react-native-svg 15.16.0 name their CommonJS builds as `main`, which load the phone files; the module
// builds are the ones that run on the web.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module only the app's bundler provides on the web; no
// hook of these tests draws.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a data test loads no asset');
  },
}));

const DECLARATION_ID = '01890000-0000-7000-8000-000000000391';
const OFFICE: OfficeSummary = fixtureOfficeSummary({
  viewer: { following: false, bookmarked: false, running: true, declarationId: DECLARATION_ID },
});
const DETAIL: DeclarationDetail = fixtureDeclarationDetail(OFFICE, DECLARATION_ID);
const PATH = `/v1/declarations/${DECLARATION_ID}`;
const OFFICE_KEY = getGetOfficeQueryKey(OFFICE.slug);
const DECLARATION_KEY = getGetDeclarationQueryKey(DECLARATION_ID);
const OFFICE_HREF = `/office/${OFFICE.slug}`;

let stub: ApiStub;

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
  markNavigationReady();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetRouterMock();
  resetNavigationState();
  resetSessionPresence();
});

function renderWithdraw() {
  const rendered = renderHookWithClient(() =>
    useWithdrawDeclaration({
      declarationId: DECLARATION_ID,
      officeId: OFFICE.id,
      officeSlug: OFFICE.slug,
      office: OFFICE,
      officeHref: OFFICE_HREF,
    }),
  );
  rendered.client.setQueryData(OFFICE_KEY, OFFICE);
  rendered.client.setQueryData(DECLARATION_KEY, DETAIL);
  return rendered;
}

function cachedViewer(client: ReturnType<typeof renderWithdraw>['client']) {
  return client.getQueryData<OfficeSummary>(OFFICE_KEY)?.viewer;
}

describe('useWithdrawDeclaration', () => {
  it("withdraws, removes the phone's events, then leaves", async () => {
    stub.use([{ method: 'DELETE', path: PATH, reply: { kind: 'empty', status: 204 } }]);
    const { result, client } = renderWithdraw();
    const seenAtRemoval: { navigations: number; running: boolean | undefined }[] = [];
    const remove = calendar.removeDeclarationEvents.bind(calendar);
    vi.spyOn(calendar, 'removeDeclarationEvents').mockImplementation((id, signs) => {
      seenAtRemoval.push({
        navigations: routerCalls.length,
        running: cachedViewer(client)?.running,
      });
      return remove(id, signs);
    });
    act(() => {
      result.current.withdraw();
    });
    await waitFor(() => {
      expect(routerCalls).toEqual([{ op: 'dismissTo', path: OFFICE_HREF }]);
    });
    expect(stub.requests.map((request) => `${request.method} ${request.path}`)).toEqual([
      `DELETE ${PATH}`,
    ]);
    expect(calendarFake.calls).toEqual([
      { op: 'removeDeclarationEvents', declarationId: DECLARATION_ID },
    ]);
    // The events went before the office was patched and before the plan closed.
    expect(seenAtRemoval).toEqual([{ navigations: 0, running: true }]);
    expect(cachedViewer(client)).toMatchObject({ running: false, declarationId: null });
    expect(client.getQueryState(DECLARATION_KEY)).toBeUndefined();
    expect(result.current.pending).toBe(false);
    expect(result.current.errorCode).toBeNull();
  });

  it('leaves although the calendar never answers', async () => {
    stub.use([{ method: 'DELETE', path: PATH, reply: { kind: 'empty', status: 204 } }]);
    vi.spyOn(calendar, 'removeDeclarationEvents').mockReturnValue(new Promise(() => undefined));
    const { result, client } = renderWithdraw();
    act(() => {
      result.current.withdraw();
    });
    await waitFor(() => {
      expect(routerCalls).toEqual([{ op: 'dismissTo', path: OFFICE_HREF }]);
    });
    expect(cachedViewer(client)).toMatchObject({ running: false });
    expect(result.current.pending).toBe(false);
  });

  it('after the session ended the dates go, and nothing else happens', async () => {
    stub.use([
      {
        method: 'DELETE',
        path: PATH,
        reply: () => {
          void session.endLocal('logout');
          return { kind: 'empty', status: 204 };
        },
      },
    ]);
    setSessionPresence('present');
    const { result, client } = renderWithdraw();
    act(() => {
      result.current.withdraw();
    });
    await waitFor(() => {
      expect(result.current.pending).toBe(false);
    });
    expect(calendarFake.calls).toEqual([
      { op: 'removeDeclarationEvents', declarationId: DECLARATION_ID },
    ]);
    expect(routerCalls).toEqual([]);
    expect(client.getQueryData(OFFICE_KEY)).toEqual(OFFICE);
    expect(client.getQueryData(DECLARATION_KEY)).toEqual(DETAIL);
  });

  it('a failed withdrawal stays', async () => {
    stub.use([{ method: 'DELETE', path: PATH, reply: apiError(500, 'internal') }]);
    const { result, client } = renderWithdraw();
    act(() => {
      result.current.withdraw();
    });
    expect(result.current.pending).toBe(true);
    await waitFor(() => {
      expect(result.current.errorCode).toBe('internal');
    });
    expect(result.current.pending).toBe(false);
    expect(calendarFake.calls).toEqual([]);
    expect(routerCalls).toEqual([]);
    expect(client.getQueryData(OFFICE_KEY)).toEqual(OFFICE);
    expect(client.getQueryData(DECLARATION_KEY)).toEqual(DETAIL);
  });

  it('answered after a logout: the dates leave the phone, and nothing else is done', async () => {
    let answer = (): void => undefined;
    const ready = new Promise<void>((resolve) => {
      answer = resolve;
    });
    stub.use([
      {
        method: 'DELETE',
        path: PATH,
        reply: { kind: 'held', ready, reply: { kind: 'empty', status: 204 } },
      },
    ]);
    const { result, client } = renderWithdraw();
    act(() => {
      result.current.withdraw();
    });
    await waitFor(() => {
      expect(stub.requests).toHaveLength(1);
    });
    await session.endLocal('logout');
    // What the next session has read of the same office.
    client.setQueryData(OFFICE_KEY, OFFICE);
    answer();
    await waitFor(() => {
      expect(result.current.pending).toBe(false);
    });
    expect(calendarFake.calls).toEqual([
      { op: 'removeDeclarationEvents', declarationId: DECLARATION_ID },
    ]);
    expect(client.getQueryData(OFFICE_KEY)).toEqual(OFFICE);
    expect(client.getQueryState(OFFICE_KEY)?.isInvalidated).toBe(false);
    expect(client.getQueryData(DECLARATION_KEY)).toEqual(DETAIL);
    expect(result.current.errorCode).toBeNull();
    expect(routerCalls).toEqual([]);
  });

  it('a second press while pending sends nothing more', async () => {
    stub.use([{ method: 'DELETE', path: PATH, reply: { kind: 'empty', status: 204 } }]);
    const { result } = renderWithdraw();
    act(() => {
      result.current.withdraw();
      result.current.withdraw();
    });
    await waitFor(() => {
      expect(routerCalls).toHaveLength(1);
    });
    expect(stub.requests).toHaveLength(1);
  });
});
