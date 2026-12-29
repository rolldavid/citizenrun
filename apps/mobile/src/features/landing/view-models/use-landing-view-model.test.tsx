import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearVisitorZip, visitorZip } from '@/lib/visitor-zip';

import { useLandingViewModel } from './use-landing-view-model';

const calls: string[] = [];

vi.mock('@/lib/navigation', () => ({
  navigateTo: (path: string) => calls.push(`open ${path}`),
  welcomeHref: () => '/welcome',
}));
vi.mock('@/lib/visitor-near', () => ({
  askWhereVisitorIs: () => calls.push('ask'),
}));

beforeEach(() => {
  calls.length = 0;
});
afterEach(() => {
  clearVisitorZip();
});

describe('the ways from the landing into Explore', () => {
  it('asks for nothing before a press', () => {
    renderHook(() => useLandingViewModel());
    expect(calls).toEqual([]);
  });

  it('opens Explore first and then asks where the visitor is', () => {
    const { result } = renderHook(() => useLandingViewModel());
    act(() => {
      result.current.onExplore();
    });
    expect(calls).toEqual(['open /explore', 'ask']);
  });

  it('keeps a ZIP code in memory, out of the address, and asks for no position', () => {
    const { result } = renderHook(() => useLandingViewModel());
    expect(result.current.onZip('00034')).toBe(true);
    expect(visitorZip()).toBe('00034');
    expect(calls).toEqual(['open /explore']);
  });

  it('stays where it is for a text that is no ZIP code', () => {
    const { result } = renderHook(() => useLandingViewModel());
    expect(result.current.onZip('12')).toBe(false);
    expect(visitorZip()).toBeNull();
    expect(calls).toEqual([]);
  });
});
