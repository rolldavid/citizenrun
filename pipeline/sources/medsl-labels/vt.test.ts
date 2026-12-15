// District strings of Vermont's MEDSL files against names of the TIGER 2022 and 2024 vintages.
import { describe, expect, it } from 'vitest';
import { medslDistrict } from './vt.ts';

const HOUSE = [
  { geoid: '50A-R', name: 'Addison-Rutland State House District' },
  { geoid: '50GIC', name: 'Grand Isle-Chittenden State House District' },
  { geoid: '50O-1', name: 'Orleans-1 State House District' },
  { geoid: '50OR1', name: 'Orange-1 State House District' },
  { geoid: '50Y-1', name: 'Windsor-1 State House District' },
  { geoid: '50Y-A', name: 'Windsor-Addison State House District' },
  { geoid: '50YO1', name: 'Windsor-Orange-1 State House District' },
];
const SENATE_2024 = [
  { geoid: '50CHC', name: 'Chittenden Central Senatorial District' },
  { geoid: '50CHN', name: 'Chittenden North Senatorial District' },
  { geoid: '50CHS', name: 'Chittenden South East Senatorial District' },
  { geoid: '50ORA', name: 'Orange Senatorial District' },
  { geoid: '50ORL', name: 'Orleans Senatorial District' },
];
const SENATE_2022 = [
  { geoid: '50CHC', name: 'Chittenden Central Senate District' },
  { geoid: '50CHN', name: 'Chittenden North Senate District' },
  { geoid: '50CHS', name: 'Chittenden South East Senate District' },
  { geoid: '50GRI', name: 'Grand Isle Senate District' },
  { geoid: '50WSR', name: 'Windsor Senate District' },
];

const at = (text: string, year: number, chamber: 'sldu' | 'sldl') =>
  medslDistrict(
    text,
    year,
    chamber,
    chamber === 'sldl' ? HOUSE : year === 2022 ? SENATE_2022 : SENATE_2024,
  )?.geoid ?? null;

describe("Vermont's label rule", () => {
  it('places the 2024 strings, written in full, on their districts', () => {
    expect(at('ADDISON-RUTLAND', 2024, 'sldl')).toBe('50A-R');
    expect(at('WINDSOR-ORANGE 1', 2024, 'sldl')).toBe('50YO1');
    // Windsor-Orange-1 also starts with Windsor and ends with 1: every word must take a word.
    expect(at('WINDSOR 1', 2024, 'sldl')).toBe('50Y-1');
    expect(at('GRAND ISLE-CHITTENDEN', 2024, 'sldl')).toBe('50GIC');
    expect(at('CHITTENDEN SOUTHEAST', 2024, 'sldu')).toBe('50CHS');
    expect(at('ORLEANS', 2024, 'sldu')).toBe('50ORL');
  });

  it('places the 2022 abbreviations, the closing 1 of a Senate string dropped', () => {
    expect(at('WDR 1', 2022, 'sldl')).toBe('50Y-1');
    expect(at('WDR ORA 1', 2022, 'sldl')).toBe('50YO1');
    expect(at('GI CHI', 2022, 'sldl')).toBe('50GIC');
    // ORA abbreviates Orleans too, but it starts only Orange.
    expect(at('ORA 1', 2022, 'sldl')).toBe('50OR1');
    expect(at('CHI CT 1', 2022, 'sldu')).toBe('50CHC');
    expect(at('CHI SE 1', 2022, 'sldu')).toBe('50CHS');
    expect(at('GI 1', 2022, 'sldu')).toBe('50GRI');
    expect(at('WDR 1', 2022, 'sldu')).toBe('50WSR');
  });

  it('returns null for an empty string, a district the vintage lacks and two districts alike', () => {
    expect(at('', 2022, 'sldl')).toBeNull();
    expect(at('WDR 9', 2022, 'sldl')).toBeNull();
    // WIN starts both Windsor and Windham.
    expect(
      medslDistrict('WIN 1', 2024, 'sldl', [
        { geoid: '50W-1', name: 'Windham-1 State House District' },
        { geoid: '50Y-1', name: 'Windsor-1 State House District' },
      ]),
    ).toBeNull();
  });
});
