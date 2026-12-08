import { describe, expect, it } from 'vitest';
import { SD_HOUSE_GEOIDS, SD_SENATE_GEOIDS, toGeoid } from './sd.ts';

// Every current label of the Open States edition of 2026-12-06 (35 Senate, 37 House), each with
// the GEOID of the stage 1 district of the same name.
const SENATE: ReadonlyArray<readonly [string, string]> = [
  ['1', '46001'],
  ['2', '46002'],
  ['3', '46003'],
  ['4', '46004'],
  ['5', '46005'],
  ['6', '46006'],
  ['7', '46007'],
  ['8', '46008'],
  ['9', '46009'],
  ['10', '46010'],
  ['11', '46011'],
  ['12', '46012'],
  ['13', '46013'],
  ['14', '46014'],
  ['15', '46015'],
  ['16', '46016'],
  ['17', '46017'],
  ['18', '46018'],
  ['19', '46019'],
  ['20', '46020'],
  ['21', '46021'],
  ['22', '46022'],
  ['23', '46023'],
  ['24', '46024'],
  ['25', '46025'],
  ['26', '46026'],
  ['27', '46027'],
  ['28', '46028'],
  ['29', '46029'],
  ['30', '46030'],
  ['31', '46031'],
  ['32', '46032'],
  ['33', '46033'],
  ['34', '46034'],
  ['35', '46035'],
];

const HOUSE: ReadonlyArray<readonly [string, string]> = [
  ['1', '46001'],
  ['2', '46002'],
  ['3', '46003'],
  ['4', '46004'],
  ['5', '46005'],
  ['6', '46006'],
  ['7', '46007'],
  ['8', '46008'],
  ['9', '46009'],
  ['10', '46010'],
  ['11', '46011'],
  ['12', '46012'],
  ['13', '46013'],
  ['14', '46014'],
  ['15', '46015'],
  ['16', '46016'],
  ['17', '46017'],
  ['18', '46018'],
  ['19', '46019'],
  ['20', '46020'],
  ['21', '46021'],
  ['22', '46022'],
  ['23', '46023'],
  ['24', '46024'],
  ['25', '46025'],
  ['26A', '4626A'],
  ['26B', '4626B'],
  ['27', '46027'],
  ['28A', '4628A'],
  ['28B', '4628B'],
  ['29', '46029'],
  ['30', '46030'],
  ['31', '46031'],
  ['32', '46032'],
  ['33', '46033'],
  ['34', '46034'],
  ['35', '46035'],
];

describe('South Dakota district mapper', () => {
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
    expect(Object.keys(SD_SENATE_GEOIDS)).toHaveLength(35);
    expect(Object.keys(SD_HOUSE_GEOIDS)).toHaveLength(37);
  });

  it('a label in neither chamber returns null', () => {
    expect(toGeoid('lower', '36')).toBeNull();
    expect(toGeoid('lower', '26C')).toBeNull();
    expect(toGeoid('upper', '36')).toBeNull();
    expect(toGeoid('upper', '0')).toBeNull();
    expect(toGeoid('upper', '7th Hampden')).toBeNull();
    expect(toGeoid('lower', '')).toBeNull();
    expect(toGeoid('lower', 'constructor')).toBeNull();
  });

  it('a bare House 26 or 28 returns null', () => {
    expect(toGeoid('lower', '26')).toBeNull();
    expect(toGeoid('lower', '28')).toBeNull();
  });

  it('a lettered label is not a Senate district', () => {
    expect(toGeoid('upper', '26A')).toBeNull();
  });

  it('a zero-padded label is not a label of the edition', () => {
    expect(toGeoid('lower', '05')).toBeNull();
  });

  it('trims and upper-cases a label', () => {
    expect(toGeoid('lower', ' 28b ')).toBe('4628B');
    expect(toGeoid('upper', ' 5 ')).toBe('46005');
  });
});
