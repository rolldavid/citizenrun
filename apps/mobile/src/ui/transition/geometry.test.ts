import { describe, expect, it } from 'vitest';

import { chooseHeroMode, flightTransform, intersectsWindow, zoneHeight } from './geometry';

const WINDOW = { width: 390, height: 844 };

describe('zoneHeight', () => {
  it("the zone takes the hero's shape", () => {
    const source = { x: 0, y: 100, width: 390, height: 487.5 };
    const target = { x: 0, y: 48, width: 390, height: 231.1111 };
    expect(zoneHeight(source, target, 'cardToPage')).toBeCloseTo(231.1111, 4);
    // A card half as wide flies a zone half as tall: the shape is the hero's.
    expect(zoneHeight({ ...source, width: 195, height: 243.75 }, target, 'cardToPage')).toBeCloseTo(
      115.55555,
      4,
    );
  });

  it('the zone never exceeds the source', () => {
    const source = { x: 0, y: 100, width: 390, height: 487.5 };
    expect(zoneHeight(source, { x: 0, y: 0, width: 390, height: 600 }, 'cardToPage')).toBe(487.5);
    expect(zoneHeight(source, { x: 0, y: 0, width: 0, height: 0 }, 'cardToPage')).toBe(487.5);
  });

  it('a grid zone is the whole cell', () => {
    const cell = { x: 4, y: 300, width: 126, height: 126 };
    expect(zoneHeight(cell, { x: 0, y: 56, width: 390, height: 487.5 }, 'gridToPost')).toBe(126);
  });
});

describe('flightTransform', () => {
  it('the flight is about the centre', () => {
    const flight = flightTransform(
      { x: 10, y: 300, width: 180, height: 225 },
      { x: 0, y: 48, width: 390, height: 487.5 },
    );
    expect(flight.scale).toBeCloseTo(2.1667, 4);
    expect(flight.translateX).toBe(95);
    expect(flight.translateY).toBe(-120.75);

    const frame = { x: 12, y: 64, width: 200, height: 120 };
    expect(flightTransform(frame, frame)).toEqual({ translateX: 0, translateY: 0, scale: 1 });
  });
});

describe('intersectsWindow', () => {
  it('visibility', () => {
    expect(intersectsWindow({ x: 0, y: 100, width: 390, height: 487.5 }, WINDOW)).toBe(true);
    // Entirely above the window: its bottom edge is at the window's top or higher.
    expect(intersectsWindow({ x: 0, y: -487.5, width: 390, height: 487.5 }, WINDOW)).toBe(false);
    expect(intersectsWindow({ x: 0, y: -600, width: 390, height: 487.5 }, WINDOW)).toBe(false);
    // Entirely below, and to either side.
    expect(intersectsWindow({ x: 0, y: 844, width: 390, height: 100 }, WINDOW)).toBe(false);
    expect(intersectsWindow({ x: 390, y: 0, width: 100, height: 100 }, WINDOW)).toBe(false);
    expect(intersectsWindow({ x: -100, y: 0, width: 100, height: 100 }, WINDOW)).toBe(false);
    // One point of overlap at a corner is enough.
    expect(intersectsWindow({ x: 389, y: 843, width: 100, height: 100 }, WINDOW)).toBe(true);
    expect(intersectsWindow({ x: -99, y: -99, width: 100, height: 100 }, WINDOW)).toBe(true);
    // Nothing to see.
    expect(intersectsWindow({ x: 0, y: 100, width: 0, height: 487.5 }, WINDOW)).toBe(false);
    expect(intersectsWindow({ x: 0, y: 100, width: 390, height: 0 }, WINDOW)).toBe(false);
  });
});

describe('chooseHeroMode', () => {
  it('mode choice', () => {
    const choose = (
      reducedMotion: boolean,
      viewTransitionsSupported: boolean,
      floor: boolean,
    ): string => chooseHeroMode({ reducedMotion, viewTransitionsSupported, floor });
    // Reduced motion wins over everything.
    expect(choose(true, true, true)).toBe('crossfade');
    expect(choose(true, true, false)).toBe('crossfade');
    expect(choose(true, false, true)).toBe('crossfade');
    expect(choose(true, false, false)).toBe('crossfade');
    // View Transitions beat the floor.
    expect(choose(false, true, true)).toBe('viewTransition');
    expect(choose(false, true, false)).toBe('viewTransition');
    // The floor beats the overlay.
    expect(choose(false, false, true)).toBe('crossfade');
    expect(choose(false, false, false)).toBe('overlay');
  });
});
