import type { MoneyMethod } from '@citizenrun/shared/api';
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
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
  platforms: [{ key: 'fec:C00000101', name: 'Fixture Platform A', basis: 'A fixture basis.' }],
  filersByStatus: [{ cycle: 2026, line: 'line23', status: 'reconciled', count: 412 }],
  notShown: [],
  topics: null,
  loaded: { version: '2026-11-20.1', loadedAt: '2026-11-20T09:00:00.000Z' },
  donorCategories: null,
};

let stub: ApiStub;

function answer(reply: StubReply): void {
  stub.use([{ method: 'GET', path: '/v1/money/method', reply }]);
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
  queryClientFake.reset();
});

describe('useHowWeCountViewModel', () => {
  it('is loading until E-FND-04 answers', async () => {
    answer({ kind: 'hang' });
    const hook = renderHookWithClient(() => useHowWeCountViewModel());
    await settle();
    expect(hook.result.current).toEqual({ status: 'loading' });
  });

  it('404 gives notFound', async () => {
    answer(apiError(404, 'not_found'));
    const hook = renderHookWithClient(() => useHowWeCountViewModel());
    await settle();
    expect(hook.result.current).toEqual({ status: 'notFound' });
  });

  it('another failure gives error, and its retry asks again', async () => {
    answer(apiError(503, 'unavailable'));
    const hook = renderHookWithClient(() => useHowWeCountViewModel());
    await settle();
    const vm = hook.result.current;
    if (vm.status !== 'error') throw new Error(`expected error, got ${vm.status}`);
    expect(vm.code).toBe('unavailable');
    answer(json(200, METHOD));
    act(() => {
      vm.onRetry();
    });
    await settle();
    expect(readyData(hook.result.current).money).toMatchObject({ status: 'ready' });
  });

  it('ready passes MoneyMethod unchanged', async () => {
    answer(json(200, METHOD));
    const hook = renderHookWithClient(() => useHowWeCountViewModel());
    await settle();
    const data = readyData(hook.result.current);
    expect(data.money).toEqual({ status: 'ready', data: METHOD, refreshing: false, stale: false });
    expect(data.correctionsHref).toBe('/corrections');
    expect(data.supportHref).toBe('http://api.test/support');
    expect(data.anchor).toBeNull();
    expect(data.publicPage).toBeNull();
    expect(stub.requests.map((request) => request.path)).toEqual(['/v1/money/method']);
  });

  it('reads the anchor from the hash, and only a known one', async () => {
    answer(json(200, METHOD));
    setRoute('/how-we-count', { '#': 'not-shown' });
    const hook = renderHookWithClient(() => useHowWeCountViewModel());
    await settle();
    expect(readyData(hook.result.current).anchor).toBe('not-shown');
    act(() => {
      setRoute('/how-we-count', { '#': 'topic-1' });
    });
    expect(readyData(hook.result.current).anchor).toBeNull();
  });

  it('onRefresh reads E-FND-04 again', async () => {
    answer(json(200, METHOD));
    const hook = renderHookWithClient(() => useHowWeCountViewModel());
    await settle();
    act(() => {
      readyData(hook.result.current).onRefresh();
    });
    await settle();
    expect(stub.requests).toHaveLength(2);
  });
});
