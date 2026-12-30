import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { rulesFor, type StateRules } from '@citizenrun/rules';
import { describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { dataDir } from '../../lib/paths.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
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

const idRules = mustRules('ID');
const ilRules = mustRules('IL');
const ksRules = mustRules('KS');
const ndRules = mustRules('ND');
const txRules = mustRules('TX');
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
      'township-assessor-small',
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
