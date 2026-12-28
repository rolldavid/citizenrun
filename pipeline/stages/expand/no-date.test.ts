import { rulesFor } from '@citizenrun/rules';
import { BOfficeSchema } from '@citizenrun/shared';
import type { BElection, BOffice } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { ZZ_RULES } from '../../templates/__fixtures__/zz-rules.ts';
import { OfficeRefRowSchema } from '../shared/office-ref.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { HeldCycle } from './derived-cycle.ts';
import { buildElections } from './elections.ts';
import { withNoDateReasons } from './no-date.ts';

const TODAY = '2026-12-28';
const NOW = new Date('2026-12-28T12:00:00.000Z');
const SLUG = 'zz-wren-office';

function office(change: Partial<BOffice> = {}): BOffice {
  return BOfficeSchema.parse({
    source_key: SLUG,
    slug: SLUG,
    jurisdiction_key: 'census:990001',
    district_key: 'tiger:place:9900001',
    office_type_id: 'township-officer',
    title: 'Fixture Office',
    placeholder: false,
    seats: 1,
    body_size: null,
    seats_up_next: null,
    vacant_seats_up_next: null,
    term_years: null,
    term_limit_terms: null,
    partisan: null,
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
    field_meta: {},
    ...change,
  });
}

function ref(change: Partial<OfficeRefRow> = {}): OfficeRefRow {
  return OfficeRefRowSchema.parse({
    slug: SLUG,
    identity: `census:990001|${SLUG}`,
    origin: 's04-expand',
    template_key: 'fixture-office',
    office_type_id: 'township-officer',
    jurisdiction_key: 'census:990001',
    jurisdiction_kind: 'township',
    district_key: 'tiger:place:9900001',
    county_geoid: '99001',
    party: null,
    party_selection: null,
    partisan: null,
    schedule: 'zz_county_general',
    track_set: 'zz_nonpartisan',
    stagger: [],
    stagger_group: null,
    seats: 1,
    body_size: null,
    term_years: 4,
    pay_annual_cents: null,
    pay_range: null,
    template_seats: null,
    population: null,
    ...change,
  });
}

type World = {
  state?: string;
  office?: Partial<BOffice>;
  ref?: Partial<OfficeRefRow>;
  elections?: readonly BElection[];
  held?: readonly HeldCycle[];
  rules?: null;
};

/** The one office as the stage writes it, read back through the bundle's own shape. */
function reasonOf(world: World): BOffice {
  const state = world.state ?? 'ZZ';
  const [row] = withNoDateReasons([office(world.office)], {
    state,
    rules: world.rules === null ? null : state === 'ZZ' ? ZZ_RULES : rulesFor(state),
    refs: [ref(world.ref)],
    elections: world.elections ?? [],
    heldCycles: new Map(world.held === undefined ? [] : [[SLUG, world.held]]),
    today: TODAY,
    now: NOW,
    newestRetrievedOn: '2026-12-01',
  });
  return BOfficeSchema.parse(row);
}

const lawOf = (state: string, schedule: string, template_key: string, term_years: number | null) =>
  reasonOf({ state, ref: { schedule, template_key, term_years, track_set: 'none' } });

const RESULT = 'https://results.example.test/2024';
const HELD: HeldCycle = {
  cycle: {
    first: 2024,
    every: 4,
    citation: {
      citation: 'Certified results, 2024-11-05 general',
      sourceUrl: RESULT,
      quote: 'Fern Okafor',
      validFrom: '2024-11-05',
      validTo: null,
    },
    result_key: `${SLUG}|2024-11-05|general|`,
    checked_at: '2026-12-20T00:00:00.000Z',
    basis: 'result',
  },
  onlyFirst: false,
};

describe('withNoDateReasons', () => {
  it.each([
    ['ME', 'me_muni_local_date', 'town-meeting-moderator', null, 'set_locally', null, null],
    ['ME', 'me_muni_local_date', 'town-select-board', 1, 'set_locally', null, null],
    [
      'KS',
      'ks_district_cemetery_meeting',
      'cemetery-district-directors',
      4,
      'set_locally',
      null,
      null,
    ],
    [
      'KS',
      'ks_district_conservation_meeting',
      'conservation-district-supervisors',
      3,
      'window',
      '01-01',
      '02-29',
    ],
    [
      'WI',
      'wi_district_annual_meeting',
      'lake-district-commissioners',
      3,
      'window',
      '05-22',
      '09-08',
    ],
  ])(
    '%s %s %s: the law that leaves the day open',
    (state, schedule, key, term, reason, from, to) => {
      const row = lawOf(state, schedule, key, term);
      expect(row.no_date).toEqual({ reason, from, to });
      const proof = row.field_meta['no_date'];
      expect(proof?.source_url).toMatch(/^https:\/\//);
      expect(proof?.quote).not.toBeNull();
      expect(proof?.rule_citation).toBeDefined();
      expect(proof?.checked_at).toBe('2026-12-01T00:00:00.000Z');
    },
  );

  it('a village of Vermont: the day of its charter as an election, or the reason where its trustees set it', () => {
    const clerk = (jurisdiction_key: string) =>
      ref({
        schedule: 'vt_muni_village',
        track_set: 'vt_muni_local',
        template_key: 'village-clerk',
        office_type_id: 'city-officer',
        jurisdiction_kind: 'city',
        jurisdiction_key,
        term_years: null,
      });
    const electionsOf = (key: string) =>
      buildElections({
        refs: [{ ref: clerk(key), statewide: false }],
        rules: rulesFor('VT'),
        state: 'VT',
        today: TODAY,
        now: NOW,
        newestRetrievedOn: null,
        heldCycles: new Map(),
      }).elections.filter((e) => e.election_date >= TODAY);
    // Woodstock, the third Tuesday in March.
    const [first] = electionsOf('census:205556');
    expect(first?.election_date).toBe('2027-03-16');
    // Enosburg Falls.
    expect(electionsOf('census:135932')).toEqual([]);
    const { no_date } = reasonOf({ state: 'VT', ref: clerk('census:135932') });
    expect(no_date?.reason).toBe('set_locally');
  });

  it('a law with a day and more votes than the term has: the year is not known', () => {
    const row = reasonOf({});
    expect(row.no_date).toEqual({ reason: 'year_unknown', from: null, to: null });
    const [law] = ZZ_RULES.contests({
      office: {
        state: 'ZZ',
        templateKey: 'fixture-office',
        officeTypeId: 'township-officer',
        jurisdictionKind: 'township',
        countyGeoid: null,
        partisan: null,
        schedule: 'zz_county_general',
        trackSet: 'zz_nonpartisan',
        staggerGroup: null,
        termYears: 4,
        payAnnualCents: null,
        population: null,
        derivedCycle: null,
      },
      year: 2028,
    });
    expect(row.field_meta['no_date']?.source_url).toBe(law?.dateCitation.sourceUrl);
  });

  it('a result that filled a part of the board: the other part is not known, and no winner is quoted', () => {
    const row = reasonOf({ office: { seats: 5 }, ref: { seats: 5 }, held: [HELD] });
    expect(row.no_date?.reason).toBe('part_unknown');
    expect(row.field_meta['no_date']).toMatchObject({
      source_url: RESULT,
      quote: null,
      confidence: 'low',
      derived: { rule: 'result_cycle', inputs: [`${SLUG}|2024-11-05|general|`] },
    });
    // One seat has no other part.
    expect(reasonOf({ held: [HELD] }).no_date?.reason).toBe('year_unknown');
  });

  it('a day that is known has no reason beside it, and one that has passed does not count', () => {
    const town = {
      schedule: 'me_muni_local_date',
      template_key: 'town-select-board',
      term_years: 1,
    };
    const dated = (year: string): BElection[] => {
      const cycle: OfficeRefRow['derived_cycle'] = {
        ...HELD.cycle,
        first: Number(year.slice(0, 4)),
        every: 1,
        result_key: null,
        basis: 'page',
        election_date: year,
      };
      return [
        ...buildElections({
          refs: [{ ref: ref({ ...town, derived_cycle: cycle }), statewide: false }],
          rules: rulesFor('ME'),
          state: 'ME',
          today: TODAY,
          now: NOW,
          newestRetrievedOn: null,
          heldCycles: new Map(),
        }).elections,
      ];
    };
    const ahead = dated('2027-06-08');
    expect(ahead.map((e) => e.election_date)).toEqual(['2027-06-08']);
    const known = reasonOf({ state: 'ME', ref: town, elections: ahead });
    expect(known.no_date ?? null).toBeNull();
    expect(known.field_meta['no_date']).toBeUndefined();
    const passed = ahead.map((e) => ({ ...e, election_date: '2026-06-09' }));
    expect(reasonOf({ state: 'ME', ref: town, elections: passed }).no_date?.reason).toBe(
      'set_locally',
    );
  });

  it.each<[string, World]>([
    [
      'a town of Maine that votes in November',
      {
        state: 'ME',
        ref: {
          schedule: 'me_muni_local_date',
          template_key: 'town-select-board',
          jurisdiction_key: 'census:166199',
        },
      },
    ],
    [
      'a city of Colorado whose day only a league directory gives',
      {
        state: 'CO',
        ref: {
          schedule: 'co_muni_unanchored',
          track_set: 'co_muni_charter',
          template_key: 'aurora-council-at-large',
          office_type_id: 'city-council',
          jurisdiction_kind: 'city',
          jurisdiction_key: 'census:194644',
          county_geoid: '08005',
          partisan: false,
          seats: 4,
          population: 403130,
        },
      },
    ],
    [
      'a village of Vermont whose charter names a day it may change',
      {
        state: 'VT',
        ref: {
          schedule: 'vt_muni_village',
          track_set: 'vt_muni_local',
          template_key: 'village-clerk',
          jurisdiction_key: 'census:176551',
          term_years: null,
        },
      },
    ],
    ['a placeholder', { office: { placeholder: true } }],
    ['an office no schedule dates', { ref: { schedule: null, track_set: null } }],
    [
      'a schedule that gives no day and is in no law of the table',
      { ref: { schedule: 'zz_none' } },
    ],
    ['a term the schedule fits', { ref: { term_years: 2 } }],
    ['a state without rules', { rules: null }],
  ])('%s gets none', (_name, world) => {
    expect(reasonOf(world).no_date ?? null).toBeNull();
  });
});
