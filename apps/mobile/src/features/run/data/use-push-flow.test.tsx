import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetPushRegistration } from '@/lib/push-registration';
import { push } from '@/platform/push';
import { configureTestApiClient, installApiStub } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { linksFake } from '@/test/platform/links';
import { pushFake } from '@/test/platform/push';

import { usePushFlow } from './use-push-flow';

const appState = vi.hoisted(() => {
  const state: { listeners: Set<(next: string) => void> } = { listeners: new Set() };
  return state;
});

vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  AppState: {
    addEventListener: (_type: 'change', listener: (next: string) => void) => {
      appState.listeners.add(listener);
      return {
        remove: () => {
          appState.listeners.delete(listener);
        },
      };
    },
  },
}));

const TOKENS = '/v1/me/push-tokens';

let stub: ApiStub;

beforeEach(() => {
  stub = installApiStub([{ method: 'POST', path: TOKENS, reply: { kind: 'empty', status: 204 } }]);
  configureTestApiClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetPushRegistration();
  appState.listeners.clear();
});

describe('usePushFlow', () => {
  it('nothing is asked at mount', async () => {
    const reads = vi.spyOn(push, 'getPermission');
    const { result } = renderHook(() => usePushFlow());
    expect(result.current.supported).toBe(true);
    // Counted as granted until the first read answers, so the offer never flashes.
    expect(result.current.permission).toBe('granted');
    await waitFor(() => {
      expect(result.current.permission).toBe('undetermined');
    });
    expect(reads).toHaveBeenCalledTimes(1);
    expect(pushFake.calls).toEqual([]);
  });

  it('enable asks and registers', async () => {
    pushFake.scriptRequestPermission('granted');
    const { result } = renderHook(() => usePushFlow());
    act(() => {
      result.current.onEnable();
    });
    await waitFor(() => {
      expect(stub.requests).toHaveLength(1);
    });
    expect(pushFake.calls).toEqual([{ op: 'requestPermission' }, { op: 'register' }]);
    expect(stub.requests[0]).toMatchObject({
      method: 'POST',
      path: TOKENS,
      body: { token: 'ExponentPushToken[fake]', timezone: 'America/Chicago' },
    });
    expect(result.current.permission).toBe('granted');
  });

  it('a refusal registers nothing', async () => {
    pushFake.scriptRequestPermission('denied');
    const { result } = renderHook(() => usePushFlow());
    act(() => {
      result.current.onEnable();
    });
    await waitFor(() => {
      expect(result.current.permission).toBe('denied');
    });
    expect(pushFake.calls).toEqual([{ op: 'requestPermission' }]);
    expect(stub.requests).toEqual([]);
  });

  it('blocked opens the settings', async () => {
    pushFake.scriptPermission('blocked');
    const { result } = renderHook(() => usePushFlow());
    await waitFor(() => {
      expect(result.current.permission).toBe('blocked');
    });
    act(() => {
      result.current.onOpenSettings();
    });
    expect(linksFake.calls).toEqual([{ op: 'openAppSettings' }]);
    expect(pushFake.calls).toEqual([]);
  });

  it('the web has no push', async () => {
    pushFake.setSupported(false);
    const reads = vi.spyOn(push, 'getPermission');
    const { result } = renderHook(() => usePushFlow());
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.supported).toBe(false);
    expect(result.current.permission).toBe('unsupported');
    expect(reads).not.toHaveBeenCalled();
    expect(appState.listeners.size).toBe(0);
  });

  it('returning to the app re-reads', async () => {
    const reads = vi.spyOn(push, 'getPermission');
    const { result } = renderHook(() => usePushFlow());
    await waitFor(() => {
      expect(result.current.permission).toBe('undetermined');
    });
    pushFake.scriptPermission('granted');
    act(() => {
      for (const listener of [...appState.listeners]) listener('active');
    });
    await waitFor(() => {
      expect(result.current.permission).toBe('granted');
    });
    expect(reads).toHaveBeenCalledTimes(2);
    expect(pushFake.calls).toEqual([]);
  });
});
