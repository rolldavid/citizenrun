import type { RecordCoverage, Rubric, TopicMoneyList } from '@citizenrun/shared';
import type { MoneyMethod } from '@citizenrun/shared/api';
import { line } from '@citizenrun/shared/record';
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, RecordedRequest, StubReply } from '@/test/api-stub';
import { queryClientFake } from '@/test/platform/query-client';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock, setRoute } from '@/test/router-mock';

import type { HowWeCountViewModel } from './how-we-count.types';
import { useHowWeCountViewModel } from './use-how-we-count-view-model';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
// The record feature's index, which this view-model reads its support link from, also holds the
// record screens, so loading it loads what they draw with.
// react-native-safe-area-context 5.11.1 names its CommonJS build as `main`. The test resolver picks
// that build, and it loads the phone's React Native; the module build is the one that runs on the web:
// https://github.com/AppAndFlow/react-native-safe-area-context/blob/v5.11.1/package.json
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// A drawing of the app loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));

const METHOD: MoneyMethod = {
  ruleM: {
    directCents: 50_000_000,
    independentCents: 100_000_000,
    earmarkedCents: 100_000_000,
    cycles: [2024, 2026],
  },
  thresholds: {
    rowFloorCents: 100_000,
    smallGroup: 5,
    medianMinCampaigns: 10,
    shortListDirectMinCents: 1_000_000,
    shortListDirectMax: 10,
    shortListSpendingMinCents: 1_000_000,
    typeBreakdownMinBp: 500,
  },
  places: [],
  platforms: [{ key: 'fec:C00000101', name: 'Fixture Platform A', basis: 'A fixture basis.' }],
  filersByStatus: [{ cycle: 2026, line: 'line23', status: 'reconciled', count: 412 }],
  notShown: [],
  topics: null,
  loaded: { version: '2026-11-20.1', loadedAt: '2026-11-20T09:00:00.000Z' },
  donorCategories: null,
};

function moneyTopic(issueId: string): NonNullable<MoneyMethod['topics']>[number] {
  return {
    issueId,
    topicName: `Fixture topic ${issueId}`,
    subject: 'Fixture subject',
    scanTerms: ['fixture term'],
    exclusions: [],
    queued: 5,
    listed: 12,
    rejected: 6,
    equalTreatment: { committeesListed: 12, peopleNamedByParty: [] },
  };
}

const METHOD_WITH_TOPICS: MoneyMethod = {
  ...METHOD,
  topics: [moneyTopic('climate'), moneyTopic('healthcare')],
};

const RUBRIC: Rubric = {
  ruleVersion: 'r2',
  thresholds: {
    directionLineMin: 3,
    categoryMin: 5,
    contestedShareBp: 1000,
    lopsidedBelowBp: 1000,
    completenessBp: 9500,
    wilsonZ: 1.96,
    smallestPassing: [{ of: 5, for: 5 }],
  },
  issues: [],
  motionRules: [],
  modelUse: { labelPasses: 2, stateScreen: true, ownWords: true },
};

const COVERAGE: RecordCoverage = { bodies: [] };

function topicPage(issueId: string, first: number, nextCursor: string | null): TopicMoneyList {
  return {
    issueId,
    topicName: `Fixture topic ${issueId}`,
    subject: 'Fixture subject',
    scanTerms: ['fixture term'],
    exclusions: [],
    counts: { queued: 5, listed: 12, rejected: 6 },
    live: true,
    items: [first, first + 1].map((n) => ({
      key: `fec:C999999${String(n).padStart(2, '0')}`,
      fecId: `C999999${String(n).padStart(2, '0')}`,
      name: `Fixture Committee ${String(n)}`,
      basis: 'name' as const,
      line: line('money.basis_name', { term: 'fixture term' }),
      reviewedOn: '2027-03-02',
      underReview: false,
      itemUrl: `/committees/C999999${String(n).padStart(2, '0')}?topic=${issueId}`,
      reportTarget: {
        targetType: 'entity_topic_link' as const,
        targetKey: `fec:C999999${String(n).padStart(2, '0')}|${issueId}`,
      },
    })),
    nextCursor,
  };
}

const MONEY_PATH = '/v1/money/method';
const RUBRIC_PATH = '/v1/rubric';
const COVERAGE_PATH = '/v1/records/coverage';
const REPORTS_PATH = '/v1/record-reports';
const OFFICIAL = 'https://docquery.fec.gov/cgi-bin/forms/C99999901/1234567/';

let stub: ApiStub;

/** Two pages per topic list: the first, then the page at `cursor-2`. */
function topicPages(request: RecordedRequest): StubReply {
  const issueId = request.path.slice('/v1/money/topics/'.length);
  return json(
    200,
    request.query.cursor === 'cursor-2'
      ? topicPage(issueId, 3, null)
      : topicPage(issueId, 1, 'cursor-2'),
  );
}

function topicPaths(): { method: 'GET'; path: string; reply: typeof topicPages }[] {
  return ['climate', 'healthcare', 'schools', 'transit'].map((issueId) => ({
    method: 'GET' as const,
    path: `/v1/money/topics/${issueId}`,
    reply: topicPages,
  }));
}

function answer(
  replies: { money?: StubReply; rubric?: StubReply; coverage?: StubReply; report?: StubReply } = {},
): void {
  stub.use([
    { method: 'GET', path: MONEY_PATH, reply: replies.money ?? json(200, METHOD_WITH_TOPICS) },
    { method: 'GET', path: RUBRIC_PATH, reply: replies.rubric ?? json(200, RUBRIC) },
    { method: 'GET', path: COVERAGE_PATH, reply: replies.coverage ?? json(200, COVERAGE) },
    ...topicPaths(),
    {
      method: 'POST',
      path: REPORTS_PATH,
      reply:
        replies.report ?? json(201, { id: 'r1', held: true, dueAt: '2027-03-20T17:00:00.000Z' }),
    },
  ]);
}

function requestsTo(path: string): RecordedRequest[] {
  return stub.requests.filter((request) => request.path === path);
}

function topicRequests(): RecordedRequest[] {
  return stub.requests.filter((request) => request.path.startsWith('/v1/money/topics/'));
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 10; round += 1) {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
    }
  });
}

function readyData(vm: HowWeCountViewModel) {
  if (vm.status !== 'ready') throw new Error(`expected ready, got ${vm.status}`);
  return vm.data;
}

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
  resetRouterMock();
  setRoute('/how-we-count');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  queryClientFake.reset();
  resetSessionPresence();
});

describe('useHowWeCountViewModel', () => {
  it('is loading until a read answers', async () => {
    answer({ money: { kind: 'hang' }, rubric: { kind: 'hang' }, coverage: { kind: 'hang' } });
    const hook = renderHookWithClient(() => useHowWeCountViewModel());
    await settle();
    expect(hook.result.current).toEqual({ status: 'loading' });
  });

  it('three reads, one 404 hides its part', async () => {
    answer({ rubric: apiError(404, 'not_found') });
    const hook = renderHookWithClient(() => useHowWeCountViewModel());
    await settle();
    const data = readyData(hook.result.current);
    expect(data.rubric).toBeNull();
    expect(data.money).toEqual({
      status: 'ready',
      data: METHOD_WITH_TOPICS,
      refreshing: false,
      stale: false,
    });
    expect(data.coverage).toEqual({
      status: 'ready',
      data: COVERAGE,
      refreshing: false,
      stale: false,
    });
    expect(data.topicLists).toEqual({});
    expect(data.correctionsHref).toBe('/corrections');
    expect(data.committeeHref('C99999901')).toBe('/committees/C99999901');
    expect(data.supportHref).toBe('http://api.test/support');
    expect(data.anchor).toBeNull();
    expect(data.publicPage).toBeNull();
    expect(data.basis.item).toBeNull();
    expect(data.basis.issueId).toBeNull();
    expect(topicRequests()).toHaveLength(0);
  });

  it('a part that answered is drawn while the others load', async () => {
    answer({ rubric: { kind: 'hang' }, coverage: apiError(503, 'unavailable') });
    const hook = renderHookWithClient(() => useHowWeCountViewModel());
    await settle();
    const data = readyData(hook.result.current);
    expect(data.money).toMatchObject({ status: 'ready' });
    expect(data.rubric).toEqual({ status: 'loading' });
    expect(data.coverage).toMatchObject({ status: 'error', code: 'unavailable' });
  });

  it('all three 404 is notFound', async () => {
    answer({
      money: apiError(404, 'not_found'),
      rubric: apiError(404, 'not_found'),
      coverage: apiError(404, 'not_found'),
    });
    const hook = renderHookWithClient(() => useHowWeCountViewModel());
    await settle();
    expect(hook.result.current).toEqual({ status: 'notFound' });
  });

  it('no data and a failure is error, and its retry asks all three again', async () => {
    answer({
      money: apiError(404, 'not_found'),
      rubric: apiError(503, 'unavailable'),
      coverage: apiError(404, 'not_found'),
    });
    const hook = renderHookWithClient(() => useHowWeCountViewModel());
    await settle();
    const vm = hook.result.current;
    if (vm.status !== 'error') throw new Error(`expected error, got ${vm.status}`);
    expect(vm.code).toBe('unavailable');
    const before = stub.requests.length;
    answer({ money: apiError(404, 'not_found'), coverage: apiError(404, 'not_found') });
    act(() => {
      vm.onRetry();
    });
    await settle();
    expect(stub.requests.length - before).toBeGreaterThanOrEqual(3);
    const data = readyData(hook.result.current);
    expect(data.money).toBeNull();
    expect(data.rubric).toMatchObject({ status: 'ready', data: RUBRIC });
    expect(data.coverage).toBeNull();
  });

  it('a topic list loads only when opened', async () => {
    answer();
    const hook = renderHookWithClient(() => useHowWeCountViewModel());
    await settle();
    expect(topicRequests()).toHaveLength(0);
    act(() => {
      readyData(hook.result.current).onOpenTopic('climate');
    });
    await settle();
    expect(topicRequests()).toHaveLength(1);
    expect(topicRequests()[0]?.path).toBe('/v1/money/topics/climate');
    expect(topicRequests()[0]?.query).toEqual({ limit: '50' });
    const opened = readyData(hook.result.current).topicLists.climate;
    expect(opened?.status).toBe('ready');
    expect(opened?.list?.items.map((item) => item.fecId)).toEqual(['C99999901', 'C99999902']);
    expect(Object.keys(readyData(hook.result.current).topicLists)).toEqual(['climate']);

    act(() => {
      readyData(hook.result.current).topicLists.climate?.onMore();
    });
    await settle();
    expect(topicRequests()).toHaveLength(2);
    expect(topicRequests()[1]?.query).toEqual({ limit: '50', cursor: 'cursor-2' });
    const more = readyData(hook.result.current).topicLists.climate;
    expect(more?.status).toBe('end');
    expect(more?.list?.items.map((item) => item.fecId)).toEqual([
      'C99999901',
      'C99999902',
      'C99999903',
      'C99999904',
    ]);
    expect(more?.list?.nextCursor).toBeNull();

    // An id that is no issue opens nothing.
    act(() => {
      readyData(hook.result.current).onOpenTopic('xyz');
    });
    await settle();
    expect(topicRequests()).toHaveLength(2);
  });

  it('a list whose first page failed reads it again', async () => {
    answer();
    stub.use([
      { method: 'GET', path: MONEY_PATH, reply: json(200, METHOD_WITH_TOPICS) },
      { method: 'GET', path: RUBRIC_PATH, reply: json(200, RUBRIC) },
      { method: 'GET', path: COVERAGE_PATH, reply: json(200, COVERAGE) },
      { method: 'GET', path: '/v1/money/topics/climate', reply: apiError(404, 'not_found') },
    ]);
    const hook = renderHookWithClient(() => useHowWeCountViewModel());
    await settle();
    act(() => {
      readyData(hook.result.current).onOpenTopic('climate');
    });
    await settle();
    const failed = readyData(hook.result.current).topicLists.climate;
    expect(failed).toMatchObject({ list: null, status: 'moreFailed' });
    const before = topicRequests().length;
    answer();
    act(() => {
      failed?.onMore();
    });
    await settle();
    expect(topicRequests().length).toBe(before + 1);
    expect(readyData(hook.result.current).topicLists.climate?.status).toBe('ready');
  });

  it('nineteen fixed hooks', async () => {
    const errors = vi.spyOn(console, 'error');
    answer();
    const hook = renderHookWithClient(() => useHowWeCountViewModel());
    await settle();
    const topics = ['climate', 'schools', 'transit'];
    for (let render = 0; render < 10; render += 1) {
      const topic = topics[render % topics.length];
      act(() => {
        if (topic !== undefined && render < topics.length) {
          readyData(hook.result.current).onOpenTopic(topic);
        }
      });
      hook.rerender(undefined);
      await settle();
    }
    expect(Object.keys(readyData(hook.result.current).topicLists).sort()).toEqual([
      'climate',
      'schools',
      'transit',
    ]);
    const orderWarnings = errors.mock.calls.filter((call) =>
      call.some(
        (part) =>
          typeof part === 'string' && /order of Hooks|Rendered (more|fewer) hooks/.test(part),
      ),
    );
    expect(orderWarnings).toEqual([]);
  });

  it('a topic anchor opens its list once', async () => {
    answer();
    setRoute('/how-we-count', { '#': 'topic-climate' });
    const hook = renderHookWithClient(() => useHowWeCountViewModel());
    await settle();
    expect(readyData(hook.result.current).anchor).toBe('topic-climate');
    expect(topicRequests()).toHaveLength(1);
    expect(topicRequests()[0]?.path).toBe('/v1/money/topics/climate');
    expect(readyData(hook.result.current).topicLists.climate?.status).toBe('ready');
    hook.rerender(undefined);
    await settle();
    hook.rerender(undefined);
    await settle();
    expect(topicRequests()).toHaveLength(1);
  });

  it('an anchor for a topic the money part does not hold opens nothing', async () => {
    answer();
    setRoute('/how-we-count', { '#': 'topic-schools' });
    const hook = renderHookWithClient(() => useHowWeCountViewModel());
    await settle();
    expect(readyData(hook.result.current).anchor).toBe('topic-schools');
    expect(readyData(hook.result.current).topicLists).toEqual({});
    expect(topicRequests()).toHaveLength(0);
  });

  it('reads the anchor from the hash, and only a known one', async () => {
    answer();
    setRoute('/how-we-count', { '#': 'not-shown' });
    const hook = renderHookWithClient(() => useHowWeCountViewModel());
    await settle();
    expect(readyData(hook.result.current).anchor).toBe('not-shown');
    act(() => {
      setRoute('/how-we-count', { '#': 'coverage' });
    });
    expect(readyData(hook.result.current).anchor).toBe('coverage');
    act(() => {
      setRoute('/how-we-count', { '#': 'topic-1' });
    });
    expect(readyData(hook.result.current).anchor).toBeNull();
  });

  it('a held report refetches the lists', async () => {
    setSessionPresence('present');
    answer();
    const hook = renderHookWithClient(() => useHowWeCountViewModel());
    await settle();
    act(() => {
      readyData(hook.result.current).onOpenTopic('climate');
    });
    await settle();
    const item = readyData(hook.result.current).topicLists.climate?.list?.items[0];
    if (item === undefined) throw new Error('expected a listed committee');
    act(() => {
      readyData(hook.result.current).report.onOpen({
        targetType: item.reportTarget.targetType,
        targetKey: item.reportTarget.targetKey,
        subject: item.name,
      });
    });
    const moneyBefore = requestsTo(MONEY_PATH).length;
    const listBefore = requestsTo('/v1/money/topics/climate').length;
    const rubricBefore = requestsTo(RUBRIC_PATH).length;
    act(() => {
      readyData(hook.result.current).report.onSubmit({
        reason: 'wrong_placement',
        sourceUrl: OFFICIAL,
        note: null,
      });
    });
    await settle();
    expect(requestsTo(REPORTS_PATH)).toHaveLength(1);
    expect(readyData(hook.result.current).report.result).toMatchObject({ held: true });
    expect(requestsTo(MONEY_PATH).length).toBe(moneyBefore + 1);
    expect(requestsTo('/v1/money/topics/climate').length).toBeGreaterThan(listBefore);
    expect(requestsTo(RUBRIC_PATH).length).toBe(rubricBefore);
    expect(requestsTo('/v1/money/topics/healthcare')).toHaveLength(0);
  });

  it('basis keeps its issue', async () => {
    answer();
    const hook = renderHookWithClient(() => useHowWeCountViewModel());
    await settle();
    act(() => {
      readyData(hook.result.current).onOpenTopic('climate');
    });
    await settle();
    const item = readyData(hook.result.current).topicLists.climate?.list?.items[1];
    if (item === undefined) throw new Error('expected a listed committee');
    act(() => {
      readyData(hook.result.current).basis.onOpen(item, 'climate');
    });
    expect(readyData(hook.result.current).basis.item).toEqual(item);
    expect(readyData(hook.result.current).basis.issueId).toBe('climate');
    act(() => {
      readyData(hook.result.current).basis.onClose();
    });
    expect(readyData(hook.result.current).basis.item).toBeNull();
    expect(readyData(hook.result.current).basis.issueId).toBeNull();
  });

  it('onRefresh reads the three again and every opened list', async () => {
    answer();
    const hook = renderHookWithClient(() => useHowWeCountViewModel());
    await settle();
    act(() => {
      readyData(hook.result.current).onOpenTopic('healthcare');
    });
    await settle();
    const counts = (): number[] =>
      [MONEY_PATH, RUBRIC_PATH, COVERAGE_PATH, '/v1/money/topics/healthcare'].map(
        (path) => requestsTo(path).length,
      );
    const before = counts();
    act(() => {
      readyData(hook.result.current).onRefresh();
    });
    await settle();
    expect(counts()).toEqual(before.map((count) => count + 1));
  });
});
