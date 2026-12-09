import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MD_LOWER, MD_UPPER, toGeoid } from './md.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'md');

/** The rows of a two- or three-column fixture CSV, header dropped (no cell holds a comma). */
function rows(name: string): string[][] {
  return readFileSync(join(FIXTURES, name), 'utf8')
    .trim()
    .split('\n')
    .slice(1)
    .map((line) => line.split(','));
}

/** Every current label of the Open States edition of 2026-12-04: 47 Senate and 71 House labels. */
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

/** The district a TIGER name names, written in this test: the name's last word, upper-cased. */
function namedDistrict(namelsad: string): string {
  const match =
    /^State (?:Senate District|Legislative District|Legislative Subdistrict) (\S+)$/u.exec(
      namelsad,
    );
  return (match?.[1] ?? '').toUpperCase();
}

describe('Maryland district mapper', () => {
  it('the fixture holds every current label of both chambers', () => {
    expect(LABELS.filter((row) => row.chamber === 'upper')).toHaveLength(47);
    expect(LABELS.filter((row) => row.chamber === 'lower')).toHaveLength(71);
    expect(LABELS.every((row) => row.chamber === 'upper' || row.chamber === 'lower')).toBe(true);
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
      expect(namedDistrict(name)).toBe(label.trim().toUpperCase());
      // A lettered label names a sub-district; a bare House number names a whole district.
      if (chamber === 'lower') {
        expect(name.includes('Subdistrict')).toBe(/[A-Z]$/u.test(label));
      }
    }
  });

  it('the tables have one row per TIGER district of each chamber', () => {
    const sldu = [...TIGER.keys()].filter((key) => key.startsWith('SLDU|'));
    const sldl = [...TIGER.keys()].filter((key) => key.startsWith('SLDL|'));
    expect(
      Object.values(MD_UPPER)
        .map((geoid) => `SLDU|${geoid}`)
        .sort(),
    ).toEqual(sldu.sort());
    expect(
      Object.values(MD_LOWER)
        .map((geoid) => `SLDL|${geoid}`)
        .sort(),
    ).toEqual(sldl.sort());
  });

  it('maps a lettered sub-district', () => {
    expect(toGeoid('lower', '1A')).toBe('2401A');
  });

  it('maps a district that elects its delegates together', () => {
    expect(toGeoid('lower', '10')).toBe('24010');
  });

  it('maps the label that differs most from its TIGER name, a three-way sub-district', () => {
    // "State Legislative Subdistrict 1C": the GEOID pads the number and keeps the letter.
    expect(toGeoid('lower', '1C')).toBe('2401C');
  });

  it('maps a two-digit sub-district with no padding', () => {
    expect(toGeoid('lower', '47B')).toBe('2447B');
  });

  it('maps a Senate district', () => {
    expect(toGeoid('upper', '7')).toBe('24007');
  });

  it('an unknown label gives null', () => {
    // District 11 is divided into 11A and 11B, so its bare number names no House district.
    expect(toGeoid('lower', '11')).toBeNull();
    expect(toGeoid('lower', '10A')).toBeNull();
    expect(toGeoid('lower', '48')).toBeNull();
    expect(toGeoid('upper', '1A')).toBeNull();
    expect(toGeoid('upper', '48')).toBeNull();
    expect(toGeoid('upper', '007')).toBeNull();
    expect(toGeoid('lower', '')).toBeNull();
    expect(toGeoid('lower', 'toString')).toBeNull();
  });

  it('trims and upper-cases a label', () => {
    expect(toGeoid('lower', ' 33c ')).toBe('2433C');
    expect(toGeoid('upper', ' 33 ')).toBe('24033');
  });
});
