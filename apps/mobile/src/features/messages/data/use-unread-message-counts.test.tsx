import { waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { liveKeys } from '@/lib/realtime/query-keys';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';

import { useUnreadMessageCounts } from './use-unread-message-counts';

const PATH = '/v1/messages/unread-count';

let stub: ApiStub;

beforeEach(() => {
  stub = installApiStub([
    { method: 'GET', path: PATH, reply: json(200, { messages: 2, requests: 4 }) },
  ]);
  configureTestApiClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useUnreadMessageCounts', () => {
  it('requests nothing and returns null while disabled', async () => {
    const { result } = renderHookWithClient(() => useUnreadMessageCounts({ enabled: false }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(result.current).toBeNull();
    expect(stub.requests).toEqual([]);
  });

  it('returns the counts cached under the generated key', () => {
    const { result, client } = renderHookWithClient(() =>
      useUnreadMessageCounts({ enabled: false }),
    );
    expect(result.current).toBeNull();
    // The live updates' key, where the socket's `unread` frame lands.
    client.setQueryData(liveKeys.unreadCounts(), { messages: 3, requests: 1 });
    return waitFor(() => {
      expect(result.current).toEqual({ messages: 3, requests: 1 });
    });
  });

  it('requests the counts when enabled', async () => {
    const { result } = renderHookWithClient(() => useUnreadMessageCounts({ enabled: true }));
    await waitFor(() => {
      expect(result.current).toEqual({ messages: 2, requests: 4 });
    });
    expect(stub.requests.map((request) => `${request.method} ${request.path}`)).toEqual([
      `GET ${PATH}`,
    ]);
  });
});
