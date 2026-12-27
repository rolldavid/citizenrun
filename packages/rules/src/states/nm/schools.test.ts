// New Mexico's school and education part alone (D-950): its fixtures through the shared checker
// with the federal holiday list, and its own cases worked by hand from NMSA 1978, §§ 1-1-5.9,
// 1-10-6, 1-22-3, 1-22-7, 1-22-8.1 and 12-5-2, and for the Public Education Commission §§ 1-8-11,
// 1-8-26, 1-8-33, 1-8-36.1, 1-8-52, 1-8-66 and 22-3B-3.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { NM_SCHOOLS_FIXTURES } from '../../__fixtures__/nm/schools/index.ts';
import {
  LOVINGTON_BOARD,
  PEC_DISTRICT_1,
  PEC_DISTRICT_2,
  SAN_JUAN_COLLEGE_BOARD,
} from '../../__fixtures__/nm/schools/offices.ts';
import { federalHolidays, TUESDAY, weekdayOf } from '../../dates.ts';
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
import {
  NM_SCHOOL_LOCAL_ELECTION,
  NM_SCHOOL_LOCAL_NONPARTISAN,
  NM_SCHOOL_PEC,
  NM_SCHOOL_PEC_PARTISAN,
  nmSchoolsPart,
  pecDistrict,
  pecFirstYear,
} from './schools.ts';

/**
 * The federal list, which the shared code gives from 2021. The never-roll walk reads the year before
 * each contest year for holidays observed across New Year; no 2020 holiday falls in 2021, so 2020
 * is an empty list here, and every year from 2021 is the federal list unchanged.
 */
const FIRST_FEDERAL_YEAR = 2021;
const rules = partRulesForTest('NM', nmSchoolsPart, (year) => ({
  state: 'NM',
  year,
  holidays: year < FIRST_FEDERAL_YEAR ? [] : federalHolidays(year),
}));

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'nm.nm_school_local_nonpartisan.nonpartisan',
    trackSet: NM_SCHOOL_LOCAL_NONPARTISAN,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'NMSA 1978, 1-22-3(A) holds the regular local election on the first Tuesday after the first Monday in November (2 to 8 November). The filing day is the seventieth day before it (1-22-7(A)), always a Tuesday from 24 to 30 August, and the withdrawal deadline the sixty-third day before it (1-10-6(D)), always a Tuesday from 31 August to 6 September. No holiday of NMSA 1978, 12-5-2 or the federal list falls on a Tuesday in either range (Labor Day is the first Monday in September).',
    },
  },
  {
    id: 'nm.nm_school_local_nonpartisan.write_in',
    trackSet: NM_SCHOOL_LOCAL_NONPARTISAN,
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'NMSA 1978, 1-22-8.1(C) fixes the write-in declaration on the sixty-third day before the regular local election (the first Tuesday after the first Monday in November), always a Tuesday from 31 August to 6 September; no holiday of NMSA 1978, 12-5-2 or the federal list falls on a Tuesday in that range.',
    },
  },
  {
    id: 'nm.nm_school_pec_partisan.party_primary',
    trackSet: NM_SCHOOL_PEC_PARTISAN,
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason:
        'NMSA 1978, 1-8-26(B) fixes the filing day on the second Tuesday of March (8 to 14 March); 1-1-22 leaves a deadline expressed as a day of the week where it falls, and no holiday of 12-5-2 or the federal list falls in that range.',
    },
  },
  {
    id: 'nm.nm_school_pec_partisan.write_in',
    trackSet: NM_SCHOOL_PEC_PARTISAN,
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'The primary write-in day is the third Tuesday in March (15 to 21 March, 1-8-36.1(C)) and the general one the twenty-third day after the primary (1-8-66(A)); the primary falls on 2 to 8 June, a Tuesday (1-8-11), so that day is a Thursday from 25 June to 1 July. No holiday of 12-5-2 or the federal list falls in either range (Juneteenth is 19 June; 4 July is never reached).',
    },
  },
  {
    id: 'nm.nm_school_pec_partisan.independent',
    trackSet: NM_SCHOOL_PEC_PARTISAN,
    track: 'independent',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason:
        'The twenty-third day after the primary (1-8-52(A); the primary falls on 2 to 8 June, a Tuesday) is a Thursday from 25 June to 1 July, and no holiday of 12-5-2 or the federal list falls in that range.',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'NM',
  rules,
  fixtures: NM_SCHOOLS_FIXTURES,
  declaredRules,
  officialHosts: ['sos.nm.gov', 'sos.state.nm.us', 'nmonesource.com'],
  // The regular local election is nonpartisan (NMSA 1978, 1-22-3(B)); the Public Education
  // Commission is nominated in the primary (1-8-33(C)(1)).
  partisanOfficeTypes: ['state-education-board'],
  partyPrimaryExempt: false,
};

const BOARD = fixtureOffice('NM', LOVINGTON_BOARD, 'hand');
const COLLEGE = fixtureOffice('NM', SAN_JUAN_COLLEGE_BOARD, 'hand');
const PEC_1 = fixtureOffice('NM', PEC_DISTRICT_1, 'hand');
const PEC_2 = fixtureOffice('NM', PEC_DISTRICT_2, 'hand');

function tracksFor(contest: ContestRef, office = BOARD): readonly TrackOut[] {
  return rules.filingTracks({ office, contest });
}

/** data/wave-dates.yaml's New Mexico row, `basis: computed_from_statute`. */
const COMPUTED_2028_WINDOW = '2028-02-01';

describe('NM school and education rules', () => {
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

  // That each id is named by an entry of data/templates/nm/schools.yaml is asserted in
  // pipeline/stages/pilots/nm.schools.test.ts, which reads the fragment.
  it('ids carry the family prefix', () => {
    expect(nmSchoolsPart.schedules).toEqual([NM_SCHOOL_LOCAL_ELECTION, NM_SCHOOL_PEC]);
    expect(nmSchoolsPart.trackSets).toEqual([NM_SCHOOL_LOCAL_NONPARTISAN, NM_SCHOOL_PEC_PARTISAN]);
    for (const id of [...nmSchoolsPart.schedules, ...nmSchoolsPart.trackSets]) {
      expect(id.startsWith('nm_school_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of NM_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const office = fixtureOffice('NM', fixtureCase.office, fixtureCase.id);
        const kinds = tracksFor(fixtureCase.contest, office).map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
        const want =
          office.trackSet === NM_SCHOOL_PEC_PARTISAN
            ? fixtureCase.contest.kind === 'primary'
              ? ['party_primary', 'write_in']
              : ['independent', 'write_in']
            : ['nonpartisan', 'write_in'];
        expect(kinds, fixtureCase.id).toEqual(want);
      }
    }
  });

  it('the regular local election is in November of odd years', () => {
    // 1-22-3(A): the first Tuesday after the first Monday in November of each odd-numbered year.
    for (const office of [BOARD, COLLEGE]) {
      expect(
        rules
          .contests({ office, year: 2025 })
          .map((c) => [c.date, c.kind, c.party, c.electsOutright]),
      ).toEqual([['2025-11-04', 'general', null, false]]);
      expect(rules.contests({ office, year: 2026 })).toEqual([]);
    }
    // 2027 and 2029, worked by hand: 1 November 2027 is a Monday, so 2 November; 5 November 2029 is
    // the first Monday, so 6 November.
    expect(rules.contests({ office: BOARD, year: 2027 }).map((c) => c.date)).toEqual([
      '2027-11-02',
    ]);
    expect(rules.contests({ office: BOARD, year: 2029 }).map((c) => c.date)).toEqual([
      '2029-11-06',
    ]);
    expect(weekdayOf('2029-11-06')).toBe(TUESDAY);
    for (const year of [2024, 2028, 2030]) {
      expect(rules.contests({ office: BOARD, year }), String(year)).toEqual([]);
    }
    expect(rules.contests({ office: BOARD, year: 2025 })[0]?.dateCitation.citation).toBe(
      'NMSA 1978, § 1-22-3(A)',
    );
  });

  it('before the Local Election Act the old version applies', () => {
    // The school board elections before the Act's regular local elections, and the Act's 2019
    // election, are not modelled: no contest is given before 2021, never the new date.
    for (const year of [2015, 2017, 2019]) {
      expect(rules.contests({ office: BOARD, year }), String(year)).toEqual([]);
    }
    expect(tracksFor({ date: '2019-11-05', kind: 'general', party: null })).toEqual([]);
  });

  it('the 2025 filing day and the write-in day', () => {
    const [nonpartisan, writeIn] = tracksFor({ date: '2025-11-04', kind: 'general', party: null });
    expect(nonpartisan?.track).toBe('nonpartisan');
    expect(nonpartisan?.opensOn?.value).toBe('2025-08-26');
    expect(nonpartisan?.closesOn.value).toBe('2025-08-26');
    expect(weekdayOf('2025-08-26')).toBe(TUESDAY);
    expect(nonpartisan?.closesTime?.value).toBe('17:00');
    expect(nonpartisan?.closesOn.citation.citation).toBe('NMSA 1978, § 1-22-7(A)');
    expect(nonpartisan?.fee?.value).toEqual({ kind: 'none' });
    expect(nonpartisan?.signatures).toBeNull();
    expect(nonpartisan?.whereToFile?.value).toBe(
      'the county clerk of the county in which the candidate resides',
    );
    expect(nonpartisan?.withdrawalDeadline?.value).toBe('2025-09-02');
    expect(nonpartisan?.withdrawalDeadline?.citation.citation).toBe('NMSA 1978, § 1-10-6(D)');
    expect(writeIn?.track).toBe('write_in');
    expect(writeIn?.closesOn.value).toBe('2025-09-02');
    expect(writeIn?.closesTime?.value).toBe('17:00');
    expect(writeIn?.closesOn.citation.citation).toBe('NMSA 1978, § 1-22-8.1(C)');
  });

  it('the 2029 filing day, worked by hand', () => {
    // 6 November 2029 less 70 days is Tuesday 28 August; less 63 days Tuesday 4 September, the day
    // after Labor Day (3 September), which the Act does not move.
    const [nonpartisan, writeIn] = tracksFor({ date: '2029-11-06', kind: 'general', party: null });
    expect([
      nonpartisan?.closesOn.value,
      nonpartisan?.withdrawalDeadline?.value,
      writeIn?.closesOn.value,
    ]).toEqual(['2029-08-28', '2029-09-04', '2029-09-04']);
    expect(weekdayOf('2029-09-04')).toBe(TUESDAY);
  });

  it('no track for a contest that is not the regular local election', () => {
    expect(tracksFor({ date: '2026-11-03', kind: 'general', party: null })).toEqual([]);
    expect(tracksFor({ date: '2025-11-04', kind: 'primary', party: null })).toEqual([]);
    expect(tracksFor({ date: '2025-12-09', kind: 'general', party: null })).toEqual([]);
  });

  it('no closing hour without a source', () => {
    for (const fixture of NM_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const office = fixtureOffice('NM', fixtureCase.office, fixtureCase.id);
        for (const track of tracksFor(fixtureCase.contest, office)) {
          if (track.closesTime !== null) {
            expect(track.closesTime.citation.quote, fixtureCase.id).toContain('5:00 p.m.');
          } else {
            expect(track.closesOn.citation.quote, fixtureCase.id).not.toMatch(/\d{1,2}:\d{2}/);
          }
        }
      }
    }
  });

  it('certification is not known', () => {
    expect(
      rules.certificationDate({
        office: BOARD,
        contest: { date: '2025-11-04', kind: 'general', party: null },
      }),
    ).not.toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(nmSchoolsPart.runPlanOfficeTypes).toEqual(['school-board', 'community-college-board']);
    for (const officeType of nmSchoolsPart.runPlanOfficeTypes) {
      for (const track of ['nonpartisan', 'write_in'] as const) {
        for (const on of ['2021-08-24', '2025-08-26']) {
          const template = rules.runPlan(officeType, track, on);
          expect(template, `${officeType} ${track} ${on}`).not.toBeNull();
          if (template === null) {
            continue;
          }
          expect(() => {
            assertRunPlanTemplate(template, 'NM');
          }).not.toThrow();
        }
      }
    }
    expect(rules.runPlan('school-board', 'party_primary', '2025-08-26')).toBeNull();
    expect(rules.runPlan('school-board', null, '2025-08-26')).toBeNull();
    expect(rules.runPlan('state-education-board', 'nonpartisan', '2025-08-26')).toBeNull();
  });

  it('run plan for a local nonpartisan filer', () => {
    const template = rules.runPlan('school-board', 'nonpartisan', '2025-08-26');
    expect(template).not.toBeNull();
    if (template === null) {
      return;
    }
    assertRunPlanTemplate(template, 'NM');
    // The seven generic steps with their generic anchors: the declaration is filed on the filing day
    // (1-22-7(A)), and no register_committee step, because the School District Campaign Reporting
    // Act sets reports, not a registration deadline.
    expect(template.steps.map((step) => [step.id, step.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    expect(template.notarizationCents).toBeNull();
  });

  it('the Public Education Commission districts follow 22-3B-3', () => {
    // (C): districts 2, 3, 5, 6 and 7 from 2022; (D): districts 1, 4, 8, 9 and 10 from 2024; each
    // every fourth year after (A).
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((d) => pecFirstYear(d))).toEqual([
      2024, 2022, 2022, 2024, 2022, 2022, 2022, 2024, 2024, 2024,
    ]);
    expect(pecFirstYear(11)).toBeNull();
    expect(pecDistrict('public-education-commission-district-10')).toBe(10);
    expect(pecDistrict('local-school-board-1')).toBeNull();
    const years = (office: typeof PEC_1) =>
      [2020, 2022, 2024, 2026, 2028, 2030].filter(
        (y) => rules.contests({ office, year: y }).length,
      );
    expect(years(PEC_2)).toEqual([2022, 2026, 2030]);
    expect(years(PEC_1)).toEqual([2024, 2028]);
    // 2028, worked by hand: 5 June 2028 is the first Monday, so the primary is 6 June; 6 November
    // is the first Monday, so the general is 7 November. From 2026 the Democratic and Republican
    // parties hold the primary (the statewide family's version).
    expect(
      rules.contests({ office: PEC_1, year: 2028 }).map((c) => [c.date, c.kind, c.party]),
    ).toEqual([
      ['2028-06-06', 'primary', 'democratic'],
      ['2028-06-06', 'primary', 'republican'],
      ['2028-11-07', 'general', null],
    ]);
    expect(weekdayOf('2028-06-06')).toBe(TUESDAY);
    // A contest outside the district's years has no papers.
    expect(tracksFor({ date: '2026-06-02', kind: 'primary', party: 'democratic' }, PEC_1)).toEqual(
      [],
    );
  });

  it('the 2028 Public Education Commission filing days, worked by hand', () => {
    // 1-8-26(B): the second Tuesday of March 2028 is 14 March; 1-8-36.1(C): the third, 21 March;
    // the twenty-third day after 6 June is Thursday 29 June (1-8-52(A), 1-8-66(A)).
    const primary = tracksFor({ date: '2028-06-06', kind: 'primary', party: 'democratic' }, PEC_1);
    expect(
      primary.map((t) => [
        t.track,
        t.closesOn.value,
        t.closesTime?.value,
        t.withdrawalDeadline?.value,
      ]),
    ).toEqual([
      ['party_primary', '2028-03-14', '17:00', '2028-04-04'],
      ['write_in', '2028-03-21', '17:00', '2028-04-04'],
    ]);
    const [party] = primary;
    // Two percent of the party's vote in the district (1-8-33(C)(1)); the county clerk (1-1-5.9(C)).
    expect(party?.signatures?.value).toEqual({
      kind: 'percent_of_votes',
      percent: 2,
      base: 'last_governor',
    });
    expect(party?.signatures?.citation.citation).toBe('NMSA 1978, § 1-8-33(C)');
    expect(party?.fee?.value).toEqual({ kind: 'none' });
    expect(party?.whereToFile?.value).toBe(
      'the county clerk of the county in which the candidate resides',
    );
    const general = tracksFor({ date: '2028-11-07', kind: 'general', party: null }, PEC_1);
    expect(
      general.map((t) => [
        t.track,
        t.closesOn.value,
        t.petitionDue?.value,
        t.withdrawalDeadline?.value,
      ]),
    ).toEqual([
      ['independent', '2028-06-29', '2028-06-29', '2028-08-29'],
      ['write_in', '2028-06-29', '2028-06-29', '2028-08-29'],
    ]);
    expect(general[0]?.fee?.value).toEqual({ kind: 'none' });
    expect(general[0]?.signatures).toBeNull();
    expect(general[1]?.fee?.value).toEqual({ kind: 'none' });
    expect(general[1]?.signatures?.value).toEqual({
      kind: 'percent_of_votes',
      percent: 1,
      base: 'last_governor',
    });
    // Before Laws 2023, ch. 39 the petition's text was not read: no signature rule.
    const [party2022] = tracksFor(
      { date: '2022-06-07', kind: 'primary', party: 'democratic' },
      PEC_2,
    );
    expect(party2022?.fee).toBeNull();
    expect(party2022?.signatures).toBeNull();
  });

  it('certifies Public Education Commission contests on the third Tuesday after the election', () => {
    const general2026 = rules.certificationDate({
      office: PEC_2,
      contest: { date: '2026-11-03', kind: 'general', party: null },
    });
    expect(general2026?.value).toBe('2026-11-24');
    expect(general2026?.citation.citation).toBe('NMSA 1978, § 1-13-15(A)');

    const primary2026 = rules.certificationDate({
      office: PEC_2,
      contest: { date: '2026-06-02', kind: 'primary', party: 'democratic' },
    });
    expect(primary2026?.value).toBe('2026-06-23');
    expect(primary2026?.citation.citation).toBe('NMSA 1978, § 1-13-15(A)');

    const general2024 = rules.certificationDate({
      office: PEC_1,
      contest: { date: '2024-11-05', kind: 'general', party: null },
    });
    expect(general2024?.value).toBe('2024-11-26');
    expect(general2024?.citation.citation).toBe('NMSA 1978, § 1-13-15(A)');

    expect(
      rules.certificationDate({
        office: PEC_2,
        contest: { date: '2026-11-03', kind: 'special', party: null },
      }),
    ).toBeNull();
  });

  it('no computed 2028 date in a fixture', () => {
    for (const fixture of NM_SCHOOLS_FIXTURES) {
      expect(JSON.stringify(fixture).includes(COMPUTED_2028_WINDOW), fixture.source.url).toBe(
        false,
      );
    }
  });
});
