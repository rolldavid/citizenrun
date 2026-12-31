import { RunPlanTemplateSchema } from '@citizenrun/shared';
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  AK_COUNTIES_FIXTURES,
  AK_COUNTIES_STATE_TEST_CASES,
} from '../../__fixtures__/ak/counties/index.ts';
import {
  ANCHORAGE_ASSEMBLY,
  ANCHORAGE_MAYOR,
  FAIRBANKS_ASSEMBLY,
  JUNEAU_ASSEMBLY,
  MATSU_ASSEMBLY,
} from '../../__fixtures__/ak/counties/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/ak/counties/offices.ts';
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
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  AK_COUNTY_ANCHORAGE,
  AK_COUNTY_FAIRBANKS,
  AK_COUNTY_MATSU,
  AK_COUNTY_REGULAR,
  AK_COUNTY_RUN_PLAN_TYPES,
  akCountiesPart,
} from './counties.ts';

// The family test runs on the federal list (README "Rules parts" item 4); the state's own holidays
// are the statewide family's.
const rules = partRulesForTest('AK', akCountiesPart);

const STATE_ONLY: ReadonlySet<string> = new Set(AK_COUNTIES_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = AK_COUNTIES_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ak.ak_county_anchorage.nonpartisan',
    trackSet: AK_COUNTY_ANCHORAGE,
    track: 'nonpartisan',
    // Searched: the notices of vacancies of 2025 and 2026 and the 2027 calendar (each a Friday to a
    // Friday, none moved); the 2024 filing period was not found in a published document read.
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'AMC 28.30.030C counts 81 and 67 days back from the first Tuesday of April (AMC 28.20.010A): always a Friday from January 10 to 17 and a Friday from January 24 to 31, where no federal or Alaska holiday falls.',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'AK',
  rules,
  fixtures,
  declaredRules,
  officialHosts: ['muni.org', 'juneau.org', 'fnsb.gov', 'matsu.gov', 'akleg.gov'],
  // Municipal elections in Alaska carry no party; no office of this family is partisan.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('AK', fixture, id);
}

function allCases() {
  return AK_COUNTIES_FIXTURES.flatMap((fixture) => fixture.cases);
}

describe('Alaska counties family rules', () => {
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
    expect(AK_COUNTIES_STATE_TEST_CASES).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    expect(akCountiesPart.family).toBe('counties');
    const ids = [AK_COUNTY_REGULAR, AK_COUNTY_MATSU, AK_COUNTY_FAIRBANKS, AK_COUNTY_ANCHORAGE];
    expect(akCountiesPart.schedules).toEqual(ids);
    expect(akCountiesPart.trackSets).toEqual(ids);
    // The pipeline's ak.counties test checks that the fragment names each id.
    for (const id of [...akCountiesPart.schedules, ...akCountiesPart.trackSets]) {
      expect(id.startsWith('ak_county_'), id).toBe(true);
    }
    // county_pay is local (AS 29.20.620), so the part gives no countyPay.
    expect(akCountiesPart.countyPay).toBeUndefined();
  });

  it('one track of each kind', () => {
    for (const fixtureCase of allCases()) {
      const kinds = rules
        .filingTracks({
          office: office(fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        })
        .map((track) => track.track);
      expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
    }
  });

  it('regular elections on each schedule', () => {
    const datesOf = (fixture: FixtureOffice, year: number) =>
      rules
        .contests({ office: office(fixture, 'years'), year })
        .map((c) => [c.date, c.kind, c.party]);
    // Fairbanks North Star Borough: October through 2026 (AS 29.26.040), moving to November
    // starting in 2027 (Proposition 2, approved October 6, 2026).
    expect([2024, 2025, 2026, 2027, 2028].map((y) => datesOf(FAIRBANKS_ASSEMBLY, y))).toEqual([
      [['2024-10-01', 'general', null]],
      [['2025-10-07', 'general', null]],
      [['2026-10-06', 'general', null]],
      [['2027-11-02', 'general', null]],
      [['2028-11-07', 'general', null]],
    ]);
    // Other regular boroughs stay on the first Tuesday of October (AS 29.26.040).
    expect(datesOf(JUNEAU_ASSEMBLY, 2027)).toEqual([['2027-10-05', 'general', null]]);
    // The Matanuska-Susitna Borough: the Tuesday after the first Monday of November.
    expect(datesOf(MATSU_ASSEMBLY, 2027)).toEqual([['2027-11-02', 'general', null]]);
    // Anchorage: the first Tuesday of April (AMC 28.20.010A).
    expect(datesOf(ANCHORAGE_MAYOR, 2028)).toEqual([['2028-04-04', 'general', null]]);
    const regular = rules.contests({ office: office(JUNEAU_ASSEMBLY, 'cite'), year: 2026 })[0];
    expect(regular?.dateCitation.citation).toBe('AS 29.26.040');
    expect(regular?.electsOutright).toBe(false);
    expect(() => rules.contests({ office: office(JUNEAU_ASSEMBLY, 'early'), year: 2023 })).toThrow(
      RangeError,
    );
  });

  it("Anchorage's declaration of candidacy", () => {
    const contest: ContestRef = { date: '2026-04-07', kind: 'general', party: null };
    const [track, ...rest] = rules.filingTracks({
      office: office(ANCHORAGE_ASSEMBLY, 'track'),
      contest,
    });
    expect(rest).toEqual([]);
    expect([
      track?.track,
      track?.opensOn?.value,
      track?.closesOn.value,
      track?.closesTime?.value,
      track?.withdrawalDeadline?.value,
      track?.whereToFile?.value,
      track?.fee,
    ]).toEqual([
      'nonpartisan',
      '2026-01-16',
      '2026-01-30',
      '17:00',
      '2026-02-03',
      'the municipal clerk',
      null,
    ]);
    expect(track?.closesOn.citation.citation).toBe('AMC 28.30.030C');
    expect(track?.withdrawalDeadline?.citation.citation).toBe('AMC 28.30.030D.1');
  });

  it('a borough whose ordinance was not read has no filing track', () => {
    for (const fixture of [FAIRBANKS_ASSEMBLY, JUNEAU_ASSEMBLY, MATSU_ASSEMBLY]) {
      const contest = rules.contests({ office: office(fixture, 'none'), year: 2026 })[0];
      expect(contest).toBeDefined();
      if (contest !== undefined) {
        expect(rules.filingTracks({ office: office(fixture, 'none'), contest })).toEqual([]);
      }
    }
  });

  it('no certification date is computed', () => {
    const contest: ContestRef = { date: '2026-04-07', kind: 'general', party: null };
    expect(
      rules.certificationDate({ office: office(ANCHORAGE_MAYOR, 'cert'), contest }),
    ).toBeNull();
  });

  it('run plans pass the shared check', () => {
    for (const officeTypeId of AK_COUNTY_RUN_PLAN_TYPES) {
      const template = rules.runPlan(officeTypeId, 'nonpartisan', '2026-12-01');
      expect(template, officeTypeId).not.toBeNull();
      if (template !== null) {
        expect(() => {
          assertRunPlanTemplate(template, 'AK');
        }).not.toThrow();
        expect(RunPlanTemplateSchema.safeParse(template).success).toBe(true);
      }
      expect(rules.runPlan(officeTypeId, null, '2026-12-01')).toBeNull();
      expect(rules.runPlan(officeTypeId, 'party_primary', '2026-12-01')).toBeNull();
    }
    expect(rules.runPlan('mayor', 'nonpartisan', '2026-12-01')).toBeNull();
    expect(rules.runPlan('county-executive', 'nonpartisan', '2023-12-31')).toBeNull();
  });

  it('run plan for a municipal filer', () => {
    const plan = rules.runPlan('county-commission', 'nonpartisan', '2026-12-01');
    expect(plan?.steps.map((s) => [s.id, s.when, s.anchor])).toEqual([
      ['check_eligibility', 'always', null],
      ['choose_ballot_line', 'partisan', null],
      ['collect_signatures', 'signatures', 'petition_due'],
      ['prepare_declaration', 'always', 'closes_on'],
      ['register_committee', 'always', null],
      ['pay_filing_fee', 'fee', 'closes_on'],
      ['file_paperwork', 'always', 'closes_on'],
      ['confirm_on_ballot', 'always', null],
    ]);
    const noteOf = (id: string) => plan?.steps.find((s) => s.id === id)?.note;
    expect(noteOf('prepare_declaration')?.ruleCitation).toBe('AMC 28.30.030C');
    expect(noteOf('file_paperwork')?.ruleCitation).toBe('AMC 28.30.030A');
  });

  it('no closing hour without a source', () => {
    for (const fixtureCase of allCases()) {
      for (const track of rules.filingTracks({
        office: office(fixtureCase.office, fixtureCase.id),
        contest: fixtureCase.contest,
      })) {
        if (track.closesTime !== null) {
          expect(track.closesTime.citation.quote).toContain('5:00 p.m.');
        }
      }
    }
  });

  it('no computed date in a fixture', () => {
    // data/wave-dates.yaml has no AK row; no 2028 date is published yet.
    for (const fixture of AK_COUNTIES_FIXTURES) {
      expect(JSON.stringify(fixture)).not.toMatch(/2028-/);
    }
  });
});
