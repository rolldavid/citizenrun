// District strings of Minnesota's MEDSL files against names of the TIGER 2024 vintage.
import { describe, expect, it } from 'vitest';
import { medslDistrict } from './mn.ts';

const HOUSE = [
  { geoid: '2701A', name: 'State House District 1A' },
  { geoid: '2701B', name: 'State House District 1B' },
  { geoid: '2710A', name: 'State House District 10A' },
  { geoid: '2767B', name: 'State House District 67B' },
];
const SENATE = [{ geoid: '27045', name: 'State Senate District 45' }];

describe("Minnesota's label rule", () => {
  it('places the lettered House strings and a numbered Senate string', () => {
    const house = (text: string) => medslDistrict(text, 2024, 'sldl', HOUSE)?.geoid ?? null;
    expect(house('01A')).toBe('2701A');
    expect(house('01B')).toBe('2701B');
    expect(house('10A')).toBe('2710A');
    expect(house('67B')).toBe('2767B');
    expect(medslDistrict('045', 2024, 'sldu', SENATE)).toEqual({ geoid: '27045', position: null });
  });

  it('returns null for a House district the vintage does not draw', () => {
    expect(medslDistrict('68A', 2024, 'sldl', HOUSE)).toBeNull();
    // A bare House number names no district.
    expect(medslDistrict('010', 2024, 'sldl', HOUSE)).toBeNull();
  });
});
