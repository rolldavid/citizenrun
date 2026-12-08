// New York's composed module (D-950, D-951): every family's fixtures through the shared checker with
// the state's own holidays (General Construction Law § 24), and the New York cases through the
// composed module. Every expected date is written by hand from the cited sections and the published
// calendars the fixtures quote, never read from the module.
import { RunPlanTemplateSchema } from '@citizenrun/shared';
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  NY_COUNTIES_FIXTURES,
  NY_COUNTIES_STATE_TEST_CASES,
  NY_COURTS_FIXTURES,
  NY_FIXTURES,
  NY_MUNICIPAL_FIXTURES,
  NY_PARTY_FIXTURES,
  NY_SCHOOLS_FIXTURES,
  NY_SPECIAL_DISTRICTS_FIXTURES,
  NY_SPECIAL_DISTRICTS_STATE_FIXTURES,
  NY_STATEWIDE_FIXTURES,
} from '../__fixtures__/ny/index.ts';
import { NY_COUNTY_OFFICES } from '../__fixtures__/ny/counties/offices.ts';
import { ERIE_COUNTY_COURT, SUPREME_COURT_EIGHTH } from '../__fixtures__/ny/courts/offices.ts';
import { FIRE_COMMISSIONER } from '../__fixtures__/ny/special-districts/offices.ts';
import { STATE_HOUSE } from '../__fixtures__/ny/statewide/offices.ts';
import { TUESDAY, WEDNESDAY, weekdayOf } from '../dates.ts';
import {
  checkMatchesCalendar,
  checkThreeYearsAndRoll,
  fixtureOffice,
  runStateRulesSuite,
} from '../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../testing/check-fixtures.ts';
import { partRulesForTest } from '../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../types.ts';
import { nyRules } from './ny.ts';
import { nyCountiesPart } from './ny/counties.ts';
import { nyCourtsPart } from './ny/courts.ts';
import { nyHolidays } from './ny/holidays.ts';
import { NY_MUNI_VILLAGE, nyMunicipalPart } from './ny/municipal.ts';
import { nyPartyPart } from './ny/party.ts';
import { nySchoolsPart } from './ny/schools.ts';
import {
  NY_DISTRICT_FIRE_BELFAST,
  NY_DISTRICT_FIRE_JULY,
  NY_DISTRICT_FIRE_OTHER_DAY,
  nySpecialDistrictsPart,
} from './ny/special-districts.ts';
import { nyStatewidePart } from './ny/statewide.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';

const PARTS = [
  nyStatewidePart,
  nyCountiesPart,
  nyMunicipalPart,
  nySchoolsPart,
  nySpecialDistrictsPart,
  nyCourtsPart,
  nyPartyPart,
] as const;

// The families' declarations, each with its reason as the family test writes it. The family tests
// other than the statewide one run them on the federal list; this test runs them on New York's own.

/** The June primary's designating window: the thirteenth Monday to the twelfth Thursday before it. */
const DESIGNATING_NEVER_ROLLS =
  'Election Law § 8-100(1)(a) puts the primary on the fourth Tuesday in June (June 22 to 28). § 6-158(1): the designating petitions are filed from the thirteenth Monday before it (85 days: March 29 to April 4) to the twelfth Thursday (82 days: April 1 to 7); in 2026 § 6-158(1-a) closes the period on the twelfth Monday (78 days: April 6). No day General Construction Law § 24 names falls on those days: Lincoln’s birthday is February 12, Washington’s birthday in February, Memorial day the last Monday in May.';
/** The opportunity-to-ballot petition: the eleventh Thursday before the primary. */
const OTB_NEVER_ROLLS =
  'Election Law § 6-158(4): the opportunity-to-ballot petition is due on the eleventh Thursday before the primary on the fourth Tuesday in June (75 days: April 8 to 14, a Thursday). No day General Construction Law § 24 names falls in that range.';
/** The independent petitions: twenty-four to twenty-three weeks before the general election. */
const INDEPENDENT_NEVER_ROLLS =
  'Election Law § 8-100(1)(c) puts the general election on November 2 to 8. § 6-158(9): independent petitions are filed from 24 weeks (May 18 to 24) to 23 weeks (May 25 to 31) before it, both Tuesdays. No day General Construction Law § 24 names falls on a Tuesday there (Memorial day is a Monday).';

function partisanRules(trackSet: string): readonly RuleDeclaration[] {
  return [
    {
      id: `ny.${trackSet}.party_primary`,
      trackSet,
      track: 'party_primary',
      rolled: {
        never: true,
        fields: ['opensOn', 'closesOn', 'petitionDue'],
        reason: DESIGNATING_NEVER_ROLLS,
      },
    },
    {
      id: `ny.${trackSet}.write_in`,
      trackSet,
      track: 'write_in',
      rolled: { never: true, fields: ['closesOn', 'petitionDue'], reason: OTB_NEVER_ROLLS },
    },
    {
      id: `ny.${trackSet}.independent`,
      trackSet,
      track: 'independent',
      rolled: {
        never: true,
        fields: ['opensOn', 'closesOn', 'petitionDue'],
        reason: INDEPENDENT_NEVER_ROLLS,
      },
    },
  ];
}

const MUNICIPAL_RULES: readonly RuleDeclaration[] = [
  ...partisanRules('ny_muni_partisan'),
  {
    id: 'ny.ny_muni_village.independent',
    trackSet: NY_MUNI_VILLAGE,
    track: 'independent',
    rolled: {
      published: false,
      fields: [
        { field: 'closesOn', weekday: TUESDAY },
        { field: 'petitionDue', weekday: TUESDAY },
      ],
      direction: 'next_business_day',
      searchedYears: [2024, 2025, 2026],
      // 2030: the third Tuesday of March is March 19, and thirty-five days before it is Tuesday,
      // February 12, Lincoln's birthday; § 1-106(1) moves the last day to Wednesday, February 13.
      rollCase: { year: 2030, field: 'closesOn', unrolled: '2030-02-12', expected: '2030-02-13' },
      reason:
        "Village independent petitions are due thirty-five days before the third Tuesday of March, a Tuesday from 8 to 14 February; Lincoln's birthday can fall on it (first in 2030), and no calendar searched (2024 to 2026) shows a roll",
    },
  },
];

const SCHOOLS_RULES: readonly RuleDeclaration[] = [
  {
    id: 'ny.ny_school_board_petition.nonpartisan',
    trackSet: 'ny_school_board_petition',
    track: 'nonpartisan',
    // The thirtieth day before the third Tuesday of May is always a Sunday: April 19, 2026 is
    // moved to Monday, April 20, 2026, as the district's notice publishes it.
    rolled: {
      caseId: 'ny-2026-annual-wynantskill-nonpartisan',
      field: 'closesOn',
      unrolled: '2026-04-19',
      direction: 'next_business_day',
    },
  },
  {
    id: 'ny.ny_school_city_petition.nonpartisan',
    trackSet: 'ny_school_city_petition',
    track: 'nonpartisan',
    rolled: {
      published: false,
      fields: [
        { field: 'closesOn', weekday: null },
        { field: 'petitionDue', weekday: null },
      ],
      direction: 'next_business_day',
      searchedYears: [2024, 2025, 2026],
      // 2029: the annual election is May 15; thirty days before is Sunday, April 15, moved to
      // Monday, April 16 (Educ. Law § 2608(1) from July 1, 2027; Gen. Constr. Law § 25-a(1)).
      rollCase: { year: 2029, field: 'closesOn', unrolled: '2029-04-15', expected: '2029-04-16' },
      reason:
        'From July 1, 2027 the last day is the thirtieth day before the third Tuesday of May, a Sunday in every year; the Hudson City School District notices of 2024 to 2026 predate it.',
    },
  },
];

const SPECIAL_DISTRICT_RULES: readonly RuleDeclaration[] = [
  {
    id: 'ny.ny_district_fire.nonpartisan',
    trackSet: 'ny_district_fire',
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The annual election is the second Tuesday in December, December 8 to 14 (Town Law 175(1)); a candidate files twenty days before (176(7)), a Wednesday from November 18 to 24. No public holiday of General Construction Law 24 falls on a Wednesday in that range: the general election day is a Tuesday from November 2 to 8, Veterans’ day is November 11, and Thanksgiving day is a Thursday from November 22 to 28.',
    },
  },
];

const COURTS_RULES: readonly RuleDeclaration[] = [
  {
    id: 'ny.ny_court_designating.party_primary',
    trackSet: 'ny_court_designating',
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason: DESIGNATING_NEVER_ROLLS,
    },
  },
  {
    id: 'ny.ny_court_designating.independent',
    trackSet: 'ny_court_designating',
    track: 'independent',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason: INDEPENDENT_NEVER_ROLLS,
    },
  },
  {
    id: 'ny.ny_court_convention.independent',
    trackSet: 'ny_court_convention',
    track: 'independent',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason: INDEPENDENT_NEVER_ROLLS,
    },
  },
];

const PARTY_RULES: readonly RuleDeclaration[] = [
  {
    id: 'ny.ny_party_county_committee.party_primary',
    trackSet: 'ny_party_county_committee',
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason: DESIGNATING_NEVER_ROLLS,
    },
  },
  {
    id: 'ny.ny_party_county_committee.write_in',
    trackSet: 'ny_party_county_committee',
    track: 'write_in',
    rolled: { never: true, fields: ['closesOn', 'petitionDue'], reason: OTB_NEVER_ROLLS },
  },
];

/**
 * The union of the families' declarations, in the family order. `ny.ny_district_fire_other_day`
 * is not declared: no published year of it was found, and no fixture exercises it (D-997 item 5).
 */
const declaredRules: readonly RuleDeclaration[] = [
  ...partisanRules('ny_partisan'),
  ...partisanRules('ny_county_partisan'),
  ...MUNICIPAL_RULES,
  ...SCHOOLS_RULES,
  ...SPECIAL_DISTRICT_RULES,
  ...COURTS_RULES,
  ...PARTY_RULES,
];

const SUITE: StateSuiteInput = {
  state: 'NY',
  rules: nyRules,
  fixtures: NY_FIXTURES,
  declaredRules,
  // The county boards of elections whose calendars the fixtures cite, the bodies whose own notices
  // the school and fire district fixtures cite, and the statute hosts.
  officialHosts: [
    'elections.erie.gov',
    'elections.ny.gov',
    'erie.gov',
    'tompkinscountyny.gov',
    'westchestergov.com',
    'wynantskillufsd.org',
    'hudsoncsd.org',
    'townofcopakeny.gov',
    'www.nysenate.gov',
    'nysenate.gov',
    'legislation.nysenate.gov',
    'nyc.gov',
  ],
  partisanOfficeTypes: [
    ...new Set([
      'governor',
      'statewide-executive-other',
      'attorney-general',
      'state-treasurer',
      'us-senate',
      'us-house',
      'state-senate',
      'state-house',
      ...NY_COUNTY_OFFICES.map((o) => o.officeTypeId),
      'mayor',
      'city-council',
      'township-board',
      'city-officer',
      'township-officer',
      // The county judges are nominated at the primary; the Supreme Court's justices by convention.
      'trial-judge',
    ]),
  ],
  partyPrimaryExempt: false,
};

runStateRulesSuite(SUITE);

function hand(fields: Partial<OfficeRef>): OfficeRef {
  return {
    ...fixtureOffice('NY', FIRE_COMMISSIONER, 'hand'),
    ...fields,
  };
}

const VILLAGE_TRUSTEES = hand({
  templateKey: 'village-trustees',
  officeTypeId: 'city-council',
  jurisdictionKind: 'city',
  partisan: true,
  schedule: NY_MUNI_VILLAGE,
  trackSet: NY_MUNI_VILLAGE,
  termYears: 2,
});
const FIRE_ISLAND = hand({ schedule: NY_DISTRICT_FIRE_JULY, trackSet: NY_DISTRICT_FIRE_OTHER_DAY });
const BELFAST = hand({ schedule: NY_DISTRICT_FIRE_BELFAST, trackSet: NY_DISTRICT_FIRE_OTHER_DAY });
const supreme = fixtureOffice('NY', SUPREME_COURT_EIGHTH, 'supreme court');
const countyCourt = fixtureOffice('NY', ERIE_COUNTY_COURT, 'county court');
const assembly = fixtureOffice('NY', STATE_HOUSE, 'assembly');

const PRIMARY_2026: ContestRef = { date: '2026-06-23', kind: 'primary', party: 'democratic' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

function general(date: string): ContestRef {
  return { date, kind: 'general', party: null };
}

function only(office: OfficeRef, contest: ContestRef, kind: TrackKind): TrackOut {
  const found = nyRules.filingTracks({ office, contest }).filter((t) => t.track === kind);
  const [one] = found;
  if (one === undefined || found.length !== 1) {
    throw new Error(`expected one ${kind} track, got ${String(found.length)}`);
  }
  return one;
}

/** Every track the composed module gives for every fixture case and fixture contest. */
function everyTrack(): { readonly id: string; readonly kinds: readonly TrackKind[] }[] {
  const out: { id: string; kinds: TrackKind[] }[] = [];
  for (const fixture of SUITE.fixtures) {
    for (const fixtureCase of fixture.cases) {
      const office = fixtureOffice('NY', fixtureCase.office, fixtureCase.id);
      out.push({
        id: fixtureCase.id,
        kinds: nyRules.filingTracks({ office, contest: fixtureCase.contest }).map((t) => t.track),
      });
    }
    for (const contest of fixture.contests) {
      const office = fixtureOffice('NY', contest.office, contest.id);
      for (const found of nyRules.contests({ office, year: contest.year })) {
        out.push({
          id: contest.id,
          kinds: nyRules
            .filingTracks({
              office,
              contest: { date: found.date, kind: found.kind, party: found.party },
            })
            .map((t) => t.track),
        });
      }
    }
  }
  return out;
}

describe('New York composed rules', () => {
  it('the module composes every family part with the state holidays', () => {
    expect(nyRules.state).toBe('NY');
    expect(nyRules.schedules).toEqual(PARTS.flatMap((part) => part.schedules));
    expect(nyRules.trackSets).toEqual(PARTS.flatMap((part) => part.trackSets));
    expect(nyRules.schedules).toHaveLength(19);
    expect(nyRules.trackSets).toHaveLength(16);
    expect(nyRules.holidays(2026)).toEqual(nyHolidays(2026));
  });

  it("every family's fixtures reproduce the published calendars", async () => {
    await eachZone(() => {
      // Statewide 8, counties 7, municipal 7, schools 8, special districts 3, courts 6, party 5
      // (the State Board's 2024 and 2026 calendars beside the county boards' own).
      expect(
        [
          NY_STATEWIDE_FIXTURES,
          NY_COUNTIES_FIXTURES,
          NY_MUNICIPAL_FIXTURES,
          NY_SCHOOLS_FIXTURES,
          NY_SPECIAL_DISTRICTS_FIXTURES,
          NY_COURTS_FIXTURES,
          NY_PARTY_FIXTURES,
        ].map((f) => f.length),
      ).toEqual([8, 7, 7, 8, 3, 6, 5]);
      expect(NY_FIXTURES).toHaveLength(44);
      expect(checkMatchesCalendar(SUITE)).toEqual([]);
    });
  });

  it("the state's holidays move the cases the families left", async () => {
    await eachZone(() => {
      // No family left a published case to this test: no published date moved over a New York
      // holiday the federal list lacks.
      expect(NY_COUNTIES_STATE_TEST_CASES).toEqual([]);
      expect(NY_SPECIAL_DISTRICTS_STATE_FIXTURES).toEqual([]);
      // Every declaration holds on New York's own list: the never-roll walks, and the roll cases.
      expect(checkThreeYearsAndRoll(SUITE)).toEqual([]);
      // The list serves 2020, the year before the earliest fixture year (the 2021 school notice):
      // General Construction Law § 24 as chapter 347 of the laws of 1984 left it, before Juneteenth
      // (chapter 249 of the laws of 2020). Independence day, a Saturday, and Flag day, a Sunday, are
      // not moved.
      expect(nyHolidays(2020).holidays.map((h) => h.date)).toEqual([
        '2020-01-01',
        '2020-01-20',
        '2020-02-12',
        '2020-02-17',
        '2020-05-25',
        '2020-06-14',
        '2020-07-04',
        '2020-09-07',
        '2020-10-12',
        '2020-11-03',
        '2020-11-11',
        '2020-11-26',
        '2020-12-25',
      ]);
      expect(nyHolidays(2021).holidays.map((h) => h.date)).toContain('2021-06-19');
      expect(() => nyHolidays(2019)).toThrow(RangeError);
      // The village rule's roll case on the composed module: the 2030 village election is Tuesday,
      // March 19; thirty-five days before is Tuesday, February 12, Lincoln's birthday, so the last
      // day moves to Wednesday, February 13, 2030 (Election Law §§ 15-108(8), 1-106(1)).
      const village = only(VILLAGE_TRUSTEES, general('2030-03-19'), 'independent');
      expect(village.closesOn.value).toBe('2030-02-13');
      expect(weekdayOf('2030-02-12')).toBe(TUESDAY);
      // The fire districts with another election day (Town Law §§ 175(1), 176(7); General
      // Construction Law § 25-a(1)): Belfast's first Tuesday in December 2026 is December 1, and
      // twenty days before is Wednesday, November 11, Veterans' day, so the last day is Thursday,
      // November 12, 2026; Fire Island's second Tuesday in July 2030 is July 9, and twenty days
      // before is Wednesday, June 19, Juneteenth, so the last day is Thursday, June 20, 2030.
      expect(weekdayOf('2026-11-11')).toBe(WEDNESDAY);
      expect(only(BELFAST, general('2026-12-01'), 'nonpartisan').closesOn.value).toBe('2026-11-12');
      expect(weekdayOf('2030-06-19')).toBe(WEDNESDAY);
      expect(only(FIRE_ISLAND, general('2030-07-09'), 'nonpartisan').closesOn.value).toBe(
        '2030-06-20',
      );
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const all = everyTrack();
      for (const { id, kinds } of all) {
        expect(new Set(kinds).size, id).toBe(kinds.length);
      }
      expect(all.length).toBeGreaterThan(60);
    });
  });

  it('Supreme Court has no primary track', async () => {
    await eachZone(() => {
      // Election Law § 6-106: the judicial district convention nominates; the general contest has
      // the independent petition only, and the primary gives the office no track.
      expect(
        nyRules.filingTracks({ office: supreme, contest: GENERAL_2026 }).map((t) => t.track),
      ).toEqual(['independent']);
      expect(nyRules.filingTracks({ office: supreme, contest: PRIMARY_2026 })).toEqual([]);
      // The county judges petition onto the primary: filing March 30 to April 6, 2026, as the
      // Erie County Board of Elections' 2026 calendar prints.
      const county = only(countyCourt, PRIMARY_2026, 'party_primary');
      expect([county.opensOn?.value, county.closesOn.value, county.petitionDue?.value]).toEqual([
        '2026-03-30',
        '2026-04-06',
        '2026-04-06',
      ]);
    });
  });

  it('the 2026 designating petition dates', async () => {
    await eachZone(() => {
      // Erie County's 2026 calendar: signatures from February 24, filing March 30 to April 6.
      const track = only(assembly, PRIMARY_2026, 'party_primary');
      expect([
        track.petitionOpens?.value,
        track.opensOn?.value,
        track.closesOn.value,
        track.petitionDue?.value,
      ]).toEqual(['2026-02-24', '2026-03-30', '2026-04-06', '2026-04-06']);
      // Independent petitions May 19 to 26, 2026.
      const independent = only(assembly, GENERAL_2026, 'independent');
      expect([independent.opensOn?.value, independent.closesOn.value]).toEqual([
        '2026-05-19',
        '2026-05-26',
      ]);
    });
  });

  it('run plans pass the state-template rules', async () => {
    await eachZone(() => {
      const tracks: readonly (TrackKind | null)[] = [
        'party_primary',
        'incumbent',
        'independent',
        'nonpartisan',
        'write_in',
        null,
      ];
      // One date inside each version the parts hold: the schools part from 2021, the statewide and
      // party parts from 2022, the counties and courts parts from 2023, the 2026 filing act's year,
      // and the school city-district petition text from July 1, 2027.
      const days = ['2021-03-01', '2022-03-01', '2023-03-01', '2026-03-01', '2027-08-01'];
      let templates = 0;
      for (const part of PARTS) {
        const alone = partRulesForTest('NY', part, nyHolidays);
        for (const officeTypeId of part.runPlanOfficeTypes) {
          for (const on of days) {
            for (const kind of tracks) {
              const template = nyRules.runPlan(officeTypeId, kind, on);
              expect(template, `${officeTypeId} ${String(kind)} ${on}`).toEqual(
                alone.runPlan(officeTypeId, kind, on),
              );
              if (template !== null) {
                assertRunPlanTemplate(template, 'NY');
                templates += 1;
              }
            }
          }
        }
      }
      expect(templates).toBeGreaterThan(60);
    });
  });

  it('run plan for a convention nominee', () => {
    const plan = nyRules.runPlan('trial-judge', null, '2026-01-15');
    if (plan === null) {
      throw new Error('no convention template');
    }
    assertRunPlanTemplate(plan, 'NY');
    expect(RunPlanTemplateSchema.safeParse(plan).success).toBe(true);
    expect(plan.steps.map((s) => s.id)).toEqual([
      'check_eligibility',
      'choose_ballot_line',
      'collect_signatures',
      'prepare_declaration',
      'pay_filing_fee',
      'file_paperwork',
      'confirm_on_ballot',
    ]);
    // The convention nominates; the candidate files no paper for the party's nomination.
    expect(plan.steps.find((s) => s.id === 'choose_ballot_line')?.note).toEqual({
      quote:
        'Party nominations for the office of justice of the supreme court shall be made by the judicial district convention.',
      sourceUrl: 'https://legislation.nysenate.gov/pdf/laws/ELN6-106',
      ruleCitation: 'N.Y. Election Law § 6-106',
    });
    // The type's party-primary template is the county judges' designating petition (the default
    // for a type with convention and primary offices both).
    const designating = nyRules.runPlan('trial-judge', 'party_primary', '2026-01-15');
    if (designating === null) {
      throw new Error('no designating template');
    }
    assertRunPlanTemplate(designating, 'NY');
    expect(designating.steps.find((s) => s.id === 'choose_ballot_line')?.note?.ruleCitation).toBe(
      'N.Y. Election Law § 6-110',
    );
  });

  it('run plan for a designating-petition filer', () => {
    const plan = nyRules.runPlan('state-house', 'party_primary', '2026-03-01');
    if (plan === null) {
      throw new Error('no designating template for the Assembly');
    }
    assertRunPlanTemplate(plan, 'NY');
    expect(RunPlanTemplateSchema.safeParse(plan).success).toBe(true);
    expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['register_committee', null],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    expect(plan.steps.find((s) => s.id === 'register_committee')?.note?.ruleCitation).toBe(
      'N.Y. Election Law § 14-118(1)',
    );
  });

  it('run plan for a school board candidate', () => {
    const plan = nyRules.runPlan('school-board', 'nonpartisan', '2026-03-01');
    if (plan === null) {
      throw new Error('no school board template');
    }
    assertRunPlanTemplate(plan, 'NY');
    expect(RunPlanTemplateSchema.safeParse(plan).success).toBe(true);
    expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
  });

  it('no computed 2028 date in a fixture', () => {
    // D-380: New York's computed first_2028_window_opens of data/wave-dates.yaml, and no 2028 date.
    for (const fixture of SUITE.fixtures) {
      const text = JSON.stringify(fixture);
      expect(text, fixture.source.url).not.toContain('2028-01-27');
      expect(text, fixture.source.url).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});
