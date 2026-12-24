import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { storageFake } from '@/test/platform/storage';

import { clearVisitorZip, setVisitorZip, useVisitorZip } from './visitor-zip';

afterEach(clearVisitorZip);

it('keeps the five digits in memory alone, and changes nothing for another text', () => {
  const { result } = renderHook(() => useVisitorZip());
  expect(result.current).toBeNull();
  act(() => {
    expect(setVisitorZip(' 00034-1234 ')).toBe(true);
  });
  expect(result.current).toBe('00034');
  act(() => {
    expect(setVisitorZip('Fixture City')).toBe(false);
  });
  expect(result.current).toBe('00034');
  expect(storageFake.calls).toEqual([]);
  act(clearVisitorZip);
  expect(result.current).toBeNull();
});
