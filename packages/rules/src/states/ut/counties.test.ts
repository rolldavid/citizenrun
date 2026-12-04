import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  UT_COUNTIES_FIXTURES,
  UT_COUNTIES_STATE_TEST_CASES,
} from '../../__fixtures__/ut/counties/index.ts';
import { PIUTE_COUNTY_CLERK, PIUTE_OFFICES } from '../../__fixtures__/ut/counties/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/ut/counties/offices.ts';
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
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { UT_COUNTY_PARTISAN, UT_COUNTY_RUN_PLAN_TYPES, utCountiesPart } from './counties.ts';

// The family test runs on the federal list (README "Rules parts" item 4); the state's own holidays
// are the statewide family's.
const rules = partRulesForTest('UT', utCountiesPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ut.ut_county_partisan.party_primary',
    trackSet: UT_COUNTY_PARTISAN,
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        "Each version of 20A-9-201.5 fixes the period on business days: 2022's dates (Monday February 28 and Friday March 4) were set in the statute; from 2024 the period opens on January 2 or the first business day after it, and from May 2026 on the first business day in January, and closes on the fourth business day after it opens, counted in business days only (20A-1-104(2)(b)).",
    },
  },
];

const suite: StateSuiteInput = {
  state: 'UT',
  rules,
  fixtures: UT_COUNTIES_FIXTURES,
  declaredRules,
  officialHosts: ['vote.utah.gov', 'le.utah.gov'],
  partisanOfficeTypes: [...new Set(PIUTE_OFFICES.map((office) => office.officeTypeId))],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string, templateKey?: string): OfficeRef {
  const ref = fixtureOffice('UT', fixture, id);
  return templateKey === undefined ? ref : { ...ref, templateKey };
}

function trackOf(contest: ContestRef, kind: TrackKind) {
  const found = rules
    .filingTracks({ office: office(PIUTE_COUNTY_CLERK, 'tracks'), contest })
    .find((t) => t.track === kind);
  if (found === undefined) {
    throw new Error(`no ${kind} track for ${contest.date}`);
  }
  return found;
}

const PRIMARY_2026: ContestRef = { date: '2026-06-23', kind: 'primary', party: 'republican' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

describe('Utah counties family rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      expect(checkMatchesCalendar(suite)).toEqual([]);
      expect(checkCitesStatute(suite)).toEqual([]);
      expect(checkValidFrom(suite)).toEqual([]);
      expect(checkCyclesPresent(suite)).toEqual([]);
      expect(checkOfficialSource(suite)).toEqual([]);
      expect(checkPartyAndIndependent(suite)).toEqual([]);
      // The unaffiliated and write-in rules are left undeclared: the 2024 unaffiliated deadline the
      // calendar publishes (June 18) and the write-in deadlines of 2022 and 2024 are not reproduced
      // from a cited section yet (the family record's "Left for later").
      expect(
        checkThreeYearsAndRoll(suite)
          .map((p) => p.where)
          .sort(),
      ).toEqual(['ut_county_partisan independent', 'ut_county_partisan write_in']);
      expect(new Set(checkThreeYearsAndRoll(suite).map((p) => p.detail))).toEqual(
        new Set(['the fixture cases exercise this track set and track, and no rule declares it']),
      );
    });
    expect(await checkZoneProof(suite)).toEqual([]);
  });

  it('every fixture case runs in the family test', () => {
    expect(UT_COUNTIES_STATE_TEST_CASES).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    // The pipeline's ut.counties test checks that the fragment names each id.
    expect(utCountiesPart.family).toBe('counties');
    expect(utCountiesPart.schedules).toEqual([UT_COUNTY_PARTISAN]);
    expect(utCountiesPart.trackSets).toEqual([UT_COUNTY_PARTISAN]);
    for (const id of [...utCountiesPart.schedules, ...utCountiesPart.trackSets]) {
      expect(id.startsWith('ut_county_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of UT_COUNTIES_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({
            office: office(fixtureCase.office, fixtureCase.id),
            contest: fixtureCase.contest,
          })
          .map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(utCountiesPart.runPlanOfficeTypes).toEqual(UT_COUNTY_RUN_PLAN_TYPES);
    for (const officeTypeId of UT_COUNTY_RUN_PLAN_TYPES) {
      for (const track of ['party_primary', 'independent', 'write_in'] as const) {
        const template = rules.runPlan(officeTypeId, track, '2026-06-01');
        if (template === null) {
          throw new Error(`no ${track} run plan for ${officeTypeId}`);
        }
        expect(() => {
          assertRunPlanTemplate(template, 'UT');
        }).not.toThrow();
      }
      expect(rules.runPlan(officeTypeId, null, '2026-06-01')).toBeNull();
      expect(rules.runPlan(officeTypeId, 'nonpartisan', '2026-06-01')).toBeNull();
    }
    expect(rules.runPlan('mayor', 'party_primary', '2026-06-01')).toBeNull();
    expect(rules.runPlan('sheriff', 'party_primary', '2026-05-05')).toBeNull();
  });

  it('run plan for a qualified-party filer', () => {
    const template = rules.runPlan('county-clerk', 'party_primary', '2026-06-01');
    expect(template?.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    const signatures = template?.steps.find((s) => s.id === 'collect_signatures')?.note;
    expect(signatures?.ruleCitation).toBe('Utah Code 20A-9-406(3)');
    expect(signatures?.quote).toContain('Section 20A-9-407, Section 20A-9-408, or both');
  });

  it('run plan for an unaffiliated filer', () => {
    const template = rules.runPlan('sheriff', 'independent', '2026-06-01');
    expect(template?.steps.map((s) => s.id)).toEqual([
      'check_eligibility',
      'choose_ballot_line',
      'collect_signatures',
      'prepare_declaration',
      'pay_filing_fee',
      'file_paperwork',
      'confirm_on_ballot',
    ]);
    expect(template?.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      'Utah Code 20A-9-502(5)(a)',
    );
  });

  it('the declaration period follows each version of 20A-9-201.5', () => {
    const party2022 = trackOf(
      { date: '2022-06-28', kind: 'primary', party: 'republican' },
      'party_primary',
    );
    expect([party2022.opensOn?.value, party2022.closesOn.value]).toEqual([
      '2022-02-28',
      '2022-03-04',
    ]);
    expect(party2022.closesOn.citation.sourceUrl).toContain('SB0170');
    const party2024 = trackOf(
      { date: '2024-06-25', kind: 'primary', party: 'republican' },
      'party_primary',
    );
    expect([party2024.opensOn?.value, party2024.closesOn.value]).toEqual([
      '2024-01-02',
      '2024-01-08',
    ]);
    expect(party2024.closesOn.citation.sourceUrl).toContain('HB0069');
    const party2026 = trackOf(PRIMARY_2026, 'party_primary');
    expect([party2026.opensOn?.value, party2026.closesOn.value]).toEqual([
      '2026-01-02',
      '2026-01-08',
    ]);
    expect(party2026.closesOn.citation.citation).toBe('Utah Code 20A-9-201.5(1)(b)');
    expect(party2026.closesTime?.value).toBe('17:00');
  });

  it('business days are counted past the New Year holiday', () => {
    // January 1, 2030 is a Tuesday and a holiday: the period opens Wednesday the 2nd and its fifth
    // business day is Tuesday the 8th (the weekend of the 5th and 6th is not counted).
    const primary2030: ContestRef = { date: '2030-06-25', kind: 'primary', party: 'republican' };
    const party = trackOf(primary2030, 'party_primary');
    expect([party.opensOn?.value, party.closesOn.value]).toEqual(['2030-01-02', '2030-01-08']);
    expect(party.closesOn.citation.quote).toContain('fifth business day');
  });

  it('the signature path rides on the party track', () => {
    const party = trackOf(PRIMARY_2026, 'party_primary');
    expect(party.signatures?.value).toEqual({ kind: 'percent_of_registered', percent: 3 });
    expect(party.signatures?.citation.citation).toBe('Utah Code 20A-9-408(8)(b)(vi)');
    // The deadline is set by each party's county convention (20A-9-408(12)): not computed.
    expect(party.petitionDue).toBeNull();
    const kinds = rules
      .filingTracks({ office: office(PIUTE_COUNTY_CLERK, 'one'), contest: PRIMARY_2026 })
      .map((t) => t.track);
    expect(kinds).toEqual(['party_primary']);
  });

  it('unaffiliated candidates file their own way', () => {
    const unaffiliated = trackOf(GENERAL_2026, 'independent');
    expect([
      unaffiliated.opensOn?.value,
      unaffiliated.closesOn.value,
      unaffiliated.petitionDue?.value,
    ]).toEqual(['2026-01-02', '2026-06-15', '2026-06-15']);
    expect(unaffiliated.closesOn.citation.citation).toBe('Utah Code 20A-9-502(5)(a)');
    // June 15, 2030 is a Saturday: 20A-1-104(4) extends the deadline to Monday the 17th.
    const general2030: ContestRef = { date: '2030-11-05', kind: 'general', party: null };
    const later = trackOf(general2030, 'independent');
    expect(later.closesOn.value).toBe('2030-06-17');
    expect(later.closesOn.citation.citation).toBe('Utah Code 20A-1-104(4)');
  });

  it('tracks the part does not compute are absent, never guessed', () => {
    const general2024: ContestRef = { date: '2024-11-05', kind: 'general', party: null };
    expect(
      rules
        .filingTracks({ office: office(PIUTE_COUNTY_CLERK, 'g24'), contest: general2024 })
        .map((t) => t.track),
    ).toEqual([]);
    const general2022: ContestRef = { date: '2022-11-08', kind: 'general', party: null };
    expect(
      rules
        .filingTracks({ office: office(PIUTE_COUNTY_CLERK, 'g22'), contest: general2022 })
        .map((t) => t.track),
    ).toEqual(['independent']);
    expect(trackOf(GENERAL_2026, 'write_in').closesOn.value).toBe('2026-08-28');
  });

  it('contests are the even-year primaries and general', () => {
    const clerk = office(PIUTE_COUNTY_CLERK, 'contests');
    expect(rules.contests({ office: clerk, year: 2027 })).toEqual([]);
    const contests = rules.contests({ office: clerk, year: 2026 });
    expect(contests.map((c) => [c.date, c.kind, c.party])).toEqual([
      ['2026-06-23', 'primary', 'constitution'],
      ['2026-06-23', 'primary', 'democratic'],
      ['2026-06-23', 'primary', 'forward'],
      ['2026-06-23', 'primary', 'green'],
      ['2026-06-23', 'primary', 'independent_american'],
      ['2026-06-23', 'primary', 'libertarian'],
      ['2026-06-23', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
    ]);
    expect(contests.at(-1)?.dateCitation.citation).toBe('Utah Code 20A-1-201(1)');
    expect(contests[0]?.dateCitation.citation).toBe('Utah Code 20A-1-201.5(1)');
    // An office whose years no source gives has none (D-923).
    for (const key of ['county-executive', 'county-legislative-body']) {
      expect(rules.contests({ office: office(PIUTE_COUNTY_CLERK, key, key), year: 2026 })).toEqual(
        [],
      );
    }
    expect(() => rules.contests({ office: clerk, year: 2021 })).toThrow(RangeError);
    const other = { ...clerk, schedule: 'ut_county_other' };
    expect(rules.contests({ office: other, year: 2026 })).toEqual([]);
  });

  it('the canvass is due 14 days after the election', () => {
    const clerk = office(PIUTE_COUNTY_CLERK, 'cert');
    // The 2026 manual: "July 7, 2026 Final Primary Election results are certified by the county
    // clerks" and "November 17, 2026 Final General Election results are certified".
    expect(rules.certificationDate({ office: clerk, contest: PRIMARY_2026 })?.value).toBe(
      '2026-07-07',
    );
    const general = rules.certificationDate({ office: clerk, contest: GENERAL_2026 });
    expect(general?.value).toBe('2026-11-17');
    expect(general?.citation.citation).toBe('Utah Code 20A-4-301(1)(b)');
    const before: ContestRef = { date: '2024-06-25', kind: 'primary', party: 'republican' };
    expect(rules.certificationDate({ office: clerk, contest: before })).toBeNull();
  });

  it('no computed 2028 date in a fixture', () => {
    for (const fixture of UT_COUNTIES_FIXTURES) {
      expect(JSON.stringify(fixture)).not.toMatch(/2028-/);
    }
  });
});
