import { describe, expect, it } from 'vitest';

import { layersAttribute, statusAttributes } from './test-attributes';

describe('layersAttribute', () => {
  it("lists the caller's ids in the map's order", () => {
    expect(
      layersAttribute(
        ['base-land', 'cr-local-fill-a', 'anchor-fill', 'cr-pins-hit', 'anchor-top'],
        ['cr-pins-hit', 'cr-local-fill-a'],
      ),
    ).toBe('cr-local-fill-a,cr-pins-hit');
  });

  it("leaves out the caller's ids the map lacks and the style's own layers", () => {
    expect(
      layersAttribute(['base-land', 'cr-local-fill-a'], ['cr-local-fill-a', 'cr-pins-hit']),
    ).toBe('cr-local-fill-a');
  });

  it('no layer gives the empty text', () => {
    expect(layersAttribute(['base-land'], [])).toBe('');
    expect(layersAttribute([], ['cr-pins-hit'])).toBe('');
  });
});

describe('statusAttributes', () => {
  it('loading', () => {
    expect(statusAttributes({ kind: 'loading' })).toEqual({ state: 'loading', styleErrors: '0' });
  });

  it('ready carries its count', () => {
    expect(statusAttributes({ kind: 'ready', styleErrors: 0, missing: 0 })).toEqual({
      state: 'ready',
      styleErrors: '0',
    });
    expect(statusAttributes({ kind: 'ready', styleErrors: 3, missing: 0 })).toEqual({
      state: 'ready',
      styleErrors: '3',
    });
  });

  it('an error carries no count', () => {
    expect(statusAttributes({ kind: 'error', code: 'map.style_failed' })).toEqual({
      state: 'error',
      styleErrors: '0',
    });
  });
});
