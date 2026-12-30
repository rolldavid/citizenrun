import { describe, expect, it } from 'vitest';
import { rulesFor } from '@citizenrun/rules';
import { ZZ_RULES } from '../../templates/__fixtures__/zz-rules.ts';
import type { StateRules } from '@citizenrun/rules';
import {
  contestsInWindow,
  electionWindow,
  nextElecting,
  nextRegularContestAfter,
  nextScheduledContest,
  nextScheduledContests,
  officeContests,
} from './contests.ts';
import { OfficeRefRowSchema, toRulesOfficeRef } from './office-ref.ts';
import type { OfficeRefRow } from './office-ref.ts';

const TODAY = '2026-11-16';

function ref(overrides: Partial<OfficeRefRow>): OfficeRefRow {
  return OfficeRefRowSchema.parse({
    slug: 'zz-fixture-county-board-of-commissioners',
    identity: 'county:ZZ:99001|county-commissioner|tiger:county:99001',
    origin: 's04-expand',
    template_key: 'county-commissioner',
    office_type_id: 'county-commission',
    jurisdiction_key: 'county:ZZ:99001',
    jurisdiction_kind: 'county',
    district_key: 'tiger:county:99001',
    county_geoid: '99001',
    party: null,
    party_selection: null,
    partisan: true,
    schedule: 'zz_county_general',
    track_set: 'zz_partisan',
    stagger: [
      { group: 'A', seats: 3, every: 4, first: 2026 },
      { group: 'B', seats: 2, every: 4, first: 2028 },
    ],
    stagger_group: null,
    seats: 5,
    body_size: 5,
    term_years: 4,
    pay_annual_cents: null,
    pay_range: null,
    template_seats: 5,
    population: 1000,
    ...overrides,
  });
}

function summary(contests: ReturnType<typeof contestsInWindow>) {
  return contests.map((c) => [c.date, c.kind, c.party, c.seatsUp]);
}

describe('electionWindow', () => {
  it('the window runs from 400 days before to 1,095 days after today', () => {
    expect(electionWindow(TODAY)).toEqual({
      from: '2025-10-12',
      to: '2029-11-15',
      years: [2025, 2026, 2027, 2028, 2029],
    });
  });
});

describe('contestsInWindow', () => {
  it('a staggered at-large body counts the groups elected that year', () => {
    expect(summary(contestsInWindow(ref({}), 'ZZ', ZZ_RULES, TODAY))).toEqual([
      ['2026-05-05', 'primary', 'democratic', 3],
      ['2026-05-05', 'primary', 'republican', 3],
      ['2026-11-03', 'general', null, 3],
      ['2028-05-02', 'primary', 'democratic', 2],
      ['2028-05-02', 'primary', 'republican', 2],
      ['2028-11-07', 'general', null, 2],
    ]);
  });

  it('an office elected together counts every seat', () => {
    // A two-year term: the schedule's every even year is each of the office's years.
    const sheriff = ref({
      template_key: 'sheriff',
      office_type_id: 'sheriff',
      stagger: [],
      seats: 1,
      body_size: null,
      term_years: 2,
    });
    expect(
      summary(contestsInWindow(sheriff, 'ZZ', ZZ_RULES, TODAY)).filter((c) => c[1] === 'general'),
    ).toEqual([
      ['2026-11-03', 'general', null, 1],
      ['2028-11-07', 'general', null, 1],
    ]);
  });

  it("a district office keeps only its group's years", () => {
    const senate = ref({
      template_key: null,
      office_type_id: 'state-senate',
      jurisdiction_kind: 'state',
      schedule: 'zz_state_general',
      stagger: [{ group: 'A', seats: 1, every: 4, first: 2026 }],
      stagger_group: 'A',
      seats: 1,
      body_size: null,
    });
    expect(summary(contestsInWindow(senate, 'ZZ', ZZ_RULES, TODAY))).toEqual([
      ['2026-05-05', 'primary', 'democratic', 1],
      ['2026-05-05', 'primary', 'republican', 1],
      ['2026-11-03', 'general', null, 1],
    ]);
  });

  it('keeps odd-year contests inside the window only', () => {
    const council = ref({
      template_key: 'city-council',
      office_type_id: 'city-council',
      jurisdiction_kind: 'city',
      schedule: 'zz_local_odd',
      track_set: 'zz_nonpartisan',
      partisan: false,
      stagger: [],
      seats: 1,
      body_size: null,
      term_years: 2,
    });
    expect(summary(contestsInWindow(council, 'ZZ', ZZ_RULES, TODAY))).toEqual([
      ['2025-11-04', 'general', null, 1],
      ['2027-11-02', 'general', null, 1],
      ['2029-11-06', 'general', null, 1],
    ]);
  });

  it('an office with no schedule has no contests', () => {
    expect(
      contestsInWindow(ref({ schedule: null, track_set: null }), 'ZZ', ZZ_RULES, TODAY),
    ).toEqual([]);
  });

  const committee = (selection: OfficeRefRow['party_selection']) =>
    ref({
      template_key: 'precinct-committee',
      office_type_id: 'party-precinct-committee',
      jurisdiction_kind: 'party',
      party: 'democratic',
      party_selection: selection,
      schedule: 'zz_state_primary',
      track_set: 'zz_party',
      stagger: [],
      seats: 1,
      body_size: null,
      term_years: 2,
    });

  it('a caucus party committee has no contests, and its years are not counted unknown', () => {
    expect(officeContests(committee('caucus'), 'ZZ', ZZ_RULES, TODAY)).toEqual({
      contests: [],
      yearsUnknown: false,
    });
  });

  it('keeps generic party schedules outside Wyoming even for a party absent from the schedule', () => {
    const office = { ...committee('primary_ballot'), party: 'constitution' };
    expect(summary(contestsInWindow(office, 'ZZ', ZZ_RULES, TODAY))).toEqual([
      ['2026-05-05', 'primary', 'constitution', 1],
      ['2028-05-02', 'primary', 'constitution', 1],
    ]);
  });

  it("a primary-ballot party committee's contests carry its party", () => {
    expect(summary(contestsInWindow(committee('primary_ballot'), 'ZZ', ZZ_RULES, TODAY))).toEqual([
      ['2026-05-05', 'primary', 'democratic', 1],
      ['2028-05-02', 'primary', 'democratic', 1],
    ]);
  });
});

describe('officeContests: the years a cited source gives (D-923)', () => {
  const sheriff = (overrides: Partial<OfficeRefRow>) =>
    ref({
      template_key: 'sheriff',
      office_type_id: 'sheriff',
      stagger: [],
      seats: 1,
      body_size: null,
      ...overrides,
    });

  it('a four-year office on a two-year schedule with no stagger group has no contest', () => {
    // The schedule elects every even year; which of them are the sheriff's no source says.
    expect(officeContests(sheriff({ term_years: 4 }), 'ZZ', ZZ_RULES, TODAY)).toEqual({
      contests: [],
      yearsUnknown: true,
    });
    expect(officeContests(sheriff({ term_years: 6 }), 'ZZ', ZZ_RULES, TODAY).yearsUnknown).toBe(
      true,
    );
    // An office with no term takes the rules' years as they are: no term to compare them with.
    expect(
      summary(contestsInWindow(sheriff({ term_years: null }), 'ZZ', ZZ_RULES, TODAY)).filter(
        (c) => c[1] === 'general',
      ),
    ).toEqual([
      ['2026-11-03', 'general', null, 1],
      ['2028-11-07', 'general', null, 1],
    ]);
  });

  it('a body elected in part with no stated split is elected at each regular election, seats up unknown (D-993)', () => {
    // A five-member board with four-year terms on the two-year county schedule, which the law
    // elects in parts at each regular election without saying which seats when.
    const board = ref({ stagger: [], elected_in_part: true });
    const office = officeContests(board, 'ZZ', ZZ_RULES, TODAY);
    expect(office.yearsUnknown).toBe(false);
    expect(summary(office.contests)).toEqual([
      ['2026-05-05', 'primary', 'democratic', null],
      ['2026-05-05', 'primary', 'republican', null],
      ['2026-11-03', 'general', null, null],
      ['2028-05-02', 'primary', 'democratic', null],
      ['2028-05-02', 'primary', 'republican', null],
      ['2028-11-07', 'general', null, null],
    ]);
    expect(nextElecting(office.contests, TODAY)?.seatsUp).toBeNull();
    // The same board without the mark keeps D-923's term check: no year is guessed.
    expect(officeContests(ref({ stagger: [] }), 'ZZ', ZZ_RULES, TODAY)).toEqual({
      contests: [],
      yearsUnknown: true,
    });
    // A board whose stagger groups state the split keeps them, as before.
    expect(
      summary(officeContests({ ...ref({}), elected_in_part: true }, 'ZZ', ZZ_RULES, TODAY).contests)
        .filter((c) => c[1] === 'general')
        .map((c) => c[3]),
    ).toEqual([3, 2]);
  });

  it('a four-year office with a stagger group is elected only in the years the group names', () => {
    const anchored = officeContests(
      sheriff({ term_years: 4, stagger: [{ group: 'A', seats: 1, every: 4, first: 2022 }] }),
      'ZZ',
      ZZ_RULES,
      TODAY,
    );
    expect(anchored.yearsUnknown).toBe(false);
    expect(summary(anchored.contests).filter((c) => c[1] === 'general')).toEqual([
      ['2026-11-03', 'general', null, 1],
    ]);
  });

  it('a stagger group that elects a seat more often than its term anchors nothing', () => {
    const senate = ref({
      template_key: null,
      office_type_id: 'state-senate',
      jurisdiction_kind: 'state',
      schedule: 'zz_state_general',
      stagger: [{ group: 'A', seats: 1, every: 2, first: 2024 }],
      stagger_group: 'A',
      seats: 1,
      body_size: null,
      term_years: 4,
    });
    expect(officeContests(senate, 'ZZ', ZZ_RULES, TODAY)).toEqual({
      contests: [],
      yearsUnknown: true,
    });
    // With a second group that does match the term, only that group's years are kept.
    const mixed = officeContests(
      {
        ...senate,
        stagger: [
          { group: 'A', seats: 1, every: 2, first: 2024 },
          { group: 'B', seats: 1, every: 4, first: 2028 },
        ],
        seats: 2,
      },
      'ZZ',
      ZZ_RULES,
      TODAY,
    );
    expect(summary(mixed.contests).filter((c) => c[1] === 'general')).toEqual([
      ['2028-11-07', 'general', null, 1],
    ]);
  });

  it('a Senate district has two seats and one up', () => {
    // Two seats, a four-year term, one seat elected every two years: each seat once a term.
    const senate = ref({
      template_key: null,
      office_type_id: 'state-senate',
      jurisdiction_kind: 'state',
      schedule: 'zz_state_general',
      stagger: [{ group: 'A', seats: 1, every: 2, first: 2022 }],
      stagger_group: null,
      seats: 2,
      body_size: null,
      term_years: 4,
    });
    const contests = officeContests(senate, 'ZZ', ZZ_RULES, TODAY);
    expect(contests.yearsUnknown).toBe(false);
    expect(summary(contests.contests).filter((c) => c[1] === 'general')).toEqual([
      ['2026-11-03', 'general', null, 1],
      ['2028-11-07', 'general', null, 1],
    ]);
    // A cycle that does not divide the term still anchors nothing.
    expect(
      officeContests(
        { ...senate, stagger: [{ group: 'A', seats: 1, every: 3, first: 2022 }] },
        'ZZ',
        ZZ_RULES,
        TODAY,
      ),
    ).toEqual({ contests: [], yearsUnknown: true });
  });

  it('an office whose next contest is past the window keeps its years known', () => {
    const senator = ref({
      template_key: null,
      office_type_id: 'us-senate',
      jurisdiction_kind: 'state',
      schedule: 'zz_state_general',
      stagger: [{ group: 'A', seats: 1, every: 6, first: 2030 }],
      stagger_group: 'A',
      seats: 1,
      body_size: null,
      term_years: 6,
    });
    expect(officeContests(senator, 'ZZ', ZZ_RULES, TODAY)).toEqual({
      contests: [],
      yearsUnknown: false,
    });
  });

  it("a key table's years stand even when they come more often than the term", () => {
    // A module that gives one template key its own cited years (a change of term, or two seats in
    // one office) is not second-guessed; the same office under any other key has none.
    const keyed: StateRules = {
      ...ZZ_RULES,
      contests: (input) => (input.office.templateKey === 'sheriff' ? ZZ_RULES.contests(input) : []),
    };
    const office = officeContests(sheriff({ term_years: 4 }), 'ZZ', keyed, TODAY);
    expect(office.yearsUnknown).toBe(false);
    expect(summary(office.contests).filter((c) => c[1] === 'general')).toEqual([
      ['2026-11-03', 'general', null, 1],
      ['2028-11-07', 'general', null, 1],
    ]);
    expect(
      officeContests(sheriff({ term_years: 4, template_key: 'other' }), 'ZZ', keyed, TODAY),
    ).toEqual({ contests: [], yearsUnknown: true });
  });

  it('a key that only cites its own section for the same contests gives no years of its own', () => {
    // A module that dates one key's election with its own section (the same day, another citation)
    // says nothing more about which years are the office's: the term check stands (D-923).
    const recited: StateRules = {
      ...ZZ_RULES,
      contests: (input) =>
        ZZ_RULES.contests(input).map((contest) =>
          input.office.templateKey === 'sheriff'
            ? {
                ...contest,
                dateCitation: { ...contest.dateCitation, citation: 'ZZ Fixture Code 99' },
              }
            : contest,
        ),
    };
    expect(officeContests(sheriff({ term_years: 4 }), 'ZZ', recited, TODAY)).toEqual({
      contests: [],
      yearsUnknown: true,
    });
    // Nor does that section's coming into force after the schedule's own: the years before it have
    // no contest under the key, and the same contests after.
    const later: StateRules = {
      ...ZZ_RULES,
      contests: (input) =>
        input.office.templateKey === 'sheriff' && input.year < 2024 ? [] : recited.contests(input),
    };
    expect(officeContests(sheriff({ term_years: 4 }), 'ZZ', later, TODAY)).toEqual({
      contests: [],
      yearsUnknown: true,
    });
    // A key whose contests differ in what decides the years (here, a primary that elects outright)
    // still gives years of its own.
    const outright: StateRules = {
      ...ZZ_RULES,
      contests: (input) =>
        ZZ_RULES.contests(input).map((contest) =>
          input.office.templateKey === 'sheriff' && contest.kind === 'primary'
            ? { ...contest, electsOutright: true }
            : contest,
        ),
    };
    expect(officeContests(sheriff({ term_years: 4 }), 'ZZ', outright, TODAY).yearsUnknown).toBe(
      false,
    );
  });

  it('an office the rules never elect has unknown years', () => {
    const never: StateRules = { ...ZZ_RULES, contests: () => [] };
    expect(officeContests(sheriff({ term_years: 4 }), 'ZZ', never, TODAY)).toEqual({
      contests: [],
      yearsUnknown: true,
    });
  });

  it('a year outside the window that the rules do not serve is a year with no contest', () => {
    const served: StateRules = {
      ...ZZ_RULES,
      contests: (input) => {
        if (input.year < 2024 || input.year > 2032) {
          throw new RangeError(`zz: no rules for ${String(input.year)}`);
        }
        return ZZ_RULES.contests(input);
      },
    };
    expect(
      summary(contestsInWindow(sheriff({ term_years: 2 }), 'ZZ', served, TODAY)).filter(
        (c) => c[1] === 'general',
      ),
    ).toEqual([
      ['2026-11-03', 'general', null, 1],
      ['2028-11-07', 'general', null, 1],
    ]);
    // Inside the window the module's error still stops the stage.
    const broken: StateRules = {
      ...ZZ_RULES,
      contests: () => {
        throw new RangeError('zz: unknown schedule');
      },
    };
    expect(() => officeContests(sheriff({ term_years: 2 }), 'ZZ', broken, TODAY)).toThrow(
      RangeError,
    );
  });
});

describe('nextElecting', () => {
  it('the next electing contest is the earliest general on or after today', () => {
    const contests = contestsInWindow(ref({}), 'ZZ', ZZ_RULES, TODAY);
    expect(nextElecting(contests, TODAY)?.date).toBe('2028-11-07');
    expect(nextElecting(contests, '2026-11-03')?.date).toBe('2026-11-03');
    expect(nextElecting(contests, '2028-11-08')).toBeNull();
  });

  it('a primary that elects outright counts', () => {
    const contests = contestsInWindow(ref({}), 'ZZ', ZZ_RULES, TODAY).map((c) =>
      c.kind === 'primary' ? { ...c, electsOutright: true } : c,
    );
    expect(nextElecting(contests, '2028-01-01')?.date).toBe('2028-05-02');
  });
});

describe('nextScheduledContests', () => {
  it('returns primary and general contests for an office whose next cycle is past the 1,095-day window', () => {
    const sheriff = ref({
      template_key: 'sheriff',
      office_type_id: 'sheriff',
      stagger: [{ group: 'A', seats: 1, every: 4, first: 2026 }],
      seats: 1,
      body_size: null,
      term_years: 4,
    });
    const next = nextScheduledContests(sheriff, 'ZZ', ZZ_RULES, '2026-12-24');
    expect(summary(next)).toEqual([
      ['2030-05-07', 'primary', 'democratic', 1],
      ['2030-05-07', 'primary', 'republican', 1],
      ['2030-11-05', 'general', null, 1],
    ]);
    expect(nextScheduledContest(sheriff, 'ZZ', ZZ_RULES, '2026-12-24')?.kind).toBe('general');
  });

  it('does not duplicate an in-window primary when only the general lies past the window', () => {
    const sheriff = ref({
      template_key: 'sheriff',
      office_type_id: 'sheriff',
      stagger: [{ group: 'A', seats: 1, every: 4, first: 2026 }],
      seats: 1,
      body_size: null,
      term_years: 4,
    });
    // Window from 2027-07-01 ends 2030-06-30, so the May 2030 primary is in-window and Nov 2030 general is past it.
    const inWindow = contestsInWindow(sheriff, 'ZZ', ZZ_RULES, '2027-07-01');
    expect(summary(inWindow).filter((c) => String(c[0]).startsWith('2030'))).toEqual([
      ['2030-05-07', 'primary', 'democratic', 1],
      ['2030-05-07', 'primary', 'republican', 1],
    ]);
    const beyond = nextScheduledContests(sheriff, 'ZZ', ZZ_RULES, '2027-07-01');
    expect(summary(beyond)).toEqual([['2030-11-05', 'general', null, 1]]);
  });

  it('preserves the primary contest for Minnesota and North Dakota county officers beyond the window', () => {
    const mn = rulesFor('MN');
    const nd = rulesFor('ND');
    if (mn === null || nd === null) {
      throw new Error('MN and ND rules modules must be registered');
    }
    const mnSheriff = ref({
      slug: 'mn-fixture-county-sheriff',
      template_key: 'sheriff',
      office_type_id: 'sheriff',
      partisan: false,
      schedule: 'mn_county_officers',
      track_set: 'mn_county_nonpartisan',
      stagger: [],
      seats: 1,
      body_size: null,
      term_years: 4,
    });
    expect(summary(nextScheduledContests(mnSheriff, 'MN', mn, '2026-12-24'))).toEqual([
      ['2030-08-13', 'primary', null, 1],
      ['2030-11-05', 'general', null, 1],
    ]);

    const ndSheriff = ref({
      slug: 'nd-fixture-county-sheriff',
      template_key: 'sheriff',
      office_type_id: 'sheriff',
      partisan: false,
      schedule: 'nd_county_nonpartisan',
      track_set: 'nd_county_nonpartisan',
      stagger: [{ group: 'A', seats: 1, every: 4, first: 2026 }],
      seats: 1,
      body_size: null,
      term_years: 4,
    });
    expect(summary(nextScheduledContests(ndSheriff, 'ND', nd, '2026-12-24'))).toEqual([
      ['2030-06-11', 'primary', null, 1],
      ['2030-11-05', 'general', null, 1],
    ]);
  });

  it('respects per-group term_years on mixed-term staggered boards', () => {
    const id = rulesFor('ID');
    expect(id).not.toBeNull();
    if (id === null) return;
    const citedTerm = (value: number) => ({
      value,
      source_url: 'https://legislature.idaho.gov/statutesrules/idstat/Title31/T31CH7/SECT31-703/',
      quote:
        'at each biennial election thereafter, one member shall be elected for a term of two (2) years and one for a term of four (4) years',
      citation: 'Idaho Code § 31-703',
    });
    const commission = ref({
      slug: 'id-ada-county-board-of-county-commissioners',
      template_key: 'county-commissioners',
      office_type_id: 'county-commission',
      schedule: 'id_county_commission',
      track_set: 'id_county_partisan',
      seats: 3,
      body_size: 3,
      term_years: null,
      stagger: [
        { group: 'A', seats: 1, every: 2, first: 2022, term_years: citedTerm(2) },
        { group: 'B', seats: 1, every: 4, first: 2022, term_years: citedTerm(4) },
        { group: 'C', seats: 1, every: 4, first: 2024, term_years: citedTerm(4) },
      ],
    });
    const out = officeContests(commission, 'ID', id, '2026-12-07');
    expect(out.yearsUnknown).toBe(false);
    expect(
      out.contests.filter((c) => c.kind === 'general').map((c) => [c.date, c.seatsUp]),
    ).toEqual([
      ['2026-11-03', 2],
      ['2028-11-07', 2],
    ]);
  });
});

describe('nextRegularContestAfter', () => {
  it('resolves the next variable-term state-senate general across MN, IL, NJ, DE, and HI', () => {
    const senate = (
      state: string,
      schedule: string,
      trackSet: string,
      staggerGroup: string,
      first: number,
    ) =>
      ref({
        slug: `${state.toLowerCase()}-state-senator-district-1`,
        template_key: null,
        office_type_id: 'state-senate',
        jurisdiction_key: `state:${state}`,
        jurisdiction_kind: 'state',
        county_geoid: null,
        schedule,
        track_set: trackSet,
        stagger: [{ group: staggerGroup, seats: 1, every: 2, first }],
        stagger_group: staggerGroup,
        seats: 1,
        body_size: null,
        term_years: null,
      });

    const mn = rulesFor('MN');
    const il = rulesFor('IL');
    const nj = rulesFor('NJ');
    const de = rulesFor('DE');
    const hi = rulesFor('HI');
    if (mn === null || il === null || nj === null || de === null || hi === null) {
      throw new Error('MN, IL, NJ, DE, and HI rules modules must be registered');
    }

    const mnRef = senate('MN', 'mn_senate', 'mn_partisan', 'A', 2020);
    expect(nextRegularContestAfter(mnRef, 'MN', mn, '2026-11-03')?.date).toBe('2030-11-05');
    expect(nextRegularContestAfter(mnRef, 'MN', mn, '2030-11-05')?.date).toBe('2032-11-02');

    const ilA = senate('IL', 'il_senate', 'il_established_party', 'A', 2022);
    const ilB = senate('IL', 'il_senate', 'il_established_party', 'B', 2022);
    expect(nextRegularContestAfter(ilA, 'IL', il, '2026-11-03')?.date).toBe('2030-11-05');
    expect(nextRegularContestAfter(ilB, 'IL', il, '2026-11-03')?.date).toBe('2028-11-07');

    const njRef = senate('NJ', 'nj_senate', 'nj_partisan', 'A', 2023);
    expect(nextRegularContestAfter(njRef, 'NJ', nj, '2027-11-02')?.date).toBe('2031-11-04');
    expect(nextRegularContestAfter(njRef, 'NJ', nj, '2031-11-04')?.date).toBe('2033-11-08');

    const deA = senate('DE', 'de_senate', 'de_partisan', 'A', 2022);
    expect(nextRegularContestAfter(deA, 'DE', de, '2026-11-03')?.date).toBe('2030-11-05');

    const hiA = senate('HI', 'hi_senate', 'hi_partisan', 'A', 2022);
    expect(nextRegularContestAfter(hiA, 'HI', hi, '2026-11-03')?.date).toBe('2030-11-05');
  });
});

describe('toRulesOfficeRef', () => {
  it('uses the office type as the template key of an office with no template entry', () => {
    const office = toRulesOfficeRef(ref({ template_key: null }), 'ZZ');
    expect(office).toEqual({
      state: 'ZZ',
      templateKey: 'county-commission',
      officeTypeId: 'county-commission',
      jurisdictionKind: 'county',
      countyGeoid: '99001',
      partisan: true,
      schedule: 'zz_county_general',
      trackSet: 'zz_partisan',
      staggerGroup: null,
      termYears: 4,
      payAnnualCents: null,
      population: 1000,
      derivedCycle: null,
    });
  });
});
