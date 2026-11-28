import type { OfficeListPage, OfficeSummary } from '@citizenrun/shared';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';

import { useHomeOffices } from './use-home-offices';

const LIST_PATH = '/v1/offices';

function office(n: number): OfficeSummary {
  return {
    ...fixtureOfficeSummary(),
    id: `01890000-0000-7000-8000-${String(500 + n).padStart(12, '0')}`,
    slug: `zz-fixture-office-${String(n)}`,
  };
}

function page(items: OfficeSummary[], nextCursor: string | null): OfficeListPage {
  return { items, nextCursor, total: null };
}

let stub: ApiStub;

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Answers the list by its cursor: no cursor is the first page. */
function listRoute(answer: (cursor: string | undefined, callIndex: number) => StubReply) {
  return {
    method: 'GET' as const,
    path: LIST_PATH,
    reply: (request: { query: Readonly<Record<string, string>> }, callIndex: number) =>
      answer(request.query.cursor, callIndex),
  };
}

function listRequests() {
  return stub.requests.filter((request) => request.method === 'GET' && request.path === LIST_PATH);
}

async function mountLoaded() {
  const hook = renderHookWithClient(() => useHomeOffices());
  await waitFor(() => {
    expect(hook.result.current.pages).not.toBeNull();
  });
  return hook;
}

describe('useHomeOffices', () => {
  it('asks for the offices with no parameters', async () => {
    stub.use([listRoute(() => json(200, page([office(1)], null)))]);
    const hook = renderHookWithClient(() => useHomeOffices());
    expect(hook.result.current.pages).toBeNull();

    await waitFor(() => {
      expect(hook.result.current.pages).toEqual([page([office(1)], null)]);
    });
    expect(listRequests()).toHaveLength(1);
    expect(listRequests()[0]?.query).toEqual({});
    expect(hook.result.current.source.status).toBe('success');
  });

  it('asks for the next page with the cursor', async () => {
    stub.use([
      listRoute((cursor) =>
        json(200, cursor === undefined ? page([office(1)], 'c2') : page([office(2)], null)),
      ),
    ]);
    const hook = await mountLoaded();
    expect(hook.result.current.hasNextPage).toBe(true);

    act(() => {
      hook.result.current.fetchNext();
    });

    await waitFor(() => {
      expect(hook.result.current.pages).toHaveLength(2);
    });
    expect(listRequests().map((request) => request.query)).toEqual([{}, { cursor: 'c2' }]);
    expect(hook.result.current.pages?.[1]?.items).toEqual([office(2)]);
    expect(hook.result.current.hasNextPage).toBe(false);
  });

  it('stops at the end', async () => {
    stub.use([listRoute(() => json(200, page([office(1)], null)))]);
    const hook = await mountLoaded();
    expect(hook.result.current.hasNextPage).toBe(false);

    act(() => {
      hook.result.current.fetchNext();
    });

    await act(async () => {
      await Promise.resolve();
    });
    expect(listRequests()).toHaveLength(1);
    expect(hook.result.current.pages).toHaveLength(1);
  });

  it('reports a failed next page', async () => {
    stub.use([
      listRoute((cursor, callIndex) => {
        if (cursor === undefined) return json(200, page([office(1)], 'c2'));
        return callIndex === 1 ? apiError(500, 'internal') : json(200, page([office(2)], null));
      }),
    ]);
    const hook = await mountLoaded();

    act(() => {
      hook.result.current.fetchNext();
    });
    await waitFor(() => {
      expect(hook.result.current.nextPageFailed).toBe(true);
    });
    // The first page stays loaded.
    expect(hook.result.current.pages).toHaveLength(1);
    expect(hook.result.current.source.status).toBe('success');

    act(() => {
      hook.result.current.retryNext();
    });
    await waitFor(() => {
      expect(hook.result.current.pages).toHaveLength(2);
    });
    expect(hook.result.current.nextPageFailed).toBe(false);
    expect(listRequests().map((request) => request.query)).toEqual([
      {},
      { cursor: 'c2' },
      { cursor: 'c2' },
    ]);
  });
});
