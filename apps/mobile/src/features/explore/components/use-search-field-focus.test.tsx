import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { useSearchFieldFocus } from './use-search-field-focus';

describe('useSearchFieldFocus', () => {
  it('focuses once for each new value', async () => {
    const hook = renderHook(({ seq }: { seq: number }) => useSearchFieldFocus(seq), {
      initialProps: { seq: 0 },
    });
    expect(hook.result.current).toEqual({ fieldKey: 'search-0', autoFocus: false });

    hook.rerender({ seq: 1 });
    // The render that mounts the field for the request carries the focus.
    expect(hook.result.current).toEqual({ fieldKey: 'search-1', autoFocus: true });
    await waitFor(() => {
      expect(hook.result.current).toEqual({ fieldKey: 'search-1', autoFocus: false });
    });

    hook.rerender({ seq: 1 });
    expect(hook.result.current).toEqual({ fieldKey: 'search-1', autoFocus: false });

    hook.rerender({ seq: 2 });
    expect(hook.result.current).toEqual({ fieldKey: 'search-2', autoFocus: true });
    await waitFor(() => {
      expect(hook.result.current).toEqual({ fieldKey: 'search-2', autoFocus: false });
    });
    hook.rerender({ seq: 2 });
    expect(hook.result.current).toEqual({ fieldKey: 'search-2', autoFocus: false });
  });

  it('a value seen while not ready waits', async () => {
    // The screen passes 0 until it is ready, then the request counted meanwhile.
    const hook = renderHook(({ seq }: { seq: number }) => useSearchFieldFocus(seq), {
      initialProps: { seq: 0 },
    });
    hook.rerender({ seq: 0 });
    expect(hook.result.current).toEqual({ fieldKey: 'search-0', autoFocus: false });

    hook.rerender({ seq: 3 });
    expect(hook.result.current).toEqual({ fieldKey: 'search-3', autoFocus: true });
    await waitFor(() => {
      expect(hook.result.current).toEqual({ fieldKey: 'search-3', autoFocus: false });
    });
  });

  it('a first value above zero focuses the field it mounts', () => {
    const hook = renderHook(() => useSearchFieldFocus(1));
    expect(hook.result.current).toEqual({ fieldKey: 'search-1', autoFocus: true });
  });
});
