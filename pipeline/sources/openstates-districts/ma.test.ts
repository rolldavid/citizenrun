import { join } from 'node:path';
import { parse as parseSync } from 'csv-parse/sync';
import { beforeAll, describe, expect, it } from 'vitest';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { MA_LOWER, MA_UPPER, toGeoid } from './ma.ts';

// The fixtures: every distinct current label of the Open States edition of 2026-12-04 (two
// columns, no person), and the GEOID and NAMELSAD of every TIGER 2026 SLDU and SLDL district.
const FIXTURES = join(import.meta.dirname, '__fixtures__', 'ma');

type Label = { current_chamber: string; current_district: string };
type TigerRow = { layer: string; GEOID: string; NAMELSAD: string };

async function readCsv<T>(name: string): Promise<T[]> {
  const { bytes } = await readSavedSample(join(FIXTURES, name));
  return parseSync<T>(Buffer.from(bytes).toString('utf8'), { columns: true });
}

/**
 * The test's own comparison of a label with a TIGER name, not the mapper's: lower case, the
 * word "district" dropped, hyphens, commas and the word "and" read as spaces.
 */
function comparable(name: string): string {
  return name
    .toLowerCase()
    .replace(/\bdistrict\b/g, ' ')
    .replace(/[-,]/g, ' ')
    .replace(/\band\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function layerOf(chamber: string): 'sldu' | 'sldl' {
  return chamber === 'upper' ? 'sldu' : 'sldl';
}

let labels: Label[] = [];
let tiger: TigerRow[] = [];
let tigerByKey = new Map<string, TigerRow>();

beforeAll(async () => {
  labels = await readCsv<Label>('openstates-labels.csv');
  tiger = await readCsv<TigerRow>('tiger-legislative.csv');
  tigerByKey = new Map(tiger.map((row) => [`${row.layer}:${row.GEOID}`, row]));
});

describe('Massachusetts district mapper', () => {
  it('the label file holds every current label of the edition', () => {
    expect(labels).toHaveLength(197);
    expect(labels.filter((row) => row.current_chamber === 'upper')).toHaveLength(40);
    expect(labels.filter((row) => row.current_chamber === 'lower')).toHaveLength(157);
    expect(tiger.filter((row) => row.layer === 'sldu')).toHaveLength(40);
    expect(tiger.filter((row) => row.layer === 'sldl')).toHaveLength(160);
  });

  it('every current label maps', () => {
    for (const row of labels) {
      const chamber = row.current_chamber as 'upper' | 'lower';
      const geoid = toGeoid(chamber, row.current_district);
      expect(geoid, `${chamber} ${row.current_district}`).not.toBeNull();
      expect(tigerByKey.has(`${layerOf(chamber)}:${geoid ?? ''}`)).toBe(true);
    }
  });

  it('the mapped district is the named one', () => {
    for (const row of labels) {
      const chamber = row.current_chamber as 'upper' | 'lower';
      const geoid = toGeoid(chamber, row.current_district) ?? '';
      const district = tigerByKey.get(`${layerOf(chamber)}:${geoid}`);
      expect(comparable(district?.NAMELSAD ?? ''), row.current_district).toBe(
        comparable(row.current_district),
      );
    }
  });

  it('the tables have one row per TIGER district of each chamber, each under its own name', () => {
    expect(Object.keys(MA_UPPER)).toHaveLength(40);
    expect(Object.keys(MA_LOWER)).toHaveLength(160);
    const tables = [
      ['sldu', MA_UPPER],
      ['sldl', MA_LOWER],
    ] as const;
    for (const [layer, table] of tables) {
      expect(new Set(Object.values(table)).size).toBe(Object.keys(table).length);
      for (const [label, geoid] of Object.entries(table)) {
        const district = tigerByKey.get(`${layer}:${geoid}`);
        expect(comparable(district?.NAMELSAD ?? ''), label).toBe(comparable(label));
      }
    }
  });

  it('the three House districts with no current member are the only ones without a label', () => {
    const labelled = new Set(
      labels.map(
        (row) =>
          `${layerOf(row.current_chamber)}:${toGeoid(row.current_chamber as 'upper' | 'lower', row.current_district) ?? ''}`,
      ),
    );
    const unlabelled = tiger
      .filter((row) => !labelled.has(`${row.layer}:${row.GEOID}`))
      .map((row) => row.NAMELSAD);
    expect(unlabelled).toEqual([
      '1st Franklin District',
      '16th Middlesex District',
      '17th Middlesex District',
    ]);
    expect(toGeoid('lower', '1st Franklin')).toBe('25042');
    expect(toGeoid('lower', '16th Middlesex')).toBe('25074');
    expect(toGeoid('lower', '17th Middlesex')).toBe('25075');
  });

  it('10th Bristol is the 10th Bristol District', () => {
    expect(toGeoid('lower', '10th Bristol')).toBe('25019');
  });

  it('a Senate name with commas and "and"', () => {
    expect(toGeoid('upper', 'Norfolk, Plymouth and Bristol')).toBe('25D33');
    expect(toGeoid('upper', 'Plymouth and Norfolk')).toBeNull();
    expect(toGeoid('upper', 'First Plymouth and Norfolk')).toBe('25D31');
  });

  it('the House district of three counties', () => {
    expect(toGeoid('lower', 'Barnstable, Dukes and Nantucket')).toBe('25006');
  });

  it('the label whose TIGER name differs most', () => {
    expect(toGeoid('upper', 'Berkshire, Hampden, Franklin and Hampshire')).toBe('25D01');
    expect(toGeoid('upper', 'Berkshire-Hampden-Franklin-Hampshire District')).toBeNull();
  });

  it('an unknown label gives null', () => {
    expect(toGeoid('lower', 'Nowhere')).toBeNull();
    expect(toGeoid('upper', 'Nowhere')).toBeNull();
    expect(toGeoid('lower', '10th Bristol District')).toBeNull();
    expect(toGeoid('lower', '')).toBeNull();
    expect(toGeoid('lower', 'constructor')).toBeNull();
    expect(toGeoid('lower', '10')).toBeNull();
  });

  it('a label of one chamber is not a district of the other', () => {
    expect(toGeoid('lower', 'First Suffolk')).toBeNull();
    expect(toGeoid('upper', '1st Suffolk')).toBeNull();
    expect(toGeoid('lower', 'Hampden')).toBeNull();
  });

  it('trims a label', () => {
    expect(toGeoid('upper', ' Cape and Islands ')).toBe('25D40');
    expect(toGeoid('lower', '10th Bristol\n')).toBe('25019');
  });
});
