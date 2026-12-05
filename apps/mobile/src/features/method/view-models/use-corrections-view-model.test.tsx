import type { CorrectionItem, CorrectionsPage } from '@citizenrun/shared/api';
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, RecordedRequest, StubReply } from '@/test/api-stub';
import { queryClientFake } from '@/test/platform/query-client';
import { renderHookWithClient } from '@/test/render-hook';

import type { CorrectionsViewModel } from './corrections.types';
import { useCorrectionsViewModel } from './use-corrections-view-model';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));

function item(n: number): CorrectionItem {
  const id = `C0000000${String(n)}`;
  return {
    id: `01890000-0000-7000-8000-00000000c00${String(n)}`,
    kind: 'correction',
    date: '2026-11-12',
    targetType: 'money_row',
    subject: {
      kind: 'committee',
      key: `fec:${id}`,
      name: `Fixture Committee ${String(n)}`,
      href: `/committees/${id}`,
    },
    line: { template: 'record.correction_in_force', values: { date: '2026-11-12' } },
  };
}

const FIRST: CorrectionsPage = { items: [item(1), item(2)], nextCursor: 'cursor-2' };
const SECOND: CorrectionsPage = { items: [item(3)], nextCursor: null };

let stub: ApiStub;

function answer(reply: StubReply | ((request: RecordedRequest, index: number) => StubReply)): void {
  stub.use([{ method: 'GET', path: '/v1/corrections', reply }]);
}

/** The first page, then whatever `next` answers for the page after it. */
function pages(next: (index: number) => StubReply): (request: RecordedRequest) => StubReply {
  let later = 0;
  return (request) => {
    if (request.query.cursor === undefined) return json(200, FIRST);
    const reply = next(later);
    later += 1;
    return reply;
  };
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

function readyData(vm: CorrectionsViewModel) {
  if (vm.status !== 'ready') throw new Error(`expected ready, got ${vm.status}`);
  return vm.data;
}

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
  queryClientFake.reset();
});

describe('useCorrectionsViewModel', () => {
  it('404 gives notFound', async () => {
    answer(apiError(404, 'not_found'));
    const hook = renderHookWithClient(() => useCorrectionsViewModel());
    await settle();
    expect(hook.result.current).toEqual({ status: 'notFound' });
  });

  it('a failed first page is the screen error', async () => {
    answer(apiError(503, 'unavailable'));
    const hook = renderHookWithClient(() => useCorrectionsViewModel());
    await settle();
    expect(hook.result.current).toMatchObject({ status: 'error', code: 'unavailable' });
  });

  it('pages with limit=20 and no filter, then the next page on onEndReached', async () => {
    answer(pages(() => json(200, SECOND)));
    const hook = renderHookWithClient(() => useCorrectionsViewModel());
    await settle();
    let data = readyData(hook.result.current);
    expect(stub.requests.map((request) => request.query)).toEqual([{ limit: '20' }]);
    expect(data.items.status).toBe('ready');
    expect(data.items.items).toEqual([
      { item: item(1), href: '/committees/C00000001' },
      { item: item(2), href: '/committees/C00000002' },
    ]);
    expect(data.howHref).toBe('/how-we-count#corrections');
    expect(data.supportHref).toBe('http://api.test/support');
    expect(data.publicPage).toBeNull();

    act(() => {
      data.items.onEndReached();
    });
    await settle();
    data = readyData(hook.result.current);
    expect(stub.requests.map((request) => request.query)).toEqual([
      { limit: '20' },
      { limit: '20', cursor: 'cursor-2' },
    ]);
    expect(data.items.items.map((entry) => entry.item.id)).toEqual([
      item(1).id,
      item(2).id,
      item(3).id,
    ]);
    expect(data.items.status).toBe('end');
    // At the end nothing more is asked.
    act(() => {
      readyData(hook.result.current).items.onEndReached();
    });
    await settle();
    expect(stub.requests).toHaveLength(2);
  });

  it('a failed next page gives moreFailed, and onRetryMore retries', async () => {
    answer(pages((index) => (index === 0 ? apiError(503, 'unavailable') : json(200, SECOND))));
    const hook = renderHookWithClient(() => useCorrectionsViewModel());
    await settle();
    act(() => {
      readyData(hook.result.current).items.onEndReached();
    });
    await settle();
    let data = readyData(hook.result.current);
    expect(data.items.status).toBe('moreFailed');
    expect(data.items.items).toHaveLength(2);

    act(() => {
      data.items.onRetryMore();
    });
    await settle();
    data = readyData(hook.result.current);
    expect(data.items.status).toBe('end');
    expect(data.items.items).toHaveLength(3);
    expect(stub.requests.map((request) => request.query.cursor ?? null)).toEqual([
      null,
      'cursor-2',
      'cursor-2',
    ]);
  });
});
