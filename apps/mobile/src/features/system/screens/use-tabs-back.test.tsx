import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useTabsBack } from './use-tabs-back';

const stack = vi.hoisted(() => ({ overPage: false }));

vi.mock('expo-router', () => ({ useCanDismiss: () => stack.overPage }));

describe('useTabsBack', () => {
  beforeEach(() => {
    stack.overPage = false;
  });

  it("sends back to Home first in the app's own tabs", () => {
    expect(renderHook(() => useTabsBack()).result.current).toBe('firstRoute');
  });

  it('sends back to the page under tabs that were opened over one', () => {
    stack.overPage = true;
    expect(renderHook(() => useTabsBack()).result.current).toBe('none');
  });

  it('keeps its answer while pages open and close over the tabs', () => {
    const view = renderHook(() => useTabsBack());
    stack.overPage = true;
    view.rerender();
    expect(view.result.current).toBe('firstRoute');
  });
});
