import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetPushRegistration } from '@/lib/push-registration';
import { push } from '@/platform/push';
import { configureTestApiClient, installApiStub } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { linksFake } from '@/test/platform/links';
import { pushFake } from '@/test/platform/push';
import { resetRouterMock } from '@/test/router-mock';

import { usePushDeviceState } from './push-permission';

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

function emitAppState(next: string): void {
  for (const listener of [...appState.listeners]) {
    listener(next);
  }
}

beforeEach(() => {
  stub = installApiStub([{ method: 'POST', path: TOKENS, reply: { kind: 'empty', status: 204 } }]);
  configureTestApiClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetPushRegistration();
  resetRouterMock();
  appState.listeners.clear();
});

describe('usePushDeviceState', () => {
  it('reads the permission on mount', async () => {
    pushFake.scriptPermission('denied');
    const { result } = renderHook(() => usePushDeviceState());
    expect(result.current.known).toBe(false);
    expect(result.current.supported).toBe(true);
    await waitFor(() => {
      expect(result.current.known).toBe(true);
    });
    expect(result.current.permission).toBe('denied');
    expect(result.current.registered).toBe(false);
    expect(pushFake.calls).toEqual([]);
  });

  it('asks, then registers after a grant', async () => {
    pushFake.scriptPermission('undetermined');
    pushFake.scriptRequestPermission('granted');
    const { result } = renderHook(() => usePushDeviceState());
    await waitFor(() => {
      expect(result.current.known).toBe(true);
    });
    expect(result.current.permission).toBe('undetermined');
    expect(pushFake.calls).toEqual([]);

    act(() => {
      result.current.onEnable();
    });
    await waitFor(() => {
      expect(result.current.registered).toBe(true);
    });
    expect(pushFake.calls[0]).toEqual({ op: 'requestPermission' });
    expect(pushFake.calls).toEqual([{ op: 'requestPermission' }, { op: 'register' }]);
    expect(stub.requests).toHaveLength(1);
    expect(stub.requests[0]).toMatchObject({ method: 'POST', path: TOKENS });
    expect(result.current.permission).toBe('granted');
  });

  it("granted without the owner's push inputs is not registered", async () => {
    pushFake.scriptPermission('granted');
    pushFake.scriptRegister({ kind: 'failed', code: 'push.not_configured' });
    const { result } = renderHook(() => usePushDeviceState());
    await waitFor(() => {
      expect(pushFake.calls).toEqual([{ op: 'register' }]);
    });
    await waitFor(() => {
      expect(result.current.permission).toBe('granted');
    });
    expect(stub.requests).toEqual([]);
    expect(result.current.registered).toBe(false);
  });

  it('never asks when blocked', async () => {
    pushFake.scriptPermission('blocked');
    const { result } = renderHook(() => usePushDeviceState());
    await waitFor(() => {
      expect(result.current.permission).toBe('blocked');
    });
    act(() => {
      result.current.onEnable();
    });
    expect(pushFake.calls).toEqual([]);

    act(() => {
      result.current.onOpenSettings();
    });
    expect(linksFake.calls).toEqual([{ op: 'openAppSettings' }]);
    expect(stub.requests).toEqual([]);
  });

  it('the web has no push', () => {
    pushFake.setSupported(false);
    const { result } = renderHook(() => usePushDeviceState());
    expect(result.current.known).toBe(true);
    expect(result.current.supported).toBe(false);
    expect(result.current.permission).toBe('unsupported');
    expect(result.current.registered).toBe(false);
    act(() => {
      result.current.onEnable();
    });
    expect(pushFake.calls).toEqual([]);
    expect(appState.listeners.size).toBe(0);
  });

  it('re-reads on return to the app', async () => {
    pushFake.scriptPermission('denied');
    const { result } = renderHook(() => usePushDeviceState());
    await waitFor(() => {
      expect(result.current.permission).toBe('denied');
    });

    pushFake.scriptPermission('granted');
    act(() => {
      emitAppState('background');
    });
    expect(result.current.permission).toBe('denied');
    act(() => {
      emitAppState('active');
    });
    await waitFor(() => {
      expect(result.current.permission).toBe('granted');
    });
  });

  it('a failed read still counts as read', async () => {
    vi.spyOn(push, 'getPermission').mockRejectedValue(new Error('read failed'));
    const { result } = renderHook(() => usePushDeviceState());
    await waitFor(() => {
      expect(result.current.known).toBe(true);
    });
    expect(result.current.permission).toBe('undetermined');
  });

  it('stops listening when it unmounts', async () => {
    const { result, unmount } = renderHook(() => usePushDeviceState());
    await waitFor(() => {
      expect(result.current.known).toBe(true);
    });
    expect(appState.listeners.size).toBe(1);
    unmount();
    expect(appState.listeners.size).toBe(0);
  });
});
