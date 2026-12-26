import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { OfficeBlockId } from './present-office';
import { useSectionLanding } from './use-section-landing';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** The landing of a page with the given blocks placed; `moves` is every move, first ones marked. */
function landingOn(section: 'results' | null, placed: Set<OfficeBlockId>) {
  const moves: string[] = [];
  const land = (id: OfficeBlockId, first: boolean): boolean => {
    if (!placed.has(id)) return false;
    moves.push(first ? `${id}, with the focus` : id);
    return true;
  };
  const { result } = renderHook(() => useSectionLanding(section, land));
  return {
    moves,
    place: (...ids: OfficeBlockId[]) => {
      ids.forEach((id) => placed.add(id));
      act(() => {
        result.current.onPlaced();
      });
    },
    take: () => {
      act(() => {
        result.current.onTaken();
      });
    },
  };
}

describe('the section an address names', () => {
  it('is where the page opens, and stays in place while the blocks above it settle', () => {
    const page = landingOn('results', new Set());
    page.place('pay');
    expect(page.moves).toEqual([]);
    page.place('results');
    page.place('filing');
    expect(page.moves).toEqual(['results, with the focus', 'results']);
    vi.advanceTimersByTime(1500);
    page.place('budget');
    expect(page.moves).toHaveLength(2);
  });

  it('never moves a page the person has taken hold of, nor one with no section in its address', () => {
    const page = landingOn('results', new Set());
    page.place('results');
    page.take();
    page.place('filing');
    expect(page.moves).toHaveLength(1);
    const plain = landingOn(null, new Set(['results']));
    plain.place('filing');
    expect(plain.moves).toEqual([]);
  });

  it('is the last ballot while it has no result, before the results of older votes', () => {
    const page = landingOn('results', new Set());
    page.place('results', 'lastBallot');
    expect(page.moves).toEqual(['lastBallot, with the focus']);
  });

  it('is how the office is won where electoral votes win it and no other result stands', () => {
    const page = landingOn('results', new Set());
    page.place('electoral');
    expect(page.moves).toEqual(['electoral, with the focus']);
    const both = landingOn('results', new Set());
    both.place('results', 'electoral');
    expect(both.moves).toEqual(['results, with the focus']);
  });
});
