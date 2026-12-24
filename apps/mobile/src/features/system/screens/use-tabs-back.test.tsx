import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useTabsBack } from './use-tabs-back';

const stack = vi.hoisted((): { state: { index?: number } | undefined } => ({ state: undefined }));

vi.mock('expo-router', () => ({
  useNavigation: () => ({ getState: () => stack.state }),
}));

describe('useTabsBack', () => {
  beforeEach(() => {
    stack.state = undefined;
  });

  it("sends back to Home first in the app's own tabs", () => {
    stack.state = { index: 0 };
    expect(renderHook(() => useTabsBack()).result.current).toBe('firstRoute');
    // Before the stack has a state, and in one opened from a link that names no index.
    stack.state = undefined;
    expect(renderHook(() => useTabsBack()).result.current).toBe('firstRoute');
    stack.state = {};
    expect(renderHook(() => useTabsBack()).result.current).toBe('firstRoute');
  });

  it('sends back to the page under tabs that were opened over one', () => {
    stack.state = { index: 1 };
    expect(renderHook(() => useTabsBack()).result.current).toBe('none');
  });

  it('keeps its answer while pages open and close over the tabs', () => {
    stack.state = { index: 0 };
    const view = renderHook(() => useTabsBack());
    stack.state = { index: 1 };
    view.rerender();
    expect(view.result.current).toBe('firstRoute');
  });
});
