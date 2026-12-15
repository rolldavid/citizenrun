// Oklahoma's composed module (D-950, D-951): every family's fixtures through the shared checker
// with the state's own holidays (25 O.S. § 82.1(A), off which 26 O.S. §§ 1-106 and 3-101(C) move
// an election event or a filing day), and the Oklahoma cases through the composed module. Every
// expected date is written by hand from the cited sections and the State Election Board's and the
// Conservation Commission's publications the fixtures quote, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  OK_COUNTIES_STATE_TEST_CASES,
  OK_COURTS_STATE_TEST_CASES,
  OK_FIXTURES,
  OK_MUNICIPAL_EARLIER_FIXTURES,
  OK_SCHOOLS_DECLARED_RULES,
  OK_SPECIAL_DISTRICTS_DECLARED_RULES,
  OK_SPECIAL_DISTRICTS_STATE_TEST_CASES,
} from '../__fixtures__/ok/index.ts';
import { PARTISAN_FIXTURE_OFFICES } from '../__fixtures__/ok/counties/offices.ts';
import { SUPREME_COURT_1 } from '../__fixtures__/ok/courts/offices.ts';
import {
  COUNTY_CENTRAL_COMMITTEE_CHAIR,
  COUNTY_CENTRAL_COMMITTEE_MEMBER,
} from '../__fixtures__/ok/party/offices.ts';
import { FIRE_DIRECTOR } from '../__fixtures__/ok/special-districts/offices.ts';
import { GOVERNOR, SENATOR_ODD } from '../__fixtures__/ok/statewide/offices.ts';
import { federalHolidays } from '../dates.ts';
import {
  checkMatchesCalendar,
  checkThreeYearsAndRoll,
  fixtureOffice,
  runStateRulesSuite,
} from '../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../testing/check-fixtures.ts';
import { partRulesForTest } from '../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../types.ts';
import { okRules } from './ok.ts';
import { okCountiesPart } from './ok/counties.ts';
import { okCourtsPart } from './ok/courts.ts';
import { okHolidays } from './ok/holidays.ts';
import { OK_MUNI_NONPARTISAN, okMunicipalPart } from './ok/municipal.ts';
import { OK_PARTY_COUNTY_CENTRAL_COMMITTEE, OK_PARTY_NO_FILING, okPartyPart } from './ok/party.ts';
import { okSchoolsPart } from './ok/schools.ts';
import { okSpecialDistrictsPart } from './ok/special-districts.ts';
import { OK_PARTISAN, okStatewidePart } from './ok/statewide.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';

const PARTS = [
  okStatewidePart,
  okCountiesPart,
  okMunicipalPart,
  okSchoolsPart,
  okSpecialDistrictsPart,
  okCourtsPart,
  okPartyPart,
] as const;

/**
 * 26 O.S. § 5-110's April period, from the first (before Laws 2023, c. 329, the second) Wednesday
 * of April to the Friday after it: always weekdays from 1 to 16 April, when 25 O.S. § 82.1(A) holds
 * no holiday, so § 3-101(C) never moves it. The families' declarations, each as its family test has
 * it.
 */
const APRIL_PERIOD =
  'The filing period runs from a Wednesday in the first half of April to the Friday after it (26 O.S. § 5-110): always weekdays, and 25 O.S. § 82.1(A) holds no holiday in April, so the next-business-day rule of 26 O.S. § 3-101(C) never moves it.';

/** The union of the families' declarations, in the family order. */
const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ok.ok_partisan.party_primary',
    trackSet: OK_PARTISAN,
    track: 'party_primary',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: APRIL_PERIOD },
  },
  {
    id: 'ok.ok_partisan.independent',
    trackSet: OK_PARTISAN,
    track: 'independent',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: APRIL_PERIOD },
  },
  {
    id: 'ok.ok_county_partisan.party_primary',
    trackSet: 'ok_county_partisan',
    track: 'party_primary',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: APRIL_PERIOD },
  },
  {
    id: 'ok.ok_county_partisan.independent',
    trackSet: 'ok_county_partisan',
    track: 'independent',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: APRIL_PERIOD },
  },
  {
    id: 'ok.ok_muni_nonpartisan.nonpartisan',
    trackSet: OK_MUNI_NONPARTISAN,
    track: 'nonpartisan',
    // The window opens on the first Monday in February (February 1 to 7) and closes on the
    // Wednesday after (February 3 to 9); 25 O.S. § 82.1(A) puts Presidents' Day on the third
    // Monday in February (February 15 to 21) and no other holiday in those weeks.
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        '11 O.S. 16-110 opens the window on the first Monday in February and closes it on the Wednesday after: February 1 to 9, days no Oklahoma holiday can take',
    },
  },
  ...OK_SCHOOLS_DECLARED_RULES,
  ...OK_SPECIAL_DISTRICTS_DECLARED_RULES,
  {
    id: 'ok.ok_court_district.nonpartisan',
    trackSet: 'ok_court_district',
    track: 'nonpartisan',
    rolled: {
      sparse: true,
      publishedYears: [2022, 2026],
      awaited:
        "The State Election Board's 2030 District Judge and Associate District Judge filing packets, when published; its 2018 list book is in reach but older than the holiday lists the rules serve.",
      roll: { never: true, fields: ['opensOn', 'closesOn'], reason: APRIL_PERIOD },
      reason:
        'District judges and associate district judges are elected every four years (Const. art. VII, § 8(f)), so the packets in reach give the rule 2022 and 2026; the 2030 period is worked by hand from 26 O.S. §§ 5-110 and 5-115.',
    },
  },
];

const SUITE: StateSuiteInput = {
  state: 'OK',
  rules: okRules,
  fixtures: OK_FIXTURES,
  declaredRules,
  // The State Election Board's host, the Legislature's and the Conservation Commission's.
  officialHosts: ['oklahoma.gov', 'oklegislature.gov', 'conservation.ok.gov'],
  partisanOfficeTypes: [
    // The statewide family's.
    'governor',
    'statewide-executive-other',
    'attorney-general',
    'state-treasurer',
    'labor-commissioner',
    'insurance-commissioner',
    'utility-commission',
    'state-senate',
    'state-house',
    'us-house',
    'us-senate',
    // The counties family's.
    ...new Set(PARTISAN_FIXTURE_OFFICES.map((office) => office.officeTypeId)),
    // The schools family's State Superintendent of Public Instruction.
    'state-education-board',
  ],
  partyPrimaryExempt: false,
};

runStateRulesSuite(SUITE);

/** A fixture office with the OfficeRef keys its fixtures leave unstated. */
function office(fixture: Parameters<typeof fixtureOffice>[1], id: string): OfficeRef {
  return fixtureOffice('OK', fixture, id);
}

const governor = office(GOVERNOR, 'governor');
const senator = office(SENATOR_ODD, 'senator');
const fire = office(FIRE_DIRECTOR, 'fire');
const justice = office(SUPREME_COURT_1, 'justice');
const chair = office(COUNTY_CENTRAL_COMMITTEE_CHAIR, 'chair');
const member = office(COUNTY_CENTRAL_COMMITTEE_MEMBER, 'member');

function contestRows(target: OfficeRef, year: number) {
  return okRules
    .contests({ office: target, year })
    .map((c) => [c.date, c.kind, c.party, c.electsOutright]);
}

function only(target: OfficeRef, contest: ContestRef, kind: TrackKind): TrackOut {
  const found = okRules.filingTracks({ office: target, contest }).filter((t) => t.track === kind);
  const [one] = found;
  if (one === undefined || found.length !== 1) {
    throw new Error(`expected one ${kind} track, got ${String(found.length)}`);
  }
  return one;
}

/** Every track the composed module gives for every fixture case and fixture contest. */
function everyTrack(): { readonly id: string; readonly tracks: readonly TrackOut[] }[] {
  const out: { id: string; tracks: readonly TrackOut[] }[] = [];
  for (const fixture of SUITE.fixtures) {
    for (const fixtureCase of fixture.cases) {
      out.push({
        id: fixtureCase.id,
        tracks: okRules.filingTracks({
          office: office(fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        }),
      });
    }
    for (const contest of fixture.contests) {
      const target = office(contest.office, contest.id);
      for (const found of okRules.contests({ office: target, year: contest.year })) {
        out.push({
          id: `${contest.id} ${found.date} ${String(found.party)}`,
          tracks: okRules.filingTracks({
            office: target,
            contest: { date: found.date, kind: found.kind, party: found.party },
          }),
        });
      }
    }
  }
  return out;
}

describe('Oklahoma composed rules', () => {
  it('the module composes every family part with the state holidays', () => {
    expect(okRules.state).toBe('OK');
    expect(okRules.schedules).toEqual(PARTS.flatMap((part) => part.schedules));
    expect(okRules.trackSets).toEqual(PARTS.flatMap((part) => part.trackSets));
    expect(okRules.holidays(2026)).toEqual(okHolidays(2026));
    // The counties family gives no countyPay: county_pay is local (19 O.S. § 180.62(B)).
    expect(PARTS.some((part) => part.countyPay !== undefined)).toBe(false);
  });

  it("every family's fixtures reproduce the published calendars", async () => {
    await eachZone(() => {
      // Statewide 8, counties 8, municipal 1 + 3, schools 7, special districts 8, courts 5 + 1
      // statute fixture, party 0.
      expect(OK_FIXTURES).toHaveLength(41);
      expect(checkMatchesCalendar(SUITE)).toEqual([]);
    });
  });

  it("the state's holidays move the cases the families left", async () => {
    await eachZone(() => {
      // No family left a fixture case to this test: no published date of any family moved over a
      // holiday of 25 O.S. § 82.1(A) that the federal list lacks.
      expect([
        ...OK_COUNTIES_STATE_TEST_CASES,
        ...OK_COURTS_STATE_TEST_CASES,
        ...OK_SPECIAL_DISTRICTS_STATE_TEST_CASES,
      ]).toEqual([]);
      // The municipal family's 2021 packet runs here with the state's holidays, whose calendar now
      // reaches back to 2020, the year its roll walk reads.
      expect(checkThreeYearsAndRoll(SUITE)).toEqual([]);
      expect(checkMatchesCalendar({ ...SUITE, fixtures: OK_MUNICIPAL_EARLIER_FIXTURES })).toEqual(
        [],
      );
      // § 82.1(A) holds the day after Thanksgiving, which the federal list lacks: Friday
      // November 27, 2026.
      expect(okRules.holidays(2026).holidays.map((h) => h.date)).toContain('2026-11-27');
      expect(federalHolidays(2026).map((h) => h.date)).not.toContain('2026-11-27');
      // New Year's Day 2022 is a Saturday, so the Friday before, December 31, 2021, is a holiday
      // in 2021; the 2020 calendar is served, 2019 is not.
      expect(okRules.holidays(2021).holidays.map((h) => h.date)).toContain('2021-12-31');
      expect(okRules.holidays(2020).holidays.map((h) => h.date)).toContain('2020-01-01');
      expect(() => okRules.holidays(2019)).toThrow(RangeError);
    });
  });

  it('the 2021 municipal declaration window', async () => {
    await eachZone(() => {
      // The State Election Board's 2021 municipal packet: "Opens 8:00 A.M., February 1, 2021
      // Closes 5:00 P.M., February 3, 2021", withdrawal by 5:00 p.m. on the Friday after.
      const [packet] = OK_MUNICIPAL_EARLIER_FIXTURES;
      const [first] = packet?.cases ?? [];
      if (first === undefined) {
        throw new Error('no 2021 municipal case');
      }
      const track = only(office(first.office, first.id), first.contest, 'nonpartisan');
      expect([
        track.opensOn?.value,
        track.closesOn.value,
        track.closesTime?.value,
        track.withdrawalDeadline?.value,
      ]).toEqual(['2021-02-01', '2021-02-03', '17:00', '2021-02-05']);
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const all = everyTrack();
      for (const { id, tracks } of all) {
        const kinds = tracks.map((t) => t.track);
        expect(new Set(kinds).size, id).toBe(kinds.length);
      }
      expect(all.length).toBeGreaterThan(100);
    });
  });

  it('no closing hour without a source', async () => {
    await eachZone(() => {
      let hours = 0;
      for (const { id, tracks } of everyTrack()) {
        for (const track of tracks) {
          if (track.closesTime === null) {
            continue;
          }
          // "5:00 p.m." in 26 O.S. § 5-110, 11 O.S. § 16-110, the packets and the Conservation
          // Commission's notices; "5 p.m." in 19 O.S. § 901.5.
          expect(track.closesTime.citation.quote, id).toMatch(/5(:00)? ?p\.? ?m\.?/i);
          expect(track.closesTime.value, id).toBe('17:00');
          hours += 1;
        }
      }
      expect(hours).toBeGreaterThan(0);
    });
  });

  it('the 2026 partisan cycle', async () => {
    await eachZone(() => {
      // 26 O.S. § 1-102: the third Tuesday in June (June 2, 9, 16); § 1-103: the fourth Tuesday of
      // August (August 4, 11, 18, 25); § 1-101: November 3. No party's primary elects outright.
      const cycle = [
        ['2026-06-16', 'primary', 'democratic', false],
        ['2026-06-16', 'primary', 'libertarian', false],
        ['2026-06-16', 'primary', 'republican', false],
        ['2026-08-25', 'primary_runoff', 'democratic', false],
        ['2026-08-25', 'primary_runoff', 'libertarian', false],
        ['2026-08-25', 'primary_runoff', 'republican', false],
        ['2026-11-03', 'general', null, false],
      ];
      expect(contestRows(governor, 2026)).toEqual(cycle);
      expect(contestRows(governor, 2024)).toEqual([]);
      // The odd-numbered Senate districts in 2024 and 2028.
      expect(contestRows(senator, 2026)).toEqual([]);
      expect(contestRows(senator, 2024)).toHaveLength(7);
    });
  });

  it('the April 2024 filing period', async () => {
    await eachZone(() => {
      // April 1, 2024 is a Monday: the first Wednesday is April 3 and the Friday after April 5
      // (26 O.S. § 5-110, the 2024 Candidate Filing Archives page).
      const party = only(
        senator,
        { date: '2024-06-18', kind: 'primary', party: 'republican' },
        'party_primary',
      );
      expect([party.opensOn?.value, party.closesOn.value, party.closesTime?.value]).toEqual([
        '2024-04-03',
        '2024-04-05',
        '17:00',
      ]);
      // A runoff takes no filing.
      expect(
        okRules.filingTracks({
          office: senator,
          contest: { date: '2024-08-27', kind: 'primary_runoff', party: 'republican' },
        }),
      ).toEqual([]);
    });
  });

  it('a fire district election off Veterans Day', async () => {
    await eachZone(() => {
      // 19 O.S. § 901.5: the second Tuesday in November of a year with no General Election. In
      // 2025 the Tuesdays are November 4 and 11, and November 11 is Veterans' Day (25 O.S.
      // § 82.1(A)), so 26 O.S. § 1-106 puts the election a week later, November 18. In 2027 the
      // second Tuesday is November 9.
      expect(contestRows(fire, 2025)).toEqual([['2025-11-18', 'general', null, false]]);
      expect(contestRows(fire, 2027)).toEqual([['2027-11-09', 'general', null, false]]);
    });
  });

  it('a retention contest takes no filing', async () => {
    await eachZone(() => {
      for (const found of okRules.contests({ office: justice, year: 2024 })) {
        expect(
          okRules.filingTracks({
            office: justice,
            contest: { date: found.date, kind: found.kind, party: found.party },
          }),
        ).toEqual([]);
      }
    });
  });

  it('party offices have no contest and no track', () => {
    // A party's county chair and central committee members are chosen as the party determines
    // (26 O.S. §§ 2-111, 9-115): no public election and no filing in any served year.
    for (const target of [chair, member]) {
      expect(target.schedule).toBe(OK_PARTY_COUNTY_CENTRAL_COMMITTEE);
      expect(target.trackSet).toBe(OK_PARTY_NO_FILING);
      for (const year of [2021, 2024, 2026, 2027, 2028, 2060, 2100]) {
        expect(okRules.contests({ office: target, year }), String(year)).toEqual([]);
      }
      for (const contest of [
        { date: '2026-06-16', kind: 'primary', party: 'democratic' },
        { date: '2026-08-25', kind: 'primary_runoff', party: 'democratic' },
        { date: '2026-11-03', kind: 'general', party: null },
      ] as const) {
        expect(okRules.filingTracks({ office: target, contest }), contest.kind).toEqual([]);
      }
    }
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
        const alone = partRulesForTest('OK', part, okHolidays);
        for (const officeTypeId of part.runPlanOfficeTypes) {
          for (const on of ['2022-01-10', '2024-05-01', '2025-12-15', '2026-05-01', '2027-12-15']) {
            for (const kind of tracks) {
              const template = okRules.runPlan(officeTypeId, kind, on);
              expect(template, `${officeTypeId} ${String(kind)} ${on}`).toEqual(
                alone.runPlan(officeTypeId, kind, on),
              );
              if (template !== null) {
                assertRunPlanTemplate(template, 'OK');
                templates += 1;
              }
            }
          }
        }
      }
      expect(templates).toBeGreaterThan(40);
      // Party offices have no run plan: nothing is filed with an election officer.
      expect(okRules.runPlan('party-committee', null, '2026-05-01')).toBeNull();
      expect(okRules.runPlan('party-precinct-committee', null, '2026-05-01')).toBeNull();
    });
  });

  it('no computed date in a fixture', () => {
    // D-380: Oklahoma's computed first_2028_window_opens of data/wave-dates.yaml (2027-12-06), and
    // no 2028 date: no 2028 calendar of Oklahoma's is published.
    for (const fixture of SUITE.fixtures) {
      const text = JSON.stringify(fixture);
      expect(text, fixture.source.url).not.toContain('2027-12-06');
      expect(text, fixture.source.url).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});
