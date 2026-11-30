import { describe, expect, it } from 'vitest';

import { mixOklab, oklab } from './contrast.ts';

const HEX = /^#[0-9A-F]{6}$/;

function channels(hex: string): [number, number, number] {
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
}

/** The largest difference between two colors in any one channel. */
function channelGap(a: string, b: string): number {
  const x = channels(a);
  const y = channels(b);
  return Math.max(...x.map((value, index) => Math.abs(value - (y[index] ?? 0))));
}

const PAIRS: readonly (readonly [string, string])[] = [
  ['#000000', '#FFFFFF'],
  ['#F6F7FC', '#2747F5'],
  ['#111433', '#FF6A5C'],
  ['#D92D3A', '#6B3DF2'],
  ['#0A89A7', '#ED7CB9'],
];

describe('mixOklab', () => {
  it('mix in OKLab', () => {
    expect(mixOklab('#000000', '#FFFFFF', 0)).toBe('#000000');
    expect(mixOklab('#000000', '#FFFFFF', 1)).toBe('#FFFFFF');
    for (const [x, y] of PAIRS) {
      // Each end of the mix is its own color, back from OKLab within rounding.
      expect(channelGap(mixOklab(x, y, 0), x), `${x} to ${y} at 0`).toBeLessThanOrEqual(1);
      expect(channelGap(mixOklab(x, y, 1), y), `${x} to ${y} at 1`).toBeLessThanOrEqual(1);
      // The middle is the same from either end.
      expect(
        channelGap(mixOklab(x, y, 0.5), mixOklab(y, x, 0.5)),
        `${x} and ${y} at 0.5`,
      ).toBeLessThanOrEqual(1);
      for (const share of [0, 0.22, 0.5, 0.7, 1]) {
        expect(mixOklab(x, y, share), `${x} to ${y} at ${String(share)}`).toMatch(HEX);
      }
    }
  });

  it('mixes lightness in OKLab, not in sRGB', () => {
    // Halfway from black to white in OKLab is L 0.5, a darker gray than the sRGB midpoint.
    const middle = mixOklab('#000000', '#FFFFFF', 0.5);
    expect(oklab(middle).L).toBeCloseTo(0.5, 2);
    expect(channels(middle)[0]).toBeLessThan(0x80);
    expect(channels(middle)).toEqual([
      channels(middle)[0],
      channels(middle)[0],
      channels(middle)[0],
    ]);
  });

  it('clamps a channel the mix carries past the gamut', () => {
    expect(mixOklab('#FF0000', '#0000FF', 1.5)).toMatch(HEX);
    expect(mixOklab('#FF0000', '#0000FF', -0.5)).toMatch(HEX);
  });
});
