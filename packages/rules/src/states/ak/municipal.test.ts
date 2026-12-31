import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  AK_MUNICIPAL_FIXTURES,
  AK_MUNICIPAL_STATE_TEST_CASES,
} from '../../__fixtures__/ak/municipal/index.ts';
import {
  FIRST_CLASS_COUNCIL,
  HOME_RULE_MAYOR,
  KETCHIKAN_COUNCIL,
  SECOND_CLASS_COUNCIL,
} from '../../__fixtures__/ak/municipal/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/ak/municipal/offices.ts';
import {
  checkCitesStatute,
  checkCyclesPresent,
  checkMatchesCalendar,
  checkOfficialSource,
  checkPartyAndIndependent,
  checkThreeYearsAndRoll,
  checkValidFrom,
  checkZoneProof,
  fixtureOffice,
} from '../../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, RulesFixture } from '../../types.ts';
import {
  AK_MUNI_CHARTER,
  AK_MUNI_KETCHIKAN,
  AK_MUNI_LOCAL,
  AK_MUNI_NORTH_POLE,
  AK_MUNI_REGULAR,
  akMunicipalPart,
} from './municipal.ts';

// The family test runs on the federal list (README "Rules parts" item 4); the state's own holidays
// are the statewide family's, and no date of this part rolls.
const rules = partRulesForTest('AK', akMunicipalPart);

const STATE_ONLY: ReadonlySet<string> = new Set(AK_MUNICIPAL_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = AK_MUNICIPAL_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

// No fixture case exercises a track: the code fixes no filing day for a city office
// (AS 29.26.020), so the part gives no track and no rule is declared (P7 item 2).
const declaredRules: readonly RuleDeclaration[] = [];

const suite: StateSuiteInput = {
  state: 'AK',
  rules,
  fixtures,
  declaredRules,
  officialHosts: ['cityofwasilla.gov', 'ketchikan.gov', 'akleg.gov'],
  // No city office is on a party ballot the code provides; no office type has a party filer.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('AK', fixture, id);
}

function years(fixture: FixtureOffice, from: number, to: number): number[] {
  const out: number[] = [];
  for (let year = from; year <= to; year += 1) {
    if (rules.contests({ office: office(fixture, 'years'), year }).length > 0) {
      out.push(year);
    }
  }
  return out;
}

function datesOf(fixture: FixtureOffice, year: number): [string, string, string | null, boolean][] {
  return rules
    .contests({ office: office(fixture, 'dates'), year })
    .map((c) => [c.date, c.kind, c.party, c.electsOutright]);
}

describe('Alaska municipal family rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      expect(checkMatchesCalendar(suite)).toEqual([]);
      expect(checkCitesStatute(suite)).toEqual([]);
      expect(checkValidFrom(suite)).toEqual([]);
      expect(checkThreeYearsAndRoll(suite)).toEqual([]);
      expect(checkCyclesPresent(suite)).toEqual([]);
      expect(checkOfficialSource(suite)).toEqual([]);
      expect(checkPartyAndIndependent(suite)).toEqual([]);
    });
    expect(await checkZoneProof(suite)).toEqual([]);
    expect(AK_MUNICIPAL_STATE_TEST_CASES).toEqual([]);
    // The general law schedule has three published years (P7 item 7); Ketchikan's 2024 and 2025
    // documents are gone from its host and the web archive did not answer, so it has one.
    const yearsBySchedule = new Map<string, Set<number>>();
    for (const fixture of AK_MUNICIPAL_FIXTURES) {
      for (const contest of fixture.contests) {
        const set = yearsBySchedule.get(contest.office.schedule) ?? new Set<number>();
        set.add(contest.year);
        yearsBySchedule.set(contest.office.schedule, set);
      }
    }
    expect(
      Object.fromEntries([...yearsBySchedule].map(([id, set]) => [id, [...set].sort()])),
    ).toEqual({
      [AK_MUNI_KETCHIKAN]: [2026],
      [AK_MUNI_REGULAR]: [2024, 2025, 2026],
    });
  });

  it('ids carry the family prefix', () => {
    expect(akMunicipalPart.family).toBe('municipal');
    expect(akMunicipalPart.schedules).toEqual([
      AK_MUNI_REGULAR,
      AK_MUNI_KETCHIKAN,
      AK_MUNI_NORTH_POLE,
      AK_MUNI_CHARTER,
    ]);
    expect(akMunicipalPart.trackSets).toEqual([AK_MUNI_LOCAL]);
    // The pipeline's ak.municipal test checks that the fragment names each id.
    for (const id of [...akMunicipalPart.schedules, ...akMunicipalPart.trackSets]) {
      expect(id.startsWith('ak_muni_'), id).toBe(true);
    }
    expect(akMunicipalPart.countyPay).toBeUndefined();
  });

  it('one track of each kind', () => {
    // Every contest of the fixtures: the city's ordinance sets the filing (AS 29.26.020), so the
    // part gives no track, and so never two of one kind, and no closing hour without a source.
    for (const fixture of AK_MUNICIPAL_FIXTURES) {
      for (const contest of fixture.contests) {
        for (const expected of contest.expect) {
          const tracks = rules.filingTracks({
            office: office(contest.office, contest.id),
            contest: expected,
          });
          expect(tracks, contest.id).toEqual([]);
          expect(
            rules.certificationDate({
              office: office(contest.office, contest.id),
              contest: expected,
            }),
            contest.id,
          ).toBeNull();
        }
      }
    }
  });

  it("municipal elections on the code's default date", () => {
    // AS 29.26.040: the first Tuesday of October annually, for a general law city.
    expect(datesOf(FIRST_CLASS_COUNCIL, 2025)).toEqual([['2025-10-07', 'general', null, false]]);
    expect(datesOf(SECOND_CLASS_COUNCIL, 2025)).toEqual([['2025-10-07', 'general', null, false]]);
    const [contest] = rules.contests({ office: office(SECOND_CLASS_COUNCIL, 'cite'), year: 2025 });
    expect(contest?.dateCitation.citation).toBe('AS 29.26.040');
    expect(contest?.dateCitation.quote).toContain('first Tuesday of October annually');
    // Worked by hand: the first Tuesday of October 2027 is the 5th, of 2028 the 3rd, of 2029 the 2nd.
    expect(
      [2027, 2028, 2029].map(
        (year) => rules.contests({ office: office(FIRST_CLASS_COUNCIL, 'later'), year })[0]?.date,
      ),
    ).toEqual(['2027-10-05', '2028-10-03', '2029-10-02']);
    expect(years(SECOND_CLASS_COUNCIL, 2024, 2030)).toEqual([
      2024, 2025, 2026, 2027, 2028, 2029, 2030,
    ]);
    expect(() =>
      rules.contests({ office: office(FIRST_CLASS_COUNCIL, 'early'), year: 2023 }),
    ).toThrow(RangeError);
  });

  it("Ketchikan's regular election is on its charter's day", () => {
    const [contest] = rules.contests({ office: office(KETCHIKAN_COUNCIL, 'cite'), year: 2027 });
    // Worked by hand: the first Tuesday in October 2027 is the 5th.
    expect(contest?.date).toBe('2027-10-05');
    expect(contest?.dateCitation.citation).toBe('Ketchikan City Charter § 10-1');
    expect(years(KETCHIKAN_COUNCIL, 2024, 2028)).toEqual([2024, 2025, 2026, 2027, 2028]);
  });

  it('a home rule city whose charter date is not read has no contest', () => {
    // AS 29.26.040 is not among the provisions AS 29.10.200 applies to home rule municipalities.
    expect(years(HOME_RULE_MAYOR, 2024, 2030)).toEqual([]);
  });

  it('North Pole votes in November starting in 2027 while City of Fairbanks stays in October', () => {
    const northPoleMayor: FixtureOffice = {
      ...HOME_RULE_MAYOR,
      templateKey: 'north-pole-mayor',
      schedule: AK_MUNI_NORTH_POLE,
    };
    expect(datesOf(northPoleMayor, 2026)).toEqual([]);
    expect(datesOf(northPoleMayor, 2027)).toEqual([['2027-11-02', 'general', null, false]]);
    expect(datesOf(northPoleMayor, 2028)).toEqual([['2028-11-07', 'general', null, false]]);
    expect(datesOf(FIRST_CLASS_COUNCIL, 2027)).toEqual([['2027-10-05', 'general', null, false]]);
  });

  it('no filing track and no run plan: nomination is by ordinance', () => {
    const contest: ContestRef = { date: '2026-10-06', kind: 'general', party: null };
    for (const fixture of [FIRST_CLASS_COUNCIL, SECOND_CLASS_COUNCIL, KETCHIKAN_COUNCIL]) {
      expect(rules.filingTracks({ office: office(fixture, 'track'), contest })).toEqual([]);
    }
  });

  it('run plans pass the shared check', () => {
    // The part answers no run plan (runPlanOfficeTypes is empty): with no track the code fixes,
    // the API uses the generic template.
    expect(akMunicipalPart.runPlanOfficeTypes).toEqual([]);
    for (const officeTypeId of ['mayor', 'city-council']) {
      for (const track of ['nonpartisan', 'write_in', null] as const) {
        expect(rules.runPlan(officeTypeId, track, '2026-07-01')).toBeNull();
      }
    }
  });

  it('no computed date in a fixture', () => {
    // data/wave-dates.yaml has no AK row; no fixture holds a date after the 2026 elections.
    for (const fixture of AK_MUNICIPAL_FIXTURES) {
      expect(JSON.stringify(fixture)).not.toMatch(/2027-|2028-/);
    }
  });
});
