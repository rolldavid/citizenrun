// Delaware's composed module (D-950, D-951): every family's fixtures through the shared checker
// with the state's own holidays (1 Del. C. § 501, applied by 15 Del. C. § 102), and the state's own
// cases through the composed module. Every expected date is written by hand from the cited
// sections and the Department of Elections' published calendars, never read from the module: the
// state primary on the second Tuesday after the first Monday in September (15 Del. C. § 3101(3)),
// 10 September 2024, 15 September 2026 and 12 September 2028; the general election on the Tuesday
// next after the first Monday in November, 5 November 2024 and 3 November 2026; the notification of
// candidacy by noon on the second Tuesday in July (§ 3101(1)), 14 July 2026; the school board
// election on the second Tuesday of May (14 Del. C. § 1072(c)), 11 May 2027, with its notice of
// candidacy by 4:30 p.m. on the first Friday in March (§ 1075(a)(1)a.), 5 March 2027.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { DE_DECLARED_RULES, DE_FIXTURES, DE_STATE_TEST_CASES } from '../__fixtures__/de/index.ts';
import { NCC_EXECUTIVE, NCC_SHERIFF } from '../__fixtures__/de/counties/offices.ts';
import { WILMINGTON_MAYOR } from '../__fixtures__/de/municipal/offices.ts';
import { COUNTY_COMMITTEE_MEMBER } from '../__fixtures__/de/party/offices.ts';
import { SCHOOL_BOARD } from '../__fixtures__/de/schools/offices.ts';
import { ATTORNEY_GENERAL, GOVERNOR, STATE_HOUSE } from '../__fixtures__/de/statewide/offices.ts';
import { fixtureOffice, runStateRulesSuite } from '../testing/check-fixtures.ts';
import { partRulesForTest } from '../testing/part.ts';
import type { ContestRef, OfficeRef, RulesFixture, TrackKind, TrackOut } from '../types.ts';
import { deRules } from './de.ts';
import { deCountiesPart } from './de/counties.ts';
import { deCourtsPart } from './de/courts.ts';
import { deHolidays } from './de/holidays.ts';
import { deMunicipalPart } from './de/municipal.ts';
import { dePartyPart } from './de/party.ts';
import { deSchoolsPart } from './de/schools.ts';
import { deSpecialDistrictsPart } from './de/special-districts.ts';
import { deStatewidePart } from './de/statewide.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';

const PARTS = [
  deStatewidePart,
  deCountiesPart,
  deMunicipalPart,
  deSchoolsPart,
  deSpecialDistrictsPart,
  deCourtsPart,
  dePartyPart,
] as const;

const STATE_ONLY: ReadonlySet<string> = new Set(DE_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = DE_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

runStateRulesSuite({
  state: 'DE',
  rules: deRules,
  fixtures,
  declaredRules: DE_DECLARED_RULES,
  // The Department of Elections, the Delaware Code, the General Assembly and Wilmington's council.
  officialHosts: [
    'elections.delaware.gov',
    'delcode.delaware.gov',
    'legis.delaware.gov',
    'www.wilmingtoncitycouncil.com',
  ],
  // Every office nominated at a major party's primary or by an unaffiliated candidate's petition:
  // the statewide officers, the legislators and the members of Congress (15 Del. C. §§ 3101, 3002),
  // the county offices and Wilmington's offices. A school board and a park district elect without a
  // party, and a party's county committee is chosen by the party itself.
  partisanOfficeTypes: [
    ...deStatewidePart.runPlanOfficeTypes,
    'us-senate',
    'us-house',
    ...deCountiesPart.runPlanOfficeTypes,
    ...deMunicipalPart.runPlanOfficeTypes,
  ],
  partyPrimaryExempt: false,
});

const office = (fixture: RulesFixture['cases'][number]['office'], id: string): OfficeRef =>
  fixtureOffice('DE', fixture, id);

const primary = (date: string, party: string | null = 'democratic'): ContestRef => ({
  date,
  kind: 'primary',
  party,
});
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

function contestRows(o: OfficeRef, year: number): string[] {
  return deRules
    .contests({ office: o, year })
    .map((c) => `${c.date} ${c.kind}${c.party === null ? '' : ` ${c.party}`}`);
}

const dates = (out: readonly TrackOut[]) =>
  out.map((t) => [
    t.track,
    t.opensOn?.value ?? null,
    t.closesOn.value,
    t.closesTime?.value ?? null,
    t.petitionDue?.value ?? null,
  ]);

function byKind(o: OfficeRef, contest: ContestRef, kind: TrackKind): TrackOut {
  const found = deRules.filingTracks({ office: o, contest }).filter((t) => t.track === kind);
  const [only] = found;
  if (only === undefined || found.length !== 1) {
    throw new Error(`expected one ${kind} track, got ${String(found.length)}`);
  }
  return only;
}

const STATE_YEAR_2024 = [
  '2024-09-10 primary democratic',
  '2024-09-10 primary republican',
  '2024-11-05 general',
];
const STATE_YEAR_2026 = [
  '2026-09-15 primary democratic',
  '2026-09-15 primary republican',
  '2026-11-03 general',
];

describe('Delaware composed rules', () => {
  it('the module composes every family part with the state holidays', () => {
    expect(deRules.state).toBe('DE');
    expect(deRules.schedules).toEqual(PARTS.flatMap((part) => part.schedules));
    expect(deRules.trackSets).toEqual(PARTS.flatMap((part) => part.trackSets));
    expect(deRules.holidays(2026)).toEqual(deHolidays(2026));
    expect(deRules.holidays(2022)).toEqual(deHolidays(2022));
  });

  it("every family's fixtures reproduce the published calendars", () => {
    // The shared suite above runs every fixture; here, each family contributes its own.
    const families = PARTS.map(
      (part) =>
        DE_FIXTURES.filter((fixture) =>
          [...fixture.contests, ...fixture.cases].some((c) =>
            part.trackSets.includes(c.office.trackSet),
          ),
        ).length,
    );
    // Statewide 6, counties 3, municipal 3, schools 5, special districts 0, courts 0, party 0: no
    // calendar dates a park board's election, the voters elect no judge, and a party's county
    // committee has no public election.
    expect(families).toEqual([6, 3, 3, 5, 0, 0, 0]);
    expect(DE_FIXTURES).toHaveLength(17);
  });

  it("the state's holidays move the cases the families left", async () => {
    // No family listed a case for the state test: no published date of a fixture moved over a
    // Delaware holiday the federal list lacks. Each case gives the same tracks through the composed
    // module as through its own part alone on the state's holidays.
    expect(DE_STATE_TEST_CASES).toEqual([]);
    await eachZone(() => {
      let checked = 0;
      for (const fixture of DE_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const o = office(fixtureCase.office, fixtureCase.id);
          const part = PARTS.find((p) => p.trackSets.includes(fixtureCase.office.trackSet));
          if (part === undefined) {
            throw new Error(`no part answers ${fixtureCase.office.trackSet}`);
          }
          const alone = partRulesForTest('DE', part, deHolidays);
          expect(
            dates(deRules.filingTracks({ office: o, contest: fixtureCase.contest })),
            fixtureCase.id,
          ).toEqual(dates(alone.filingTracks({ office: o, contest: fixtureCase.contest })));
          checked += 1;
        }
      }
      expect(checked).toBeGreaterThan(50);
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      let checked = 0;
      for (const fixture of DE_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const kinds = deRules
            .filingTracks({
              office: office(fixtureCase.office, fixtureCase.id),
              contest: fixtureCase.contest,
            })
            .map((t) => t.track);
          expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
          checked += 1;
        }
        for (const contest of fixture.contests) {
          const o = office(contest.office, contest.id);
          for (const out of deRules.contests({ office: o, year: contest.year })) {
            const kinds = deRules
              .filingTracks({
                office: o,
                contest: { date: out.date, kind: out.kind, party: out.party },
              })
              .map((t) => t.track);
            expect(new Set(kinds).size, contest.id).toBe(kinds.length);
            checked += 1;
          }
        }
      }
      expect(checked).toBeGreaterThan(50);
    });
  });

  it('the Governor every fourth year from 2024, the Attorney General from 2022', async () => {
    await eachZone(() => {
      // Del. Const. art. III, § 5: the Governor elected in 2024 and 2028; art. III, § 21: the
      // Attorney General in 2022 and 2026; art. II, § 3: the House every even year.
      const governor = office(GOVERNOR, 'governor');
      expect(contestRows(governor, 2024)).toEqual(STATE_YEAR_2024);
      expect(contestRows(governor, 2026)).toEqual([]);
      expect(contestRows(governor, 2028)).toEqual([
        '2028-09-12 primary democratic',
        '2028-09-12 primary republican',
        '2028-11-07 general',
      ]);
      const attorneyGeneral = office(ATTORNEY_GENERAL, 'attorney-general');
      expect(contestRows(attorneyGeneral, 2024)).toEqual([]);
      expect(contestRows(attorneyGeneral, 2026)).toEqual(STATE_YEAR_2026);
      const house = office(STATE_HOUSE, 'state-house');
      expect(contestRows(house, 2024)).toEqual(STATE_YEAR_2024);
      expect(contestRows(house, 2026)).toEqual(STATE_YEAR_2026);
    });
  });

  it('the 2026 state election: notification, unaffiliated petition and write-in', async () => {
    await eachZone(() => {
      const attorneyGeneral = office(ATTORNEY_GENERAL, 'attorney-general');
      // § 3101(1): the notification of candidacy by noon on Tuesday 14 July.
      const party = byKind(attorneyGeneral, primary('2026-09-15'), 'party_primary');
      expect([party.closesOn.value, party.closesTime?.value ?? null]).toEqual([
        '2026-07-14',
        '12:00',
      ]);
      // § 3002: the unaffiliated declaration and petition by 1 September (a Tuesday); § 3402(c):
      // the write-in declaration by 20 September, a Sunday, so Monday 21 September at 4:30 p.m.
      // (§ 102), as the 2026 calendar prints.
      const independent = byKind(attorneyGeneral, general('2026-11-03'), 'independent');
      expect([independent.closesOn.value, independent.petitionDue?.value ?? null]).toEqual([
        '2026-09-01',
        '2026-09-01',
      ]);
      const writeIn = byKind(attorneyGeneral, general('2026-11-03'), 'write_in');
      expect([writeIn.closesOn.value, writeIn.closesTime?.value ?? null]).toEqual([
        '2026-09-21',
        '16:30',
      ]);
    });
  });

  it('county offices in the midterm and presidential years', async () => {
    await eachZone(() => {
      // 9 Del. C. § 1112 and the Schedule of Elections: New Castle County's Executive in the
      // presidential years, its Sheriff in the midterm years, at the state primary and election.
      const executive = office(NCC_EXECUTIVE, 'ncc executive');
      expect(contestRows(executive, 2024)).toEqual(STATE_YEAR_2024);
      expect(contestRows(executive, 2026)).toEqual([]);
      const sheriff = office(NCC_SHERIFF, 'ncc sheriff');
      expect(contestRows(sheriff, 2024)).toEqual([]);
      expect(contestRows(sheriff, 2026)).toEqual(STATE_YEAR_2026);
    });
  });

  it("Wilmington's offices at the presidential-year state election", async () => {
    await eachZone(() => {
      // The city's mayor, council and treasurer are elected at the state's general election of
      // the presidential years (2024, 2028), with the state primary.
      const mayor = office(WILMINGTON_MAYOR, 'wilmington mayor');
      expect(contestRows(mayor, 2024)).toEqual(STATE_YEAR_2024);
      expect(contestRows(mayor, 2026)).toEqual([]);
      // 2024: 1 September was a Sunday and 2 September Labor Day, so the unaffiliated deadline was
      // Tuesday 3 September (§ 102), as the 2024 calendar prints.
      expect(byKind(mayor, general('2024-11-05'), 'independent').closesOn.value).toBe('2024-09-03');
    });
  });

  it('school boards every May, without a party', async () => {
    await eachZone(() => {
      // 14 Del. C. § 1072(c): the second Tuesday of May 2027 is 11 May; § 1075(a)(1)a.: the
      // notice of candidacy by 4:30 p.m. on the first Friday in March, 5 March 2027.
      const board = office(SCHOOL_BOARD, 'school board');
      expect(contestRows(board, 2027)).toEqual(['2027-05-11 general']);
      expect(
        deRules
          .filingTracks({ office: board, contest: general('2027-05-11') })
          .map((t) => [t.track, t.closesOn.value, t.closesTime?.value ?? null]),
      ).toEqual([['nonpartisan', '2027-03-05', '16:30']]);
    });
  });

  it('no date for the offices without a public calendar', async () => {
    await eachZone(() => {
      // A party's county committee is constituted by the party (15 Del. C. § 101(9)); a park
      // board conducts its own election and publishes no dated notice (9 Del. C. § 720).
      const member = office(COUNTY_COMMITTEE_MEMBER, 'county committee');
      expect(contestRows(member, 2026)).toEqual([]);
      const park: OfficeRef = {
        ...office(SCHOOL_BOARD, 'park'),
        templateKey: 'park-district-commissioners',
        officeTypeId: 'special-district-other',
        jurisdictionKind: 'special_district',
        schedule: 'de_district_park',
        trackSet: 'de_district_park',
        termYears: 6,
      };
      expect(contestRows(park, 2026)).toEqual([]);
      expect(deRules.runPlan('trial-judge', null, '2026-04-01')).toBeNull();
    });
  });

  it('holidays carry citations', async () => {
    await eachZone(() => {
      const holidays = deRules.holidays(2026).holidays;
      // 1 Del. C. § 501: New Year's Day, Martin Luther King, Jr. Day (19 January), Good Friday
      // (3 April; Easter is 5 April 2026), Memorial Day (25 May, § 501(c)), Juneteenth, Independence
      // Day (a Saturday, so Friday 3 July), Labor Day (7 September), the day of the General
      // Election (3 November), Veterans Day, Thanksgiving Day and the Friday after, Christmas.
      expect(holidays.map((h) => h.date)).toEqual([
        '2026-01-01',
        '2026-01-19',
        '2026-04-03',
        '2026-05-25',
        '2026-06-19',
        '2026-07-03',
        '2026-09-07',
        '2026-11-03',
        '2026-11-11',
        '2026-11-26',
        '2026-11-27',
        '2026-12-25',
      ]);
      for (const holiday of holidays) {
        expect(holiday.citation.citation, holiday.name).toMatch(/^1 Del\. C\. § 501/);
        expect(holiday.citation.quote.length, holiday.name).toBeGreaterThan(0);
      }
    });
  });

  it('every run plan passes the shared check', async () => {
    await eachZone(() => {
      const kinds: readonly (TrackKind | null)[] = [
        'party_primary',
        'incumbent',
        'independent',
        'nonpartisan',
        'write_in',
        null,
      ];
      let templates = 0;
      for (const part of PARTS) {
        const alone = partRulesForTest('DE', part, deHolidays);
        for (const officeTypeId of part.runPlanOfficeTypes) {
          for (const kind of kinds) {
            const template = deRules.runPlan(officeTypeId, kind, '2026-04-01');
            expect(template, `${officeTypeId} ${String(kind)}`).toEqual(
              alone.runPlan(officeTypeId, kind, '2026-04-01'),
            );
            if (template !== null) {
              assertRunPlanTemplate(template, 'DE');
              templates += 1;
            }
          }
        }
      }
      expect(templates).toBeGreaterThan(10);
    });
  });
});
