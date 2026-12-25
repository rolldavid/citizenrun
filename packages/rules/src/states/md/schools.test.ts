// Maryland's school and education part alone (D-951): its fixtures through the shared checker with
// the federal holiday list, and its own cases worked by hand from Md. Code, Elec. Law §§ 1-301, 5-302,
// 5-303, 5-401, 5-502, 8-201, 8-301, 8-802, 8-804 and 10-301.1, Chapter 152 of the Acts of 2023, and
// the State Board of Elections' calendars.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { MD_SCHOOLS_FIXTURES } from '../../__fixtures__/md/schools/index.ts';
import { MONTGOMERY_BOARD } from '../../__fixtures__/md/schools/offices.ts';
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
import type { ContestRef, OfficeRef, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { KEYED_CYCLES, MD_SCHOOL_BOARD, MD_SCHOOL_NONPARTISAN, mdSchoolsPart } from './schools.ts';

const rules = partRulesForTest('MD', mdSchoolsPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'md.md_school_nonpartisan.nonpartisan',
    trackSet: MD_SCHOOL_NONPARTISAN,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'Md. Code, Elec. Law 5-303(a)(1) closes the certificate of candidacy on the last Tuesday in February of a gubernatorial year (22 to 29 February), and 5-303(a)(2) on the 95th day before a presidential primary held on the fourth Tuesday in April under 8-201(a)(2)(ii) (22 to 28 April), always a Friday from 17 to 23 January. No holiday of the federal list or of State Personnel and Pensions Article 9-201 falls on a Tuesday from 22 to 29 February or on a Friday from 17 to 23 January (Washington’s Birthday and Martin Luther King’s Birthday are Mondays, New Year’s Day is 1 January). The one-time dates of 2022 (Friday 15 April, the Court of Appeals) and 2024 (Friday 9 February, 95 days before the 14 May primary of Chapter 152 of 2023) were business days.',
    },
  },
  {
    id: 'md.md_school_nonpartisan.write_in',
    trackSet: MD_SCHOOL_NONPARTISAN,
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'Md. Code, Elec. Law 5-303(c)(2) closes the write-in certificate on the 7th day before early voting begins, and early voting begins the second Thursday before the election (10-301.1(c)(1)), so 19 days before a general election on the Tuesday after the first Monday in November: always a Thursday from 14 to 20 October, on which no holiday of the federal list or of State Personnel and Pensions Article 9-201 falls (Columbus Day is a Monday).',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'MD',
  rules,
  fixtures: MD_SCHOOLS_FIXTURES,
  declaredRules,
  officialHosts: ['elections.maryland.gov', 'mgaleg.maryland.gov'],
  // Members of boards of education are elected on a nonpartisan basis (Elec. Law 8-802(a)(1)(i)).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

const BOARD = fixtureOffice('MD', MONTGOMERY_BOARD, 'hand');

function office(templateKey: string): OfficeRef {
  return { ...BOARD, templateKey };
}

function tracksFor(contest: ContestRef): readonly TrackOut[] {
  return rules.filingTracks({ office: BOARD, contest });
}

describe('MD school and education rules', () => {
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

  // That each id is named by an entry of data/templates/md/schools.yaml is asserted in
  // pipeline/stages/pilots/md.schools.test.ts, which reads the fragment.
  it('ids carry the family prefix', () => {
    expect(mdSchoolsPart.schedules).toEqual([MD_SCHOOL_BOARD]);
    expect(mdSchoolsPart.trackSets).toEqual([MD_SCHOOL_NONPARTISAN]);
    for (const id of [...mdSchoolsPart.schedules, ...mdSchoolsPart.trackSets]) {
      expect(id.startsWith('md_school_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of MD_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = tracksFor(fixtureCase.contest).map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
        expect(kinds, fixtureCase.id).toEqual(
          fixtureCase.contest.kind === 'primary' ? ['nonpartisan'] : ['write_in'],
        );
      }
    }
  });

  it('school boards are nonpartisan', () => {
    // Elec. Law 8-802: any registered voter may vote in the board's primary, and candidates file,
    // appear and are elected without party. One nonpartisan track (the certificate of candidacy,
    // for the primary that nominates) and one write-in track (for the general) in the year.
    const contests = rules.contests({ office: BOARD, year: 2026 });
    expect(contests.map((c) => [c.date, c.kind, c.party, c.electsOutright])).toEqual([
      ['2026-06-23', 'primary', null, false],
      ['2026-11-03', 'general', null, false],
    ]);
    const kinds = contests.flatMap((c) => tracksFor(c).map((t) => t.track));
    expect(kinds).toEqual(['nonpartisan', 'write_in']);
    expect(tracksFor({ date: '2026-06-23', kind: 'primary', party: 'democratic' })).toEqual([]);
  });

  it('one-time dates come from their versions', () => {
    // 2022: the Court of Appeals moved the primary to 19 July; 2024: Chapter 152 of the Acts of 2023
    // moved it to the second Tuesday in May (14 May); 2026: § 8-201(a)(2)(i), the fourth Tuesday in
    // June (23 June), equal to the 2026 fixture.
    const [p2022] = rules.contests({ office: BOARD, year: 2022 });
    expect(p2022?.date).toBe('2022-07-19');
    expect(p2022?.dateCitation.citation).toContain('Court of Appeals');
    const [p2024] = rules.contests({ office: BOARD, year: 2024 });
    expect(p2024?.date).toBe('2024-05-14');
    expect(p2024?.dateCitation.citation).toContain('Chapter 152 of the Acts of 2023');
    const [p2026] = rules.contests({ office: BOARD, year: 2026 });
    expect(p2026?.date).toBe('2026-06-23');
    expect(p2026?.dateCitation.citation).toBe('Md. Code, Elec. Law § 8-201(a)(2)(i)');
  });

  it('the 2026 certificate of candidacy deadline', () => {
    const [nonpartisan] = tracksFor({ date: '2026-06-23', kind: 'primary', party: null });
    expect(nonpartisan?.closesOn.value).toBe('2026-02-24');
    expect(weekdayOf('2026-02-24')).toBe(TUESDAY);
    expect(nonpartisan?.closesTime?.value).toBe('21:00');
    expect(nonpartisan?.closesTime?.citation.quote).toContain('not later than 9 p.m.');
    expect(nonpartisan?.fee?.value).toEqual({ kind: 'fixed', cents: 2500 });
    expect(nonpartisan?.whereToFile?.value).toBe('the local board of elections of the county');
    expect(nonpartisan?.withdrawalDeadline?.value).toBe('2026-03-06');
    expect(nonpartisan?.opensOn).toBeNull();
    expect(nonpartisan?.signatures?.value).toEqual({ kind: 'none' });
  });

  it('a withdrawal deadline on a holiday moves to the next business day', () => {
    // 10 days after Friday 9 February 2024 is Monday 19 February, Washington's Birthday; § 1-301(b)
    // moves it to Tuesday 20 February, as the 2024 calendar publishes.
    const [nonpartisan] = tracksFor({ date: '2024-05-14', kind: 'primary', party: null });
    expect(nonpartisan?.closesOn.value).toBe('2024-02-09');
    expect(nonpartisan?.withdrawalDeadline?.value).toBe('2024-02-20');
  });

  it('the 2028 and 2030 deadlines, worked by hand', () => {
    // 2028: the fourth Tuesday in April is 25 April; 95 days before is Friday 21 January; the general
    // is 7 November and the write-in certificate is due 19 days before, Thursday 19 October.
    const contests2028 = rules.contests({ office: BOARD, year: 2028 });
    expect(contests2028.map((c) => c.date)).toEqual(['2028-04-25', '2028-11-07']);
    const [n2028] = tracksFor({ date: '2028-04-25', kind: 'primary', party: null });
    expect(n2028?.closesOn.value).toBe('2028-01-21');
    expect(weekdayOf('2028-01-21')).toBe(FRIDAY);
    expect(n2028?.withdrawalDeadline?.value).toBe('2028-01-31');
    const [w2028] = tracksFor({ date: '2028-11-07', kind: 'general', party: null });
    expect(w2028?.closesOn.value).toBe('2028-10-19');
    expect(weekdayOf('2028-10-19')).toBe(THURSDAY);
    // 2030: the fourth Tuesday in June is 25 June; the last Tuesday in February is 26 February.
    const [n2030] = tracksFor({ date: '2030-06-25', kind: 'primary', party: null });
    expect(rules.contests({ office: BOARD, year: 2030 }).map((c) => c.date)).toEqual([
      '2030-06-25',
      '2030-11-05',
    ]);
    expect(n2030?.closesOn.value).toBe('2030-02-26');
    expect(n2030?.withdrawalDeadline?.value).toBe('2030-03-08');
    const [writeIn] = tracksFor({ date: '2026-11-03', kind: 'general', party: null });
    expect(writeIn?.fee?.value).toEqual({ kind: 'none' });
    expect(writeIn?.fee?.citation.citation).toBe('Md. Code, Election Law § 5-401(a)(1)');
  });

  it('an entry elected in one cycle has contests only in its years', () => {
    // Educ. 3-2B-01(b)(2)(i): Baltimore County's seven district members in gubernatorial years;
    // Educ. 3-701(d)(2)(i)1: Howard's district members from 2020, every 4 years, and (d)(2)(i)2 its
    // two at-large members from 2022; Educ. 3-108.1(i)(7)(i): Baltimore City's two elected members
    // at the November 2022 general election and every 4 years; Educ. 3-13A-02: Wicomico's from
    // 2018, every 4 years.
    const years = (key: string) =>
      [2022, 2024, 2026, 2028, 2030].filter(
        (year) => rules.contests({ office: office(key), year }).length > 0,
      );
    expect(years('baltimore-county-board-of-education')).toEqual([2022, 2026, 2030]);
    expect(years('wicomico-board-of-education')).toEqual([2022, 2026, 2030]);
    expect(years('howard-board-of-education-districts')).toEqual([2024, 2028]);
    expect(years('howard-board-of-education-at-large')).toEqual([2022, 2026, 2030]);
    expect(years('baltimore-city-board-of-school-commissioners')).toEqual([2022, 2026, 2030]);
    // A board the table does not name is asked about every even year (its stagger groups decide).
    expect(years('montgomery-board-of-education')).toEqual([2022, 2024, 2026, 2028, 2030]);
    expect(Object.keys(KEYED_CYCLES).sort()).toEqual([
      'baltimore-city-board-of-school-commissioners',
      'baltimore-county-board-of-education',
      'howard-board-of-education-at-large',
      'howard-board-of-education-districts',
      'wicomico-board-of-education',
    ]);
    expect(rules.contests({ office: BOARD, year: 2027 })).toEqual([]);
    expect(rules.contests({ office: BOARD, year: 2020 })).toEqual([]);
  });

  it('no closing hour without a source', () => {
    for (const fixture of MD_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        for (const track of tracksFor(fixtureCase.contest)) {
          expect(track.closesTime, fixtureCase.id).not.toBeNull();
          expect(track.closesTime?.citation.quote, fixtureCase.id).toMatch(/\d{1,2} [ap]\.?m\.?/);
        }
      }
    }
  });

  it('certification is not known', () => {
    expect(
      rules.certificationDate({
        office: BOARD,
        contest: { date: '2026-11-03', kind: 'general', party: null },
      }),
    ).not.toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(mdSchoolsPart.runPlanOfficeTypes).toEqual(['school-board']);
    for (const track of ['nonpartisan', 'write_in'] as const) {
      for (const on of ['2022-04-01', '2024-02-01', '2026-02-01']) {
        const template = rules.runPlan('school-board', track, on);
        expect(template, `${track} ${on}`).not.toBeNull();
        if (template === null) {
          continue;
        }
        expect(() => {
          assertRunPlanTemplate(template, 'MD');
        }).not.toThrow();
        expect(template.steps.map((step) => [step.id, step.anchor])).toEqual([
          ['check_eligibility', null],
          ['choose_ballot_line', null],
          ['collect_signatures', 'petition_due'],
          ['prepare_declaration', 'closes_on'],
          ['pay_filing_fee', 'closes_on'],
          ['file_paperwork', 'closes_on'],
          ['confirm_on_ballot', null],
        ]);
      }
    }
    expect(rules.runPlan('school-board', 'party_primary', '2026-02-01')).toBeNull();
    expect(rules.runPlan('school-board', null, '2026-02-01')).toBeNull();
    expect(rules.runPlan('state-education-board', 'nonpartisan', '2026-02-01')).toBeNull();
  });
});
