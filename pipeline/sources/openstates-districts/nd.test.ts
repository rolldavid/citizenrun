import { describe, expect, it } from 'vitest';
import { ND_HOUSE_GEOIDS, ND_SENATE_GEOIDS, toGeoid } from './nd.ts';

// Every current label of the Open States edition of 2026-12-04 (47 Senate, 48 House), each with
// the GEOID of the stage 1 district of the same name ("State Senate District 1", "State House
// District 4A").
const SENATE: ReadonlyArray<readonly [string, string]> = [
  ['1', '38001'],
  ['2', '38002'],
  ['3', '38003'],
  ['4', '38004'],
  ['5', '38005'],
  ['6', '38006'],
  ['7', '38007'],
  ['8', '38008'],
  ['9', '38009'],
  ['10', '38010'],
  ['11', '38011'],
  ['12', '38012'],
  ['13', '38013'],
  ['14', '38014'],
  ['15', '38015'],
  ['16', '38016'],
  ['17', '38017'],
  ['18', '38018'],
  ['19', '38019'],
  ['20', '38020'],
  ['21', '38021'],
  ['22', '38022'],
  ['23', '38023'],
  ['24', '38024'],
  ['25', '38025'],
  ['26', '38026'],
  ['27', '38027'],
  ['28', '38028'],
  ['29', '38029'],
  ['30', '38030'],
  ['31', '38031'],
  ['32', '38032'],
  ['33', '38033'],
  ['34', '38034'],
  ['35', '38035'],
  ['36', '38036'],
  ['37', '38037'],
  ['38', '38038'],
  ['39', '38039'],
  ['40', '38040'],
  ['41', '38041'],
  ['42', '38042'],
  ['43', '38043'],
  ['44', '38044'],
  ['45', '38045'],
  ['46', '38046'],
  ['47', '38047'],
];

const HOUSE: ReadonlyArray<readonly [string, string]> = [
  ['1', '38001'],
  ['2', '38002'],
  ['3', '38003'],
  ['4A', '3804A'],
  ['4B', '3804B'],
  ['5', '38005'],
  ['6', '38006'],
  ['7', '38007'],
  ['8', '38008'],
  ['9', '38009'],
  ['10', '38010'],
  ['11', '38011'],
  ['12', '38012'],
  ['13', '38013'],
  ['14', '38014'],
  ['15', '38015'],
  ['16', '38016'],
  ['17', '38017'],
  ['18', '38018'],
  ['19', '38019'],
  ['20', '38020'],
  ['21', '38021'],
  ['22', '38022'],
  ['23', '38023'],
  ['24', '38024'],
  ['25', '38025'],
  ['26', '38026'],
  ['27', '38027'],
  ['28', '38028'],
  ['29', '38029'],
  ['30', '38030'],
  ['31', '38031'],
  ['32', '38032'],
  ['33', '38033'],
  ['34', '38034'],
  ['35', '38035'],
  ['36', '38036'],
  ['37', '38037'],
  ['38', '38038'],
  ['39', '38039'],
  ['40', '38040'],
  ['41', '38041'],
  ['42', '38042'],
  ['43', '38043'],
  ['44', '38044'],
  ['45', '38045'],
  ['46', '38046'],
  ['47', '38047'],
];

describe('North Dakota district mapper', () => {
  for (const [label, geoid] of SENATE) {
    it(`maps upper ${label}`, () => {
      expect(toGeoid('upper', label)).toBe(geoid);
    });
  }

  for (const [label, geoid] of HOUSE) {
    it(`maps lower ${label}`, () => {
      expect(toGeoid('lower', label)).toBe(geoid);
    });
  }

  it('the tables have one row per TIGER district of each chamber', () => {
    expect(Object.keys(ND_SENATE_GEOIDS)).toHaveLength(47);
    expect(Object.keys(ND_HOUSE_GEOIDS)).toHaveLength(48);
  });

  it('sub-district labels map to their own districts', () => {
    const a = toGeoid('lower', '4A');
    const b = toGeoid('lower', '4B');
    expect(a).toBe('3804A');
    expect(b).toBe('3804B');
    expect(a).not.toBe(b);
    // Neither is the whole district's code, which the Senate's District 4 carries.
    expect(a).not.toBe('38004');
    expect(b).not.toBe('38004');
    expect(toGeoid('upper', '4')).toBe('38004');
  });

  it('a bare House 4 returns null', () => {
    expect(toGeoid('lower', '4')).toBeNull();
  });

  it('District 9 is whole: no lettered label', () => {
    expect(toGeoid('lower', '9')).toBe('38009');
    expect(toGeoid('lower', '9A')).toBeNull();
    expect(toGeoid('lower', '9B')).toBeNull();
  });

  it('an unknown label gives null', () => {
    expect(toGeoid('lower', '48')).toBeNull();
    expect(toGeoid('upper', '48')).toBeNull();
    expect(toGeoid('upper', '0')).toBeNull();
    expect(toGeoid('lower', '4C')).toBeNull();
    expect(toGeoid('upper', '4A')).toBeNull();
    expect(toGeoid('lower', '')).toBeNull();
    expect(toGeoid('lower', 'constructor')).toBeNull();
  });

  it('a zero-padded label is not a label of the edition', () => {
    expect(toGeoid('lower', '05')).toBeNull();
    expect(toGeoid('upper', '047')).toBeNull();
  });

  it('trims and upper-cases a label', () => {
    expect(toGeoid('lower', ' 4b ')).toBe('3804B');
    expect(toGeoid('upper', ' 7 ')).toBe('38007');
  });
});
