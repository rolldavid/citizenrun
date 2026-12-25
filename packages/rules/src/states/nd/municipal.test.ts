import { RunPlanTemplateSchema } from '@citizenrun/shared';
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  ND_MUNICIPAL_FIXTURES,
  ND_MUNICIPAL_STATE_TEST_CASES,
} from '../../__fixtures__/nd/municipal/index.ts';
import {
  BISMARCK_COMMISSION,
  FARGO_MAYOR,
  GOVERNING_BODY,
  MAYOR,
  TOWNSHIP_SUPERVISORS,
} from '../../__fixtures__/nd/municipal/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/nd/municipal/offices.ts';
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
  ND_MUNI_CITY,
  ND_MUNI_MEETING,
  ND_MUNI_NONPARTISAN,
  ND_MUNI_RUN_PLAN_TYPES,
  ND_MUNI_TOWNSHIP_MEETING,
  ndMunicipalPart,
} from './municipal.ts';

// The family test runs on the federal list (README "Rules parts" item 4); the state's own holidays
// are the statewide family's.
const rules = partRulesForTest('ND', ndMunicipalPart);

const STATE_ONLY: ReadonlySet<string> = new Set(ND_MUNICIPAL_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = ND_MUNICIPAL_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'nd.nd_muni_nonpartisan.nonpartisan',
    trackSet: ND_MUNI_NONPARTISAN,
    track: 'nonpartisan',
    // The 2024 calendar: "*The first day to file petitions falls on a state holiday making the
    // next business day the first permissible filing day."
    rolled: {
      caseId: 'nd-2024-city-governing-body',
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
  // Every city office is on a ballot with no party designation (40-21-06).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('ND', fixture, id);
}

function tracksOf(fixture: FixtureOffice, contest: ContestRef) {
  return rules.filingTracks({ office: office(fixture, 'tracks'), contest });
}

const CITY_2026: ContestRef = { date: '2026-06-09', kind: 'general', party: null };

function allCases() {
  return ND_MUNICIPAL_FIXTURES.flatMap((fixture) => fixture.cases);
}

describe('North Dakota municipal family rules', () => {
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
    expect(ND_MUNICIPAL_STATE_TEST_CASES).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    expect(ndMunicipalPart.family).toBe('municipal');
    expect(ndMunicipalPart.schedules).toEqual([ND_MUNI_CITY, ND_MUNI_TOWNSHIP_MEETING]);
    expect(ndMunicipalPart.trackSets).toEqual([ND_MUNI_NONPARTISAN, ND_MUNI_MEETING]);
    // The pipeline's nd.municipal test checks that the fragment names each id.
    for (const id of [...ndMunicipalPart.schedules, ...ndMunicipalPart.trackSets]) {
      expect(id.startsWith('nd_muni_'), id).toBe(true);
    }
    expect(ndMunicipalPart.countyPay).toBeUndefined();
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
      expect(kinds, fixtureCase.id).toEqual(['nonpartisan']);
    }
  });

  it('city offices are on the June ballot', () => {
    // 40-21-02: the second Tuesday in June of each even year, the day of the primary.
    const years = (fixture: FixtureOffice) =>
      [2022, 2023, 2024, 2025, 2026, 2027, 2028, 2029, 2030].filter(
        (year) => rules.contests({ office: office(fixture, 'years'), year }).length > 0,
      );
    expect(years(GOVERNING_BODY)).toEqual([2022, 2024, 2026, 2028, 2030]);
    const contests = rules.contests({ office: office(MAYOR, 'days'), year: 2026 });
    expect(contests.map((c) => [c.date, c.kind, c.party, c.electsOutright])).toEqual([
      ['2026-06-09', 'general', null, false],
    ]);
    expect(contests[0]?.dateCitation.citation).toBe('N.D.C.C. § 40-21-02');
    expect(
      rules.contests({ office: office(MAYOR, 'later'), year: 2030 }).map((c) => c.date),
    ).toEqual(['2030-06-11']);
    expect(() => rules.contests({ office: office(MAYOR, 'early'), year: 2021 })).toThrow(
      RangeError,
    );
  });

  it('the petition deadline before the city election', () => {
    const [track] = tracksOf(FARGO_MAYOR, CITY_2026);
    expect(track?.track).toBe('nonpartisan');
    expect(track?.petitionOpens?.value).toBe('2026-01-01');
    expect(track?.opensOn?.value).toBe('2026-01-02');
    expect(track?.closesOn.value).toBe('2026-04-06');
    expect(track?.petitionDue?.value).toBe('2026-04-06');
    expect(track?.closesTime?.value).toBe('16:00');
    // 40-21-07: a candidate may withdraw any time before the filing deadline.
    expect(track?.withdrawalDeadline?.value).toBe('2026-04-06');
    expect(track?.closesOn.citation.citation).toBe('N.D.C.C. § 40-21-07');
    expect(track?.closesOn.citation.quote).toContain('four p.m. on the sixty-fourth day');
    expect(track?.whereToFile?.value).toBe('the city auditor');
    // 10 percent of the last vote with a cap of 300 signers (stated cap); no fee is set.
    expect(track?.signatures?.value).toEqual({ kind: 'fixed', count: 300 });
    expect(track?.fee?.value).toEqual({ kind: 'none' });
    // 2030: the election on June 11; its sixty-fourth day before is Monday, April 8, and January 1
    // is a Tuesday, so filing opens on Wednesday, January 2.
    const [later] = tracksOf(BISMARCK_COMMISSION, {
      date: '2030-06-11',
      kind: 'general',
      party: null,
    });
    expect([later?.opensOn?.value, later?.closesOn.value]).toEqual(['2030-01-02', '2030-04-08']);
  });

  it('township officers are elected at the annual meeting in March with month precision', () => {
    // N.D.C.C. 58-04-01: annual township meeting in the month of March on a day set by the board.
    for (const year of [2024, 2025, 2026, 2027, 2028]) {
      const out = rules.contests({ office: office(TOWNSHIP_SUPERVISORS, 'meeting'), year });
      expect(out).toHaveLength(1);
      expect(out[0]?.date).toBe(`${String(year)}-03-01`);
      expect(out[0]?.datePrecision).toBe('month');
    }
    // Township clerk & treasurer are elected in March of even-numbered years (N.D.C.C. 58-05-04).
    const clerk = office({ ...TOWNSHIP_SUPERVISORS, templateKey: 'township-clerk' }, 'clerk');
    expect(rules.contests({ office: clerk, year: 2027 })).toEqual([]);
    expect(rules.contests({ office: clerk, year: 2028 })[0]?.datePrecision).toBe('month');
    // Township assessor remains undated because most townships contract with the county.
    const assessor = office(
      { ...TOWNSHIP_SUPERVISORS, templateKey: 'township-assessor' },
      'assessor',
    );
    expect(rules.contests({ office: assessor, year: 2028 })).toEqual([]);
    const march: ContestRef = { date: '2026-03-17', kind: 'general', party: null };
    expect(
      rules.filingTracks({ office: office(TOWNSHIP_SUPERVISORS, 't'), contest: march }),
    ).toEqual([]);
    expect(
      rules.certificationDate({ office: office(TOWNSHIP_SUPERVISORS, 'c'), contest: march }),
    ).toBeNull();
  });

  it('the city canvass is on the thirteenth day after the election', () => {
    const cert = rules.certificationDate({ office: office(MAYOR, 'cert'), contest: CITY_2026 });
    // The 2026 guide's county canvassing board meets on Monday, June 22, 2026.
    expect(cert?.value).toBe('2026-06-22');
    expect(cert?.citation.citation).toBe('N.D.C.C. § 16.1-15-17');
  });

  it('run plans pass the shared check', () => {
    expect(ndMunicipalPart.runPlanOfficeTypes).toEqual(ND_MUNI_RUN_PLAN_TYPES);
    for (const officeTypeId of ND_MUNI_RUN_PLAN_TYPES) {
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
    expect(rules.runPlan('township-board', 'nonpartisan', '2026-01-15')).toBeNull();
    expect(rules.runPlan('mayor', 'nonpartisan', '2021-12-31')).toBeNull();
  });

  it('run plan for a nonpartisan filer', () => {
    const plan = rules.runPlan('mayor', 'nonpartisan', '2026-02-01');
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
    expect(noteOf('check_eligibility')?.ruleCitation).toBe('N.D.C.C. § 40-13-01');
    expect(noteOf('collect_signatures')?.quote).toContain('no more than 300 signatures');
    expect(noteOf('prepare_declaration')?.quote).toContain('statement of interests');
    expect(noteOf('file_paperwork')?.ruleCitation).toBe('N.D.C.C. § 40-21-07');
    expect(noteOf('choose_ballot_line')).toBeNull();
  });

  it('no computed date in a fixture', () => {
    // data/wave-dates.yaml's ND row ('2028-01-01', computed_from_statute) is never a fixture.
    for (const fixture of ND_MUNICIPAL_FIXTURES) {
      expect(JSON.stringify(fixture)).not.toMatch(/2027-|2028-/);
    }
  });
});
