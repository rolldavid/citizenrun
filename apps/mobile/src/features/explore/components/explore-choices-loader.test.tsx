import { renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

import type { PartsLoad } from '@/lib/on-demand';

import { useExplorePanel } from './explore-choices-loader';
import type { ExploreChoices } from './explore-choices-loader';

const state = vi.hoisted(() => ({ asked: [] as boolean[], load: {} }));
vi.mock('@/lib/on-demand', () => ({
  onDemand: () => ({
    load: vi.fn(),
    useAhead: vi.fn(),
    useParts: (wanted: boolean) => {
      state.asked.push(wanted);
      return state.load;
    },
  }),
}));

const PARTS = {} as ExploreChoices;
const retry = vi.fn();
const close = vi.fn();
const answer = (load: Partial<PartsLoad<ExploreChoices>>): void => {
  state.load = { parts: null, failed: false, retry, ...load };
};

beforeEach(() => {
  state.asked = [];
  vi.clearAllMocks();
});

it('asks for the code of a panel with the press that opens it', () => {
  answer({});
  const { result, rerender } = renderHook(({ open }) => useExplorePanel(open, close), {
    initialProps: { open: false },
  });
  expect(state.asked.at(-1)).toBe(false);
  rerender({ open: true });
  expect(state.asked.at(-1)).toBe(true);
  expect(result.current).toBeNull();
  answer({ parts: PARTS });
  rerender({ open: true });
  expect(result.current).toBe(PARTS);
  expect(close).not.toHaveBeenCalled();
});

it('closes a panel whose code did not come, so the next press asks again', () => {
  answer({ failed: true });
  const { rerender } = renderHook(({ open }) => useExplorePanel(open, close), {
    initialProps: { open: false },
  });
  // One that failed ahead of a press is nobody's.
  expect(close).not.toHaveBeenCalled();
  rerender({ open: true });
  expect(close).toHaveBeenCalledOnce();
  expect(retry).toHaveBeenCalledOnce();
});
