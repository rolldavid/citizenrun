// District strings of Alaska's MEDSL files against names of the TIGER 2024 vintage.
import { describe, expect, it } from 'vitest';
import { medslDistrict } from './ak.ts';

const SENATE = ['A', 'B', 'D', 'F', 'H', 'T'].map((letter) => ({
  geoid: `0200${letter}`,
  name: `State Senate District ${letter}`,
}));
const HOUSE = [
  { geoid: '02001', name: 'State House District 1' },
  { geoid: '02040', name: 'State House District 40' },
];

describe("Alaska's label rule", () => {
  it('places the lettered Senate strings and the numbered House strings', () => {
    const senate = (text: string) => medslDistrict(text, 2024, 'sldu', SENATE)?.geoid ?? null;
    expect(senate('B')).toBe('0200B');
    expect(senate('D')).toBe('0200D');
    expect(senate('F')).toBe('0200F');
    expect(senate('T')).toBe('0200T');
    expect(medslDistrict('A', 2022, 'sldu', SENATE)).toEqual({ geoid: '0200A', position: null });
    expect(medslDistrict('040', 2024, 'sldl', HOUSE)?.geoid).toBe('02040');
  });

  it('returns null for a letter the vintage does not draw', () => {
    expect(medslDistrict('U', 2024, 'sldu', SENATE)).toBeNull();
  });
});
