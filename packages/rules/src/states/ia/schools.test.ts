// Iowa's school and education part alone (D-951): its fixtures through the shared checker with the
// federal holiday list, and its own cases worked by hand from Iowa Code 277.1, 277.4, 260C.15,
// 44.9 and 4.1(34).
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  IA_SCHOOLS_FIXTURES,
  IA_SCHOOLS_STATE_TEST_CASES,
} from '../../__fixtures__/ia/schools/index.ts';
import { COLLEGE_BOARD, SCHOOL_BOARD } from '../../__fixtures__/ia/schools/offices.ts';
import { MONDAY, THURSDAY, TUESDAY, daysBefore, weekdayOf } from '../../dates.ts';
import {
  checkCitesStatute,
  checkCyclesPresent,
  checkMatchesCalendar,
  checkOfficialSource,
  checkThreeYearsAndRoll,
  checkValidFrom,
  checkZoneProof,
  fixtureOffice,
} from '../../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, RulesFixture, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  IA_SCHOOL_COLLEGE,
  IA_SCHOOL_NONPARTISAN,
  IA_SCHOOL_REGULAR,
  iaSchoolsPart,
} from './schools.ts';

/** The part alone with the federal list: a family other than the statewide one gives no holidays. */
const rules = partRulesForTest('IA', iaSchoolsPart);

const NEVER =
  'The papers are filed from the 71st to the 47th day before the regular school election, a Tuesday from 2 to 8 November: the window opens on a Monday from 23 to 29 August and closes on a Thursday from 16 to 22 September, days no holiday of Iowa Code 4.1(34) or 1C.1 reaches (Labor Day falls from 1 to 7 September) and never a weekend';

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ia.ia_school_nonpartisan.nonpartisan',
    trackSet: IA_SCHOOL_NONPARTISAN,
    track: 'nonpartisan',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: NEVER },
  },
  {
    id: 'ia.ia_school_college.nonpartisan',
    trackSet: IA_SCHOOL_COLLEGE,
    track: 'nonpartisan',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: NEVER },
  },
];

const STATE_ONLY: ReadonlySet<string> = new Set(IA_SCHOOLS_STATE_TEST_CASES);
/** The fixtures less the cases the state test runs with Iowa's holidays (README "Rules parts" item 4). */
const familyFixtures: readonly RulesFixture[] = IA_SCHOOLS_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

const suite: StateSuiteInput = {
  state: 'IA',
  rules,
  fixtures: familyFixtures,
  declaredRules,
  officialHosts: [
    'jaspercountyelections.iowa.gov',
    'poweshiekcounty.iowa.gov',
    'storycountyiowa.gov',
    'legis.iowa.gov',
  ],
  // School and merged area directors are nonpartisan candidates (49.104(1)(e)).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function tracks(
  office: typeof SCHOOL_BOARD,
  contest: ContestRef,
  caseId = 'hand',
): readonly TrackOut[] {
  return rules.filingTracks({ office: fixtureOffice('IA', office, caseId), contest });
}

function general(date: string): ContestRef {
  return { date, kind: 'general', party: null };
}

describe('IA school and education rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    expect(IA_SCHOOLS_STATE_TEST_CASES).toEqual(['ia-2021-school-board-jasper']);
    await eachZone(async () => {
      expect([
        ...checkMatchesCalendar(suite),
        ...checkCitesStatute(suite),
        ...checkValidFrom(suite),
        ...checkThreeYearsAndRoll(suite),
        ...checkOfficialSource(suite),
        ...checkCyclesPresent(suite),
        ...(await checkZoneProof(suite)),
      ]).toEqual([]);
    });
  });

  it('ids carry the family prefix', () => {
    // That the fragment names each of them is the expansion test's case.
    expect(iaSchoolsPart.schedules).toEqual([IA_SCHOOL_REGULAR]);
    expect(iaSchoolsPart.trackSets).toEqual([IA_SCHOOL_NONPARTISAN, IA_SCHOOL_COLLEGE]);
    for (const id of [...iaSchoolsPart.schedules, ...iaSchoolsPart.trackSets]) {
      expect(id.startsWith('ia_school_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of IA_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = tracks(fixtureCase.office, fixtureCase.contest, fixtureCase.id).map(
          (t) => t.track,
        );
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
        expect(kinds, fixtureCase.id).toEqual(['nonpartisan']);
      }
    }
    // A special election on a public measure takes no nomination papers under these sections.
    expect(tracks(SCHOOL_BOARD, { date: '2025-09-09', kind: 'special', party: null })).toEqual([]);
  });

  it('city and school offices share the odd-year election', () => {
    const board = fixtureOffice('IA', SCHOOL_BOARD, 'hand');
    const college = fixtureOffice('IA', COLLEGE_BOARD, 'hand');
    for (const office of [board, college]) {
      expect(
        rules
          .contests({ office, year: 2025 })
          .map((c) => [c.date, c.kind, c.party, c.electsOutright]),
      ).toEqual([['2025-11-04', 'general', null, false]]);
      expect(rules.contests({ office, year: 2026 })).toEqual([]);
      expect(rules.contests({ office, year: 2028 })).toEqual([]);
    }
    const [contest] = rules.contests({ office: board, year: 2029 });
    expect(contest?.date).toBe('2029-11-06');
    expect(contest?.dateCitation.citation).toBe('Iowa Code § 277.1');
    expect(() => rules.contests({ office: board, year: 2019 })).toThrow(RangeError);
  });

  it('the windows count back from the election', () => {
    // 71 days before the Tuesday election is a Monday, 47 days before a Thursday; the 5 p.m. hour
    // is the statute's (277.4(1), 260C.15(3)).
    for (const election of ['2021-11-02', '2023-11-07', '2025-11-04', '2027-11-02', '2029-11-06']) {
      for (const office of [SCHOOL_BOARD, COLLEGE_BOARD]) {
        const [track] = tracks(office, general(election));
        expect(weekdayOf(election)).toBe(TUESDAY);
        expect(track?.opensOn?.value).toBe(daysBefore(election, 71));
        expect(track?.closesOn.value).toBe(daysBefore(election, 47));
        expect(track?.petitionDue).toEqual(election >= '2027-01-01' ? track?.closesOn : null);
        expect(track?.petitionOpens).toBeNull();
        expect(weekdayOf(track?.opensOn?.value ?? ''), election).toBe(MONDAY);
        expect(weekdayOf(track?.closesOn.value ?? ''), election).toBe(THURSDAY);
        expect(track?.closesTime?.value).toBe('17:00');
      }
    }
  });

  it('school and college directors filed with their own board secretary in 2025', () => {
    const [school] = tracks(SCHOOL_BOARD, general('2025-11-04'));
    const [college] = tracks(COLLEGE_BOARD, general('2025-11-04'));
    expect(school?.whereToFile?.value).toBe('the secretary of the school board');
    expect(school?.whereToFile?.citation.citation).toBe('Iowa Code § 277.4(1)');
    expect(college?.whereToFile?.value).toBe('the secretary of the board');
    expect(college?.whereToFile?.citation.citation).toBe('Iowa Code § 260C.15(3)');
    expect(school?.signatures?.value).toEqual({ kind: 'range', min: 10, max: 50 });
    expect(college?.signatures?.value).toEqual({ kind: 'fixed', count: 50 });
    // The current no-fee guidance is not applied to historical contests.
    expect(school?.fee).toBeNull();
    expect(college?.fee).toBeNull();
    expect(school?.alternatives).toEqual([]);
  });

  it('moves school filings and withdrawals to the commissioner without moving college filings', () => {
    const [prior] = tracks(SCHOOL_BOARD, general('2025-11-04'));
    expect(prior?.whereToFile?.citation.validTo).toBe('2026-06-30');
    expect(prior?.withdrawalDeadline?.citation.validTo).toBe('2026-06-30');
    const [school] = tracks(SCHOOL_BOARD, general('2027-11-02'));
    expect(school?.whereToFile?.value).toBe('the county commissioner of elections');
    expect(school?.whereToFile?.citation.quote).toContain(
      'filed with the county commissioner of elections',
    );
    expect(school?.whereToFile?.citation.validFrom).toBe('2026-07-01');
    expect(school?.closesOn.citation).toEqual(school?.whereToFile?.citation);
    expect(school?.opensOn?.value).toBe('2027-08-23');
    expect(school?.closesOn.value).toBe('2027-09-16');
    expect(school?.withdrawalDeadline?.value).toBe('2027-09-21');
    expect(school?.withdrawalDeadline?.citation.quote).toContain('appropriate commissioner');
    const [college] = tracks(COLLEGE_BOARD, general('2027-11-02'));
    expect(college?.whereToFile?.value).toBe('the secretary of the board');
    expect(college?.closesOn.citation.sourceUrl).toBe(
      'https://www.legis.iowa.gov/docs/code/260C.15.pdf',
    );
    expect(college?.withdrawalDeadline).toBeNull();
    const recipient = (type: string, on: string) =>
      rules.runPlan(type, 'nonpartisan', on)?.steps.find((s) => s.id === 'file_paperwork')?.note;
    expect(recipient('school-board', '2026-06-30')).toBeNull();
    expect(recipient('school-board', '2026-07-01')?.quote).toContain('greatest taxable base');
    expect(recipient('community-college-board', '2027-01-01')).toBeNull();
  });

  it('keeps the nomination petition when the current fee is zero', () => {
    for (const office of [SCHOOL_BOARD, COLLEGE_BOARD]) {
      const [track] = tracks(office, general('2027-11-02'));
      expect(track?.fee?.value).toEqual({ kind: 'none' });
      expect(track?.signatures).not.toBeNull();
      expect(track?.alternatives).toEqual([]);
    }
  });

  it('the withdrawal deadline from 1 July 2024', () => {
    // 4 November 2025 less 42 days is Tuesday 23 September (44.9(3)); before 2024 Acts ch 1146
    // no date is given, and 260C.15 has no withdrawal rule.
    const [after] = tracks(SCHOOL_BOARD, general('2025-11-04'));
    expect(after?.withdrawalDeadline?.value).toBe('2025-09-23');
    expect(after?.withdrawalDeadline?.citation.validFrom).toBe('2024-07-01');
    const [before] = tracks(SCHOOL_BOARD, general('2023-11-07'));
    expect(before?.withdrawalDeadline).toBeNull();
    const [college] = tracks(COLLEGE_BOARD, general('2025-11-04'));
    expect(college?.withdrawalDeadline).toBeNull();
  });

  it('no write-in track without a filing rule', () => {
    for (const office of [SCHOOL_BOARD, COLLEGE_BOARD]) {
      const kinds = tracks(office, general('2025-11-04')).map((t) => t.track);
      expect(kinds).not.toContain('write_in');
      expect(kinds).not.toContain('party_primary');
      expect(kinds).not.toContain('independent');
    }
  });

  it('no closing hour without a source', () => {
    for (const fixture of IA_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        for (const track of tracks(fixtureCase.office, fixtureCase.contest, fixtureCase.id)) {
          expect(track.closesTime?.citation.quote, fixtureCase.id).toContain('5:00 p.m.');
        }
      }
    }
  });

  it('school certification follows the second Tuesday canvass rule from 1 July 2025', () => {
    const cert = rules.certificationDate({
      office: fixtureOffice('IA', SCHOOL_BOARD, 'hand'),
      contest: general('2025-11-04'),
    });
    expect(cert?.value).toBe('2025-11-18');
    expect(cert?.citation.citation).toContain('50.24');
    expect(
      rules.certificationDate({
        office: fixtureOffice('IA', SCHOOL_BOARD, 'hand'),
        contest: general('2023-11-07'),
      }),
    ).toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(iaSchoolsPart.runPlanOfficeTypes).toEqual(['school-board', 'community-college-board']);
    for (const officeType of iaSchoolsPart.runPlanOfficeTypes) {
      const template = rules.runPlan(officeType, 'nonpartisan', '2025-08-25');
      expect(template, officeType).not.toBeNull();
      if (template !== null) {
        expect(() => {
          assertRunPlanTemplate(template, 'IA');
        }).not.toThrow();
        expect(template.steps.map((s) => [s.id, s.when, s.anchor])).toEqual([
          ['check_eligibility', 'always', null],
          ['choose_ballot_line', 'partisan', null],
          ['collect_signatures', 'signatures', 'closes_on'],
          ['prepare_declaration', 'always', 'closes_on'],
          ['pay_filing_fee', 'fee', 'closes_on'],
          ['file_paperwork', 'always', 'closes_on'],
          ['confirm_on_ballot', 'always', null],
        ]);
        // The petition goes in with the affidavit: the anchor's note quotes the rule.
        expect(template.steps[2]?.note?.quote).toContain('affidavit');
      }
    }
    expect(rules.runPlan('school-board', 'party_primary', '2025-08-25')).toBeNull();
    expect(rules.runPlan('school-board', 'write_in', '2025-08-25')).toBeNull();
    expect(rules.runPlan('state-house', 'nonpartisan', '2025-08-25')).toBeNull();
    expect(rules.runPlan('school-board', 'nonpartisan', '2020-08-25')).toBeNull();
  });

  it('no computed date in a fixture', () => {
    // Every fixture date is printed in its document; 2029 and later are never fixtures (D-380).
    for (const fixture of IA_SCHOOLS_FIXTURES) {
      expect(/20(2[89]|[3-9]\d)-/.test(JSON.stringify(fixture)), fixture.source.url).toBe(false);
    }
  });
});
