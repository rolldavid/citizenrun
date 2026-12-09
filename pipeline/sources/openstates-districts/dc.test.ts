import { describe, expect, it } from 'vitest';
import { DC_WARD_GEOIDS, toGeoid } from './dc.ts';

// Every current label of the District's Open States edition of 2026-12-04 (chamber
// `legislature`), each ward with the GEOID of the stage 1 SLDU district of the same name.
const WARDS: ReadonlyArray<readonly [string, string]> = [
  ['Ward 1', '11001'],
  ['Ward 2', '11002'],
  ['Ward 3', '11003'],
  ['Ward 4', '11004'],
  ['Ward 5', '11005'],
  ['Ward 6', '11006'],
  ['Ward 7', '11007'],
  ['Ward 8', '11008'],
];

// The labels of the edition that name no ward: the Chairman and the four at-large members, whose
// offices are statewide entries.
const UNMAPPED: readonly string[] = ['At-Large', 'Chairman'];

describe('District of Columbia district mapper', () => {
  for (const [label, geoid] of WARDS) {
    it(`maps ${label}`, () => {
      expect(toGeoid('legislature', label)).toBe(geoid);
      expect(toGeoid('upper', label)).toBe(geoid);
    });
  }

  for (const label of UNMAPPED) {
    it(`leaves ${label} unmapped`, () => {
      expect(toGeoid('legislature', label)).toBeNull();
      expect(toGeoid('upper', label)).toBeNull();
    });
  }

  it('the table has one row per TIGER SLDU district of the District', () => {
    expect(Object.keys(DC_WARD_GEOIDS)).toHaveLength(8);
  });

  it('an unknown label gives null', () => {
    expect(toGeoid('upper', 'Ward 9')).toBeNull();
    expect(toGeoid('upper', 'Ward 0')).toBeNull();
    expect(toGeoid('upper', '1')).toBeNull();
    expect(toGeoid('upper', 'ward 1')).toBeNull();
    expect(toGeoid('upper', '')).toBeNull();
    expect(toGeoid('upper', 'constructor')).toBeNull();
  });

  it('the District has no lower chamber', () => {
    expect(toGeoid('lower', 'Ward 1')).toBeNull();
  });

  it('trims a label', () => {
    expect(toGeoid('legislature', ' Ward 4 ')).toBe('11004');
  });
});
