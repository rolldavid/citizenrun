import { join } from 'node:path';
import { kebab, sldlUnionDistrictKey } from '@citizenrun/shared';
import { parse } from 'csv-parse/sync';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { defaultTemplatesDir, readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { mapperFor } from './index.ts';
import { NH_LOWER, NH_UPPER, toGeoid } from './nh.ts';

type Label = { current_chamber: 'upper' | 'lower'; current_district: string };
type District = { layer: 'sldu' | 'sldl'; GEOID: string; NAMELSAD: string };

// Census NH_Floterial_2022, grouped by county independently of the current roster.
const floterials = Object.entries({
  Belknap: [8],
  Carroll: [7, 8],
  Cheshire: [15, 16, 17, 18],
  Coos: [7],
  Grafton: [17, 18],
  Hillsborough: [37, 38, 39, 40, 41, 44, 45],
  Merrimack: [25, 26, 27, 28, 29, 30],
  Rockingham: [31, 32, 33, 34, 35, 36, 37, 38, 39, 40],
  Strafford: [18, 19, 20, 21],
  Sullivan: [7, 8],
}).flatMap(([county, numbers]) => numbers.map((n) => county + ' ' + String(n)));

async function readCsv<T>(name: string): Promise<T[]> {
  const { bytes } = await readSavedSample(join(import.meta.dirname, '__fixtures__', 'nh', name));
  return parse<T>(Buffer.from(bytes), { columns: true });
}

function labelOf(name: string): string {
  return name.replace(/^State (House|Senate) District /u, '').replace(/\b0(?=\d)/u, '');
}

let labels: Label[];
let tiger: District[];

beforeAll(async () => {
  labels = await readCsv<Label>('openstates-labels.csv');
  tiger = await readCsv<District>('tiger-legislative.csv');
});

describe('New Hampshire legislative districts', () => {
  it('every current label maps', () => {
    for (const [chamber, layer, count] of [
      ['upper', 'sldu', 24],
      ['lower', 'sldl', 199],
    ] as const) {
      const rows = labels.filter((row) => row.current_chamber === chamber);
      expect(rows).toHaveLength(count);
      const keys = new Set<string | null>();
      for (const { current_district: label } of rows) {
        const id = mapperFor('NH', '33')(chamber, label);
        const base = tiger.find((d) => d.layer === layer && labelOf(d.NAMELSAD) === label);
        if (base) expect(id).toBe(base.GEOID);
        else {
          expect(chamber).toBe('lower');
          expect(floterials).toContain(label);
          expect(id).toBe(sldlUnionDistrictKey('NH', kebab(label)));
        }
        keys.add(id);
      }
      expect(keys.size).toBe(count);
    }
    expect(labels).toHaveLength(223);
  });

  it('the mapped district is the named one', () => {
    expect(tiger.filter((row) => row.layer === 'sldu')).toHaveLength(24);
    expect(tiger.filter((row) => row.layer === 'sldl')).toHaveLength(164);
    for (const { layer, GEOID, NAMELSAD } of tiger) {
      expect(toGeoid(layer === 'sldu' ? 'upper' : 'lower', labelOf(NAMELSAD)), NAMELSAD).toBe(
        GEOID,
      );
    }
    expect(Object.keys(NH_UPPER)).toHaveLength(24);
    expect(new Set(Object.values(NH_LOWER)).size).toBe(203);
    const current = new Set(labels.map((row) => row.current_district));
    expect(
      Object.keys(NH_LOWER)
        .filter((label) => !current.has(label))
        .sort(),
    ).toEqual(['Cheshire 1', 'Coos 6', 'Grafton 9', 'Rockingham 22']);
  });

  it('floterial labels map to their union districts', async () => {
    const path = join(defaultTemplatesDir(), 'nh');
    const template = StateTemplateSchema.parse(parseYaml(await readTemplateFile(path), path));
    const house = template.legislature.find((chamber) => chamber.office_type === 'state-house');
    expect(house).toBeDefined();
    const base = new Set(tiger.filter((d) => d.layer === 'sldl').map((d) => labelOf(d.NAMELSAD)));
    const overlays = labels.filter(
      (l) => l.current_chamber === 'lower' && !base.has(l.current_district),
    );
    expect(overlays).toHaveLength(39);
    expect(overlays.map((row) => row.current_district).sort()).toEqual(floterials);
    for (const { current_district: label } of overlays) {
      expect(toGeoid('lower', label)).toBe(sldlUnionDistrictKey('NH', kebab(label)));
    }
    expect(toGeoid('lower', 'Belknap 8')).toBe('sldl_union:NH:belknap-8');
    expect(toGeoid('lower', 'Carroll 8')).toBe('sldl_union:NH:carroll-8');
    expect(toGeoid('lower', 'Sullivan 8')).toBe('sldl_union:NH:sullivan-8');

    // The current template holds all overlays together until their labels are approved.
    // An active set must contain each overlay exactly once.
    const items = house?.floterial_districts;
    if (items !== undefined) {
      expect(items.map((item) => item.label).sort()).toEqual(
        overlays.map((l) => l.current_district).sort(),
      );
      for (const item of items) {
        expect(toGeoid('lower', item.label)).toBe(sldlUnionDistrictKey('NH', kebab(item.label)));
      }
    }
  });

  it('maps Senate District 1', () => {
    expect(toGeoid('upper', '1')).toBe('33001');
  });
  it('maps single-member Belknap 1', () => {
    expect(toGeoid('lower', 'Belknap 1')).toBe('33001');
  });
  it('maps ten-member Rockingham 13', () => {
    expect(toGeoid('lower', 'Rockingham 13')).toBe('33713');
  });
  it('keeps the Belknap 3 component of Belknap 8 separate', () => {
    expect(toGeoid('lower', 'Belknap 3')).toBe('33003');
  });
  it('maps Hillsborough 1 to State House District Hillsborough 01', () => {
    expect(toGeoid('lower', ' Hillsborough 1 ')).toBe('33501');
  });

  it('an unknown label gives null', () => {
    expect(toGeoid('upper', '25')).toBeNull();
    expect(toGeoid('lower', '1')).toBeNull();
    expect(toGeoid('lower', 'Carroll 9')).toBeNull();
    expect(toGeoid('lower', 'constructor')).toBeNull();
    expect(toGeoid('upper', '__proto__')).toBeNull();
  });
});
