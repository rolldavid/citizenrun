import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { TemplateOutput } from '../../templates/output.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { unitOffices } from './offices.ts';
import type { ExpandUnit } from './units.ts';

const checked = '2026-12-20T00:00:00.000Z';
async function board(state: 'KS' | 'OR', key: string) {
  const folder = join(import.meta.dirname, '../../../data/templates', state.toLowerCase());
  const template = StateTemplateSchema.parse(parseYaml(await readTemplateFile(folder), folder));
  const found = templateOfficeEntries(template).find((o) => o.entry.key === key);
  if (!found) throw new Error('missing special district template');
  return (name: string, refused = '') => {
    const out: TemplateOutput = {
      schema_version: 1,
      state,
      template,
      checked_at: checked,
      grounded: {},
    };
    for (const [i, p] of found.entry.powers.entries()) {
      if (p.power === refused) continue;
      out.grounded[found.path + '.powers.' + String(i)] = {
        grounded: true,
        reason: 'grounded',
        checked_at: checked,
        text_sha256: 'a'.repeat(64),
      };
    }
    const unit: ExpandUnit = {
      key: 'census:990003',
      kind: 'special_district',
      name,
      population: null,
      censusActive: true,
      timezone: null,
      unitTypeCode: null,
      functionName: state === 'KS' ? '02 - CEMETERIES' : '24 - LOCAL FIRE PROTECTION',
      schoolLevel: null,
      countyGeoid: null,
      placeGeoid: null,
      ownDistrictKey: 'county_approx:census:990003',
      exactViaKeys: [],
    };
    const { drafts } = unitOffices(unit, template, {
      out,
      state,
      rules: null,
      today: '2026-12-20',
      now: new Date(checked),
      relevanceDefaults: new Map(),
      newestRetrievedOn: null,
      districtKeys: new Set(),
      unionPopulations: new Map(),
    });
    expect(drafts).toHaveLength(1);
    expect(drafts[0]?.office).toMatchObject({
      placeholder: false,
      seats: 5,
      jurisdiction_key: unit.key,
    });
    return drafts[0]?.powers;
  };
}

describe('special district boards with distinct statutory powers', () => {
  it('limits Kansas to permanent fund control and withholds ambiguous joint and city arrangements', async () => {
    const ks = await board('KS', 'cemetery-district-directors');
    expect(ks('Sample Cemetery District')).toEqual([
      {
        power_id: 'public-fund-investment',
        relevance: 1,
        confidence: 'medium',
        checked_at: checked,
        source_url: 'https://www.ksrevisor.gov/statutes/chapters/ch17/017_013_0039.html',
        quote: expect.stringContaining('the loaning of the same'),
      },
    ]);
    for (const name of [
      'City Cemetery District',
      'Sample Joint Cemetery District',
      'Sample Township Cemetery District',
      'Sample Cemetery Association',
      'Sample Union Cemetery District',
      'Sample Cemetery District Association',
    ])
      expect(ks(name)).toEqual([]);
    expect(ks('Sample Cemetery District', 'public-fund-investment')).toEqual([]);
  });
  it('matches the Oregon levy, compensation and surplus investment scopes separately', async () => {
    const or = await board('OR', 'rural-fire-protection-district-directors');
    const name = 'Sample Rural Fire Protection District 2';
    const rows = or(name);
    expect(rows?.map((p) => [p.power_id, p.relevance])).toEqual([
      ['property-tax-levy', 3],
      ['public-employee-bargaining', 2],
      ['public-fund-investment', 1],
    ]);
    expect(rows?.[0]?.quote).toContain('assessed value of all taxable property');
    expect(rows?.[1]?.quote).toContain('fix their compensation');
    expect(rows?.[2]?.quote).toContain('funding length of service awards');
    expect(or(name, 'property-tax-levy')?.map((p) => p.power_id)).toEqual([
      'public-employee-bargaining',
      'public-fund-investment',
    ]);
    expect(or('Sample RFPD')).toEqual([]);
    expect(or('Sample Fire Rescue')).toEqual([]);
  });
});
