import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { drawnState, onDemand } from './on-demand';

type Parts = { draw: string };
const PARTS: Parts = { draw: 'the page' };

/** A fetch the test settles by hand, counted. */
function heldFetch() {
  const settlers: { arrive: () => void; fail: () => void }[] = [];
  const fetchParts = vi.fn(
    () =>
      new Promise<Parts>((resolve, reject) => {
        settlers.push({
          arrive: () => {
            resolve(PARTS);
          },
          fail: () => {
            reject(new Error('the code did not arrive'));
          },
        });
      }),
  );
  return { fetchParts, settlers };
}

describe('onDemand', () => {
  it('asks once for every reader and gives the parts at once after that', async () => {
    const { fetchParts, settlers } = heldFetch();
    const { load, useParts } = onDemand(fetchParts);
    const first = renderHook(() => useParts());
    const second = renderHook(() => useParts());
    expect(first.result.current).toMatchObject({ parts: null, failed: false });
    expect(fetchParts).toHaveBeenCalledTimes(1);

    settlers[0]?.arrive();
    await waitFor(() => {
      expect(first.result.current.parts).toBe(PARTS);
      expect(second.result.current.parts).toBe(PARTS);
    });
    // A screen that opens later draws its content on its first render.
    const third = renderHook(() => useParts());
    expect(third.result.current.parts).toBe(PARTS);
    await expect(load()).resolves.toBe(PARTS);
    expect(fetchParts).toHaveBeenCalledTimes(1);
  });

  it('says when a try failed, and asks again on a retry', async () => {
    const { fetchParts, settlers } = heldFetch();
    const { useParts } = onDemand(fetchParts);
    const { result } = renderHook(() => useParts());
    settlers[0]?.fail();
    await waitFor(() => {
      expect(result.current.failed).toBe(true);
    });
    expect(result.current.parts).toBeNull();

    act(() => {
      result.current.retry();
    });
    // The new try waits in the loading blocks, not in the error state.
    expect(result.current).toMatchObject({ parts: null, failed: false });
    expect(fetchParts).toHaveBeenCalledTimes(2);
    settlers[1]?.arrive();
    await waitFor(() => {
      expect(result.current.parts).toBe(PARTS);
    });
    expect(result.current.failed).toBe(false);
  });

  it('forgets a warm-up that failed, so the screen asks for itself', async () => {
    const { fetchParts, settlers } = heldFetch();
    const { load, useParts } = onDemand(fetchParts);
    const warm = load();
    settlers[0]?.fail();
    await expect(warm).rejects.toThrow('the code did not arrive');
    const { result } = renderHook(() => useParts());
    expect(fetchParts).toHaveBeenCalledTimes(2);
    settlers[1]?.arrive();
    await waitFor(() => {
      expect(result.current.parts).toBe(PARTS);
    });
  });

  it('asks for nothing until the parts are wanted', () => {
    const { fetchParts } = heldFetch();
    const { useParts } = onDemand(fetchParts);
    const { rerender } = renderHook(({ wanted }) => useParts(wanted), {
      initialProps: { wanted: false },
    });
    expect(fetchParts).not.toHaveBeenCalled();
    rerender({ wanted: true });
    expect(fetchParts).toHaveBeenCalledTimes(1);
  });
});

describe('drawnState', () => {
  type VM = { status: 'loading' } | { status: 'offline' } | { status: 'ready'; data: string };
  const ready: VM = { status: 'ready', data: 'a person' };
  const retry = vi.fn();
  const waiting = { parts: null, failed: false, retry };
  const failed = { parts: null, failed: true, retry };
  const arrived = { parts: PARTS, failed: false, retry };

  it('keeps every state of the data that is not ready', () => {
    const vm = { status: 'offline' } as VM;
    for (const load of [waiting, failed, arrived]) {
      expect(drawnState<VM, Parts>(vm, load)).toBe(vm);
    }
  });

  it('is ready only with both the data and the parts', () => {
    expect(drawnState<VM, Parts>(ready, waiting)).toEqual({ status: 'loading' });
    expect(drawnState<VM, Parts>(ready, arrived)).toEqual({
      status: 'ready',
      vm: ready,
      parts: PARTS,
    });
    expect(drawnState<VM, Parts>(ready, failed)).toEqual({
      status: 'error',
      code: null,
      onRetry: retry,
    });
  });
});
