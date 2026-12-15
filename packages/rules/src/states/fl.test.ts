// Florida's composed module (D-950, D-951): every family's fixtures through the shared checker with
// the state's own holidays (the legal holidays of s. 683.01, F.S.), and Florida cases through the
// composed module. Every expected date is written by hand from the cited sections and the Division
// of Elections' calendars the fixtures quote, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  FL_FIXTURES,
  FL_MUNICIPAL_FIXTURES,
  FL_SCHOOLS_DECLARED_RULES,
  FL_SCHOOLS_FIXTURES,
  FL_SPECIAL_DISTRICTS_DECLARED_RULES,
  FL_SPECIAL_DISTRICTS_STATE_DECLARED_RULES,
  FL_STATEWIDE_FEDERAL_FIXTURES,
  FL_STATE_TEST_CASES,
  flSchoolsStateDeclaredRules,
} from '../__fixtures__/fl/index.ts';
import { PARTISAN_FIXTURE_OFFICES as COUNTY_PARTISAN_OFFICES } from '../__fixtures__/fl/counties/offices.ts';
import { PRECINCT_COMMITTEE } from '../__fixtures__/fl/party/offices.ts';
import { PARTISAN_FIXTURE_OFFICES as SCHOOL_PARTISAN_OFFICES } from '../__fixtures__/fl/schools/offices.ts';
import { federalHolidays } from '../dates.ts';
import {
  checkMatchesCalendar,
  checkThreeYearsAndRoll,
  fixtureOffice,
  runStateRulesSuite,
} from '../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../testing/check-fixtures.ts';
import { partRulesForTest } from '../testing/part.ts';
import type { Citation, ContestRef, OfficeRef, TrackKind, TrackOut } from '../types.ts';
import { flRules } from './fl.ts';
import {
  FL_COUNTY_MIAMI_DADE,
  FL_COUNTY_PARTISAN,
  FL_COUNTY_STATE_ATTORNEY,
  flCountiesPart,
} from './fl/counties.ts';
import { FL_COURT_CIRCUIT, FL_COURT_COUNTY, flCourtsPart } from './fl/courts.ts';
import { FL_HOLIDAYS_FIRST_YEAR, flHolidays } from './fl/holidays.ts';
import { flMunicipalPart } from './fl/municipal.ts';
import { FL_PARTY_EXECUTIVE_COMMITTEE, QUALIFYING, flPartyPart } from './fl/party.ts';
import {
  FL_SCHOOL_BOARD_PERIOD,
  FL_SUPERINTENDENT_PERIOD,
  FL_SUPERINTENDENT_WRITE_IN,
  flSchoolsPart,
} from './fl/schools.ts';
import { flSpecialDistrictsPart } from './fl/special-districts.ts';
import {
  FL_QUALIFYING_SECTION,
  FL_STATE,
  FL_WRITE_IN_SECTION,
  flStatewidePart,
} from './fl/statewide.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';

const PARTS = [
  flStatewidePart,
  flCountiesPart,
  flMunicipalPart,
  flSchoolsPart,
  flSpecialDistrictsPart,
  flCourtsPart,
  flPartyPart,
] as const;

/** The fixture case `id`, by its office and contest. */
function caseOf(id: string) {
  const found = [...FL_FIXTURES, ...FL_STATEWIDE_FEDERAL_FIXTURES]
    .flatMap((fixture) => fixture.cases)
    .find((fixtureCase) => fixtureCase.id === id);
  if (found === undefined) {
    throw new Error(`no fixture case ${id}`);
  }
  return found;
}

/**
 * The citation the module gives the closing day of a rule's track: the one statute section that
 * fixes the day, as the part quotes it. Read from the module only for its words; every date the
 * declarations check comes from the published calendars.
 */
function closeStatute(trackSet: string, track: TrackKind): Citation {
  const fixtureCase = FL_FIXTURES.flatMap((fixture) => fixture.cases).find(
    (c) => c.office.trackSet === trackSet && c.expect.some((t) => t.track === track),
  );
  if (fixtureCase === undefined) {
    throw new Error(`no fixture case for ${trackSet} ${track}`);
  }
  const found = flRules
    .filingTracks({
      office: fixtureOffice('FL', fixtureCase.office, fixtureCase.id),
      contest: fixtureCase.contest,
    })
    .find((t) => t.track === track);
  if (found === undefined) {
    throw new Error(`no ${track} track for ${fixtureCase.id}`);
  }
  return found.closesOn.citation;
}

const STATE_CLOSE =
  'Qualifying ends at noon of the 67th day before the primary (s. 99.061(1) and (2)); the primary is the Tuesday from 17 to 23 August eleven weeks before the general (s. 100.061), so the day is a Friday from 11 to 17 June. No section of the Election Code moves a qualifying day off a legal holiday, and the 2024 calendar ends qualifying on Friday 14 June, Flag Day (s. 683.01(1)(n)), unmoved.';
const STATE_GENERAL_CLOSE =
  'A candidate with no party affiliation (s. 99.0955(1)) and a write-in candidate (s. 99.061(4)(a)) qualify in the same period, which ends at noon of the 67th day before the primary; the primary is the Tuesday eleven weeks before the general (s. 100.061), so the day is the 144th before the general, a Friday from 11 to 17 June. The 2024 calendar ends it on Friday 14 June, Flag Day, unmoved.';
const APRIL_CLOSE =
  'Qualifying ends at noon of the 116th day before the primary (s. 99.061(1) for the state attorney and public defender, s. 105.031(1) for a judge); the primary is a Tuesday from 17 to 23 August, so the day is a Friday from 23 to 29 April, which Good Friday and Confederate Memorial Day (s. 683.01(1)(i), (k)) can reach. No section moves a qualifying day off a legal holiday, and the 2024 calendar ends the period on Friday 26 April, Confederate Memorial Day, unmoved.';
const APRIL_GENERAL_CLOSE =
  'A candidate with no party affiliation and a write-in candidate qualify in the same April period, which ends at noon of the 116th day before the primary; the primary is the Tuesday eleven weeks before the general (s. 100.061), so the day is the 193rd before the general, a Friday from 23 to 29 April. The 2024 calendar ends it on Friday 26 April, Confederate Memorial Day, unmoved.';
const MIAMI_DADE_CLOSE =
  "Miami-Dade's charter offices qualify from the 84th day to noon of the 70th day before the election (Home Rule Charter, s. 3.04(A)); the primary is a Tuesday from 17 to 23 August, so the close is a Tuesday from 8 to 14 June, which Flag Day (14 June, s. 683.01(1)(n)) can reach. No section moves the day off a legal holiday, and the county's 2022 qualifying ended on Tuesday 14 June, Flag Day, unmoved.";

function fallsWhere(
  trackSet: string,
  track: TrackKind,
  daysBeforeContest: number,
  statute: Citation,
  reason: string,
): RuleDeclaration {
  return {
    id: `fl.${trackSet}.${track}`,
    trackSet,
    track,
    rolled: {
      fallsWhereItFalls: true,
      fields: ['closesOn'],
      on: { daysBeforeContest },
      statute,
      reason,
    },
  };
}

/**
 * The union of the families' declarations on Florida's holidays, in the family order. Where a
 * family declared never-rolls on the federal list, the state's list adds Flag Day (14 June),
 * Confederate Memorial Day (26 April) and Good Friday, which the Friday closes can reach, and the
 * 2024 calendar shows each close left where it fell: those closes fall where they fall here, as
 * the families' records say for the state test.
 */
const declaredRules: readonly RuleDeclaration[] = [
  // Statewide (the state period; the federal period waits, see the held fixtures below).
  fallsWhere(FL_STATE, 'party_primary', 67, FL_QUALIFYING_SECTION, STATE_CLOSE),
  fallsWhere(FL_STATE, 'independent', 144, FL_QUALIFYING_SECTION, STATE_GENERAL_CLOSE),
  fallsWhere(FL_STATE, 'write_in', 144, FL_WRITE_IN_SECTION, STATE_GENERAL_CLOSE),
  // Counties.
  fallsWhere(
    FL_COUNTY_PARTISAN,
    'party_primary',
    67,
    closeStatute(FL_COUNTY_PARTISAN, 'party_primary'),
    STATE_CLOSE,
  ),
  fallsWhere(
    FL_COUNTY_PARTISAN,
    'independent',
    144,
    closeStatute(FL_COUNTY_PARTISAN, 'independent'),
    STATE_GENERAL_CLOSE,
  ),
  fallsWhere(
    FL_COUNTY_PARTISAN,
    'write_in',
    144,
    closeStatute(FL_COUNTY_PARTISAN, 'write_in'),
    STATE_GENERAL_CLOSE,
  ),
  fallsWhere(
    FL_COUNTY_STATE_ATTORNEY,
    'party_primary',
    116,
    closeStatute(FL_COUNTY_STATE_ATTORNEY, 'party_primary'),
    APRIL_CLOSE,
  ),
  fallsWhere(
    FL_COUNTY_STATE_ATTORNEY,
    'independent',
    193,
    closeStatute(FL_COUNTY_STATE_ATTORNEY, 'independent'),
    APRIL_GENERAL_CLOSE,
  ),
  fallsWhere(
    FL_COUNTY_STATE_ATTORNEY,
    'write_in',
    193,
    closeStatute(FL_COUNTY_STATE_ATTORNEY, 'write_in'),
    APRIL_GENERAL_CLOSE,
  ),
  fallsWhere(
    FL_COUNTY_MIAMI_DADE,
    'nonpartisan',
    70,
    closeStatute(FL_COUNTY_MIAMI_DADE, 'nonpartisan'),
    MIAMI_DADE_CLOSE,
  ),
  // Municipal: none (the track set gives no track; no fixture).
  // Schools.
  ...flSchoolsStateDeclaredRules({
    boardPeriod: FL_SCHOOL_BOARD_PERIOD,
    superintendentPeriod: FL_SUPERINTENDENT_PERIOD,
    superintendentWriteIn: FL_SUPERINTENDENT_WRITE_IN,
  }),
  // Special districts.
  ...FL_SPECIAL_DISTRICTS_STATE_DECLARED_RULES,
  // Courts.
  ...[FL_COURT_CIRCUIT, FL_COURT_COUNTY].flatMap((trackSet) => [
    fallsWhere(trackSet, 'nonpartisan', 116, closeStatute(trackSet, 'nonpartisan'), APRIL_CLOSE),
    fallsWhere(trackSet, 'write_in', 193, closeStatute(trackSet, 'write_in'), APRIL_GENERAL_CLOSE),
  ]),
  // Party.
  fallsWhere(FL_PARTY_EXECUTIVE_COMMITTEE, 'party_primary', 67, QUALIFYING, STATE_CLOSE),
];

const OFFICIAL_HOSTS = [
  'files.floridados.gov',
  'dos.fl.gov',
  'www.leg.state.fl.us',
  'www.flsenate.gov',
  'flsenate.gov',
  'miamidade.gov',
];

const SUITE: StateSuiteInput = {
  state: 'FL',
  rules: flRules,
  fixtures: FL_FIXTURES,
  declaredRules,
  officialHosts: OFFICIAL_HOSTS,
  // The statewide family's partisan office types (the seats in Congress wait with the federal
  // rules), the county officers' and the elected superintendents'. Courts, school boards, special
  // districts and party offices are not partisan office types: judicial and school board races are
  // nonpartisan (ss. 105.011, 105.051), and a party office has no independent filer.
  partisanOfficeTypes: [
    ...new Set([
      'governor',
      'statewide-executive-other',
      'attorney-general',
      'state-treasurer',
      'state-senate',
      'state-house',
      ...COUNTY_PARTISAN_OFFICES.map((office) => office.officeTypeId),
      ...SCHOOL_PARTISAN_OFFICES.map((office) => office.officeTypeId),
    ]),
  ],
  partyPrimaryExempt: false,
};

runStateRulesSuite(SUITE);

const precinct: OfficeRef = fixtureOffice('FL', PRECINCT_COMMITTEE, 'precinct committee');

/** Every track the composed module gives for every fixture case and fixture contest. */
function everyTrack(): { readonly id: string; readonly tracks: readonly TrackOut[] }[] {
  const out: { id: string; tracks: readonly TrackOut[] }[] = [];
  for (const fixture of [...FL_FIXTURES, ...FL_STATEWIDE_FEDERAL_FIXTURES]) {
    for (const fixtureCase of fixture.cases) {
      out.push({
        id: fixtureCase.id,
        tracks: flRules.filingTracks({
          office: fixtureOffice('FL', fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        }),
      });
    }
    for (const contest of fixture.contests) {
      const target = fixtureOffice('FL', contest.office, contest.id);
      for (const found of flRules.contests({ office: target, year: contest.year })) {
        out.push({
          id: `${contest.id} ${found.date} ${String(found.party)}`,
          tracks: flRules.filingTracks({
            office: target,
            contest: { date: found.date, kind: found.kind, party: found.party },
          }),
        });
      }
    }
  }
  return out;
}

describe('Florida composed rules', () => {
  it('the module composes every family part with the state holidays', () => {
    expect(flRules.state).toBe('FL');
    expect(flRules.schedules).toEqual(PARTS.flatMap((part) => part.schedules));
    expect(flRules.trackSets).toEqual(PARTS.flatMap((part) => part.trackSets));
    expect(flRules.holidays(2026)).toEqual(flHolidays(2026));
    // Chapter 145 prices the county officers (county_pay: mixed): only the counties part gives
    // countyPay, and the composed module delegates to it.
    expect(PARTS.filter((part) => part.countyPay !== undefined)).toEqual([flCountiesPart]);
  });

  it("every family's fixtures reproduce the published calendars", async () => {
    await eachZone(() => {
      const counts = [
        FL_FIXTURES.length,
        FL_MUNICIPAL_FIXTURES.length,
        FL_STATEWIDE_FEDERAL_FIXTURES.length,
      ];
      // Statewide 8 (the federal 4 held), counties 7, municipal 0, schools 8, special districts 4,
      // courts 3, party 5.
      expect(counts).toEqual([35, 0, 4]);
      expect(checkMatchesCalendar(SUITE)).toEqual([]);
      // The federal fixtures are checked on their own: their rules have no declaration yet.
      expect(
        checkMatchesCalendar({
          ...SUITE,
          fixtures: FL_STATEWIDE_FEDERAL_FIXTURES,
          declaredRules: [],
          partisanOfficeTypes: ['us-house', 'us-senate'],
        }),
      ).toEqual([]);
    });
  });

  it("the state's holidays move the cases the families left", async () => {
    await eachZone(() => {
      // The schools family's four 2020 cases need the 2019 calendar, which the state's list serves
      // (s. 683.01 from 2019); none moved over a holiday.
      expect(FL_STATE_TEST_CASES).toEqual([
        'fl-2020-miami-dade-school-board-district-1-nonpartisan',
        'fl-2020-miami-dade-school-board-district-1-write-in',
        'fl-2020-liberty-superintendent-party-primary',
        'fl-2020-liberty-superintendent-general',
      ]);
      for (const id of FL_STATE_TEST_CASES) {
        expect(
          FL_SCHOOLS_FIXTURES.flatMap((f) => f.cases).some((c) => c.id === id),
          id,
        ).toBe(true);
      }
      expect(FL_HOLIDAYS_FIRST_YEAR).toBe(2019);
      expect(() => flRules.holidays(2018)).toThrow(RangeError);
      expect(checkThreeYearsAndRoll(SUITE)).toEqual([]);
      // s. 683.01(1)(n): Flag Day, Friday 14 June 2024, is a state holiday the federal list lacks;
      // the 2024 calendar closes the state period that day, unmoved.
      expect(flRules.holidays(2024).holidays.map((h) => h.date)).toContain('2024-06-14');
      expect(federalHolidays(2024).map((h) => h.date)).not.toContain('2024-06-14');
      expect(caseOf('fl-2024-house-1-party-primary').expect[0]?.closesOn).toBe('2024-06-14');
      // s. 683.01(1)(k): Confederate Memorial Day, Friday 26 April 2024, closed the April period.
      expect(flRules.holidays(2024).holidays.map((h) => h.date)).toContain('2024-04-26');
      // On the state's list the families' federal-list never-rolls declarations do not hold.
      const neverOnState = checkThreeYearsAndRoll({
        ...SUITE,
        declaredRules: [...FL_SCHOOLS_DECLARED_RULES, ...FL_SPECIAL_DISTRICTS_DECLARED_RULES],
      });
      expect(neverOnState.some((p) => p.detail.includes('2024-06-14'))).toBe(true);
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const all = everyTrack();
      for (const { id, tracks } of all) {
        const kinds = tracks.map((t) => t.track);
        expect(new Set(kinds).size, id).toBe(kinds.length);
      }
      expect(all.length).toBeGreaterThan(50);
    });
  });

  it('the 2028 cycle of a state office', async () => {
    await eachZone(() => {
      // s. 100.031: the general on the first Tuesday after the first Monday in November, 7
      // November 2028; s. 100.061: the primary eleven weeks before, 22 August. Art. III, s. 15(b):
      // the House every even year. s. 99.061(1): qualifying from noon of the 71st day before the
      // primary (Monday 12 June) to noon of the 67th (Friday 16 June); petitions before noon of
      // the 28th day before it opens (Monday 15 May, s. 99.095(3)).
      const house = fixtureOffice('FL', caseOf('fl-2024-house-1-party-primary').office, 'house');
      expect(
        flRules
          .contests({ office: house, year: 2028 })
          .map((c) => [c.date, c.kind, c.party, c.electsOutright]),
      ).toEqual([
        ['2028-08-22', 'primary', 'democratic', false],
        ['2028-08-22', 'primary', 'republican', false],
        ['2028-11-07', 'general', null, false],
      ]);
      const primary: ContestRef = { date: '2028-08-22', kind: 'primary', party: 'republican' };
      expect(
        flRules
          .filingTracks({ office: house, contest: primary })
          .map((t) => [
            t.track,
            t.opensOn?.value ?? null,
            t.closesOn.value,
            t.closesTime?.value ?? null,
            t.petitionDue?.value ?? null,
          ]),
      ).toEqual([['party_primary', '2028-06-12', '2028-06-16', '12:00', '2028-05-15']]);
    });
  });

  it('a precinct committee member qualifies in the state period', async () => {
    await eachZone(() => {
      // s. 103.091(4): elected at the primary of the presidential year, qualifying with the
      // supervisor of elections in the state period: noon 12 June to noon 16 June 2028.
      const contests = flRules.contests({ office: precinct, year: 2028 });
      expect(contests.map((c) => [c.date, c.kind, c.party])).toEqual([
        ['2028-08-22', 'primary', 'democratic'],
        ['2028-08-22', 'primary', 'republican'],
      ]);
      expect(flRules.contests({ office: precinct, year: 2026 })).toEqual([]);
      expect(
        flRules
          .filingTracks({
            office: precinct,
            contest: { date: '2028-08-22', kind: 'primary', party: 'republican' },
          })
          .map((t) => [t.track, t.opensOn?.value ?? null, t.closesOn.value]),
      ).toEqual([['party_primary', '2028-06-12', '2028-06-16']]);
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
      let templates = 0;
      for (const part of PARTS) {
        const alone = partRulesForTest('FL', part, flHolidays);
        for (const officeTypeId of part.runPlanOfficeTypes) {
          for (const on of ['2022-01-10', '2024-05-01', '2025-12-15', '2026-05-01', '2027-12-15']) {
            for (const kind of tracks) {
              const template = flRules.runPlan(officeTypeId, kind, on);
              expect(template, `${officeTypeId} ${String(kind)} ${on}`).toEqual(
                alone.runPlan(officeTypeId, kind, on),
              );
              if (template !== null) {
                assertRunPlanTemplate(template, 'FL');
                templates += 1;
              }
            }
          }
        }
      }
      expect(templates).toBeGreaterThan(20);
    });
  });

  it('no computed date in a fixture', () => {
    // D-380: no 2028 calendar of Florida's is published, so no fixture holds a 2028 date.
    for (const fixture of [...FL_FIXTURES, ...FL_STATEWIDE_FEDERAL_FIXTURES]) {
      expect(JSON.stringify(fixture), fixture.source.url).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});
