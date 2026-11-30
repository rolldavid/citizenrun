import { describe, expect, it } from 'vitest';

import { hoverChanged, hoverKeyOf } from './hover-change';
import type { MapFeature } from './types';

function feature(layerId: string, id: number | null): MapFeature {
  return { layerId, sourceId: 'fixture-source', id, properties: {}, point: null, bounds: null };
}

describe('hoverKeyOf', () => {
  it('names the first feature by its layer and id', () => {
    expect(hoverKeyOf([feature('cr-pins-hit', 12), feature('cr-local-fill-a', 7)])).toBe(
      'cr-pins-hit:12',
    );
  });

  it('no feature gives null', () => {
    expect(hoverKeyOf([])).toBeNull();
  });

  it('a first feature with no id gives null', () => {
    expect(hoverKeyOf([feature('cr-local-fill-a', null), feature('cr-pins-hit', 3)])).toBeNull();
  });

  it('the same id on two layers gives two keys', () => {
    expect(hoverKeyOf([feature('cr-local-fill-a', 4)])).toBe('cr-local-fill-a:4');
    expect(hoverKeyOf([feature('cr-state-fill-a', 4)])).toBe('cr-state-fill-a:4');
  });
});

describe('hoverChanged', () => {
  it('a different key, or one key and none, is a change', () => {
    expect(hoverChanged(null, 'cr-pins-hit:12')).toBe(true);
    expect(hoverChanged('cr-pins-hit:12', null)).toBe(true);
    expect(hoverChanged('cr-pins-hit:12', 'cr-pins-hit:13')).toBe(true);
  });

  it('the same key, or none twice, is no change', () => {
    expect(hoverChanged('cr-pins-hit:12', 'cr-pins-hit:12')).toBe(false);
    expect(hoverChanged(null, null)).toBe(false);
  });
});
