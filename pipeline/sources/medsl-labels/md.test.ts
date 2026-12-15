// District strings of Maryland's 2022 MEDSL file (the state elects its legislature in 2022 and
// 2026, so the 2024 file has none) against names of the TIGER 2024 vintage, the same plan.
import { describe, expect, it } from 'vitest';
import { medslDistrict } from './md.ts';

const HOUSE = [
  { geoid: '2401A', name: 'State Legislative Subdistrict 1A' },
  { geoid: '24003', name: 'State Legislative District 3' },
  { geoid: '24010', name: 'State Legislative District 10' },
  { geoid: '2427C', name: 'State Legislative Subdistrict 27C' },
];
const SENATE = [
  { geoid: '24003', name: 'State Senate District 3' },
  { geoid: '24047', name: 'State Senate District 47' },
];

describe("Maryland's label rule", () => {
  it('places the subdistrict and whole-district strings', () => {
    const house = (text: string) => medslDistrict(text, 2022, 'sldl', HOUSE)?.geoid ?? null;
    expect(house('01A')).toBe('2401A');
    expect(house('27C')).toBe('2427C');
    expect(house('003')).toBe('24003');
    expect(house('010')).toBe('24010');
    expect(medslDistrict('047', 2022, 'sldu', SENATE)).toEqual({ geoid: '24047', position: null });
  });

  it('returns null for a bare number of a divided district', () => {
    expect(medslDistrict('011', 2022, 'sldl', HOUSE)).toBeNull();
  });
});
