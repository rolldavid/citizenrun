// District strings of New Hampshire's MEDSL files against names of the TIGER 2024 vintage.
import { describe, expect, it } from 'vitest';
import { medslDistrict } from './nh.ts';

const HOUSE = [
  { geoid: '33001', name: 'State House District Belknap 01' },
  { geoid: '33101', name: 'State House District Carroll 01' },
  { geoid: '33201', name: 'State House District Cheshire 01' },
  { geoid: '33542', name: 'State House District Hillsborough 42' },
];
const SENATE = [
  { geoid: '33001', name: 'State Senate District 1' },
  { geoid: '33024', name: 'State Senate District 24' },
];

describe("New Hampshire's label rule", () => {
  it('places the 2024 strings on their districts', () => {
    const house = (text: string) => medslDistrict(text, 2024, 'sldl', HOUSE)?.geoid ?? null;
    expect(house('BELKNAP 001')).toBe('33001');
    expect(house('CARROLL 001')).toBe('33101');
    expect(house('CHESHIRE 001')).toBe('33201');
    expect(house('HILLSBOROUGH 042')).toBe('33542');
    expect(medslDistrict('024', 2024, 'sldu', SENATE)).toEqual({ geoid: '33024', position: null });
  });

  it('returns null for a floterial district TIGER does not draw and a 2022 number with no county', () => {
    expect(medslDistrict('BELKNAP 008', 2024, 'sldl', HOUSE)).toBeNull();
    expect(medslDistrict('001', 2022, 'sldl', HOUSE)).toBeNull();
  });
});
