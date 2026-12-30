import type { ExploreItemPage, Me, OfficeSummary } from '@citizenrun/shared';
import { focusManager } from '@tanstack/react-query';
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { adoptMe, meQueryKey, readMeFromCache, writeMeToCache } from '@/features/system';
import { noteIssuesSaved } from '@/lib/issues-saved';
import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { setSignUpRequest, signUpRequest } from '@/lib/sign-up-request';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { queryClient } from '@/platform/query-client';
import { storage } from '@/platform/storage';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, RecordedRequest, StubReply, StubRoute } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock } from '@/test/router-mock';

import { HEART_SAVE_LIMIT_MS, resetIssueHearts } from '../data/issue-hearts';
import {
  FIXTURE_COVERAGE_ONE,
  FIXTURE_ISSUES,
  FIXTURE_MAP_META,
  FIXTURE_OFFICE_TYPES,
} from '../map/__fixtures__/office-map.fixtures';

import { FIXTURE_EXPLORE_OFFICES } from './__fixtures__/explore-offices';
import type { ExploreReadyData } from './explore.types';
import { useExploreViewModel } from './use-explore-view-model';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
vi.mock('expo-splash-screen', () => ({ hideAsync: () => Promise.resolve() }));
// The module builds are the ones that run on the web; see use-explore-view-model.test.tsx.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a view-model test loads no asset');
  },
}));

const LIKED: Me['issues'] = [
  { issueId: 'schools', starred: true },
  { issueId: 'transit', starred: false },
];
const MIX: ExploreItemPage = {
  items: FIXTURE_EXPLORE_OFFICES.slice(0, 3).map((office: OfficeSummary) => ({
    kind: 'office',
    office,
  })),
  nextCursor: null,
};

/** A page after it, of two other offices. */
const NEXT: ExploreItemPage = {
  items: FIXTURE_EXPLORE_OFFICES.slice(3, 5).map((office: OfficeSummary) => ({
    kind: 'office',
    office,
  })),
  nextCursor: null,
};

type Change = { issueId: string; liked: boolean };

let stub: ApiStub;
/** What the server has, as another device would read it. */
let stored: Me['issues'];

function bodyOf(request: RecordedRequest): Change[] {
  return (request.body as { changes: Change[] }).changes;
}

/** The endpoint as the API is: only the named issues change. */
function save(request: RecordedRequest): StubReply {
  for (const { issueId, liked } of bodyOf(request)) {
    const before = stored.find((issue) => issue.issueId === issueId);
    stored = stored.filter((issue) => issue.issueId !== issueId);
    if (liked) stored = [...stored, before ?? { issueId, starred: false }];
  }
  return json(200, { issues: stored });
}

function useRoutes(overrides: Record<string, StubRoute['reply']> = {}): void {
  const all: Record<string, StubRoute['reply']> = {
    'GET /v1/issues': json(200, { items: FIXTURE_ISSUES, nextCursor: null }),
    'GET /v1/office-types': json(200, { items: FIXTURE_OFFICE_TYPES, nextCursor: null }),
    'GET /v1/map/meta': json(200, FIXTURE_MAP_META),
    'GET /v1/coverage': json(200, FIXTURE_COVERAGE_ONE),
    'GET /v1/me/districts': json(200, { districts: [] }),
    'GET /v1/explore': json(200, MIX),
    'GET /v1/offices': json(200, { items: [], nextCursor: null, total: 0 }),
    'PATCH /v1/me/issues': save,
    ...overrides,
  };
  stub.use(
    Object.entries(all).map(([name, reply]) => {
      const [method, path] = name.split(' ') as [StubRoute['method'], string];
      return { method, path, reply };
    }),
  );
}

function after(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function requests(method: string, path: string): RecordedRequest[] {
  return stub.requests.filter((request) => request.method === method && request.path === path);
}
const saves = (): Change[][] => requests('PATCH', '/v1/me/issues').map(bodyOf);
const lists = (): RecordedRequest['query'][] =>
  requests('GET', '/v1/explore').map((request) => request.query);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  stub = installApiStub([]);
  configureTestApiClient();
  markNavigationReady();
  stored = LIKED;
  resetIssueHearts();
  storage.remove('explore.topicsUsed');
  setSessionPresence('present');
  useRoutes();
});

afterEach(() => {
  focusManager.setFocused(undefined);
  setSignUpRequest(null);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetSessionPresence();
  resetRouterMock();
  resetNavigationState();
});

async function tick(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function until(check: () => boolean): Promise<void> {
  for (let step = 0; step < 100; step += 1) {
    if (check()) return;
    await tick(5);
  }
  throw new Error('the condition never held');
}

function mount(me: Me | null = fixtureMe({ issues: LIKED })) {
  if (me !== null) writeMeToCache(queryClient.get(), me);
  return renderHookWithClient(useExploreViewModel, {
    initialProps: { office: null, view: null, mapRef: { current: null } },
  });
}
type Hook = ReturnType<typeof mount>;

function dataOf(hook: Hook): ExploreReadyData {
  const vm = hook.result.current;
  if (vm.status !== 'ready') throw new Error(`expected ready, got ${vm.status}`);
  return vm.data;
}

async function loaded(me?: Me | null): Promise<Hook> {
  const hook = mount(me);
  await until(() => hook.result.current.status === 'ready');
  return hook;
}

function heart(hook: Hook, issueId: string): void {
  act(() => {
    dataOf(hook).hearts.onToggle(issueId);
  });
}

describe('the topics of Explore', () => {
  it('a label filters and saves nothing; the same label again takes the filter off', async () => {
    const hook = await loaded();
    act(() => {
      dataOf(hook).onSelectIssue('climate');
    });
    expect(dataOf(hook).selectedIssueId).toBe('climate');
    act(() => {
      dataOf(hook).onSelectIssue('climate');
    });
    expect(dataOf(hook).selectedIssueId).toBeNull();
    act(() => {
      dataOf(hook).onSelectIssue('schools');
    });
    act(() => {
      dataOf(hook).onSelectIssue(null);
    });
    await tick(50);
    expect(dataOf(hook).selectedIssueId).toBeNull();
    expect(saves()).toEqual([]);
    expect(dataOf(hook).viewerIssueIds).toEqual(['schools', 'transit']);
  });

  it('clearing the filters clears neither the topic nor a like', async () => {
    const hook = await loaded();
    act(() => {
      dataOf(hook).onSelectIssue('climate');
      dataOf(hook).onSelectLevel('county');
    });
    act(() => {
      dataOf(hook).onClearFilters();
    });
    expect(dataOf(hook).selectedIssueId).toBe('climate');
    expect(dataOf(hook).filters.level).toBeNull();
    expect(dataOf(hook).viewerIssueIds).toEqual(['schools', 'transit']);
    expect(saves()).toEqual([]);
  });

  it('a heart is drawn at once, names its issue alone and leaves the filter as it is', async () => {
    const hook = await loaded();
    act(() => {
      dataOf(hook).onSelectIssue('climate');
    });
    heart(hook, 'climate');
    expect(dataOf(hook).viewerIssueIds).toContain('climate');
    expect(dataOf(hook).selectedIssueId).toBe('climate');
    await until(() => stored.length === 3);
    await tick(20);
    expect(saves()).toEqual([[{ issueId: 'climate', liked: true }]]);
    // The star of another issue is untouched, here and on the server.
    expect(readMeFromCache(queryClient.get())?.issues).toContainEqual({
      issueId: 'schools',
      starred: true,
    });
    heart(hook, 'climate');
    // The filter stays although its topic is no longer liked.
    expect(dataOf(hook).selectedIssueId).toBe('climate');
    expect(dataOf(hook).viewerIssueIds).toEqual(['schools', 'transit']);
    await until(() => stored.length === 2);
    // Under a topic the list on screen has nothing to do with the likes: it is not read again.
    expect(lists()).toEqual([{ allIssues: 'true' }, { issue: 'climate' }]);
  });

  it('takes every issue there is, and none', async () => {
    const hook = await loaded();
    for (const { id } of FIXTURE_ISSUES) {
      if (!dataOf(hook).viewerIssueIds.includes(id)) heart(hook, id);
    }
    expect(dataOf(hook).viewerIssueIds).toHaveLength(FIXTURE_ISSUES.length);
    await until(() => stored.length === FIXTURE_ISSUES.length);
    await tick(20);
    for (const { id } of FIXTURE_ISSUES) heart(hook, id);
    expect(dataOf(hook).viewerIssueIds).toEqual([]);
    await until(() => stored.length === 0);
    await tick(20);
    expect(hook.result.current.status).toBe('ready');
    expect(dataOf(hook).grid.items).toHaveLength(3);
  });

  it('fast presses end on the last one, one request at a time', async () => {
    let open = 0;
    let most = 0;
    useRoutes({
      'PATCH /v1/me/issues': (request) => {
        open += 1;
        most = Math.max(most, open);
        const ready = after(30).then(() => {
          open -= 1;
        });
        return { kind: 'held', ready, reply: save(request) };
      },
    });
    const hook = await loaded();
    for (let press = 0; press < 5; press += 1) heart(hook, 'climate');
    heart(hook, 'healthcare');
    expect(dataOf(hook).viewerIssueIds).toEqual(expect.arrayContaining(['climate', 'healthcare']));
    await until(() => stored.some((issue) => issue.issueId === 'healthcare'));
    await tick(100);
    expect(most).toBe(1);
    expect(saves().length).toBeLessThanOrEqual(2);
    expect(stored.map((issue) => issue.issueId).sort()).toEqual([
      'climate',
      'healthcare',
      'schools',
      'transit',
    ]);
    expect([...dataOf(hook).viewerIssueIds].sort()).toEqual(
      stored.map((issue) => issue.issueId).sort(),
    );
  });

  it('a like from another device comes in with the next answer and is never taken back', async () => {
    const hook = await loaded();
    stored = [...stored, { issueId: 'healthcare', starred: false }];
    heart(hook, 'climate');
    await until(() => dataOf(hook).viewerIssueIds.includes('healthcare'));
    expect(stored).toHaveLength(4);
    expect(dataOf(hook).viewerIssueIds).toHaveLength(4);
  });

  it('a press that is not saved puts back that heart alone, and tries again when asked', async () => {
    let failing = true;
    useRoutes({
      'PATCH /v1/me/issues': (request) =>
        failing && bodyOf(request).some((change) => change.issueId === 'climate')
          ? apiError(500, 'internal')
          : save(request),
    });
    const hook = await loaded();
    heart(hook, 'climate');
    await until(() => dataOf(hook).hearts.failedIssueIds.length === 1);
    expect(dataOf(hook).hearts.failedIssueIds).toEqual(['climate']);
    expect(dataOf(hook).viewerIssueIds).toEqual(['schools', 'transit']);
    heart(hook, 'healthcare');
    await until(() => stored.length === 3);
    await tick(20);
    expect([...dataOf(hook).viewerIssueIds].sort()).toEqual(['healthcare', 'schools', 'transit']);
    expect(dataOf(hook).hearts.failedIssueIds).toEqual(['climate']);
    failing = false;
    act(() => {
      dataOf(hook).hearts.onRetry();
    });
    await until(() => stored.length === 4);
    await tick(20);
    expect(dataOf(hook).hearts.failedIssueIds).toEqual([]);
    expect(dataOf(hook).viewerIssueIds).toContain('climate');
  });

  it('an answer after the person has left, or for another account, changes nothing', async () => {
    useRoutes({
      'PATCH /v1/me/issues': (request) => ({
        kind: 'held',
        ready: after(50),
        reply: save(request),
      }),
    });
    const hook = await loaded();
    heart(hook, 'climate');
    // Pressed while the first is on its way: it must never go out under the next account.
    heart(hook, 'healthcare');
    const next = fixtureMe({ issues: [{ issueId: 'property-taxes', starred: false }] });
    act(() => {
      adoptMe(queryClient.get(), { ...next, id: '01890000-0000-7000-8000-00000000aaaa' });
    });
    await tick();
    expect(dataOf(hook).viewerIssueIds).toEqual(['property-taxes']);
    await tick(300);
    expect(queryClient.get().getQueryData<Me>(meQueryKey())?.issues).toEqual([
      { issueId: 'property-taxes', starred: false },
    ]);
    expect(saves()).toEqual([[{ issueId: 'climate', liked: true }]]);
    expect(dataOf(hook).hearts.failedIssueIds).toEqual([]);
  });

  it('at the top of the opening list a saved heart brings the new order in by itself', async () => {
    const hook = await loaded();
    const { run } = dataOf(hook).grid;
    heart(hook, 'climate');
    // Not before the heart is saved.
    expect(lists()).toHaveLength(1);
    await until(() => lists().length === 2);
    await tick(20);
    expect(lists()).toEqual([{ allIssues: 'true' }, { allIssues: 'true' }]);
    expect(dataOf(hook).grid.updatesReady).toBe(false);
    expect(dataOf(hook).grid.run).toBe(run);
  });

  it('further down the list stays, and the new order waits for the person', async () => {
    useRoutes({
      'GET /v1/explore': (request) =>
        json(200, {
          ...MIX,
          nextCursor: request.query.cursor === undefined ? 'c1' : 'c2',
          items: (request.query.cursor === undefined ? MIX : NEXT).items,
        }),
    });
    const hook = await loaded();
    act(() => {
      dataOf(hook).grid.onEndReached();
    });
    await until(() => lists().length === 2);
    act(() => {
      dataOf(hook).grid.onScrolled(800);
    });
    const { run } = dataOf(hook).grid;
    heart(hook, 'climate');
    await until(() => dataOf(hook).grid.updatesReady);
    // Its end is reached: the next page of the old order is not asked for.
    act(() => {
      dataOf(hook).grid.onEndReached();
    });
    // Nor is it read again because the person comes back to the app.
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    await tick(50);
    expect(lists()).toHaveLength(2);
    expect(dataOf(hook).grid.status).toBe('ready');
    expect(dataOf(hook).grid.run).toBe(run);
    act(() => {
      dataOf(hook).grid.onShowUpdated();
    });
    expect(dataOf(hook).grid.updatesReady).toBe(false);
    expect(dataOf(hook).grid.run).toBe(run + 1);
    await until(() => lists().length === 3);
    await tick(50);
    // From the first page, and no page of the order before.
    expect(lists()).toEqual([
      { allIssues: 'true' },
      { allIssues: 'true', cursor: 'c1' },
      { allIssues: 'true' },
    ]);
  });

  describe("everyone's offices in place of the own list", () => {
    const STAND_IN = { ...MIX, standIn: true, nextCursor: 'own' };
    const seconds = (count: number): Promise<void> => tick(count * 1000 + 100);

    it('are asked for again in growing pauses, and in the end only with a press', async () => {
      let busy = true;
      useRoutes({ 'GET /v1/explore': () => json(200, busy ? STAND_IN : MIX) });
      const hook = await loaded();
      expect(dataOf(hook).grid.isStandIn).toBe(true);
      expect(dataOf(hook).total).toBeNull();
      let asked = 1;
      for (const pause of [10, 20, 40, 80, 160, 300]) {
        await tick((pause - 1) * 1000);
        expect(lists(), String(pause)).toHaveLength(asked);
        await tick(1000);
        asked += 1;
        expect(lists(), String(pause)).toHaveLength(asked);
      }
      expect(dataOf(hook).grid.updatesReady).toBe(true);
      await seconds(3600);
      expect(lists()).toHaveLength(7);
      busy = false;
      act(() => {
        dataOf(hook).grid.onShowUpdated();
      });
      await until(() => !dataOf(hook).grid.isStandIn);
      expect(dataOf(hook).grid.updatesReady).toBe(false);
      await seconds(60);
      expect(lists()).toHaveLength(8);
    });

    it('are asked for again only while the app is in front', async () => {
      useRoutes({ 'GET /v1/explore': json(200, STAND_IN) });
      await loaded();
      act(() => {
        focusManager.setFocused(false);
      });
      await seconds(600);
      expect(lists()).toHaveLength(1);
    });

    it.each([
      [429, 'rate_limited'],
      [429, 'daily_limit_reached'],
    ] as const)('are not asked for again after %i %s, but with a press', async (status, code) => {
      useRoutes({
        'GET /v1/explore': (_request, index) =>
          index === 0 ? json(200, STAND_IN) : apiError(status, code),
      });
      const hook = await loaded();
      await seconds(11);
      expect(lists()).toHaveLength(2);
      await until(() => dataOf(hook).grid.updatesReady);
      await seconds(3600);
      expect(lists()).toHaveLength(2);
      expect(dataOf(hook).grid.items).toHaveLength(3);
    });

    it('are not read again under a reader who comes back to the app', async () => {
      useRoutes({ 'GET /v1/explore': json(200, STAND_IN) });
      const hook = await loaded();
      const comeBack = async (): Promise<void> => {
        act(() => {
          focusManager.setFocused(false);
        });
        // Long enough for the list to be old.
        vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 24 * 3_600_000);
        act(() => {
          focusManager.setFocused(true);
        });
        await tick(50);
      };
      act(() => {
        dataOf(hook).grid.onScrolled(300);
      });
      await comeBack();
      expect(lists()).toHaveLength(1);
      act(() => {
        dataOf(hook).grid.onScrolled(0);
      });
      await comeBack();
      expect(lists()).toHaveLength(2);
    });

    it('move under no reader, who goes on into the own list', async () => {
      useRoutes({
        'GET /v1/explore': (request) =>
          json(200, request.query.cursor === undefined ? STAND_IN : NEXT),
      });
      const hook = await loaded();
      act(() => {
        dataOf(hook).grid.onScrolled(300);
      });
      await seconds(11);
      expect(dataOf(hook).grid.updatesReady).toBe(true);
      expect(lists()).toHaveLength(1);
      act(() => {
        dataOf(hook).grid.onEndReached();
      });
      await until(() => lists().length === 2);
      await until(() => dataOf(hook).grid.items.length === 5);
      expect(lists().at(-1)).toEqual({ allIssues: 'true', cursor: 'own' });
    });
  });

  it('a list the server no longer goes on with offers its new order and is no failure', async () => {
    let refused = true;
    useRoutes({
      'GET /v1/explore': (request) =>
        request.query.cursor === undefined
          ? json(200, { ...MIX, nextCursor: refused ? 'old' : 'new' })
          : request.query.cursor === 'old'
            ? apiError(400, 'invalid_cursor')
            : json(200, { items: [], nextCursor: null }),
    });
    const hook = await loaded();
    act(() => {
      dataOf(hook).grid.onEndReached();
    });
    await until(() => dataOf(hook).grid.updatesReady);
    expect(dataOf(hook).grid).toMatchObject({ status: 'ready', errorCode: null });
    act(() => {
      dataOf(hook).grid.onEndReached();
    });
    await tick(50);
    expect(lists()).toHaveLength(2);
    refused = false;
    act(() => {
      dataOf(hook).grid.onShowUpdated();
    });
    await until(() => lists().length === 3);
    await until(() => !dataOf(hook).grid.updatesReady);
    expect(dataOf(hook).grid.items).toHaveLength(3);
    expect(lists().filter((query) => query.cursor === 'old')).toHaveLength(1);
  });

  it('reads on by itself past a page that brings only what is there', async () => {
    useRoutes({
      'GET /v1/explore': (request) => {
        const { cursor } = request.query;
        if (cursor === undefined) return json(200, { ...MIX, nextCursor: 'again' });
        return json(200, cursor === 'again' ? { ...MIX, nextCursor: 'more' } : NEXT);
      },
    });
    const hook = await loaded();
    act(() => {
      dataOf(hook).grid.onEndReached();
    });
    await until(() => dataOf(hook).grid.items.length === 5);
    expect(lists()).toHaveLength(3);
  });

  it('a heart the server does not save in time goes back and says so, with what was pressed since', async () => {
    useRoutes({
      'PATCH /v1/me/issues': (request, index) => (index === 0 ? { kind: 'hang' } : save(request)),
    });
    const hook = await loaded();
    heart(hook, 'climate');
    await tick(1000);
    heart(hook, 'healthcare');
    expect(dataOf(hook).viewerIssueIds).toContain('healthcare');
    await tick(HEART_SAVE_LIMIT_MS);
    await until(() => dataOf(hook).hearts.failedIssueIds.length === 2);
    expect(dataOf(hook).viewerIssueIds).toEqual(['schools', 'transit']);
    expect(saves()).toHaveLength(1);
    act(() => {
      dataOf(hook).hearts.onRetry();
    });
    await until(() => stored.length === 4);
    await tick(20);
    expect(dataOf(hook).hearts.failedIssueIds).toEqual([]);
  });

  it('a heart that failed is not asked for again once the settings have saved that issue', async () => {
    useRoutes({
      'PATCH /v1/me/issues': (request, index) =>
        index === 0 ? apiError(500, 'internal') : save(request),
    });
    const hook = await loaded();
    // To unlike a topic that the person then stars in the settings.
    heart(hook, 'transit');
    await until(() => dataOf(hook).hearts.failedIssueIds.length === 1);
    act(() => {
      noteIssuesSaved(fixtureMe({}).id, ['schools', 'transit']);
    });
    expect(dataOf(hook).hearts.failedIssueIds).toEqual([]);
    act(() => {
      dataOf(hook).hearts.onRetry();
    });
    await tick(50);
    expect(saves()).toHaveLength(1);
  });

  it.each(['a label', 'a heart'])(
    'the hint goes with the first press of %s and stays away',
    async (press) => {
      const hook = await loaded();
      // "All issues" is what stands there already: it is no use of a topic.
      act(() => {
        dataOf(hook).onSelectIssue(null);
      });
      expect(dataOf(hook).hearts.showsHint).toBe(true);
      if (press === 'a heart') heart(hook, 'climate');
      else {
        act(() => {
          dataOf(hook).onSelectIssue('climate');
        });
      }
      expect(dataOf(hook).hearts.showsHint).toBe(false);
      hook.unmount();
      expect(dataOf(await loaded()).hearts.showsHint).toBe(false);
    },
  );

  it('Explore stands without the names of the issues, and says nothing of the likes', async () => {
    let failing = true;
    useRoutes({
      'GET /v1/issues': () =>
        failing
          ? apiError(500, 'internal')
          : json(200, { items: FIXTURE_ISSUES, nextCursor: null }),
    });
    const hook = await loaded();
    await until(() => dataOf(hook).issuesFailed);
    expect(dataOf(hook).grid.items).toHaveLength(3);
    expect(dataOf(hook).viewerIssueIds).toEqual(['schools', 'transit']);
    failing = false;
    act(() => {
      dataOf(hook).onRetryIssues();
    });
    await until(() => dataOf(hook).issues.length === FIXTURE_ISSUES.length);
    expect(dataOf(hook).issuesFailed).toBe(false);
  });
});

describe('the heart of a person with no account', () => {
  it('asks for an account on the spot and sends nothing', async () => {
    setSessionPresence('absent');
    const hook = await loaded(null);
    act(() => {
      dataOf(hook).onSelectIssue('climate');
    });
    // Every topic filters without one.
    expect(signUpRequest()).toBeNull();
    heart(hook, 'schools');
    expect(signUpRequest()).toMatchObject({
      action: { kind: 'like_issue', issueId: 'schools' },
      back: { from: 'explore' },
    });
    expect(dataOf(hook).viewerIssueIds).toEqual([]);
    // Closing the question leaves the results as they were.
    act(() => {
      setSignUpRequest(null);
    });
    await tick(50);
    expect(dataOf(hook).selectedIssueId).toBe('climate');
    expect(saves()).toEqual([]);
  });
});
