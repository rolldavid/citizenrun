// District strings of Idaho's MEDSL files against names of the TIGER 2024 vintage.
import { describe, expect, it } from 'vitest';
import { medslDistrict } from './id.ts';

const HOUSE = [
  { geoid: '16001', name: 'State House District 1' },
  { geoid: '16007', name: 'State House District 7' },
  { geoid: '16010', name: 'State House District 10' },
  { geoid: '16035', name: 'State House District 35' },
];
const SENATE = [{ geoid: '16007', name: 'State Senate District 7' }];

describe("Idaho's label rule", () => {
  it('seats A and B', () => {
    expect(medslDistrict('1A', 2022, 'sldl', HOUSE)).toEqual({ geoid: '16001', position: 1 });
    expect(medslDistrict('1B', 2022, 'sldl', HOUSE)).toEqual({ geoid: '16001', position: 2 });
  });

  it('places the 2024 strings on their districts and seats', () => {
    const house = (text: string) => medslDistrict(text, 2024, 'sldl', HOUSE);
    expect(house('DISTRICT 1 SEAT A')).toEqual({ geoid: '16001', position: 1 });
    expect(house('DISTRICT 1 SEAT B')).toEqual({ geoid: '16001', position: 2 });
    expect(house('DISTRICT 10 SEAT B')).toEqual({ geoid: '16010', position: 2 });
    expect(house('DISTRICT 35 SEAT A')).toEqual({ geoid: '16035', position: 1 });
    expect(medslDistrict('007', 2024, 'sldu', SENATE)).toEqual({ geoid: '16007', position: null });
  });

  it('returns null for a House string with no seat', () => {
    expect(medslDistrict('DISTRICT 1', 2024, 'sldl', HOUSE)).toBeNull();
    expect(medslDistrict('DISTRICT 36 SEAT A', 2024, 'sldl', HOUSE)).toBeNull();
  });
});
