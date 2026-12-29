import { njRules } from '@citizenrun/rules/states/nj';
import { describe, expect, it } from 'vitest';
import { jurisdiction, officeRef } from '../../bundle/testing/rows.ts';
import { buildElections } from '../../stages/expand/elections.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  deriveNjElecCycles,
  isAmbiguousNjTownship,
  njElecCycleWindow,
  njElecDerivedCycles,
  njMayorTermYears,
  normalizeNjCountyLocation,
  normalizeNjMunicipalityExact,
  normalizeNjMunicipalityStem,
  parseNjElecEntityCsv,
  readStoredNjElecCycles,
  resolveNjMayorTermFromRegister,
  writeStoredNjElecCycles,
} from './nj-elec-cycles.ts';
import type { NjElecEntityRecord } from './nj-elec-cycles.ts';

describe('NJ ELEC state finance register cycle dating', () => {
  it('computes the four-year completed regular election window around November election day', () => {
    expect(njElecCycleWindow('2026-12-26')).toEqual([2023, 2024, 2025, 2026]);
    expect(njElecCycleWindow('2027-01-01')).toEqual([2023, 2024, 2025, 2026]);
    expect(njElecCycleWindow('2027-11-01')).toEqual([2023, 2024, 2025, 2026]);
    expect(njElecCycleWindow('2027-11-02')).toEqual([2024, 2025, 2026, 2027]);
  });

  it('never drops the word county when matching county or municipal locations', () => {
    expect(normalizeNjCountyLocation('BERGEN COUNTY')).toBe('Bergen County');
    expect(normalizeNjCountyLocation('CAPE MAY COUNTY')).toBe('Cape May County');
    expect(normalizeNjCountyLocation('BERGEN')).toBeNull();
    expect(normalizeNjCountyLocation('ATLANTIC CITY')).toBeNull();

    // Municipal stem normalization explicitly refuses strings containing "county".
    expect(normalizeNjMunicipalityStem('Bergen County')).toBe('');
    expect(normalizeNjMunicipalityStem('ATLANTIC COUNTY')).toBe('');
    expect(normalizeNjMunicipalityExact('PEAPACK & GLADSTONE BOROUGH')).toBe(
      'peapack and gladstone borough',
    );
    expect(normalizeNjMunicipalityStem('WOODLAND PARK (FORMERLY W PATERSON BORO)')).toBe(
      'woodland park',
    );
    expect(normalizeNjMunicipalityStem('City of Orange Township')).toBe('orange');

    // Twelve multi-county townships are flagged ambiguous; Salem City has a 3-year mayoral term.
    expect(isAmbiguousNjTownship('WASHINGTON TOWNSHIP')).toBe(true);
    expect(isAmbiguousNjTownship('Franklin Township')).toBe(true);
    expect(isAmbiguousNjTownship('Stratford Borough')).toBe(false);
    expect(njMayorTermYears('Salem City')).toBe(3);
    expect(njMayorTermYears('Salem city')).toBe(3);
    expect(njMayorTermYears('Stratford Borough')).toBe(4);
  });

  it('parses ELEC entity CSV strictly without PII and skips malformed column widths', async () => {
    const csv = [
      'FIRST_NAME,MIDDLE_INITIAL,LAST_NAME,SUFFIX,NON_IND_NAME,OFFICE,PARTY,LOCATION,ELECTIONYEAR,ELECTIONTYPE',
      'LINDA,,HALL,,,MAYOR,DEMOCRAT,STRATFORD BOROUGH,2023,GENERAL',
      'BAD,ROW,WITH,EXTRA,UNQUOTED,COMMAS,IN,NON_IND,NAME,HERE,2023,GENERAL',
      'JANE,,DOE,,,COUNTY SHERIFF,REPUBLICAN,ATLANTIC COUNTY,2026,GENERAL',
    ].join('\n');
    const parsed = await parseNjElecEntityCsv(csv);
    expect(parsed).toEqual({
      records: [
        { office: 'MAYOR', location: 'STRATFORD BOROUGH', year: 2023, electionType: 'GENERAL' },
        {
          office: 'COUNTY SHERIFF',
          location: 'ATLANTIC COUNTY',
          year: 2026,
          electionType: 'GENERAL',
        },
      ],
      malformed: 1,
    });
    // Missing required column fails cleanly.
    expect(await parseNjElecEntityCsv('OFFICE,LOCATION\nMAYOR,STRATFORD BOROUGH\n')).toBeNull();
  });

  it('dates all 71 county officers, infers 2022->2027 five-year offices, allows 3-year sheriff pairs, and holds conflicts', () => {
    const records: NjElecEntityRecord[] = [
      // Sheriffs with both 2023 and 2026 (3-year cycle -> consistent, next 2029).
      {
        office: 'COUNTY SHERIFF',
        location: 'ATLANTIC COUNTY',
        year: 2023,
        electionType: 'GENERAL',
      },
      {
        office: 'COUNTY SHERIFF',
        location: 'ATLANTIC COUNTY',
        year: 2026,
        electionType: 'GENERAL',
      },
      { office: 'COUNTY SHERIFF', location: 'BERGEN COUNTY', year: 2024, electionType: 'GENERAL' },
      // Five-year offices with a contest in 2023-2026.
      { office: 'COUNTY CLERK', location: 'BERGEN COUNTY', year: 2026, electionType: 'GENERAL' },
      { office: 'COUNTY SURROGATE', location: 'ESSEX COUNTY', year: 2023, electionType: 'GENERAL' },
      {
        office: 'COUNTY REGISTRAR OF DEEDS',
        location: 'ESSEX COUNTY',
        year: 2024,
        electionType: 'GENERAL',
      },
      // Four-year executive with one contest in window.
      {
        office: 'COUNTY EXECUTIVE',
        location: 'MERCER COUNTY',
        year: 2023,
        electionType: 'GENERAL',
      },
      // Conflicting second-year rows must be held (Union Clerk 2025+2026, Hudson Executive 2023+2025).
      { office: 'COUNTY CLERK', location: 'UNION COUNTY', year: 2025, electionType: 'GENERAL' },
      { office: 'COUNTY CLERK', location: 'UNION COUNTY', year: 2026, electionType: 'GENERAL' },
      {
        office: 'COUNTY EXECUTIVE',
        location: 'HUDSON COUNTY',
        year: 2023,
        electionType: 'GENERAL',
      },
      {
        office: 'COUNTY EXECUTIVE',
        location: 'HUDSON COUNTY',
        year: 2025,
        electionType: 'GENERAL',
      },
      // PRIMARY rows must be ignored for regular election cycle dating.
      {
        office: 'COUNTY CLERK',
        location: 'GLOUCESTER COUNTY',
        year: 2025,
        electionType: 'PRIMARY',
      },
      // Bare location without "COUNTY" must never match a county office.
      { office: 'COUNTY CLERK', location: 'WARREN', year: 2024, electionType: 'GENERAL' },
    ];

    const register = deriveNjElecCycles({
      records,
      windowYears: [2023, 2024, 2025, 2026],
      readOn: '2026-12-26',
      checkedAt: '2026-12-26T12:00:00.000Z',
    });

    expect(register.county_officers).toHaveLength(71);

    const findCounty = (county: string, kind: string) =>
      register.county_officers.find((c) => c.county === county && c.kind === kind);

    // 3-year sheriff with [2023, 2026] -> dated to 2026, next 2029.
    expect(findCounty('Atlantic County', 'sheriff')).toMatchObject({
      status: 'dated',
      last_election_year: 2026,
      next_election_year: 2029,
      term_years: 3,
      inferred_from_absent_window: false,
    });

    // Five-year offices absent from 2023-2026 -> inferred last elected 2022, next 2027.
    for (const [county, kind] of [
      ['Gloucester County', 'clerk'],
      ['Warren County', 'clerk'],
      ['Passaic County', 'registrar'],
      ['Union County', 'surrogate'],
    ] as const) {
      expect(findCounty(county, kind), `${county} ${kind}`).toMatchObject({
        status: 'dated',
        last_election_year: 2022,
        next_election_year: 2027,
        term_years: 5,
        inferred_from_absent_window: true,
      });
    }

    // Stray second-year conflicts are held rather than guessed.
    expect(findCounty('Union County', 'clerk')).toMatchObject({
      status: 'held',
      hold_reason: 'multiple_contest_years',
      contest_years: [2025, 2026],
    });
    expect(findCounty('Hudson County', 'executive')).toMatchObject({
      status: 'held',
      hold_reason: 'multiple_contest_years',
      contest_years: [2023, 2025],
    });
  });

  it('dates single-contest mayors, enforces Salem 3-year term, and holds multi-year and multi-county townships', () => {
    const records: NjElecEntityRecord[] = [
      { office: 'MAYOR', location: 'STRATFORD BOROUGH', year: 2023, electionType: 'GENERAL' },
      {
        office: 'MAYOR',
        location: 'RED BANK BOROUGH',
        year: 2023,
        electionType: 'MUNICIPAL - MAY',
      },
      { office: 'MAYOR', location: 'SALEM CITY', year: 2024, electionType: 'GENERAL' },
      {
        office: 'MAYOR',
        location: 'PEAPACK & GLADSTONE BOROUGH',
        year: 2026,
        electionType: 'GENERAL',
      },
      // Clark Township stray second year -> held.
      { office: 'MAYOR', location: 'CLARK TOWNSHIP', year: 2024, electionType: 'GENERAL' },
      { office: 'MAYOR', location: 'CLARK TOWNSHIP', year: 2025, electionType: 'GENERAL' },
      // Multi-county ambiguous township -> always held.
      { office: 'MAYOR', location: 'WASHINGTON TOWNSHIP', year: 2023, electionType: 'GENERAL' },
      // County location in a MAYOR row must never match a municipality.
      { office: 'MAYOR', location: 'BERGEN COUNTY', year: 2023, electionType: 'GENERAL' },
      // Special/primary rows must be ignored.
      {
        office: 'MAYOR',
        location: 'STRATFORD BOROUGH',
        year: 2025,
        electionType: 'SPECIAL (INCLUDES RECALL)',
      },
      { office: 'MAYOR', location: 'STRATFORD BOROUGH', year: 2026, electionType: 'PRIMARY' },
    ];

    const register = deriveNjElecCycles({
      records,
      windowYears: [2023, 2024, 2025, 2026],
      readOn: '2026-12-26',
      checkedAt: '2026-12-26T12:00:00.000Z',
    });

    // Stratford overrides DCA's wrong 2026-12-31 to 2027-12-31.
    expect(
      resolveNjMayorTermFromRegister({
        municipality: 'Stratford Borough',
        dcaTermEnd: '2026-12-31',
        asOf: '2026-07-21',
        register,
      }),
    ).toEqual({
      kind: 'dated',
      termEnd: '2027-12-31',
      electionYear: 2023,
      electionType: 'GENERAL',
      nextElectionYear: 2027,
      matchesDca: false,
      location: 'STRATFORD BOROUGH',
    });

    // Red Bank May 2023 election overrides DCA's wrong 2026-12-31 to 2027-06-30.
    expect(
      resolveNjMayorTermFromRegister({
        municipality: 'Red Bank Borough',
        dcaTermEnd: '2026-12-31',
        asOf: '2026-07-21',
        register,
      }),
    ).toEqual({
      kind: 'dated',
      termEnd: '2027-06-30',
      electionYear: 2023,
      electionType: 'MUNICIPAL - MAY',
      nextElectionYear: 2027,
      matchesDca: false,
      location: 'RED BANK BOROUGH',
    });

    // Salem City mayor serves 3 years (2024 -> 2027, term ends 2027-12-31).
    expect(
      resolveNjMayorTermFromRegister({
        municipality: 'Salem City',
        dcaTermEnd: '2026-12-31',
        asOf: '2026-07-21',
        register,
      }),
    ).toMatchObject({
      kind: 'dated',
      termEnd: '2027-12-31',
      electionYear: 2024,
      nextElectionYear: 2027,
    });

    // Peapack and Gladstone (& -> and) corroborates 2026-12-31 on July 2026 snapshot.
    expect(
      resolveNjMayorTermFromRegister({
        municipality: 'Peapack and Gladstone Borough',
        dcaTermEnd: '2026-12-31',
        asOf: '2026-07-21',
        register,
      }),
    ).toMatchObject({
      kind: 'dated',
      termEnd: '2026-12-31',
      electionYear: 2026,
      matchesDca: true,
    });

    // Clark Township (two contest years) and Washington Township (multi-county) return unknown.
    expect(
      resolveNjMayorTermFromRegister({
        municipality: 'Clark Township',
        dcaTermEnd: '2026-12-31',
        asOf: '2026-07-21',
        register,
      }),
    ).toEqual({ kind: 'unknown', reason: 'multiple_contest_years' });
    expect(
      resolveNjMayorTermFromRegister({
        municipality: 'Washington Township',
        dcaTermEnd: '2026-12-31',
        asOf: '2026-07-21',
        register,
      }),
    ).toEqual({ kind: 'unknown', reason: 'ambiguous_multi_county' });
  });

  it('produces Stage 4 DerivedCycleRows that schedule exact NJ county officer and mayor elections', async () => {
    const register = deriveNjElecCycles({
      records: [
        {
          office: 'COUNTY SURROGATE',
          location: 'ESSEX COUNTY',
          year: 2023,
          electionType: 'GENERAL',
        },
        {
          office: 'COUNTY REGISTRAR OF DEEDS',
          location: 'ESSEX COUNTY',
          year: 2024,
          electionType: 'GENERAL',
        },
        { office: 'COUNTY SHERIFF', location: 'ESSEX COUNTY', year: 2024, electionType: 'GENERAL' },
        { office: 'MAYOR', location: 'STRATFORD BOROUGH', year: 2023, electionType: 'GENERAL' },
        { office: 'MAYOR', location: 'SALEM CITY', year: 2024, electionType: 'GENERAL' },
        { office: 'MAYOR', location: 'WASHINGTON TOWNSHIP', year: 2023, electionType: 'GENERAL' },
      ],
      windowYears: [2023, 2024, 2025, 2026],
      readOn: '2026-12-26',
      checkedAt: '2026-12-26T12:00:00.000Z',
    });

    const units = [
      jurisdiction('census:109037', { name: 'Essex County', kind: 'county', state: 'NJ' }),
      jurisdiction('census:170001', { name: 'Gloucester County', kind: 'county', state: 'NJ' }),
      jurisdiction('census:100432', { name: 'Stratford borough', kind: 'city', state: 'NJ' }),
      jurisdiction('census:101712', { name: 'Salem city', kind: 'city', state: 'NJ' }),
      jurisdiction('census:109999', { name: 'Washington township', kind: 'township', state: 'NJ' }),
    ];

    const refs = [
      // Both Surrogate and Registrar of Deeds share office_type_id 'county-row-other' in Essex!
      officeRef('nj-essex-county-surrogate', {
        jurisdiction_key: 'census:109037',
        jurisdiction_kind: 'county',
        office_type_id: 'county-row-other',
        template_key: 'county-surrogate',
        schedule: 'nj_county_term',
        track_set: 'nj_county_partisan',
        term_years: 5,
      }),
      officeRef('nj-essex-county-registrar', {
        jurisdiction_key: 'census:109037',
        jurisdiction_kind: 'county',
        office_type_id: 'county-row-other',
        template_key: 'county-registrar-of-deeds-essex',
        schedule: 'nj_county_term',
        track_set: 'nj_county_partisan',
        term_years: 5,
      }),
      officeRef('nj-essex-county-sheriff', {
        jurisdiction_key: 'census:109037',
        jurisdiction_kind: 'county',
        office_type_id: 'sheriff',
        template_key: 'county-sheriff',
        schedule: 'nj_county_term',
        track_set: 'nj_county_partisan',
        term_years: 3,
      }),
      officeRef('nj-gloucester-county-clerk', {
        jurisdiction_key: 'census:170001',
        jurisdiction_kind: 'county',
        office_type_id: 'county-clerk',
        template_key: 'county-clerk',
        schedule: 'nj_county_term',
        track_set: 'nj_county_partisan',
        term_years: 5,
      }),
      officeRef('nj-stratford-mayor', {
        jurisdiction_key: 'census:100432',
        jurisdiction_kind: 'city',
        office_type_id: 'mayor',
        template_key: 'borough-mayor',
        schedule: 'nj_muni_general',
        track_set: 'nj_muni_partisan',
        term_years: 4,
      }),
      officeRef('nj-salem-city-mayor', {
        jurisdiction_key: 'census:101712',
        jurisdiction_kind: 'city',
        office_type_id: 'mayor',
        template_key: 'city-mayor',
        schedule: 'nj_muni_general',
        track_set: 'nj_muni_partisan',
        term_years: 4,
      }),
      officeRef('nj-washington-township-mayor', {
        jurisdiction_key: 'census:109999',
        jurisdiction_kind: 'township',
        office_type_id: 'mayor',
        template_key: 'township-mayor',
        schedule: 'nj_muni_general',
        track_set: 'nj_muni_partisan',
        term_years: 4,
      }),
    ];

    const cycles = njElecDerivedCycles({ refs, units, register });
    // Essex Surrogate (2023, 5y) and Essex Registrar (2024, 5y) do not collide!
    expect(cycles.get('nj-essex-county-surrogate')).toMatchObject({ first: 2023, every: 5 });
    expect(cycles.get('nj-essex-county-registrar')).toMatchObject({ first: 2024, every: 5 });
    expect(cycles.get('nj-essex-county-sheriff')).toMatchObject({ first: 2024, every: 3 });
    // Gloucester Clerk absent from 2023-2026 -> 2022, 5y -> next 2027!
    expect(cycles.get('nj-gloucester-county-clerk')).toMatchObject({ first: 2022, every: 5 });
    // Stratford Mayor -> 2023, 4y -> next 2027!
    expect(cycles.get('nj-stratford-mayor')).toMatchObject({ first: 2023, every: 4 });
    // Salem City Mayor -> 2024, 3y -> next 2027!
    expect(cycles.get('nj-salem-city-mayor')).toMatchObject({ first: 2024, every: 3 });
    // Ambiguous Washington Township stays undated even in a partial unit list!
    expect(cycles.has('nj-washington-township-mayor')).toBe(false);

    // Feed into buildElections with njRules to confirm real election dates!
    const built = buildElections({
      refs: refs.map((ref) => ({
        ref: { ...ref, derived_cycle: cycles.get(ref.slug) ?? null },
        statewide: false,
      })),
      rules: njRules,
      state: 'NJ',
      today: '2027-01-01',
      now: new Date('2027-01-01T12:00:00.000Z'),
      newestRetrievedOn: '2026-12-26',
      heldCycles: new Map(),
    });

    const generalDates = (slug: string) =>
      built.elections
        .filter((e) => e.office_key === slug && e.kind === 'general')
        .map((e) => e.election_date);

    expect(generalDates('nj-essex-county-surrogate')).toEqual(['2028-11-07']);
    expect(generalDates('nj-essex-county-registrar')).toEqual(['2029-11-06']);
    expect(generalDates('nj-essex-county-sheriff')).toEqual(['2027-11-02']);
    expect(generalDates('nj-gloucester-county-clerk')).toEqual(['2027-11-02']);
    expect(generalDates('nj-stratford-mayor')).toEqual(['2027-11-02']);
    expect(generalDates('nj-salem-city-mayor')).toEqual(['2027-11-02']);
    expect(generalDates('nj-washington-township-mayor')).toEqual([]);

    // Bucket persistence round-trip.
    const bucket = createMemoryBucket();
    const ctx = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {}),
      now: new Date('2027-01-01T12:00:00.000Z'),
    });
    await writeStoredNjElecCycles(ctx, register);
    expect(await readStoredNjElecCycles(ctx)).toEqual(register);
  });

  it('dates single-class four-year MUNICIPAL OFFICE councils, drops stray unexpired classes, compares May vs November, and holds multi-class boards', () => {
    const many = (
      location: string,
      year: number,
      electionType: 'GENERAL' | 'MUNICIPAL - MAY',
      count: number,
    ): NjElecEntityRecord[] =>
      Array.from({ length: count }, () => ({
        office: 'MUNICIPAL OFFICE',
        location,
        year,
        electionType,
      }));

    const records: NjElecEntityRecord[] = [
      // Whole-board council in November 2026 with a 2-filer unexpired seat in 2024 (like Trenton/Clifton):
      // stray off-year class is dropped, leaving one class -> dated 2026, next 2030.
      ...many('TRENTON CITY', 2026, 'GENERAL', 14),
      ...many('TRENTON CITY', 2024, 'GENERAL', 2),
      // Whole-board May council (e.g. Bayonne): single class in May 2026 -> next 2030.
      ...many('BAYONNE CITY', 2026, 'MUNICIPAL - MAY', 10),
      // Two-class staggered council (substantial filers in both 2024 and 2026) -> held as multiple_classes.
      ...many('STAGGERED CITY', 2024, 'GENERAL', 6),
      ...many('STAGGERED CITY', 2026, 'GENERAL', 6),
      // Mixed May and November major classes -> held as multiple_election_types.
      ...many('MIXED CITY', 2026, 'MUNICIPAL - MAY', 6),
      ...many('MIXED CITY', 2026, 'GENERAL', 6),
      // Ambiguous multi-county township -> always held.
      ...many('WASHINGTON TOWNSHIP', 2026, 'GENERAL', 8),
    ];

    const register = deriveNjElecCycles({
      records,
      windowYears: [2021, 2022, 2023, 2024, 2025, 2026],
      readOn: '2026-12-28',
      checkedAt: '2026-12-28T12:00:00.000Z',
    });

    const findCouncil = (exact: string) => register.councils.find((c) => c.exact_key === exact);
    expect(findCouncil('trenton city')).toMatchObject({
      status: 'dated',
      election_type: 'GENERAL',
      last_election_year: 2026,
      next_election_year: 2030,
      term_years: 4,
    });
    expect(findCouncil('bayonne city')).toMatchObject({
      status: 'dated',
      election_type: 'MUNICIPAL - MAY',
      last_election_year: 2026,
      next_election_year: 2030,
      term_years: 4,
    });
    expect(findCouncil('staggered city')).toMatchObject({
      status: 'held',
      hold_reason: 'multiple_classes',
    });
    expect(findCouncil('mixed city')).toMatchObject({
      status: 'held',
      hold_reason: 'multiple_election_types',
    });
    expect(findCouncil('washington township')).toMatchObject({
      status: 'held',
      hold_reason: 'ambiguous_multi_county',
    });

    const units = [
      jurisdiction('census:900001', { state: 'NJ', kind: 'city', name: 'Trenton city' }),
      jurisdiction('census:900002', { state: 'NJ', kind: 'city', name: 'Bayonne city' }),
      jurisdiction('census:900003', { state: 'NJ', kind: 'city', name: 'Staggered city' }),
    ];
    const refs = [
      officeRef('nj-trenton-city-council', {
        jurisdiction_key: 'census:900001',
        jurisdiction_kind: 'city',
        office_type_id: 'city-council',
        schedule: 'nj_muni_nonpartisan_november',
        term_years: 4,
      }),
      // May entry matched against matching May schedule -> dated.
      officeRef('nj-bayonne-city-council', {
        jurisdiction_key: 'census:900002',
        jurisdiction_kind: 'city',
        office_type_id: 'city-council',
        schedule: 'nj_muni_nonpartisan',
        term_years: 4,
      }),
      // May entry matched against November schedule -> refused (May vs November guard).
      officeRef('nj-bayonne-november-mismatch', {
        jurisdiction_key: 'census:900002',
        jurisdiction_kind: 'city',
        office_type_id: 'city-council',
        schedule: 'nj_muni_general',
        term_years: 4,
      }),
      // Held two-class board -> never dated.
      officeRef('nj-staggered-city-council', {
        jurisdiction_key: 'census:900003',
        jurisdiction_kind: 'city',
        office_type_id: 'city-council',
        schedule: 'nj_muni_general',
        term_years: 4,
      }),
    ];

    const cycles = njElecDerivedCycles({ refs, units, register });
    expect(cycles.get('nj-trenton-city-council')).toMatchObject({ first: 2026, every: 4 });
    expect(cycles.get('nj-bayonne-city-council')).toMatchObject({ first: 2026, every: 4 });
    expect(cycles.has('nj-bayonne-november-mismatch')).toBe(false);
    expect(cycles.has('nj-staggered-city-council')).toBe(false);
  });
});
