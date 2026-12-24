import { describe, expect, it } from 'vitest';
import { censusPlaces } from './census-places.ts';

describe('the Census place names', () => {
  const places = censusPlaces();

  it('holds each place once, with a name, a point and a state', () => {
    expect(places.length).toBeGreaterThan(12_000);
    expect(new Set(places.map((place) => place.geoid)).size).toBe(places.length);
    expect(new Set(places.map((place) => place.state)).size).toBeGreaterThanOrEqual(49);
    for (const { geoid, state, name, lng, lat, population } of places) {
      expect(geoid).toMatch(/^\d{7}$/);
      expect(state).toMatch(/^[A-Z]{2}$/);
      expect(name).not.toBe('');
      expect(Math.abs(lng)).toBeGreaterThan(60);
      expect(lat > 15 && lat < 72).toBe(true);
      expect(population === null || (Number.isInteger(population) && population >= 0)).toBe(true);
    }
  });

  it('names the large places that have no city government', () => {
    const named = new Map(places.map((place) => [place.geoid, place]));
    expect(named.get('1523150')).toMatchObject({ name: 'Kailua', state: 'HI' });
    expect(named.get('1236100')).toMatchObject({ name: 'Kendall', state: 'FL' });
    expect(named.get('5103000')).toMatchObject({ name: 'Arlington', state: 'VA' });
  });
});
