import type { OfficeSummary } from '@citizenrun/shared';
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  currentPath,
  markNavigationReady,
  resetNavigationState,
  trackCurrentPath,
} from '@/lib/navigation';
import { takePendingAction } from '@/lib/pending-action';
import { resetRunMoment, runMoment, stepRun } from '@/lib/run-request';
import { resetSignUpRequest, signUpRequest } from '@/lib/sign-up-request';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { configureTestApiClient, installApiStub } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock, routerCalls } from '@/test/router-mock';

import { useRunOffice } from './use-run-office';

// The nudges feature's index, which the data layer asks for its nudges through, also exports its
// slots. react-native-safe-area-context and react-native-svg name their CommonJS builds as `main`,
// which load the phone files; the module builds are the ones that run on the web.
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

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);

const OFFICE: OfficeSummary = fixtureOfficeSummary();
const OTHER: OfficeSummary = fixtureOfficeSummary({
  id: '01890000-0000-7000-8000-000000000399',
  slug: 'zz-fixture-other-office',
});
const PAGE = `/office/${OFFICE.slug}`;
const PLAN = `${PAGE}/run`;
const RUNNING: OfficeSummary = { ...OFFICE, viewer: { ...OFFICE.viewer, running: true } };

let stub: ApiStub;

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
  markNavigationReady();
  trackCurrentPath(PAGE);
  setSessionPresence('present');
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetRouterMock();
  resetNavigationState();
  resetSessionPresence();
  resetSignUpRequest();
  resetRunMoment();
});

function mount() {
  return renderHookWithClient(() => useRunOffice());
}

function press(hook: ReturnType<typeof mount>, office: OfficeSummary, openPlan = true): void {
  act(() => {
    hook.result.current.run(office, { openPlan });
  });
}

describe('useRunOffice', () => {
  it('signed out goes to sign-in', () => {
    setSessionPresence('absent');
    const hook = mount();

    press(hook, OFFICE);

    expect(stub.requests).toEqual([]);
    expect(runMoment()).toBeNull();
    expect(routerCalls).toEqual([{ op: 'push', path: `/sign-in?next=%2Foffice%2F${OFFICE.slug}` }]);
    expect(takePendingAction()?.action).toEqual({
      kind: 'run',
      officeId: OFFICE.id,
      slug: OFFICE.slug,
    });
  });

  it('a signed-out press with a subject asks in place', () => {
    setSessionPresence('absent');
    const subject = {
      kind: 'office',
      title: 'Treasurer',
      detail: null,
      illustration: null,
    } as const;
    const hook = mount();
    act(() => {
      hook.result.current.run(OFFICE, { openPlan: true, subject });
    });

    expect(signUpRequest()).toMatchObject({ action: { kind: 'run', slug: OFFICE.slug }, subject });
    expect(runMoment()).toBeNull();
    expect(routerCalls).toEqual([]);
    expect(stub.requests).toEqual([]);
  });

  it('a press opens the question on its page and sends nothing', () => {
    const hook = mount();
    press(hook, OFFICE);
    expect(runMoment()).toEqual({
      ask: { office: OFFICE, path: PAGE, openPlan: true, onRan: null },
      from: currentPath(),
      step: { at: 'opening' },
      runs: null,
      chosen: null,
    });
    // A press on another office asks about that one.
    press(hook, OTHER, false);
    expect(runMoment()?.ask).toMatchObject({ office: OTHER, openPlan: false });
    expect(stub.requests).toEqual([]);
    expect(routerCalls).toEqual([]);
  });

  it('a runner is never asked: the plan opens at once', () => {
    const hook = mount();
    press(hook, RUNNING);

    expect(routerCalls).toEqual([{ op: 'push', path: PLAN }]);
    expect(stub.requests).toEqual([]);
    expect(runMoment()).toBeNull();

    // Without opening the plan, or on the plan itself, a runner's press does nothing.
    press(hook, RUNNING, false);
    trackCurrentPath(PLAN);
    press(hook, RUNNING);
    expect(routerCalls).toHaveLength(1);
  });

  it('the button behind a celebration opens nothing', () => {
    const hook = mount();
    press(hook, OFFICE);
    const ask = runMoment()?.ask;
    if (ask === undefined) throw new Error('nothing asked');
    stepRun(ask, { at: 'celebrating' });
    press(hook, RUNNING);
    expect(routerCalls).toEqual([]);
    expect(runMoment()?.step).toEqual({ at: 'celebrating' });
  });
});
