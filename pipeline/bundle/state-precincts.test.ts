import { describe, expect, it } from 'vitest';
import { precinctMapDistrictName } from '../sources/precinct-keys.ts';
import { emptyRows } from './assemble.ts';
import type { Assembled } from './assemble.ts';
import { registeredMap } from './held-maps.ts';
import { applyPrecinctRamp, isPrecinctOffice } from './merge.ts';
import { checkStatePrecinctMap } from './state-precincts.ts';
import type { StatePrecinctMapCheckSpec } from './state-precincts.ts';
import { district, geometry, office, officeRef } from './testing/rows.ts';

const MI_KEY = 'precinct:MI:26125:WP-125-65440-02004';
const MI_LABEL = 'City of Pontiac, District 2, Precinct 4';
const MI_SPEC: StatePrecinctMapCheckSpec = {
  state: 'MI',
  state_fips: '26',
  expected_count: 1,
  expected_counties: 1,
  replaces_2020_vtd: true,
};

function michiganBundle(): Assembled {
  const rows = emptyRows();
  rows.districts = [
    district(MI_KEY, {
      name: precinctMapDistrictName(MI_LABEL, 2026),
      jurisdiction_key: 'state:MI',
      level: 'special',
    }),
  ];
  const refs = new Map<string, ReturnType<typeof officeRef>>();
  for (const party of ['democratic', 'republican']) {
    for (const county of [false, true]) {
      const unit = `party:MI:26125:${party}`;
      const slug = county ? `mi-${party}-county` : `mi-${party}-pontiac-4`;
      const common = {
        jurisdiction_key: unit,
        district_key: county ? `county_approx:${unit}` : MI_KEY,
        seats: 1,
        partisan: true,
        placeholder: true,
        office_type_id: 'party-precinct-committee',
      };
      rows.offices.push(
        office(slug, {
          ...common,
          title: county
            ? `Oakland County ${party === 'democratic' ? 'Democratic' : 'Republican'} Party Precinct Delegate`
            : `Oakland County ${party === 'democratic' ? 'Democratic' : 'Republican'} Party Precinct Delegate, Precinct ${MI_LABEL}`,
        }),
      );
      refs.set(
        slug,
        officeRef(slug, {
          ...common,
          template_seats: null,
          template_key: 'precinct-delegate',
          ramp: county ? 'county' : 'precinct',
        }),
      );
    }
  }
  return {
    states: [{ state: 'MI', rows, facts: [], origins: new Map(), counts: {} }],
    officeRefs: refs,
    geometry: new Map([['MI', [geometry(MI_KEY)]]]),
    assets: [],
    electorContests: [],
    nationPeople: new Map(),
    givenNameAliases: [],
    powerPhrases: [],
    searchSynonyms: [],
    zipCentroids: [],
  };
}

describe('state-precincts bundle cutover guard', () => {
  it('accepts a complete Michigan 2026 precinct map and routes it through applyPrecinctRamp', () => {
    const bundle = michiganBundle();
    expect(checkStatePrecinctMap(bundle, MI_SPEC, false)).toBe(true);
    const ramped = applyPrecinctRamp(
      bundle,
      ['MI'],
      { offices: 0, states: new Set<string>() },
      100,
      [MI_SPEC],
    );
    const kept = ramped.assembled.states[0]?.rows.offices.filter(isPrecinctOffice) ?? [];
    expect(kept).toHaveLength(2);
    expect(kept.every((o) => o.district_key === MI_KEY)).toBe(true);
  });

  it('refuses mixed 2020 tiger:vtd and 2026 precinct:MI keys in the same run', () => {
    const withOldDistrict = michiganBundle();
    withOldDistrict.states[0]?.rows.districts.push(district('tiger:vtd:26125000001'));
    expect(() => checkStatePrecinctMap(withOldDistrict, MI_SPEC, false)).toThrow(/Mixed 2020 VTD/);

    const withOldGeometry = michiganBundle();
    (withOldGeometry.geometry as Map<string, readonly unknown[]>).set('MI', [
      geometry(MI_KEY),
      geometry('tiger:vtd:26125000001'),
    ]);
    expect(() => checkStatePrecinctMap(withOldGeometry, MI_SPEC, false)).toThrow(/Mixed 2020 VTD/);

    const withOldOffice = michiganBundle();
    withOldOffice.states[0]?.rows.offices.push(
      office('mi-old-vtd', {
        jurisdiction_key: 'party:MI:26125:democratic',
        district_key: 'tiger:vtd:26125000001',
        office_type_id: 'party-precinct-committee',
        partisan: true,
      }),
    );
    expect(() => checkStatePrecinctMap(withOldOffice, MI_SPEC, false)).toThrow(/Mixed 2020 VTD/);
  });

  it('allows a pre-cutover legacy bundle only before admission and blocks silent rollback afterward', () => {
    const legacy = michiganBundle();
    const rows = legacy.states[0]?.rows;
    if (!rows) throw new Error('missing state');
    rows.districts = [district('tiger:vtd:26125000001')];
    rows.offices = [];
    (legacy.geometry as Map<string, readonly unknown[]>).set('MI', [
      geometry('tiger:vtd:26125000001'),
    ]);

    expect(checkStatePrecinctMap(legacy, MI_SPEC, false)).toBe(false);
    expect(() => checkStatePrecinctMap(legacy, MI_SPEC, true)).toThrow(/Mixed 2020 VTD/);
  });

  it('holds the map of one state alone, and stops for it only when nothing is held', () => {
    const broken = () => {
      const bundle = michiganBundle();
      bundle.states[0]?.rows.districts.push(district('tiger:vtd:26125000001'));
      return bundle;
    };
    const carried = {
      offices: 2,
      states: new Set(['MI']),
      precinctMapStates: new Set(['MI']),
    };
    const ramp = (
      previous: Parameters<typeof applyPrecinctRamp>[2],
      hold: boolean,
      spec = MI_SPEC,
    ) => applyPrecinctRamp(broken(), ['MI'], previous, 100, [spec], { holdFailedMaps: hold });
    const keysOf = ({ assembled }: ReturnType<typeof ramp>) => ({
      offices: assembled.states[0]?.rows.offices.map((o) => o.district_key),
      districts: assembled.states[0]?.rows.districts.map((d) => d.source_key),
      geometry: assembled.geometry.get('MI')?.map((g) => g.source_key),
    });

    expect(() => ramp(carried, false)).toThrow(/Mixed 2020 VTD/);
    // The edition before has it: nothing of it is left, for the older rows to come back.
    const back = ramp(carried, true);
    expect(back.heldMaps).toMatchObject([
      { state: 'MI', restore: true, rule: 'Mixed 2020 VTD and current MI precinct map' },
    ]);
    expect(back.heldMaps[0]?.map.name).toBe('MI');
    expect(keysOf(back)).toEqual({ offices: [], districts: [], geometry: [] });
    // No edition has it: the seats stay in their county form.
    const waiting = ramp({ offices: 0, states: new Set() }, true);
    expect(waiting.heldMaps).toMatchObject([{ state: 'MI', restore: false }]);
    expect(keysOf(waiting)).toEqual({
      offices: [
        'county_approx:party:MI:26125:democratic',
        'county_approx:party:MI:26125:republican',
      ],
      districts: [],
      geometry: [],
    });
    expect(waiting.ramp.admitted).toEqual([]);
  });

  it('takes only the listed counties for the map of an entry that lists them', () => {
    const map = registeredMap({ ...MI_SPEC, counties: ['26125'] });
    expect(map.unit('party:MI:26125:democratic')).toBe(true);
    expect(map.unit('party:MI:26001:democratic')).toBe(false);
    expect(map.district(MI_KEY)).toBe(true);
    expect(map.district('tiger:vtd:26125000001')).toBe(true);
    expect(map.district('tiger:vtd:26001000001')).toBe(false);
    expect(registeredMap(MI_SPEC).district('tiger:vtd:26001000001')).toBe(true);
  });

  it('refuses missing parties, missing geometry, or mismatched labels', () => {
    for (const idx of [0, 1, 2, 3]) {
      const missingOffice = michiganBundle();
      missingOffice.states[0]?.rows.offices.splice(idx, 1);
      expect(() => checkStatePrecinctMap(missingOffice, MI_SPEC, true)).toThrow(/Missing MI/);
    }

    const badGeom = michiganBundle();
    (badGeom.geometry as Map<string, readonly unknown[]>).set('MI', [
      geometry(MI_KEY, { lookup_wkb: null }),
    ]);
    expect(() => checkStatePrecinctMap(badGeom, MI_SPEC, true)).toThrow(/Mismatched MI/);

    const badTitle = michiganBundle();
    const firstState = badTitle.states[0];
    const first = firstState?.rows.offices[0];
    if (!firstState || !first) throw new Error('missing office');
    firstState.rows.offices[0] = { ...first, title: 'Oakland Delegate, Precinct Wrong' };
    expect(() => checkStatePrecinctMap(badTitle, MI_SPEC, true)).toThrow(/Unexpected MI/);
  });

  it('enforces county-scoped replacement for partial-state maps (e.g. Broward County FL)', () => {
    const flKey = 'precinct:FL:12011:A003';
    const flSpec: StatePrecinctMapCheckSpec = {
      state: 'FL',
      state_fips: '12',
      expected_count: 1,
      expected_counties: 1,
      counties: ['12011'],
      replaces_2020_vtd: true,
    };
    const rows = emptyRows();
    // Broward uses precinct:FL:12011:A003 while Miami-Dade (12086) keeps its 2020 VTD.
    rows.districts = [
      district(flKey, {
        name: precinctMapDistrictName('A003', 2024),
        jurisdiction_key: 'state:FL',
        level: 'special',
      }),
      district('tiger:vtd:12086000001'),
    ];
    const refs = new Map<string, ReturnType<typeof officeRef>>();
    for (const party of ['democratic', 'republican']) {
      for (const county of [false, true]) {
        const unit = `party:FL:12011:${party}`;
        const slug = county ? `fl-${party}-county` : `fl-${party}-a003`;
        const common = {
          jurisdiction_key: unit,
          district_key: county ? `county_approx:${unit}` : flKey,
          seats: 1,
          partisan: true,
          office_type_id: 'party-precinct-committee',
        };
        rows.offices.push(
          office(slug, {
            ...common,
            title: county ? 'Broward Party Committee' : 'Broward Party Committee, Precinct A003',
          }),
        );
        refs.set(slug, officeRef(slug, { ...common, ramp: county ? 'county' : 'precinct' }));
      }
    }
    const bundle: Assembled = {
      states: [{ state: 'FL', rows, facts: [], origins: new Map(), counts: {} }],
      officeRefs: refs,
      geometry: new Map([['FL', [geometry(flKey), geometry('tiger:vtd:12086000001')]]]),
      assets: [],
      electorContests: [],
      nationPeople: new Map(),
      givenNameAliases: [],
      powerPhrases: [],
      searchSynonyms: [],
      zipCentroids: [],
    };
    // Miami-Dade 2020 VTD is untouched and allowed.
    expect(checkStatePrecinctMap(bundle, flSpec, false)).toBe(true);
    // Adding a Broward 2020 VTD collides with Broward's replacement and throws.
    bundle.states[0]?.rows.districts.push(district('tiger:vtd:12011000001'));
    expect(() => checkStatePrecinctMap(bundle, flSpec, false)).toThrow(/Mixed 2020 VTD/);
  });

  it('validates Indiana 2026 precinct cutover and blocks mixed 2020 VTDs', () => {
    const inKey = 'precinct:IN:18179:1817900010';
    const inSpec: StatePrecinctMapCheckSpec = {
      state: 'IN',
      state_fips: '18',
      expected_count: 1,
      expected_counties: 1,
      replaces_2020_vtd: true,
    };
    const rows = emptyRows();
    rows.districts = [
      district(inKey, {
        name: precinctMapDistrictName('BLUFFTON 2', 2026),
        jurisdiction_key: 'state:IN',
        level: 'special',
      }),
    ];
    const refs = new Map<string, ReturnType<typeof officeRef>>();
    for (const party of ['democratic', 'republican']) {
      for (const county of [false, true]) {
        const unit = `party:IN:18179:${party}`;
        const slug = county ? `in-${party}-county` : `in-${party}-bluffton-2`;
        const common = {
          jurisdiction_key: unit,
          district_key: county ? `county_approx:${unit}` : inKey,
          seats: 1,
          partisan: true,
          placeholder: true,
          office_type_id: 'party-precinct-committee',
        };
        rows.offices.push(
          office(slug, {
            ...common,
            title: county
              ? `Wells County ${party === 'democratic' ? 'Democratic' : 'Republican'} Party Precinct Committeeman`
              : `Wells County ${party === 'democratic' ? 'Democratic' : 'Republican'} Party Precinct Committeeman, Precinct BLUFFTON 2`,
          }),
        );
        refs.set(slug, officeRef(slug, { ...common, ramp: county ? 'county' : 'precinct' }));
      }
    }
    const bundle: Assembled = {
      states: [{ state: 'IN', rows, facts: [], origins: new Map(), counts: {} }],
      officeRefs: refs,
      geometry: new Map([['IN', [geometry(inKey)]]]),
      assets: [],
      electorContests: [],
      nationPeople: new Map(),
      givenNameAliases: [],
      powerPhrases: [],
      searchSynonyms: [],
      zipCentroids: [],
    };
    expect(checkStatePrecinctMap(bundle, inSpec, false)).toBe(true);
    bundle.states[0]?.rows.districts.push(district('tiger:vtd:18179000001'));
    expect(() => checkStatePrecinctMap(bundle, inSpec, false)).toThrow(/Mixed 2020 VTD/);
  });

  it('validates Idaho four-party cutover and Ohio Franklin County county-level exclusion', () => {
    const idKey = 'precinct:ID:16001:2209';
    const idSpec: StatePrecinctMapCheckSpec = {
      state: 'ID',
      state_fips: '16',
      expected_count: 1,
      expected_counties: 1,
      replaces_2020_vtd: true,
      parties: ['constitution', 'democratic', 'libertarian', 'republican'],
    };
    const idRows = emptyRows();
    idRows.districts = [
      district(idKey, {
        name: precinctMapDistrictName('2209', 2024),
        jurisdiction_key: 'state:ID',
        level: 'special',
      }),
    ];
    const idRefs = new Map<string, ReturnType<typeof officeRef>>();
    for (const party of ['constitution', 'democratic', 'libertarian', 'republican']) {
      for (const county of [false, true]) {
        const unit = `party:ID:16001:${party}`;
        const slug = county ? `id-${party}-county` : `id-${party}-2209`;
        const common = {
          jurisdiction_key: unit,
          district_key: county ? `county_approx:${unit}` : idKey,
          seats: 1,
          partisan: true,
          office_type_id: 'party-precinct-committee',
        };
        idRows.offices.push(
          office(slug, {
            ...common,
            title: county
              ? `Ada County ${party} Party Precinct Committeeman`
              : `Ada County ${party} Party Precinct Committeeman, Precinct 2209`,
          }),
        );
        idRefs.set(slug, officeRef(slug, { ...common, ramp: county ? 'county' : 'precinct' }));
      }
    }
    const idBundle: Assembled = {
      states: [{ state: 'ID', rows: idRows, facts: [], origins: new Map(), counts: {} }],
      officeRefs: idRefs,
      geometry: new Map([['ID', [geometry(idKey)]]]),
      assets: [],
      electorContests: [],
      givenNameAliases: [],
      powerPhrases: [],
      searchSynonyms: [],
      zipCentroids: [],
      nationPeople: new Map(),
    };
    expect(checkStatePrecinctMap(idBundle, idSpec, false)).toBe(true);

    // Ohio: Trumbull (39155) expands per precinct while Franklin (39049) keeps county_approx.
    const ohTrumbullKey = 'precinct:OH:39155:BAZETTA_TWP_B';
    const ohFranklinKey = 'precinct:OH:39049:COLUMBUS_01_A';
    const ohSpec: StatePrecinctMapCheckSpec = {
      state: 'OH',
      state_fips: '39',
      expected_count: 2,
      expected_counties: 2,
      replaces_2020_vtd: true,
      excludePerPrecinctCounties: ['39049'],
    };
    const ohRows = emptyRows();
    ohRows.districts = [
      district(ohTrumbullKey, {
        name: precinctMapDistrictName('BAZETTA TWP B', 2024),
        jurisdiction_key: 'state:OH',
        level: 'special',
      }),
      district(ohFranklinKey, {
        name: precinctMapDistrictName('COLUMBUS 01-A', 2024),
        jurisdiction_key: 'state:OH',
        level: 'special',
      }),
    ];
    const ohRefs = new Map<string, ReturnType<typeof officeRef>>();
    for (const party of ['democratic', 'republican']) {
      for (const county of [false, true]) {
        const unit = `party:OH:39155:${party}`;
        const slug = county ? `oh-39155-${party}-county` : `oh-39155-${party}-baz-b`;
        const common = {
          jurisdiction_key: unit,
          district_key: county ? `county_approx:${unit}` : ohTrumbullKey,
          seats: 1,
          partisan: true,
          office_type_id: 'party-precinct-committee',
        };
        ohRows.offices.push(
          office(slug, {
            ...common,
            title: county
              ? `Trumbull County ${party} Party County Central Committee Member`
              : `Trumbull County ${party} Party County Central Committee Member, Precinct BAZETTA TWP B`,
          }),
        );
        ohRefs.set(slug, officeRef(slug, { ...common, ramp: county ? 'county' : 'precinct' }));
      }
      const franklinUnit = `party:OH:39049:${party}`;
      const fSlug = `oh-39049-${party}-county`;
      const fCommon = {
        jurisdiction_key: franklinUnit,
        district_key: `county_approx:${franklinUnit}`,
        seats: 1,
        partisan: true,
        office_type_id: 'party-precinct-committee',
      };
      ohRows.offices.push(
        office(fSlug, {
          ...fCommon,
          title: `Franklin County ${party} Party County Central Committee Member`,
        }),
      );
      ohRefs.set(fSlug, officeRef(fSlug, { ...fCommon }));
    }
    const ohBundle: Assembled = {
      states: [{ state: 'OH', rows: ohRows, facts: [], origins: new Map(), counts: {} }],
      officeRefs: ohRefs,
      geometry: new Map([['OH', [geometry(ohTrumbullKey), geometry(ohFranklinKey)]]]),
      assets: [],
      electorContests: [],
      givenNameAliases: [],
      powerPhrases: [],
      searchSynonyms: [],
      zipCentroids: [],
      nationPeople: new Map(),
    };
    expect(checkStatePrecinctMap(ohBundle, ohSpec, false)).toBe(true);
    ohBundle.states[0]?.rows.districts.push(district('tiger:vtd:39155000001'));
    expect(() => checkStatePrecinctMap(ohBundle, ohSpec, false)).toThrow(/Mixed 2020 VTD/);
  });

  it('supports Montana 2026 precinct maps with two per-precinct offices (Male and Female) per party', () => {
    const mtKey = 'precinct:MT:30093:12.10N';
    const mtSpec: StatePrecinctMapCheckSpec = {
      state: 'MT',
      state_fips: '30',
      expected_count: 1,
      expected_counties: 1,
      replaces_2020_vtd: true,
      officesPerPrecinct: 2,
    };
    const mtRows = emptyRows();
    mtRows.districts = [
      district(mtKey, {
        name: precinctMapDistrictName('12.10N', 2026),
        jurisdiction_key: 'state:MT',
        level: 'special',
      }),
    ];
    const mtRefs = new Map<string, ReturnType<typeof officeRef>>();
    for (const party of ['democratic', 'republican']) {
      for (const sex of ['male', 'female'] as const) {
        const sexTitle = sex === 'male' ? 'Male' : 'Female';
        for (const county of [false, true]) {
          const unit = `party:MT:30093:${party}`;
          const slug = county
            ? `mt-30093-${party}-${sex}-county`
            : `mt-30093-${party}-${sex}-12-10n`;
          const common = {
            jurisdiction_key: unit,
            district_key: county ? `county_approx:${unit}` : mtKey,
            seats: 1,
            partisan: true,
            office_type_id: 'party-precinct-committee',
          };
          mtRows.offices.push(
            office(slug, {
              ...common,
              title: county
                ? `Silver Bow County ${party} Party Precinct Committee Representative (${sexTitle})`
                : `Silver Bow County ${party} Party Precinct Committee Representative (${sexTitle}), Precinct 12.10N`,
            }),
          );
          mtRefs.set(slug, officeRef(slug, { ...common, ramp: county ? 'county' : 'precinct' }));
        }
      }
    }
    const mtBundle: Assembled = {
      states: [{ state: 'MT', rows: mtRows, facts: [], origins: new Map(), counts: {} }],
      officeRefs: mtRefs,
      geometry: new Map([['MT', [geometry(mtKey)]]]),
      assets: [],
      electorContests: [],
      givenNameAliases: [],
      powerPhrases: [],
      searchSynonyms: [],
      zipCentroids: [],
      nationPeople: new Map(),
    };
    expect(checkStatePrecinctMap(mtBundle, mtSpec, false)).toBe(true);
    // Dropping one of the two sex-specific offices must fail completeness.
    mtBundle.states[0]?.rows.offices.pop();
    expect(() => checkStatePrecinctMap(mtBundle, mtSpec, false)).toThrow(/Missing MT/);
  });

  it('enforces county-scoped replacement for Sedgwick County KS while leaving other KS counties on 2020 VTDs', () => {
    const ksKey = 'precinct:KS:20173:DB346';
    const ksSpec: StatePrecinctMapCheckSpec = {
      state: 'KS',
      state_fips: '20',
      expected_count: 1,
      expected_counties: 1,
      counties: ['20173'],
      replaces_2020_vtd: true,
    };
    const rows = emptyRows();
    // Sedgwick (20173) uses precinct:KS:20173:DB346 while Wyandotte (20209) keeps its 2020 VTD.
    rows.districts = [
      district(ksKey, {
        name: precinctMapDistrictName('DB346', 2026),
        jurisdiction_key: 'state:KS',
        level: 'special',
      }),
      district('tiger:vtd:20209000001'),
    ];
    const refs = new Map<string, ReturnType<typeof officeRef>>();
    for (const party of ['democratic', 'republican']) {
      for (const county of [false, true]) {
        const unit = `party:KS:20173:${party}`;
        const slug = county ? `ks-${party}-county` : `ks-${party}-db346`;
        const common = {
          jurisdiction_key: unit,
          district_key: county ? `county_approx:${unit}` : ksKey,
          seats: 2,
          partisan: true,
          office_type_id: 'party-precinct-committee',
        };
        rows.offices.push(
          office(slug, {
            ...common,
            title: county
              ? `Sedgwick County ${party === 'democratic' ? 'Democratic' : 'Republican'} Party Precinct Committee Member`
              : `Sedgwick County ${party === 'democratic' ? 'Democratic' : 'Republican'} Party Precinct Committee Member, Precinct DB346`,
          }),
        );
        refs.set(slug, officeRef(slug, { ...common, ramp: county ? 'county' : 'precinct' }));
      }
    }
    const bundle: Assembled = {
      states: [{ state: 'KS', rows, facts: [], origins: new Map(), counts: {} }],
      officeRefs: refs,
      geometry: new Map([['KS', [geometry(ksKey), geometry('tiger:vtd:20209000001')]]]),
      assets: [],
      electorContests: [],
      givenNameAliases: [],
      powerPhrases: [],
      searchSynonyms: [],
      zipCentroids: [],
      nationPeople: new Map(),
    };
    expect(checkStatePrecinctMap(bundle, ksSpec, false)).toBe(true);
    // Adding a Sedgwick 2020 VTD collides with Sedgwick's replacement and throws.
    bundle.states[0]?.rows.districts.push(district('tiger:vtd:20173000001'));
    expect(() => checkStatePrecinctMap(bundle, ksSpec, false)).toThrow(/Mixed 2020 VTD/);
  });

  it('enforces five-party replacement for Arizona and county-scoped replacement for New Jersey (keeping Sussex 34037 on 2020 VTD)', () => {
    const azKey = 'precinct:AZ:04013:0159';
    const azSpec: StatePrecinctMapCheckSpec = {
      state: 'AZ',
      state_fips: '04',
      expected_count: 1,
      expected_counties: 1,
      replaces_2020_vtd: true,
      parties: ['democratic', 'green', 'libertarian', 'no_labels', 'republican'],
    };
    const azRows = emptyRows();
    azRows.districts = [
      district(azKey, {
        name: precinctMapDistrictName('0159', 2024),
        jurisdiction_key: 'state:AZ',
        level: 'special',
      }),
    ];
    const azRefs = new Map<string, ReturnType<typeof officeRef>>();
    for (const party of ['democratic', 'green', 'libertarian', 'no_labels', 'republican']) {
      for (const county of [false, true]) {
        const unit = `party:AZ:04013:${party}`;
        const slug = county ? `az-${party}-county` : `az-${party}-0159`;
        const common = {
          jurisdiction_key: unit,
          district_key: county ? `county_approx:${unit}` : azKey,
          seats: 1,
          partisan: true,
          office_type_id: 'party-precinct-committee',
        };
        azRows.offices.push(
          office(slug, {
            ...common,
            title: county
              ? `Maricopa County ${party} Precinct Committeeman`
              : `Maricopa County ${party} Precinct Committeeman, Precinct 0159`,
          }),
        );
        azRefs.set(slug, officeRef(slug, { ...common, ramp: county ? 'county' : 'precinct' }));
      }
    }
    const azBundle: Assembled = {
      states: [{ state: 'AZ', rows: azRows, facts: [], origins: new Map(), counts: {} }],
      officeRefs: azRefs,
      geometry: new Map([['AZ', [geometry(azKey)]]]),
      assets: [],
      electorContests: [],
      givenNameAliases: [],
      powerPhrases: [],
      searchSynonyms: [],
      zipCentroids: [],
      nationPeople: new Map(),
    };
    expect(checkStatePrecinctMap(azBundle, azSpec, false)).toBe(true);

    const njKey = 'precinct:NJ:34001:Egg_Harbor_Township_Ward_00_District_22';
    const njSpec: StatePrecinctMapCheckSpec = {
      state: 'NJ',
      state_fips: '34',
      expected_count: 1,
      expected_counties: 1,
      counties: ['34001'],
      replaces_2020_vtd: true,
    };
    const njRows = emptyRows();
    // Atlantic (34001) uses precinct:NJ: while Sussex (34037) keeps its reviewed 2020 VTD.
    njRows.districts = [
      district(njKey, {
        name: precinctMapDistrictName('Egg Harbor Township Ward 00 District 22', 2024),
        jurisdiction_key: 'state:NJ',
        level: 'special',
      }),
      district('tiger:vtd:34037000001'),
    ];
    const njRefs = new Map<string, ReturnType<typeof officeRef>>();
    for (const party of ['democratic', 'republican']) {
      for (const county of [false, true]) {
        const unit = `party:NJ:34001:${party}`;
        const slug = county ? `nj-${party}-county` : `nj-${party}-eht-22`;
        const common = {
          jurisdiction_key: unit,
          district_key: county ? `county_approx:${unit}` : njKey,
          seats: 1,
          partisan: true,
          office_type_id: 'party-precinct-committee',
        };
        njRows.offices.push(
          office(slug, {
            ...common,
            title: county
              ? `Atlantic County ${party} County Committee Member`
              : `Atlantic County ${party} County Committee Member, Precinct Egg Harbor Township Ward 00 District 22`,
          }),
        );
        njRefs.set(slug, officeRef(slug, { ...common, ramp: county ? 'county' : 'precinct' }));
      }
    }
    const njBundle: Assembled = {
      states: [{ state: 'NJ', rows: njRows, facts: [], origins: new Map(), counts: {} }],
      officeRefs: njRefs,
      geometry: new Map([['NJ', [geometry(njKey), geometry('tiger:vtd:34037000001')]]]),
      assets: [],
      electorContests: [],
      givenNameAliases: [],
      powerPhrases: [],
      searchSynonyms: [],
      zipCentroids: [],
      nationPeople: new Map(),
    };
    expect(checkStatePrecinctMap(njBundle, njSpec, false)).toBe(true);
    njBundle.states[0]?.rows.districts.push(district('tiger:vtd:34001000001'));
    expect(() => checkStatePrecinctMap(njBundle, njSpec, false)).toThrow(/Mixed 2020 VTD/);
  });
});
