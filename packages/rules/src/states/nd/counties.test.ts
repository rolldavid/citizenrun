import { RunPlanTemplateSchema } from '@citizenrun/shared';
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  ND_COUNTIES_FIXTURES,
  ND_COUNTIES_STATE_TEST_CASES,
} from '../../__fixtures__/nd/counties/index.ts';
import { AUDITOR, COMMISSION, SHERIFF } from '../../__fixtures__/nd/counties/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/nd/counties/offices.ts';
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
import { ND_COUNTY_NONPARTISAN, ND_COUNTY_RUN_PLAN_TYPES, ndCountiesPart } from './counties.ts';

// The family test runs on the federal list (README "Rules parts" item 4); the state's own holidays
// are the statewide family's.
const rules = partRulesForTest('ND', ndCountiesPart);

const STATE_ONLY: ReadonlySet<string> = new Set(ND_COUNTIES_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = ND_COUNTIES_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'nd.nd_county_nonpartisan.nonpartisan',
    trackSet: ND_COUNTY_NONPARTISAN,
    track: 'nonpartisan',
    // The 2024 calendar: "*The first day to file petitions falls on a state holiday making the
    // next business day the first permissible filing day."
    rolled: {
      caseId: 'nd-2024-primary-county-commission',
      field: 'opensOn',
      unrolled: '2024-01-01',
      direction: 'next_business_day',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'ND',
  rules,
  fixtures,
  declaredRules,
  officialHosts: ['sos.nd.gov', 'ndlegis.gov'],
  // Every county office is on the no-party ballot (16.1-11-08, 16.1-11-24).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('ND', fixture, id);
}

function tracksOf(fixture: FixtureOffice, contest: ContestRef) {
  return rules.filingTracks({ office: office(fixture, 'tracks'), contest });
}

const PRIMARY_2026: ContestRef = { date: '2026-06-09', kind: 'primary', party: null };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

function allCases() {
  return ND_COUNTIES_FIXTURES.flatMap((fixture) => fixture.cases);
}

describe('North Dakota counties family rules', () => {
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
    expect(ND_COUNTIES_STATE_TEST_CASES).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    expect(ndCountiesPart.family).toBe('counties');
    expect(ndCountiesPart.schedules).toEqual([ND_COUNTY_NONPARTISAN]);
    expect(ndCountiesPart.trackSets).toEqual([ND_COUNTY_NONPARTISAN]);
    // The pipeline's nd.counties test checks that the fragment names each id.
    for (const id of [...ndCountiesPart.schedules, ...ndCountiesPart.trackSets]) {
      expect(id.startsWith('nd_county_'), id).toBe(true);
    }
    expect(ndCountiesPart.countyPay).toBeUndefined();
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

  it('the petition deadline before the June primary', () => {
    expect(tracksOf(SHERIFF, PRIMARY_2026).map((t) => t.track)).toEqual(['nonpartisan']);
    const [track] = tracksOf(SHERIFF, PRIMARY_2026);
    expect(track?.petitionOpens?.value).toBe('2026-01-01');
    expect(track?.opensOn?.value).toBe('2026-01-02');
    expect(track?.closesOn.value).toBe('2026-04-06');
    expect(track?.petitionDue?.value).toBe('2026-04-06');
    expect(track?.closesTime?.value).toBe('16:00');
    expect(track?.withdrawalDeadline?.value).toBe('2026-04-08');
    expect(track?.closesOn.citation.citation).toBe('N.D.C.C. § 16.1-11-11');
    expect(track?.closesOn.citation.quote).toContain('four p.m. of the sixty-fourth day');
    expect(track?.whereToFile?.value).toBe(
      'the county auditor of the county in which the candidate resides',
    );
    // 2030: the primary on June 11; its sixty-fourth day before is Monday, April 8, and January 1
    // is a Tuesday, so filing opens on Wednesday, January 2.
    const [later] = tracksOf(AUDITOR, { date: '2030-06-11', kind: 'primary', party: null });
    expect([
      later?.opensOn?.value,
      later?.closesOn.value,
      later?.withdrawalDeadline?.value,
    ]).toEqual(['2030-01-02', '2030-04-08', '2030-04-10']);
  });

  it('signatures use the 300-signer statutory cap, and no fee is charged', () => {
    // 16.1-11-11(2): two percent of the office's last vote, but never more than 300 signers.
    const [track] = tracksOf(AUDITOR, PRIMARY_2026);
    expect(track?.signatures?.value).toEqual({ kind: 'fixed', count: 300 });
    expect(track?.fee?.value).toEqual({ kind: 'none' });
  });

  it('the general election has no track', () => {
    // No independent nomination for a no-party office (16.1-12-02); a county write-in files
    // nothing (16.1-12-02.2).
    for (const fixture of [COMMISSION, AUDITOR, SHERIFF]) {
      expect(tracksOf(fixture, GENERAL_2026)).toEqual([]);
    }
    for (const fixtureCase of allCases()) {
      const kinds = rules
        .filingTracks({
          office: office(fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        })
        .map((t) => t.track);
      expect(kinds, fixtureCase.id).toEqual(['nonpartisan']);
    }
  });

  it('every even year has the no-party primary and the general; odd years none', () => {
    const years = (fixture: FixtureOffice) =>
      [2022, 2023, 2024, 2025, 2026, 2027, 2028, 2029, 2030].filter(
        (year) => rules.contests({ office: office(fixture, 'years'), year }).length > 0,
      );
    expect(years(COMMISSION)).toEqual([2022, 2024, 2026, 2028, 2030]);
    const contests = rules.contests({ office: office(AUDITOR, 'days'), year: 2030 });
    expect(contests.map((c) => [c.date, c.kind, c.party, c.electsOutright])).toEqual([
      ['2030-06-11', 'primary', null, false],
      ['2030-11-05', 'general', null, false],
    ]);
    expect(contests[0]?.dateCitation.citation).toBe('N.D.C.C. § 16.1-11-01');
    expect(contests[1]?.dateCitation.citation).toBe('N.D.C.C. § 16.1-13-01');
    expect(() => rules.contests({ office: office(AUDITOR, 'early'), year: 2021 })).toThrow(
      RangeError,
    );
    const other = { ...office(AUDITOR, 'other'), schedule: 'nd_county_other' };
    expect(rules.contests({ office: other, year: 2026 })).toEqual([]);
  });

  it('the county canvass is on the thirteenth day after the election', () => {
    const auditor = office(AUDITOR, 'cert');
    // The 2026 guide: "County Canvassing Board Meets Monday, June 22, 2026" and November 16.
    expect(rules.certificationDate({ office: auditor, contest: PRIMARY_2026 })?.value).toBe(
      '2026-06-22',
    );
    const general = rules.certificationDate({ office: auditor, contest: GENERAL_2026 });
    expect(general?.value).toBe('2026-11-16');
    expect(general?.citation.citation).toBe('N.D.C.C. § 16.1-15-17');
    // The 2024 calendar: "County Canvassing Board shall meet ... Monday, November 18, 2024".
    const general2024: ContestRef = { date: '2024-11-05', kind: 'general', party: null };
    expect(rules.certificationDate({ office: auditor, contest: general2024 })?.value).toBe(
      '2024-11-18',
    );
  });

  it('run plans pass the shared check', () => {
    expect(ndCountiesPart.runPlanOfficeTypes).toEqual(ND_COUNTY_RUN_PLAN_TYPES);
    for (const officeTypeId of ND_COUNTY_RUN_PLAN_TYPES) {
      for (const on of ['2026-01-15', '2026-08-01']) {
        const template = rules.runPlan(officeTypeId, 'nonpartisan', on);
        if (template === null) {
          throw new Error(`no nonpartisan run plan for ${officeTypeId}`);
        }
        expect(() => {
          assertRunPlanTemplate(template, 'ND');
        }).not.toThrow();
        expect(RunPlanTemplateSchema.safeParse(template).success).toBe(true);
        expect(rules.runPlan(officeTypeId, null, on)).toBeNull();
        expect(rules.runPlan(officeTypeId, 'party_primary', on)).toBeNull();
        expect(rules.runPlan(officeTypeId, 'independent', on)).toBeNull();
      }
    }
    expect(rules.runPlan('mayor', 'nonpartisan', '2026-01-15')).toBeNull();
    expect(rules.runPlan('sheriff', 'nonpartisan', '2021-12-31')).toBeNull();
  });

  it('run plan for a nonpartisan filer', () => {
    const plan = rules.runPlan('county-clerk', 'nonpartisan', '2026-02-01');
    expect(plan?.steps.map((s) => [s.id, s.when, s.anchor])).toEqual([
      ['check_eligibility', 'always', null],
      ['choose_ballot_line', 'partisan', null],
      ['collect_signatures', 'signatures', 'petition_due'],
      ['prepare_declaration', 'always', 'closes_on'],
      ['pay_filing_fee', 'fee', 'closes_on'],
      ['file_paperwork', 'always', 'closes_on'],
      ['confirm_on_ballot', 'always', null],
    ]);
    const noteOf = (id: string) => plan?.steps.find((s) => s.id === id)?.note;
    expect(noteOf('check_eligibility')?.ruleCitation).toBe('N.D.C.C. § 11-10-04(3)');
    expect(noteOf('collect_signatures')?.quote).toContain('no more than 300 signatures');
    expect(noteOf('prepare_declaration')?.ruleCitation).toBe('N.D.C.C. § 16.1-11-10');
    expect(noteOf('file_paperwork')?.ruleCitation).toBe('N.D.C.C. § 16.1-11-11');
    // 16.1-11-01 elects no one at the primary and the no-party ballot names no party.
    expect(noteOf('choose_ballot_line')).toBeNull();
  });

  it('no computed date in a fixture', () => {
    // data/wave-dates.yaml's ND row ('2028-01-01', computed_from_statute) is never a fixture.
    for (const fixture of ND_COUNTIES_FIXTURES) {
      expect(JSON.stringify(fixture)).not.toMatch(/2027-|2028-/);
    }
  });
});
