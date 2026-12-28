import { act, renderHook, waitFor } from '@testing-library/react';
import { onlineManager } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { linksFake } from '@/test/platform/links';

import { drawnState, onDemand } from './on-demand';

type Parts = { draw: string };
const PARTS: Parts = { draw: 'the page' };

/** A fetch the test settles by hand, counted. */
function heldFetch(error = new Error('the code did not arrive')) {
  const settlers: { arrive: () => void; fail: () => void }[] = [];
  const fetchParts = vi.fn(
    () =>
      new Promise<Parts>((resolve, reject) => {
        settlers.push({
          arrive: () => {
            resolve(PARTS);
          },
          fail: () => {
            reject(error);
          },
        });
      }),
  );
  return { fetchParts, settlers };
}

afterEach(() => {
  onlineManager.setOnline(true);
});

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

  it.each([
    ['online', true],
    ['offline', false],
  ] as const)('a code file that fails again on a retry, %s', async (_name, isOnline) => {
    const file = 'https://app.example.test/_expo/static/js/web/parts-0123456789abcdef.js';
    const { fetchParts, settlers } = heldFetch(
      new Error(`Loading module ${file} failed.\n(error: ${file})`),
    );
    const { useParts } = onDemand(fetchParts);
    const { result } = renderHook(() => useParts());
    const reloads = () => linksFake.calls.filter((call) => call.op === 'reloadOnce');
    settlers[0]?.fail();
    await waitFor(() => {
      expect(result.current.failed).toBe(true);
    });
    // The first failure may be a moment without a connection: it reloads nothing.
    expect(reloads()).toEqual([]);

    onlineManager.setOnline(isOnline);
    linksFake.scriptReloadOnce('chunk_error', [true]);
    act(() => {
      result.current.retry();
    });
    settlers[1]?.fail();
    if (isOnline) {
      await waitFor(() => {
        expect(reloads()).toEqual([{ op: 'reloadOnce', reason: 'chunk_error' }]);
      });
    } else {
      await waitFor(() => {
        expect(result.current.failed).toBe(true);
      });
      expect(reloads()).toEqual([]);
    }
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

  it('fetches ahead once the page is quiet, only while the parts are likely needed', async () => {
    const { fetchParts, settlers } = heldFetch();
    const { useAhead } = onDemand(fetchParts);
    const { rerender } = renderHook(
      ({ likely }) => {
        useAhead(likely);
      },
      { initialProps: { likely: false } },
    );
    expect(linksFake.beQuiet()).toBe(0);
    rerender({ likely: true });
    expect(fetchParts).not.toHaveBeenCalled();
    rerender({ likely: false });
    expect(linksFake.beQuiet()).toBe(0);
    rerender({ likely: true });
    expect(linksFake.beQuiet()).toBe(1);
    expect(fetchParts).toHaveBeenCalledTimes(1);
    settlers[0]?.arrive();
    await act(async () => {
      await Promise.resolve();
    });
    // There already: nothing waits for the next quiet moment.
    rerender({ likely: false });
    rerender({ likely: true });
    expect(linksFake.beQuiet()).toBe(0);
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
