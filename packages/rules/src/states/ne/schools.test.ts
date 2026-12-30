// Nebraska's school and education part alone (D-951): its fixtures through the shared checker with
// the federal holiday list, less the two 2022 write-in cases that moved over Arbor Day, which the
// state test runs with Nebraska's holidays; and its own cases worked by hand from 32-206, 32-401,
// 32-403, 32-510, 32-511, 32-515, 32-545, 32-606, 32-607, 32-608, 32-615, 32-617 and 32-1037.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  NE_SCHOOLS_FIXTURES,
  NE_SCHOOLS_STATE_TEST_CASES,
} from '../../__fixtures__/ne/schools/index.ts';
import {
  ESU_BOARD_MEMBER,
  SCHOOL_BOARD_MEMBER,
  regent,
  stateBoard,
} from '../../__fixtures__/ne/schools/offices.ts';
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
import type { ContestRef, OfficeRef, RulesFixture, TrackKind, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  NE_SCHOOL_BOARD,
  NE_SCHOOL_ESU,
  NE_SCHOOL_GENERAL_FILING,
  NE_SCHOOL_LINCOLN,
  NE_SCHOOL_LINCOLN_TRACKS,
  NE_SCHOOL_NONPARTISAN,
  NE_SCHOOL_OMAHA,
  NE_SCHOOL_REGENT,
  NE_SCHOOL_STATE_BOARD,
  NE_SCHOOL_STATE_NONPARTISAN,
  neSchoolsPart,
} from './schools.ts';

const rules = partRulesForTest('NE', neSchoolsPart);

const STATE_ONLY: ReadonlySet<string> = new Set(NE_SCHOOLS_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = NE_SCHOOLS_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

/**
 * The published rolls (32-206(3)): February 15, 2026 (a Sunday, then Presidents Day) and March 1,
 * 2026 (a Sunday) for the filing forms; September 1, 2024 (a Sunday, then Labor Day) for the
 * petition.
 */
function rolled(trackSet: string, track: TrackKind, caseId: string, unrolled: string) {
  return {
    id: `ne.${trackSet}.${track}`,
    trackSet,
    track,
    rolled: { caseId, field: 'closesOn', unrolled, direction: 'next_business_day' },
  } as const satisfies RuleDeclaration;
}

/**
 * On the federal list the write-in affidavit never moves: the state test declares the 2022
 * primary's Arbor Day roll with Nebraska's holidays.
 */
function writeInNeverRolls(trackSet: string): RuleDeclaration {
  return {
    id: `ne.${trackSet}.write_in`,
    trackSet,
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The second Friday before a primary on the first Tuesday after the second Monday in May falls from April 28 to May 4, and before a general on the first Tuesday after the first Monday in November from October 22 to 28; no federal legal public holiday falls on a Friday in either range.',
    },
  };
}

const declaredRules: readonly RuleDeclaration[] = [
  rolled(NE_SCHOOL_NONPARTISAN, 'incumbent', 'ne-2026-primary-schoolBoard', '2026-02-15'),
  rolled(NE_SCHOOL_NONPARTISAN, 'nonpartisan', 'ne-2026-primary-schoolBoard', '2026-03-01'),
  rolled(NE_SCHOOL_NONPARTISAN, 'independent', 'ne-2024-general-schoolBoard', '2024-09-01'),
  writeInNeverRolls(NE_SCHOOL_NONPARTISAN),
  rolled(NE_SCHOOL_STATE_NONPARTISAN, 'incumbent', 'ne-2026-primary-regent', '2026-02-15'),
  rolled(NE_SCHOOL_STATE_NONPARTISAN, 'nonpartisan', 'ne-2026-primary-regent', '2026-03-01'),
  rolled(NE_SCHOOL_STATE_NONPARTISAN, 'independent', 'ne-2024-general-stateBoard', '2024-09-01'),
  writeInNeverRolls(NE_SCHOOL_STATE_NONPARTISAN),
  {
    id: `ne.${NE_SCHOOL_GENERAL_FILING}.incumbent`,
    trackSet: NE_SCHOOL_GENERAL_FILING,
    track: 'incumbent',
    rolled: {
      published: false,
      fields: [{ field: 'closesOn', weekday: null }],
      direction: 'next_business_day',
      searchedYears: [2022, 2024, 2026],
      rollCase: { year: 2034, field: 'closesOn', unrolled: '2034-07-15', expected: '2034-07-17' },
      reason:
        'Incumbents file by July 15 (32-606(2)), a day whose weekday varies and that is no holiday; it was a Friday, a Monday and a Wednesday in 2022, 2024 and 2026, and first falls on a weekend in an election year after 2028 on Saturday 15 July 2034, moved by 32-206(3) to Monday 17 July',
    },
  },
  rolled(NE_SCHOOL_GENERAL_FILING, 'nonpartisan', 'ne-2026-general-esuBoard', '2026-08-01'),
  writeInNeverRolls(NE_SCHOOL_GENERAL_FILING),
];

const suite: StateSuiteInput = {
  state: 'NE',
  rules,
  fixtures,
  declaredRules,
  officialHosts: ['sos.nebraska.gov', 'nebraskalegislature.gov'],
  // School, college and regent offices are elected on the nonpartisan ballot (32-557, 32-514, 32-510).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(overrides: Partial<OfficeRef> & Pick<OfficeRef, 'templateKey'>): OfficeRef {
  return { ...fixtureOffice('NE', SCHOOL_BOARD_MEMBER, 'hand'), ...overrides };
}

function omaha(district: number): OfficeRef {
  return office({
    templateKey: `omaha-board-district-${String(district)}`,
    schedule: NE_SCHOOL_OMAHA,
  });
}

function regentOffice(district: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8): OfficeRef {
  return fixtureOffice('NE', regent(district), 'hand');
}

function stateBoardOffice(district: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8): OfficeRef {
  return fixtureOffice('NE', stateBoard(district), 'hand');
}

function generalYears(of: OfficeRef, from: number, to: number): number[] {
  const years: number[] = [];
  for (let year = from; year <= to; year += 1) {
    if (rules.contests({ office: of, year }).some((c) => c.kind === 'general')) {
      years.push(year);
    }
  }
  return years;
}

function tracks(of: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  return rules.filingTracks({ office: of, contest });
}

const PRIMARY_2026: ContestRef = { date: '2026-05-12', kind: 'primary', party: null };
const PRIMARY_2024: ContestRef = { date: '2024-05-14', kind: 'primary', party: null };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

describe('NE school and education rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(async () => {
      expect([
        ...checkMatchesCalendar(suite),
        ...checkCitesStatute(suite),
        ...checkValidFrom(suite),
        ...checkThreeYearsAndRoll(suite),
        ...checkCyclesPresent(suite),
        ...checkOfficialSource(suite),
        ...checkPartyAndIndependent(suite),
        ...(await checkZoneProof(suite)),
      ]).toEqual([]);
    });
  });

  it('the state test runs the cases the federal list cannot', () => {
    // 32-615(1): the second Friday before 10 May 2022 was Arbor Day, 29 April (25-2221), so the
    // calendar published Monday 2 May; on the federal list the part gives the 29th.
    const held = NE_SCHOOLS_FIXTURES.flatMap((fixture) => fixture.cases).filter((fixtureCase) =>
      STATE_ONLY.has(fixtureCase.id),
    );
    expect(held.map((fixtureCase) => [fixtureCase.id, fixtureCase.expect])).toEqual([
      ['ne-2022-primary-schoolBoard-write-in', [{ track: 'write_in', closesOn: '2022-05-02' }]],
      ['ne-2022-primary-stateBoard-write-in', [{ track: 'write_in', closesOn: '2022-05-02' }]],
    ]);
    const primary: ContestRef = { date: '2022-05-10', kind: 'primary', party: null };
    const writeIn = tracks(office({ templateKey: 'board-of-education' }), primary).find(
      (t) => t.track === 'write_in',
    );
    expect(writeIn?.closesOn.value).toBe('2022-04-29');
  });

  it('ids carry the family prefix', () => {
    // Each is named by an entry of data/templates/ne/schools.yaml: the expansion test asserts it.
    expect(neSchoolsPart.schedules).toEqual([
      NE_SCHOOL_BOARD,
      NE_SCHOOL_OMAHA,
      NE_SCHOOL_LINCOLN,
      NE_SCHOOL_REGENT,
      NE_SCHOOL_STATE_BOARD,
      NE_SCHOOL_ESU,
    ]);
    expect(neSchoolsPart.trackSets).toEqual([
      NE_SCHOOL_NONPARTISAN,
      NE_SCHOOL_STATE_NONPARTISAN,
      NE_SCHOOL_LINCOLN_TRACKS,
      NE_SCHOOL_GENERAL_FILING,
    ]);
    for (const id of [...neSchoolsPart.schedules, ...neSchoolsPart.trackSets]) {
      expect(id.startsWith('ne_school_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of NE_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = tracks(
          fixtureOffice('NE', fixtureCase.office, fixtureCase.id),
          fixtureCase.contest,
        ).map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
    for (const contest of [PRIMARY_2024, PRIMARY_2026, GENERAL_2026]) {
      const kinds = tracks(stateBoardOffice(5), contest).map((t) => t.track);
      expect(new Set(kinds).size).toBe(kinds.length);
    }
  });

  it('incumbents and others have separate deadlines', () => {
    const out = tracks(office({ templateKey: 'board-of-education' }), PRIMARY_2026);
    expect(out.map((t) => [t.track, t.opensOn?.value, t.closesOn.value])).toEqual([
      ['incumbent', '2026-01-05', '2026-02-17'],
      ['nonpartisan', '2026-01-05', '2026-03-02'],
      ['write_in', '2026-01-05', '2026-05-01'],
    ]);
    expect(out.slice(0, 2).map((t) => t.closesOn.citation.citation)).toEqual([
      'Neb. Rev. Stat. 32-606(1)',
      'Neb. Rev. Stat. 32-606(1)',
    ]);
    expect(out[0]?.closesOn.citation.quote).toContain('between January 5 and February 15');
    expect(out[1]?.closesOn.citation.quote).toContain('between January 5 and March 1');
    expect(out.slice(0, 2).map((t) => t.withdrawalDeadline?.value)).toEqual([
      '2026-03-02',
      '2026-03-02',
    ]);
    expect(out[0]?.withdrawalDeadline?.citation.citation).toBe('Neb. Rev. Stat. 32-622(1)');
    const esu = office({
      templateKey: 'esu-board',
      schedule: NE_SCHOOL_ESU,
      trackSet: NE_SCHOOL_GENERAL_FILING,
    });
    const esuTracks = tracks(esu, GENERAL_2026);
    expect(esuTracks.slice(0, 2).map((t) => t.withdrawalDeadline?.value)).toEqual([
      '2026-08-03',
      '2026-08-03',
    ]);
    expect(esuTracks[0]?.withdrawalDeadline?.citation.citation).toBe('Neb. Rev. Stat. 32-622(2)');
  });

  it('a filing is due by 5 p.m.', () => {
    // 32-206(3): "shall be performed by 5 p.m. of such day".
    const out = tracks(office({ templateKey: 'board-of-education' }), PRIMARY_2026);
    expect(out.map((t) => t.closesTime?.value)).toEqual(['17:00', '17:00', '17:00']);
    expect(out[0]?.closesTime?.citation.citation).toBe('Neb. Rev. Stat. 32-206(3)');
  });

  it('no roll in 2024', () => {
    const out = tracks(office({ templateKey: 'board-of-education' }), PRIMARY_2024);
    expect(out.map((t) => [t.track, t.closesOn.value])).toEqual([
      ['incumbent', '2024-02-15'],
      ['nonpartisan', '2024-03-01'],
      ['write_in', '2024-05-03'],
    ]);
  });

  it('school boards file with the county and pay no fee; regents file with the Secretary of State', () => {
    const [board] = tracks(office({ templateKey: 'board-of-education' }), PRIMARY_2026);
    expect(board?.whereToFile?.value).toBe('the election commissioner or county clerk');
    expect(board?.fee?.value).toEqual({ kind: 'none' });
    expect(board?.fee?.citation.citation).toBe('Neb. Rev. Stat. 32-608(4)');
    const [regentTrack] = tracks(regentOffice(1), PRIMARY_2026);
    expect(regentTrack?.whereToFile?.value).toBe('the Secretary of State');
    // Twenty-five dollars (32-608(2)(d)), for State Board members as for regents.
    expect(regentTrack?.fee?.value).toEqual({ kind: 'fixed', cents: 2500 });
    const [boardMember] = tracks(stateBoardOffice(5), PRIMARY_2026);
    expect(boardMember?.whereToFile?.value).toBe('the Secretary of State');
    expect(boardMember?.fee?.value).toEqual({ kind: 'fixed', cents: 2500 });
    const college = office({
      templateKey: 'community-college-at-large',
      officeTypeId: 'community-college-board',
      trackSet: NE_SCHOOL_STATE_NONPARTISAN,
    });
    expect(tracks(college, PRIMARY_2026)[0]?.fee?.value).toEqual({ kind: 'none' });
  });

  it('the general takes a petition and a write-in', () => {
    // 32-617(1): nonpartisan petitions by September 1 (a Tuesday in 2026); 32-615(1): the write-in
    // affidavit by the second Friday before 3 November 2026, 23 October.
    const out = tracks(office({ templateKey: 'board-of-education' }), GENERAL_2026);
    expect(
      out.map((t) => [t.track, t.opensOn?.value ?? null, t.closesOn.value, t.petitionDue?.value]),
    ).toEqual([
      ['independent', null, '2026-09-01', '2026-09-01'],
      ['write_in', '2026-01-05', '2026-10-23', undefined],
    ]);
    expect(out[0]?.closesOn.citation.quote).toContain(
      'September 1 in the year of the general election for nonpartisan offices',
    );
    expect(out[0]?.fee?.value).toEqual({ kind: 'none' });
    expect(out[0]?.signatures).toBeNull();
    // Before the 2026 cycle the text of Laws 2024, LB287 applies; September 1, 2024 was a Sunday
    // and September 2 Labor Day.
    const before = tracks(office({ templateKey: 'board-of-education' }), {
      date: '2024-11-05',
      kind: 'general',
      party: null,
    });
    expect(before.map((t) => [t.track, t.closesOn.value])).toEqual([
      ['independent', '2024-09-03'],
      ['write_in', '2024-10-25'],
    ]);
    expect(before[0]?.closesOn.citation.citation).toBe(
      'Neb. Rev. Stat. 32-617(1) (as amended by Laws 2024, LB287, § 33)',
    );
    // Before LB843's January 5 opening reached a whole cycle, the write-in gives no first day; and
    // before LB287 the text of Laws 2011, LB499 applies.
    const in2022 = tracks(office({ templateKey: 'board-of-education' }), {
      date: '2022-11-08',
      kind: 'general',
      party: null,
    });
    expect(in2022.map((t) => [t.track, t.opensOn, t.closesOn.value])).toEqual([
      ['independent', null, '2022-09-01'],
      ['write_in', null, '2022-10-28'],
    ]);
    expect(in2022[0]?.closesOn.citation.citation).toBe(
      'Neb. Rev. Stat. 32-617(1) (as amended by Laws 2011, LB499, § 2)',
    );
    expect(in2022[0]?.closesOn.citation.sourceUrl).toBe(
      'https://nebraskalegislature.gov/FloorDocs/102/PDF/Slip/LB499.pdf',
    );
  });

  it('board elections are every even year', () => {
    const board = office({ templateKey: 'board-of-education', schedule: NE_SCHOOL_BOARD });
    expect(generalYears(board, 2022, 2031)).toEqual([2022, 2024, 2026, 2028, 2030]);
    expect(rules.contests({ office: board, year: 2028 }).map((c) => [c.date, c.kind])).toEqual([
      ['2028-05-09', 'primary'],
      ['2028-11-07', 'general'],
    ]);
  });

  it('the Class V districts alternate', () => {
    // Even-numbered districts in 2014 and every four years, odd-numbered in 2016 (32-545(2)).
    expect(generalYears(omaha(2), 2022, 2031)).toEqual([2022, 2026, 2030]);
    expect(generalYears(omaha(7), 2022, 2031)).toEqual([2024, 2028]);
    expect(
      generalYears(office({ templateKey: 'omaha-board', schedule: NE_SCHOOL_OMAHA }), 2022, 2031),
    ).toEqual([]);
  });

  it('regent districts follow their six-year cycles', () => {
    // 32-510: districts 1 and 2 from 1996, 6 and 7 from 1992, 3, 4, 5 and 8 from 1994.
    expect(generalYears(regentOffice(1), 2022, 2034)).toEqual([2026, 2032]);
    expect(generalYears(regentOffice(7), 2022, 2034)).toEqual([2022, 2028, 2034]);
    expect(generalYears(regentOffice(8), 2022, 2034)).toEqual([2024, 2030]);
  });

  it('State Board districts follow their four-year cycles', () => {
    // 32-511: districts 1 to 4 from 1996, districts 5 to 8 from 1994, each four years thereafter.
    for (const district of [1, 2, 3, 4] as const) {
      expect(generalYears(stateBoardOffice(district), 2022, 2032)).toEqual([2024, 2028, 2032]);
    }
    for (const district of [5, 6, 7, 8] as const) {
      expect(generalYears(stateBoardOffice(district), 2022, 2032)).toEqual([2022, 2026, 2030]);
    }
    const [primary] = rules.contests({ office: stateBoardOffice(6), year: 2026 });
    expect(primary?.dateCitation.citation).toBe('Neb. Rev. Stat. 32-511');
    expect(
      generalYears(
        office({ templateKey: 'state-board-of-education', schedule: NE_SCHOOL_STATE_BOARD }),
        2022,
        2032,
      ),
    ).toEqual([]);
  });

  it('service unit boards are elected at each even general with no primary', () => {
    // 32-515: odd-numbered districts' terms from 2008 ran to 2011 and even-numbered to 2013, four
    // years each after; 32-606(2): the board is on the general election ballot alone.
    const esu = fixtureOffice('NE', ESU_BOARD_MEMBER, 'hand');
    expect(generalYears(esu, 2022, 2031)).toEqual([2022, 2024, 2026, 2028, 2030]);
    expect(rules.contests({ office: esu, year: 2028 }).map((c) => [c.date, c.kind])).toEqual([
      ['2028-11-07', 'general'],
    ]);
    expect(rules.contests({ office: esu, year: 2027 })).toEqual([]);
  });

  it('service unit papers close on July 15 and August 1 and go to the Secretary of State', () => {
    const esu = fixtureOffice('NE', ESU_BOARD_MEMBER, 'hand');
    // August 1, 2026 was a Saturday: the others' deadline moved to Monday 3 August (32-206(3)).
    const out = tracks(esu, GENERAL_2026);
    expect(out.map((t) => [t.track, t.opensOn?.value ?? null, t.closesOn.value])).toEqual([
      ['incumbent', '2026-01-05', '2026-07-15'],
      ['nonpartisan', '2026-01-05', '2026-08-03'],
      ['write_in', '2026-01-05', '2026-10-23'],
    ]);
    expect(out[0]?.closesOn.citation.quote).toContain('between January 5 and July 15');
    expect(out[1]?.closesOn.citation.quote).toContain('between January 5 and August 1');
    expect(out[0]?.whereToFile?.value).toBe('the Secretary of State');
    expect(out[0]?.fee?.value).toEqual({ kind: 'none' });
    // No filing for a primary: the board is not on it.
    expect(tracks(esu, PRIMARY_2026)).toEqual([]);
  });

  it('the Class IV board has no contest the code dates', () => {
    const lincoln = office({
      templateKey: 'lincoln-board-district-1',
      schedule: NE_SCHOOL_LINCOLN,
      trackSet: NE_SCHOOL_LINCOLN_TRACKS,
    });
    expect(generalYears(lincoln, 2022, 2031)).toEqual([]);
    expect(tracks(lincoln, PRIMARY_2026)).toEqual([]);
  });

  it('educational service unit districts alternate odd and even years (32-515)', () => {
    const esuBase = {
      ...fixtureOffice('NE', ESU_BOARD_MEMBER, 'hand'),
      schedule: NE_SCHOOL_ESU,
      trackSet: NE_SCHOOL_GENERAL_FILING,
    };
    expect(
      generalYears({ ...esuBase, districtKey: 'ward:census:117450:district-1' }, 2022, 2032),
    ).toEqual([2022, 2026, 2030]);
    expect(
      generalYears({ ...esuBase, districtKey: 'ward:census:117450:district-2' }, 2022, 2032),
    ).toEqual([2024, 2028, 2032]);
    expect(generalYears(esuBase, 2022, 2028)).toEqual([2022, 2024, 2026, 2028]);
  });

  it('the state canvass certifies regents and State Board members on the fourth Monday', () => {
    // 3 November 2026 is a Tuesday; the fourth Monday after it is 30 November 2026.
    const general: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
    for (const of of [regentOffice(1), stateBoardOffice(5)]) {
      const date = rules.certificationDate({ office: of, contest: general });
      expect(date?.value).toBe('2026-11-30');
      expect(date?.citation.citation).toBe('Neb. Rev. Stat. 32-1037');
    }
    // The county canvassing board meets on no fixed day (32-1031).
    expect(
      rules.certificationDate({
        office: office({ templateKey: 'board-of-education' }),
        contest: general,
      }),
    ).toBeNull();
  });

  it('no rules before the 2022 cycle', () => {
    expect(() =>
      rules.contests({ office: office({ templateKey: 'board-of-education' }), year: 2020 }),
    ).toThrow(RangeError);
    expect(() =>
      tracks(office({ templateKey: 'board-of-education' }), {
        date: '2020-05-12',
        kind: 'primary',
        party: null,
      }),
    ).toThrow(RangeError);
  });

  it('run plans pass the shared check', () => {
    expect(neSchoolsPart.runPlanOfficeTypes).toEqual([
      'school-board',
      'community-college-board',
      'university-regent',
      'state-education-board',
    ]);
    for (const type of neSchoolsPart.runPlanOfficeTypes) {
      for (const track of ['incumbent', 'nonpartisan', 'independent', 'write_in', null] as const) {
        const template = rules.runPlan(type, track, '2026-01-05');
        expect(template, `${type} ${String(track)}`).not.toBeNull();
        if (template !== null) {
          expect(() => {
            assertRunPlanTemplate(template, 'NE');
          }).not.toThrow();
          expect(template.steps.map((s) => [s.id, s.anchor])).toEqual([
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
      expect(rules.runPlan(type, 'party_primary', '2026-01-05')).toBeNull();
    }
    expect(rules.runPlan('county-clerk', 'incumbent', '2026-01-05')).toBeNull();
  });

  it('no computed 2028 date in a fixture', () => {
    for (const fixture of NE_SCHOOLS_FIXTURES) {
      expect(JSON.stringify(fixture), fixture.source.title).not.toMatch(/2027-12-|2028-0[1-3]-/);
    }
  });
});
