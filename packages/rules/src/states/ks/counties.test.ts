import { RunPlanTemplateSchema } from '@citizenrun/shared';
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  KS_COUNTIES_FIXTURES,
  KS_COUNTIES_STATE_TEST_CASES,
} from '../../__fixtures__/ks/counties/index.ts';
import {
  SALINE_ATTORNEY,
  SALINE_CLERK,
  SALINE_COMMISSIONER,
  SALINE_2024_OFFICERS,
  SALINE_SHERIFF,
} from '../../__fixtures__/ks/counties/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/ks/counties/offices.ts';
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
import type { ContestRef, OfficeRef, RulesFixture, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  KS_COUNTY_NONPARTISAN,
  KS_COUNTY_PARTISAN,
  KS_COUNTY_RUN_PLAN_TYPES,
  ksCountiesPart,
} from './counties.ts';

// The family test runs on the federal list (README "Rules parts" item 4); the state's own holidays
// are the statewide family's.
const rules = partRulesForTest('KS', ksCountiesPart);

const STATE_ONLY: ReadonlySet<string> = new Set(KS_COUNTIES_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = KS_COUNTIES_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ks.ks_county_partisan.party_primary',
    trackSet: KS_COUNTY_PARTISAN,
    track: 'party_primary',
    // Saline County's 2024 sheet: "Noon, Monday, June 3 (also deadline to withdraw)"; June 1, 2024
    // was a Saturday, and 25-205(a) moves the deadline to the next day that is not a Saturday,
    // Sunday or holiday.
    rolled: {
      caseId: 'ks-2024-county-clerk-primary',
      field: 'closesOn',
      unrolled: '2024-06-01',
      direction: 'next_business_day',
    },
  },
  {
    id: 'ks.ks_county_partisan.independent',
    trackSet: KS_COUNTY_PARTISAN,
    track: 'independent',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        'Noon on the Monday before the first Tuesday of August (25-305(b)): always a Monday from July 31 to August 6, where no holiday of the federal or Kansas list falls.',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'KS',
  rules,
  fixtures,
  declaredRules,
  officialHosts: ['sedgwickcounty.org', 'salinecountyks.gov', 'ksrevisor.gov'],
  partisanOfficeTypes: [...new Set(SALINE_2024_OFFICERS.map((office) => office.officeTypeId))],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('KS', fixture, id);
}

function trackOf(ref: OfficeRef, contest: ContestRef, kind: TrackKind) {
  const found = rules.filingTracks({ office: ref, contest }).find((t) => t.track === kind);
  if (found === undefined) {
    throw new Error(`no ${kind} track for ${ref.templateKey} on ${contest.date}`);
  }
  return found;
}

const PRIMARY_2026: ContestRef = { date: '2026-08-04', kind: 'primary', party: 'republican' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

const JOHNSON_CHAIR: OfficeRef = {
  ...office(SALINE_COMMISSIONER, 'johnson'),
  templateKey: 'johnson-county-commission-chair',
  countyGeoid: '20091',
  schedule: KS_COUNTY_NONPARTISAN,
  trackSet: KS_COUNTY_NONPARTISAN,
  partisan: false,
  staggerGroup: 'A',
};
const SEDGWICK_DA: OfficeRef = {
  ...office(SALINE_ATTORNEY, 'sedgwick-da'),
  templateKey: 'district-attorney-18th-district',
  countyGeoid: '20173',
};

function allCases() {
  return KS_COUNTIES_FIXTURES.flatMap((fixture) => fixture.cases);
}

describe('Kansas counties family rules', () => {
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
    expect(KS_COUNTIES_STATE_TEST_CASES).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    expect(ksCountiesPart.family).toBe('counties');
    expect(ksCountiesPart.schedules).toEqual([KS_COUNTY_PARTISAN, KS_COUNTY_NONPARTISAN]);
    expect(ksCountiesPart.trackSets).toEqual([KS_COUNTY_PARTISAN, KS_COUNTY_NONPARTISAN]);
    // The pipeline's ks.counties test checks that the fragment names each id.
    for (const id of [...ksCountiesPart.schedules, ...ksCountiesPart.trackSets]) {
      expect(id.startsWith('ks_county_'), id).toBe(true);
    }
    expect(ksCountiesPart.countyPay).toBeUndefined();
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
    for (const contest of [PRIMARY_2026, GENERAL_2026]) {
      const kinds = rules.filingTracks({ office: JOHNSON_CHAIR, contest }).map((t) => t.track);
      expect(new Set(kinds).size).toBe(kinds.length);
    }
  });

  it('the June 1 noon deadline', () => {
    const track = trackOf(office(SALINE_CLERK, 'june'), PRIMARY_2026, 'party_primary');
    expect([track.closesOn.value, track.closesTime?.value]).toEqual(['2026-06-01', '12:00']);
    expect(track.closesOn.citation.citation).toBe('K.S.A. 25-205(a)');
    expect(track.withdrawalDeadline?.value).toBe('2026-06-01');
    expect(track.withdrawalDeadline?.citation.citation).toBe('K.S.A. 25-306a');
    expect(track.fee?.value).toEqual({ kind: 'percent_of_annual_pay', percent: 1 });
    expect(track.alternatives.map((a) => a.signatures.value)).toEqual([
      { kind: 'percent_of_registered', percent: 3 },
    ]);
    expect(track.whereToFile?.value).toBe('the office of the county election officer');
  });

  it('a weekend June 1 moves as the statute says', () => {
    // June 1, 2024 was a Saturday (the fixture's June 3); June 1, 2025 was a Sunday, and 2030's
    // June 1 is a Saturday: the next Monday each time.
    const clerk = office(SALINE_CLERK, 'weekend');
    const closes = (date: string) =>
      trackOf(clerk, { date, kind: 'primary', party: 'democratic' }, 'party_primary').closesOn
        .value;
    expect(closes('2024-08-06')).toBe('2024-06-03');
    expect(closes('2030-08-06')).toBe('2030-06-03');
    expect(closes('2028-08-01')).toBe('2028-06-01');
  });

  it('independent petitions are due at noon on the Monday before the primary', () => {
    const track = trackOf(office(SALINE_SHERIFF, 'ind'), GENERAL_2026, 'independent');
    expect([track.closesOn.value, track.closesTime?.value, track.petitionDue?.value]).toEqual([
      '2026-08-03',
      '12:00',
      '2026-08-03',
    ]);
    // 4% of the voters, at least 25 and at most 5,000.
    expect(track.signatures?.value).toEqual({ kind: 'range', min: 25, max: 5000 });
    expect(track.fee?.value).toEqual({ kind: 'none' });
  });

  it('write-in affidavits are due at noon on the fourth Monday before each election', () => {
    const clerk = office(SALINE_CLERK, 'write-in');
    // Saline County's general election calendars: "Monday, October 14, 2024 Noon deadline for
    // write-in candidates to file affidavits" and Monday, October 12, 2026.
    const general = (date: string) =>
      trackOf(clerk, { date, kind: 'general', party: null }, 'write_in');
    expect([general('2024-11-05').closesOn.value, general('2024-11-05').closesTime?.value]).toEqual(
      ['2024-10-14', '12:00'],
    );
    expect(general('2026-11-03').closesOn.value).toBe('2026-10-12');
    expect(general('2026-11-03').fee?.value).toEqual({ kind: 'none' });
    expect(trackOf(clerk, PRIMARY_2026, 'write_in').closesOn.value).toBe('2026-07-13');
    expect(general('2026-11-03').closesOn.citation.citation).toBe('K.S.A. 25-305(h)');
  });

  it('county offices are elected in even years only', () => {
    const clerk = office(SALINE_CLERK, 'years');
    const years = [2023, 2024, 2025, 2026, 2027].filter(
      (year) => rules.contests({ office: clerk, year }).length > 0,
    );
    expect(years).toEqual([2024, 2026]);
    const contests = rules.contests({ office: clerk, year: 2028 });
    expect(contests.map((c) => [c.date, c.kind, c.party, c.electsOutright])).toEqual([
      ['2028-08-01', 'primary', 'democratic', false],
      ['2028-08-01', 'primary', 'republican', false],
      ['2028-11-07', 'general', null, false],
    ]);
    expect(contests[0]?.dateCitation.citation).toBe('K.S.A. 25-203');
    expect(() => rules.contests({ office: clerk, year: 2021 })).toThrow(RangeError);
  });

  it("Johnson County's commissioners are elected on a nonpartisan ballot", () => {
    const contests = rules.contests({ office: JOHNSON_CHAIR, year: 2026 });
    expect(contests.map((c) => [c.date, c.kind, c.party])).toEqual([
      ['2026-08-04', 'primary', null],
      ['2026-11-03', 'general', null],
    ]);
    expect(contests[0]?.dateCitation.citation).toBe('Johnson County Home Rule Charter, § 3.04');
    const primary: ContestRef = { date: '2026-08-04', kind: 'primary', party: null };
    expect(
      rules.filingTracks({ office: JOHNSON_CHAIR, contest: primary }).map((t) => t.track),
    ).toEqual(['nonpartisan', 'write_in']);
    expect(trackOf(JOHNSON_CHAIR, primary, 'nonpartisan').closesOn.value).toBe('2026-06-01');
    expect(
      rules.filingTracks({ office: JOHNSON_CHAIR, contest: GENERAL_2026 }).map((t) => t.track),
    ).toEqual(['write_in']);
  });

  it('a district attorney files with the Secretary of State', () => {
    const party = trackOf(SEDGWICK_DA, PRIMARY_2026, 'party_primary');
    expect(party.whereToFile?.value).toBe('the office of the secretary of state');
    expect(party.closesOn.citation.citation).toBe('K.S.A. 22a-102(c)');
    expect(party.alternatives).toEqual([]);
    const independent = trackOf(SEDGWICK_DA, GENERAL_2026, 'independent');
    expect(independent.closesOn.value).toBe('2026-08-03');
  });

  it('the county canvass gives no certification date', () => {
    expect(
      rules.certificationDate({ office: office(SALINE_CLERK, 'cert'), contest: GENERAL_2026 }),
    ).not.toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(ksCountiesPart.runPlanOfficeTypes).toEqual(KS_COUNTY_RUN_PLAN_TYPES);
    for (const officeTypeId of KS_COUNTY_RUN_PLAN_TYPES) {
      for (const track of ['party_primary', 'independent', 'nonpartisan'] as const) {
        const template = rules.runPlan(officeTypeId, track, '2026-02-01');
        if (template === null) {
          throw new Error(`no ${track} run plan for ${officeTypeId}`);
        }
        expect(() => {
          assertRunPlanTemplate(template, 'KS');
        }).not.toThrow();
        expect(RunPlanTemplateSchema.safeParse(template).success).toBe(true);
      }
      expect(rules.runPlan(officeTypeId, null, '2026-02-01')).toBeNull();
    }
    expect(rules.runPlan('mayor', 'party_primary', '2026-02-01')).toBeNull();
    expect(rules.runPlan('sheriff', 'party_primary', '2021-12-31')).toBeNull();
  });

  it('run plan for a party-primary filer', () => {
    const plan = rules.runPlan('county-clerk', 'party_primary', '2026-02-01');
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
    expect(noteOf('collect_signatures')?.ruleCitation).toBe('K.S.A. 25-205(e)(3)');
    expect(noteOf('prepare_declaration')?.ruleCitation).toBe('K.S.A. 25-205(a)');
    expect(noteOf('file_paperwork')?.ruleCitation).toBe('K.S.A. 25-208');
  });

  it('run plan for an independent filer', () => {
    const plan = rules.runPlan('sheriff', 'independent', '2026-02-01');
    expect(plan?.steps.map((s) => s.id)).toEqual([
      'check_eligibility',
      'choose_ballot_line',
      'collect_signatures',
      'prepare_declaration',
      'pay_filing_fee',
      'file_paperwork',
      'confirm_on_ballot',
    ]);
    const signers = plan?.steps.find((s) => s.id === 'collect_signatures')?.note;
    expect(signers?.ruleCitation).toBe('K.S.A. 25-303(d)');
    expect(signers?.quote).toContain('not less than 4%');
  });

  it('no computed date in a fixture', () => {
    // data/wave-dates.yaml has no KS row; no 2027 or 2028 date is published yet.
    for (const fixture of KS_COUNTIES_FIXTURES) {
      expect(JSON.stringify(fixture)).not.toMatch(/2027-|2028-/);
    }
  });
});
