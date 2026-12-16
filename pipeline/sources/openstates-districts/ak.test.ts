import { describe, expect, it } from 'vitest';
import { AK_HOUSE_GEOIDS, AK_SENATE_GEOIDS, toGeoid } from './ak.ts';

// Every current label of the Open States edition of 2026-12-04 (20 Senate, 40 House), each with
// the GEOID of the stage 1 district of the same name.
const SENATE: ReadonlyArray<readonly [string, string]> = [
  ['A', '0200A'],
  ['B', '0200B'],
  ['C', '0200C'],
  ['D', '0200D'],
  ['E', '0200E'],
  ['F', '0200F'],
  ['G', '0200G'],
  ['H', '0200H'],
  ['I', '0200I'],
  ['J', '0200J'],
  ['K', '0200K'],
  ['L', '0200L'],
  ['M', '0200M'],
  ['N', '0200N'],
  ['O', '0200O'],
  ['P', '0200P'],
  ['Q', '0200Q'],
  ['R', '0200R'],
  ['S', '0200S'],
  ['T', '0200T'],
];

const HOUSE: ReadonlyArray<readonly [string, string]> = [
  ['1', '02001'],
  ['2', '02002'],
  ['3', '02003'],
  ['4', '02004'],
  ['5', '02005'],
  ['6', '02006'],
  ['7', '02007'],
  ['8', '02008'],
  ['9', '02009'],
  ['10', '02010'],
  ['11', '02011'],
  ['12', '02012'],
  ['13', '02013'],
  ['14', '02014'],
  ['15', '02015'],
  ['16', '02016'],
  ['17', '02017'],
  ['18', '02018'],
  ['19', '02019'],
  ['20', '02020'],
  ['21', '02021'],
  ['22', '02022'],
  ['23', '02023'],
  ['24', '02024'],
  ['25', '02025'],
  ['26', '02026'],
  ['27', '02027'],
  ['28', '02028'],
  ['29', '02029'],
  ['30', '02030'],
  ['31', '02031'],
  ['32', '02032'],
  ['33', '02033'],
  ['34', '02034'],
  ['35', '02035'],
  ['36', '02036'],
  ['37', '02037'],
  ['38', '02038'],
  ['39', '02039'],
  ['40', '02040'],
];

describe('Alaska district mapper', () => {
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

  it('senate letters map to their districts', () => {
    const geoids = 'ABCDEFGHIJKLMNOPQRST'.split('').map((letter) => toGeoid('upper', letter));
    expect(geoids.every((geoid) => geoid !== null && /^0200[A-T]$/u.test(geoid))).toBe(true);
    expect(new Set(geoids).size).toBe(20);
    expect(Object.keys(AK_SENATE_GEOIDS)).toHaveLength(20);
  });

  it('the House table has one row per TIGER district', () => {
    expect(Object.keys(AK_HOUSE_GEOIDS)).toHaveLength(40);
    expect(new Set(Object.values(AK_HOUSE_GEOIDS)).size).toBe(40);
  });

  it('an unknown label gives null', () => {
    expect(toGeoid('upper', 'U')).toBeNull();
    expect(toGeoid('upper', '1')).toBeNull();
    expect(toGeoid('lower', '41')).toBeNull();
    expect(toGeoid('lower', '0')).toBeNull();
    expect(toGeoid('lower', 'A')).toBeNull();
    expect(toGeoid('lower', '')).toBeNull();
    expect(toGeoid('lower', 'constructor')).toBeNull();
  });

  it('a zero-padded label is not a label of the edition', () => {
    expect(toGeoid('lower', '01')).toBeNull();
  });

  it('trims and upper-cases a label', () => {
    expect(toGeoid('upper', ' c ')).toBe('0200C');
    expect(toGeoid('lower', ' 7 ')).toBe('02007');
  });
});
