import type { OfficeSummary } from '@citizenrun/shared';
import { getGetOfficeQueryKey } from '@citizenrun/shared/api';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { RenderHookResult } from '@testing-library/react';
import type { JSX, ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useNudge } from '@/features/nudges';
import type { NudgeViewModel } from '@/features/nudges';
import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { resetRunMoment } from '@/lib/run-request';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { getI18n } from '@/lib/i18n';
import { setViewerPresence } from '@/lib/viewer';
import {
  fixtureDeclarationDetail,
  fixtureOfficeSummary,
} from '@/lib/view-models/__fixtures__/civic';
import type { AppTarget } from '@/platform/links';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { resetNudgeVisitForTests } from '@/test/nudges';
import { finishCelebration, sayYes } from '@/test/run';
import { linksFake } from '@/test/platform/links';
import { storageFake } from '@/test/platform/storage';
import { resetRouterMock, setRoute } from '@/test/router-mock';

import { useOfficeToggles } from './use-office-toggles';
import type { OfficeToggles } from './use-office-toggles';
import { useRunOffice } from './use-run-office';
import type { RunOffice } from './use-run-office';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
// The nudges feature's index also exports its slots. react-native-safe-area-context and
// react-native-svg name their CommonJS builds as `main`, which load the phone files; the module
// builds are the ones that run on the web.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('nothing here loads an asset');
  },
}));

const OFFICE: OfficeSummary = fixtureOfficeSummary();
const FOLLOW_PATH = `/v1/offices/${OFFICE.id}/follow`;
const RUN_PATH = `/v1/offices/${OFFICE.id}/run`;
const OFFICE_PAGE = `/office/${OFFICE.slug}`;
const RUN_PLAN = `/office/${OFFICE.slug}/run`;

const EVENTS = {
  method: 'POST',
  path: '/v1/me/events',
  reply: { kind: 'empty', status: 204 },
} as const;

let stub: ApiStub;

/** Renders the hooks under test in one tree, inside the app's i18n and a query client. */
function renderHooks<R>(hook: () => R): RenderHookResult<R, unknown> {
  function Wrapper({ children }: { children: ReactNode }): JSX.Element {
    return (
      <I18nextProvider i18n={getI18n()}>
        <QueryClientProvider client={queryClient.get()}>{children}</QueryClientProvider>
      </I18nextProvider>
    );
  }
  return renderHook(hook, { wrapper: Wrapper });
}

type Hooks = { toggles: OfficeToggles; run: RunOffice; nudge: NudgeViewModel };
let hooks: RenderHookResult<Hooks, unknown> | null = null;

function mount(slot: 'after_follow_office' | 'after_run', path: string): void {
  setRoute(path);
  hooks = renderHooks(() => ({
    toggles: useOfficeToggles(),
    run: useRunOffice(),
    nudge: useNudge(slot, true),
  }));
}

function current(): Hooks {
  if (hooks === null) throw new Error('not mounted');
  return hooks.result.current;
}

function toggles(): OfficeToggles {
  return current().toggles;
}

function runner(): RunOffice {
  return current().run;
}

/** Waits until no request of the hooks is in flight, then lets the renders that follow land. */
async function settled(): Promise<void> {
  await waitFor(() => {
    expect(queryClient.get().isMutating()).toBe(0);
  });
  await act(async () => {
    await Promise.resolve();
  });
}

function routes(path: string, method: 'POST' | 'DELETE', reply: StubReply): void {
  stub.use([{ method, path, reply }, EVENTS]);
}

function iosTarget(path: string): AppTarget {
  return { kind: 'link', href: `https://go.example.test${path}`, device: 'ios' };
}

/** The href each followAppTarget call was given. */
function followed(): string[] {
  return linksFake.calls.flatMap((call) => (call.op === 'followAppTarget' ? [call.href] : []));
}

beforeEach(() => {
  resetNudgeVisitForTests();
  linksFake.appPromotionSupported = true;
  setViewerPresence('signedIn');
  // The bar was closed now, so rule 4 holds nothing back.
  storageFake.seed({ 'appBar.closedAt': new Date().toISOString() });
  stub = installApiStub([EVENTS]);
  configureTestApiClient();
  markNavigationReady();
  setSessionPresence('present');
  queryClient.get().setQueryData(getGetOfficeQueryKey(OFFICE.slug), OFFICE);
  hooks = null;
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetRouterMock();
  resetNavigationState();
  resetRunMoment();
  resetSessionPresence();
  setViewerPresence('unknown');
});

describe('the office follow', () => {
  it('follow success asks for the follow nudge', async () => {
    routes(FOLLOW_PATH, 'POST', json(200, { following: true }));
    mount('after_follow_office', OFFICE_PAGE);
    act(() => {
      toggles().setFollowing(OFFICE, true);
    });
    await waitFor(() => {
      expect(current().nudge?.id).toBe('after_follow_office');
    });
  });

  it('follow failure asks for nothing', async () => {
    routes(FOLLOW_PATH, 'POST', apiError(429, 'daily_limit_reached', { retryAfterSeconds: 60 }));
    mount('after_follow_office', OFFICE_PAGE);
    act(() => {
      toggles().setFollowing(OFFICE, true);
    });
    expect(
      queryClient.get().getQueryData<OfficeSummary>(getGetOfficeQueryKey(OFFICE.slug))?.viewer
        .following,
    ).toBe(true);
    await settled();
    expect(current().nudge).toBeNull();
    // The existing rollback still puts the office back.
    expect(
      queryClient.get().getQueryData<OfficeSummary>(getGetOfficeQueryKey(OFFICE.slug))?.viewer
        .following,
    ).toBe(false);
  });

  it('network failure asks for nothing', async () => {
    routes(FOLLOW_PATH, 'POST', { kind: 'network_error' });
    mount('after_follow_office', OFFICE_PAGE);
    act(() => {
      toggles().setFollowing(OFFICE, true);
    });
    await settled();
    expect(stub.requests.filter((request) => request.path === FOLLOW_PATH)).toHaveLength(1);
    expect(current().nudge).toBeNull();
  });

  it('unfollow asks for nothing', async () => {
    routes(FOLLOW_PATH, 'DELETE', json(200, { following: false }));
    mount('after_follow_office', OFFICE_PAGE);
    act(() => {
      toggles().setFollowing(OFFICE, false);
    });
    await settled();
    expect(
      stub.requests.filter((request) => request.path === FOLLOW_PATH).map((r) => r.method),
    ).toEqual(['DELETE']);
    expect(current().nudge).toBeNull();
  });

  it('nothing is asked before the server answers', async () => {
    let answer: (response: Response) => void = () => undefined;
    const held = new Promise<Response>((resolve) => {
      answer = resolve;
    });
    const stubbed = globalThis.fetch;
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) =>
      (input instanceof Request ? input.url : input.toString()).endsWith(FOLLOW_PATH)
        ? held
        : stubbed(input, init),
    );
    mount('after_follow_office', OFFICE_PAGE);
    act(() => {
      toggles().setFollowing(OFFICE, true);
    });
    // The toggle has flipped the office at once; the nudge waits for the server.
    expect(
      queryClient.get().getQueryData<OfficeSummary>(getGetOfficeQueryKey(OFFICE.slug))?.viewer
        .following,
    ).toBe(true);
    await act(async () => {
      for (let round = 0; round < 5; round += 1) await Promise.resolve();
    });
    expect(queryClient.get().isMutating()).toBe(1);
    expect(current().nudge).toBeNull();

    await act(async () => {
      answer(
        new Response(JSON.stringify({ following: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(current().nudge?.id).toBe('after_follow_office');
    });
  });

  it('the path is the followed office', async () => {
    linksFake.scriptAppTarget(iosTarget);
    routes(FOLLOW_PATH, 'POST', json(200, { following: true }));
    mount('after_follow_office', OFFICE_PAGE);
    act(() => {
      toggles().setFollowing(OFFICE, true);
    });
    await waitFor(() => {
      expect(current().nudge?.id).toBe('after_follow_office');
    });
    act(() => {
      current().nudge?.onPress();
    });
    expect(followed()).toEqual([`https://go.example.test${OFFICE_PAGE}`]);
  });
});

describe('the office Run', () => {
  it('run success asks for the run nudge', async () => {
    routes(RUN_PATH, 'POST', json(201, fixtureDeclarationDetail(OFFICE)));
    mount('after_run', RUN_PLAN);
    act(() => {
      runner().run(OFFICE, { openPlan: false });
    });
    expect(await sayYes()).toEqual({ at: 'celebrating' });
    expect(current().nudge).toBeNull();
    finishCelebration();
    await waitFor(() => {
      expect(current().nudge?.id).toBe('after_run');
    });
  });

  it('run of an open declaration also asks', async () => {
    routes(RUN_PATH, 'POST', json(200, fixtureDeclarationDetail(OFFICE)));
    mount('after_run', RUN_PLAN);
    act(() => {
      runner().run(OFFICE, { openPlan: false });
    });
    expect(await sayYes()).toEqual({ at: 'celebrating' });
    expect(current().nudge).toBeNull();
    finishCelebration();
    await waitFor(() => {
      expect(current().nudge?.id).toBe('after_run');
    });
  });

  it('run refused asks for nothing', async () => {
    routes(RUN_PATH, 'POST', apiError(422, 'office_not_runnable'));
    mount('after_run', RUN_PLAN);
    act(() => {
      runner().run(OFFICE, { openPlan: false });
    });
    expect(await sayYes()).toEqual({ at: 'failed', reason: 'office_not_runnable' });
    await settled();
    expect(stub.requests.filter((request) => request.path === RUN_PATH)).toHaveLength(1);
    expect(current().nudge).toBeNull();
  });

  it('the path is the run plan', async () => {
    const asked: string[] = [];
    linksFake.scriptAppTarget((path) => {
      asked.push(path);
      return iosTarget(path);
    });
    routes(RUN_PATH, 'POST', json(201, fixtureDeclarationDetail(OFFICE)));
    mount('after_run', RUN_PLAN);
    act(() => {
      runner().run(OFFICE, { openPlan: false });
    });
    expect(await sayYes()).toEqual({ at: 'celebrating' });
    expect(current().nudge).toBeNull();
    finishCelebration();
    await waitFor(() => {
      expect(current().nudge?.id).toBe('after_run');
    });
    act(() => {
      current().nudge?.onPress();
    });
    expect(asked).toEqual([RUN_PLAN]);
    expect(followed()).toEqual([`https://go.example.test${RUN_PLAN}`]);
  });
});
