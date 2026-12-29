import { BDistrictSchema, BOfficeSchema } from '@citizenrun/shared';
import type { BDistrict } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { ZZ_BLOCKS } from '../../__fixtures__/s04/zz-blocks.ts';
import { ZZ_KNOWN_REFS } from '../../__fixtures__/s04/zz-known-refs.ts';
import { groundedOutput, zzTemplate } from '../../__fixtures__/s04/zz-template-output.ts';
import {
  ZZ_FIPS,
  ZZ_PL_URL,
  ZZ_STAGE1_CHECKED,
  ZZ_STATE,
  ZZ_STATE_NAME,
  box,
  exactGeometry,
  zzListingMap,
  zzStage1,
  zzWard2,
} from '../../__fixtures__/s04/zz-units.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { ZZ_RULES } from '../../templates/__fixtures__/zz-rules.ts';
import { recomputeSeatsUpNext, registrySlugAssigner } from '../s04-expand.ts';
import { GeometryInputMissing } from '../shared/geometry-rows.ts';
import { fallbackRow, unionRow } from '../shared/geometry-rows.ts';
import { loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { applyVerifiedBoardSizes, verifiedBoardSizesForState } from './board-sizes.ts';
import { buildElections } from './elections.ts';
import { expandState, precinctInputOf } from './expand-state.ts';
import type { ExpandInput, ExpandOutput } from './expand-state.ts';
import { countyBlockSums } from './population.ts';
import type { BlockSumInput } from './population.ts';
import { unitsFor } from './units.ts';
import type { ExpandUnit } from './units.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');

const BLOCK_SUMS: BlockSumInput = {
  byCounty: countyBlockSums(ZZ_BLOCKS, new Set(['99001', '99003', '99007'])),
  proof: { source_url: ZZ_PL_URL, checked_at: ZZ_STAGE1_CHECKED },
};

function zzUnits(stage1 = zzStage1()): readonly ExpandUnit[] {
  return unitsFor(
    ZZ_STATE,
    stage1.jurisdictions,
    stage1.districts,
    stage1.fallbacks,
    zzListingMap(stage1.listing),
  );
}

async function input(
  overrides: Partial<ExpandInput> & { readonly templateEdit?: (t: StateTemplate) => void } = {},
): Promise<ExpandInput> {
  const stage1 = zzStage1();
  const template = structuredClone(await zzTemplate());
  overrides.templateEdit?.(template);
  const rest: Partial<ExpandInput> = { ...overrides };
  delete (rest as { templateEdit?: unknown }).templateEdit;
  return {
    template: groundedOutput(template),
    units: zzUnits(stage1),
    rules: ZZ_RULES,
    today: TODAY,
    now: NOW,
    state: ZZ_STATE,
    stateFips: ZZ_FIPS,
    stateName: ZZ_STATE_NAME,
    districts: stage1.districts,
    geometry: new Map(stage1.geometry.map((row) => [row.source_key, row])),
    knownRefs: ZZ_KNOWN_REFS,
    relevanceDefaults: await loadRelevanceDefaults(repoRoot()),
    newestRetrievedOn: null,
    assignSlugs: registrySlugAssigner(new Map()),
    geometryFns: { fallbackRow, unionRow },
    blockSums: BLOCK_SUMS,
    ...rest,
  };
}

/** A second city of ZZ beside Fixture City, on a place district of its own. */
function secondCity(): ExpandUnit {
  const city = zzUnits().find((unit) => unit.key === 'census:990002');
  if (city === undefined) {
    throw new Error('the ZZ units hold Fixture City');
  }
  return {
    ...city,
    key: 'census:990008',
    name: 'Fixture Second City',
    population: 1500,
    placeGeoid: '9900200',
    ownDistrictKey: 'tiger:place:9900200',
    exactViaKeys: ['tiger:place:9900200'],
  };
}

function check(out: ExpandOutput, name: string) {
  return out.checks.find((c) => c.name === name);
}

function office(out: ExpandOutput, slug: string) {
  const found = out.offices.find((o) => o.slug === slug);
  if (found === undefined) {
    throw new Error(`no office ${slug}`);
  }
  return found;
}

type Contest = readonly [date: string, kind: string, party: string | null, turnout: string];

const PARTISAN_EVEN: readonly Contest[] = [
  ['2026-05-05', 'primary', 'democratic', 'primary'],
  ['2026-05-05', 'primary', 'republican', 'primary'],
  ['2026-11-03', 'general', null, 'midterm_general'],
  ['2028-05-02', 'primary', 'democratic', 'primary'],
  ['2028-05-02', 'primary', 'republican', 'primary'],
  ['2028-11-07', 'general', null, 'presidential_general'],
];
const NONPARTISAN_EVEN: readonly Contest[] = [
  ['2026-11-03', 'general', null, 'midterm_general'],
  ['2028-11-07', 'general', null, 'presidential_general'],
];
const LOCAL_ODD: readonly Contest[] = [
  ['2025-11-04', 'general', null, 'odd_year_general'],
  ['2027-11-02', 'general', null, 'odd_year_general'],
  ['2029-11-06', 'general', null, 'odd_year_general'],
];
const partyPrimaries = (party: string): readonly Contest[] => [
  ['2026-05-05', 'primary', party, 'primary'],
  ['2028-05-02', 'primary', party, 'primary'],
];

const PARTY_COUNTIES = [
  ['99001', 'Fixture County', 'zz-fixture-county'],
  ['99003', 'Fixture Second County', 'zz-fixture-second-county'],
  ['99005', 'Fixture Third County', 'zz-fixture-third-county'],
] as const;
const PARTIES = [
  ['democratic', 'Democratic'],
  ['republican', 'Republican'],
] as const;

it('uses a promoted exact district under its stable county approximation key', () => {
  const base = zzStage1();
  const key = 'county_approx:census:990003';
  const units = zzUnits({
    ...base,
    districts: base.districts.map((row) =>
      row.source_key === key ? { ...row, geometry_quality: 'exact' as const } : row,
    ),
    fallbacks: base.fallbacks.filter((row) => row.district_key !== key),
  });
  expect(units.find((unit) => unit.key === 'census:990003')).toMatchObject({
    ownDistrictKey: key,
    exactViaKeys: [key],
  });
  expect(units.find((unit) => unit.key === 'census:990004')?.exactViaKeys).toEqual([
    'tiger:county:99001',
  ]);
});

describe('expandState', () => {
  it('the ZZ template over its units gives exactly the hand-written offices, districts and elections', async () => {
    const out = await expandState(await input());

    // slug, title, seats, district, placeholder, seats up next
    const offices = [
      [
        'zz-fixture-city-city-council-district-1',
        'Fixture City City Council, District 1',
        1,
        'parent_fallback:census:990002:district-1',
        false,
        null,
      ],
      [
        'zz-fixture-city-city-council-district-2',
        'Fixture City City Council, District 2',
        1,
        'parent_fallback:census:990002:district-2',
        false,
        null,
      ],
      [
        'zz-fixture-city-city-council-district-3',
        'Fixture City City Council, District 3',
        1,
        'parent_fallback:census:990002:district-3',
        false,
        null,
      ],
      [
        'zz-fixture-county-board-of-commissioners',
        'Fixture County Board of Commissioners',
        5,
        'tiger:county:99001',
        false,
        2,
      ],
      ['zz-fixture-county-sheriff', 'Fixture County Sheriff', 1, 'tiger:county:99001', false, null],
      [
        'zz-fixture-fire-district-board-of-fire-commissioners',
        'Fixture Fire District Board of Fire Commissioners',
        3,
        'county_approx:census:990003',
        false,
        null,
      ],
      [
        'zz-fixture-library-district',
        'Fixture Library District',
        1,
        'county_approx:census:990004',
        true,
        null,
      ],
      [
        'zz-fixture-second-county-board-of-commissioners',
        'Fixture Second County Board of Commissioners',
        5,
        'tiger:county:99003',
        false,
        2,
      ],
      [
        'zz-fixture-second-county-sheriff',
        'Fixture Second County Sheriff',
        1,
        'tiger:county:99003',
        false,
        null,
      ],
      [
        'zz-fixture-state-associate-trial-judge-fixture-east-counties',
        'Associate Trial Judge, Fixture East Counties',
        1,
        'county_union:ZZ:east',
        false,
        null,
      ],
      ['zz-fixture-state-governor', 'Governor', 1, 'tiger:state:99', false, null],
      ['zz-fixture-state-state-treasurer', 'State Treasurer', 1, 'tiger:state:99', false, null],
      [
        'zz-fixture-state-trial-judge-fixture-east-counties',
        'Trial Judge, Fixture East Counties',
        2,
        'county_union:ZZ:east',
        false,
        null,
      ],
      [
        'zz-fixture-county-democratic-party-precinct-committee-member',
        'Fixture County Democratic Party Precinct Committee Member',
        1,
        'county_approx:party:ZZ:99001:democratic',
        false,
        null,
      ],
      [
        'zz-fixture-county-republican-party-precinct-committee-member',
        'Fixture County Republican Party Precinct Committee Member',
        1,
        'county_approx:party:ZZ:99001:republican',
        false,
        null,
      ],
      [
        'zz-fixture-second-county-democratic-party-precinct-committee-member',
        'Fixture Second County Democratic Party Precinct Committee Member',
        1,
        'county_approx:party:ZZ:99003:democratic',
        false,
        null,
      ],
      [
        'zz-fixture-second-county-republican-party-precinct-committee-member',
        'Fixture Second County Republican Party Precinct Committee Member',
        1,
        'county_approx:party:ZZ:99003:republican',
        false,
        null,
      ],
      [
        'zz-fixture-third-county-democratic-party-precinct-committee-member',
        'Fixture Third County Democratic Party Precinct Committee Member',
        1,
        'county_approx:party:ZZ:99005:democratic',
        false,
        null,
      ],
      [
        'zz-fixture-third-county-republican-party-precinct-committee-member',
        'Fixture Third County Republican Party Precinct Committee Member',
        1,
        'county_approx:party:ZZ:99005:republican',
        false,
        null,
      ],
    ];
    expect(
      out.offices.map((o) => [
        o.slug,
        o.title,
        o.seats,
        o.district_key,
        o.placeholder,
        o.seats_up_next,
      ]),
    ).toEqual(
      [...offices].sort((a, b) =>
        Buffer.compare(Buffer.from(String(a[0])), Buffer.from(String(b[0]))),
      ),
    );

    // source_key, jurisdiction, name, level, quality
    const districts = [
      [
        'county_approx:party:ZZ:99001:democratic',
        'party:ZZ:99001:democratic',
        'Fixture County Democratic Party',
        'special',
        'county_approx',
      ],
      [
        'county_approx:party:ZZ:99001:republican',
        'party:ZZ:99001:republican',
        'Fixture County Republican Party',
        'special',
        'county_approx',
      ],
      [
        'county_approx:party:ZZ:99003:democratic',
        'party:ZZ:99003:democratic',
        'Fixture Second County Democratic Party',
        'special',
        'county_approx',
      ],
      [
        'county_approx:party:ZZ:99003:republican',
        'party:ZZ:99003:republican',
        'Fixture Second County Republican Party',
        'special',
        'county_approx',
      ],
      [
        'county_approx:party:ZZ:99005:democratic',
        'party:ZZ:99005:democratic',
        'Fixture Third County Democratic Party',
        'special',
        'county_approx',
      ],
      [
        'county_approx:party:ZZ:99005:republican',
        'party:ZZ:99005:republican',
        'Fixture Third County Republican Party',
        'special',
        'county_approx',
      ],
      ['county_union:ZZ:east', 'state:ZZ', 'Fixture East Counties', 'county', 'exact'],
      [
        'parent_fallback:census:990002:district-1',
        'census:990002',
        'Fixture City District 1',
        'local',
        'parent_fallback',
      ],
      [
        'parent_fallback:census:990002:district-2',
        'census:990002',
        'Fixture City District 2',
        'local',
        'parent_fallback',
      ],
      [
        'parent_fallback:census:990002:district-3',
        'census:990002',
        'Fixture City District 3',
        'local',
        'parent_fallback',
      ],
    ];
    expect(
      out.districts.map((d) => [
        d.source_key,
        d.jurisdiction_key,
        d.name,
        d.level,
        d.geometry_quality,
      ]),
    ).toEqual(districts);
    const union = out.districts.find((d) => d.source_key === 'county_union:ZZ:east');
    expect([union?.population, union?.population_18]).toEqual([350, 265]);

    expect(out.districtFallbacks.map((f) => f.source_key)).toEqual([
      'county_approx:party:ZZ:99001:democratic|tiger:county:99001',
      'county_approx:party:ZZ:99001:republican|tiger:county:99001',
      'county_approx:party:ZZ:99003:democratic|tiger:county:99003',
      'county_approx:party:ZZ:99003:republican|tiger:county:99003',
      'county_approx:party:ZZ:99005:democratic|tiger:county:99005',
      'county_approx:party:ZZ:99005:republican|tiger:county:99005',
      'parent_fallback:census:990002:district-1|tiger:place:9900100',
      'parent_fallback:census:990002:district-2|tiger:place:9900100',
      'parent_fallback:census:990002:district-3|tiger:place:9900100',
    ]);
    expect(out.geometry.map((g) => g.source_key)).toEqual(districts.map((d) => d[0]));
    for (const d of out.districts) {
      expect(out.geometry.find((g) => g.source_key === d.source_key)?.geom_hash).toBe(d.geom_hash);
    }

    const elections: [string, string, string | null, string][] = [];
    const add = (slug: string, contests: readonly Contest[]) => {
      for (const [date, kind, party, turnout] of contests) {
        elections.push([`${slug}|${date}|${kind}|${party ?? ''}`, kind, party, turnout]);
      }
    };
    // The staggered boards are elected in their groups' years. The sheriffs, the governor, the
    // treasurer and the trial judges (four- and six-year terms on two-year schedules), the council
    // districts and the fire board (four-year terms on the odd-year schedule) have no stagger group
    // to say which of their schedule's years are theirs: no election, counted (D-923).
    for (const slug of [
      'zz-fixture-county-board-of-commissioners',
      'zz-fixture-second-county-board-of-commissioners',
    ]) {
      add(slug, PARTISAN_EVEN);
    }
    for (const [, , prefix] of PARTY_COUNTIES) {
      for (const [party, label] of PARTIES) {
        add(
          `${prefix}-${label.toLowerCase()}-party-precinct-committee-member`,
          partyPrimaries(party),
        );
      }
    }
    add('zz-state-senator-district-1', [
      ...PARTISAN_EVEN.slice(0, 3),
      ['2030-05-07', 'primary', 'democratic', 'primary'],
      ['2030-05-07', 'primary', 'republican', 'primary'],
      ['2030-11-05', 'general', null, 'midterm_general'],
    ]);
    add('zz-state-senator-district-2', PARTISAN_EVEN.slice(3));
    // The associate judge's two-year term matches its retention schedule.
    add('zz-fixture-state-associate-trial-judge-fixture-east-counties', [
      ['2026-11-03', 'retention', null, 'midterm_general'],
      ['2028-11-07', 'retention', null, 'presidential_general'],
    ]);
    expect(elections).toHaveLength(35);
    expect(out.elections.map((e) => [e.source_key, e.kind, e.party, e.turnout_class])).toEqual(
      elections.sort((a, b) => Buffer.compare(Buffer.from(a[0]), Buffer.from(b[0]))),
    );

    expect(check(out, 'slug_unique')?.passed).toBe(true);
    expect(check(out, 'template_pattern')?.passed).toBe(true);
    expect(out.counts).toMatchObject({
      offices: 19,
      placeholder: 1,
      inactive_unit_skipped: 0,
      seats_vs_body: 0,
      stagger_by_district_unmapped: 0,
      rules_missing: 0,
      elections: 35,
      union_population_unknown: 0,
      election_years_unknown: 9,
    });
    expect(check(out, 'expand')?.detail).toBe(
      'offices=19 placeholder=1 inactive_unit_skipped=0 unit_without_district=0 seats_vs_body=0 stagger_by_district_unmapped=0 rules_missing=0 elections=35 union_population_unknown=0 election_years_unknown=9',
    );
  });

  it('an office whose term matches its schedule keeps every contest of the window', async () => {
    const twoYears = (citation: string) => ({
      value: 2,
      source_url: 'https://example.test/zz/code',
      quote: 'Fixture text: the office is held for two years.',
      citation,
    });
    const out = await expandState(
      await input({
        templateEdit: (t) => {
          for (const entry of [
            t.government_types[0]?.offices[1],
            t.government_types[1]?.offices[0],
            t.special_districts[0]?.offices[0],
            ...t.statewide,
          ]) {
            if (entry !== undefined) {
              entry.term_years = twoYears('ZZ Fixture Code 99');
            }
          }
        },
      }),
    );
    const elections: [string, string, string | null, string][] = [];
    const add = (slug: string, contests: readonly Contest[]) => {
      for (const [date, kind, party, turnout] of contests) {
        elections.push([`${slug}|${date}|${kind}|${party ?? ''}`, kind, party, turnout]);
      }
    };
    for (const slug of [
      'zz-fixture-county-sheriff',
      'zz-fixture-second-county-sheriff',
      'zz-fixture-state-governor',
      'zz-fixture-state-state-treasurer',
    ]) {
      add(slug, PARTISAN_EVEN);
    }
    add('zz-fixture-state-trial-judge-fixture-east-counties', NONPARTISAN_EVEN);
    add('zz-fixture-state-associate-trial-judge-fixture-east-counties', [
      ['2026-11-03', 'retention', null, 'midterm_general'],
      ['2028-11-07', 'retention', null, 'presidential_general'],
    ]);
    for (const n of [1, 2, 3]) {
      add(`zz-fixture-city-city-council-district-${String(n)}`, LOCAL_ODD);
    }
    add('zz-fixture-fire-district-board-of-fire-commissioners', LOCAL_ODD);
    const slugs = new Set(elections.map((e) => e[0].split('|')[0]));
    expect(
      out.elections
        .filter((e) => slugs.has(e.office_key))
        .map((e) => [e.source_key, e.kind, e.party, e.turnout_class]),
    ).toEqual(elections.sort((a, b) => Buffer.compare(Buffer.from(a[0]), Buffer.from(b[0]))));
    expect(office(out, 'zz-fixture-county-sheriff').seats_up_next).toBe(1);
    expect(office(out, 'zz-fixture-fire-district-board-of-fire-commissioners').seats_up_next).toBe(
      3,
    );
    expect(out.counts['election_years_unknown']).toBe(0);
  });

  it("a county union's population is the sum of its counties' blocks", async () => {
    const out = await expandState(await input());
    const union = out.districts.find((d) => d.source_key === 'county_union:ZZ:east');
    const meta = {
      source_url: 'https://example.test/zz/pl94171.zip',
      quote: 'blocks covered: 3',
      confidence: 'medium',
      checked_at: '2026-11-01T00:00:00.000Z',
      population_source: 'pl94171-block-sum',
      population_year: 2020,
    };
    expect(union?.population).toBe(350);
    expect(union?.population_18).toBe(265);
    expect(union?.field_meta['population']).toEqual(meta);
    expect(union?.field_meta['population_18']).toEqual(meta);
    expect(union?.field_meta['name']).toMatchObject({ rule_citation: 'ZZ Fixture Code 15' });
    const judge = out.officeRefs.find((r) => r.template_key === 'trial-judge-east');
    expect(judge?.population).toBe(350);
  });

  it('a county union naming a county with no block keeps its population null', async () => {
    const stage1 = zzStage1();
    const geometry = new Map(stage1.geometry.map((row) => [row.source_key, row]));
    geometry.set('tiger:county:99007', exactGeometry('tiger:county:99007', box(-77, 35, -76, 36)));
    const narrowed = (t: StateTemplate) => {
      const set = t.county_sets[0];
      if (set !== undefined) {
        set.counties = ['99001', '99007'];
      }
    };
    const out = await expandState(await input({ geometry, templateEdit: narrowed }));
    const union = out.districts.find((d) => d.source_key === 'county_union:ZZ:east');
    expect([union?.population, union?.population_18]).toEqual([null, null]);
    expect(union?.field_meta['population']).toBeUndefined();
    expect(union?.field_meta['population_18']).toBeUndefined();
    expect(out.counts['union_population_unknown']).toBe(1);

    const withoutSums: { -readonly [K in keyof ExpandInput]: ExpandInput[K] } = {
      ...(await input()),
    };
    delete withoutSums.blockSums;
    const absent = await expandState(withoutSums);
    const unknown = absent.districts.find((d) => d.source_key === 'county_union:ZZ:east');
    expect([unknown?.population, unknown?.population_18]).toEqual([null, null]);
    expect(absent.counts['union_population_unknown']).toBe(1);
  });

  it('an unmatched special district gets a placeholder', async () => {
    const out = await expandState(await input());
    const library = office(out, 'zz-fixture-library-district');
    expect(library).toMatchObject({
      placeholder: true,
      office_type_id: 'special-district-other',
      title: 'Fixture Library District',
      jurisdiction_key: 'census:990004',
      seats: 1,
      body_size: null,
      term_years: null,
      partisan: null,
      pay_annual_cents: null,
      pay_kind: null,
      seats_up_next: null,
      field_meta: {},
    });
    expect(out.officePowers.filter((p) => p.office_key === library.slug)).toEqual([]);
    expect(out.elections.filter((e) => e.office_key === library.slug)).toEqual([]);
    const ref = out.officeRefs.find((r) => r.slug === library.slug);
    expect(ref).toMatchObject({ schedule: null, track_set: null, template_key: null });
  });

  it('a special district whose seats are statewide entries gets no office and no placeholder', async () => {
    // The library district's block names the governor's statewide entry as its seats (D-993 item 4).
    const out = await expandState(
      await input({
        templateEdit: (t) => {
          const fire = t.special_districts[0];
          if (fire === undefined) {
            throw new Error('the ZZ template has a fire district block');
          }
          t.special_districts.push({
            ...structuredClone(fire),
            key: 'library-district',
            classifier: { function_names: ['61 - Library'], name_patterns: [] },
            offices: [],
            statewide_seats: ['governor'],
          });
        },
      }),
    );
    expect(out.offices.filter((o) => o.jurisdiction_key === 'census:990004')).toEqual([]);
    expect(out.counts['placeholder']).toBe(0);
    expect(out.offices.some((o) => o.title === 'Governor')).toBe(true);
  });

  it('a type marked elected false creates nothing', async () => {
    const out = await expandState(await input());
    const keys = new Set(out.offices.map((o) => o.jurisdiction_key));
    expect(keys.has('census:990005')).toBe(false);
    expect(keys.has('census:990006')).toBe(false);
  });

  it('a by-district council uses parent fallback districts without ward layers', async () => {
    const out = await expandState(await input());
    const council = out.offices.filter((o) => o.office_type_id === 'city-council');
    expect(council.map((o) => o.district_key)).toEqual([
      'parent_fallback:census:990002:district-1',
      'parent_fallback:census:990002:district-2',
      'parent_fallback:census:990002:district-3',
    ]);
    for (const o of council) {
      expect(out.districtFallbacks.filter((f) => f.district_key === o.district_key)).toEqual([
        {
          source_key: `${o.district_key}|tiger:place:9900100`,
          district_key: o.district_key,
          via_district_key: 'tiger:place:9900100',
        },
      ]);
    }

    const stage1 = zzStage1();
    const ward = zzWard2();
    const withWard = await expandState(
      await input({
        districts: [...stage1.districts, ward.district],
        geometry: new Map([...stage1.geometry, ward.geometry].map((row) => [row.source_key, row])),
      }),
    );
    expect(
      withWard.offices
        .filter((o) => o.office_type_id === 'city-council')
        .map((o) => o.district_key),
    ).toEqual([
      'parent_fallback:census:990002:district-1',
      'ward:9900100:district-2',
      'parent_fallback:census:990002:district-3',
    ]);
    expect(
      withWard.districts.some((d) => d.source_key === 'parent_fallback:census:990002:district-2'),
    ).toBe(false);
  });

  it('binds county and school by-district offices to exact ward keys when present', async () => {
    const stage1 = zzStage1();
    const countyWard: BDistrict = {
      ...zzWard2().district,
      source_key: 'ward:99001:district-1',
      jurisdiction_key: 'census:990001',
      name: 'District 1',
    };
    const countyWardGeom = { ...zzWard2().geometry, source_key: 'ward:99001:district-1' };
    const schoolGeom = exactGeometry('tiger:unsd:9900010', box(-79.5, 35.1, -79.2, 35.4));
    const schoolDistrict: BDistrict = {
      ...zzWard2().district,
      source_key: 'tiger:unsd:9900010',
      jurisdiction_key: 'census:990010',
      name: 'Fixture Unified School District',
      level: 'local',
      geom_hash: schoolGeom.geom_hash,
    };
    const schoolWard: BDistrict = {
      ...zzWard2().district,
      source_key: 'ward:9900010:zone-1',
      jurisdiction_key: 'census:990010',
      name: 'Zone 1',
    };
    const schoolWardGeom = { ...zzWard2().geometry, source_key: 'ward:9900010:zone-1' };
    const schoolUnit: ExpandUnit = {
      key: 'census:990010',
      kind: 'school_district',
      name: 'Fixture Unified School District',
      population: 12000,
      censusActive: true,
      timezone: null,
      unitTypeCode: null,
      functionName: null,
      schoolLevel: null,
      countyGeoid: '99001',
      placeGeoid: null,
      ownDistrictKey: 'tiger:unsd:9900010',
      exactViaKeys: ['tiger:unsd:9900010'],
    };
    const out = await expandState(
      await input({
        templateEdit: (t) => {
          const countyType = t.government_types.find((g) => g.kind === 'county');
          const comm = countyType?.offices.find((o) => o.office_type === 'county-commission');
          if (comm !== undefined) {
            comm.seats = {
              arrangement: 'by_district',
              count: null,
              district_count: {
                value: 2,
                source_url: 'https://example.test/law',
                quote: 'Two districts.',
                citation: 'Fixture Code § 1',
              },
              label_pattern: 'District {n}',
            };
          }
          let schoolType = t.government_types.find((g) => g.kind === 'school_district');
          if (schoolType === undefined && countyType !== undefined && comm !== undefined) {
            schoolType = {
              ...structuredClone(countyType),
              key: 'school-district',
              kind: 'school_district',
              unit_type_codes: null,
              school_levels: null,
              offices: [
                {
                  ...structuredClone(comm),
                  key: 'school-board',
                  office_type: 'school-board',
                  title: '{jurisdiction} School Board, {label}',
                },
              ],
            };
            t.government_types.push(schoolType);
          }
          const board = schoolType?.offices.find((o) => o.office_type === 'school-board');
          if (board !== undefined) {
            board.seats = {
              arrangement: 'by_district',
              count: null,
              district_count: {
                value: 2,
                source_url: 'https://example.test/law',
                quote: 'Two zones.',
                citation: 'Fixture Code § 2',
              },
              label_pattern: 'Zone {n}',
            };
          }
        },
        units: [...zzUnits(stage1), schoolUnit],
        districts: [...stage1.districts, countyWard, schoolDistrict, schoolWard],
        geometry: new Map(
          [...stage1.geometry, countyWardGeom, schoolGeom, schoolWardGeom].map((row) => [
            row.source_key,
            row,
          ]),
        ),
      }),
    );
    expect(
      out.offices
        .filter(
          (o) => o.office_type_id === 'county-commission' && o.jurisdiction_key === 'census:990001',
        )
        .map((o) => o.district_key)
        .sort(),
    ).toEqual(['parent_fallback:census:990001:district-2', 'ward:99001:district-1']);
    expect(
      out.offices
        .filter(
          (o) => o.office_type_id === 'school-board' && o.jurisdiction_key === 'census:990010',
        )
        .map((o) => o.district_key)
        .sort(),
    ).toEqual(['parent_fallback:census:990010:zone-2', 'ward:9900010:zone-1']);
  });

  it('keeps registered slugs when by-district offices upgrade from parent_fallback to ward boundaries', async () => {
    const stage1 = zzStage1();
    const edit = (t: StateTemplate) => {
      const countyType = t.government_types.find((g) => g.kind === 'county');
      const comm = countyType?.offices.find((o) => o.office_type === 'county-commission');
      if (comm !== undefined) {
        comm.seats = {
          arrangement: 'by_district',
          count: null,
          district_count: {
            value: 2,
            source_url: 'https://example.test/law',
            quote: 'Two districts.',
            citation: 'Fixture Code § 1',
          },
          label_pattern: 'District {n}',
        };
      }
    };
    const before = await expandState(await input({ templateEdit: edit }));
    const beforeSlugs = before.offices
      .filter(
        (o) => o.office_type_id === 'county-commission' && o.jurisdiction_key === 'census:990001',
      )
      .map((o) => [o.district_key, o.slug])
      .sort();
    expect(beforeSlugs).toEqual([
      ['parent_fallback:census:990001:district-1', 'zz-fixture-county-board-of-commissioners'],
      ['parent_fallback:census:990001:district-2', 'zz-fixture-county-board-of-commissioners-2'],
    ]);
    const registry = new Map(before.officeRefs.map((ref) => [ref.identity, ref.slug]));
    const priorOffices = new Map(
      before.offices.map((o) => [
        o.slug,
        {
          jurisdiction_key: o.jurisdiction_key,
          district_key: o.district_key,
          office_type_id: o.office_type_id,
          placeholder: o.placeholder,
        },
      ]),
    );
    const ward1: BDistrict = {
      ...zzWard2().district,
      source_key: 'ward:99001:district-1',
      jurisdiction_key: 'census:990001',
      name: 'District 1',
    };
    const ward2: BDistrict = {
      ...zzWard2().district,
      source_key: 'ward:99001:district-2',
      jurisdiction_key: 'census:990001',
      name: 'District 2',
    };
    const ward1Geom = { ...zzWard2().geometry, source_key: 'ward:99001:district-1' };
    const ward2Geom = { ...zzWard2().geometry, source_key: 'ward:99001:district-2' };
    const after = await expandState(
      await input({
        templateEdit: edit,
        districts: [...stage1.districts, ward1, ward2],
        geometry: new Map(
          [...stage1.geometry, ward1Geom, ward2Geom].map((row) => [row.source_key, row]),
        ),
        assignSlugs: registrySlugAssigner(registry, { priorOffices }),
      }),
    );
    const afterSlugs = after.offices
      .filter(
        (o) => o.office_type_id === 'county-commission' && o.jurisdiction_key === 'census:990001',
      )
      .map((o) => [o.district_key, o.slug])
      .sort();
    expect(afterSlugs).toEqual([
      ['ward:99001:district-1', 'zz-fixture-county-board-of-commissioners'],
      ['ward:99001:district-2', 'zz-fixture-county-board-of-commissioners-2'],
    ]);
  });

  it('scopes ward boundaries by office type and marks whole-unit residency seats exact without changing keys', async () => {
    const stage1 = zzStage1();
    const countyWard: BDistrict = {
      ...zzWard2().district,
      source_key: 'ward:99001:district-1',
      jurisdiction_key: 'census:990001',
      name: 'District 1',
    };
    const countyWardGeom = { ...zzWard2().geometry, source_key: 'ward:99001:district-1' };
    const edit = (t: StateTemplate) => {
      const countyType = t.government_types.find((g) => g.kind === 'county');
      const comm = countyType?.offices.find((o) => o.office_type === 'county-commission');
      if (comm !== undefined && countyType !== undefined) {
        comm.seats = {
          arrangement: 'by_district',
          count: null,
          district_count: {
            value: 2,
            source_url: 'https://example.test/law',
            quote: 'Two districts.',
            citation: 'Fixture Code § 1',
          },
          label_pattern: 'District {n}',
        };
        countyType.offices.push({
          ...structuredClone(comm),
          key: 'justice-of-the-peace',
          office_type: 'justice-of-the-peace',
          title: '{jurisdiction} Justice of the Peace, {label}',
        });
      }
    };
    const scoped = await expandState(
      await input({
        templateEdit: edit,
        districts: [...stage1.districts, countyWard],
        geometry: new Map([...stage1.geometry, countyWardGeom].map((row) => [row.source_key, row])),
        wardOfficeTypes: new Map([['99001', new Set(['county-commission'])]]),
      }),
    );
    expect(
      scoped.offices
        .filter(
          (o) => o.office_type_id === 'county-commission' && o.jurisdiction_key === 'census:990001',
        )
        .map((o) => o.district_key)
        .sort(),
    ).toEqual(['parent_fallback:census:990001:district-2', 'ward:99001:district-1']);
    // Justice of the peace must NOT inherit the county-commission ward boundary.
    expect(
      scoped.offices
        .filter(
          (o) =>
            o.office_type_id === 'justice-of-the-peace' && o.jurisdiction_key === 'census:990001',
        )
        .map((o) => o.district_key)
        .sort(),
    ).toEqual([
      'parent_fallback:census:990001:district-1',
      'parent_fallback:census:990001:district-2',
    ]);

    // Whole-unit residency seats keep their fallback keys, become exact, and emit no fallback rows.
    const wholeUnit = await expandState(
      await input({
        templateEdit: edit,
        districts: [...stage1.districts, countyWard],
        geometry: new Map([...stage1.geometry, countyWardGeom].map((row) => [row.source_key, row])),
        wholeUnitVoters: new Set(['99001|county-commission']),
      }),
    );
    const d1Key = 'parent_fallback:census:990001:district-1';
    expect(
      wholeUnit.offices
        .filter(
          (o) => o.office_type_id === 'county-commission' && o.jurisdiction_key === 'census:990001',
        )
        .map((o) => o.district_key)
        .sort(),
    ).toEqual([d1Key, 'parent_fallback:census:990001:district-2']);
    const d1 = wholeUnit.districts.find((d) => d.source_key === d1Key);
    const d1Geom = wholeUnit.geometry.find((g) => g.source_key === d1Key);
    expect(d1?.geometry_quality).toBe('exact');
    expect(d1Geom?.lookup_wkb).not.toBeNull();
    expect(d1Geom?.display_wkb).not.toBeNull();
    expect(wholeUnit.districtFallbacks.filter((f) => f.district_key === d1Key)).toEqual([]);
  });

  it('county pay comes from the rules', async () => {
    const out = await expandState(await input());
    const commission = office(out, 'zz-fixture-county-board-of-commissioners');
    expect(commission).toMatchObject({
      pay_kind: 'salary',
      pay_amount_cents: 4_500_000,
      pay_period: 'year',
      pay_annual_cents: 4_500_000,
    });
    expect(commission.field_meta['pay_annual_cents']).toMatchObject({
      rule_citation: 'ZZ Fixture Code 118',
      source_url: 'https://example.test/zz/code',
      checked_at: NOW.toISOString(),
    });
    expect(out.officeRefs.find((r) => r.slug === commission.slug)?.pay_annual_cents).toBe(
      4_500_000,
    );
    const sheriff = office(out, 'zz-fixture-county-sheriff');
    expect(sheriff).toMatchObject({ pay_kind: 'salary', pay_annual_cents: 8_000_000 });
    expect(sheriff.field_meta['pay_annual_cents']).toMatchObject({
      rule_citation: 'ZZ Fixture Code 7',
    });
    const council = office(out, 'zz-fixture-city-city-council-district-1');
    expect([council.pay_kind, council.pay_annual_cents]).toEqual([null, null]);
  });

  it("a county_pay entry takes the rules' pay", async () => {
    const citation = {
      citation: 'ZZ Fixture Appropriation Act, Item 9',
      sourceUrl: 'https://example.test/zz/appropriation',
      quote: 'Fixture text: the annual salary of each county commissioner is $50,000.',
      validFrom: '2026-07-01',
      validTo: '2027-06-30',
    };
    const asked: number[] = [];
    const rules = {
      ...ZZ_RULES,
      countyPay: ({ office: ref, year }: Parameters<typeof ZZ_RULES.countyPay>[0]) => {
        asked.push(year);
        return ref.officeTypeId === 'county-commission'
          ? { value: { amountCents: 5_000_000, period: 'year' as const }, citation }
          : null;
      },
    };
    // A mixed state's entry maps a cited answer to the four pay columns (D-902).
    const mixed = (t: StateTemplate) => {
      t.county_pay = 'mixed';
    };
    const out = await expandState(await input({ rules, templateEdit: mixed }));
    const commission = office(out, 'zz-fixture-county-board-of-commissioners');
    expect(commission).toMatchObject({
      pay_kind: 'salary',
      pay_amount_cents: 5_000_000,
      pay_period: 'year',
      pay_annual_cents: 5_000_000,
    });
    expect(commission.field_meta['pay_annual_cents']).toMatchObject({
      rule_citation: 'ZZ Fixture Appropriation Act, Item 9',
      source_url: 'https://example.test/zz/appropriation',
      quote: citation.quote,
    });
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.every((year) => year === 2026)).toBe(true);
    // An entry whose rules answer null reads "not known yet".
    const unknown = await expandState(
      await input({ rules: { ...ZZ_RULES, countyPay: () => null }, templateEdit: mixed }),
    );
    const unpaid = office(unknown, 'zz-fixture-county-board-of-commissioners');
    expect([unpaid.pay_kind, unpaid.pay_amount_cents, unpaid.pay_annual_cents]).toEqual([
      null,
      null,
      null,
    ]);
    expect(unpaid.field_meta['pay_annual_cents']).toBeUndefined();
    // A state whose county pay is local takes no rules' pay.
    const local = await expandState(
      await input({
        rules,
        templateEdit: (t) => {
          t.county_pay = 'local';
        },
      }),
    );
    expect(office(local, 'zz-fixture-county-board-of-commissioners').pay_annual_cents).toBeNull();
  });

  it("the staggered commission's seats up next is 2 in 2028", async () => {
    const out = await expandState(await input());
    expect(office(out, 'zz-fixture-county-board-of-commissioners').seats_up_next).toBe(2);
    const generals = out.elections
      .filter(
        (e) => e.office_key === 'zz-fixture-county-board-of-commissioners' && e.kind === 'general',
      )
      .map((e) => e.election_date);
    expect(generals).toEqual(['2026-11-03', '2028-11-07']);
  });

  it('seats up next above body size becomes null', async () => {
    const out = await expandState(
      await input({
        templateEdit: (t) => {
          const fire = t.special_districts[0]?.offices[0];
          if (fire !== undefined) {
            fire.body_size = {
              value: 2,
              source_url: 'https://example.test/zz/code',
              quote: 'Fixture text: fire commissioners serve terms of four years.',
              citation: 'ZZ Fixture Code 21',
            };
            // A two-year term, so the odd-year schedule gives the board its contests (D-923).
            fire.term_years = {
              value: 2,
              source_url: 'https://example.test/zz/code',
              quote: 'Fixture text: fire commissioners serve terms of two years.',
              citation: 'ZZ Fixture Code 22',
            };
          }
        },
      }),
    );
    const fire = office(out, 'zz-fixture-fire-district-board-of-fire-commissioners');
    expect(fire.body_size).toBe(2);
    expect(fire.seats_up_next).toBeNull();
    expect(out.counts['seats_vs_body']).toBe(1);
  });

  it('an inactive unit gets no office', async () => {
    const units = zzUnits().map((u) =>
      u.key === 'census:990002' ? { ...u, censusActive: false } : u,
    );
    const out = await expandState(await input({ units }));
    expect(out.offices.filter((o) => o.jurisdiction_key === 'census:990002')).toEqual([]);
    expect(out.districts.filter((d) => d.jurisdiction_key === 'census:990002')).toEqual([]);
    expect(out.counts['inactive_unit_skipped']).toBe(1);
    expect(out.counts['placeholder']).toBe(1);
  });

  it('applies_to narrows by name and population', async () => {
    const out = await expandState(
      await input({
        templateEdit: (t) => {
          const [commission, sheriff] = t.government_types[0]?.offices ?? [];
          if (commission !== undefined && sheriff !== undefined) {
            commission.applies_to = {
              name_pattern: null,
              population_min: 4000,
              population_max: null,
            };
            sheriff.applies_to = {
              name_pattern: '^FIXTURE SECOND',
              population_min: null,
              population_max: null,
            };
          }
        },
      }),
    );
    const byUnit = (key: string) =>
      out.offices.filter((o) => o.jurisdiction_key === key).map((o) => o.slug);
    expect(byUnit('census:990001')).toEqual(['zz-fixture-county-board-of-commissioners']);
    expect(byUnit('census:990007')).toEqual(['zz-fixture-second-county-sheriff']);

    const narrowed = await expandState(
      await input({
        templateEdit: (t) => {
          for (const entry of t.government_types[0]?.offices ?? []) {
            entry.applies_to = {
              name_pattern: '^fixture second county$',
              population_min: null,
              population_max: null,
            };
          }
        },
      }),
    );
    const placeholders = narrowed.offices.filter((o) => o.jurisdiction_key === 'census:990001');
    expect(placeholders.map((o) => [o.title, o.office_type_id, o.placeholder])).toEqual([
      ['Fixture County', 'county-commission', true],
    ]);
    expect(narrowed.offices.filter((o) => o.jurisdiction_key === 'census:990007')).toHaveLength(2);
    expect(narrowed.counts['placeholder']).toBe(2);
  });

  it('party committees are made per county and party with their selection proof', async () => {
    const out = await expandState(await input());
    const expected = PARTY_COUNTIES.flatMap(([geoid, county]) =>
      PARTIES.map(([party, label]) => [`party:ZZ:${geoid}:${party}`, `${county} ${label} Party`]),
    );
    expect(out.jurisdictions.map((j) => [j.source_key, j.name])).toEqual(expected);
    expect(
      out.jurisdictions.every((j) => j.kind === 'party' && j.state === 'ZZ' && j.timezone === null),
    ).toBe(true);
    for (const [key] of expected) {
      const districtKey = `county_approx:${String(key)}`;
      const geoid = String(key).split(':')[2] ?? '';
      expect(out.districts.find((d) => d.source_key === districtKey)?.jurisdiction_key).toBe(key);
      expect(
        out.districtFallbacks.find((f) => f.district_key === districtKey)?.via_district_key,
      ).toBe(`tiger:county:${geoid}`);
      expect(out.geometry.some((g) => g.source_key === districtKey)).toBe(true);
    }
    const committees = out.offices.filter((o) => o.office_type_id === 'party-precinct-committee');
    expect(committees).toHaveLength(6);
    for (const o of committees) {
      expect(o.party_selection).toBe('primary_ballot');
      expect(o.field_meta['party_selection']).toMatchObject({
        rule_citation: 'ZZ Fixture Code 24',
        source_url: 'https://example.test/zz/code',
        confidence: 'medium',
      });
      const ref = out.officeRefs.find((r) => r.slug === o.slug);
      const elections = out.elections.filter((e) => e.office_key === o.slug);
      expect(elections.map((e) => e.kind)).toEqual(['primary', 'primary']);
      expect(elections.every((e) => e.party === ref?.party)).toBe(true);
    }
    const zone = await expandState(await input({ countyZone: () => 'America/New_York' }));
    expect(zone.jurisdictions.every((j) => j.timezone === 'America/New_York')).toBe(true);
  });

  it('a county with no county unit in the listing gets its party jurisdictions and offices', async () => {
    const out = await expandState(await input());
    for (const party of ['democratic', 'republican']) {
      const key = `party:ZZ:99005:${party}`;
      expect(out.jurisdictions.some((j) => j.source_key === key)).toBe(true);
      expect(out.districts.some((d) => d.source_key === `county_approx:${key}`)).toBe(true);
      const offices = out.offices.filter((o) => o.jurisdiction_key === key);
      expect(offices).toHaveLength(1);
      expect(out.elections.filter((e) => e.office_key === offices[0]?.slug)).toHaveLength(2);
    }

    const units = zzUnits().map((u) =>
      u.key === 'census:990001' ? { ...u, censusActive: false } : u,
    );
    const inactive = await expandState(await input({ units }));
    expect(inactive.offices.filter((o) => o.jurisdiction_key === 'census:990001')).toEqual([]);
    for (const party of ['democratic', 'republican']) {
      expect(
        inactive.offices.filter((o) => o.jurisdiction_key === `party:ZZ:99001:${party}`),
      ).toHaveLength(1);
    }
  });

  it("a party block's placeholder entry keeps its flag, its party and its elections", async () => {
    const out = await expandState(
      await input({
        templateEdit: (t) => {
          const member = t.party_committee.offices[0];
          if (member === undefined) {
            throw new Error('the ZZ party block has an entry');
          }
          t.party_committee.offices.push({
            ...structuredClone(member),
            key: 'county-committee-member',
            office_type: 'party-committee',
            title: '{jurisdiction} County Committee Member',
            seats: {
              arrangement: 'at_large',
              count: null,
              district_count: null,
              label_pattern: null,
            },
            body_size: null,
            stagger: [],
            placeholder: true,
          });
        },
      }),
    );
    const members = out.offices.filter((o) => o.office_type_id === 'party-committee');
    expect(members.map((o) => [o.jurisdiction_key, o.title, o.placeholder, o.seats])).toEqual(
      PARTY_COUNTIES.flatMap(([geoid, county]) =>
        PARTIES.map(([party, label]) => [
          `party:ZZ:${geoid}:${party}`,
          `${county} ${label} Party County Committee Member`,
          true,
          1,
        ]),
      ),
    );
    for (const o of members) {
      expect(o.party_selection).toBe('primary_ballot');
      expect(o.field_meta['seats']).toBeUndefined();
      expect(o.field_meta['party_selection']).toMatchObject({
        rule_citation: 'ZZ Fixture Code 24',
      });
      const ref = out.officeRefs.find((r) => r.slug === o.slug);
      expect(ref?.party).toBe(o.jurisdiction_key.split(':')[3]);
      expect(ref?.party_selection).toBe('primary_ballot');
      const elections = out.elections.filter((e) => e.office_key === o.slug);
      expect(elections.map((e) => [e.kind, e.party])).toEqual([
        ['primary', ref?.party],
        ['primary', ref?.party],
      ]);
    }
    expect(out.officePowers.filter((p) => members.some((o) => o.slug === p.office_key))).toEqual(
      [],
    );
  });

  it('caucus selection makes offices without elections', async () => {
    const out = await expandState(
      await input({
        templateEdit: (t) => {
          t.party_committee.selection.value = 'caucus';
        },
      }),
    );
    const committees = out.offices.filter((o) => o.office_type_id === 'party-precinct-committee');
    expect(committees).toHaveLength(6);
    expect(committees.every((o) => o.party_selection === 'caucus')).toBe(true);
    const slugs = new Set(committees.map((o) => o.slug));
    expect(out.elections.filter((e) => slugs.has(e.office_key))).toEqual([]);

    const none = await expandState(
      await input({
        templateEdit: (t) => {
          t.party_committee.selection.value = 'none';
        },
      }),
    );
    expect(none.jurisdictions).toEqual([]);
    expect(none.offices.some((o) => o.office_type_id === 'party-precinct-committee')).toBe(false);
  });

  it("a party entry's own selection stands in place of the block's, and null for none stated", async () => {
    const own = {
      value: 'party_meeting' as const,
      source_url: 'https://example.test/zz/code',
      quote: 'The members of the committee shall be elected at the county convention of the party.',
      citation: 'ZZ Fixture Code 25',
    };
    const chosenBy = async (
      selection: typeof own | null,
      block: 'primary_ballot' | 'caucus' = 'caucus',
    ) => {
      const out = await expandState(
        await input({
          templateEdit: (t) => {
            t.party_committee.selection.value = block;
            const [entry] = t.party_committee.offices;
            if (entry === undefined) throw new Error('the ZZ party block has an entry');
            delete entry.per_precinct;
            entry.selection = selection;
          },
        }),
      );
      const offices = out.offices.filter((o) => o.office_type_id === 'party-precinct-committee');
      expect(offices).toHaveLength(6);
      const slugs = new Set(offices.map((o) => o.slug));
      expect(out.elections.filter((e) => slugs.has(e.office_key))).toEqual([]);
      const refs = out.officeRefs.filter((r) => slugs.has(r.slug));
      expect(refs.map((r) => r.party_selection)).toEqual(offices.map((o) => o.party_selection));
      return offices;
    };
    for (const o of [...(await chosenBy(own)), ...(await chosenBy(own, 'primary_ballot'))]) {
      expect(o.party_selection).toBe('party_meeting');
      expect(o.field_meta['party_selection']).toMatchObject({
        rule_citation: 'ZZ Fixture Code 25',
      });
    }
    for (const o of await chosenBy(null)) {
      expect(o.party_selection).toBeNull();
      expect(o.field_meta).not.toHaveProperty('party_selection');
    }
  });

  it("stage 2's offices get their elections", async () => {
    const out = await expandState(await input());
    const of = (slug: string) =>
      out.elections
        .filter((e) => e.office_key === slug)
        .map((e) => [e.election_date, e.kind, e.party]);
    expect(of('zz-state-senator-district-2')).toEqual([
      ['2028-05-02', 'primary', 'democratic'],
      ['2028-05-02', 'primary', 'republican'],
      ['2028-11-07', 'general', null],
    ]);
    expect(of('zz-state-senator-district-1')).toEqual([
      ['2026-05-05', 'primary', 'democratic'],
      ['2026-05-05', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
      ['2030-05-07', 'primary', 'democratic'],
      ['2030-05-07', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ]);
    expect(out.offices.some((o) => o.slug.startsWith('zz-state-senator'))).toBe(false);
    const general = out.elections.find(
      (e) => e.source_key === 'zz-state-senator-district-2|2028-11-07|general|',
    );
    expect(general?.field_meta['election_date']).toMatchObject({
      rule_citation: 'ZZ Fixture Code 102',
      checked_at: NOW.toISOString(),
    });
  });

  it('without rules there are no elections', async () => {
    const out = await expandState(await input({ rules: null }));
    expect(out.elections).toEqual([]);
    expect(out.offices).toHaveLength(19);
    expect(out.counts['rules_missing']).toBe(1);
    expect(office(out, 'zz-fixture-county-board-of-commissioners').pay_annual_cents).toBeNull();
    expect(office(out, 'zz-fixture-county-board-of-commissioners').seats_up_next).toBeNull();
  });

  it('a slug held by another identity fails slug_unique', async () => {
    const sheriff = 'census:990001|sheriff|tiger:county:99001';
    const held = await expandState(
      await input({
        assignSlugs: registrySlugAssigner(
          new Map([
            [sheriff, 'zz-fixture-county-sheriff'],
            ['census:990099|sheriff|tiger:county:99099', 'zz-fixture-county-sheriff'],
          ]),
        ),
      }),
    );
    expect(check(held, 'slug_unique')).toMatchObject({
      passed: false,
      detail: 'unassigned=1 duplicate=0',
    });
    expect(
      held.offices.some(
        (o) => o.jurisdiction_key === 'census:990001' && o.office_type_id === 'sheriff',
      ),
    ).toBe(false);

    const twice = await expandState(
      await input({
        assignSlugs: (requests) => new Map(requests.map((r) => [r.identity, 'zz-one-slug'])),
      }),
    );
    expect(check(twice, 'slug_unique')?.passed).toBe(false);

    // A base slug the registry gives another identity is only suffixed.
    const taken = await expandState(
      await input({
        assignSlugs: registrySlugAssigner(
          new Map([['census:990099|x|tiger:county:99099', 'zz-fixture-county-sheriff']]),
        ),
      }),
    );
    expect(check(taken, 'slug_unique')?.passed).toBe(true);
    expect(taken.offices.some((o) => o.slug === 'zz-fixture-county-sheriff-2')).toBe(true);

    // Renaming a template key for the same unit, district and office preserves its registered slug.
    const renamedKey = await expandState(
      await input({
        assignSlugs: registrySlugAssigner(
          new Map([
            ['census:990001|county-sheriff-old|tiger:county:99001', 'zz-fixture-county-sheriff'],
          ]),
        ),
      }),
    );
    expect(check(renamedKey, 'slug_unique')?.passed).toBe(true);
    expect(renamedKey.offices.some((o) => o.slug === 'zz-fixture-county-sheriff')).toBe(true);
    expect(renamedKey.offices.some((o) => o.slug === 'zz-fixture-county-sheriff-2')).toBe(false);

    // Replacing a unit placeholder with a single real board on the same land preserves its slug.
    const graduatedBlank = await expandState(
      await input({
        assignSlugs: registrySlugAssigner(
          new Map([
            ['census:990003|placeholder|county_approx:census:990003', 'zz-fixture-fire-district'],
          ]),
        ),
      }),
    );
    expect(check(graduatedBlank, 'slug_unique')?.passed).toBe(true);
    expect(graduatedBlank.offices.some((o) => o.slug === 'zz-fixture-fire-district')).toBe(true);
    expect(
      graduatedBlank.offices.some(
        (o) => o.slug === 'zz-fixture-fire-district-board-of-commissioners',
      ),
    ).toBe(false);
  });

  it('a pattern that does not compile fails template_pattern', async () => {
    const out = await expandState(
      await input({
        templateEdit: (t) => {
          const sheriff = t.government_types[0]?.offices[1];
          if (sheriff !== undefined) {
            sheriff.applies_to = {
              name_pattern: '[unclosed',
              population_min: null,
              population_max: null,
            };
          }
        },
      }),
    );
    expect(check(out, 'template_pattern')).toEqual({
      name: 'template_pattern',
      passed: false,
      detail: 'errors=1 paths=government_types.0.offices.1.applies_to.name_pattern',
    });
    expect(out.offices).toEqual([]);
  });

  it('the same input gives the same output', async () => {
    const first = await expandState(await input());
    const second = await expandState(await input());
    expect(second).toEqual(first);
  });

  it('powers come from the entry, else the national defaults at low', async () => {
    const out = await expandState(await input());
    const commission = out.officePowers.filter(
      (p) => p.office_key === 'zz-fixture-county-board-of-commissioners',
    );
    expect(commission).toEqual([
      {
        source_key: 'zz-fixture-county-board-of-commissioners|zoning-land-use',
        office_key: 'zz-fixture-county-board-of-commissioners',
        power_id: 'zoning-land-use',
        relevance: 3,
        quote: 'Fixture text: the board of commissioners adopts the county zoning ordinance.',
        source_url: 'https://example.test/zz/code',
        confidence: 'medium',
        checked_at: '2026-11-15T00:00:00.000Z',
      },
    ]);
    const sheriff = out.officePowers.filter((p) => p.office_key === 'zz-fixture-county-sheriff');
    expect(sheriff).toEqual([
      {
        source_key: 'zz-fixture-county-sheriff|jail-and-patrol',
        office_key: 'zz-fixture-county-sheriff',
        power_id: 'jail-and-patrol',
        relevance: 3,
        quote: null,
        source_url: null,
        confidence: 'low',
        checked_at: null,
      },
    ]);
    expect(out.officePowers.some((p) => p.office_key.includes('fire-district'))).toBe(false);
  });

  it('cited facts carry their proof and grounded seat counts reach the office refs', async () => {
    const out = await expandState(await input());
    const commission = office(out, 'zz-fixture-county-board-of-commissioners');
    expect(Object.keys(commission.field_meta).sort()).toEqual([
      'body_size',
      'partisan',
      'pay_amount_cents',
      'pay_annual_cents',
      'pay_kind',
      'pay_period',
      'seats',
      'term_years',
    ]);
    expect(commission.field_meta['body_size']).toEqual({
      source_url: 'https://example.test/zz/code',
      quote: 'Fixture text: the board of commissioners has five members elected at large.',
      confidence: 'medium',
      checked_at: '2026-11-15T00:00:00.000Z',
      rule_citation: 'ZZ Fixture Code 2',
    });
    const ref = out.officeRefs.find((r) => r.slug === commission.slug);
    expect(ref).toMatchObject({
      identity: 'census:990001|county-commissioner|tiger:county:99001',
      origin: 's04-expand',
      jurisdiction_kind: 'county',
      county_geoid: '99001',
      template_seats: 5,
      population: 5000,
      stagger: [
        { group: 'A', seats: 3, every: 4, first: 2026 },
        { group: 'B', seats: 2, every: 4, first: 2028 },
      ],
    });
    const council = out.officeRefs.find(
      (r) => r.slug === 'zz-fixture-city-city-council-district-1',
    );
    expect(council).toMatchObject({ stagger: [], template_seats: 1, county_geoid: '99001' });
  });

  it('a staggered by-district body gives its district offices no seats up next', async () => {
    const out = await expandState(
      await input({
        templateEdit: (t) => {
          const council = t.government_types[1]?.offices[0];
          if (council !== undefined) {
            council.stagger = [
              { group: 'A', seats: 2, every: 4, first: 2025 },
              { group: 'B', seats: 1, every: 4, first: 2027 },
            ];
          }
        },
      }),
    );
    const council = out.offices.filter((o) => o.office_type_id === 'city-council');
    expect(council.map((o) => o.seats_up_next)).toEqual([null, null, null]);
    expect(out.counts['stagger_by_district_unmapped']).toBe(3);
    // A district office carries no group, and the odd-year schedule elects more often than its
    // four-year term: no election, its years counted unknown (D-923).
    expect(out.elections.filter((e) => e.office_key === council[0]?.slug)).toHaveLength(0);
    expect(out.counts['election_years_unknown']).toBe(9);
  });
  /** Two-year council terms, so the odd-year schedule gives the districts their elections (D-923). */
  const twoYearTerms = (council: OfficeEntry) => {
    if (council.term_years !== null) {
      council.term_years = { ...council.term_years, value: 2 };
    }
  };

  it('a two-member by-district entry gives each district one office with two seats', async () => {
    const out = await expandState(
      await input({
        templateEdit: (t) => {
          const council = t.government_types[1]?.offices[0];
          if (council?.seats.district_count !== null && council !== undefined) {
            twoYearTerms(council);
            council.seats.per_district = 2;
            council.seats.district_count = {
              ...council.seats.district_count,
              value: 5,
              quote:
                'Fixture text: the council has ten members, two elected from each of five districts.',
            };
          }
        },
      }),
    );
    const council = out.offices.filter((o) => o.office_type_id === 'city-council');
    expect(council.map((o) => [o.title, o.district_key, o.seats])).toEqual(
      [1, 2, 3, 4, 5].map((n) => [
        `Fixture City City Council, District ${String(n)}`,
        `parent_fallback:census:990002:district-${String(n)}`,
        2,
      ]),
    );
    expect(council.reduce((sum, o) => sum + o.seats, 0)).toBe(10);
    // Step 10 unchanged: an unstaggered district office is up whole at its next general.
    expect(council.map((o) => o.seats_up_next)).toEqual([2, 2, 2, 2, 2]);
    expect(out.elections.filter((e) => e.office_key === council[0]?.slug)).toHaveLength(3);
    expect(council[0]?.field_meta['seats']).toMatchObject({
      quote: 'Fixture text: the council has ten members, two elected from each of five districts.',
      rule_citation: 'ZZ Fixture Code 9',
    });
    const refs = out.officeRefs.filter((r) => r.office_type_id === 'city-council');
    expect(refs.map((r) => [r.seats, r.template_seats])).toEqual(
      Array.from({ length: 5 }, () => [2, 2]),
    );
  });

  it('a by-district entry without per_district elects one member per district', async () => {
    const out = await expandState(
      await input({
        templateEdit: (t) => {
          const council = t.government_types[1]?.offices[0];
          if (council !== undefined) {
            twoYearTerms(council);
          }
        },
      }),
    );
    const council = out.offices.filter((o) => o.office_type_id === 'city-council');
    expect(council.map((o) => [o.district_key, o.seats, o.seats_up_next])).toEqual([
      ['parent_fallback:census:990002:district-1', 1, 1],
      ['parent_fallback:census:990002:district-2', 1, 1],
      ['parent_fallback:census:990002:district-3', 1, 1],
    ]);
  });

  it('letter labels reach district offices', async () => {
    const out = await expandState(
      await input({
        templateEdit: (t) => {
          const council = t.government_types[1]?.offices[0];
          if (council !== undefined) {
            council.seats.label_pattern = 'District {letter}';
          }
        },
      }),
    );
    const council = out.offices.filter((o) => o.office_type_id === 'city-council');
    expect(council.map((o) => [o.title, o.district_key])).toEqual([
      ['Fixture City City Council, District A', 'parent_fallback:census:990002:district-a'],
      ['Fixture City City Council, District B', 'parent_fallback:census:990002:district-b'],
      ['Fixture City City Council, District C', 'parent_fallback:census:990002:district-c'],
    ]);
  });

  it('a county subdivision member with no stage 1 row fails the state', async () => {
    const run = expandState(
      await input({
        templateEdit: (t) => {
          const set = t.county_sets[0];
          if (set !== undefined) {
            set.counties = ['99001', '9900100999'];
          }
        },
      }),
    );
    await expect(run).rejects.toBeInstanceOf(GeometryInputMissing);
    await expect(run).rejects.toThrow('tiger:cousub:9900100999');
  });

  it('a unit no narrowed entry applies to gets the placeholder', async () => {
    const out = await expandState(
      await input({
        units: [...zzUnits(), secondCity()],
        templateEdit: (t) => {
          const council = t.government_types[1]?.offices[0];
          if (council !== undefined) {
            council.applies_to = {
              name_pattern: '^Fixture City$',
              population_min: null,
              population_max: null,
            };
          }
        },
      }),
    );
    const byUnit = (key: string) =>
      out.offices
        .filter((o) => o.jurisdiction_key === key)
        .map((o) => [o.office_type_id, o.title, o.placeholder]);
    expect(byUnit('census:990002')).toEqual([
      ['city-council', 'Fixture City City Council, District 1', false],
      ['city-council', 'Fixture City City Council, District 2', false],
      ['city-council', 'Fixture City City Council, District 3', false],
    ]);
    expect(byUnit('census:990008')).toEqual([['city-council', 'Fixture Second City', true]]);
    expect(out.counts['placeholder']).toBe(2);
  });

  it('a body each unit sets beside fixed bodies gets a placeholder office', async () => {
    const out = await expandState(
      await input({
        units: [...zzUnits(), secondCity()],
        templateEdit: (t) => {
          const type = t.government_types[1];
          const template = type?.offices[0];
          if (type === undefined || template === undefined) {
            return;
          }
          const atLarge = (count: number | null): OfficeEntry['seats'] => ({
            arrangement: 'at_large',
            count:
              count === null
                ? null
                : {
                    value: count,
                    source_url: 'https://example.test/zz/charter',
                    quote: 'Fixture text: the council of Fixture City has seven members.',
                    citation: 'Fixture City Charter 2',
                  },
            district_count: null,
            label_pattern: null,
          });
          type.offices = [
            {
              ...structuredClone(template),
              key: 'mayor',
              office_type: 'mayor',
              title: '{jurisdiction} Mayor',
              seats: atLarge(1),
            },
            {
              ...structuredClone(template),
              key: 'city-council-fixture-city',
              title: '{jurisdiction} City Council',
              applies_to: {
                name_pattern: '^Fixture City$',
                population_min: null,
                population_max: null,
              },
              seats: atLarge(7),
            },
            {
              ...structuredClone(template),
              key: 'city-council',
              title: '{jurisdiction} City Council',
              seats: atLarge(null),
              term_years: null,
              placeholder: true,
            },
          ];
        },
      }),
    );
    const byUnit = (key: string) =>
      out.offices
        .filter((o) => o.jurisdiction_key === key)
        .map((o) => [o.office_type_id, o.title, o.seats, o.placeholder]);
    expect(byUnit('census:990002')).toEqual([
      ['city-council', 'Fixture City City Council', 7, false],
      ['mayor', 'Fixture City Mayor', 1, false],
    ]);
    expect(byUnit('census:990008')).toEqual([
      ['city-council', 'Fixture Second City City Council', 1, true],
      ['mayor', 'Fixture Second City Mayor', 1, false],
    ]);
    const placeholder = office(out, 'zz-fixture-second-city-city-council');
    expect(placeholder).toMatchObject({
      district_key: 'tiger:place:9900200',
      partisan: false,
      body_size: null,
      term_years: null,
      pay_annual_cents: null,
      seats_up_next: null,
      eligibility: null,
    });
    expect(Object.keys(placeholder.field_meta)).toEqual(['partisan']);
    expect(out.officePowers.filter((p) => p.office_key === placeholder.slug)).toEqual([]);
    expect(out.officeRefs.find((r) => r.slug === placeholder.slug)).toMatchObject({
      identity: 'census:990008|city-council|tiger:place:9900200',
      template_key: 'city-council',
      schedule: 'zz_local_odd',
      track_set: 'zz_nonpartisan',
      seats: 1,
    });
    expect(
      out.elections.filter((e) => e.office_key === placeholder.slug).map((e) => e.source_key),
    ).toEqual(
      LOCAL_ODD.map(([date, kind]) => `zz-fixture-second-city-city-council|${date}|${kind}|`),
    );
    // Neither unit gets the step 3 placeholder: only the unmatched library district does.
    expect(out.counts['placeholder']).toBe(1);
  });
});

describe('expandState: precinct seats', () => {
  /** An invented actual voting district of ZZ in stage 1's form. */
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

  // Fixture County's two voting districts are all actual; Fixture Second County also has a pseudo one.
  const VTDS = [
    vtd('99001', '000001', '1', 0.01),
    vtd('99001', '000002', 'North 2', 0.02),
    vtd('99003', '000001', '1', 0.03),
  ];
  const COUNTS = [
    { county_geoid: '99001', actual: 2, pseudo: 0 },
    { county_geoid: '99003', actual: 1, pseudo: 1 },
  ];

  it('the vtd input takes the voting districts and the counties all actual', () => {
    const stage1 = zzStage1();
    const got = precinctInputOf([...stage1.districts, ...VTDS], COUNTS);
    expect(got?.districts.map((d) => d.source_key)).toEqual(VTDS.map((d) => d.source_key));
    expect([...(got?.allActualCounties ?? [])]).toEqual(['99001']);
    expect(precinctInputOf(stage1.districts, null)).toBeNull();
  });

  it('keeps just the county offices where some voting district codes were skipped', async () => {
    const districts = [...zzStage1().districts, ...VTDS];
    const vtdInput = precinctInputOf(districts, [
      { county_geoid: '99001', actual: 2, pseudo: 0, incomplete: true },
      { county_geoid: '99003', actual: 1, pseudo: 0 },
    ]);
    expect([...(vtdInput?.allActualCounties ?? [])]).toEqual(['99003']);
    const out = await expandState(await input({ districts, vtd: vtdInput, rollout: true }));
    const committees = out.offices.filter((o) => o.office_type_id === 'party-precinct-committee');
    expect(
      committees.filter((o) => o.jurisdiction_key.includes(':99001:')).map((o) => o.district_key),
    ).toEqual([
      'county_approx:party:ZZ:99001:democratic',
      'county_approx:party:ZZ:99001:republican',
    ]);
    expect(committees.map((o) => o.district_key)).toContain('tiger:vtd:99003000001');
  });

  it('both forms are written for a rollout county', async () => {
    const stage1 = zzStage1();
    const districts = [...stage1.districts, ...VTDS];
    const vtdInput = precinctInputOf(districts, COUNTS);
    const out = await expandState(await input({ districts, vtd: vtdInput, rollout: true }));
    const precinct = (slug: string) => out.officeRefs.find((r) => r.slug === slug)?.ramp;
    const committees = out.offices.filter((o) => o.office_type_id === 'party-precinct-committee');
    const byCounty = (geoid: string) =>
      committees
        .filter((o) => o.jurisdiction_key.split(':')[2] === geoid)
        .map((o) => [o.jurisdiction_key, o.district_key, precinct(o.slug) ?? null]);

    // Fixture County: each party's stand-in, marked `county`, beside its two precinct offices.
    expect(byCounty('99001')).toEqual(
      expect.arrayContaining([
        ['party:ZZ:99001:democratic', 'county_approx:party:ZZ:99001:democratic', 'county'],
        ['party:ZZ:99001:democratic', 'tiger:vtd:99001000001', 'precinct'],
        ['party:ZZ:99001:democratic', 'tiger:vtd:99001000002', 'precinct'],
        ['party:ZZ:99001:republican', 'county_approx:party:ZZ:99001:republican', 'county'],
        ['party:ZZ:99001:republican', 'tiger:vtd:99001000001', 'precinct'],
        ['party:ZZ:99001:republican', 'tiger:vtd:99001000002', 'precinct'],
      ]),
    );
    expect(byCounty('99001')).toHaveLength(6);
    // A county with a pseudo voting district, and one with none read, keep the stand-in alone.
    for (const geoid of ['99003', '99005']) {
      expect(byCounty(geoid)).toEqual([
        [`party:ZZ:${geoid}:democratic`, `county_approx:party:ZZ:${geoid}:democratic`, null],
        [`party:ZZ:${geoid}:republican`, `county_approx:party:ZZ:${geoid}:republican`, null],
      ]);
    }
    // Both forms get their elections; the marker is in the refs only, never in an office row.
    for (const o of committees.filter((c) => c.jurisdiction_key.includes(':99001:'))) {
      expect(out.elections.filter((e) => e.office_key === o.slug).map((e) => e.kind)).toEqual([
        'primary',
        'primary',
      ]);
      expect(o).not.toHaveProperty('ramp');
      expect(BOfficeSchema.parse(o)).toEqual(o);
    }
    expect(check(out, 'slug_unique')?.passed).toBe(true);

    // Outside the rollout the same input makes no precinct office and marks nothing.
    const plain = await expandState(await input({ districts, vtd: vtdInput, rollout: false }));
    expect(plain.officeRefs.some((r) => r.ramp !== undefined)).toBe(false);
    expect(
      plain.offices.filter((o) => o.office_type_id === 'party-precinct-committee'),
    ).toHaveLength(6);
  });
});

describe('verified board-size seat plans in expansion', () => {
  it('expands groups, schedule, and term on board-size rows into staggered elections and seats_up_next', async () => {
    const base = await expandState(await input());
    const fireSlug = 'zz-fixture-fire-district-board-of-fire-commissioners';
    const librarySlug = 'zz-fixture-library-district';

    // Before board-size seat plans: the 3-seat 4-year fire board has unknown election years, and
    // the library district placeholder has no schedule, no term, and no elections.
    expect(base.elections.filter((e) => e.office_key === fireSlug)).toEqual([]);
    expect(base.elections.filter((e) => e.office_key === librarySlug)).toEqual([]);
    const baseUnknown = base.counts['election_years_unknown'] ?? 0;

    // Step 1: size-only on the library board (with schedule + 4-year term, no groups) produces no date.
    const sizeOnlyData = verifiedBoardSizesForState(
      {
        schema_version: 1,
        sources: [{ url: 'https://example.test/zz/boards' }],
        sizes: [
          {
            state: ZZ_STATE,
            unit_key: 'census:990004',
            office_type_id: 'special-district-other',
            seats: 3,
            basis: 'official_source',
            source: 0,
            schedule: 'zz_local_odd',
            term: 4,
          },
        ],
        removals: [],
      },
      ZZ_STATE,
    );
    const sizeOnlyApplied = applyVerifiedBoardSizes({
      data: sizeOnlyData,
      offices: base.offices,
      officeRefs: base.officeRefs,
      officePowers: base.officePowers,
      checkedAt: NOW.toISOString(),
    });
    const sizeOnlyBuilt = buildElections({
      refs: [
        ...sizeOnlyApplied.officeRefs.map((ref) => ({
          ref,
          statewide: ref.jurisdiction_key === `state:${ZZ_STATE}`,
        })),
        ...ZZ_KNOWN_REFS.map((ref) => ({ ref, statewide: false })),
      ],
      rules: ZZ_RULES,
      state: ZZ_STATE,
      today: TODAY,
      now: NOW,
      newestRetrievedOn: null,
      heldCycles: new Map(),
    });
    expect(sizeOnlyBuilt.contestsBySlug.get(librarySlug)).toEqual([]);
    expect(sizeOnlyBuilt.yearsUnknown).toBe(baseUnknown + 1);

    // Step 2: groups + schedule + term on both the already-sized fire board (1 + 2 split) and the
    // unscheduled library placeholder (3 + 3 split, schedule without track_set, 4-year term).
    const seatPlanData = verifiedBoardSizesForState(
      {
        schema_version: 1,
        sources: [
          {
            url: 'https://example.test/zz/seat-plan',
            quote: 'Fire board 1 in 2027 and 2 in 2029; Library board 3 in 2027 and 3 in 2029',
          },
        ],
        sizes: [
          {
            state: ZZ_STATE,
            unit_key: 'census:990003',
            office_type_id: 'fire-district-board',
            seats: 3,
            basis: 'official_source',
            source: 0,
            groups: [
              { seats: 1, every: 4, first: 2027 },
              { seats: 2, every: 4, first: 2029 },
            ],
          },
          {
            state: ZZ_STATE,
            unit_key: 'census:990004',
            office_type_id: 'special-district-other',
            seats: 6,
            basis: 'official_source',
            source: 0,
            groups: [
              { seats: 3, every: 4, first: 2027 },
              { seats: 3, every: 4, first: 2029 },
            ],
            schedule: 'zz_local_odd',
            term: 4,
          },
        ],
        removals: [],
      },
      ZZ_STATE,
    );

    const applied = applyVerifiedBoardSizes({
      data: seatPlanData,
      offices: base.offices,
      officeRefs: base.officeRefs,
      officePowers: base.officePowers,
      checkedAt: NOW.toISOString(),
    });
    expect(applied.sized).toBe(1);
    expect(applied.planned).toBe(2);

    const built = buildElections({
      refs: [
        ...applied.officeRefs.map((ref) => ({
          ref,
          statewide: ref.jurisdiction_key === `state:${ZZ_STATE}`,
        })),
        ...ZZ_KNOWN_REFS.map((ref) => ({ ref, statewide: false })),
      ],
      rules: ZZ_RULES,
      state: ZZ_STATE,
      today: TODAY,
      now: NOW,
      newestRetrievedOn: null,
      heldCycles: new Map(),
    });
    const recomputedOffices = recomputeSeatsUpNext(
      applied.offices,
      built.contestsBySlug,
      applied.updatedSlugs,
      TODAY,
    );

    expect(built.yearsUnknown).toBe(baseUnknown - 1);
    expect(built.contestsBySlug.get(fireSlug)?.map((c) => [c.date, c.seatsUp])).toEqual([
      ['2025-11-04', 2],
      ['2027-11-02', 1],
      ['2029-11-06', 2],
    ]);
    expect(built.contestsBySlug.get(librarySlug)?.map((c) => [c.date, c.seatsUp])).toEqual([
      ['2025-11-04', 3],
      ['2027-11-02', 3],
      ['2029-11-06', 3],
    ]);

    const fireOffice = recomputedOffices.find((o) => o.slug === fireSlug);
    const libraryOffice = recomputedOffices.find((o) => o.slug === librarySlug);
    expect(fireOffice?.seats).toBe(3);
    expect(fireOffice?.seats_up_next).toBe(1);
    expect(libraryOffice?.placeholder).toBe(false);
    expect(libraryOffice?.seats).toBe(6);
    expect(libraryOffice?.body_size).toBe(6);
    expect(libraryOffice?.term_years).toBe(4);
    expect(libraryOffice?.seats_up_next).toBe(3);
    expect(libraryOffice?.field_meta['term_years']?.source_url).toBe(
      'https://example.test/zz/seat-plan',
    );
  });

  it('replaces a default template board size and rebuilds staggered elections when replaces_default is true', async () => {
    const base = await expandState(await input());
    const fireSlug = 'zz-fixture-fire-district-board-of-fire-commissioners';

    const overrideData = verifiedBoardSizesForState(
      {
        schema_version: 1,
        sources: [{ url: 'https://example.test/zz/fire-override' }],
        sizes: [
          {
            state: ZZ_STATE,
            unit_key: 'census:990003',
            office_type_id: 'fire-district-board',
            seats: 5,
            basis: 'charter_or_official_record',
            source: 0,
            replaces_default: true,
            groups: [
              { seats: 2, every: 4, first: 2027 },
              { seats: 3, every: 4, first: 2029 },
            ],
            term_years: 4,
          },
        ],
        removals: [],
      },
      ZZ_STATE,
    );

    const applied = applyVerifiedBoardSizes({
      data: overrideData,
      offices: base.offices,
      officeRefs: base.officeRefs,
      officePowers: base.officePowers,
      checkedAt: NOW.toISOString(),
    });
    expect(applied.sized).toBe(1);
    expect(applied.planned).toBe(1);

    const built = buildElections({
      refs: [
        ...applied.officeRefs.map((ref) => ({
          ref,
          statewide: ref.jurisdiction_key === `state:${ZZ_STATE}`,
        })),
        ...ZZ_KNOWN_REFS.map((ref) => ({ ref, statewide: false })),
      ],
      rules: ZZ_RULES,
      state: ZZ_STATE,
      today: TODAY,
      now: NOW,
      newestRetrievedOn: null,
      heldCycles: new Map(),
    });
    const recomputedOffices = recomputeSeatsUpNext(
      applied.offices,
      built.contestsBySlug,
      applied.updatedSlugs,
      TODAY,
    );
    const fireOffice = recomputedOffices.find((o) => o.slug === fireSlug);
    expect(fireOffice?.seats).toBe(5);
    expect(fireOffice?.body_size).toBe(5);
    expect(fireOffice?.seats_up_next).toBe(2);
    expect(built.contestsBySlug.get(fireSlug)?.map((c) => [c.date, c.seatsUp])).toEqual([
      ['2025-11-04', 3],
      ['2027-11-02', 2],
      ['2029-11-06', 3],
    ]);
  });
});
