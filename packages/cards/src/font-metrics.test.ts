import { describe, expect, it } from 'vitest';
import { FONT_COVERAGE } from '@citizenrun/shared';
import fontMetrics from './font-metrics.json' with { type: 'json' };
import type { FontMetrics } from './layout-text.ts';

const METRICS = fontMetrics as FontMetrics;
const FACES = [
  'PlusJakartaSans-Regular',
  'PlusJakartaSans-SemiBold',
  'PlusJakartaSans-Bold',
  'PlusJakartaSans-ExtraBold',
] as const;

/** The code points of a face's table at U+0020 and above, ascending. */
function tableCodePoints(face: keyof FontMetrics): number[] {
  return Object.keys(METRICS[face].advances)
    .map((ch) => ch.codePointAt(0) ?? -1)
    .filter((point) => point >= 0x20)
    .sort((a, b) => a - b);
}

function rangeCodePoints(ranges: readonly (readonly [number, number])[]): number[] {
  const points: number[] = [];
  for (const [first, last] of ranges) {
    for (let point = first; point <= last; point += 1) points.push(point);
  }
  return points.sort((a, b) => a - b);
}

describe('font metrics', () => {
  it('metrics table', () => {
    const extraBold = METRICS['PlusJakartaSans-ExtraBold'].advances;
    expect([extraBold['0'], extraBold['1'], extraBold['$'], extraBold[',']]).toEqual([
      700, 413, 647, 386,
    ]);
    const semiBold = METRICS['PlusJakartaSans-SemiBold'].advances;
    expect([semiBold.n, semiBold[' '], semiBold['…']]).toEqual([586, 175, 747]);
    const regular = METRICS['PlusJakartaSans-Regular'].advances;
    expect([regular.n, regular[' ']]).toEqual([573, 170]);
    expect(Object.keys(METRICS)).toEqual(FACES);
    for (const face of FACES) {
      expect(METRICS[face].capHeight, face).toBe(745);
      expect(METRICS[face].unitsPerEm, face).toBe(1000);
    }
  });

  it('coverage matches FONT_COVERAGE', () => {
    const sans = rangeCodePoints(FONT_COVERAGE.sans);
    expect(sans).toHaveLength(442);
    for (const face of FACES) {
      expect(tableCodePoints(face), face).toEqual(sans);
    }
  });
});
