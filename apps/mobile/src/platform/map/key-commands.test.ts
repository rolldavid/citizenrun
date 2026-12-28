import { describe, expect, it } from 'vitest';

import { keyCommandFor, zoomKeyFor } from './key-commands';

describe('keyCommandFor', () => {
  it('Enter selects', () => {
    expect(keyCommandFor({ key: 'Enter' })).toBe('select');
  });

  it('Escape clears', () => {
    expect(keyCommandFor({ key: 'Escape' })).toBe('clear');
  });

  it('other keys give nothing', () => {
    for (const key of ['ArrowUp', 'ArrowLeft', '+', '-', ' ', 'Tab', 'a', 'Esc']) {
      expect(keyCommandFor({ key }), key).toBeNull();
    }
  });

  it('a composing event gives nothing', () => {
    expect(keyCommandFor({ key: 'Enter', isComposing: true })).toBeNull();
    expect(keyCommandFor({ key: 'Escape', isComposing: true })).toBeNull();
  });

  it('a modifier gives nothing', () => {
    expect(keyCommandFor({ key: 'Enter', altKey: true })).toBeNull();
    expect(keyCommandFor({ key: 'Enter', ctrlKey: true })).toBeNull();
    expect(keyCommandFor({ key: 'Escape', metaKey: true })).toBeNull();
  });

  it('modifiers set to false change nothing', () => {
    expect(
      keyCommandFor({
        key: 'Enter',
        isComposing: false,
        altKey: false,
        ctrlKey: false,
        metaKey: false,
      }),
    ).toBe('select');
  });
});

describe('zoomKeyFor', () => {
  it('plus is closer and minus is further, with Shift and without', () => {
    expect(['=', '+', '-', '_'].map((key) => zoomKeyFor({ key }))).toEqual([1, 1, -1, -1]);
  });

  it('other keys, a modifier and a composing event give nothing', () => {
    for (const key of ['ArrowUp', 'Enter', 'Escape', '0', ' ']) {
      expect(zoomKeyFor({ key }), key).toBeNull();
    }
    // The browser's own zoom of the page.
    expect(zoomKeyFor({ key: '=', metaKey: true })).toBeNull();
    expect(zoomKeyFor({ key: '-', ctrlKey: true })).toBeNull();
    expect(zoomKeyFor({ key: '+', isComposing: true })).toBeNull();
  });
});
