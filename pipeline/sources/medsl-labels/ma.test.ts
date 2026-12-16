// District strings of Massachusetts's MEDSL files against names of the TIGER 2024 vintage.
import { describe, expect, it } from 'vitest';
import { medslDistrict } from './ma.ts';

const HOUSE = [
  { geoid: '25001', name: '1st Barnstable District' },
  { geoid: '25006', name: 'Barnstable-Dukes-Nantucket District' },
  { geoid: '25010', name: '1st Bristol District' },
  { geoid: '25019', name: '10th Bristol District' },
  { geoid: '25095', name: '37th Middlesex District' },
];
const SENATE = [
  { geoid: '25D19', name: 'First Essex District' },
  { geoid: '25D21', name: 'First Essex and Middlesex District' },
  { geoid: '25D37', name: 'First Bristol and Plymouth District' },
  { geoid: '25D40', name: 'Cape and Islands District' },
];

describe("Massachusetts's label rule", () => {
  it('places the 2024 strings on their districts', () => {
    const place = (text: string, chamber: 'sldu' | 'sldl') =>
      medslDistrict(text, 2024, chamber, chamber === 'sldu' ? SENATE : HOUSE)?.geoid ?? null;
    expect(place('10TH BRISTOL', 'sldl')).toBe('25019');
    expect(place('1ST BARNSTABLE', 'sldl')).toBe('25001');
    expect(place('BARNSTABLE, DUKES AND NANTUCKET', 'sldl')).toBe('25006');
    expect(place('37TH MIDDLESEX', 'sldl')).toBe('25095');
    expect(place('1ST ESSEX AND MIDDLESEX', 'sldu')).toBe('25D21');
    expect(place('1ST ESSEX', 'sldu')).toBe('25D19');
    expect(place('CAPE AND ISLANDS', 'sldu')).toBe('25D40');
  });

  it('places the 2022 strings, ordinals written in words and & for and', () => {
    expect(medslDistrict('THIRTY-SEVENTH MIDDLESEX DISTRICT', 2022, 'sldl', HOUSE)).toEqual({
      geoid: '25095',
      position: null,
    });
    expect(
      medslDistrict('BARNSTABLE, DUKES & NANTUCKET DISTRICT', 2022, 'sldl', HOUSE)?.geoid,
    ).toBe('25006');
    expect(medslDistrict('FIRST BRISTOL & PLYMOUTH DISTRICT', 2022, 'sldu', SENATE)?.geoid).toBe(
      '25D37',
    );
  });

  it('returns null for a string no district of the vintage is named', () => {
    expect(medslDistrict('11TH BARNSTABLE', 2024, 'sldl', HOUSE)).toBeNull();
    // The table names 10th Bristol, but this vintage does not hold it under that name.
    expect(
      medslDistrict('10TH BRISTOL', 2024, 'sldl', [
        { geoid: '25019', name: '9th Bristol District' },
      ]),
    ).toBeNull();
  });
});
