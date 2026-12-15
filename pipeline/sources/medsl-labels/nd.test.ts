// District strings of North Dakota's MEDSL files against names of the TIGER 2024 vintage.
import { describe, expect, it } from 'vitest';
import { medslDistrict } from './nd.ts';

const HOUSE = [
  { geoid: '38002', name: 'State House District 2' },
  { geoid: '3804A', name: 'State House District 4A' },
  { geoid: '3804B', name: 'State House District 4B' },
  { geoid: '38009', name: 'State House District 9' },
  { geoid: '38046', name: 'State House District 46' },
];
const SENATE = [{ geoid: '38044', name: 'State Senate District 44' }];

describe("North Dakota's label rule", () => {
  it('places the lettered and numbered strings', () => {
    const house = (text: string) => medslDistrict(text, 2024, 'sldl', HOUSE)?.geoid ?? null;
    expect(house('04A')).toBe('3804A');
    expect(house('04B')).toBe('3804B');
    expect(house('002')).toBe('38002');
    expect(house('046')).toBe('38046');
    // The 2022 file writes the letter in lower case.
    expect(medslDistrict('04a', 2022, 'sldl', HOUSE)?.geoid).toBe('3804A');
    expect(medslDistrict('044', 2024, 'sldu', SENATE)).toEqual({ geoid: '38044', position: null });
  });

  it('returns null for a subdistrict the vintage draws whole', () => {
    expect(medslDistrict('09A', 2024, 'sldl', HOUSE)).toBeNull();
  });
});
