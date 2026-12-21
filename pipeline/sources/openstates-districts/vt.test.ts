import { join } from 'node:path';
import { parse } from 'csv-parse/sync';
import { beforeAll, describe, expect, it } from 'vitest';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { mapperFor } from './index.ts';
import { VT_LOWER, VT_UPPER, toGeoid } from './vt.ts';

type District = { layer: string; GEOID: string; NAMELSAD: string };
type Label = { current_chamber: 'upper' | 'lower'; current_district: string };

// TIGER splits "Southeast" and appends a different suffix in each chamber.
function districtName(name: string): string {
  return name
    .replace(/ (State House|Senatorial) District$/u, '')
    .replace('South East', 'Southeast');
}

describe('Vermont district mapper', () => {
  let districts: District[];
  let labels: Label[];

  beforeAll(async () => {
    const path = join(import.meta.dirname, '__fixtures__', 'vt', 'tiger-legislative.csv');
    const { bytes } = await readSavedSample(path);
    districts = parse<District>(new TextDecoder().decode(bytes), { columns: true });
    const sample = await readSavedSample(
      join(import.meta.dirname, '__fixtures__', 'vt', 'openstates-labels.csv'),
    );
    labels = parse<Label>(new TextDecoder().decode(sample.bytes), { columns: true });
  });

  it('every current label maps to its named district in the correct layer', () => {
    expect(labels).toHaveLength(125);
    for (const [chamber, layer, count] of [
      ['upper', 'sldu', 16],
      ['lower', 'sldl', 109],
    ] as const) {
      const names = labels
        .filter((l) => l.current_chamber === chamber)
        .map((l) => l.current_district);
      expect(new Set(names).size).toBe(count);
      for (const label of names) {
        const geoid = mapperFor('VT', '50')(chamber, label);
        expect(geoid, label).not.toBeNull();
        const district = districts.find((d) => d.layer === layer && d.GEOID === geoid);
        expect(districtName(district?.NAMELSAD ?? ''), label).toBe(label);
      }
    }
  });

  it('covers every Vermont legislative district exactly once in its chamber', () => {
    expect(districts).toHaveLength(125);
    for (const [layer, table, count] of [
      ['sldu', VT_UPPER, 16],
      ['sldl', VT_LOWER, 109],
    ] as const) {
      const geoids = districts.filter((row) => row.layer === layer).map((row) => row.GEOID);
      expect(new Set(geoids).size).toBe(count);
      expect(Object.values(table).sort()).toEqual(geoids.sort());
    }
  });

  it('the mapped district is the named one', () => {
    for (const row of districts) {
      const chamber = row.layer === 'sldu' ? 'upper' : 'lower';
      const label = districtName(row.NAMELSAD);
      expect(toGeoid(chamber, label), label).toBe(row.GEOID);
    }
  });

  it('maps the two-member Addison Senate district', () => {
    expect(toGeoid('upper', 'Addison')).toBe('50ADD');
  });

  it('maps the two-member Addison-1 House district', () => {
    expect(toGeoid('lower', 'Addison-1')).toBe('50A-1');
  });

  it('distinguishes the two House districts named for Caledonia and Essex', () => {
    expect(toGeoid('lower', 'Caledonia-Essex')).toBe('50CAE');
    expect(toGeoid('lower', 'Essex-Caledonia')).toBe('50E-C');
  });

  it('maps the single-member Addison-2 House district', () => {
    expect(toGeoid('lower', 'Addison-2')).toBe('50A-2');
  });

  it('maps Chittenden Southeast to the Chittenden South East Senatorial District', () => {
    expect(toGeoid('upper', 'Chittenden Southeast')).toBe('50CHS');
  });

  it('trims the label and preserves numbers and county order', () => {
    expect(toGeoid('lower', ' Windsor-Orange-1 ')).toBe('50YO1');
    expect(toGeoid('lower', 'Windsor-Orange-2')).toBe('50YO2');
    expect(toGeoid('lower', 'Orange-Windsor-1')).toBeNull();
  });

  it('an unknown label gives null', () => {
    expect(toGeoid('upper', 'Addison-1')).toBeNull();
    expect(toGeoid('lower', 'Addison')).toBeNull();
    expect(toGeoid('upper', 'constructor')).toBeNull();
    expect(toGeoid('lower', '__proto__')).toBeNull();
    expect(toGeoid('lower', '1')).toBeNull();
    expect(toGeoid('upper', '')).toBeNull();
  });
});
