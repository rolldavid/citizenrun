// New Jersey's school and education part alone (D-951): its fixtures through the shared checker
// with the federal holiday list, and its own cases worked by hand from N.J.S.A. 19:60-1, 19:60-5
// and 19:60-7.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { NJ_SCHOOLS_FIXTURES } from '../../__fixtures__/nj/schools/index.ts';
import { BOARD_OF_EDUCATION } from '../../__fixtures__/nj/schools/offices.ts';
import { MONDAY, SATURDAY, TUESDAY, weekdayOf } from '../../dates.ts';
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
  annualSchoolElection,
  NJ_SCHOOL_ANNUAL,
  NJ_SCHOOL_NOVEMBER,
  NJ_SCHOOL_NOVEMBER_PETITION,
  NJ_SCHOOL_PETITION,
  njSchoolsPart,
  novemberSchoolElection,
  novemberSchoolPetitionDue,
} from './schools.ts';

const rules = partRulesForTest('NJ', njSchoolsPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'nj.nj_school_petition.nonpartisan',
    trackSet: NJ_SCHOOL_PETITION,
    track: 'nonpartisan',
    // The annual school election is the third Tuesday in April (April 15 to 21); the 50th day
    // before it is a Monday from February 24 to March 2 (February 25 to March 1 in a leap year).
    // No holiday of the list falls on a Monday in that range (Washington's Birthday is the third
    // Monday of February, February 15 to 21).
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        'Fifty days before the third Tuesday in April: a Monday from February 24 to March 2, on which no holiday of the list falls.',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'NJ',
  rules,
  fixtures: NJ_SCHOOLS_FIXTURES,
  declaredRules,
  officialHosts: ['nj.gov', 'dspace.njstatelib.org'],
  // School elections are nonpartisan (19:60-1(b)): no office type of this family is partisan.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

const office = fixtureOffice('NJ', BOARD_OF_EDUCATION, 'hand');

function tracksFor(contest: ContestRef): readonly TrackOut[] {
  return rules.filingTracks({ office, contest });
}

describe('NJ school and education rules', () => {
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

  // That each id is named by an entry of data/templates/nj/schools.yaml is asserted in
  // pipeline/stages/pilots/nj.schools.test.ts, which reads the fragment.
  it('ids carry the family prefix', () => {
    expect(njSchoolsPart.schedules).toEqual([NJ_SCHOOL_ANNUAL, NJ_SCHOOL_NOVEMBER]);
    expect(njSchoolsPart.trackSets).toEqual([NJ_SCHOOL_PETITION, NJ_SCHOOL_NOVEMBER_PETITION]);
    for (const id of [...njSchoolsPart.schedules, ...njSchoolsPart.trackSets]) {
      expect(id.startsWith('nj_school_'), id).toBe(true);
    }
  });

  it('November school boards vote in November with petition due 4 p.m. on the last Monday in July', () => {
    expect(novemberSchoolElection(2027)).toBe('2027-11-02');
    expect(novemberSchoolPetitionDue(2027)).toBe('2027-07-26');
    const novOffice = {
      ...fixtureOffice('NJ', BOARD_OF_EDUCATION, 'nj-nov-school-2027'),
      schedule: NJ_SCHOOL_NOVEMBER,
      trackSet: NJ_SCHOOL_NOVEMBER_PETITION,
    };
    const contests = rules.contests({ office: novOffice, year: 2027 });
    expect(contests.map((c) => [c.date, c.kind])).toEqual([['2027-11-02', 'general']]);
    const contest = contests[0];
    expect(contest).toBeDefined();
    if (!contest) return;
    const [track] = rules.filingTracks({ office: novOffice, contest });
    expect(track?.closesOn.value).toBe('2027-07-26');
    expect(track?.closesTime?.value).toBe('16:00');
    expect(track?.whereToFile?.value).toBe('the county clerk');
    expect(track?.signatures?.value).toEqual({ kind: 'fixed', count: 25 });
  });

  it('one track of each kind', () => {
    for (const fixture of NJ_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = tracksFor(fixtureCase.contest).map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
  });

  it('the annual school election is the third Tuesday in April of every year', () => {
    // 2030: April 1 is a Monday, so the third Tuesday is April 16. 2031: April 1 is a Tuesday, so
    // the third Tuesday is April 15.
    for (const [year, date] of [
      [2030, '2030-04-16'],
      [2031, '2031-04-15'],
    ] as const) {
      const contests = rules.contests({ office, year });
      expect(contests.map((c) => [c.date, c.kind, c.party, c.electsOutright])).toEqual([
        [date, 'general', null, false],
      ]);
      expect(contests[0]?.dateCitation.citation).toBe('N.J.S.A. 19:60-1(a)');
      expect(weekdayOf(date)).toBe(TUESDAY);
      expect(annualSchoolElection(year)).toBe(date);
    }
    // Before the fixtured years no contest is given: the 2023 election was moved to April 25.
    expect(rules.contests({ office, year: 2023 })).toEqual([]);
  });

  it('the 2030 petition, worked by hand', () => {
    // 50 days before Tuesday, April 16, 2030 is Monday, February 25; the day before the 44th day
    // before it (Sunday, March 3) is Saturday, March 2.
    const [petition, ...rest] = tracksFor({ date: '2030-04-16', kind: 'general', party: null });
    expect(rest).toEqual([]);
    expect(weekdayOf('2030-02-25')).toBe(MONDAY);
    expect(weekdayOf('2030-03-02')).toBe(SATURDAY);
    expect([
      petition?.track,
      petition?.opensOn?.value ?? null,
      petition?.petitionOpens,
      petition?.closesOn.value,
      petition?.petitionDue?.value,
      petition?.closesTime?.value,
      petition?.withdrawalDeadline?.value,
    ]).toEqual(['nonpartisan', null, null, '2030-02-25', '2030-02-25', '16:00', '2030-03-02']);
    expect(petition?.opensOn).toMatchObject({ kind: 'not_set_by_law', value: null });
    expect(petition?.closesTime?.citation.quote).toContain('four p.m.');
    expect(petition?.whereToFile?.value).toBe('the secretary of the board of education');
    expect(petition?.fee?.value).toEqual({ kind: 'none' });
  });

  it('petition signatures are fixed counts, raised to 25 from 2025', () => {
    const before = tracksFor({ date: '2024-04-16', kind: 'general', party: null })[0];
    const after = tracksFor({ date: '2025-04-15', kind: 'general', party: null })[0];
    expect(before?.signatures?.value).toEqual({ kind: 'fixed', count: 10 });
    expect(before?.signatures?.citation.citation).toContain('P.L.2023, c.124');
    expect(before?.signatures?.citation.validTo).toBe('2024-12-31');
    expect(after?.signatures?.value).toEqual({ kind: 'fixed', count: 25 });
    expect(after?.signatures?.citation.citation).toContain('P.L.2025, c.20');
    expect(after?.signatures?.citation.validFrom).toBe('2025-01-01');
  });

  it('no write-in track without a filing rule', () => {
    for (const fixture of NJ_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        expect(tracksFor(fixtureCase.contest).map((t) => t.track)).toEqual(['nonpartisan']);
      }
    }
  });

  it('no closing hour without a source', () => {
    const [petition] = tracksFor({ date: '2026-04-21', kind: 'general', party: null });
    expect(petition?.closesTime?.value).toBe('16:00');
    expect(petition?.closesTime?.citation.citation).toBe('N.J.S.A. 19:60-7');
  });

  it('a contest that is not the annual election takes no filing', () => {
    // A primary, a November general (a district's local move, D-330) and a runoff.
    for (const contest of [
      { date: '2026-06-02', kind: 'primary', party: 'democratic' },
      { date: '2026-11-03', kind: 'general', party: null },
      { date: '2026-05-05', kind: 'general_runoff', party: null },
    ] as const) {
      expect(tracksFor(contest), contest.date).toEqual([]);
    }
  });

  it('certification is not known', () => {
    expect(
      rules.certificationDate({
        office,
        contest: { date: '2026-04-21', kind: 'general', party: null },
      }),
    ).not.toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(njSchoolsPart.runPlanOfficeTypes).toEqual(['school-board']);
    const template = rules.runPlan('school-board', 'nonpartisan', '2026-12-08');
    expect(template).not.toBeNull();
    if (template !== null) {
      expect(() => {
        assertRunPlanTemplate(template, 'NJ');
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
    expect(rules.runPlan('school-board', 'party_primary', '2026-12-08')).toBeNull();
    expect(rules.runPlan('school-board', null, '2026-12-08')).toBeNull();
    expect(rules.runPlan('city-council', 'nonpartisan', '2026-12-08')).toBeNull();
  });
});
