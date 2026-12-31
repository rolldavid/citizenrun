import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DATA_FILE_LOADERS,
  SPECIAL_DISTRICT_LAWS_FILE,
  SpecialDistrictLawsFileSchema,
  loadSpecialDistrictLaws,
  loadSpecialDistrictLawsSync,
  lookupSpecialDistrictLaw,
} from './data-files.ts';
import { dataDir } from './paths.ts';
import { parseYaml } from './yaml.ts';

describe('special-district statutory laws and Connecticut chapter 105 sizing', () => {
  it('validates all 35 statutory district laws in force with landowner holds enforced', async () => {
    const file = await loadSpecialDistrictLaws();
    expect(file).not.toBeNull();
    if (file === null) throw new Error('expected data/special-district-laws.yaml');

    expect(SPECIAL_DISTRICT_LAWS_FILE).toBe('special-district-laws.yaml');
    expect(DATA_FILE_LOADERS['specialDistrictLaws']).toBe(loadSpecialDistrictLaws);
    expect(loadSpecialDistrictLawsSync()).toEqual(file);
    expect(file.laws).toHaveLength(35);

    const totalOffices = file.laws.reduce((sum, entry) => sum + entry.offices_covered, 0);
    expect(totalOffices).toBe(1243);
    expect(file.laws.every((entry) => entry.in_force_verified)).toBe(true);

    // Landowner-only kinds stay strictly held with no voter-elected fixed_size.
    const held = file.laws.filter((entry) => entry.electorate_hold === 'landowner');
    expect(held.map((e) => `${e.state}:${e.kind}`).sort()).toEqual([
      'IL:levee-district',
      'MS:redevelopment-or-improvement-district',
      'TX:conservation-district',
    ]);
    expect(held.every((e) => e.selection === 'landowner_hold' && e.fixed_size === null)).toBe(true);

    // Montana park district cites MCA 7-11-1021 in force (never repealed 1995-2007 URLs).
    const mtPark = lookupSpecialDistrictLaw('MT', 'park-and-recreation-district');
    expect(mtPark?.citation).toContain('7-11-1021');
    expect(mtPark?.source_url).not.toMatch(/\/bills\/(?:19\d\d|200[0-7])\/mca\//i);

    // Florida water & sewer districts carry fixed size 3 under F.S. 153.53.
    expect(lookupSpecialDistrictLaw('FL', 'water-and-sewer-district')?.fixed_size).toBe(3);
    expect(lookupSpecialDistrictLaw('FL', 'redevelopment-or-improvement-district')?.selection).toBe(
      'appointed',
    );
  });

  it('rejects repealed 1995-2007 Montana URLs and non-held landowner rows', () => {
    const repealedMt = SpecialDistrictLawsFileSchema.safeParse({
      schema_version: 1,
      laws: [
        {
          state: 'MT',
          kind: 'park-and-recreation-district',
          group: 'own_act',
          citation: 'MCA 7-16-2421 (2005)',
          source_url: 'https://mca.legmt.gov/bills/2005/mca/7/16/7-16-2421.htm',
          summary: 'Repealed 2005 edition',
          fixed_size: null,
          size_choices: null,
          selection: 'elected',
          electorate_hold: null,
          vote_rule: 'May',
          offices_covered: 13,
          in_force_verified: false,
        },
      ],
    });
    expect(repealedMt.success).toBe(false);

    const unheldLandowner = SpecialDistrictLawsFileSchema.safeParse({
      schema_version: 1,
      laws: [
        {
          state: 'TX',
          kind: 'conservation-district',
          group: 'fixed_size',
          citation: 'Tex. Agric. Code 201.071',
          source_url: 'https://statutes.capitol.texas.gov/Docs/AG/htm/AG.201.htm',
          summary: 'Landowner district',
          fixed_size: 5,
          size_choices: null,
          selection: 'elected',
          electorate_hold: 'landowner',
          vote_rule: 'Convention',
          offices_covered: 26,
          in_force_verified: true,
        },
      ],
    });
    expect(unheldLandowner.success).toBe(false);
  });

  it('sizes all 274 remaining Connecticut chapter 105 districts at 5 directors (1,370 seats)', () => {
    const ctPath = join(dataDir(), 'templates', 'ct', 'special-districts.yaml');
    const raw = parseYaml(readFileSync(ctPath, 'utf8'), ctPath) as {
      special_districts: {
        key: string;
        classifier: { unit_keys?: string[] };
        offices: {
          key: string;
          seats: { count: { value: number } | null };
          body_size: { value: number } | null;
          seat_count_known?: boolean;
        }[];
      }[];
    };
    const ch105 = raw.special_districts.find((b) => b.key === 'district-under-chapter-105');
    expect(ch105).toBeDefined();
    expect(ch105?.classifier.unit_keys).toHaveLength(274);
    const board = ch105?.offices.find((o) => o.key === 'district-under-chapter-105-board');
    expect(board?.seats.count?.value).toBe(5);
    expect(board?.body_size?.value).toBe(5);
    expect(board?.seat_count_known).toBeUndefined();
    expect((ch105?.classifier.unit_keys?.length ?? 0) * (board?.seats.count?.value ?? 0)).toBe(
      1370,
    );
  });
});
