import type { SearchResult } from '@citizenrun/shared';
import { waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { fixtureUser } from '@/lib/view-models/__fixtures__/social';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';

import { useRecipientSearch } from './use-recipient-search';

const PATH = '/v1/search';
const DANA = fixtureUser({
  id: '01890000-0000-7000-8000-000000003501',
  handle: 'dana.okafor',
  name: 'Dana Okafor',
  avatar: null,
});
const DALE = fixtureUser({
  id: '01890000-0000-7000-8000-000000003502',
  handle: 'test_dale',
  name: null,
  avatar: null,
});

const MIXED: SearchResult = {
  searchId: 'search-1',
  intent: 'name',
  powers: [],
  items: [
    { kind: 'user', user: DANA },
    { kind: 'office', office: fixtureOfficeSummary(), via: 'name', powerId: null },
    { kind: 'user', user: DALE },
  ],
};

let stub: ApiStub;

function answer(reply: StubReply): void {
  stub.use([{ method: 'GET', path: PATH, reply }]);
}

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useRecipientSearch', () => {
  it('search sends type=user and keeps users only', async () => {
    answer(json(200, MIXED));
    const { result } = renderHookWithClient(() => useRecipientSearch('da'));
    expect(result.current.status).toBe('loading');
    await waitFor(() => {
      expect(result.current.status).toBe('ready');
    });
    expect(stub.requests.map((request) => request.query)).toEqual([
      { q: 'da', type: 'user', limit: '20' },
    ]);
    expect(result.current.users).toEqual([DANA, DALE]);
    expect(result.current.errorCode).toBeNull();
  });

  it('asks for nothing while the query is null', async () => {
    answer(json(200, MIXED));
    const { result } = renderHookWithClient(() => useRecipientSearch(null));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(result.current).toEqual({ status: 'idle', users: [], errorCode: null });
    expect(stub.requests).toEqual([]);
  });

  it('reports an error with its code', async () => {
    answer(apiError(429, 'rate_limited'));
    const { result } = renderHookWithClient(() => useRecipientSearch('dana'));
    await waitFor(() => {
      expect(result.current.status).toBe('error');
    });
    expect(result.current.errorCode).toBe('rate_limited');
    expect(result.current.users).toEqual([]);
  });

  it('keeps no answer once nothing reads it', async () => {
    answer(json(200, MIXED));
    const { result, unmount, client } = renderHookWithClient(() => useRecipientSearch('da'));
    await waitFor(() => {
      expect(result.current.status).toBe('ready');
    });
    unmount();
    await waitFor(() => {
      expect(client.getQueryCache().findAll({ queryKey: [PATH] })).toEqual([]);
    });
  });
});
