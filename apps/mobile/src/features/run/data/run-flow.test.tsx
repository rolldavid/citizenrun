import type { DeclarationDetail, OfficeListPage, OfficeSummary } from '@citizenrun/shared';
import {
  getGetDeclarationQueryKey,
  getGetOfficeQueryKey,
  getListMyDeclarationsInfiniteQueryKey,
  getListMyBookmarksInfiniteQueryKey,
  getListOfficesInfiniteQueryKey,
} from '@citizenrun/shared/api';
import type { InfiniteData } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { subscribeOptimisticFailures } from '@/lib/optimistic-failures';
import type { OptimisticFailure } from '@/lib/optimistic-failures';
import { askToRun, askWithRuns, resetRunMoment, runMoment } from '@/lib/run-request';
import type { RunAsk } from '@/lib/run-request';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import {
  fixtureDeclarationDetail,
  fixtureOfficeSummary,
} from '@/lib/view-models/__fixtures__/civic';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { queryClientFake } from '@/test/platform/query-client';
import { resetRouterMock, routerCalls } from '@/test/router-mock';

import { canTryAgain, confirmRun, declineRun, endCelebration, leaveRun } from './run-flow';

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
const PAGE = `/office/${OFFICE.slug}`;
const PLAN = `${PAGE}/run`;

let stub: ApiStub;
const failures: OptimisticFailure[] = [];
let unsubscribe: () => void = () => undefined;

beforeEach(() => {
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
  resetRouterMock();
  resetNavigationState();
  resetSessionPresence();
  resetRunMoment();
});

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

/** A press on Run, up to the question, for someone whose other runs are not known. */
function ask(openPlan = true, onRan: (() => void) | null = null): RunAsk {
  const asked: RunAsk = { office: OFFICE, path: PAGE, openPlan, onRan };
  askToRun(asked);
  askWithRuns(asked, null);
  return asked;
}

async function yes(asked: RunAsk): Promise<void> {
  await confirmRun(asked, queryClient.get());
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

async function expectDeclared(status: 200 | 201, isNew: boolean): Promise<void> {
  // A run of its own: one run is reported once.
  const detail = fixtureDeclarationDetail(
    OFFICE,
    `01890000-0000-7000-8000-000000000${String(status)}`,
  );
  cacheOffice();
  const client = queryClient.get();
  const saved = getListMyBookmarksInfiniteQueryKey();
  client.setQueryData(saved, { pages: [page([OFFICE])], pageParams: [undefined] });
  runRoute(json(status, detail));
  const onRan = vi.fn();

  const asked = ask(true, onRan);
  const answered = yes(asked);
  // Not optimistic: nothing changes before the answer.
  expect(runMoment()?.step).toEqual({ at: 'sending' });
  expect(cachedViewers().every((viewer) => !viewer.running)).toBe(true);
  expect(onRan).not.toHaveBeenCalled();
  await answered;

  expect(runRequests()).toHaveLength(1);
  // A JSON body is always sent: the API answers 400 to a JSON content type with no body.
  expect(runRequests()[0]?.body).toEqual({});
  expect(client.getQueryData(getGetDeclarationQueryKey(detail.declaration.id))).toEqual(detail);
  const viewers = cachedViewers();
  expect(viewers).toHaveLength(3);
  for (const viewer of viewers) {
    expect(viewer).toMatchObject({ running: true, declarationId: detail.declaration.id });
  }
  // Another office in the same page is untouched, and the person's bookmarks know it too.
  const list = client.getQueryData<InfiniteData<OfficeListPage>>(LIST_KEY);
  expect(list?.pages[0]?.items[0]).toBe(OTHER);
  const bookmarks = client.getQueryData<InfiniteData<OfficeListPage>>(saved);
  expect(bookmarks?.pages[0]?.items[0]?.viewer.running).toBe(true);
  expect(client.getQueryState(MINE_KEY)?.isInvalidated).toBe(true);
  expect(failures).toEqual([]);
  expect(onRan).toHaveBeenCalledTimes(isNew ? 1 : 0);
  if (!isNew) {
    expect(runMoment()).toBeNull();
    expect(routerCalls).toEqual([{ op: 'push', path: PLAN }]);
    return;
  }

  // The yes is celebrated first; the plan opens at the end of it, once.
  expect(runMoment()?.step).toEqual({ at: 'celebrating' });
  expect(routerCalls).toEqual([]);
  endCelebration(asked);
  endCelebration(asked);
  expect(routerCalls).toEqual([{ op: 'push', path: PLAN }]);
  expect(runMoment()).toBeNull();
}

describe('confirmRun', () => {
  it('a yes declares, and the plan opens after the celebration', async () => {
    await expectDeclared(201, true);
  });

  it('a declaration that was open already opens its plan, and is no new run', async () => {
    await expectDeclared(200, false);
  });

  it('Run without opening', async () => {
    cacheOffice();
    runRoute(json(201, DETAIL));
    const asked = ask(false);
    await yes(asked);
    endCelebration(asked);

    expect(runRequests()).toHaveLength(1);
    expect(cachedViewers().every((viewer) => viewer.running)).toBe(true);
    expect(routerCalls).toEqual([]);
  });

  it('two quick presses send one request', async () => {
    runRoute(json(201, DETAIL));
    const answer = holdPosts();
    const asked = ask();
    const first = yes(asked);
    const second = yes(asked);
    // Nor can another press on Run take its place, or anything close it, while it waits.
    askToRun({ ...asked, office: OTHER });
    declineRun(asked);
    expect(runMoment()).toMatchObject({ ask: asked, step: { at: 'sending' } });

    answer();
    await Promise.all([first, second]);

    expect(runRequests()).toHaveLength(1);
    expect(runMoment()?.step).toEqual({ at: 'celebrating' });
  });

  it('a retired office is read again, and the same press cannot help', async () => {
    cacheOffice();
    runRoute(apiError(422, 'office_retired'));
    await yes(ask());

    expect(queryClient.get().getQueryState(DETAIL_KEY)?.isInvalidated).toBe(true);
    expect(runMoment()?.step).toEqual({ at: 'failed', reason: 'office_retired' });
    expect(canTryAgain('office_retired')).toBe(false);
    expect(failures).toEqual([]);
    expect(routerCalls).toEqual([]);
  });

  it('the daily limit is said', async () => {
    cacheOffice();
    runRoute(apiError(429, 'daily_limit_reached'));
    await yes(ask());

    expect(runMoment()?.step).toEqual({ at: 'failed', reason: 'daily_limit_reached' });
    expect(canTryAgain('daily_limit_reached')).toBe(false);
    const client = queryClient.get();
    expect(client.getQueryData(getGetDeclarationQueryKey(DETAIL.declaration.id))).toBeUndefined();
    expect(cachedViewers().every((viewer) => !viewer.running)).toBe(true);
    // The office is read again only when it can no longer be run.
    expect(client.getQueryState(DETAIL_KEY)?.isInvalidated).toBe(false);
    expect(routerCalls).toEqual([]);
  });

  it('a failure is tried again with the same yes', async () => {
    runRoute({ kind: 'network_error' });
    const asked = ask();
    await yes(asked);
    expect(runMoment()?.step).toEqual({ at: 'failed', reason: 'lost' });
    expect(canTryAgain('lost')).toBe(true);

    runRoute(json(201, DETAIL));
    await yes(asked);
    expect(runMoment()?.step).toEqual({ at: 'celebrating' });
    expect(runRequests()).toHaveLength(2);
  });

  it.each(['unauthenticated', 'session_closed'] as const)(
    'a signed-out answer closes the question without a word (%s)',
    async (code) => {
      runRoute(apiError(401, code));
      await yes(ask());

      expect(runRequests()).toHaveLength(1);
      expect(failures).toEqual([]);
      expect(runMoment()).toBeNull();
    },
  );

  it('offline sends nothing and says so; the same press works once the connection is back', async () => {
    runRoute(json(201, DETAIL));
    const asked = ask();
    queryClientFake.setOnline(false);
    await yes(asked);
    expect(stub.requests).toEqual([]);
    expect(runMoment()?.step).toEqual({ at: 'failed', reason: 'offline' });
    expect(canTryAgain('offline')).toBe(true);

    queryClientFake.setOnline(true);
    await yes(asked);
    expect(runMoment()?.step).toEqual({ at: 'celebrating' });
  });

  it('an answer after the page was left opens nothing and still counts', async () => {
    cacheOffice();
    runRoute(json(201, DETAIL));
    const answer = holdPosts();
    const asked = ask();
    const answered = yes(asked);
    leaveRun(asked);
    expect(runMoment()).toBeNull();
    answer();
    await answered;

    expect(cachedViewers().every((viewer) => viewer.running)).toBe(true);
    expect(runMoment()).toBeNull();
    expect(routerCalls).toEqual([]);
  });

  it('a refusal after the page was left is said by a toast', async () => {
    runRoute(apiError(422, 'office_retired'));
    const answer = holdPosts();
    const asked = ask();
    const answered = yes(asked);
    leaveRun(asked);
    answer();
    await answered;
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ action: 'run', code: 'office_retired' });
  });

  it('Not now sends nothing', () => {
    const asked = ask();
    declineRun(asked);
    expect(runMoment()).toBeNull();
    expect(stub.requests).toEqual([]);
  });
});
