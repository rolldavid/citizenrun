import { describe, expect, it } from 'vitest';

import { size } from '@/ui/tokens';

import { awayFrom, cursorFor, hitAt, onBox, pullCorner, signsOf, turned } from './box-geometry';
import type { BoxPlace, CornerName } from './box-geometry';

const CORNERS: readonly CornerName[] = ['nw', 'ne', 'sw', 'se'];

function box(over: Partial<BoxPlace> = {}): BoxPlace {
  return { id: 'a', x: 200, y: 250, width: 160, height: 80, turn: 0, ...over };
}

describe('the boxes on a stage', () => {
  it('an offset turns with its box, clockwise', () => {
    const quarter = turned(10, 0, 90);
    expect(quarter.x).toBeCloseTo(0);
    expect(quarter.y).toBeCloseTo(10);
  });

  it('a turned box is met where it is drawn, and nowhere else', () => {
    // On its side, 160 long from top to bottom.
    const upright = box({ turn: 90 });
    expect(onBox(200, 325, upright)).toBe(true);
    expect(onBox(275, 250, upright)).toBe(false);
    expect(onBox(275, 250, box())).toBe(true);
  });

  it('a small box is a whole target', () => {
    const small = box({ width: 10, height: 6 });
    expect(onBox(200 + size.target / 2 - 1, 250, small)).toBe(true);
    expect(onBox(200 + size.target / 2 + 1, 250, small)).toBe(false);
  });

  it('the box on top is met first, and the ground where there is none', () => {
    const boxes = [box({ id: 'under' }), box({ id: 'over', x: 230 })];
    expect(hitAt(210, 250, boxes, null)).toEqual({ kind: 'box', id: 'over' });
    expect(hitAt(125, 250, boxes, null)).toEqual({ kind: 'box', id: 'under' });
    expect(hitAt(10, 10, boxes, null)).toEqual({ kind: 'ground' });
  });

  it('how far a point is from a box is measured from its edge', () => {
    expect(awayFrom(200, 250, box())).toBe(0);
    expect(awayFrom(200, 320, box())).toBe(30);
    expect(awayFrom(200, 350, box({ turn: 90 }))).toBeCloseTo(20);
  });

  it.each([0, 90, -30])('a corner of the selected box is met turned by %s degrees', (turn) => {
    const place = box({ turn });
    const selected = { place, sides: true };
    for (const name of CORNERS) {
      const sign = signsOf(name);
      const near = turned(sign.x * 80, sign.y * 40, turn);
      const past = turned(sign.x * 100, sign.y * 60, turn);
      const far = turned(sign.x * 130, sign.y * 90, turn);
      const at = (point: { x: number; y: number }) =>
        hitAt(place.x + point.x, place.y + point.y, [place], selected);
      expect(at(near)).toEqual({ kind: 'corner', name });
      expect(at(past)).toEqual({ kind: 'turn', name });
      expect(at(far)).toEqual({ kind: 'ground' });
    }
    expect(hitAt(place.x, place.y, [place], selected)).toEqual({ kind: 'box', id: 'a' });
  });

  it('a side is met on its line where the lines may be set anew, and is the box where not', () => {
    const place = box();
    const at = (sides: boolean) => hitAt(279, 250, [place], { place, sides });
    expect(at(true)).toEqual({ kind: 'side', name: 'e' });
    expect(at(false)).toEqual({ kind: 'box', id: 'a' });
  });

  it('a box beside the selected one is met before the room that turns that one', () => {
    const place = box();
    const other = box({ id: 'b', x: 340, y: 310 });
    const at = hitAt(300, 310, [other, place], { place, sides: false });
    expect(at).toEqual({ kind: 'box', id: 'b' });
  });

  it('a box as small as they come can still be moved by its middle', () => {
    const place = box({ width: size.target, height: size.target });
    expect(hitAt(place.x, place.y, [place], { place, sides: true })).toEqual({
      kind: 'box',
      id: 'a',
    });
  });

  it.each([0, 45, -120])('the corner across from the pulled one stays, turned by %s', (turn) => {
    const words = { width: 150, height: 70 };
    const from = { x: 200, y: 250, turn, scale: 1 };
    for (const name of CORNERS) {
      const sign = signsOf(name);
      const to = pullCorner(from, words, name, sign.x * 37, sign.y * 20, { min: 0.6, max: 4 });
      const across = (at: { x: number; y: number }, scale: number) => {
        const corner = turned((-sign.x * 150 * scale) / 2, (-sign.y * 70 * scale) / 2, turn);
        return { x: at.x + corner.x, y: at.y + corner.y };
      };
      expect(across(to, to.scale).x).toBeCloseTo(across(from, 1).x);
      expect(across(to, to.scale).y).toBeCloseTo(across(from, 1).y);
    }
    const still = pullCorner(from, words, 'se', 0, 0, { min: 0.6, max: 4 });
    expect(still).toEqual({ scale: 1, x: 200, y: 250 });
    expect(pullCorner(from, words, 'se', 9999, 9999, { min: 0.6, max: 4 }).scale).toBeLessThan(
      4.01,
    );
  });

  it('the pointer over a corner turns with the box', () => {
    const corner = { kind: 'corner', name: 'se' } as const;
    expect(cursorFor(corner, 0, 'default')).toBe('nwse-resize');
    expect(cursorFor(corner, 45, 'default')).toBe('ns-resize');
    expect(cursorFor(corner, -45, 'default')).toBe('ew-resize');
    expect(cursorFor({ kind: 'side', name: 'w' }, 90, 'default')).toBe('ns-resize');
    expect(cursorFor({ kind: 'turn', name: 'nw' }, 0, 'default')).toMatch(/, grab$/);
    expect(cursorFor({ kind: 'ground' }, 0, 'default')).toBe('default');
  });
});
