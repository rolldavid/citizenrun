import { join } from 'node:path';
import { paRules } from '@citizenrun/rules/states/pa';
import { BDistrictSchema, officeSlugBase } from '@citizenrun/shared';
import type { BDistrict } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { groundedOutput, zzTemplate } from '../../__fixtures__/s04/zz-template-output.ts';
import { ZZ_STATE, box, exactGeometry, zzStage1 } from '../../__fixtures__/s04/zz-units.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import { ZZ_RULES } from '../../templates/__fixtures__/zz-rules.ts';
import { parseYaml } from '../../lib/yaml.ts';
import { fallbackRow, unionRow } from '../shared/geometry-rows.ts';
import { loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { expandState } from './expand-state.ts';
import type { OfficeContext } from './offices.ts';
import { partyCommittees } from './party.ts';
import type { PartyCommittees, PartyDraft, PrecinctInput } from './party.ts';
import {
  ELECTION_BOARD_OFFICE_TYPE,
  countyPrecinctsForUnit,
  countyVtds,
  precinctTargets,
  precinctTitle,
  seatsFromRule,
  vtdCounty,
  vtdName20,
} from './precincts.ts';
import type { ExpandUnit } from './units.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');

/** An invented voting district of ZZ: GEOID20 is the county GEOID and a six-character code. */
function vtd(county: string, code: string, name20: string, at: number): BDistrict {
  const key = `tiger:vtd:${county}${code}`;
  return BDistrictSchema.parse({
    source_key: key,
    jurisdiction_key: `state:${ZZ_STATE}`,
    name: `Precinct ${name20} (2020 map)`,
    level: 'special',
    geometry_quality: 'exact',
    geom_hash: exactGeometry(key, box(at, 0, at + 0.01, 0.01)).geom_hash,
    population: 100,
    population_18: 80,
    lean: null,
    lean_basis: null,
    field_meta: {},
  });
}

// Two actual voting districts in Fixture County, one in Fixture Second County with the same NAME20
// as the first county's, and Fixture Third County with a pseudo voting district (not all actual).
const VTDS: readonly BDistrict[] = [
  vtd('99001', '000002', 'North 2', 0.02),
  vtd('99001', '000001', '1', 0.01),
  vtd('99003', '000001', '1', 0.03),
  vtd('99005', '000001', 'East', 0.05),
];

const ALL_ACTUAL: PrecinctInput = {
  districts: VTDS,
  allActualCounties: new Set(['99001', '99003']),
};

async function run(
  opts: {
    readonly edit?: (t: StateTemplate) => void;
    readonly vtd?: PrecinctInput | null;
    readonly rollout?: boolean;
  } = {},
): Promise<PartyCommittees> {
  const template = structuredClone(await zzTemplate());
  opts.edit?.(template);
  const out = groundedOutput(template);
  const stage1 = zzStage1();
  const ctx: OfficeContext = {
    out,
    rules: ZZ_RULES,
    state: ZZ_STATE,
    today: TODAY,
    now: NOW,
    relevanceDefaults: await loadRelevanceDefaults(repoRoot()),
    newestRetrievedOn: null,
    districtKeys: new Set(stage1.districts.map((d) => d.source_key)),
    unionPopulations: new Map(),
  };
  return partyCommittees({
    template: out.template,
    ctx,
    districts: stage1.districts,
    geometry: new Map(stage1.geometry.map((row) => [row.source_key, row])),
    fallbackRow,
    vtd: opts.vtd,
    rollout: opts.rollout,
  });
}

function precinctEntry(t: StateTemplate): OfficeEntry {
  const entry = t.party_committee.offices[0];
  if (entry === undefined) {
    throw new Error('the fixture template has a precinct committee entry');
  }
  return entry;
}

/** Adds a county `party-committee` entry beside the fixture's precinct entry. */
function withCountyCommittee(t: StateTemplate): void {
  const entry = precinctEntry(t);
  t.party_committee.offices.push({
    ...structuredClone(entry),
    key: 'county-chair',
    office_type: 'party-committee',
    title: '{jurisdiction} County Chair',
  });
}

function rows(drafts: readonly PartyDraft[]) {
  return drafts.map((d) => [d.office.jurisdiction_key, d.office.district_key, d.office.title]);
}

describe('precinct helpers', () => {
  it('reads the county and NAME20 of a voting district', () => {
    expect(vtdCounty('tiger:vtd:99001000001')).toBe('99001');
    expect(vtdCounty('tiger:county:99001')).toBeNull();
    expect(vtdName20('Precinct North 2 (2020 map)')).toBe('North 2');
    expect(vtdName20('Precinct Precinct 7 (2020 map)')).toBe('Precinct 7');
    expect(precinctTitle('Fixture County Democratic Party Precinct Chair', 'North 2')).toBe(
      'Fixture County Democratic Party Precinct Chair, Precinct North 2',
    );
  });

  it("takes one county's voting districts in key order", () => {
    expect(countyVtds(ZZ_STATE, '99001', VTDS).map((d) => d.source_key)).toEqual([
      'tiger:vtd:99001000001',
      'tiger:vtd:99001000002',
    ]);
    expect(countyVtds('YY', '99001', VTDS)).toEqual([]);
  });

  it('makes one target per voting district on the county party jurisdiction', () => {
    const meta = {
      source_url: 'https://example.test/zz/code',
      quote: 'Fixture text.',
      confidence: 'medium' as const,
      checked_at: '2026-11-15T00:00:00.000Z',
    };
    const targets = precinctTargets({
      state: ZZ_STATE,
      county: '99001',
      party: 'democratic',
      vtdDistricts: VTDS,
      jurisdictionKey: 'party:ZZ:99001:democratic',
      jurisdictionName: 'Fixture County Democratic Party',
      selection: 'primary_ballot',
      meta,
    });
    expect(targets).toEqual([
      expect.objectContaining({
        jurisdictionKey: 'party:ZZ:99001:democratic',
        jurisdictionKind: 'party',
        ownDistrictKey: 'tiger:vtd:99001000001',
        exactViaKeys: ['tiger:vtd:99001000001'],
        countyGeoid: '99001',
        party: { key: 'democratic', selection: 'primary_ballot', meta },
      }),
      expect.objectContaining({ ownDistrictKey: 'tiger:vtd:99001000002' }),
    ]);
  });

  it('reads a seat count only where the rule states one whole number', () => {
    expect(seatsFromRule('two members')).toBe(2);
    expect(seatsFromRule('one per precinct per party')).toBe(1);
    expect(seatsFromRule('3 members in each precinct')).toBe(3);
    expect(seatsFromRule('one precinct committeeman and one precinct committeewoman')).toBeNull();
    expect(seatsFromRule('one or more seats per precinct')).toBeNull();
    expect(seatsFromRule('at least two members in each election district per party')).toBeNull();
    expect(seatsFromRule('the members each party elects in each election district')).toBeNull();
    expect(
      seatsFromRule("the Democratic Party's in 2026 and the Republican Party's in 2028"),
    ).toBeNull();
    expect(seatsFromRule('twofold')).toBeNull();
  });
});

describe('partyCommittees with voting districts', () => {
  it('one office per precinct and party', async () => {
    const got = await run({ vtd: ALL_ACTUAL, rollout: true });
    const precincts = got.drafts.filter((d) => d.office.jurisdiction_key.includes(':99001:'));
    expect(rows(precincts)).toEqual([
      [
        'party:ZZ:99001:democratic',
        'tiger:vtd:99001000001',
        'Fixture County Democratic Party Precinct Committee Member, Precinct 1',
      ],
      [
        'party:ZZ:99001:democratic',
        'tiger:vtd:99001000002',
        'Fixture County Democratic Party Precinct Committee Member, Precinct North 2',
      ],
      [
        'party:ZZ:99001:republican',
        'tiger:vtd:99001000001',
        'Fixture County Republican Party Precinct Committee Member, Precinct 1',
      ],
      [
        'party:ZZ:99001:republican',
        'tiger:vtd:99001000002',
        'Fixture County Republican Party Precinct Committee Member, Precinct North 2',
      ],
    ]);
    for (const d of precincts) {
      expect(d.ramp).toBe('precinct');
      expect(d.identity).toBe(
        `${d.office.jurisdiction_key}|precinct-committee|${d.office.district_key}`,
      );
      expect(d.office.office_type_id).toBe('party-precinct-committee');
      expect(d.office.party_selection).toBe('primary_ballot');
      expect(d.office.field_meta['party_selection']).toMatchObject({
        source_url: 'https://example.test/zz/code',
        rule_citation: 'ZZ Fixture Code 24',
        confidence: 'medium',
      });
      expect(d.ref).toMatchObject({
        district_key: d.office.district_key,
        county_geoid: '99001',
        jurisdiction_kind: 'party',
        party_selection: 'primary_ballot',
        schedule: 'zz_state_primary',
        track_set: 'zz_party',
      });
      expect(d.ref.party).toBe(d.office.jurisdiction_key.split(':')[3]);
      // The entry's own cited count stands: one seat, its proof the count's.
      expect(d.office.seats).toBe(1);
      expect(d.office.field_meta['seats']).toMatchObject({
        confidence: 'medium',
        quote: 'Fixture text: each party elects one precinct committee member in each precinct.',
      });
      expect(d.ref.template_seats).toBe(1);
    }
    // The stand-ins the precinct offices replace, marked for the ramp and kept out of the drafts.
    expect(rows(got.standIns)).toEqual([
      [
        'party:ZZ:99001:democratic',
        'county_approx:party:ZZ:99001:democratic',
        'Fixture County Democratic Party Precinct Committee Member',
      ],
      [
        'party:ZZ:99001:republican',
        'county_approx:party:ZZ:99001:republican',
        'Fixture County Republican Party Precinct Committee Member',
      ],
      [
        'party:ZZ:99003:democratic',
        'county_approx:party:ZZ:99003:democratic',
        'Fixture Second County Democratic Party Precinct Committee Member',
      ],
      [
        'party:ZZ:99003:republican',
        'county_approx:party:ZZ:99003:republican',
        'Fixture Second County Republican Party Precinct Committee Member',
      ],
    ]);
    expect(got.standIns.every((d) => d.ramp === 'county')).toBe(true);
    expect(
      got.drafts.some((d) => d.office.district_key.startsWith('county_approx:party:ZZ:99001:')),
    ).toBe(false);
  });

  it('a county with a pseudo district keeps its stand-in', async () => {
    const got = await run({ vtd: ALL_ACTUAL, rollout: true });
    const third = got.drafts.filter((d) => d.office.jurisdiction_key.includes(':99005:'));
    expect(rows(third)).toEqual([
      [
        'party:ZZ:99005:democratic',
        'county_approx:party:ZZ:99005:democratic',
        'Fixture Third County Democratic Party Precinct Committee Member',
      ],
      [
        'party:ZZ:99005:republican',
        'county_approx:party:ZZ:99005:republican',
        'Fixture Third County Republican Party Precinct Committee Member',
      ],
    ]);
    expect(third.every((d) => d.ramp === undefined)).toBe(true);
    expect(got.drafts.some((d) => d.office.district_key === 'tiger:vtd:99005000001')).toBe(false);
    // The county's jurisdictions and stand-in districts are made in every county either way.
    expect(got.districts.map((d) => d.source_key)).toContain(
      'county_approx:party:ZZ:99001:democratic',
    );
    expect(got.jurisdictions).toHaveLength(6);
  });

  it('a county listed all actual with no voting district keeps its stand-in', async () => {
    const got = await run({
      vtd: {
        districts: VTDS.filter((d) => vtdCounty(d.source_key) !== '99003'),
        allActualCounties: new Set(['99001', '99003']),
      },
      rollout: true,
    });
    expect(got.drafts.filter((d) => d.ramp === 'precinct')).toHaveLength(4);
    expect(got.standIns).toHaveLength(2);
    expect(
      got.drafts.some((d) => d.office.district_key === 'county_approx:party:ZZ:99003:democratic'),
    ).toBe(true);
  });

  describe('seats from the cited rule', () => {
    const ruleAndNoCount = (rule: string) => (t: StateTemplate) => {
      precinctEntry(t).seats.count = null;
      t.party_committee.seats_rule.value = rule;
    };

    it('a rule with no single count gives one seat at low with its quote', async () => {
      const got = await run({
        vtd: ALL_ACTUAL,
        rollout: true,
        edit: ruleAndNoCount('one precinct committeeman and one precinct committeewoman'),
      });
      const precincts = got.drafts.filter((d) => d.ramp === 'precinct');
      expect(precincts).toHaveLength(6);
      for (const d of precincts) {
        expect(d.office.seats).toBe(1);
        expect(d.ref.seats).toBe(1);
        expect(d.ref.template_seats).toBeNull();
        expect(d.office.field_meta['seats']).toEqual({
          source_url: 'https://example.test/zz/code',
          quote: 'Fixture text: each party elects one precinct committee member in each precinct.',
          confidence: 'low',
          checked_at: '2026-11-15T00:00:00.000Z',
          rule_citation: 'ZZ Fixture Code 24',
        });
      }
      // The stand-ins keep the county form: no count, no seats proof.
      for (const d of got.standIns) {
        expect(d.office.seats).toBe(1);
        expect(d.office.field_meta['seats']).toBeUndefined();
      }
    });

    it('a rule stating two members gives two seats at the rule proof', async () => {
      const got = await run({
        vtd: ALL_ACTUAL,
        rollout: true,
        edit: ruleAndNoCount('two members'),
      });
      const precincts = got.drafts.filter((d) => d.ramp === 'precinct');
      expect(precincts).toHaveLength(6);
      for (const d of precincts) {
        expect(d.office.seats).toBe(2);
        expect(d.ref.seats).toBe(2);
        expect(d.ref.template_seats).toBe(2);
        expect(d.office.field_meta['seats']).toMatchObject({
          confidence: 'medium',
          rule_citation: 'ZZ Fixture Code 24',
        });
      }
    });
  });

  it('titles are unique within a state', async () => {
    const got = await run({ vtd: ALL_ACTUAL, rollout: true });
    const precincts = got.drafts.filter((d) => d.ramp === 'precinct');
    // "1" is the NAME20 of a voting district in two counties.
    const ones = precincts.filter((d) => d.office.title.endsWith(', Precinct 1'));
    expect(ones).toHaveLength(4);
    const titles = got.drafts.map((d) => d.office.title);
    expect(new Set(titles).size).toBe(titles.length);
    const bases = got.drafts.map((d) =>
      officeSlugBase(ZZ_STATE, d.jurisdictionName, d.office.title),
    );
    expect(new Set(bases).size).toBe(bases.length);
    const identities = got.drafts.map((d) => d.identity);
    expect(new Set(identities).size).toBe(identities.length);
  });

  it('the county committee office stays', async () => {
    const county = await run({ edit: withCountyCommittee });
    const got = await run({ edit: withCountyCommittee, vtd: ALL_ACTUAL, rollout: true });
    const committee = (r: PartyCommittees) =>
      r.drafts.filter((d) => d.office.office_type_id === 'party-committee');
    expect(committee(county)).toHaveLength(6);
    expect(committee(got)).toEqual(committee(county));
    expect(committee(got).every((d) => d.ramp === undefined)).toBe(true);
    expect(got.standIns.every((d) => d.office.office_type_id === 'party-precinct-committee')).toBe(
      true,
    );
  });

  it('only an entry marked per precinct is made per voting district', async () => {
    // A convention delegate typed as a precinct committee seat but elected by county, as South
    // Dakota's state convention delegates are: no per_precinct, so one office per county and party.
    const withDelegate = (t: StateTemplate) => {
      const entry = structuredClone(precinctEntry(t));
      delete entry.per_precinct;
      t.party_committee.offices.push({
        ...entry,
        key: 'state-convention-delegate',
        title: '{jurisdiction} Delegate to the State Convention',
      });
    };
    const delegates = (r: PartyCommittees) =>
      r.drafts.filter((d) => d.office.title.includes('Delegate'));
    const county = await run({ edit: withDelegate });
    const got = await run({ edit: withDelegate, vtd: ALL_ACTUAL, rollout: true });
    expect(delegates(county)).toHaveLength(6);
    expect(delegates(got)).toEqual(delegates(county));
    expect(delegates(got).every((d) => d.office.district_key.startsWith('county_approx:'))).toBe(
      true,
    );
    expect(got.standIns.some((d) => d.office.title.includes('Delegate'))).toBe(false);
    // The marked entry still makes its precinct offices: two counties' three voting districts, by party.
    expect(got.drafts.filter((d) => d.ramp === 'precinct')).toHaveLength(6);
    // A name pattern keeps a county electing by ward or township on its county office, as Ohio's
    // Franklin County: Fixture County stays one office per party, Fixture Second County is by precinct.
    const notFixtureCounty = (t: StateTemplate) => {
      precinctEntry(t).per_precinct = { name_pattern: '^(?!Fixture County )' };
    };
    const narrowed = await run({ edit: notFixtureCounty, vtd: ALL_ACTUAL, rollout: true });
    expect(
      narrowed.drafts.filter((d) => d.ramp === 'precinct').map((d) => d.office.district_key),
    ).toEqual(['tiger:vtd:99003000001', 'tiger:vtd:99003000001']);
    expect(
      narrowed.drafts
        .filter((d) => d.office.jurisdiction_key.includes(':99001:'))
        .map((d) => [d.office.district_key, d.ramp]),
    ).toEqual([
      ['county_approx:party:ZZ:99001:democratic', undefined],
      ['county_approx:party:ZZ:99001:republican', undefined],
    ]);
    // With no entry marked, a rollout county is its county form.
    const unmarked = (t: StateTemplate) => {
      delete precinctEntry(t).per_precinct;
    };
    expect(await run({ edit: unmarked, vtd: ALL_ACTUAL, rollout: true })).toEqual(
      await run({ edit: unmarked }),
    );
  });

  it('no rollout, no change', async () => {
    const county = await run();
    expect(county.standIns).toEqual([]);
    expect(county.drafts.some((d) => d.ramp !== undefined)).toBe(false);
    expect(await run({ vtd: ALL_ACTUAL, rollout: false })).toEqual(county);
    expect(await run({ vtd: null, rollout: true })).toEqual(county);
    // A rollout county's two forms together are the county form plus its precinct offices.
    const both = await run({ vtd: ALL_ACTUAL, rollout: true });
    const strip = (d: PartyDraft) => {
      const copy: PartyDraft = { ...d };
      delete (copy as { ramp?: unknown }).ramp;
      return copy;
    };
    const countyForm = [...both.drafts.filter((d) => d.ramp !== 'precinct'), ...both.standIns]
      .map(strip)
      .sort((a, b) => a.identity.localeCompare(b.identity));
    expect(countyForm).toEqual(
      [...county.drafts].sort((a, b) => a.identity.localeCompare(b.identity)),
    );
    expect(both.jurisdictions).toEqual(county.jurisdictions);
    expect(both.districts).toEqual(county.districts);
    expect(both.geometry).toEqual(county.geometry);
  });

  it('a state electing precinct seats otherwise than on the primary ballot, or by ward, is unchanged', async () => {
    const caucus = (t: StateTemplate) => {
      t.party_committee.selection.value = 'caucus';
    };
    const ward = (t: StateTemplate) => {
      t.party_committee.unit = 'ward';
    };
    expect(await run({ edit: caucus, vtd: ALL_ACTUAL, rollout: true })).toEqual(
      await run({ edit: caucus }),
    );
    expect(await run({ edit: ward, vtd: ALL_ACTUAL, rollout: true })).toEqual(
      await run({ edit: ward }),
    );
  });

  it('marks whole-county party committee stand-in offices as seat_count_known false while keeping single-precinct offices at 1 known seat', async () => {
    // Without rollout, the party-precinct-committee office stays as one office for the whole county.
    const wholeCounty = await run();
    const countyPrecinctEntries = wholeCounty.drafts.filter(
      (d) => d.office.office_type_id === 'party-precinct-committee',
    );
    expect(countyPrecinctEntries.length).toBeGreaterThan(0);
    for (const draft of countyPrecinctEntries) {
      expect(draft.office.seats).toBe(1);
      expect(draft.office.seats_known).toBe(false);
      expect(draft.office.seat_count_known).toBe(false);
      expect(draft.ref.seat_count_known).toBe(false);
      expect(draft.seatsUpNext).toBe('none');
    }

    // With rollout, per-precinct offices keep seats: 1 and known seat counts; stand-ins remain unknown.
    const rolled = await run({ vtd: ALL_ACTUAL, rollout: true });
    const singlePrecincts = rolled.drafts.filter((d) => d.ramp === 'precinct');
    expect(singlePrecincts.length).toBeGreaterThan(0);
    for (const draft of singlePrecincts) {
      expect(draft.office.seats).toBe(1);
      expect(draft.office.seats_known).toBeUndefined();
      expect(draft.office.seat_count_known).toBeUndefined();
      expect(draft.ref.seat_count_known).toBeUndefined();
    }
    expect(rolled.standIns.length).toBeGreaterThan(0);
    for (const standIn of rolled.standIns) {
      expect(standIn.office.seats_known).toBe(false);
      expect(standIn.office.seat_count_known).toBe(false);
      expect(standIn.ref.seat_count_known).toBe(false);
    }

    // A non-precinct county party office (e.g. party-committee county chair) stays known at 1 seat.
    const withChair = await run({
      edit: (t) => {
        const base = precinctEntry(t);
        t.party_committee.offices.push({
          ...structuredClone(base),
          key: 'county-chair',
          office_type: 'party-committee',
          title: '{jurisdiction} Chair',
          per_precinct: undefined,
        });
      },
    });
    const chairs = withChair.drafts.filter((d) => d.office.office_type_id === 'party-committee');
    expect(chairs.length).toBeGreaterThan(0);
    for (const chair of chairs) {
      expect(chair.office.seats).toBe(1);
      expect(chair.office.seats_known).toBeUndefined();
      expect(chair.office.seat_count_known).toBeUndefined();
      expect(chair.ref.seat_count_known).toBeUndefined();
    }
  });
});

describe('Pennsylvania election-board precinct offices', () => {
  it('prefers current PA state precinct districts over legacy 2020 VTDs without duplicating precincts', () => {
    const legacy = BDistrictSchema.parse({
      source_key: 'tiger:vtd:42101000101',
      jurisdiction_key: 'state:PA',
      name: 'Precinct PHILADELPHIA WARD 01 PRECINCT 01 (2020 map)',
      level: 'special',
      geometry_quality: 'exact',
      geom_hash: exactGeometry('tiger:vtd:42101000101', box(0.01, 0, 0.02, 0.01)).geom_hash,
      population: null,
      population_18: null,
      lean: null,
      lean_basis: null,
      field_meta: {},
    });
    const current = BDistrictSchema.parse({
      source_key: 'precinct:PA:42101:000101',
      jurisdiction_key: 'state:PA',
      name: 'Precinct PHILADELPHIA W 1 P 1 (2026 map)',
      level: 'special',
      geometry_quality: 'exact',
      geom_hash: legacy.geom_hash,
      population: null,
      population_18: null,
      lean: null,
      lean_basis: null,
      field_meta: {},
    });
    expect(
      countyPrecinctsForUnit('PA', '42101', [legacy, current]).map((d) => d.source_key),
    ).toEqual(['precinct:PA:42101:000101']);
    expect(countyPrecinctsForUnit('PA', '42101', [legacy]).map((d) => d.source_key)).toEqual([
      'tiger:vtd:42101000101',
    ]);
  });

  it('expands exact Judge (1 seat) and Inspector (2 seats) offices across Allegheny, York, and Philadelphia without duplicating party committees', async () => {
    const raw = await readTemplateFile(join(repoRoot(), 'data', 'templates', 'pa'));
    const parsed = StateTemplateSchema.parse(parseYaml(raw, 'data/templates/pa'));
    const out = groundedOutput(parsed);
    const relevanceDefaults = await loadRelevanceDefaults(repoRoot());

    const makeGeom = (key: string, offset: number) =>
      exactGeometry(key, box(offset, 0, offset + 0.01, 0.01));
    const countyDistricts: BDistrict[] = [
      ['tiger:state:42', 'state:PA', 'Pennsylvania', 'state', 0],
      ['tiger:county:42003', 'state:PA', 'Allegheny County', 'county', 1],
      ['tiger:county:42101', 'state:PA', 'Philadelphia County', 'county', 2],
      ['tiger:county:42133', 'state:PA', 'York County', 'county', 3],
      ['tiger:place:4260000', 'census:133602', 'Philadelphia city', 'local', 4],
    ].map(([key, jKey, name, level, idx]) =>
      BDistrictSchema.parse({
        source_key: key as string,
        jurisdiction_key: jKey as string,
        name: name as string,
        level: level as 'state' | 'county' | 'local',
        geometry_quality: 'exact',
        geom_hash: makeGeom(key as string, idx as number).geom_hash,
        population: 1000,
        population_18: 800,
        lean: null,
        lean_basis: null,
        field_meta: {},
      }),
    );

    // 2020 VTDs for party-precinct-committee alongside current PA state precincts for election boards.
    const legacyVtds: BDistrict[] = [
      ['tiger:vtd:4200300F750', 'Precinct SWISSVALE DISTRICT 02 (2020 map)', 10],
      ['tiger:vtd:42101000101', 'Precinct PHILADELPHIA WARD 01 PRECINCT 01 (2020 map)', 11],
    ].map(([key, name, idx]) =>
      BDistrictSchema.parse({
        source_key: key as string,
        jurisdiction_key: 'state:PA',
        name: name as string,
        level: 'special',
        geometry_quality: 'exact',
        geom_hash: makeGeom(key as string, idx as number).geom_hash,
        population: null,
        population_18: null,
        lean: null,
        lean_basis: null,
        field_meta: {},
      }),
    );

    const paStatePrecincts: BDistrict[] = [
      ['precinct:PA:42003:00F750', 'Precinct SWISSVALE D 2 (2026 map)', 'exact', 20],
      ['precinct:PA:42003:00A000', 'Precinct PITTSBURGH W 15 D 9 (2026 map)', 'exact', 21],
      ['precinct:PA:42101:000101', 'Precinct PHILADELPHIA W 1 P 1 (2026 map)', 'exact', 22],
      ['precinct:PA:42101:p1150', 'Precinct PHILADELPHIA W 5 P 30 (2026 map)', 'county_approx', 2],
      ['precinct:PA:42133:001413', 'Precinct YORK W 4 P 1 (2026 map)', 'exact', 23],
    ].map(([key, name, quality, idx]) =>
      BDistrictSchema.parse({
        source_key: key as string,
        jurisdiction_key: 'state:PA',
        name: name as string,
        level: 'special',
        geometry_quality: quality as 'exact' | 'county_approx',
        geom_hash: makeGeom(
          quality === 'exact' ? (key as string) : 'tiger:county:42101',
          idx as number,
        ).geom_hash,
        population: null,
        population_18: null,
        lean: null,
        lean_basis: null,
        field_meta: {},
      }),
    );

    const allPaCountyGeoms = Array.from({ length: 67 }, (_, i) => {
      const key = `tiger:county:42${String(2 * i + 1).padStart(3, '0')}`;
      return [key, makeGeom(key, i + 1)] as const;
    });
    const geometry = new Map([
      ...allPaCountyGeoms,
      ...[...countyDistricts, ...legacyVtds].map(
        (d, i) => [d.source_key, makeGeom(d.source_key, i)] as const,
      ),
    ]);
    const units: readonly ExpandUnit[] = [
      {
        key: 'census:173712',
        kind: 'county',
        name: 'Allegheny County',
        ownDistrictKey: 'tiger:county:42003',
        exactViaKeys: ['tiger:county:42003'],
        unitTypeCode: 1,
        schoolLevel: null,
        functionName: null,
        placeGeoid: null,
        countyGeoid: '42003',
        timezone: 'America/New_York',
        population: 1200000,
        censusActive: true,
      },
      {
        key: 'census:133602',
        kind: 'city',
        name: 'Philadelphia city',
        ownDistrictKey: 'tiger:place:4260000',
        exactViaKeys: ['tiger:place:4260000'],
        unitTypeCode: 2,
        schoolLevel: null,
        functionName: null,
        placeGeoid: '4260000',
        countyGeoid: '42101',
        timezone: 'America/New_York',
        population: 1573916,
        censusActive: true,
      },
      {
        key: 'census:173775',
        kind: 'county',
        name: 'York County',
        ownDistrictKey: 'tiger:county:42133',
        exactViaKeys: ['tiger:county:42133'],
        unitTypeCode: 1,
        schoolLevel: null,
        functionName: null,
        placeGeoid: null,
        countyGeoid: '42133',
        timezone: 'America/New_York',
        population: 460000,
        censusActive: true,
      },
    ];

    const expanded = await expandState({
      template: out,
      units,
      rules: paRules,
      today: '2026-12-07',
      now: new Date('2026-12-07T12:00:00.000Z'),
      state: 'PA',
      stateFips: '42',
      stateName: 'Pennsylvania',
      districts: [...countyDistricts, ...legacyVtds],
      geometry,
      knownRefs: [],
      relevanceDefaults,
      newestRetrievedOn: null,
      assignSlugs: (reqs) => {
        const used = new Map<string, number>();
        const map = new Map<string, string>();
        for (const r of reqs) {
          const n = (used.get(r.base) ?? 0) + 1;
          used.set(r.base, n);
          map.set(r.identity, n === 1 ? r.base : `${r.base}-${String(n)}`);
        }
        return map;
      },
      geometryFns: { fallbackRow, unionRow },
      vtd: {
        districts: legacyVtds,
        allActualCounties: new Set(['42003', '42101']),
      },
      unitPrecincts: paStatePrecincts,
      rollout: true,
    });

    const boardOffices = expanded.offices.filter(
      (o) => o.office_type_id === ELECTION_BOARD_OFFICE_TYPE,
    );
    // 5 precincts across Allegheny (2), Philadelphia (2), York (1) x 2 offices = 10 offices, 15 seats.
    expect(boardOffices).toHaveLength(10);
    expect(boardOffices.reduce((sum, o) => sum + o.seats, 0)).toBe(15);

    const judges = boardOffices.filter((o) => o.title.includes('Judge of Elections'));
    const inspectors = boardOffices.filter((o) => o.title.includes('Inspector of Elections'));
    expect(judges).toHaveLength(5);
    expect(inspectors).toHaveLength(5);
    expect(judges.every((o) => o.seats === 1 && o.term_years === 4 && !o.placeholder)).toBe(true);
    expect(inspectors.every((o) => o.seats === 2 && o.term_years === 4 && !o.placeholder)).toBe(
      true,
    );

    // Zero duplicate (jurisdiction, district, title) offices across Philadelphia & Allegheny.
    const uniqueBoardKeys = new Set(
      boardOffices.map((o) => `${o.jurisdiction_key}|${o.district_key}|${o.title}`),
    );
    expect(uniqueBoardKeys.size).toBe(10);

    // Every election-board office ref carries `ramp: 'precinct'` and `pa_county_election_board`.
    const boardRefs = expanded.officeRefs.filter(
      (r) => r.office_type_id === ELECTION_BOARD_OFFICE_TYPE,
    );
    expect(boardRefs).toHaveLength(10);
    expect(boardRefs.every((r) => r.ramp === 'precinct')).toBe(true);
    expect(boardRefs.every((r) => r.track_set === 'pa_county_election_board')).toBe(true);

    // 2025/2029 municipal cycle elections generated cleanly (Nov 4, 2025 + May 15 & Nov 6, 2029).
    const yorkJudge = judges.find((o) => o.district_key === 'precinct:PA:42133:001413');
    expect(yorkJudge).toBeDefined();
    const yorkElections = expanded.elections
      .filter((e) => e.office_key === yorkJudge?.slug)
      .map((e) => `${e.election_date} ${e.kind}${e.party ? ` ${e.party}` : ''}`);
    expect(yorkElections).toEqual([
      '2025-11-04 general',
      '2029-05-15 primary democratic',
      '2029-05-15 primary republican',
      '2029-11-06 general',
    ]);

    // Party precinct committees on 2020 VTDs coexist cleanly with zero collision!
    const partyPrecinctOffices = expanded.offices.filter(
      (o) =>
        o.office_type_id === 'party-precinct-committee' && o.district_key.startsWith('tiger:vtd:'),
    );
    expect(partyPrecinctOffices).toHaveLength(4);
  });
});
