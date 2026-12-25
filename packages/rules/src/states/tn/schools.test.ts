// Tennessee's school and education part alone (D-951): its fixtures through the shared checker with
// the federal holiday list, and its own cases worked by hand from Tenn. Code Ann. 2-5-101(a)(3),
// 2-5-102(b)(5) and 2-5-204(b)(1) and Tenn. Const. art. VII, sec. 5.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { TN_SCHOOLS_FIXTURES } from '../../__fixtures__/tn/schools/index.ts';
import { HAMILTON_BOARD, SHELBY_BOARD } from '../../__fixtures__/tn/schools/offices.ts';
import { FRIDAY, THURSDAY, TUESDAY, weekdayOf } from '../../dates.ts';
import {
  checkCitesStatute,
  checkMatchesCalendar,
  checkOfficialSource,
  checkThreeYearsAndRoll,
  checkValidFrom,
  checkZoneProof,
  fixtureOffice,
} from '../../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { TN_SCHOOL_BOARD, TN_SCHOOL_NONPARTISAN, tnSchoolsPart } from './schools.ts';

const rules = partRulesForTest('TN', tnSchoolsPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'tn.tn_school_nonpartisan.nonpartisan',
    trackSet: TN_SCHOOL_NONPARTISAN,
    track: 'nonpartisan',
    // 60 days before Thursday 4 April 2024 is Sunday 4 February 2024; the Shelby County Election
    // Commission issued petitions from Monday 5 February.
    rolled: {
      caseId: 'tn-2024-august-shelbyBoardOfEducation',
      field: 'opensOn',
      unrolled: '2024-02-04',
      direction: 'next_business_day',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'TN',
  rules,
  fixtures: TN_SCHOOLS_FIXTURES,
  declaredRules,
  officialHosts: [
    'electionsshelbytn.gov',
    'elect.hamiltontn.gov',
    'capitol.tn.gov',
    'criminalcourt.knoxcounty.org',
  ],
  // A school board is nonpartisan unless a county party chooses a primary, a local exception.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function tracksFor(contest: ContestRef, office = HAMILTON_BOARD): readonly TrackOut[] {
  return rules.filingTracks({ office: fixtureOffice('TN', office, 'hand'), contest });
}

describe('TN school and education rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(async () => {
      expect([
        ...checkMatchesCalendar(suite),
        ...checkCitesStatute(suite),
        ...checkValidFrom(suite),
        ...checkThreeYearsAndRoll(suite),
        ...checkOfficialSource(suite),
        ...(await checkZoneProof(suite)),
      ]).toEqual([]);
    });
  });

  // That each id is named by an entry of data/templates/tn/schools.yaml is asserted in
  // pipeline/stages/pilots/tn.schools.test.ts, which reads the fragment.
  it('ids carry the family prefix', () => {
    expect(tnSchoolsPart.schedules).toEqual([TN_SCHOOL_BOARD]);
    expect(tnSchoolsPart.trackSets).toEqual([TN_SCHOOL_NONPARTISAN]);
    for (const id of tnSchoolsPart.schedules) {
      expect(id.startsWith('tn_school_'), id).toBe(true);
    }
    for (const id of tnSchoolsPart.trackSets) {
      expect(id.startsWith('tn_school_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of TN_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = tracksFor(fixtureCase.contest, fixtureCase.office).map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
  });

  it('school boards are nonpartisan by default', () => {
    const office = fixtureOffice('TN', SHELBY_BOARD, 'hand');
    const contests = rules.contests({ office, year: 2026 });
    // Divisions 1 to 9 of the board are on the county general of 6 August 2026, the first Thursday
    // in August (Tenn. Const. art. VII, sec. 5).
    expect(contests.map((c) => [c.date, c.kind, c.party, c.electsOutright])).toEqual([
      ['2026-08-06', 'general', null, false],
    ]);
    expect(contests[0]?.dateCitation.citation).toBe('Tenn. Const. art. VII, sec. 5');
    const [contest] = contests;
    if (contest === undefined) {
      return;
    }
    expect(rules.filingTracks({ office, contest }).map((t) => t.track)).toEqual(['nonpartisan']);
    // No primary of this part nominates a school board candidate.
    expect(
      rules.filingTracks({
        office,
        contest: { date: '2026-05-05', kind: 'primary', party: 'republican' },
      }),
    ).toEqual([]);
  });

  it('no election year is guessed', () => {
    // A board with no cited cycle, and the Shelby board outside its cited year, get no contest (D-923).
    for (const year of [2022, 2024, 2026, 2030]) {
      expect(rules.contests({ office: fixtureOffice('TN', HAMILTON_BOARD, 'h'), year })).toEqual(
        [],
      );
    }
    for (const year of [2024, 2030]) {
      expect(rules.contests({ office: fixtureOffice('TN', SHELBY_BOARD, 's'), year })).toEqual([]);
    }
  });

  it('the August qualifying deadline', () => {
    const [nonpartisan] = tracksFor({ date: '2026-08-06', kind: 'general', party: null });
    expect(nonpartisan?.closesOn.value).toBe('2026-03-10');
    expect(weekdayOf('2026-03-10')).toBe(TUESDAY);
    expect(nonpartisan?.closesTime?.value).toBe('12:00');
    expect(nonpartisan?.closesOn.citation.citation).toBe('Tenn. Code Ann. 2-5-101(a)(3)');
    expect(nonpartisan?.closesOn.citation.quote).toContain('on the second Tuesday in March');
    expect(nonpartisan?.signatures?.value).toEqual({ kind: 'fixed', count: 25 });
    expect(nonpartisan?.fee?.value).toEqual({ kind: 'none' });
    expect(nonpartisan?.withdrawalDeadline?.value).toBe('2026-03-17');
    expect(nonpartisan?.petitionOpens?.value).toBe('2026-01-09');
    expect(nonpartisan?.petitionDue?.value).toBe('2026-03-10');
    expect(nonpartisan?.petitionDue?.citation.citation).toBe('Tenn. Code Ann. 2-5-101(a)(1)');
    expect(nonpartisan?.whereToFile?.value).toBe('the county election commission');
    expect(nonpartisan?.whereToFile?.citation.citation).toBe('Tenn. Code Ann. 2-5-104(a)');
  });

  it('the qualifying deadline moved with P.A. 2024 ch. 822', () => {
    const [before] = tracksFor({ date: '2024-08-01', kind: 'general', party: null });
    expect(before?.closesOn.value).toBe('2024-04-04');
    expect(weekdayOf('2024-04-04')).toBe(THURSDAY);
    expect(before?.closesOn.citation.validTo).toBe('2024-11-05');
    expect(before?.closesOn.citation.quote).toContain('on the first Thursday in April');
  });

  it('the 2030 window, worked by hand', () => {
    // 1 August 2030 is the first Thursday in August. The second Tuesday in March 2030 is 12 March;
    // 60 days before it is Friday 11 January 2030, a business day; seven days after it, 19 March.
    expect(weekdayOf('2030-08-01')).toBe(THURSDAY);
    expect(weekdayOf('2030-01-11')).toBe(FRIDAY);
    const [nonpartisan] = tracksFor({ date: '2030-08-01', kind: 'general', party: null });
    expect([
      nonpartisan?.opensOn?.value,
      nonpartisan?.closesOn.value,
      nonpartisan?.withdrawalDeadline?.value,
    ]).toEqual(['2030-01-11', '2030-03-12', '2030-03-19']);
  });

  it('certification is not known', () => {
    const office = fixtureOffice('TN', SHELBY_BOARD, 'c');
    expect(
      rules.certificationDate({
        office,
        contest: { date: '2026-08-06', kind: 'general', party: null },
      }),
    ).not.toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(tnSchoolsPart.runPlanOfficeTypes).toEqual(['school-board']);
    for (const on of ['2024-03-01', '2026-01-15']) {
      const template = rules.runPlan('school-board', 'nonpartisan', on);
      expect(template, on).not.toBeNull();
      if (template === null) {
        continue;
      }
      expect(() => {
        assertRunPlanTemplate(template, 'TN');
      }).not.toThrow();
      const signatures = template.steps.find((step) => step.id === 'collect_signatures');
      // The nominating petition is the qualifying paper: due on the qualifying deadline.
      expect(signatures?.anchor).toBe('closes_on');
      expect(signatures?.note?.ruleCitation).toBe('Tenn. Code Ann. 2-5-101(a)(3)');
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
    expect(
      rules
        .runPlan('school-board', 'nonpartisan', '2026-01-15')
        ?.steps.find((step) => step.id === 'collect_signatures')?.note?.quote,
    ).toContain('second Tuesday in March');
    // No other track has a template of this part.
    expect(rules.runPlan('school-board', 'party_primary', '2026-01-15')).toBeNull();
    expect(rules.runPlan('school-board', null, '2026-01-15')).toBeNull();
  });
});
