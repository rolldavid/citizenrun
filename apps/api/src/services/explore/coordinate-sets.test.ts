import { describe, expect, it } from 'vitest';
import { bboxBox, bboxTooLarge, bboxWidthDeg, nearBox, nearDegrees } from './coordinate-sets.ts';

// The boxes of L-office-list's `near` and `bbox` sets (PB-09, PB-31).

describe('coordinate sets', () => {
  it('width across the antimeridian', () => {
    expect(bboxWidthDeg({ west: 170, south: 0, east: -170, north: 1 })).toBe(20);
    expect(bboxWidthDeg({ west: -10, south: 0, east: 1, north: 1 })).toBe(11);
  });

  it('size limits', () => {
    expect(bboxTooLarge({ west: 0, south: 0, east: 12, north: 8 })).toBe(false);
    expect(bboxTooLarge({ west: 0, south: 0, east: 12.000001, north: 8 })).toBe(true);
    expect(bboxTooLarge({ west: 0, south: 0, east: 12, north: 8.000001 })).toBe(true);
    // A 13-degree-wide box, and the same width across the antimeridian.
    expect(bboxTooLarge({ west: -100, south: 40, east: -87, north: 42 })).toBe(true);
    expect(bboxTooLarge({ west: 174, south: 50, east: -173, north: 54 })).toBe(true);
    expect(bboxTooLarge({ west: 178, south: 50, east: -178, north: 54 })).toBe(false);
  });

  it('bbox ranges', () => {
    expect(bboxBox({ west: 170, south: 50, east: -170, north: 54 })).toEqual({
      south: 50,
      north: 54,
      lngRanges: [
        { west: 170, east: 180 },
        { west: -180, east: -170 },
      ],
    });
    expect(bboxBox({ west: -10, south: 50, east: 1, north: 54 })).toEqual({
      south: 50,
      north: 54,
      lngRanges: [{ west: -10, east: 1 }],
    });
  });

  it('near degrees', () => {
    // At the equator the latitude span is the larger: 25 / 110.57.
    expect(nearDegrees({ lat: 0, radiusKm: 25 })).toBeCloseTo(0.226101, 6);
    // At 60 degrees the longitude span: 25 / (111.32 × 0.5).
    expect(nearDegrees({ lat: 60, radiusKm: 25 })).toBeCloseTo(0.449156, 6);
    // At the pole the cosine clamp holds the span at its cap.
    expect(nearDegrees({ lat: 90, radiusKm: 25 })).toBe(180);
    expect(nearDegrees({ lat: -90, radiusKm: 1 })).toBe(180);
  });

  it('near box across the antimeridian', () => {
    const box = nearBox({ lat: 52, lng: 179.95, radiusKm: 25 });
    expect(box.lngRanges).toHaveLength(2);
    const [east, west] = box.lngRanges;
    expect(east?.east).toBe(180);
    expect(east?.west).toBeLessThan(179.95);
    expect(west?.west).toBe(-180);
    expect(west?.east).toBeGreaterThan(-180);
    expect(west?.east).toBeLessThan(-179);
    // The mirror on the other side.
    const mirror = nearBox({ lat: 52, lng: -179.95, radiusKm: 25 });
    expect(mirror.lngRanges.map((range) => range.east)).toContain(
      -179.95 + nearDegrees({ lat: 52, radiusKm: 25 }),
    );
    expect(mirror.lngRanges[0]?.east).toBe(180);
    expect(mirror.lngRanges[1]?.west).toBe(-180);
    // Longitude first: the latitude band is the point's latitude plus and minus the span.
    expect(box.south).toBeCloseTo(52 - nearDegrees({ lat: 52, radiusKm: 25 }), 9);
    expect(box.north).toBeCloseTo(52 + nearDegrees({ lat: 52, radiusKm: 25 }), 9);
  });

  it('near box at a pole', () => {
    const box = nearBox({ lat: 89.9, lng: 10, radiusKm: 200 });
    expect(box.lngRanges).toEqual([{ west: -180, east: 180 }]);
    expect(box.north).toBe(90);
    expect(box.south).toBe(-90);
  });

  it('near box away from the antimeridian is one range around the point', () => {
    const deg = nearDegrees({ lat: 30, radiusKm: 25 });
    expect(nearBox({ lat: 30, lng: -40, radiusKm: 25 })).toEqual({
      south: 30 - deg,
      north: 30 + deg,
      lngRanges: [{ west: -40 - deg, east: -40 + deg }],
    });
  });
});
