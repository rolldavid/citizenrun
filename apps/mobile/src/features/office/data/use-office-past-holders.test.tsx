import type { OfficeDetail, PastHolderView } from '@citizenrun/shared';
import { onlineManager } from '@tanstack/react-query';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';

import { useOfficePastHolders } from './use-office-past-holders';

const OFFICE_ID = '01890000-0000-7000-8000-000000000101';
const PATH = `/v1/offices/${OFFICE_ID}/past-holders`;

function holders(from: number, count: number): PastHolderView[] {
  return Array.from({ length: count }, (_each, index) => {
    const n = from + index;
    return {
      id: `01890000-0000-7000-8000-${String(n).padStart(12, '0')}`,
      name: `Holder ${String(n)}`,
      person: null,
      seatLabel: null,
      firstListed: null,
      lastListed: String(2020 - n),
      nextListed: null,
      basis: 'register',
      chosen: null,
      sourceUrl: 'https://archive.example.test/register',
      sourceWithheld: false,
      nextSourceUrl: null,
      quote: null,
      checkedAt: '2026-12-26T06:10:00.000Z',
    };
  });
}

type Office = Pick<OfficeDetail, 'id' | 'pastHolders'>;

const officeOf = (count: number, nextCursor: string | null): Office => ({
  id: OFFICE_ID,
  pastHolders: { items: holders(1, Math.min(count, 10)), count, nextCursor },
});

let stub: ApiStub;

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
});

afterEach(() => {
  onlineManager.setOnline(true);
  vi.unstubAllGlobals();
});

function press(hook: { result: { current: ReturnType<typeof useOfficePastHolders> } }): void {
  const { onShowMore } = hook.result.current;
  if (onShowMore === null) throw new Error('expected "Show more"');
  act(() => {
    onShowMore();
  });
}

describe('useOfficePastHolders', () => {
  it('gives those of the office and asks for nothing', async () => {
    const hook = renderHookWithClient(() => useOfficePastHolders(officeOf(3, null)));
    expect(hook.result.current).toMatchObject({ total: 3, onShowMore: null, more: 'idle' });
    expect(hook.result.current.entries.map((entry) => entry.name)).toEqual([
      'Holder 1',
      'Holder 2',
      'Holder 3',
    ]);
    await act(async () => {
      await Promise.resolve();
    });
    expect(stub.requests).toEqual([]);
  });

  it('reads on from where the first ten end, a page a press', async () => {
    const office = officeOf(35, 'after-10');
    stub.use([
      {
        method: 'GET',
        path: PATH,
        reply: ({ query }) =>
          query.cursor === 'after-10'
            ? json(200, { items: holders(11, 20), nextCursor: 'after-30' })
            : json(200, { items: holders(31, 5), nextCursor: null }),
      },
    ]);
    const hook = renderHookWithClient(() => useOfficePastHolders(office));
    expect(hook.result.current.more).toBe('idle');
    press(hook);
    expect(hook.result.current.more).toBe('loading');
    await waitFor(() => {
      expect(hook.result.current.entries).toHaveLength(30);
    });
    expect(hook.result.current.more).toBe('idle');
    press(hook);
    await waitFor(() => {
      expect(hook.result.current.entries).toHaveLength(35);
    });
    expect(hook.result.current.onShowMore).toBeNull();
    expect(new Set(hook.result.current.entries.map((entry) => entry.key)).size).toBe(35);
    expect(stub.requests.map((request) => request.query.cursor)).toEqual(['after-10', 'after-30']);
    // The most one answer holds: most lists stand whole after one press.
    expect(stub.requests[0]?.query.limit).toBe('50');
  });

  it('counts the rows once the whole list is here', async () => {
    // Two were taken down since the office was read.
    const office = officeOf(34, 'after-10');
    stub.use([
      {
        method: 'GET',
        path: PATH,
        reply: () => json(200, { items: holders(11, 22), nextCursor: null }),
      },
    ]);
    const hook = renderHookWithClient(() => useOfficePastHolders(office));
    expect(hook.result.current.total).toBe(34);
    press(hook);
    await waitFor(() => {
      expect(hook.result.current.entries).toHaveLength(32);
    });
    expect(hook.result.current).toMatchObject({ total: 32, onShowMore: null });
  });

  it('says that it waits for a connection, and reads on when there is one', async () => {
    onlineManager.setOnline(false);
    stub.use([
      {
        method: 'GET',
        path: PATH,
        reply: () => json(200, { items: holders(11, 2), nextCursor: null }),
      },
    ]);
    const office = officeOf(12, 'after-10');
    const hook = renderHookWithClient(() => useOfficePastHolders(office));
    expect(hook.result.current.more).toBe('idle');
    press(hook);
    await waitFor(() => {
      expect(hook.result.current.more).toBe('offline');
    });
    expect(stub.requests).toEqual([]);
    act(() => {
      onlineManager.setOnline(true);
    });
    await waitFor(() => {
      expect(hook.result.current.entries).toHaveLength(12);
    });
  });

  it('keeps the first ten after a failure, and a press tries again', async () => {
    const office = officeOf(12, 'after-10');
    stub.use([
      {
        method: 'GET',
        path: PATH,
        reply: (_request, index) =>
          index === 0
            ? apiError(400, 'invalid_cursor')
            : json(200, { items: holders(11, 2), nextCursor: null }),
      },
    ]);
    const hook = renderHookWithClient(() => useOfficePastHolders(office));
    press(hook);
    await waitFor(() => {
      expect(stub.requests).toHaveLength(1);
    });
    await waitFor(() => {
      expect(hook.result.current.more).toBe('failed');
    });
    expect(hook.result.current.entries).toHaveLength(10);
    // A press while the failed request is still being settled does nothing.
    await waitFor(() => {
      act(() => {
        hook.result.current.onShowMore?.();
      });
      expect(hook.result.current.entries).toHaveLength(12);
    });
    expect(stub.requests).toHaveLength(2);
  });

  it('has none for an answer from before they were sent, or with no office', () => {
    const before = { id: OFFICE_ID } as Office;
    for (const office of [before, null]) {
      const hook = renderHookWithClient(() => useOfficePastHolders(office));
      expect(hook.result.current).toEqual({
        entries: [],
        total: 0,
        onShowMore: null,
        more: 'idle',
      });
    }
  });
});
