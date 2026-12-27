import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseYaml } from '../lib/yaml.ts';
import { zzStage1 } from '../__fixtures__/s04/zz-units.ts';
import { loadPilotUnits } from '../stages/pilots/harness.ts';
import { repoRoot } from '../stages/shared/repo.ts';
import { defaultTemplatesDir, readTemplateFile } from './load.ts';
import { checkTemplateNameRules } from './name-rules.ts';
import { StateTemplateSchema } from './schema.ts';
import type { StateTemplate } from './schema.ts';

const ZZ_TEMPLATE = join(import.meta.dirname, '__fixtures__', 'zz-template.yaml');

async function loadTemplate(path: string): Promise<StateTemplate> {
  return StateTemplateSchema.parse(parseYaml(await readTemplateFile(path), path));
}

describe('checkTemplateNameRules', () => {
  it('passes when every name pattern in the fixture template matches an active unit', async () => {
    const template = await loadTemplate(ZZ_TEMPLATE);
    const stage1 = zzStage1();
    expect(checkTemplateNameRules(template, stage1.jurisdictions, stage1.districts)).toEqual({
      checked: 1,
      unmatched: [],
    });
  });

  it('reports unmatched patterns across government types, offices, special districts, statewide and party committees', async () => {
    const template = await loadTemplate(ZZ_TEMPLATE);
    const stage1 = zzStage1();
    const countyType = template.government_types[0];
    const cityType = template.government_types[1];
    const fireBlock = template.special_districts[0];
    const waterBlock = template.special_districts[1];
    const gov = template.statewide[0];
    const partyOffice = template.party_committee.offices[0];
    if (
      countyType === undefined ||
      cityType === undefined ||
      fireBlock === undefined ||
      waterBlock === undefined ||
      gov === undefined ||
      partyOffice === undefined
    ) {
      throw new Error('fixture template is missing expected entries');
    }

    const mutated: StateTemplate = {
      ...template,
      government_types: [
        {
          ...countyType,
          name_pattern: '^Missing County$',
          offices: countyType.offices.map((office, i) =>
            i === 0
              ? {
                  ...office,
                  applies_to: {
                    name_pattern: '^Still Missing County$',
                    population_min: null,
                    population_max: null,
                  },
                }
              : office,
          ),
        },
        {
          ...cityType,
          offices: cityType.offices.map((office, i) =>
            i === 0
              ? {
                  ...office,
                  applies_to: {
                    name_pattern: '^No Such City$',
                    population_min: null,
                    population_max: null,
                  },
                }
              : office,
          ),
        },
        ...template.government_types.slice(2),
      ],
      special_districts: [
        {
          ...fireBlock,
          offices: fireBlock.offices.map((office, i) =>
            i === 0
              ? {
                  ...office,
                  applies_to: {
                    name_pattern: '^No Such Fire District$',
                    population_min: null,
                    population_max: null,
                  },
                }
              : office,
          ),
        },
        {
          ...waterBlock,
          classifier: {
            ...waterBlock.classifier,
            name_patterns: ['\\bno-such-water\\b'],
          },
        },
      ],
      statewide: [
        {
          ...gov,
          applies_to: {
            name_pattern: '^Other State$',
            population_min: null,
            population_max: null,
          },
        },
        ...template.statewide.slice(1),
      ],
      party_committee: {
        ...template.party_committee,
        offices: [
          {
            ...partyOffice,
            applies_to: {
              name_pattern: '^Ghost County Democratic Party$',
              population_min: null,
              population_max: null,
            },
            per_precinct: { name_pattern: '^Ghost County ' },
          },
        ],
      },
    };

    const result = checkTemplateNameRules(mutated, stage1.jurisdictions, stage1.districts);
    expect(result.checked).toBe(8);
    expect(result.unmatched.map((item) => [item.path, item.scope])).toEqual([
      ['government_types.0.name_pattern', 'county'],
      ['government_types.0.offices.0.applies_to.name_pattern', 'county'],
      ['government_types.1.offices.0.applies_to.name_pattern', 'city'],
      ['special_districts.0.offices.0.applies_to.name_pattern', 'special_district'],
      ['special_districts.1.classifier.name_patterns', 'special_district'],
      ['statewide.0.applies_to.name_pattern', 'state'],
      ['party_committee.offices.0.applies_to.name_pattern', 'party'],
      ['party_committee.offices.0.per_precinct.name_pattern', 'party'],
    ]);
  });

  it('ignores inactive units when verifying name patterns', async () => {
    const template = await loadTemplate(ZZ_TEMPLATE);
    const stage1 = zzStage1();
    const withInactiveWater = stage1.jurisdictions.map((unit) =>
      unit.source_key === 'census:990006' ? { ...unit, census_active: false } : unit,
    );
    const result = checkTemplateNameRules(template, withInactiveWater, stage1.districts);
    expect(result.unmatched).toEqual([
      {
        path: 'special_districts.1.classifier.name_patterns',
        pattern: '\\bwater\\b',
        scope: 'special_district',
      },
    ]);
  });

  it('matches Nashville and the four other consolidated city-county governments against their real templates', async () => {
    const root = repoRoot();
    const fixtures = join(root, 'pipeline', 'stages', 'pilots', '__fixtures__');

    // TN: Nashville-Davidson metropolitan government (census:175728) matches all six metro-* rules.
    const tnTemplate = await loadTemplate(join(defaultTemplatesDir(), 'tn'));
    const tnUnits = await loadPilotUnits(join(fixtures, 'tn', 'metro'));
    const nashville = tnUnits.jurisdictions.find((j) => j.source_key === 'census:175728');
    expect(nashville?.name).toBe('Nashville-Davidson metropolitan government');
    const tnMetroOffices = tnTemplate.government_types
      .filter((t) => t.kind === 'city')
      .flatMap((t) => t.offices)
      .filter((o) => o.key.startsWith('metro-'));
    expect(tnMetroOffices.map((o) => o.key)).toEqual([
      'metro-sheriff',
      'metro-trustee',
      'metro-register-of-deeds',
      'metro-county-clerk',
      'metro-assessor-of-property',
      'metro-circuit-court-clerk',
    ]);
    for (const office of tnMetroOffices) {
      const pattern = office.applies_to?.name_pattern ?? '';
      expect(new RegExp(pattern, 'iu').test(nashville?.name ?? ''), office.key).toBe(true);
    }

    // The four other consolidated city-county governments in KY, GA, KS, and MT.
    const consolidated: readonly {
      readonly state: string;
      readonly fixtureDir: readonly string[];
      readonly unitKey: string;
      readonly expectedName: string;
      readonly officeKey: string;
    }[] = [
      {
        state: 'ky',
        fixtureDir: ['ky', 'municipal'],
        unitKey: 'census:165866',
        expectedName: 'Louisville/Jefferson County metro government',
        officeKey: 'jefferson-county-clerk',
      },
      {
        state: 'ga',
        fixtureDir: ['ga', 'municipal'],
        unitKey: 'census:161834',
        expectedName: 'Athens-Clarke County unified government',
        officeKey: 'athens-clarke-mayor',
      },
      {
        state: 'ks',
        fixtureDir: ['ks', 'counties', 'unified'],
        unitKey: 'census:164742',
        expectedName: 'Greeley County unified government',
        officeKey: 'greeley-county-supervisors',
      },
      {
        state: 'mt',
        fixtureDir: ['mt', 'counties'],
        unitKey: 'census:108124',
        expectedName: 'Butte-Silver Bow',
        officeKey: 'butte-silver-bow-chief-executive',
      },
    ];

    for (const item of consolidated) {
      const template = await loadTemplate(join(defaultTemplatesDir(), item.state));
      const units = await loadPilotUnits(join(fixtures, ...item.fixtureDir));
      const unit = units.jurisdictions.find((j) => j.source_key === item.unitKey);
      expect(unit?.name, item.state).toBe(item.expectedName);
      const office = template.government_types
        .filter((t) => t.kind === 'city')
        .flatMap((t) => t.offices)
        .find((o) => o.key === item.officeKey);
      expect(office, `${item.state}:${item.officeKey}`).toBeDefined();
      const pattern = office?.applies_to?.name_pattern ?? '';
      expect(pattern, `${item.state}:${item.officeKey}`).not.toBe('');
      expect(
        new RegExp(pattern, 'iu').test(unit?.name ?? ''),
        `${item.state}:${item.officeKey}`,
      ).toBe(true);
    }
  });
});
