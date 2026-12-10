import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ID_LOWER, ID_UPPER, toGeoid } from './id.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'id');

/** The rows of a two- or three-column fixture CSV, header dropped (no cell holds a comma). */
function rows(name: string): string[][] {
  return readFileSync(join(FIXTURES, name), 'utf8')
    .trim()
    .split('\n')
    .slice(1)
    .map((line) => line.split(','));
}

/** Every current label of the Open States edition of 2026-12-09: 35 Senate and 69 House labels. */
const LABELS = rows('openstates-labels.csv').map(([chamber = '', label = '']) => ({
  chamber: chamber as 'upper' | 'lower',
  label,
}));

/** The state's SLDU and SLDL districts of stage 1 (TIGER `GEOID` and `NAMELSAD`). */
const TIGER = new Map(
  rows('tiger-legislative.csv').map(([layer = '', geoid = '', name = '']) => [
    `${layer}|${geoid}`,
    name,
  ]),
);

const LAYER = { upper: 'SLDU', lower: 'SLDL' } as const;

/** The district number a TIGER name names, written in this test. */
function namedDistrict(namelsad: string): string {
  return /^State (?:Senate|House) District (\d{1,2})$/u.exec(namelsad)?.[1] ?? '';
}

/** The district number a label names, written in this test: a House label's seat letter dropped. */
function labelDistrict(chamber: 'upper' | 'lower', label: string): string {
  const pattern = chamber === 'upper' ? /^(\d{1,2})$/u : /^(\d{1,2})[AB]$/u;
  return pattern.exec(label.trim().toUpperCase())?.[1] ?? '';
}

describe('Idaho district mapper', () => {
  it('the fixture holds every current label of both chambers', () => {
    expect(LABELS.filter((row) => row.chamber === 'upper')).toHaveLength(35);
    expect(LABELS.filter((row) => row.chamber === 'lower')).toHaveLength(69);
    expect(new Set(rows('openstates-labels.csv').map(([chamber]) => chamber))).toEqual(
      new Set(['upper', 'lower']),
    );
  });

  for (const { chamber, label } of LABELS) {
    it(`every current label maps: ${chamber} ${label}`, () => {
      const geoid = toGeoid(chamber, label);
      expect(geoid).not.toBeNull();
      expect(TIGER.has(`${LAYER[chamber]}|${geoid ?? ''}`)).toBe(true);
    });
  }

  it('the mapped district is the named one', () => {
    for (const { chamber, label } of LABELS) {
      const name = TIGER.get(`${LAYER[chamber]}|${toGeoid(chamber, label) ?? ''}`) ?? '';
      const district = labelDistrict(chamber, label);
      expect(district).not.toBe('');
      expect(namedDistrict(name)).toBe(district);
    }
  });

  it('the tables cover every TIGER district of each chamber, the House twice', () => {
    const sldu = [...TIGER.keys()].filter((key) => key.startsWith('SLDU|')).sort();
    const sldl = [...TIGER.keys()].filter((key) => key.startsWith('SLDL|')).sort();
    expect(
      Object.values(ID_UPPER)
        .map((geoid) => `SLDU|${geoid}`)
        .sort(),
    ).toEqual(sldu);
    expect([...new Set(Object.values(ID_LOWER).map((geoid) => `SLDL|${geoid}`))].sort()).toEqual(
      sldl,
    );
    expect(Object.keys(ID_LOWER)).toHaveLength(70);
  });

  it('maps both seats of a House district to the district', () => {
    expect(toGeoid('lower', '16A')).toBe('16016');
    expect(toGeoid('lower', '16B')).toBe('16016');
  });

  it('maps a one-digit House seat with padding', () => {
    expect(toGeoid('lower', '1A')).toBe('16001');
  });

  it('maps the seat with no current member', () => {
    expect(toGeoid('lower', '22A')).toBe('16022');
  });

  it('maps a Senate district', () => {
    expect(toGeoid('upper', '35')).toBe('16035');
  });

  it('trims and upper-cases a label', () => {
    expect(toGeoid('lower', ' 33b ')).toBe('16033');
    expect(toGeoid('upper', ' 7 ')).toBe('16007');
  });

  it('an unknown label gives null', () => {
    // A bare House number names no seat; the Senate has no lettered seat.
    expect(toGeoid('lower', '16')).toBeNull();
    expect(toGeoid('lower', '16C')).toBeNull();
    expect(toGeoid('lower', '36A')).toBeNull();
    expect(toGeoid('upper', '16A')).toBeNull();
    expect(toGeoid('upper', '36')).toBeNull();
    expect(toGeoid('upper', '007')).toBeNull();
    expect(toGeoid('lower', '')).toBeNull();
    expect(toGeoid('lower', 'toString')).toBeNull();
  });
});
