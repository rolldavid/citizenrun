import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { noteOpener } from '@/lib/opener';

import { useFocusBackOnReturn } from './focus-back';

let row: HTMLButtonElement;
let other: HTMLButtonElement;

beforeEach(() => {
  vi.useFakeTimers();
  row = document.body.appendChild(document.createElement('button'));
  other = document.body.appendChild(document.createElement('button'));
});

afterEach(() => {
  vi.useRealTimers();
  row.remove();
  other.remove();
});

/** The page is seen, a row of it is pressed, and what it opened lies over the page. */
function openFromRow() {
  const page = renderHook(
    ({ inFront }) => {
      useFocusBackOnReturn(inFront);
    },
    { initialProps: { inFront: true } },
  );
  row.focus();
  noteOpener();
  row.blur();
  page.rerender({ inFront: false });
  return page;
}

describe('useFocusBackOnReturn', () => {
  it('gives the focus to the row what lay over the page was opened from', () => {
    const page = openFromRow();
    page.rerender({ inFront: true });
    vi.runAllTimers();
    expect(document.activeElement).toBe(row);
  });

  it('leaves the focus where something else has it', () => {
    const page = openFromRow();
    page.rerender({ inFront: true });
    other.focus();
    vi.runAllTimers();
    expect(document.activeElement).toBe(other);
  });

  it('gives it to nothing that has left the page', () => {
    const page = openFromRow();
    row.remove();
    page.rerender({ inFront: true });
    vi.runAllTimers();
    expect(document.activeElement).toBe(document.body);
  });

  it('takes none for a page seen for the first time', () => {
    row.focus();
    noteOpener();
    row.blur();
    renderHook(() => {
      useFocusBackOnReturn(true);
    });
    vi.runAllTimers();
    expect(document.activeElement).toBe(document.body);
  });
});
