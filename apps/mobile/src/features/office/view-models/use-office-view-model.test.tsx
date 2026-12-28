import type { OfficeDetail, PublicPageData } from '@citizenrun/shared';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { takePendingAction } from '@/lib/pending-action';
import { resetSignUpRequest, signUpRequest } from '@/lib/sign-up-request';
import type * as PublicPageDataModule from '@/lib/public-page-data';
import { subscribeOptimisticFailures } from '@/lib/optimistic-failures';
import type { OptimisticFailure } from '@/lib/optimistic-failures';
import { resetRunMoment } from '@/lib/run-request';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { fixtureDeclarationDetail } from '@/lib/view-models/__fixtures__/civic';
import { resetViewerPresenceForTests, setViewerPresence } from '@/lib/viewer';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply, StubRoute } from '@/test/api-stub';
import { linksFake } from '@/test/platform/links';
import { queryClientFake } from '@/test/platform/query-client';
import { finishCelebration, sayYes } from '@/test/run';
import { shareFake } from '@/test/platform/share';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock, routerCalls } from '@/test/router-mock';

import {
  officeCandidates,
  officeContactPhoneOnly,
  officeDeclaredRunners,
  officeSingleIssue,
  officePosts,
  officeReady,
} from './office.fixtures';
import { completeOffice } from './office.build';
import type { OfficeAnswer, OfficeReadyData, OfficeViewModel } from './office.types';
import { useOfficeViewModel } from './use-office-view-model';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
// The page's inlined data, as a test scripts it; the slug check is the screen's own.
const page = vi.hoisted((): { answer: PublicPageData | null } => ({ answer: null }));
vi.mock('@/lib/public-page-data', async (importOriginal) => ({
  ...(await importOriginal<typeof PublicPageDataModule>()),
  takePublicPageData: (route: string): PublicPageData | null =>
    page.answer !== null && page.answer.route === route ? page.answer : null,
}));
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
// The safety feature's index also exports its overlays. react-native-safe-area-context 5.11.1 and
// react-native-svg 15.16.0 name their CommonJS builds as `main`, which load the phone files; the
// module builds are the ones that run on the web.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a view-model test loads no asset');
  },
}));

function readyOf(vm: OfficeViewModel | OfficeAnswer): OfficeReadyData {
  if (vm.status !== 'ready') throw new Error(`expected ready, got ${vm.status}`);
  // The page builds the rest of its data from the hook's answer.
  return 'input' in vm.data ? completeOffice(vm.data) : vm.data;
}

const FIXTURE = readyOf(officeReady);
const OFFICE: OfficeDetail = FIXTURE.office;
const SLUG = OFFICE.slug;
const DETAIL_PATH = `/v1/offices/${SLUG}`;
const ISSUES: StubRoute = {
  method: 'GET',
  path: '/v1/issues',
  reply: json(200, { items: FIXTURE.issues, nextCursor: null }),
};

function detailRoute(reply: StubReply | ((index: number) => StubReply)): StubRoute {
  return {
    method: 'GET',
    path: DETAIL_PATH,
    reply: (_request, index) => (typeof reply === 'function' ? reply(index) : reply),
  };
}

/** E-OFF-03 for the fixture office: one page of these posts. */
function postsRoute(items: readonly unknown[], nextCursor: string | null = null): StubRoute {
  return {
    method: 'GET',
    path: `/v1/offices/${OFFICE.id}/posts`,
    reply: json(200, { items, nextCursor }),
  };
}

/** Before the fixture office's filing closes, on November 27 at 5:00 pm in New York. */
const BEFORE_CLOSING = new Date('2026-11-20T15:00:00.000Z');

let stub: ApiStub;
const failures: OptimisticFailure[] = [];
let unsubscribe: () => void = () => undefined;

beforeEach(() => {
  // The clock only: the queries keep their own timers.
  vi.useFakeTimers({ toFake: ['Date'], now: BEFORE_CLOSING });
  stub = installApiStub([]);
  configureTestApiClient();
  markNavigationReady();
  failures.length = 0;
  unsubscribe = subscribeOptimisticFailures((failure) => failures.push(failure));
});

afterEach(() => {
  vi.useRealTimers();
  unsubscribe();
  page.answer = null;
  resetViewerPresenceForTests();
  vi.unstubAllGlobals();
  resetRouterMock();
  resetNavigationState();
  resetRunMoment();
  resetSessionPresence();
  resetSignUpRequest();
  shareFake.reset();
});

/** Mounts the hook and records the status of every render. */
function mount() {
  const seen: { status: OfficeViewModel['status'] }[] = [];
  const hook = renderHookWithClient(() => {
    const vm = useOfficeViewModel(SLUG);
    seen.push({ status: vm.status });
    return vm;
  });
  return Object.assign(hook, { seen });
}

async function loaded() {
  const hook = mount();
  await waitFor(() => {
    expect(hook.result.current.status).toBe('ready');
  });
  return hook;
}

/** Holds every POST until the returned function is called; other requests go straight through. */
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

function requests(method: string, path: string) {
  return stub.requests.filter((request) => request.method === method && request.path === path);
}

function candidacies(count: number): OfficeDetail['candidates'] {
  const [first] = readyOf(officeCandidates).office.candidates as [
    OfficeDetail['candidates'][number],
  ];
  return Array.from({ length: count }, (_each, index) => ({
    ...first,
    id: `01890000-0000-7000-8000-${String(200 + index).padStart(12, '0')}`,
  }));
}

describe('useOfficeViewModel', () => {
  it('loads by slug', async () => {
    stub.use([ISSUES, detailRoute(json(200, OFFICE))]);
    const hook = mount();
    expect(hook.result.current.status).toBe('loading');

    await waitFor(() => {
      expect(hook.result.current.status).toBe('ready');
    });
    const data = readyOf(hook.result.current);
    expect(data.office).toEqual(OFFICE);
    expect(data.issues).toEqual(FIXTURE.issues);
    expect(data.actions.runState).toBe('idle');
    expect(requests('GET', DETAIL_PATH)[0]?.query).toEqual({});
  });

  it('an open page takes Run away at the closing minute', async () => {
    vi.setSystemTime(new Date('2026-11-27T21:59:59.900Z'));
    stub.use([ISSUES, detailRoute(json(200, OFFICE))]);
    const hook = await loaded();
    expect(readyOf(hook.result.current).actions.runState).toBe('idle');

    // The closing minute comes while the page stays open: no focus, no new answer.
    vi.setSystemTime(new Date('2026-11-27T22:00:00.000Z'));
    await waitFor(() => {
      expect(readyOf(hook.result.current).actions).toMatchObject({
        runState: 'unavailable',
        runUnavailable: 'closed',
      });
    });
    expect(requests('GET', DETAIL_PATH)).toHaveLength(1);
  });

  it('not found', async () => {
    stub.use([ISSUES, detailRoute(apiError(404, 'not_found'))]);
    const hook = mount();

    await waitFor(() => {
      expect(hook.result.current).toMatchObject({ status: 'error', code: 'not_found' });
    });
  });

  it('choosing an issue refetches and stays ready', async () => {
    const single: OfficeDetail = { ...OFFICE, impactMode: 'single_issue', impactIssueId: null };
    stub.use([ISSUES, detailRoute(json(200, single))]);
    const hook = await loaded();
    const readyAt = hook.seen.length;
    const choice = readyOf(hook.result.current).singleIssue;
    expect(choice).not.toBeNull();

    act(() => {
      choice?.onSelect('climate');
    });

    await waitFor(() => {
      expect(requests('GET', DETAIL_PATH)).toHaveLength(2);
    });
    expect(requests('GET', DETAIL_PATH)[1]?.query).toEqual({ issue: 'climate' });
    await waitFor(() => {
      expect(hook.result.current.status === 'ready' && hook.result.current.refreshing).toBe(false);
    });
    expect(hook.seen.slice(readyAt).every((render) => render.status === 'ready')).toBe(true);
  });

  it('signed out follow asks for an account in place', async () => {
    setSessionPresence('absent');
    stub.use([ISSUES, detailRoute(json(200, OFFICE))]);
    const hook = await loaded();

    act(() => {
      readyOf(hook.result.current).actions.onToggleFollow();
    });

    expect(signUpRequest()).toMatchObject({
      action: { kind: 'follow_office', officeId: OFFICE.id, slug: OFFICE.slug },
      subject: { kind: 'office', title: OFFICE.title },
    });
    // The page stays, and nothing is sent or kept until a way in is chosen.
    expect(routerCalls).toEqual([]);
    expect(stub.requests.filter((request) => request.method === 'POST')).toEqual([]);
    expect(takePendingAction()).toBeNull();
    expect(readyOf(hook.result.current).fieldReport).toBeNull();
  });

  it('a visitor who has a source signs in and comes back to the page', async () => {
    setSessionPresence('absent');
    stub.use([ISSUES, detailRoute(json(200, OFFICE))]);
    const hook = await loaded();

    act(() => {
      readyOf(hook.result.current).onSignInToReport?.();
    });
    expect(routerCalls).toEqual([
      { op: 'push', path: '/sign-in?next=%2Foffice%2Fcounty-treasurer-wren' },
    ]);

    act(() => {
      setSessionPresence('present');
    });
    expect(readyOf(hook.result.current).onSignInToReport).toBeNull();
  });

  it('a report waits only while it is not known who is here', async () => {
    stub.use([ISSUES, detailRoute(json(200, OFFICE))]);
    const hook = await loaded();
    expect(readyOf(hook.result.current).reportWaits).toBe(true);
    expect(readyOf(hook.result.current).fieldReport).toBeNull();
    act(() => {
      setSessionPresence('present');
    });
    expect(readyOf(hook.result.current).reportWaits).toBe(false);
    expect(readyOf(hook.result.current).fieldReport).not.toBeNull();
    act(() => {
      setSessionPresence('absent');
    });
    expect(readyOf(hook.result.current).reportWaits).toBe(false);
    expect(readyOf(hook.result.current).onSignInToReport).not.toBeNull();
  });

  it('follow is optimistic and rolls back', async () => {
    setSessionPresence('present');
    stub.use([
      ISSUES,
      detailRoute(json(200, OFFICE)),
      {
        method: 'POST',
        path: `/v1/offices/${OFFICE.id}/follow`,
        reply: apiError(429, 'daily_limit_reached'),
      },
    ]);
    const hook = await loaded();
    // The follow request waits until the test lets it through, so the flipped state is seen first.
    const answer = holdPosts();

    act(() => {
      readyOf(hook.result.current).actions.onToggleFollow();
    });

    await waitFor(() => {
      expect(readyOf(hook.result.current).actions.following).toBe(true);
    });
    expect(failures).toEqual([]);

    answer();
    await waitFor(() => {
      expect(failures).toHaveLength(1);
    });
    await waitFor(() => {
      expect(readyOf(hook.result.current).actions.following).toBe(false);
    });
    expect(failures[0]).toMatchObject({ action: 'follow', code: 'daily_limit_reached' });
    expect(requests('POST', `/v1/offices/${OFFICE.id}/follow`)).toHaveLength(1);
  });

  it('bookmark persists', async () => {
    setSessionPresence('present');
    const saved: OfficeDetail = { ...OFFICE, viewer: { ...OFFICE.viewer, bookmarked: true } };
    stub.use([
      ISSUES,
      detailRoute((index) => json(200, index === 0 ? OFFICE : saved)),
      {
        method: 'POST',
        path: `/v1/offices/${OFFICE.id}/bookmark`,
        reply: json(200, { bookmarked: true }),
      },
    ]);
    const hook = await loaded();

    act(() => {
      readyOf(hook.result.current).actions.onToggleBookmark();
    });

    await waitFor(() => {
      expect(requests('GET', DETAIL_PATH)).toHaveLength(2);
    });
    await waitFor(() => {
      expect(hook.result.current.status === 'ready' && hook.result.current.refreshing).toBe(false);
    });
    expect(readyOf(hook.result.current).actions.bookmarked).toBe(true);
    expect(requests('POST', `/v1/offices/${OFFICE.id}/bookmark`)).toHaveLength(1);
    expect(failures).toEqual([]);
  });

  it('show all loads every page', async () => {
    const all = candidacies(70);
    const withCount: OfficeDetail = { ...OFFICE, candidates: all.slice(0, 5), candidatesCount: 70 };
    const candidatesPath = `/v1/offices/${OFFICE.id}/candidates`;
    stub.use([
      ISSUES,
      detailRoute(json(200, withCount)),
      {
        method: 'GET',
        path: candidatesPath,
        reply: (request) =>
          request.query.cursor === 'page-2'
            ? json(200, { items: all.slice(50), nextCursor: null })
            : json(200, { items: all.slice(0, 50), nextCursor: 'page-2' }),
      },
    ]);
    const hook = await loaded();
    expect(readyOf(hook.result.current).candidates.entries).toHaveLength(5);
    const showAll = readyOf(hook.result.current).candidates.onShowAll;
    expect(showAll).not.toBeNull();

    act(() => {
      showAll?.();
    });

    await waitFor(() => {
      expect(readyOf(hook.result.current).candidates.entries).toHaveLength(70);
    });
    const pages = requests('GET', candidatesPath);
    expect(pages).toHaveLength(2);
    expect(pages[0]?.query).toEqual({ limit: '50' });
    expect(pages[1]?.query).toEqual({ limit: '50', cursor: 'page-2' });
    expect(readyOf(hook.result.current).candidates.onShowAll).toBeNull();
    expect(readyOf(hook.result.current).candidates.total).toBe(70);
  });

  it('show all asks for a failed page once and again when it is pressed again', async () => {
    const all = candidacies(70);
    const withCount: OfficeDetail = { ...OFFICE, candidates: all.slice(0, 5), candidatesCount: 70 };
    const candidatesPath = `/v1/offices/${OFFICE.id}/candidates`;
    let failing = true;
    stub.use([
      ISSUES,
      detailRoute(json(200, withCount)),
      {
        method: 'GET',
        path: candidatesPath,
        reply: (request) =>
          request.query.cursor !== 'page-2'
            ? json(200, { items: all.slice(0, 50), nextCursor: 'page-2' })
            : failing
              ? apiError(400, 'invalid_request')
              : json(200, { items: all.slice(50), nextCursor: null }),
      },
    ]);
    const lastPages = () =>
      requests('GET', candidatesPath).filter((request) => request.query.cursor === 'page-2');
    const hook = await loaded();
    act(() => {
      readyOf(hook.result.current).candidates.onShowAll?.();
    });
    await waitFor(() => {
      expect(lastPages()).toHaveLength(1);
    });
    // Time for another request, which must not come by itself.
    for (let round = 0; round < 20; round += 1) {
      await act(async () => {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 5);
        });
      });
    }
    expect(lastPages()).toHaveLength(1);
    expect(readyOf(hook.result.current).candidates.entries).toHaveLength(5);

    failing = false;
    act(() => {
      readyOf(hook.result.current).candidates.onShowAll?.();
    });
    await waitFor(() => {
      expect(readyOf(hook.result.current).candidates.entries).toHaveLength(70);
    });
    expect(lastPages()).toHaveLength(2);
  });

  it('field report states', async () => {
    setSessionPresence('present');
    const reportPath = `/v1/offices/${OFFICE.id}/field-reports`;
    stub.use([
      ISSUES,
      detailRoute(json(200, OFFICE)),
      {
        method: 'POST',
        path: reportPath,
        reply: (_request, index) =>
          index === 0
            ? json(201, { id: '01890000-0000-7000-8000-000000000301' })
            : apiError(422, index === 1 ? 'account_too_new' : 'link_invalid'),
      },
    ]);
    const hook = await loaded();
    const report = () => {
      const value = readyOf(hook.result.current).fieldReport;
      if (value === null) throw new Error('expected a field report');
      return value;
    };

    act(() => {
      report().onSubmit({ field: 'filing_deadline', message: 'Fixture note.', sourceUrl: null });
    });
    expect(report().status).toBe('sending');
    await waitFor(() => {
      expect(report().status).toBe('sent');
    });
    expect(requests('POST', reportPath)[0]?.body).toEqual({
      field: 'filing_deadline',
      message: 'Fixture note.',
      sourceUrl: null,
    });

    act(() => {
      report().onReset();
    });
    expect(report()).toMatchObject({ status: 'idle', errorCode: null });

    act(() => {
      report().onSubmit({ message: 'Fixture note.' });
    });
    await waitFor(() => {
      expect(report()).toMatchObject({ status: 'error', errorCode: 'account_too_new' });
    });

    act(() => {
      report().onSubmit({ sourceUrl: 'https://example.test/fixture' });
    });
    await waitFor(() => {
      expect(report()).toMatchObject({ status: 'error', errorCode: 'link_invalid' });
    });

    act(() => {
      report().onReset();
    });
    expect(report()).toMatchObject({ status: 'idle', errorCode: null });
    expect(requests('POST', reportPath)).toHaveLength(3);
  });

  it('no report while offline', async () => {
    setSessionPresence('present');
    stub.use([ISSUES, detailRoute(json(200, OFFICE))]);
    const hook = await loaded();

    act(() => {
      queryClientFake.setOnline(false);
    });
    act(() => {
      readyOf(hook.result.current).fieldReport?.onSubmit({ message: 'Fixture note.' });
    });

    expect(readyOf(hook.result.current).fieldReport?.status).toBe('idle');
    expect(stub.requests.filter((request) => request.method === 'POST')).toEqual([]);
  });

  it("the mini map row opens Explore's map", async () => {
    stub.use([ISSUES, detailRoute(json(200, OFFICE))]);
    const hook = await loaded();
    const onOpen = readyOf(hook.result.current).where.onOpen;
    expect(onOpen).not.toBeNull();

    act(() => {
      onOpen?.();
    });

    expect(routerCalls).toEqual([{ op: 'push', path: `/explore?view=map&office=${OFFICE.slug}` }]);
  });

  it('an office with no outline has no map row tap', async () => {
    stub.use([ISSUES, detailRoute(json(200, { ...OFFICE, outline: null }))]);
    const hook = await loaded();
    expect(readyOf(hook.result.current).where.onOpen).toBeNull();
    expect(routerCalls).toEqual([]);
  });

  it('Run calls the helper', async () => {
    setSessionPresence('present');
    const runPath = `/v1/offices/${OFFICE.id}/run`;
    const detail = fixtureDeclarationDetail(OFFICE);
    const declarationId = detail.declaration.id;
    stub.use([
      ISSUES,
      detailRoute(json(200, OFFICE)),
      {
        method: 'POST',
        path: runPath,
        reply: json(201, detail),
      },
    ]);
    const hook = await loaded();

    act(() => {
      readyOf(hook.result.current).actions.onRun();
    });
    // The press only asks.
    expect(requests('POST', runPath)).toHaveLength(0);
    expect(readyOf(hook.result.current).actions.runState).toBe('idle');
    await sayYes();

    await waitFor(() => {
      expect(readyOf(hook.result.current).actions.runState).toBe('running');
    });
    expect(requests('POST', runPath)).toHaveLength(1);
    expect(requests('POST', runPath)[0]?.body).toEqual({});
    expect(readyOf(hook.result.current).office.viewer.declarationId).toBe(declarationId);
    expect(routerCalls).toEqual([]);
    finishCelebration();
    await waitFor(() => {
      expect(routerCalls).toEqual([{ op: 'push', path: `/office/${SLUG}/run` }]);
    });
    expect(failures).toEqual([]);
  });

  it('declared runners come from the office', async () => {
    const withRunners = readyOf(officeDeclaredRunners).office;
    stub.use([ISSUES, detailRoute(json(200, { ...withRunners, declaredRunnersCount: 3 }))]);
    const hook = await loaded();
    const { declaredRunners } = readyOf(hook.result.current);
    expect(declaredRunners.total).toBe(3);
    expect(declaredRunners.entries.map((each) => each.declaration)).toEqual(
      withRunners.declaredRunners,
    );
    expect(declaredRunners.entries[0]?.entry.href).toBe('/u/test_ames');
    expect(declaredRunners.onShowAll).not.toBeNull();
  });

  it('shares the office image with its link', async () => {
    stub.use([ISSUES, detailRoute(json(200, OFFICE)), postsRoute([])]);
    const hook = await loaded();
    const data = readyOf(hook.result.current);
    expect(data.shareMenu.open).toBe(false);
    expect(data.menu.onShare).toBe(data.share);
    expect([data.menu.onReport, data.menu.onBlock, data.menu.onDelete]).toEqual([null, null, null]);

    act(() => {
      readyOf(hook.result.current).share?.();
    });
    await waitFor(() => {
      expect(readyOf(hook.result.current).shareMenu.open).toBe(true);
    });
    // The page link and the office image are prepared together.
    expect(shareFake.calls.map((call) => [call.op, call.kind])).toEqual([
      ['prepare', 'link'],
      ['prepare', 'office'],
    ]);
    for (const call of shareFake.calls) {
      expect(call.url.endsWith(`/office/${SLUG}`)).toBe(true);
    }
    expect(readyOf(hook.result.current).shareMenu.items).toEqual(['shareImage', 'shareLink']);
  });

  it('a declared runner can be reported', async () => {
    const withRunners = readyOf(officeDeclaredRunners).office;
    const declarationId = withRunners.declaredRunners[0]?.id ?? '';
    stub.use([
      ISSUES,
      detailRoute(json(200, withRunners)),
      postsRoute([]),
      {
        method: 'POST',
        path: '/v1/reports',
        reply: json(201, { id: '01890000-0000-7000-8000-000000000741' }),
      },
    ]);
    const hook = await loaded();

    act(() => {
      readyOf(hook.result.current).report.onOpen({ type: 'declaration', id: declarationId });
    });
    expect(readyOf(hook.result.current).report.target).toEqual({
      type: 'declaration',
      id: declarationId,
    });
    act(() => {
      readyOf(hook.result.current).report.onSubmit({ reason: 'impersonation', note: null });
    });
    await waitFor(() => {
      expect(readyOf(hook.result.current).report.status).toBe('sent');
    });
    expect(requests('POST', '/v1/reports').map((request) => request.body)).toEqual([
      { targetType: 'declaration', targetId: declarationId, reason: 'impersonation', note: null },
    ]);
  });

  it('posts that tag the office fill block 16, never before the page', async () => {
    const tagged = readyOf(officePosts).posts?.items.map((cell) => cell.post) ?? [];
    const noMedia = { ...tagged[0], id: '01890000-0000-7000-8000-000000001899', media: [] };
    stub.use([
      ISSUES,
      detailRoute(json(200, OFFICE)),
      postsRoute([...tagged, noMedia], 'cursor-2'),
    ]);
    const hook = await loaded();
    await waitFor(() => {
      expect(readyOf(hook.result.current).posts?.items).toHaveLength(6);
    });
    const posts = readyOf(hook.result.current).posts;
    // A post with no finished media has no cell.
    expect(posts?.items.map((cell) => cell.href)).toEqual(tagged.map((each) => `/p/${each.id}`));
    expect(posts?.status).toBe('ready');
    expect(requests('GET', `/v1/offices/${OFFICE.id}/posts`)[0]?.query).toEqual({ limit: '6' });
  });

  it('an office with no tagged posts draws no posts block', async () => {
    stub.use([ISSUES, detailRoute(json(200, OFFICE)), postsRoute([])]);
    const hook = await loaded();
    await waitFor(() => {
      expect(requests('GET', `/v1/offices/${OFFICE.id}/posts`)).toHaveLength(1);
    });
    expect(readyOf(hook.result.current).posts).toBeNull();
  });

  it('repostFlow is null when logged out', async () => {
    stub.use([ISSUES, detailRoute(json(200, OFFICE)), postsRoute([])]);
    setSessionPresence('absent');
    const visitor = await loaded();
    expect(readyOf(visitor.result.current).repostFlow).toBeNull();
    visitor.unmount();

    setSessionPresence('present');
    const member = await loaded();
    expect(readyOf(member.result.current).repostFlow).toMatchObject({
      target: null,
      status: 'idle',
      errorCode: null,
      notice: null,
    });
  });

  it('the share menu offers Share with your followers and Send in a message when signed in, neither when logged out', async () => {
    stub.use([ISSUES, detailRoute(json(200, OFFICE)), postsRoute([])]);
    setSessionPresence('present');
    const member = await loaded();
    act(() => {
      readyOf(member.result.current).share?.();
    });
    await waitFor(() => {
      expect(readyOf(member.result.current).shareMenu.open).toBe(true);
    });
    expect(readyOf(member.result.current).shareMenu.extraItems.map((each) => each.id)).toEqual([
      'shareToFollowers',
      'sendInMessage',
    ]);
    // Share with your followers closes the menu and opens the dialog on this office.
    act(() => {
      readyOf(member.result.current).shareMenu.extraItems[0]?.onSelect();
    });
    expect(readyOf(member.result.current).shareMenu.open).toBe(false);
    expect(readyOf(member.result.current).repostFlow?.target).toEqual({
      kind: 'office',
      officeId: OFFICE.id,
    });
    member.unmount();

    setSessionPresence('absent');
    const visitor = await loaded();
    act(() => {
      readyOf(visitor.result.current).share?.();
    });
    await waitFor(() => {
      expect(readyOf(visitor.result.current).shareMenu.open).toBe(true);
    });
    expect(readyOf(visitor.result.current).shareMenu.extraItems).toEqual([]);
  });
});

/** The office as the page inlines it: every key but the two that hold user content. */
function officePage(office: OfficeDetail, slug: string = office.slug): PublicPageData {
  const { declaredRunners: _runners, declaredRunnersCount: _count, ...data } = office;
  return { v: 1, route: 'office', params: { slug }, mode: 'placeholder', data };
}

/** Holds every read of E-OFF-01 for the page's slug until the returned function is called. */
function holdDetail(): () => void {
  const stubbed = globalThis.fetch;
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input), 'http://api.test');
    if (url.pathname === DETAIL_PATH) {
      await gate;
    }
    return stubbed(input, init);
  });
  return release;
}

const HANG: StubReply = { kind: 'hang' };

/** E-OFF-02, E-OFF-03 and E-OFF-10 for the fixture office, never answering. */
const OTHER_READS_HANG: StubRoute[] = [
  { method: 'GET', path: `/v1/offices/${OFFICE.id}/candidates`, reply: HANG },
  { method: 'GET', path: `/v1/offices/${OFFICE.id}/posts`, reply: HANG },
  { method: 'GET', path: `/v1/offices/${OFFICE.id}/declarations`, reply: HANG },
];

const RUNNERS = readyOf(officeDeclaredRunners).office.declaredRunners;

function nextOf(href: string): string | null {
  return new URL(href, 'http://app.test').searchParams.get('next');
}

function heroRemovals(): number {
  return linksFake.calls.filter((call) => call.op === 'removePublicHero').length;
}

describe('useOfficeViewModel on a public page', () => {
  it('renders ready from the page data before the API answers', async () => {
    page.answer = officePage(OFFICE);
    stub.use([ISSUES, detailRoute(HANG), ...OTHER_READS_HANG]);
    const hook = mount();

    await waitFor(() => {
      expect(hook.result.current.status).toBe('ready');
    });
    const vm = hook.result.current;
    expect(vm.status === 'ready' && vm.refreshing).toBe(true);
    const data = readyOf(vm);
    expect(data.userContentPending).toBe(true);
    expect(data.declaredRunners).toEqual({ entries: [], total: 0, onShowAll: null });
    expect(data.office.title).toBe(OFFICE.title);
    // E-OFF-01 was asked and has not answered.
    expect(requests('GET', DETAIL_PATH)).toHaveLength(1);
  });

  it('the fetched office replaces the placeholder', async () => {
    page.answer = officePage(OFFICE);
    const fetched: OfficeDetail = {
      ...OFFICE,
      declaredRunners: RUNNERS,
      declaredRunnersCount: RUNNERS.length,
    };
    expect(RUNNERS).toHaveLength(2);
    stub.use([ISSUES, detailRoute(json(200, fetched)), postsRoute([])]);
    const release = holdDetail();
    const hook = mount();
    await waitFor(() => {
      expect(hook.result.current.status).toBe('ready');
    });
    expect(readyOf(hook.result.current).userContentPending).toBe(true);

    release();
    await waitFor(() => {
      expect(readyOf(hook.result.current).userContentPending).toBe(false);
    });
    await waitFor(() => {
      expect(hook.result.current.status === 'ready' && hook.result.current.refreshing).toBe(false);
    });
    expect(readyOf(hook.result.current).declaredRunners.total).toBe(2);
    expect(readyOf(hook.result.current).declaredRunners.entries).toHaveLength(2);
  });

  it("an account's page waits for its own answer and never shows a visitor's version", async () => {
    linksFake.scriptPageViewer('account');
    page.answer = officePage(OFFICE);
    stub.use([ISSUES, detailRoute(json(200, OFFICE)), postsRoute([])]);
    const release = holdDetail();
    const hook = mount();
    await waitFor(() => {
      expect(requests('GET', '/v1/issues')).toHaveLength(1);
    });
    expect(hook.seen.some((render) => render.status === 'ready')).toBe(false);
    // The first view the server wrote stands until then.
    expect(heroRemovals()).toBe(0);
    release();
    await waitFor(() => {
      expect(hook.result.current.status).toBe('ready');
    });
    expect(readyOf(hook.result.current).userContentPending).toBe(false);
  });

  it('an answer for another slug is ignored', async () => {
    page.answer = officePage({ ...OFFICE, slug: 'a' }, 'a');
    stub.use([ISSUES, detailRoute(HANG), ...OTHER_READS_HANG]);
    const hook = mount();
    expect(hook.seen[0]?.status).toBe('loading');
    await waitFor(() => {
      expect(requests('GET', '/v1/issues')).toHaveLength(1);
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(hook.result.current.status).toBe('loading');
  });

  it('no answer loads as before', async () => {
    stub.use([ISSUES, detailRoute(json(200, OFFICE))]);
    const hook = mount();
    expect(hook.seen[0]?.status).toBe('loading');
    await waitFor(() => {
      expect(hook.result.current.status).toBe('ready');
    });
    expect(readyOf(hook.result.current).userContentPending).toBe(false);
  });

  it("the placeholder is used only for the page's key", async () => {
    const single = readyOf(officeSingleIssue).office;
    page.answer = officePage(single);
    stub.use([ISSUES, detailRoute(HANG), ...OTHER_READS_HANG]);
    const hook = mount();
    await waitFor(() => {
      expect(hook.result.current.status).toBe('ready');
    });
    const choice = readyOf(hook.result.current).singleIssue;
    expect(choice).not.toBeNull();

    act(() => {
      choice?.onSelect('climate');
    });

    await waitFor(() => {
      expect(
        requests('GET', DETAIL_PATH).some((request) => request.query.issue === 'climate'),
      ).toBe(true);
    });
    // The page key never answered, so the issue's key has nothing to keep on screen.
    expect(hook.result.current.status).toBe('loading');
  });

  it('publicPage is set for a web visitor with no session', async () => {
    linksFake.appPromotionSupported = true;
    setViewerPresence('signedOut');
    stub.use([ISSUES, detailRoute(json(200, OFFICE)), postsRoute([])]);
    const hook = await loaded();
    const publicPage = readyOf(hook.result.current).publicPage;
    expect(publicPage).not.toBeNull();
    expect(nextOf(publicPage?.signUpHref ?? '')).toBe(`/office/${SLUG}`);
  });

  it('publicPage is null when signed in', async () => {
    linksFake.appPromotionSupported = true;
    setViewerPresence('signedIn');
    setSessionPresence('present');
    stub.use([ISSUES, detailRoute(json(200, OFFICE)), postsRoute([])]);
    const hook = await loaded();
    expect(readyOf(hook.result.current).publicPage).toBeNull();
  });

  it('publicPage is null in the phone apps', async () => {
    linksFake.appPromotionSupported = false;
    setViewerPresence('signedOut');
    stub.use([ISSUES, detailRoute(json(200, OFFICE)), postsRoute([])]);
    const hook = await loaded();
    expect(readyOf(hook.result.current).publicPage).toBeNull();
  });

  it("publicPage is set while presence is 'unknown', null once it is 'signedIn'", async () => {
    linksFake.appPromotionSupported = true;
    setViewerPresence('unknown');
    stub.use([ISSUES, detailRoute(json(200, OFFICE)), postsRoute([])]);
    const hook = await loaded();
    expect(readyOf(hook.result.current).publicPage).not.toBeNull();

    act(() => {
      setViewerPresence('signedIn');
    });
    expect(readyOf(hook.result.current).publicPage).toBeNull();
  });

  it('logged-out actions ask for an account in place', async () => {
    setSessionPresence('absent');
    setViewerPresence('signedOut');
    linksFake.appPromotionSupported = true;
    stub.use([ISSUES, detailRoute(json(200, OFFICE)), postsRoute([])]);
    const hook = await loaded();
    const { actions } = readyOf(hook.result.current);

    const presses = [
      [actions.onRun, 'run'],
      [actions.onToggleFollow, 'follow_office'],
      [actions.onToggleBookmark, 'bookmark_office'],
    ] as const;
    for (const [press, kind] of presses) {
      act(() => {
        press();
      });
      expect(signUpRequest()?.action.kind).toBe(kind);
      expect(signUpRequest()?.subject?.title).toBe(OFFICE.title);
    }

    expect(routerCalls).toEqual([]);
    expect(stub.requests.filter((request) => request.method !== 'GET')).toEqual([]);
  });

  it("a signed-in visitor's hero is removed once on the first ready render", async () => {
    linksFake.appPromotionSupported = true;
    setViewerPresence('signedIn');
    setSessionPresence('present');
    page.answer = officePage(OFFICE);
    stub.use([ISSUES, detailRoute(json(200, OFFICE)), postsRoute([])]);
    const release = holdDetail();
    const hook = mount();
    await waitFor(() => {
      expect(hook.result.current.status).toBe('ready');
    });
    expect(heroRemovals()).toBe(1);

    hook.rerender();
    release();
    await waitFor(() => {
      expect(readyOf(hook.result.current).userContentPending).toBe(false);
    });
    expect(heroRemovals()).toBe(1);
  });

  it('no hero removal from the hook for a visitor with no session', async () => {
    linksFake.appPromotionSupported = true;
    setViewerPresence('signedOut');
    page.answer = officePage(OFFICE);
    stub.use([ISSUES, detailRoute(HANG), ...OTHER_READS_HANG]);
    const hook = mount();
    await waitFor(() => {
      expect(hook.result.current.status).toBe('ready');
    });
    expect(readyOf(hook.result.current).publicPage).not.toBeNull();
    expect(heroRemovals()).toBe(0);
  });

  it('opens a contact point in the app of the device, and says how it went', async () => {
    page.answer = officePage(readyOf(officeContactPhoneOnly).office);
    stub.use([ISSUES, detailRoute(HANG), ...OTHER_READS_HANG]);
    const hook = mount();
    await waitFor(() => {
      expect(hook.result.current.status).toBe('ready');
    });
    const { contact, onOpenContact } = readyOf(hook.result.current);
    const target = contact?.groups[0]?.entries[0]?.target ?? null;
    if (target === null) throw new Error('the fixture has a number');
    linksFake.scriptOpen('failed');
    await expect(onOpenContact(target)).resolves.toBe('failed');
    expect(linksFake.calls).toContainEqual({ op: 'openContact', kind: 'phone' });
  });
});
