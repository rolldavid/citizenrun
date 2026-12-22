import { describe, expect, it } from 'vitest';
import {
  BORDER_LINES,
  BORDER_OFFSET_DEG,
  LOOKUP_POINTS,
  LOOKUP_STATES,
  homePointFor,
} from './lookup-points.ts';
import type { LookupPoint } from './lookup-points.ts';

const withPrefix = (prefix: string): LookupPoint[] =>
  LOOKUP_POINTS.filter((point) => point.id.startsWith(prefix));

function pointById(id: string): LookupPoint {
  const point = LOOKUP_POINTS.find((candidate) => candidate.id === id);
  if (point === undefined) {
    throw new Error(`no point ${id}`);
  }
  return point;
}

describe('the lookup points', () => {
  it('seventy-four points with unique ids', () => {
    expect(LOOKUP_POINTS).toHaveLength(74);
    expect(withPrefix('intpt-')).toHaveLength(51);
    expect(withPrefix('border-')).toHaveLength(20);
    expect(withPrefix('offshore-')).toHaveLength(3);
    expect(new Set(LOOKUP_POINTS.map((point) => point.id)).size).toBe(74);
    // Internal, then border, then offshore.
    expect(LOOKUP_POINTS.map((point) => point.id.split('-')[0])).toEqual([
      ...Array.from({ length: 51 }, () => 'intpt'),
      ...Array.from({ length: 20 }, () => 'border'),
      ...Array.from({ length: 3 }, () => 'offshore'),
    ]);
  });

  it('every state and DC once', () => {
    const internal = withPrefix('intpt-');
    expect(internal.map((point) => point.expect)).toEqual(LOOKUP_STATES);
    expect(internal.map((point) => point.id)).toEqual(
      LOOKUP_STATES.map((state) => `intpt-${state.toLowerCase()}`),
    );
    expect(new Set(LOOKUP_STATES).size).toBe(51);
    expect(LOOKUP_STATES).toEqual([...LOOKUP_STATES].sort());
    expect(LOOKUP_STATES).toEqual(expect.arrayContaining(['AK', 'HI', 'DC']));
    for (const territory of ['PR', 'GU', 'VI', 'AS', 'MP']) {
      expect(LOOKUP_STATES).not.toContain(territory);
    }
  });

  it('border points sit 0.02 degrees each side of their line', () => {
    expect(BORDER_OFFSET_DEG).toBe(0.02);
    expect(BORDER_LINES.map((line) => `${line.north}/${line.south}`)).toEqual([
      'CO/NM',
      'WY/CO',
      'UT/AZ',
      'NE/KS',
      'KS/OK',
      'MT/WY',
      'ID/NV',
      'OR/CA',
      'OR/NV',
      'ID/UT',
    ]);
    for (const line of BORDER_LINES) {
      const id = `border-${line.north}-${line.south}`.toLowerCase();
      const north = pointById(`${id}-n`);
      const south = pointById(`${id}-s`);
      expect(north.lat, id).toBeCloseTo(line.lat + 0.02, 10);
      expect(south.lat, id).toBeCloseTo(line.lat - 0.02, 10);
      expect([north.lng, south.lng], id).toEqual([line.lng, line.lng]);
      expect([north.expect, south.expect], id).toEqual([line.north, line.south]);
    }
    expect(pointById('border-co-nm-n')).toEqual({
      id: 'border-co-nm-n',
      lat: 37.02,
      lng: -105,
      expect: 'CO',
    });
    expect(pointById('border-co-nm-s')).toEqual({
      id: 'border-co-nm-s',
      lat: 36.98,
      lng: -105,
      expect: 'NM',
    });
  });

  it('offshore points expect the outside answer', () => {
    expect(withPrefix('offshore-')).toEqual([
      { id: 'offshore-atlantic', lat: 36, lng: -70, expect: 'outside' },
      { id: 'offshore-pacific', lat: 30, lng: -125, expect: 'outside' },
      { id: 'offshore-gulf', lat: 25, lng: -90, expect: 'outside' },
    ]);
  });

  it('coordinates are in range', () => {
    for (const point of LOOKUP_POINTS) {
      expect(Math.abs(point.lat), point.id).toBeLessThanOrEqual(90);
      expect(Math.abs(point.lng), point.id).toBeLessThanOrEqual(180);
    }
    const places = LOOKUP_POINTS.map((point) => `${String(point.lat)},${String(point.lng)}`);
    expect(new Set(places).size).toBe(74);
  });

  it('two internal points match the TIGER file', () => {
    // INTPTLAT and INTPTLON as the TIGER/Line 2026 state file writes them (D-210).
    expect(pointById('intpt-dc')).toEqual({
      id: 'intpt-dc',
      lat: Number('+38.9042429'),
      lng: Number('-077.0165243'),
      expect: 'DC',
    });
    expect(pointById('intpt-hi')).toEqual({
      id: 'intpt-hi',
      lat: Number('+19.8280768'),
      lng: Number('-155.4950550'),
      expect: 'HI',
    });
  });

  it('home points cycle the states', () => {
    expect(homePointFor(1).id).toBe('intpt-ak');
    expect(homePointFor(8).id).toBe('intpt-dc');
    expect(homePointFor(51).id).toBe('intpt-wy');
    expect(homePointFor(52).id).toBe('intpt-ak');
  });

  it('refuses an account index that is not a whole number from 1', () => {
    for (const index of [0, -1, 1.5]) {
      expect(() => homePointFor(index)).toThrow(RangeError);
    }
  });
});
