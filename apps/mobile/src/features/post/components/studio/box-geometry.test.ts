import { describe, expect, it } from 'vitest';

import { size } from '@/ui/tokens';

import { handlePlaces, hitAt, onBox, turned, turnsUnder } from './box-geometry';
import type { BoxPlace } from './box-geometry';

const STAGE = { width: 400, height: 500 };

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

  it('a handle of the selected box is met before any box, turned with it', () => {
    const place = box({ turn: 90 });
    const handles = handlePlaces({ width: 160, height: 80 }, { sides: true, under: false });
    const selected = { place, handles };
    for (const handle of handles) {
      const at = turned(handle.x, handle.y, place.turn);
      expect(hitAt(place.x + at.x, place.y + at.y, [place], selected), handle.name).toEqual({
        kind: 'handle',
        name: handle.name,
      });
    }
    expect(hitAt(place.x, place.y, [place], selected)).toEqual({ kind: 'box', id: 'a' });
  });

  it('the handles of a small box keep whole targets apart', () => {
    const corners = handlePlaces({ width: 8, height: 8 }, { sides: false, under: false }).filter(
      (handle) => handle.name !== 'turn',
    );
    expect(corners).toHaveLength(4);
    for (const one of corners) {
      for (const other of corners) {
        if (one === other) continue;
        expect(
          Math.max(Math.abs(one.x - other.x), Math.abs(one.y - other.y)),
        ).toBeGreaterThanOrEqual(size.target);
      }
    }
  });

  it('a wide box of one line keeps its handles on its frame, and one of several lines has room for six', () => {
    const at = (name: string, sides: boolean): { x: number; y: number } => {
      const found = handlePlaces({ width: 200, height: 48 }, { sides, under: false }).find(
        (handle) => handle.name === name,
      );
      if (found === undefined) throw new Error(`no handle ${name}`);
      return found;
    };
    expect(at('se', false)).toMatchObject({ x: 100, y: 24 });
    expect(at('se', true).y - at('e', true).y).toBe(size.target);
  });

  it('a box as small as they come can still be moved by its middle', () => {
    const place = box({ width: size.target, height: size.target });
    const handles = handlePlaces(place, { sides: false, under: false });
    expect(hitAt(place.x, place.y, [place], { place, handles })).toEqual({ kind: 'box', id: 'a' });
  });

  it('the turn handle goes under a box at the top of the stage', () => {
    expect(turnsUnder(box(), STAGE)).toBe(false);
    expect(turnsUnder(box({ y: 45 }), STAGE)).toBe(true);
    expect(turnsUnder(box({ y: 455 }), STAGE)).toBe(false);
  });
});
