// Alaska's composed module (D-950, D-951): every family's fixtures through the shared checker with
// the state's own holidays (the legal holidays of AS 44.12.010 and 44.12.020), and Alaska cases
// through the composed module. Every expected date is written by hand from the cited sections and
// the calendars the fixtures quote, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  AK_COURTS_DECLARED_RULES,
  AK_FIXTURES,
  AK_PARTY_FIXTURES,
  AK_SCHOOLS_DECLARED_RULES,
  AK_SPECIAL_DISTRICTS_FIXTURES,
  AK_STATE_TEST_CASES,
} from '../__fixtures__/ak/index.ts';
import { FAIRBANKS_ASSEMBLY, MATSU_ASSEMBLY } from '../__fixtures__/ak/counties/offices.ts';
import { SUPREME_COURT_JUSTICE } from '../__fixtures__/ak/courts/offices.ts';
import {
  PARTY_DISTRICT_COMMITTEE_MEMBER,
  PRECINCT_PARTY_COMMITTEE_MEMBER,
} from '../__fixtures__/ak/party/offices.ts';
import {
  REPRESENTATIVE,
  SENATOR_GROUP_A,
  SENATOR_GROUP_B,
} from '../__fixtures__/ak/statewide/offices.ts';
import { FRIDAY, federalHolidays, weekdayOf } from '../dates.ts';
import {
  checkMatchesCalendar,
  checkThreeYearsAndRoll,
  fixtureOffice,
  runStateRulesSuite,
} from '../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../testing/check-fixtures.ts';
import { partRulesForTest } from '../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../types.ts';
import { akRules } from './ak.ts';
import { AK_COUNTY_ANCHORAGE, akCountiesPart } from './ak/counties.ts';
import { akCourtsPart } from './ak/courts.ts';
import { AK_HOLIDAYS_FIRST_YEAR, AK_HOLIDAYS_LAST_YEAR, akHolidays } from './ak/holidays.ts';
import { akMunicipalPart } from './ak/municipal.ts';
import { akPartyPart } from './ak/party.ts';
import { akSchoolsPart } from './ak/schools.ts';
import { akSpecialDistrictsPart } from './ak/special-districts.ts';
import { AK_TOP_FOUR, akStatewidePart } from './ak/statewide.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';

const PARTS = [
  akStatewidePart,
  akCountiesPart,
  akMunicipalPart,
  akSchoolsPart,
  akSpecialDistrictsPart,
  akCourtsPart,
  akPartyPart,
] as const;

/** The fixture case `id`. */
function caseOf(id: string) {
  const found = AK_FIXTURES.flatMap((fixture) => fixture.cases).find(
    (fixtureCase) => fixtureCase.id === id,
  );
  if (found === undefined) {
    throw new Error(`no fixture case ${id}`);
  }
  return found;
}

/**
 * The union of the families' declarations, in the family order. Each family declared on a weekday
 * range no Alaska holiday reaches, or on a roll only a Sunday makes, so each holds on Alaska's own
 * list as written by the family.
 */
const declaredRules: readonly RuleDeclaration[] = [
  // Statewide: June 1 at 5:00 p.m., extended 24 hours only when June 1 is a Sunday or a holiday.
  {
    id: 'ak.ak_top_four.nonpartisan',
    trackSet: AK_TOP_FOUR,
    track: 'nonpartisan',
    rolled: {
      published: false,
      fields: [{ field: 'closesOn', weekday: null }],
      direction: 'next_business_day',
      searchedYears: [2022, 2024, 2026],
      rollCase: { year: 2036, field: 'closesOn', unrolled: '2036-06-01', expected: '2036-06-02' },
      reason:
        'The declaration is due at 5:00 p.m. on June 1 (AS 15.25.040(a)), extended 24 hours when June 1 is a Sunday or holiday (AS 15.25.040(b)). No AS 44.12.010 holiday falls on June 1; the 2022, 2024 and 2026 publications show Wednesday, Saturday (unmoved) and Monday. The first even year after 2028 whose June 1 is a Sunday is 2036, moved to Monday, 2 June.',
    },
  },
  // Counties: Anchorage's filing period, Fridays in January no holiday reaches.
  {
    id: 'ak.ak_county_anchorage.nonpartisan',
    trackSet: AK_COUNTY_ANCHORAGE,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'AMC 28.30.030C counts 81 and 67 days back from the first Tuesday of April (AMC 28.20.010A): always a Friday from January 10 to 17 and a Friday from January 24 to 31, where no federal or Alaska holiday falls.',
    },
  },
  // Municipal: no track, so no declaration.
  // Schools.
  ...AK_SCHOOLS_DECLARED_RULES,
  // Special districts: no track, so no declaration.
  // Courts.
  ...AK_COURTS_DECLARED_RULES,
  // Party: no public election, so no declaration.
];

/** The Division of Elections, the Legislature and the municipal clerks the fixtures quote. */
const OFFICIAL_HOSTS = [
  'elections.alaska.gov',
  'akleg.gov',
  'muni.org',
  'juneau.org',
  'fnsb.gov',
  'matsu.gov',
  'cityofwasilla.gov',
  'ketchikan.gov',
];

const SUITE: StateSuiteInput = {
  state: 'AK',
  rules: akRules,
  fixtures: AK_FIXTURES,
  declaredRules,
  officialHosts: OFFICIAL_HOSTS,
  // The top-four primary nominates for no party (AS 15.25.010): exempt from the party-primary case
  // as a top-two state is, and a candidate registered with no party files the same declaration
  // (`ak-2026-house-no-party-declaration`). Municipal, school and court offices carry no party.
  partisanOfficeTypes: [],
  partyPrimaryExempt: true,
};

runStateRulesSuite(SUITE);

/** Every track the composed module gives for every fixture case and fixture contest. */
function everyTrack(): { readonly id: string; readonly tracks: readonly TrackOut[] }[] {
  const out: { id: string; tracks: readonly TrackOut[] }[] = [];
  for (const fixture of AK_FIXTURES) {
    for (const fixtureCase of fixture.cases) {
      out.push({
        id: fixtureCase.id,
        tracks: akRules.filingTracks({
          office: fixtureOffice('AK', fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        }),
      });
    }
    for (const contest of fixture.contests) {
      const target = fixtureOffice('AK', contest.office, contest.id);
      for (const found of akRules.contests({ office: target, year: contest.year })) {
        out.push({
          id: `${contest.id} ${found.date} ${String(found.party)}`,
          tracks: akRules.filingTracks({
            office: target,
            contest: { date: found.date, kind: found.kind, party: found.party },
          }),
        });
      }
    }
  }
  return out;
}

function trackRows(office: OfficeRef, contest: ContestRef) {
  return akRules
    .filingTracks({ office, contest })
    .map((t) => [
      t.track,
      t.opensOn?.value ?? null,
      t.closesOn.value,
      t.closesTime?.value ?? null,
      t.withdrawalDeadline?.value ?? null,
    ]);
}

function contestRows(office: OfficeRef, year: number) {
  return akRules.contests({ office, year }).map((c) => [c.date, c.kind, c.party, c.electsOutright]);
}

const HOUSE = fixtureOffice('AK', REPRESENTATIVE, 'house');
const SENATE_A = fixtureOffice('AK', SENATOR_GROUP_A, 'senate A');
const SENATE_B = fixtureOffice('AK', SENATOR_GROUP_B, 'senate B');

/** Every holiday date of Alaska's list in a served year, as MM-DD. */
function holidayDays(year: number): readonly string[] {
  return akRules.holidays(year).holidays.map((h) => h.date.slice(5));
}

describe('Alaska composed rules', () => {
  it('the module composes every family part with the state holidays', () => {
    expect(akRules.state).toBe('AK');
    expect(akRules.schedules).toEqual(PARTS.flatMap((part) => part.schedules));
    expect(akRules.trackSets).toEqual(PARTS.flatMap((part) => part.trackSets));
    expect(akRules.holidays(2026)).toEqual(akHolidays(2026));
    // The template's county_pay is local (AS 29.20.620), and no family part gives countyPay.
    expect(PARTS.filter((part) => part.countyPay !== undefined)).toEqual([]);
  });

  it("every family's fixtures reproduce the published calendars", async () => {
    await eachZone(() => {
      // Statewide 6, counties 8, municipal 4, schools 3, special districts 0, courts 3, party 0.
      expect([
        AK_FIXTURES.length,
        AK_SPECIAL_DISTRICTS_FIXTURES.length,
        AK_PARTY_FIXTURES.length,
      ]).toEqual([24, 0, 0]);
      expect(checkMatchesCalendar(SUITE)).toEqual([]);
    });
  });

  it("the state's holidays move the cases the families left", async () => {
    await eachZone(() => {
      // No family left a case: no published date of Alaska's moved over a holiday the federal list
      // lacks (June 1, 2024, a Saturday, stayed; August 1, 2026, a Saturday, stayed).
      expect(AK_STATE_TEST_CASES).toEqual([]);
      expect(checkThreeYearsAndRoll(SUITE)).toEqual([]);
      expect(caseOf('ak-2024-house-declaration').expect[0]?.closesOn).toBe('2024-06-01');
      expect(caseOf('ak-2026-supreme-court-justice-declaration-closes').expect[0]?.closesOn).toBe(
        '2026-08-01',
      );
      // The earliest fixture year is 2022; the state's list serves 2021 to 2100.
      expect([AK_HOLIDAYS_FIRST_YEAR, AK_HOLIDAYS_LAST_YEAR]).toEqual([2021, 2100]);
      expect(() => akRules.holidays(2020)).toThrow(RangeError);
      // Alaska Day (AS 44.12.010(a)(10)) is on Alaska's list and not on the federal one.
      expect(holidayDays(2026)).toContain('10-18');
      expect(federalHolidays(2026).map((h) => h.date)).not.toContain('2026-10-18');
      // No Alaska holiday on June 1 (the declaration), from August 1 to 7 (the regional school
      // board declaration and the retention declaration), from September 26 to October 2 (the
      // regional school write-in) or from October 28 to November 3 (the general's write-in), and
      // none on a Friday from January 10 to 17 or 24 to 31 (Anchorage's filing period).
      for (let year = AK_HOLIDAYS_FIRST_YEAR; year <= AK_HOLIDAYS_LAST_YEAR; year += 1) {
        const days = holidayDays(year);
        const inRange = (from: string, to: string) => days.filter((d) => d >= from && d <= to);
        expect(inRange('06-01', '06-01'), String(year)).toEqual([]);
        expect(inRange('08-01', '08-07'), String(year)).toEqual([]);
        expect(inRange('09-26', '10-02'), String(year)).toEqual([]);
        expect(inRange('10-28', '11-03'), String(year)).toEqual([]);
        const januaryFridays = akRules
          .holidays(year)
          .holidays.map((h) => h.date)
          .filter((d) => weekdayOf(d) === FRIDAY)
          .map((d) => d.slice(5))
          .filter((d) => (d >= '01-10' && d <= '01-17') || (d >= '01-24' && d <= '01-31'));
        expect(januaryFridays, String(year)).toEqual([]);
      }
    });
  });

  it('the primary has no party', async () => {
    await eachZone(() => {
      // The 2026 packets: "Tues., 08/18/26 PRIMARY ELECTION DAY" and "Tues., 11/03/26 GENERAL
      // ELECTION DAY" (AS 15.25.020, 15.15.020).
      expect(contestRows(HOUSE, 2026)).toEqual([
        ['2026-08-18', 'primary', null, false],
        ['2026-11-03', 'general', null, false],
      ]);
    });
  });

  it('one declaration for the primary', async () => {
    await eachZone(() => {
      // AS 15.25.040(a): by 5:00 p.m. on June 1 (Monday in 2026); withdrawal 52 days before the
      // primary of 18 August, Saturday 27 June (AS 15.25.055). No party_primary track.
      const primary: ContestRef = { date: '2026-08-18', kind: 'primary', party: null };
      expect(trackRows(HOUSE, primary)).toEqual([
        ['nonpartisan', null, '2026-06-01', '17:00', '2026-06-27'],
      ]);
      expect(caseOf('ak-2026-house-declaration').expect).toEqual([
        {
          track: 'nonpartisan',
          closesOn: '2026-06-01',
          closesTime: '17:00',
          withdrawalDeadline: '2026-06-27',
        },
      ]);
      // R-016's independent filer under the top-four primary: the same declaration.
      expect(caseOf('ak-2026-house-no-party-declaration').expect).toEqual(
        caseOf('ak-2026-house-declaration').expect,
      );
      expect(akRules.runPlan('state-house', 'party_primary', '2026-05-01')).toBeNull();
    });
  });

  it('write-in for the general', async () => {
    await eachZone(() => {
      // AS 15.25.105(c): five days before the general of Tuesday, 3 November 2026: Thursday,
      // 29 October 2026, the date the 2026 packets print.
      const general: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
      const tracks = akRules.filingTracks({ office: HOUSE, contest: general });
      expect(tracks.map((t) => [t.track, t.closesOn.value])).toEqual([['write_in', '2026-10-29']]);
    });
  });

  it('senate seats follow their letter groups', async () => {
    await eachZone(() => {
      // H03 (2024): "10 State Senate Seats B, D, F, H, J, L, N, P, R, T (4 Year Term)"; the other
      // half (group B) in 2026 (art. II, sec. 3).
      expect(contestRows(SENATE_A, 2024).map((row) => row[0])).toEqual([
        '2024-08-20',
        '2024-11-05',
      ]);
      expect(contestRows(SENATE_A, 2026)).toEqual([]);
      expect(contestRows(SENATE_B, 2024)).toEqual([]);
      expect(contestRows(SENATE_B, 2026).map((row) => row[0])).toEqual([
        '2026-08-18',
        '2026-11-03',
      ]);
    });
  });

  it('retention contests take no candidate filing', async () => {
    await eachZone(() => {
      // A justice's retention on the general of 3 November 2026: only the justice's own declaration
      // for retention by August 1 (AS 15.35.040), withdrawal 64 days before the general, Monday
      // 31 August (AS 15.35.135(b)); no candidate's track.
      const justice = fixtureOffice('AK', SUPREME_COURT_JUSTICE, 'justice');
      expect(contestRows(justice, 2026)).toEqual([['2026-11-03', 'retention', null, false]]);
      expect(contestRows(justice, 2025)).toEqual([]);
      expect(trackRows(justice, { date: '2026-11-03', kind: 'retention', party: null })).toEqual([
        ['incumbent', null, '2026-08-01', null, '2026-08-31'],
      ]);
    });
  });

  it("municipal elections on the code's default date", async () => {
    await eachZone(() => {
      // AS 29.26.040: the first Tuesday of October. 1 October 2025 is a Wednesday, so 7 October;
      // 1 October 2026 is a Thursday, so 6 October. The Matanuska-Susitna Borough votes on the
      // state general's day by its own code (3 November 2026).
      const fairbanks = fixtureOffice('AK', FAIRBANKS_ASSEMBLY, 'fairbanks');
      expect(contestRows(fairbanks, 2025)).toEqual([['2025-10-07', 'general', null, false]]);
      expect(contestRows(fairbanks, 2026)).toEqual([['2026-10-06', 'general', null, false]]);
      const [regular] = akRules.contests({ office: fairbanks, year: 2025 });
      expect(regular?.dateCitation.citation).toMatch(/^AS 29\.26\.040/);
      const matsu = fixtureOffice('AK', MATSU_ASSEMBLY, 'matsu');
      expect(contestRows(matsu, 2026)).toEqual([['2026-11-03', 'general', null, false]]);
    });
  });

  it('party committees have no public election', async () => {
    await eachZone(() => {
      // AS 15.10.170(a), 15.80.008(a)(2): organized under each party's own rules.
      for (const member of [PRECINCT_PARTY_COMMITTEE_MEMBER, PARTY_DISTRICT_COMMITTEE_MEMBER]) {
        const office = fixtureOffice('AK', member, member.templateKey);
        for (const year of [2021, 2024, 2026, 2028, 2100]) {
          expect(akRules.contests({ office, year }), String(year)).toEqual([]);
        }
        expect(
          akRules.filingTracks({
            office,
            contest: { date: '2026-08-18', kind: 'primary', party: null },
          }),
        ).toEqual([]);
        expect(
          akRules.filingTracks({
            office,
            contest: { date: '2026-11-03', kind: 'general', party: null },
          }),
        ).toEqual([]);
      }
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const all = everyTrack();
      for (const { id, tracks } of all) {
        const kinds = tracks.map((t) => t.track);
        expect(new Set(kinds).size, id).toBe(kinds.length);
        // No party_primary track anywhere in Alaska (the top-four primary).
        expect(kinds, id).not.toContain('party_primary');
      }
      expect(all.length).toBeGreaterThan(50);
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
        const alone = partRulesForTest('AK', part, akHolidays);
        for (const officeTypeId of part.runPlanOfficeTypes) {
          for (const on of ['2022-01-10', '2024-05-01', '2025-12-15', '2026-05-01', '2027-12-15']) {
            for (const kind of tracks) {
              const template = akRules.runPlan(officeTypeId, kind, on);
              expect(template, `${officeTypeId} ${String(kind)} ${on}`).toEqual(
                alone.runPlan(officeTypeId, kind, on),
              );
              if (template !== null) {
                assertRunPlanTemplate(template, 'AK');
                templates += 1;
              }
            }
          }
        }
      }
      expect(templates).toBeGreaterThan(10);
      // A top-four filer, a write-in filer and a municipal filer each have a plan.
      expect(akRules.runPlan('state-house', 'nonpartisan', '2026-05-01')).not.toBeNull();
      expect(akRules.runPlan('state-house', 'write_in', '2026-05-01')).not.toBeNull();
      expect(akRules.runPlan('county-commission', 'nonpartisan', '2026-05-01')).not.toBeNull();
    });
  });

  it('no computed date in a fixture', () => {
    // D-380: no 2028 calendar of Alaska's is published and data/wave-dates.yaml has no AK row, so
    // no fixture holds a 2028 date.
    for (const fixture of AK_FIXTURES) {
      expect(JSON.stringify(fixture), fixture.source.url).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});
