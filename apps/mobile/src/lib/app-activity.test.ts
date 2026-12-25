// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { queryClientFake } from '@/test/platform/query-client';

import { isAppFocused, isAppOnline, subscribeAppReturn, useAppFocused } from './app-activity';

afterEach(() => {
  cleanup();
});

describe('useAppFocused', () => {
  it('reads the focus manager and re-renders when the app regains focus', () => {
    queryClientFake.setFocused(false);
    const hook = renderHook(() => useAppFocused());
    expect(hook.result.current).toBe(false);

    act(() => {
      queryClientFake.setFocused(true);
    });
    expect(hook.result.current).toBe(true);

    act(() => {
      queryClientFake.setFocused(false);
    });
    expect(hook.result.current).toBe(false);
  });
});

describe('isAppOnline', () => {
  it('reads the online manager at the moment it is called', () => {
    expect(isAppOnline()).toBe(true);
    queryClientFake.setOnline(false);
    expect(isAppOnline()).toBe(false);
    queryClientFake.setOnline(true);
    expect(isAppOnline()).toBe(true);
  });
});

describe('subscribeAppReturn', () => {
  it('tells when the network or the app comes back, and never when one goes', () => {
    const onReturn = vi.fn();
    const stop = subscribeAppReturn(onReturn);
    queryClientFake.setOnline(false);
    queryClientFake.setFocused(false);
    expect(isAppFocused()).toBe(false);
    expect(onReturn).not.toHaveBeenCalled();
    queryClientFake.setOnline(true);
    expect(onReturn).toHaveBeenCalledTimes(1);
    queryClientFake.setFocused(true);
    expect(isAppFocused()).toBe(true);
    expect(onReturn).toHaveBeenCalledTimes(2);

    stop();
    queryClientFake.setOnline(false);
    queryClientFake.setOnline(true);
    queryClientFake.setFocused(false);
    queryClientFake.setFocused(true);
    expect(onReturn).toHaveBeenCalledTimes(2);
  });
});
