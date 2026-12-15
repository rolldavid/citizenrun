// District strings of South Dakota's MEDSL files against names of the TIGER 2024 vintage.
import { describe, expect, it } from 'vitest';
import { medslDistrict } from './sd.ts';

const HOUSE = [
  { geoid: '46001', name: 'State House District 1' },
  { geoid: '4626A', name: 'State House District 26A' },
  { geoid: '4626B', name: 'State House District 26B' },
  { geoid: '4628B', name: 'State House District 28B' },
  { geoid: '46035', name: 'State House District 35' },
];
const SENATE = [{ geoid: '46026', name: 'State Senate District 26' }];

describe("South Dakota's label rule", () => {
  it('places the lettered and numbered strings', () => {
    const house = (text: string) => medslDistrict(text, 2024, 'sldl', HOUSE)?.geoid ?? null;
    expect(house('26A')).toBe('4626A');
    expect(house('26B')).toBe('4626B');
    expect(house('28B')).toBe('4628B');
    expect(house('001')).toBe('46001');
    expect(house('035')).toBe('46035');
    expect(medslDistrict('026', 2024, 'sldu', SENATE)).toEqual({ geoid: '46026', position: null });
  });

  it('returns null for a letter the vintage does not draw', () => {
    expect(medslDistrict('26C', 2024, 'sldl', HOUSE)).toBeNull();
  });
});
