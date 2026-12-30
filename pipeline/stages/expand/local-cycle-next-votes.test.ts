import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { rulesFor, type StateRules } from '@citizenrun/rules';
import { BOfficeSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { dataDir } from '../../lib/paths.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { findLostNextVotesAfterBoardSizes } from '../s04-expand.ts';
import {
  applyVerifiedBoardSizes,
  preserveStaggeredNextVoteAfterBoardSizes,
  verifiedBoardSizesForState,
} from './board-sizes.ts';
import {
  NON_SPRING_2027_LOCAL_CYCLES,
  isSpring2027Date,
  nonSpring2027RuleFor,
  resolveLocalNextVote,
} from './local-cycle-next-votes.ts';

function mustRules(state: string): StateRules {
  const rules = rulesFor(state);
  if (rules === null) {
    throw new Error(`Missing rules for ${state}`);
  }
  return rules;
}

const akRules = mustRules('AK');
const coRules = mustRules('CO');
const iaRules = mustRules('IA');
const idRules = mustRules('ID');
const ilRules = mustRules('IL');
const ksRules = mustRules('KS');
const mtRules = mustRules('MT');
const ndRules = mustRules('ND');
const paRules = mustRules('PA');
const txRules = mustRules('TX');
const vtRules = mustRules('VT');
const wiRules = mustRules('WI');

type RawStagger = {
  readonly group: string;
  readonly seats: number;
  readonly every: number;
  readonly first: number;
};

type RawOffice = {
  readonly key: string;
  readonly office_type: string;
  readonly schedule: string | null;
  readonly track_set: string | null;
  readonly term_years?: { readonly value: number } | null;
  readonly stagger?: readonly RawStagger[];
  readonly seats?: {
    readonly count?: { readonly value: number } | null;
    readonly arrangement?: string;
  };
  readonly elected_in_part?: { readonly value: boolean } | null;
  readonly partisan?: { readonly value: boolean } | null;
};

type RawGroup = {
  readonly kind?: string;
  readonly key?: string;
  readonly offices?: readonly RawOffice[];
};

type RawTemplate = {
  readonly government_types?: readonly RawGroup[];
  readonly special_districts?: readonly RawGroup[];
};

const TODAY = '2026-12-27';

function loadTemplateOffices(
  relPath: string,
  section: 'government_types' | 'special_districts',
  groupName: string,
): readonly RawOffice[] {
  const fullPath = join(dataDir(), 'templates', relPath);
  const parsed = parseYaml(readFileSync(fullPath, 'utf8'), fullPath) as RawTemplate;
  const groups = parsed[section] ?? [];
  const offices = groups
    .filter((g) => (g.kind ?? g.key) === groupName)
    .flatMap((g) => g.offices ?? []);
  if (offices.length === 0) {
    throw new Error(`Missing ${section}:${groupName} in ${relPath}`);
  }
  return offices;
}

function toRef(input: {
  readonly state: string;
  readonly jurisdictionKind: OfficeRefRow['jurisdiction_kind'];
  readonly office: RawOffice;
  readonly slugSuffix?: string;
  readonly jurisdictionKey?: string;
  readonly derivedCycle?: OfficeRefRow['derived_cycle'];
}): OfficeRefRow {
  const { state, jurisdictionKind, office, slugSuffix, jurisdictionKey, derivedCycle } = input;
  const seats = office.seats?.count?.value ?? 1;
  const slug = `${state.toLowerCase()}-fixture-${office.key}${slugSuffix ?? ''}`;
  return {
    slug,
    identity: slug,
    jurisdiction_key: jurisdictionKey ?? `census:${state.toLowerCase()}-fixture-001`,
    jurisdiction_kind: jurisdictionKind,
    county_geoid: null,
    population: 2500,
    office_type_id: office.office_type,
    template_key: office.key,
    district_key: `census:${state.toLowerCase()}-fixture-001`,
    seats,
    body_size: office.seats?.count?.value ?? null,
    template_seats: office.seats?.count?.value ?? null,
    seat_count_known: office.seats?.count?.value !== undefined,
    term_years: office.term_years?.value ?? null,
    pay_annual_cents: null,
    pay_range: null,
    stagger: (office.stagger ?? []).map((g) => ({
      group: g.group,
      seats: g.seats,
      every: g.every,
      first: g.first,
    })),
    stagger_group: null,
    ...(office.elected_in_part?.value === true ? { elected_in_part: true as const } : {}),
    schedule: office.schedule,
    track_set: office.track_set,
    partisan: office.partisan?.value ?? null,
    party: null,
    party_selection: null,
    origin: 's04-expand',
    derived_cycle: derivedCycle ?? null,
  };
}

describe('non-spring-2027 local cycle next-vote verification against committed templates', () => {
  it('ensures no Kansas cemetery board shows a vote in 2027 and marks its vote day as not known', () => {
    const offices = loadTemplateOffices(
      'ks/special-districts.yaml',
      'special_districts',
      'cemetery-district',
    );
    expect(offices.length).toBeGreaterThan(0);
    for (const office of offices) {
      const ref = toRef({ state: 'KS', jurisdictionKind: 'special_district', office });
      const resolved = resolveLocalNextVote({ ref, state: 'KS', rules: ksRules, today: TODAY });
      if (office.key === 'clearwater-cemetery-district-trustee') {
        expect(resolved).toEqual({
          nextVoteDate: '2030-11-05',
          dateStatus: 'scheduled',
          inSpring2027Queue: false,
          seatsUp: 1,
          source: 'regular_schedule',
        });
      } else {
        expect(resolved).toEqual({
          nextVoteDate: null,
          dateStatus: 'day_not_known',
          inSpring2027Queue: false,
          seatsUp: null,
          source: 'day_not_known',
        });
      }
      expect(
        ksRules.contests({
          office: {
            ...ref,
            state: 'KS',
            templateKey: office.key,
            officeTypeId: office.office_type,
            jurisdictionKind: 'special_district',
            countyGeoid: null,
            population: 2500,
            termYears: 4,
            staggerGroup: null,
            partisan: false,
            schedule: office.schedule ?? '',
            trackSet: office.track_set ?? '',
            payAnnualCents: null,
            derivedCycle: null,
          },
          year: 2027,
        }),
      ).toEqual([]);
    }
    expect(nonSpring2027RuleFor('KS', 'ks_district_cemetery_meeting')?.dateStatus).toBe(
      'day_not_known',
    );
  });

  it('ensures no Illinois township office shows a vote in 2027 and all resolve to April 2029', () => {
    const municipalTownship = loadTemplateOffices(
      'il/municipal.yaml',
      'government_types',
      'township',
    );
    const countyTownship = loadTemplateOffices('il/counties.yaml', 'government_types', 'township');
    const allTownshipOffices = [...municipalTownship, ...countyTownship];
    expect(allTownshipOffices.map((o) => o.key).sort()).toEqual([
      'highway-commissioner',
      'township-assessor',
      'township-clerk',
      'township-supervisor',
      'township-trustees',
    ]);

    for (const office of allTownshipOffices) {
      const ref = toRef({ state: 'IL', jurisdictionKind: 'township', office });
      const resolved = resolveLocalNextVote({ ref, state: 'IL', rules: ilRules, today: TODAY });
      expect(resolved.inSpring2027Queue, office.key).toBe(false);
      expect(resolved.nextVoteDate?.startsWith('2027-'), office.key).toBe(false);
      expect(resolved.nextVoteDate, office.key).toBe('2029-04-03');
      expect(resolved.dateStatus, office.key).toBe('scheduled');
      expect(resolved.source, office.key).toBe('regular_schedule');
    }
  });

  it('routes Texas water districts to May 2028 without fabricating average seat counts', () => {
    for (const districtKey of [
      'municipal-utility-district',
      'water-control-and-improvement-district',
      'fresh-water-supply-district',
      'drainage-district',
    ]) {
      const offices = loadTemplateOffices(
        'tx/special-districts.yaml',
        'special_districts',
        districtKey,
      );
      for (const office of offices) {
        const ref = toRef({ state: 'TX', jurisdictionKind: 'special_district', office });
        const resolved = resolveLocalNextVote({ ref, state: 'TX', rules: txRules, today: TODAY });
        if (office.key === 'municipal-utility-district-directors-odd-year') {
          expect(resolved.inSpring2027Queue, districtKey).toBe(true);
          expect(resolved.nextVoteDate, districtKey).toBe('2027-05-01');
          expect(resolved.seatsUp, districtKey).toBeNull();
          continue;
        }
        expect(resolved.inSpring2027Queue, districtKey).toBe(false);
        expect(resolved.nextVoteDate, districtKey).toBe('2028-05-06');
        // Board-level average share_up is never turned into a fabricated seat count.
        expect(resolved.seatsUp, districtKey).toBeNull();
      }
    }
  });

  it('routes Wisconsin county boards to April 2028 and Illinois county boards out of 2027', () => {
    const wiCountyOffices = loadTemplateOffices(
      'wi/counties.yaml',
      'government_types',
      'county',
    ).filter((o) => o.schedule === 'wi_county_board');
    expect(wiCountyOffices).toHaveLength(2);
    for (const office of wiCountyOffices) {
      const ref = toRef({ state: 'WI', jurisdictionKind: 'county', office });
      const resolved = resolveLocalNextVote({ ref, state: 'WI', rules: wiRules, today: TODAY });
      expect(resolved.inSpring2027Queue, office.key).toBe(false);
      expect(resolved.nextVoteDate, office.key).toBe('2028-04-04');
    }

    const ilCountyBoards = loadTemplateOffices(
      'il/counties.yaml',
      'government_types',
      'county',
    ).filter((o) => o.key === 'cook-county-board' || o.key === 'county-board');
    expect(ilCountyBoards).toHaveLength(2);
    for (const office of ilCountyBoards) {
      const ref = toRef({ state: 'IL', jurisdictionKind: 'county', office });
      const resolved = resolveLocalNextVote({ ref, state: 'IL', rules: ilRules, today: TODAY });
      expect(resolved.inSpring2027Queue, office.key).toBe(false);
      expect(resolved.nextVoteDate?.startsWith('2027-') ?? false, office.key).toBe(false);
    }
  });

  it('routes Idaho November districts and school boards to November 2027 without guessing unstaggered zones', () => {
    for (const districtKey of [
      'fire-protection-district',
      'soil-water-conservation-district',
      'cemetery-maintenance-district',
      'recreation-district',
    ]) {
      const offices = loadTemplateOffices(
        'id/special-districts.yaml',
        'special_districts',
        districtKey,
      );
      for (const office of offices) {
        const ref = toRef({ state: 'ID', jurisdictionKind: 'special_district', office });
        const resolved = resolveLocalNextVote({ ref, state: 'ID', rules: idRules, today: TODAY });
        expect(resolved.inSpring2027Queue, districtKey).toBe(false);
        expect(resolved.nextVoteDate, districtKey).toBe('2027-11-02');
        expect(resolved.seatsUp, districtKey).toBeNull();
      }
    }

    const idSchools = loadTemplateOffices('id/schools.yaml', 'government_types', 'school_district');
    const schoolBoard = idSchools.find((o) => o.key === 'school-board');
    if (schoolBoard === undefined) {
      throw new Error('Missing school-board template');
    }
    // Unsized board template resolves to November 2, 2027 with seatsUp null (never fabricated).
    const unsizedBoard = toRef({
      state: 'ID',
      jurisdictionKind: 'school_district',
      office: schoolBoard,
    });
    expect(
      resolveLocalNextVote({ ref: unsizedBoard, state: 'ID', rules: idRules, today: TODAY }),
    ).toEqual({
      nextVoteDate: '2027-11-02',
      dateStatus: 'scheduled',
      inSpring2027Queue: false,
      seatsUp: null,
      source: 'regular_schedule',
    });
    // A single trustee zone without per-zone cycle proof stays day_not_known (never guessed from an average).
    const unanchoredZone: OfficeRefRow = {
      ...unsizedBoard,
      seats: 1,
      seat_count_known: true,
    };
    expect(
      resolveLocalNextVote({ ref: unanchoredZone, state: 'ID', rules: idRules, today: TODAY }),
    ).toEqual({
      nextVoteDate: null,
      dateStatus: 'day_not_known',
      inSpring2027Queue: false,
      seatsUp: null,
      source: 'day_not_known',
    });
    // With a grounded zone cycle, the zone resolves to November 2, 2027 (never May 2027).
    const anchoredZone: OfficeRefRow = {
      ...unanchoredZone,
      derived_cycle: {
        first: 2023,
        every: 4,
        basis: 'result',
        result_key: 'id:2023:school',
        checked_at: '2026-12-20T00:00:00.000Z',
        citation: {
          citation: 'Idaho Code § 33-503(1)',
          sourceUrl:
            'https://legislature.idaho.gov/statutesrules/idstat/Title33/T33CH5/SECT33-503/',
          quote:
            'The election of school district trustees shall be on the Tuesday following the first Monday in November in odd-numbered years.',
          validFrom: '2025-01-01',
          validTo: null,
        },
      },
    };
    const anchoredResolved = resolveLocalNextVote({
      ref: anchoredZone,
      state: 'ID',
      rules: idRules,
      today: TODAY,
    });
    expect(anchoredResolved.nextVoteDate).toBe('2027-11-02');
    expect(anchoredResolved.inSpring2027Queue).toBe(false);
    expect(anchoredResolved.seatsUp).toBe(1);
  });

  it('keeps North Dakota park districts and cities out of 2027 and allows verified vacancy special elections', () => {
    const ndParks = loadTemplateOffices(
      'nd/special-districts.yaml',
      'special_districts',
      'park-district',
    );
    const ndCities = loadTemplateOffices('nd/municipal.yaml', 'government_types', 'city');
    const checks: readonly [string, OfficeRefRow, StateRules][] = [
      ...ndParks.map((office): [string, OfficeRefRow, StateRules] => [
        office.key,
        toRef({ state: 'ND', jurisdictionKind: 'special_district', office }),
        ndRules,
      ]),
      ...ndCities.map((office): [string, OfficeRefRow, StateRules] => [
        office.key,
        toRef({ state: 'ND', jurisdictionKind: 'city', office }),
        ndRules,
      ]),
    ];
    for (const [label, ref, rules] of checks) {
      const resolved = resolveLocalNextVote({ ref, state: 'ND', rules, today: TODAY });
      expect(resolved.inSpring2027Queue, label).toBe(false);
      expect(resolved.nextVoteDate?.startsWith('2027-') ?? false, label).toBe(false);
    }

    // Vacancy override: a verified special election can fill a vacancy even on a non-spring body.
    const ilSupervisor = loadTemplateOffices(
      'il/municipal.yaml',
      'government_types',
      'township',
    ).find((o) => o.key === 'township-supervisor');
    if (ilSupervisor === undefined) {
      throw new Error('Missing township-supervisor template');
    }
    const vacancyResolved = resolveLocalNextVote({
      ref: toRef({ state: 'IL', jurisdictionKind: 'township', office: ilSupervisor }),
      state: 'IL',
      rules: ilRules,
      today: TODAY,
      specialElectionDate: '2027-04-06',
    });
    expect(vacancyResolved).toEqual({
      nextVoteDate: '2027-04-06',
      dateStatus: 'scheduled',
      inSpring2027Queue: true,
      seatsUp: 1,
      source: 'vacancy_special_election',
    });

    expect(NON_SPRING_2027_LOCAL_CYCLES.map((row) => row.inSpring2027Queue)).not.toContain(true);
    expect(NON_SPRING_2027_LOCAL_CYCLES.map((row) => row.vacancyOverrideAllowed)).not.toContain(
      false,
    );
    expect(
      NON_SPRING_2027_LOCAL_CYCLES.every(
        (row) => row.nextRegularVote === null || !isSpring2027Date(row.nextRegularVote),
      ),
    ).toBe(true);
  });
});

describe('staggered board next-vote restoration and board-size regression guard', () => {
  it('keeps Alaska city council and borough assembly next-vote dates after board-size load', () => {
    const akCouncil = loadTemplateOffices('ak/municipal.yaml', 'government_types', 'city').find(
      (o) => o.key === 'second-class-city-council-small-a-k',
    );
    const akAssembly = loadTemplateOffices('ak/counties.yaml', 'government_types', 'county').find(
      (o) => o.key === 'borough-assembly',
    );
    if (akCouncil === undefined || akAssembly === undefined) {
      throw new Error('Missing Alaska council or assembly template');
    }

    const councilRef: OfficeRefRow = {
      ...toRef({
        state: 'AK',
        jurisdictionKind: 'city',
        office: akCouncil,
        jurisdictionKey: 'census:020001',
      }),
      seats: 1,
      body_size: null,
      seat_count_known: false,
    };
    const assemblyRef: OfficeRefRow = {
      ...toRef({
        state: 'AK',
        jurisdictionKind: 'county',
        office: akAssembly,
        jurisdictionKey: 'census:020002',
      }),
      seats: 1,
      body_size: null,
      seat_count_known: false,
    };

    const beforeCouncil = resolveLocalNextVote({
      ref: councilRef,
      state: 'AK',
      rules: akRules,
      today: TODAY,
    });
    const beforeAssembly = resolveLocalNextVote({
      ref: assemblyRef,
      state: 'AK',
      rules: akRules,
      today: TODAY,
    });
    expect(beforeCouncil.nextVoteDate).toBe('2027-10-05');
    expect(beforeAssembly.nextVoteDate).toBe('2027-10-05');

    const boardSizes = verifiedBoardSizesForState(
      {
        schema_version: 1,
        sources: [{ url: 'https://example.gov/ak-boards' }],
        sizes: [
          {
            state: 'AK',
            unit_key: 'census:020001',
            office_type_id: 'city-council',
            seats: 7,
            basis: 'official_source',
            source: 0,
            grade: 'A',
          },
          {
            state: 'AK',
            unit_key: 'census:020002',
            office_type_id: 'county-commission',
            seats: 7,
            basis: 'official_source',
            source: 0,
            grade: 'A',
          },
        ],
        removals: [],
      },
      'AK',
    );

    const makeOffice = (ref: OfficeRefRow) =>
      BOfficeSchema.parse({
        source_key: ref.slug,
        slug: ref.slug,
        jurisdiction_key: ref.jurisdiction_key,
        district_key: ref.district_key,
        office_type_id: ref.office_type_id,
        title: ref.slug,
        seats: 1,
        body_size: null,
        seats_up_next: null,
        vacant_seats_up_next: null,
        seat_count_known: false,
        term_years: 3,
        term_limit_terms: null,
        partisan: false,
        party_selection: null,
        electorate: null,
        pay_annual_cents: null,
        pay_kind: null,
        pay_amount_cents: null,
        pay_period: null,
        pay_change_note: null,
        benefits: null,
        hours_per_week: null,
        full_time: null,
        meeting_times: null,
        fits_day_job: null,
        filing_fee_cents: null,
        signatures_required: null,
        where_to_file: null,
        eligibility: null,
        placeholder: false,
        field_meta: {},
      });

    const applied = applyVerifiedBoardSizes({
      data: boardSizes,
      checkedAt: '2026-12-30T00:00:00.000Z',
      offices: [makeOffice(councilRef), makeOffice(assemblyRef)],
      officeRefs: [councilRef, assemblyRef],
      officePowers: [],
    });

    expect(applied.sized).toBe(2);
    expect(applied.offices.map((o) => o.seats)).toEqual([7, 7]);
    const lost = findLostNextVotesAfterBoardSizes({
      state: 'AK',
      rules: akRules,
      today: TODAY,
      beforeRefs: [councilRef, assemblyRef],
      afterRefs: applied.officeRefs,
      removedSlugs: applied.removedSlugs,
    });
    expect(lost).toEqual([]);

    for (const ref of applied.officeRefs) {
      const after = resolveLocalNextVote({ ref, state: 'AK', rules: akRules, today: TODAY });
      expect(after.nextVoteDate).toBe('2027-10-05');
      expect(after.seatsUp).toBeNull();
    }
  });

  it('keeps Vermont selectboard next-vote date when a five-seat board size replaces a three-seat default', () => {
    const vtSelectboard = loadTemplateOffices(
      'vt/municipal.yaml',
      'government_types',
      'township',
    ).find((o) => o.key === 'town-selectboard-australian-1');
    if (vtSelectboard === undefined) {
      throw new Error('Missing VT selectboard template');
    }
    const ref = toRef({
      state: 'VT',
      jurisdictionKind: 'township',
      office: vtSelectboard,
      jurisdictionKey: 'census:500001',
    });
    const before = resolveLocalNextVote({ ref, state: 'VT', rules: vtRules, today: TODAY });
    expect(before.nextVoteDate).toBe('2027-03-02');

    const boardSizes = verifiedBoardSizesForState(
      {
        schema_version: 1,
        sources: [{ url: 'https://example.gov/vt-selectboard' }],
        sizes: [
          {
            state: 'VT',
            unit_key: 'census:500001',
            office_type_id: 'township-board',
            seats: 5,
            replaces_default: true,
            basis: 'official_source',
            source: 0,
            grade: 'A',
          },
        ],
        removals: [],
      },
      'VT',
    );

    const office = BOfficeSchema.parse({
      source_key: ref.slug,
      slug: ref.slug,
      jurisdiction_key: ref.jurisdiction_key,
      district_key: ref.district_key,
      office_type_id: ref.office_type_id,
      title: 'Fixture Town Selectboard',
      seats: 3,
      body_size: 3,
      seats_up_next: 1,
      vacant_seats_up_next: null,
      term_years: 3,
      term_limit_terms: null,
      partisan: false,
      party_selection: null,
      electorate: null,
      pay_annual_cents: null,
      pay_kind: null,
      pay_amount_cents: null,
      pay_period: null,
      pay_change_note: null,
      benefits: null,
      hours_per_week: null,
      full_time: null,
      meeting_times: null,
      fits_day_job: null,
      filing_fee_cents: null,
      signatures_required: null,
      where_to_file: null,
      eligibility: null,
      placeholder: false,
      field_meta: {},
    });

    const applied = applyVerifiedBoardSizes({
      data: boardSizes,
      checkedAt: '2026-12-30T00:00:00.000Z',
      offices: [office],
      officeRefs: [ref],
      officePowers: [],
    });

    expect(applied.sized).toBe(1);
    expect(applied.officeRefs[0]?.seats).toBe(5);
    expect(applied.officeRefs[0]?.elected_in_part).toBe(true);
    const after = resolveLocalNextVote({
      ref: applied.officeRefs[0] as OfficeRefRow,
      state: 'VT',
      rules: vtRules,
      today: TODAY,
    });
    expect(after.nextVoteDate).toBe('2027-03-02');
    expect(after.seatsUp).toBeNull();
  });

  it('flags offices that lose a computed next-vote date across a board-size load', () => {
    const akCouncil = loadTemplateOffices('ak/municipal.yaml', 'government_types', 'city').find(
      (o) => o.key === 'second-class-city-council-small-a-k',
    );
    if (akCouncil === undefined) {
      throw new Error('Missing Alaska council template');
    }
    const beforeRef: OfficeRefRow = {
      ...toRef({ state: 'AK', jurisdictionKind: 'city', office: akCouncil }),
      seats: 1,
      body_size: null,
      seat_count_known: false,
    };
    const brokenAfterRef: OfficeRefRow = {
      ...beforeRef,
      seats: 7,
      body_size: 7,
      seat_count_known: true,
    };
    const lost = findLostNextVotesAfterBoardSizes({
      state: 'AK',
      rules: akRules,
      today: TODAY,
      beforeRefs: [beforeRef],
      afterRefs: [brokenAfterRef],
      removedSlugs: new Set(),
    });
    expect(lost).toEqual([
      {
        slug: beforeRef.slug,
        beforeNextVote: '2027-10-05',
        schedule: 'ak_muni_regular',
        templateKey: 'second-class-city-council-small-a-k',
      },
    ]);
  });

  it('preserves AK, IA, and CO graduated placeholder multi-seat boards via elected_in_part without affecting non-staggered boards or masking 1-seat regressions', () => {
    const akCouncil = loadTemplateOffices('ak/municipal.yaml', 'government_types', 'city').find(
      (o) => o.key === 'second-class-city-council-small-a-k',
    );
    const iaSupervisors = loadTemplateOffices(
      'ia/counties.yaml',
      'government_types',
      'county',
    ).find((o) => o.key === 'county-commission-placeholder');
    const coDistrict = loadTemplateOffices(
      'co/special-districts.yaml',
      'special_districts',
      'fire-protection-district',
    ).find((o) => o.key === 'fire-protection-district-board');
    if (akCouncil === undefined || iaSupervisors === undefined || coDistrict === undefined) {
      throw new Error('Missing AK, IA, or CO placeholder template');
    }

    // Placeholders start with term_years: null, stagger: [], and no seat_count_known/elected_in_part.
    const toPlaceholderRef = (
      state: string,
      jurisdictionKind: OfficeRefRow['jurisdiction_kind'],
      office: RawOffice,
    ): OfficeRefRow => {
      const base = { ...toRef({ state, jurisdictionKind, office }) };
      delete base.seat_count_known;
      delete base.elected_in_part;
      return {
        ...base,
        seats: 1,
        body_size: null,
        term_years: null,
        stagger: [],
      };
    };

    const akBefore = toPlaceholderRef('AK', 'city', akCouncil);
    const akAfterRaw: OfficeRefRow = { ...akBefore, seats: 7, body_size: 7, term_years: 3 };
    const akPreserved = preserveStaggeredNextVoteAfterBoardSizes({
      state: 'AK',
      rules: akRules,
      today: TODAY,
      beforeRefs: [akBefore],
      afterRefs: [akAfterRaw],
      updatedSlugs: new Set([akBefore.slug]),
    });
    expect(akPreserved.officeRefs[0]?.elected_in_part).toBe(true);
    const akNext = resolveLocalNextVote({
      ref: akPreserved.officeRefs[0] as OfficeRefRow,
      state: 'AK',
      rules: akRules,
      today: TODAY,
    });
    expect(akNext.nextVoteDate).toBe('2027-10-05');
    expect(akNext.seatsUp).toBeNull();
    expect(
      findLostNextVotesAfterBoardSizes({
        state: 'AK',
        rules: akRules,
        today: TODAY,
        beforeRefs: [akBefore],
        afterRefs: akPreserved.officeRefs,
        removedSlugs: new Set(),
      }),
    ).toEqual([]);

    const iaBefore = toPlaceholderRef('IA', 'county', iaSupervisors);
    const iaAfterRaw: OfficeRefRow = { ...iaBefore, seats: 3, body_size: 3, term_years: 4 };
    const iaPreserved = preserveStaggeredNextVoteAfterBoardSizes({
      state: 'IA',
      rules: iaRules,
      today: TODAY,
      beforeRefs: [iaBefore],
      afterRefs: [iaAfterRaw],
      updatedSlugs: new Set([iaBefore.slug]),
    });
    expect(iaPreserved.officeRefs[0]?.elected_in_part).toBe(true);
    const iaNext = resolveLocalNextVote({
      ref: iaPreserved.officeRefs[0] as OfficeRefRow,
      state: 'IA',
      rules: iaRules,
      today: TODAY,
    });
    expect(iaNext.nextVoteDate).toBe('2028-11-07');
    expect(iaNext.seatsUp).toBeNull();
    expect(
      findLostNextVotesAfterBoardSizes({
        state: 'IA',
        rules: iaRules,
        today: TODAY,
        beforeRefs: [iaBefore],
        afterRefs: iaPreserved.officeRefs,
        removedSlugs: new Set(),
      }),
    ).toEqual([]);

    const coBefore = toPlaceholderRef('CO', 'special_district', coDistrict);
    const coAfterRaw: OfficeRefRow = { ...coBefore, seats: 5, body_size: 5, term_years: 4 };
    const coPreserved = preserveStaggeredNextVoteAfterBoardSizes({
      state: 'CO',
      rules: coRules,
      today: TODAY,
      beforeRefs: [coBefore],
      afterRefs: [coAfterRaw],
      updatedSlugs: new Set([coBefore.slug]),
    });
    expect(coPreserved.officeRefs[0]?.elected_in_part).toBe(true);
    const coNext = resolveLocalNextVote({
      ref: coPreserved.officeRefs[0] as OfficeRefRow,
      state: 'CO',
      rules: coRules,
      today: TODAY,
    });
    expect(coNext.nextVoteDate).toBe('2027-05-04');
    expect(coNext.seatsUp).toBeNull();
    expect(
      findLostNextVotesAfterBoardSizes({
        state: 'CO',
        rules: coRules,
        today: TODAY,
        beforeRefs: [coBefore],
        afterRefs: coPreserved.officeRefs,
        removedSlugs: new Set(),
      }),
    ).toEqual([]);

    // Non-staggered 4-year board elected every 4 years stays whole (seatsUp === seats).
    const ilTownship = loadTemplateOffices(
      'il/municipal.yaml',
      'government_types',
      'township',
    ).find((o) => o.key === 'township-trustees');
    if (ilTownship === undefined) {
      throw new Error('Missing IL township template');
    }
    const ilBefore = toPlaceholderRef('IL', 'township', ilTownship);
    const ilAfterRaw: OfficeRefRow = { ...ilBefore, seats: 4, body_size: 4, term_years: 4 };
    const ilPreserved = preserveStaggeredNextVoteAfterBoardSizes({
      state: 'IL',
      rules: ilRules,
      today: TODAY,
      beforeRefs: [ilBefore],
      afterRefs: [ilAfterRaw],
      updatedSlugs: new Set([ilBefore.slug]),
    });
    expect(ilPreserved.preservedSlugs.size).toBe(0);
    expect(ilPreserved.officeRefs[0]?.elected_in_part).toBeUndefined();
    const ilNext = resolveLocalNextVote({
      ref: ilPreserved.officeRefs[0] as OfficeRefRow,
      state: 'IL',
      rules: ilRules,
      today: TODAY,
    });
    expect(ilNext.nextVoteDate).toBe('2029-04-03');
    expect(ilNext.seatsUp).toBe(4);

    // A 1-seat office losing its next vote is untouched and STILL fails findLostNextVotesAfterBoardSizes.
    const singleSeatBefore: OfficeRefRow = {
      ...akBefore,
      slug: 'ak-fixture-single-seat-mayor',
      office_type_id: 'mayor',
      seats: 1,
      body_size: 1,
      term_years: null,
    };
    const singleSeatAfter: OfficeRefRow = { ...singleSeatBefore, term_years: 3 };
    const singlePreserved = preserveStaggeredNextVoteAfterBoardSizes({
      state: 'AK',
      rules: akRules,
      today: TODAY,
      beforeRefs: [singleSeatBefore],
      afterRefs: [singleSeatAfter],
      updatedSlugs: new Set([singleSeatBefore.slug]),
    });
    expect(singlePreserved.preservedSlugs.size).toBe(0);
    expect(singlePreserved.officeRefs[0]?.elected_in_part).toBeUndefined();
    expect(
      findLostNextVotesAfterBoardSizes({
        state: 'AK',
        rules: akRules,
        today: TODAY,
        beforeRefs: [singleSeatBefore],
        afterRefs: singlePreserved.officeRefs,
        removedSlugs: new Set(),
      }),
    ).toEqual([
      {
        slug: 'ak-fixture-single-seat-mayor',
        beforeNextVote: '2027-10-05',
        schedule: 'ak_muni_regular',
        templateKey: 'second-class-city-council-small-a-k',
      },
    ]);
  });

  it('resolves statutory next election days for verified elected-in-part boards and Texas trial courts', () => {
    const paAuditor = loadTemplateOffices('pa/municipal.yaml', 'government_types', 'city').find(
      (o) => o.key === 'borough-auditors',
    );
    const wiSchool = loadTemplateOffices(
      'wi/schools.yaml',
      'government_types',
      'school_district',
    ).find((o) => o.key === 'school-board');
    const mtSchool = loadTemplateOffices(
      'mt/schools.yaml',
      'government_types',
      'school_district',
    ).find((o) => o.key === 'school-board');
    const mtFire = loadTemplateOffices(
      'mt/special-districts.yaml',
      'special_districts',
      'rural-fire-district',
    ).find((o) => o.key === 'rural-fire-district-trustees');
    const mtWater = loadTemplateOffices(
      'mt/special-districts.yaml',
      'special_districts',
      'county-water-sewer-district',
    ).find((o) => o.key === 'county-water-sewer-district-directors');
    const ndCity = loadTemplateOffices('nd/municipal.yaml', 'government_types', 'city').find(
      (o) => o.key === 'city-governing-body',
    );
    const ndPark = loadTemplateOffices(
      'nd/special-districts.yaml',
      'special_districts',
      'park-district',
    ).find((o) => o.key === 'park-district-board');

    expect(paAuditor?.elected_in_part?.value).toBe(true);
    expect(wiSchool?.elected_in_part?.value).toBe(true);
    expect(mtSchool?.elected_in_part?.value).toBe(true);
    expect(mtFire?.elected_in_part?.value).toBe(true);
    expect(mtWater?.elected_in_part?.value).toBe(true);
    expect(ndCity?.elected_in_part?.value).toBe(true);
    expect(ndPark?.elected_in_part?.value).toBe(true);

    const expected: readonly [string, OfficeRefRow, StateRules, string][] = [
      [
        'PA borough-auditors',
        toRef({ state: 'PA', jurisdictionKind: 'city', office: paAuditor as RawOffice }),
        paRules,
        '2027-11-02',
      ],
      [
        'WI school-board',
        {
          ...toRef({
            state: 'WI',
            jurisdictionKind: 'school_district',
            office: wiSchool as RawOffice,
          }),
          seats: 7,
          body_size: 7,
          seat_count_known: true,
        },
        wiRules,
        '2027-04-06',
      ],
      [
        'MT school-board',
        {
          ...toRef({
            state: 'MT',
            jurisdictionKind: 'school_district',
            office: mtSchool as RawOffice,
          }),
          seats: 5,
          body_size: 5,
          seat_count_known: true,
        },
        mtRules,
        '2027-05-04',
      ],
      [
        'MT rural-fire-district-trustees',
        toRef({ state: 'MT', jurisdictionKind: 'special_district', office: mtFire as RawOffice }),
        mtRules,
        '2027-05-04',
      ],
      [
        'MT county-water-sewer-district-directors',
        toRef({ state: 'MT', jurisdictionKind: 'special_district', office: mtWater as RawOffice }),
        mtRules,
        '2027-05-04',
      ],
      [
        'ND city-governing-body',
        {
          ...toRef({ state: 'ND', jurisdictionKind: 'city', office: ndCity as RawOffice }),
          seats: 4,
          body_size: 4,
          seat_count_known: true,
        },
        ndRules,
        '2028-06-13',
      ],
      [
        'ND park-district-board',
        {
          ...toRef({
            state: 'ND',
            jurisdictionKind: 'special_district',
            office: ndPark as RawOffice,
          }),
          seats: 5,
          body_size: 5,
          seat_count_known: true,
        },
        ndRules,
        '2028-06-13',
      ],
    ];

    for (const [label, ref, rules, expectedDate] of expected) {
      const resolved = resolveLocalNextVote({ ref, state: label.slice(0, 2), rules, today: TODAY });
      expect(resolved.nextVoteDate, label).toBe(expectedDate);
      expect(resolved.seatsUp, label).toBeNull();
    }

    // Texas trial judges and justices of the peace must no longer stand under tx_no_public_election
    // (home-rule municipal court judges stay under their city charter schedule).
    const txCourtsPath = join(dataDir(), 'templates', 'tx', 'courts.yaml');
    const txCourts = parseYaml(readFileSync(txCourtsPath, 'utf8'), txCourtsPath) as {
      readonly statewide?: readonly RawOffice[];
      readonly government_types?: readonly RawGroup[];
    };
    const allTxCourtOffices = [
      ...(txCourts.statewide ?? []),
      ...(txCourts.government_types ?? [])
        .filter((g) => g.key !== 'city')
        .flatMap((g) => g.offices ?? []),
    ];
    expect(allTxCourtOffices.some((o) => o.schedule === 'tx_no_public_election')).toBe(false);
    const jp = allTxCourtOffices.find((o) => o.key === 'justice-of-the-peace');
    expect(jp?.schedule).toBe('tx_county_general');
    const dj1 = allTxCourtOffices.find((o) => o.key === 'district-judge-1');
    expect(dj1?.schedule).toBe('tx_state_general');
    const jpResolved = resolveLocalNextVote({
      ref: toRef({ state: 'TX', jurisdictionKind: 'county', office: jp as RawOffice }),
      state: 'TX',
      rules: txRules,
      today: TODAY,
    });
    expect(jpResolved.nextVoteDate).toBe('2028-11-07');
  });
});
