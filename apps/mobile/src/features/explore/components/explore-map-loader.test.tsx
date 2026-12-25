import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { useExploreMapLoad, useExploreMapParts } from './explore-map-loader';

const code = vi.hoisted(() => ({ missing: true }));

vi.mock('./explore-map-parts', () => {
  if (code.missing) throw new Error('the code did not arrive');
  return { OfficeMap: () => null };
});

describe('useExploreMapLoad', () => {
  it('says that the code of the map did not arrive, and asks again on a retry', async () => {
    const { result } = renderHook(() => useExploreMapLoad(true));
    const other = renderHook(() => useExploreMapParts(false));
    expect(result.current).toMatchObject({ parts: null, failed: false });
    await waitFor(() => {
      expect(result.current.failed).toBe(true);
    });

    code.missing = false;
    vi.resetModules();
    act(() => {
      result.current.retry();
    });
    expect(result.current.failed).toBe(false);
    await waitFor(() => {
      expect(result.current.parts).not.toBeNull();
    });
    // A page that does not want the map gets no parts, loaded or not.
    other.rerender();
    expect(other.result.current).toBeNull();
  });
});
