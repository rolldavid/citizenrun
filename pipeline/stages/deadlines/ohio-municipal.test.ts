import { rulesFor } from '@citizenrun/rules';
import { OHIO_PARTISAN_PLACES } from '@citizenrun/rules/states/oh/municipal-ballot';
import type { BElection } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  COMMISSION_REF,
  ZZ_ELECTIONS,
  ZZ_NOW,
  ZZ_TODAY,
} from '../../__fixtures__/s05/zz-elections.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { deadlinesState } from './deadlines-state.ts';

const city: OfficeRefRow = {
  ...COMMISSION_REF,
  jurisdiction_kind: 'city',
  jurisdiction_key: 'census:209051',
  district_key: 'tiger:place:3935476',
  county_geoid: '39049',
  template_key: 'city-council-at-large',
  office_type_id: 'city-council',
  partisan: null,
  seats: 3,
  schedule: 'oh_municipal_primary',
  track_set: 'oh_partisan',
};

function run(
  patch: Partial<OfficeRefRow>,
  general = false,
  date = general ? '2027-11-02' : '2027-05-04',
) {
  const ref = { ...city, ...patch };
  const sample = ZZ_ELECTIONS[0];
  if (!sample) throw new Error('missing sample');
  const election: BElection = {
    ...sample,
    office_key: ref.slug,
    election_date: date,
    kind: general ? 'general' : 'primary',
    party: general ? null : 'democratic',
  };
  return deadlinesState({
    state: 'OH',
    today: ZZ_TODAY,
    now: ZZ_NOW,
    elections: [election],
    refs: [ref],
    placeholders: new Set(),
    rules: rulesFor('OH'),
    newestRetrievedOn: null,
  });
}

describe('Ohio municipal ballot type and Franklin County primary schedule', () => {
  it('keeps the 49 verified partisan Ohio places on the party route across all years', () => {
    expect(OHIO_PARTISAN_PLACES.size).toBe(49);
    const reynoldsburg = { jurisdiction_key: 'census:172406', seats: 1 };
    const formerWardTemplate = 'city-council-7-wards';
    const ward = {
      ...reynoldsburg,
      template_key: formerWardTemplate,
      district_key: 'parent_fallback:census:172406:ward-4',
    };
    const president = {
      ...reynoldsburg,
      template_key: 'city-council-president',
      office_type_id: 'city-officer',
      district_key: 'tiger:place:3966390',
    };
    for (const office of [city, president, ward]) {
      const primary = run(office);
      expect(primary.counts).toMatchObject({ municipal_confirmed: 1, rule_implausible: 0 });
      expect(primary.tracks.find((t) => t.track === 'party_primary')).toMatchObject({
        fee_cents: 4500,
        signatures: office === ward ? 25 : 50,
        closes_on: '2027-02-03',
        field_meta: {
          fee_cents: {
            source_url: expect.stringContaining('franklincountyohio.gov/'),
            quote: expect.stringContaining('$45.00'),
          },
        },
      });
      expect(run(office, true).tracks.find((t) => t.track === 'independent')).toMatchObject({
        fee_cents: 4500,
        signatures: null,
        closes_on: '2027-05-03',
      });
    }
    // Mismatched Hilliard / Reynoldsburg seats remain withheld.
    for (const patch of [
      { ...ward, district_key: 'parent_fallback:census:172406:ward-5' },
      { ...ward, district_key: 'parent_fallback:census:209051:ward-1' },
      { ...president, seats: 2 },
      { ...ward, jurisdiction_key: 'census:209051' },
      { ...city, district_key: 'tiger:place:3966390' },
      { ...city, partisan: false },
    ]) {
      expect(run(patch).tracks).toEqual([]);
    }
    // Other verified partisan places (e.g. Parma, Canton, Lorain) keep party primary and
    // independent routes in both 2027 and 2029.
    for (const [unitKey, primaryDate, generalDate] of [
      ['census:194867', '2027-05-04', '2027-11-02'], // Parma
      ['census:172618', '2029-05-08', '2029-11-06'], // Canton
      ['census:209074', '2027-05-04', '2027-11-02'], // Lorain
    ] as const) {
      const primary = run({ jurisdiction_key: unitKey }, false, primaryDate);
      expect(
        primary.tracks.some((t) => t.track === 'party_primary'),
        unitKey,
      ).toBe(true);
      const general = run({ jurisdiction_key: unitKey }, true, generalDate);
      expect(
        general.tracks.some((t) => t.track === 'independent'),
        unitKey,
      ).toBe(true);
    }
  });

  it('replaces party routes with the nonpartisan filing window for nonpartisan and unverified places across all years and offices', () => {
    const places: readonly [string, Partial<OfficeRefRow>][] = [
      [
        'Dublin council',
        { jurisdiction_key: 'census:110737', district_key: 'tiger:place:3922694' },
      ],
      [
        'Dayton council',
        { jurisdiction_key: 'census:172543', district_key: 'tiger:place:3921000' },
      ],
      [
        'North Canton mayor',
        {
          jurisdiction_key: 'census:132526',
          template_key: 'city-mayor',
          office_type_id: 'mayor',
        },
      ],
      ['Unverified city', { jurisdiction_key: 'census:990001' }],
    ];
    for (const [label, patch] of places) {
      for (const [primaryDate, generalDate, expectedCloses] of [
        ['2027-05-04', '2027-11-02', '2027-08-04'],
        ['2029-05-08', '2029-11-06', '2029-08-08'],
      ] as const) {
        const primary = run(patch, false, primaryDate);
        expect(primary.counts, `${label} ${primaryDate}`).toMatchObject({
          municipal_conflict: 1,
          rule_implausible: 0,
        });
        expect(primary.tracks, `${label} ${primaryDate}`).toEqual([]);

        const general = run(patch, true, generalDate);
        expect(general.counts, `${label} ${generalDate}`).toMatchObject({
          municipal_nonpartisan: 1,
          rule_implausible: 0,
        });
        expect(
          general.tracks.map((t) => t.track),
          `${label} ${generalDate}`,
        ).toEqual(['nonpartisan', 'write_in']);
        const nonpartisan = general.tracks.find((t) => t.track === 'nonpartisan');
        expect(nonpartisan, `${label} ${generalDate}`).toMatchObject({
          closes_on: expectedCloses,
          closes_time: '16:00',
          fee_cents: null,
          signatures: null,
        });
        expect(nonpartisan?.where_to_file).toContain('county board of elections');
        expect(nonpartisan?.where_to_file).toContain('3 February');
        expect(nonpartisan?.where_to_file).toContain('4 August');
        expect(nonpartisan?.where_to_file).toContain(
          'ask the county board of elections which one applies',
        );
        expect(general.checks.every((c) => c.passed)).toBe(true);
      }
    }
  });

  it('sets Columbus City School District to close 3 February 2027 at 16:00 with 300-900 signatures', () => {
    const columbusSchools: Partial<OfficeRefRow> = {
      slug: 'oh-columbus-city-school-district-board-of-education',
      jurisdiction_kind: 'school_district',
      jurisdiction_key: 'census:172844',
      district_key: 'tiger:unsd:3904380',
      county_geoid: '39049',
      template_key: 'city-board-of-education',
      office_type_id: 'school-board',
      partisan: false,
      seats: 7,
      population: 500_000,
      schedule: 'oh_school',
      track_set: 'oh_nonpartisan',
    };
    const result = run(columbusSchools, true, '2027-11-02');
    expect(result.counts).toMatchObject({ municipal_confirmed: 1, rule_implausible: 0 });
    expect(result.tracks.map((t) => t.track)).toEqual(['nonpartisan', 'write_in']);
    const filing = result.tracks.find((t) => t.track === 'nonpartisan');
    expect(filing).toMatchObject({
      closes_on: '2027-02-03',
      closes_time: '16:00',
      petition_due: '2027-02-03',
      signatures: 300,
      fee_cents: 3000,
      where_to_file: 'Franklin County Board of Elections',
    });
    expect(filing?.quote).toContain('300 to 900');
    expect(filing?.source_url).toContain('franklincountyohio.gov/');
    expect(result.tracks.find((t) => t.track === 'write_in')?.closes_on).toBe('2027-08-23');
  });

  it('applies the 3 February 2027 Franklin County primary schedule to Brice and Whitehall seats', () => {
    const briceBase: Partial<OfficeRefRow> = {
      jurisdiction_key: 'census:172409',
      district_key: 'tiger:place:3908532',
      population: 140,
      partisan: false,
      schedule: 'oh_municipal_general',
      track_set: 'oh_nonpartisan',
    };
    for (const patch of [
      { template_key: 'village-council', office_type_id: 'city-council' },
      { template_key: 'village-mayor', office_type_id: 'mayor' },
    ]) {
      const result = run({ ...briceBase, ...patch }, true, '2027-11-02');
      expect(result.counts).toMatchObject({ municipal_confirmed: 1, rule_implausible: 0 });
      expect(result.tracks.find((t) => t.track === 'nonpartisan')).toMatchObject({
        closes_on: '2027-02-03',
        closes_time: '16:00',
        signatures: 10,
        fee_cents: 3000,
        where_to_file: 'Franklin County Board of Elections',
      });
      expect(result.tracks.find((t) => t.track === 'write_in')?.closes_on).toBe('2027-08-23');
    }
    // Other villages under 2,000 keep the statutory August deadline.
    expect(
      run(
        {
          ...briceBase,
          jurisdiction_key: 'census:110738',
          district_key: 'tiger:place:3933740',
          template_key: 'village-council',
          office_type_id: 'city-council',
        },
        true,
        '2027-11-02',
      ).tracks.find((t) => t.track === 'nonpartisan'),
    ).toMatchObject({ closes_on: '2027-08-04', fee_cents: 3000 });

    // Whitehall (6 seats across mayor, director of law, president of council, at-large council).
    for (const patch of [
      { template_key: 'city-council-at-large', office_type_id: 'city-council', seats: 3 },
      { template_key: 'city-council-president', office_type_id: 'city-officer', seats: 1 },
      { template_key: 'city-mayor', office_type_id: 'mayor', seats: 1 },
      { template_key: 'city-director-of-law', office_type_id: 'city-officer', seats: 1 },
    ]) {
      const office = {
        ...patch,
        jurisdiction_key: 'census:209054',
        district_key: 'tiger:place:3984742',
      };
      expect(run(office, false, '2027-05-04').tracks).toEqual([]);
      const general = run(office, true, '2027-11-02');
      expect(general.tracks.find((t) => t.track === 'nonpartisan')).toMatchObject({
        closes_on: '2027-02-03',
        closes_time: '16:00',
        signatures: 30,
        where_to_file: 'Franklin County Board of Elections',
      });
      expect(general.tracks.find((t) => t.track === 'write_in')?.closes_on).toBe('2027-08-23');
    }
  });

  it('keeps Warren, Niles, Girard, Hubbard, Lordstown, McDonald, Newton Falls, and Fostoria on Feb 3 primary with Trumbull fees/signatures and Newton Falls charter nonpartisan deadline', () => {
    // Trumbull County cities: $45 fee; 50-150 signatures citywide, 25-75 by ward; closes 2027-02-03 16:00.
    for (const unitKey of [
      'census:172636', // Warren
      'census:132532', // Niles
      'census:209100', // Girard
      'census:194842', // Hubbard
    ]) {
      const citywide = run(
        { jurisdiction_key: unitKey, county_geoid: '39155', template_key: 'city-council-at-large' },
        false,
        '2027-05-04',
      );
      expect(
        citywide.tracks.find((t) => t.track === 'party_primary'),
        unitKey,
      ).toMatchObject({
        closes_on: '2027-02-03',
        closes_time: '16:00',
        fee_cents: 4500,
        signatures: 50,
      });

      const wardTemplate = 'city-council-4-wards';
      const ward = run(
        {
          jurisdiction_key: unitKey,
          county_geoid: '39155',
          template_key: wardTemplate,
          district_key: `parent_fallback:${unitKey}:ward-1`,
        },
        false,
        '2027-05-04',
      );
      expect(
        ward.tracks.find((t) => t.track === 'party_primary'),
        `${unitKey} ward`,
      ).toMatchObject({
        closes_on: '2027-02-03',
        closes_time: '16:00',
        fee_cents: 4500,
        signatures: 25,
      });
    }

    // Trumbull County villages: $30 fee; 50-150 signatures; closes 2027-02-03 16:00.
    for (const unitKey of [
      'census:110816', // Lordstown village
      'census:172634', // McDonald village
      'census:202339', // Newton Falls village
    ]) {
      const primary = run(
        {
          jurisdiction_key: unitKey,
          county_geoid: '39155',
          template_key: 'larger-village-council',
          population: 3500,
        },
        false,
        '2027-05-04',
      );
      expect(
        primary.tracks.find((t) => t.track === 'party_primary'),
        unitKey,
      ).toMatchObject({
        closes_on: '2027-02-03',
        closes_time: '16:00',
        fee_cents: 3000,
        signatures: 50,
      });
    }

    // Newton Falls charter: candidates without a party also file by 2027-02-03 at 16:00.
    const newtonFallsGeneral = run(
      {
        jurisdiction_key: 'census:202339',
        county_geoid: '39155',
        template_key: 'larger-village-council',
        population: 4536,
      },
      true,
      '2027-11-02',
    );
    expect(newtonFallsGeneral.tracks.find((t) => t.track === 'independent')).toMatchObject({
      closes_on: '2027-02-03',
      closes_time: '16:00',
      fee_cents: 3000,
      signatures: 50,
    });

    // Fostoria (Hancock/Seneca/Wood): confirmed partisan primary closing 2027-02-03 at 16:00.
    const fostoriaPrimary = run(
      { jurisdiction_key: 'census:194852', county_geoid: '39063' },
      false,
      '2027-05-04',
    );
    expect(fostoriaPrimary.tracks.find((t) => t.track === 'party_primary')).toMatchObject({
      closes_on: '2027-02-03',
      closes_time: '16:00',
    });
  });
});
