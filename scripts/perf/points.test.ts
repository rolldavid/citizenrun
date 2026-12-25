import { describe, expect, it } from 'vitest';
import { CAPITOLS, NORTH_SHIFT_DEG, PERF_POINTS, PERF_STATES } from './points.ts';

function decimals(value: number): number {
  const text = String(value);
  const dot = text.indexOf('.');
  return dot === -1 ? 0 : text.length - dot - 1;
}

describe('PERF_POINTS', () => {
  it('twenty points', () => {
    expect(PERF_POINTS).toHaveLength(20);
    expect(PERF_POINTS.map((point) => point.index)).toEqual(
      Array.from({ length: 20 }, (_, i) => i),
    );
    expect(PERF_POINTS.slice(0, 10)).toEqual(
      CAPITOLS.map((capitol, index) => ({
        index,
        state: capitol.state,
        lat: capitol.lat,
        lng: capitol.lng,
        shifted: false,
      })),
    );
  });

  it('the shifted ten', () => {
    for (let i = 0; i < 10; i += 1) {
      const base = PERF_POINTS[i];
      const shifted = PERF_POINTS[i + 10];
      expect(base).toBeDefined();
      expect(shifted).toBeDefined();
      if (base === undefined || shifted === undefined) {
        return;
      }
      expect(shifted.shifted).toBe(true);
      expect(shifted.state).toBe(base.state);
      expect(shifted.lng).toBe(base.lng);
      expect(shifted.lat - base.lat).toBeCloseTo(NORTH_SHIFT_DEG, 9);
      expect(decimals(shifted.lat)).toBeLessThanOrEqual(4);
    }
    expect(PERF_POINTS[10]?.lat).toBe(35.8304);
    expect(String(PERF_POINTS[10]?.lat)).toBe('35.8304');
  });

  it('the ten states', () => {
    expect(PERF_STATES).toEqual(['NC', 'WA', 'TX', 'LA', 'VA', 'IL', 'CA', 'OH', 'NE', 'MN']);
  });

  it("the table's values", () => {
    const nc = CAPITOLS.find((capitol) => capitol.state === 'NC');
    expect(nc).toMatchObject({
      lat: 35.7804,
      lng: -78.6391,
      address: '1 E Edenton St, Raleigh, NC 27601',
    });
    const mn = CAPITOLS.find((capitol) => capitol.state === 'MN');
    expect(mn).toMatchObject({ lat: 44.9551, lng: -93.1022 });
  });

  it('a capitol the Census Geocoder does not match has the address of a state office building beside it', () => {
    const addresses = new Map(CAPITOLS.map((capitol) => [capitol.state, capitol.address]));
    expect(addresses.get('WA')).toBe('1111 Washington St SE, Olympia, WA 98501');
    expect(addresses.get('OH')).toBe('30 E Broad St, Columbus, OH 43215');
    expect(addresses.get('MN')).toBe('658 Cedar St, Saint Paul, MN 55155');
  });
});
