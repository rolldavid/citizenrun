import { act } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock, setScreenFocused } from '@/test/router-mock';

import { useScreenFocused } from './navigation';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);

beforeEach(() => {
  resetRouterMock();
});

describe('useScreenFocused', () => {
  it('reports focus and blur', () => {
    const hook = renderHookWithClient(() => useScreenFocused());
    expect(hook.result.current).toBe(true);

    act(() => {
      setScreenFocused(false);
    });
    expect(hook.result.current).toBe(false);

    act(() => {
      setScreenFocused(true);
    });
    expect(hook.result.current).toBe(true);
  });

  it('is not focused when it mounts under a covered screen', () => {
    setScreenFocused(false);
    const hook = renderHookWithClient(() => useScreenFocused());
    expect(hook.result.current).toBe(false);
  });
});
