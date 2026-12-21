// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { queryClientFake } from '@/test/platform/query-client';

import { isAppOnline, useAppFocused } from './app-activity';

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
