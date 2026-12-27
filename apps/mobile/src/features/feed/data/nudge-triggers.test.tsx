import type { OfficeSummary } from '@citizenrun/shared';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { RenderHookResult } from '@testing-library/react';
import type { JSX, ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useNudge } from '@/features/nudges';
import type { NudgeViewModel } from '@/features/nudges';
import { useRunOffice } from '@/features/office';
import type { RunOffice } from '@/features/office';
import { getI18n } from '@/lib/i18n';
import { resetRunMoment } from '@/lib/run-request';
import type { RunStep } from '@/lib/run-request';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { setViewerPresence } from '@/lib/viewer';
import {
  fixtureDeclarationDetail,
  fixtureOfficeSummary,
} from '@/lib/view-models/__fixtures__/civic';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { resetNudgeVisitForTests } from '@/test/nudges';
import { finishCelebration, sayYes } from '@/test/run';
import { linksFake } from '@/test/platform/links';
import { storageFake } from '@/test/platform/storage';
import { resetRouterMock, setRoute } from '@/test/router-mock';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
// The nudges feature's index also exports its slots. react-native-safe-area-context and
// react-native-svg name their CommonJS builds as `main`, which load the phone files; the module
// builds are the ones that run on the web.
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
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
const RUN_PATH = `/v1/offices/${OFFICE.id}/run`;
const RUN_PLAN = `/office/${OFFICE.slug}/run`;

let stub: ApiStub;
type Hooks = { run: RunOffice['run']; nudge: NudgeViewModel };
let hooks: RenderHookResult<Hooks, unknown> | null = null;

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

function current(): Hooks {
  if (hooks === null) throw new Error('not mounted');
  return hooks.result.current;
}

function mount(reply: StubReply): void {
  stub.use([
    { method: 'POST', path: RUN_PATH, reply },
    { method: 'POST', path: '/v1/me/events', reply: { kind: 'empty', status: 204 } },
  ]);
  setRoute(RUN_PLAN);
  hooks = renderHooks(() => ({ run: useRunOffice().run, nudge: useNudge('after_run', true) }));
}

/** Presses Run as a feed card does, says yes and waits for the answer. */
async function press(): Promise<RunStep | null> {
  act(() => {
    current().run(OFFICE, { openPlan: true });
  });
  return sayYes();
}

beforeEach(() => {
  resetNudgeVisitForTests();
  linksFake.appPromotionSupported = true;
  setViewerPresence('signedIn');
  // The bar was closed now, so rule 4 holds nothing back.
  storageFake.seed({ 'appBar.closedAt': new Date().toISOString() });
  stub = installApiStub([]);
  configureTestApiClient();
  setSessionPresence('present');
  hooks = null;
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetRouterMock();
  resetRunMoment();
  resetSessionPresence();
  setViewerPresence('unknown');
});

describe('Run on a feed card', () => {
  it('run success asks for the run nudge', async () => {
    mount(json(201, fixtureDeclarationDetail(OFFICE)));
    expect(await press()).toEqual({ at: 'celebrating' });
    // Nothing is offered while the run is celebrated.
    expect(current().nudge).toBeNull();
    finishCelebration();
    await waitFor(() => {
      expect(current().nudge?.id).toBe('after_run');
    });
  });

  it('run of an open declaration also asks', async () => {
    mount(json(200, fixtureDeclarationDetail(OFFICE)));
    expect(await press()).toEqual({ at: 'celebrating' });
    // Nothing is offered while the run is celebrated.
    expect(current().nudge).toBeNull();
    finishCelebration();
    await waitFor(() => {
      expect(current().nudge?.id).toBe('after_run');
    });
  });

  it('run refused asks for nothing', async () => {
    mount(apiError(422, 'office_not_runnable'));
    expect(await press()).toEqual({ at: 'failed', reason: 'office_not_runnable' });
    await act(async () => {
      await Promise.resolve();
    });
    expect(current().nudge).toBeNull();
  });

  it('the path is the run plan', async () => {
    const asked: string[] = [];
    linksFake.scriptAppTarget((path) => {
      asked.push(path);
      return { kind: 'link', href: `https://go.example.test${path}`, device: 'android' };
    });
    mount(json(201, fixtureDeclarationDetail(OFFICE)));
    await press();
    finishCelebration();
    await waitFor(() => {
      expect(current().nudge?.id).toBe('after_run');
    });
    act(() => {
      current().nudge?.onPress();
    });
    expect(asked).toEqual([RUN_PLAN]);
    expect(
      linksFake.calls.flatMap((call) => (call.op === 'followAppTarget' ? [call.href] : [])),
    ).toEqual([`https://go.example.test${RUN_PLAN}`]);
  });
});
