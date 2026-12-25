// Pennsylvania's school and education part alone (D-951): its fixtures through the shared checker
// with the federal holiday list, and its own cases worked by hand from 25 P.S. §§ 2752, 2754, 2868,
// 2873, 2874, 2913 and 1 Pa.C.S. § 1908.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { PA_SCHOOLS_FIXTURES } from '../../__fixtures__/pa/schools/index.ts';
import { SCHOOL_DIRECTORS } from '../../__fixtures__/pa/schools/offices.ts';
import { federalHolidays, MONDAY, SUNDAY, TUESDAY, WEDNESDAY, weekdayOf } from '../../dates.ts';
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
import type { ContestRef, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  municipalPrimary,
  PA_SCHOOL_CROSS_FILE,
  PA_SCHOOL_MUNICIPAL,
  paSchoolsPart,
} from './schools.ts';

/**
 * The federal list, which `federalHolidays` gives from 2021. The never-roll walk of a rule whose
 * first case is in 2021 merges the calendar of the year before, so 2020 is given no holiday: a
 * holiday of 2020 is dated in 2020 and cannot be the date of a 2021 field it would decide.
 */
function federalFrom2021(year: number) {
  return { state: 'PA', year, holidays: year < 2021 ? [] : federalHolidays(year) };
}

const rules = partRulesForTest('PA', paSchoolsPart, federalFrom2021);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'pa.pa_school_cross_file.party_primary',
    trackSet: PA_SCHOOL_CROSS_FILE,
    track: 'party_primary',
    // The municipal primary is the third Tuesday of May (May 15 to 21); thirteen and ten whole
    // weeks before it are Tuesdays from February 13 to 20 and from March 6 to 12. No holiday of the
    // list falls on a Tuesday in those ranges (Washington's Birthday is a Monday).
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason:
        'Thirteen and ten whole weeks before the third Tuesday of May: Tuesdays from February 13 to 20 and from March 6 to 12, on which no holiday of the list falls.',
    },
  },
  {
    id: 'pa.pa_school_cross_file.independent',
    trackSet: PA_SCHOOL_CROSS_FILE,
    track: 'independent',
    // August 1, 2021 was a Sunday; the Department of State's 2021 calendar gives Monday, August 2.
    rolled: {
      caseId: 'pa-2021-municipal-schoolDirectors-independent',
      field: 'closesOn',
      unrolled: '2021-08-01',
      direction: 'next_business_day',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'PA',
  rules,
  fixtures: PA_SCHOOLS_FIXTURES,
  declaredRules,
  officialHosts: ['pa.gov'],
  partisanOfficeTypes: ['school-board'],
  partyPrimaryExempt: false,
};

const office = fixtureOffice('PA', SCHOOL_DIRECTORS, 'hand');

function tracksFor(contest: ContestRef): readonly TrackOut[] {
  return rules.filingTracks({ office, contest });
}

describe('PA school and education rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(async () => {
      expect([
        ...checkMatchesCalendar(suite),
        ...checkCitesStatute(suite),
        ...checkValidFrom(suite),
        ...checkThreeYearsAndRoll(suite),
        ...checkOfficialSource(suite),
        ...checkCyclesPresent(suite),
        ...checkPartyAndIndependent(suite),
        ...(await checkZoneProof(suite)),
      ]).toEqual([]);
    });
  });

  // That each id is named by an entry of data/templates/pa/schools.yaml is asserted in
  // pipeline/stages/pilots/pa.schools.test.ts, which reads the fragment.
  it('ids carry the family prefix', () => {
    expect(paSchoolsPart.schedules).toEqual([PA_SCHOOL_MUNICIPAL]);
    expect(paSchoolsPart.trackSets).toEqual([PA_SCHOOL_CROSS_FILE]);
    for (const id of [...paSchoolsPart.schedules, ...paSchoolsPart.trackSets]) {
      expect(id.startsWith('pa_school_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of PA_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = tracksFor(fixtureCase.contest).map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
  });

  it('cross-filing offices have a primary per party', () => {
    // 2027: the third Tuesday of May is 18 May; the Tuesday after the first Monday of November is
    // 2 November.
    const contests = rules.contests({ office, year: 2027 });
    expect(contests.map((c) => [c.date, c.kind, c.party, c.electsOutright])).toEqual([
      ['2027-05-18', 'primary', 'democratic', false],
      ['2027-05-18', 'primary', 'republican', false],
      ['2027-11-02', 'general', null, false],
    ]);
    expect(contests[0]?.dateCitation.citation).toBe('25 P.S. § 2754');
    expect(contests[2]?.dateCitation.citation).toBe('25 P.S. § 2752');
    for (const contest of contests.filter((c) => c.kind === 'primary')) {
      expect(tracksFor(contest).map((t) => t.track)).toEqual(['party_primary']);
    }
    // A party with no primary nominates by papers (25 P.S. § 2872.2): no petition track.
    expect(tracksFor({ date: '2027-05-18', kind: 'primary', party: 'libertarian' })).toEqual([]);
  });

  it('school directors are elected only in odd-numbered years', () => {
    for (const year of [2024, 2026, 2030]) {
      expect(rules.contests({ office, year }), String(year)).toEqual([]);
    }
    expect(tracksFor({ date: '2026-11-03', kind: 'general', party: null })).toEqual([]);
  });

  it('the 2027 petition window, worked by hand', () => {
    // 13 Tuesdays before 18 May 2027 is 16 February; 10 Tuesdays before is 9 March; fifteen days
    // after it, 24 March.
    expect(municipalPrimary(2027)).toBe('2027-05-18');
    const [petition] = tracksFor({ date: '2027-05-18', kind: 'primary', party: 'republican' });
    expect([
      petition?.track,
      petition?.opensOn?.value,
      petition?.petitionOpens?.value,
      petition?.closesOn.value,
      petition?.petitionDue?.value,
      petition?.withdrawalDeadline?.value,
    ]).toEqual([
      'party_primary',
      '2027-02-16',
      '2027-02-16',
      '2027-03-09',
      '2027-03-09',
      '2027-03-24',
    ]);
    expect(weekdayOf('2027-02-16')).toBe(TUESDAY);
    expect(weekdayOf('2027-03-09')).toBe(TUESDAY);
    expect(petition?.closesTime).toBeNull();
    expect(petition?.signatures?.value).toEqual({ kind: 'fixed', count: 10 });
    expect(petition?.signatures?.citation.citation).toBe('25 P.S. § 2872.1(35)');
    expect(petition?.signatures?.citation.quote).toBe(
      '(35) School director: Ten. (36) All other public and party offices: Ten.',
    );
    expect(petition?.fee?.value).toEqual({ kind: 'none' });
    expect(petition?.whereToFile?.value).toBe('the county board of elections');
  });

  it('the 2027 independent papers close in August', () => {
    // The tenth Wednesday before 18 May 2027 is 10 March. August 1, 2027 is a Sunday, so the last
    // day moves to Monday, August 2 (1 Pa.C.S. § 1908).
    const [papers] = tracksFor({ date: '2027-11-02', kind: 'general', party: null });
    expect(weekdayOf('2027-03-10')).toBe(WEDNESDAY);
    expect(weekdayOf('2027-08-01')).toBe(SUNDAY);
    expect(weekdayOf('2027-08-02')).toBe(MONDAY);
    expect([
      papers?.track,
      papers?.opensOn?.value,
      papers?.closesOn.value,
      papers?.withdrawalDeadline?.value,
    ]).toEqual(['independent', '2027-03-10', '2027-08-02', '2027-08-09']);
    expect(papers?.closesOn.citation.citation).toBe('1 Pa.C.S. § 1908');
    expect(papers?.withdrawalDeadline?.citation.citation).toBe('25 P.S. § 2938(b)');
    expect(papers?.fee?.value).toEqual({ kind: 'fixed', cents: 500 });
    expect(papers?.signatures).toBeNull();
    // A year whose August 1 is a business day keeps it, cited to the calendar's rule.
    const [kept] = tracksFor({ date: '2029-11-06', kind: 'general', party: null });
    expect(weekdayOf('2029-08-01')).toBe(WEDNESDAY);
    expect(kept?.closesOn.value).toBe('2029-08-01');
    expect(kept?.closesOn.citation.citation).toContain('25 P.S. §§ 2872.2, 2911');
    expect(kept?.withdrawalDeadline?.value).toBe('2029-08-08');
  });

  it('certification is not known', () => {
    expect(
      rules.certificationDate({
        office,
        contest: { date: '2025-11-04', kind: 'general', party: null },
      }),
    ).not.toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(paSchoolsPart.runPlanOfficeTypes).toEqual(['school-board']);
    for (const track of ['party_primary', 'independent'] as const) {
      const template = rules.runPlan('school-board', track, '2027-01-15');
      expect(template, track).not.toBeNull();
      if (template === null) {
        continue;
      }
      expect(() => {
        assertRunPlanTemplate(template, 'PA');
      }).not.toThrow();
      expect(template.steps.map((step) => step.id)).toEqual([
        'check_eligibility',
        'choose_ballot_line',
        'collect_signatures',
        'prepare_declaration',
        'pay_filing_fee',
        'file_paperwork',
        'confirm_on_ballot',
      ]);
    }
    expect(rules.runPlan('school-board', 'nonpartisan', '2027-01-15')).toBeNull();
    expect(rules.runPlan('school-board', null, '2027-01-15')).toBeNull();
    expect(rules.runPlan('city-council', 'party_primary', '2027-01-15')).toBeNull();
  });
});
