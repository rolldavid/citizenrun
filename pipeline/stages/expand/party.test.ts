import { BDistrictSchema, officeSlugBase } from '@citizenrun/shared';
import type { BDistrict } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { groundedOutput, zzTemplate } from '../../__fixtures__/s04/zz-template-output.ts';
import { ZZ_STATE, box, exactGeometry, zzStage1 } from '../../__fixtures__/s04/zz-units.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { ZZ_RULES } from '../../templates/__fixtures__/zz-rules.ts';
import { fallbackRow } from '../shared/geometry-rows.ts';
import { loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import type { OfficeContext } from './offices.ts';
import { partyCommittees } from './party.ts';
import type { PartyCommittees } from './party.ts';

const TODAY = '2026-12-30';
const NOW = new Date('2026-12-30T12:00:00.000Z');

function slduDistrict(state: string, stateFips: string, num: number): BDistrict {
  const code = String(num).padStart(3, '0');
  const key = `tiger:sldu:${stateFips}${code}`;
  return BDistrictSchema.parse({
    source_key: key,
    jurisdiction_key: `state:${state}`,
    name: `State Senate District ${String(num)}`,
    level: 'state',
    geometry_quality: 'exact',
    geom_hash: exactGeometry(key, box(num * 0.01, 0, num * 0.01 + 0.005, 0.01)).geom_hash,
    population: 50_000,
    population_18: 38_000,
    lean: null,
    lean_basis: null,
    field_meta: {},
  });
}

async function runParty(options: {
  readonly state?: string;
  readonly extraDistricts?: readonly BDistrict[];
  readonly edit: (template: StateTemplate) => void;
}): Promise<PartyCommittees> {
  const template = structuredClone(await zzTemplate());
  options.edit(template);
  const out = groundedOutput(template);
  const stage1 = zzStage1();
  const state = options.state ?? ZZ_STATE;
  const districts = [...stage1.districts, ...(options.extraDistricts ?? [])];
  const ctx: OfficeContext = {
    out,
    rules: ZZ_RULES,
    state,
    today: TODAY,
    now: NOW,
    relevanceDefaults: await loadRelevanceDefaults(repoRoot()),
    newestRetrievedOn: null,
    districtKeys: new Set(districts.map((d) => d.source_key)),
    unionPopulations: new Map(),
  };
  return partyCommittees({
    template: out.template,
    ctx,
    districts,
    geometry: new Map(stage1.geometry.map((row) => [row.source_key, row])),
    fallbackRow,
  });
}

function basePartyEntry(t: StateTemplate): OfficeEntry {
  const entry = t.party_committee.offices[0];
  if (entry === undefined) throw new Error('missing fixture party office');
  const cloned = structuredClone(entry);
  delete cloned.per_precinct;
  return cloned;
}

describe('partyCommittees state-level and tiger:sldu expansion', () => {
  it('expands state-scoped party_committee entries on party:<ST>:state:<party> jurisdictions', async () => {
    const result = await runParty({
      edit: (t) => {
        const base = basePartyEntry(t);
        t.party_committee.offices.push(
          {
            ...structuredClone(base),
            key: 'democratic-state-central-committee-member',
            office_type: 'party-committee',
            party_scope: 'state',
            applies_to: {
              name_pattern: 'Democratic Party$',
              population_min: null,
              population_max: null,
            },
            title: '{jurisdiction} State Central Committee Member',
            seats: {
              ...structuredClone(base.seats),
              count: {
                value: 210,
                source_url: 'https://example.test/zz/code',
                quote: 'Fixture text: Democratic state central committee has 210 seats.',
                citation: 'ZZ Code 101',
              },
            },
          },
          {
            ...structuredClone(base),
            key: 'republican-state-central-committee-member',
            office_type: 'party-committee',
            party_scope: 'state',
            applies_to: {
              name_pattern: 'Republican Party$',
              population_min: null,
              population_max: null,
            },
            title: '{jurisdiction} State Central Committee Member',
            seats: {
              ...structuredClone(base.seats),
              count: {
                value: 226,
                source_url: 'https://example.test/zz/code',
                quote: 'Fixture text: Republican state central committee has 226 seats.',
                citation: 'ZZ Code 102',
              },
            },
          },
        );
      },
    });

    const stateJurisdictions = result.jurisdictions
      .filter((j) => j.source_key.startsWith('party:ZZ:state:'))
      .map((j) => [j.source_key, j.kind, j.name]);
    expect(stateJurisdictions).toEqual([
      ['party:ZZ:state:democratic', 'party', 'Fixture State Democratic Party'],
      ['party:ZZ:state:republican', 'party', 'Fixture State Republican Party'],
    ]);

    const stateDrafts = result.drafts.filter((d) =>
      d.office.jurisdiction_key.startsWith('party:ZZ:state:'),
    );
    expect(
      stateDrafts.map((d) => [
        d.office.jurisdiction_key,
        d.office.district_key,
        d.office.office_type_id,
        d.office.title,
        d.office.seats,
        d.ref.county_geoid,
      ]),
    ).toEqual([
      [
        'party:ZZ:state:democratic',
        'tiger:state:99',
        'party-committee',
        'Fixture State Democratic Party State Central Committee Member',
        210,
        null,
      ],
      [
        'party:ZZ:state:republican',
        'tiger:state:99',
        'party-committee',
        'Fixture State Republican Party State Central Committee Member',
        226,
        null,
      ],
    ]);

    // Total state party committee seats = 210 + 226 = 436, and none bleed into county jurisdictions.
    const totalSeats = stateDrafts.reduce((sum, d) => sum + d.office.seats, 0);
    expect(totalSeats).toBe(436);
    expect(
      result.drafts
        .filter((d) => !d.office.jurisdiction_key.startsWith('party:ZZ:state:'))
        .every((d) => d.office.office_type_id !== 'party-committee'),
    ).toBe(true);
  });

  it('expands sldu-scoped state-committee-member entries across every tiger:sldu district and party', async () => {
    const slduDistricts = Array.from({ length: 40 }, (_, idx) =>
      slduDistrict(ZZ_STATE, '99', idx + 1),
    );
    const result = await runParty({
      extraDistricts: slduDistricts,
      edit: (t) => {
        const base = basePartyEntry(t);
        t.party_committee.offices.push({
          ...structuredClone(base),
          key: 'state-committee-member',
          office_type: 'party-committee',
          party_scope: 'sldu',
          applies_to: null,
          title: '{jurisdiction} State Committee Member',
          seats: {
            ...structuredClone(base.seats),
            count: {
              value: 2,
              source_url: 'https://example.test/zz/code',
              quote: 'Fixture text: two state committee members per senate district.',
              citation: 'ZZ Code 201',
            },
          },
        });
      },
    });

    const slduDrafts = result.drafts.filter((d) => d.office.district_key.startsWith('tiger:sldu:'));
    // 40 Senate districts × 2 parties = 80 offices; 2 seats each = 160 seats.
    expect(slduDrafts).toHaveLength(80);
    expect(slduDrafts.reduce((sum, d) => sum + d.office.seats, 0)).toBe(160);
    expect(slduDrafts[0]).toMatchObject({
      office: {
        jurisdiction_key: 'party:ZZ:state:democratic',
        district_key: 'tiger:sldu:99001',
        office_type_id: 'party-committee',
        title: 'Fixture State Democratic Party State Committee Member, State Senate District 1',
        seats: 2,
      },
      ref: {
        party: 'democratic',
        county_geoid: null,
      },
    });

    // Every generated office has a unique identity, title, and slug base.
    expect(new Set(slduDrafts.map((d) => d.identity)).size).toBe(80);
    expect(new Set(slduDrafts.map((d) => d.office.title)).size).toBe(80);
    expect(
      new Set(slduDrafts.map((d) => officeSlugBase(ZZ_STATE, d.jurisdictionName, d.office.title)))
        .size,
    ).toBe(80);
  });

  it('omits state party jurisdictions when an sldu-scoped entry has no tiger:sldu districts in scope', async () => {
    const result = await runParty({
      extraDistricts: [],
      edit: (t) => {
        const base = basePartyEntry(t);
        t.party_committee.offices.push({
          ...structuredClone(base),
          key: 'state-committee-member',
          office_type: 'party-committee',
          party_scope: 'sldu',
          applies_to: null,
          title: '{jurisdiction} State Committee Member',
        });
      },
    });

    expect(result.jurisdictions.some((j) => j.source_key.startsWith('party:ZZ:state:'))).toBe(
      false,
    );
    expect(result.drafts.some((d) => d.office.office_type_id === 'party-committee')).toBe(false);
  });
});
