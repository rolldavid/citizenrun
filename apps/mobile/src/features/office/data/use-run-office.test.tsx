import type { DeclarationDetail, OfficeListPage, OfficeSummary } from '@citizenrun/shared';
import {
  getGetDeclarationQueryKey,
  getGetOfficeQueryKey,
  getListMyDeclarationsInfiniteQueryKey,
  getListOfficesInfiniteQueryKey,
} from '@citizenrun/shared/api';
import type { InfiniteData } from '@tanstack/react-query';
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { subscribeOptimisticFailures } from '@/lib/optimistic-failures';
import type { OptimisticFailure } from '@/lib/optimistic-failures';
import { takePendingAction } from '@/lib/pending-action';
import { resetSignUpRequest, signUpRequest } from '@/lib/sign-up-request';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import {
  fixtureDeclarationDetail,
  fixtureOfficeSummary,
} from '@/lib/view-models/__fixtures__/civic';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { queryClientFake } from '@/test/platform/query-client';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock, routerCalls } from '@/test/router-mock';

import { RUN_PLAN_OPEN_DELAY_MS, useRunOffice } from './use-run-office';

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
const DETAIL: DeclarationDetail = fixtureDeclarationDetail(OFFICE);
const RUN_PATH = `/v1/offices/${OFFICE.id}/run`;
const DETAIL_KEY = getGetOfficeQueryKey(OFFICE.slug);
const LIST_KEY = getListOfficesInfiniteQueryKey();
const MINE_KEY = getListMyDeclarationsInfiniteQueryKey();
const PLAN = `/office/${OFFICE.slug}/run`;

let stub: ApiStub;
const failures: OptimisticFailure[] = [];
let unsubscribe: () => void = () => undefined;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  stub = installApiStub([]);
  configureTestApiClient();
  markNavigationReady();
  setSessionPresence('present');
  failures.length = 0;
  unsubscribe = subscribeOptimisticFailures((failure) => failures.push(failure));
});

afterEach(() => {
  unsubscribe();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  resetRouterMock();
  resetNavigationState();
  resetSessionPresence();
  resetSignUpRequest();
});

/** Moves the fake clock and lets the answers that follow it arrive. */
async function settle(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
  await act(async () => {
    for (let round = 0; round < 10; round += 1) {
      await vi.advanceTimersByTimeAsync(0);
    }
  });
}

function page(items: OfficeSummary[]): OfficeListPage {
  return { items, nextCursor: null, total: null };
}

/** The office cached as the office page and Home leave it: its detail and two list pages. */
function cacheOffice(): void {
  const client = queryClient.get();
  client.setQueryData(DETAIL_KEY, OFFICE);
  const list: InfiniteData<OfficeListPage, string | undefined> = {
    pages: [page([OTHER, OFFICE]), page([OFFICE])],
    pageParams: [undefined, 'next'],
  };
  client.setQueryData(LIST_KEY, list);
  client.setQueryData(MINE_KEY, { pages: [], pageParams: [] });
}

function runRoute(reply: StubReply) {
  stub.use([{ method: 'POST', path: RUN_PATH, reply }]);
}

function runRequests() {
  return stub.requests.filter((request) => request.method === 'POST' && request.path === RUN_PATH);
}

function mount() {
  return renderHookWithClient(() => useRunOffice());
}

function press(hook: ReturnType<typeof mount>, office: OfficeSummary, openPlan = true): void {
  act(() => {
    hook.result.current.run(office, { openPlan });
  });
}

function cachedViewers(): OfficeSummary['viewer'][] {
  const client = queryClient.get();
  const detail = client.getQueryData<OfficeSummary>(DETAIL_KEY);
  const list = client.getQueryData<InfiniteData<OfficeListPage>>(LIST_KEY);
  const listed = (list?.pages ?? [])
    .flatMap((each) => each.items)
    .filter((item) => item.id === OFFICE.id);
  return [detail, ...listed].map((each) => {
    if (each === undefined) throw new Error('the office is not cached');
    return each.viewer;
  });
}

/** Holds every POST until the returned function is called. */
function holdPosts(): () => void {
  const stubbed = globalThis.fetch;
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'POST') {
      await gate;
    }
    return stubbed(input, init);
  });
  return release;
}

async function expectDeclared(status: 200 | 201): Promise<void> {
  cacheOffice();
  runRoute(json(status, DETAIL));
  const hook = mount();

  press(hook, OFFICE);
  // Not optimistic: nothing changes before the answer.
  expect(cachedViewers().every((viewer) => !viewer.running)).toBe(true);
  await settle();

  expect(runRequests()).toHaveLength(1);
  // A JSON body is always sent: the API answers 400 to a JSON content type with no body.
  expect(runRequests()[0]?.body).toEqual({});
  const client = queryClient.get();
  expect(client.getQueryData(getGetDeclarationQueryKey(DETAIL.declaration.id))).toEqual(DETAIL);
  const viewers = cachedViewers();
  expect(viewers).toHaveLength(3);
  for (const viewer of viewers) {
    expect(viewer).toMatchObject({ running: true, declarationId: DETAIL.declaration.id });
  }
  // Another office in the same page is untouched.
  const list = client.getQueryData<InfiniteData<OfficeListPage>>(LIST_KEY);
  expect(list?.pages[0]?.items[0]).toBe(OTHER);
  expect(client.getQueryState(MINE_KEY)?.isInvalidated).toBe(true);
  expect(failures).toEqual([]);

  // MO-run: the plan opens once the stamp has landed.
  await settle(RUN_PLAN_OPEN_DELAY_MS - 1);
  expect(routerCalls).toEqual([]);
  await settle(1);
  expect(routerCalls).toEqual([{ op: 'push', path: PLAN }]);
  expect(hook.result.current.pendingOfficeId).toBeNull();
}

describe('useRunOffice', () => {
  it('signed out goes to sign-in', async () => {
    setSessionPresence('absent');
    runRoute(json(201, DETAIL));
    const hook = mount();

    press(hook, OFFICE);
    await settle(1000);

    expect(stub.requests).toEqual([]);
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
    expect(routerCalls).toEqual([]);
    expect(stub.requests).toEqual([]);
  });

  it('Run declares and opens the plan after the stamp', async () => {
    expect(RUN_PLAN_OPEN_DELAY_MS).toBe(120);
    await expectDeclared(201);
  });

  it('an existing declaration answers 200 the same way', async () => {
    await expectDeclared(200);
  });

  it('Run without opening', async () => {
    cacheOffice();
    runRoute(json(201, DETAIL));
    const hook = mount();

    press(hook, OFFICE, false);
    await settle(1000);

    expect(runRequests()).toHaveLength(1);
    expect(cachedViewers().every((viewer) => viewer.running)).toBe(true);
    expect(routerCalls).toEqual([]);
  });

  it('a runner opens the plan at once', () => {
    const hook = mount();
    const running: OfficeSummary = {
      ...OFFICE,
      viewer: { ...OFFICE.viewer, running: true, declarationId: DETAIL.declaration.id },
    };

    press(hook, running);

    expect(routerCalls).toEqual([{ op: 'push', path: PLAN }]);
    expect(stub.requests).toEqual([]);

    // Without opening the plan, a runner's press does nothing.
    press(hook, running, false);
    expect(routerCalls).toHaveLength(1);
  });

  it('one press at a time', async () => {
    runRoute(json(201, DETAIL));
    const answer = holdPosts();
    const hook = mount();

    press(hook, OFFICE);
    press(hook, OFFICE);
    expect(hook.result.current.pendingOfficeId).toBe(OFFICE.id);

    answer();
    await settle();

    expect(runRequests()).toHaveLength(1);
    expect(hook.result.current.pendingOfficeId).toBeNull();
  });

  it('a retired office refreshes and reports', async () => {
    cacheOffice();
    runRoute(apiError(422, 'office_retired'));
    const hook = mount();

    press(hook, OFFICE);
    await settle();

    expect(queryClient.get().getQueryState(DETAIL_KEY)?.isInvalidated).toBe(true);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ action: 'run', code: 'office_retired' });
    await settle(1000);
    expect(routerCalls).toEqual([]);
    expect(hook.result.current.pendingOfficeId).toBeNull();
  });

  it('the daily limit is reported', async () => {
    cacheOffice();
    runRoute(apiError(429, 'daily_limit_reached'));
    const hook = mount();

    press(hook, OFFICE);
    await settle(1000);

    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ action: 'run', code: 'daily_limit_reached' });
    const client = queryClient.get();
    expect(client.getQueryData(getGetDeclarationQueryKey(DETAIL.declaration.id))).toBeUndefined();
    expect(cachedViewers().every((viewer) => !viewer.running)).toBe(true);
    // The office is read again only when it can no longer be run.
    expect(client.getQueryState(DETAIL_KEY)?.isInvalidated).toBe(false);
    expect(routerCalls).toEqual([]);
  });

  it('a signed-out answer shows no toast', async () => {
    runRoute(apiError(401, 'unauthenticated'));
    const hook = mount();

    press(hook, OFFICE);
    await settle();

    expect(runRequests()).toHaveLength(1);
    expect(failures).toEqual([]);
  });

  it('offline does nothing', async () => {
    runRoute(json(201, DETAIL));
    const hook = mount();
    act(() => {
      queryClientFake.setOnline(false);
    });

    press(hook, OFFICE);
    await settle(1000);

    expect(stub.requests).toEqual([]);
    expect(hook.result.current.pendingOfficeId).toBeNull();
    expect(routerCalls).toEqual([]);
  });

  it('unmounting cancels the open', async () => {
    runRoute(json(201, DETAIL));
    const hook = mount();

    press(hook, OFFICE);
    await settle();
    expect(runRequests()).toHaveLength(1);
    await settle(50);
    hook.unmount();
    await settle(RUN_PLAN_OPEN_DELAY_MS);

    expect(routerCalls).toEqual([]);
  });
});
