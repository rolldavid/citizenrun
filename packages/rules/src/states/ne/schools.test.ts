// Nebraska's school and education part alone (D-951): its fixtures through the shared checker with
// the federal holiday list (no case of the family needs a State-only holiday: February 16, 2026 is
// Presidents Day on both lists), and its own cases worked by hand from 32-401, 32-403, 32-510,
// 32-545, 32-606, 32-607, 32-608 and 32-1037.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { NE_SCHOOLS_FIXTURES } from '../../__fixtures__/ne/schools/index.ts';
import { SCHOOL_BOARD_MEMBER, regent } from '../../__fixtures__/ne/schools/offices.ts';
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
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  NE_SCHOOL_BOARD,
  NE_SCHOOL_LINCOLN,
  NE_SCHOOL_LINCOLN_TRACKS,
  NE_SCHOOL_NONPARTISAN,
  NE_SCHOOL_OMAHA,
  NE_SCHOOL_REGENT,
  NE_SCHOOL_STATE_NONPARTISAN,
  neSchoolsPart,
} from './schools.ts';

const rules = partRulesForTest('NE', neSchoolsPart);

/** The 2026 cases: February 15 (a Sunday, then Presidents Day) and March 1 (a Sunday) moved. */
function rolled(trackSet: string, track: TrackKind, caseId: string, unrolled: string) {
  return {
    id: `ne.${trackSet}.${track}`,
    trackSet,
    track,
    rolled: { caseId, field: 'closesOn', unrolled, direction: 'next_business_day' },
  } as const satisfies RuleDeclaration;
}

const declaredRules: readonly RuleDeclaration[] = [
  rolled(NE_SCHOOL_NONPARTISAN, 'incumbent', 'ne-2026-primary-schoolBoard', '2026-02-15'),
  rolled(NE_SCHOOL_NONPARTISAN, 'nonpartisan', 'ne-2026-primary-schoolBoard', '2026-03-01'),
  rolled(NE_SCHOOL_STATE_NONPARTISAN, 'incumbent', 'ne-2026-primary-regent', '2026-02-15'),
  rolled(NE_SCHOOL_STATE_NONPARTISAN, 'nonpartisan', 'ne-2026-primary-regent', '2026-03-01'),
];

const suite: StateSuiteInput = {
  state: 'NE',
  rules,
  fixtures: NE_SCHOOLS_FIXTURES,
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

  it('ids carry the family prefix', () => {
    // Each is named by an entry of data/templates/ne/schools.yaml: the expansion test asserts it.
    expect(neSchoolsPart.schedules).toEqual([
      NE_SCHOOL_BOARD,
      NE_SCHOOL_OMAHA,
      NE_SCHOOL_LINCOLN,
      NE_SCHOOL_REGENT,
    ]);
    expect(neSchoolsPart.trackSets).toEqual([
      NE_SCHOOL_NONPARTISAN,
      NE_SCHOOL_STATE_NONPARTISAN,
      NE_SCHOOL_LINCOLN_TRACKS,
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
  });

  it('incumbents and others have separate deadlines', () => {
    const out = tracks(office({ templateKey: 'board-of-education' }), PRIMARY_2026);
    expect(out.map((t) => [t.track, t.opensOn?.value, t.closesOn.value])).toEqual([
      ['incumbent', '2026-01-05', '2026-02-17'],
      ['nonpartisan', '2026-01-05', '2026-03-02'],
    ]);
    expect(out.map((t) => t.closesOn.citation.citation)).toEqual([
      'Neb. Rev. Stat. 32-606(1)',
      'Neb. Rev. Stat. 32-606(1)',
    ]);
    expect(out[0]?.closesOn.citation.quote).toContain('between January 5 and February 15');
    expect(out[1]?.closesOn.citation.quote).toContain('between January 5 and March 1');
    // The statute states no hour, so none is set (LR-2).
    expect(out.map((t) => t.closesTime)).toEqual([null, null]);
  });

  it('no roll in 2024', () => {
    const out = tracks(office({ templateKey: 'board-of-education' }), PRIMARY_2024);
    expect(out.map((t) => [t.track, t.closesOn.value])).toEqual([
      ['incumbent', '2024-02-15'],
      ['nonpartisan', '2024-03-01'],
    ]);
  });

  it('school boards file with the county and pay no fee; regents file with the Secretary of State', () => {
    const [board] = tracks(office({ templateKey: 'board-of-education' }), PRIMARY_2026);
    expect(board?.whereToFile?.value).toBe('the election commissioner or county clerk');
    expect(board?.fee?.value).toEqual({ kind: 'none' });
    expect(board?.fee?.citation.citation).toBe('Neb. Rev. Stat. 32-608(4)');
    const [regentTrack] = tracks(regentOffice(1), PRIMARY_2026);
    expect(regentTrack?.whereToFile?.value).toBe('the Secretary of State');
    // Twenty-five dollars (32-608(2)(d)).
    expect(regentTrack?.fee?.value).toEqual({ kind: 'fixed', cents: 2500 });
    const college = office({
      templateKey: 'community-college-at-large',
      officeTypeId: 'community-college-board',
      trackSet: NE_SCHOOL_STATE_NONPARTISAN,
    });
    expect(tracks(college, PRIMARY_2026)[0]?.fee?.value).toEqual({ kind: 'none' });
  });

  it('the general has no filing form track', () => {
    expect(
      tracks(office({ templateKey: 'board-of-education' }), {
        date: '2026-11-03',
        kind: 'general',
        party: null,
      }),
    ).toEqual([]);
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

  it('the Class IV board has no contest the code dates', () => {
    const lincoln = office({
      templateKey: 'lincoln-board-district-1',
      schedule: NE_SCHOOL_LINCOLN,
      trackSet: NE_SCHOOL_LINCOLN_TRACKS,
    });
    expect(generalYears(lincoln, 2022, 2031)).toEqual([]);
    expect(tracks(lincoln, PRIMARY_2026)).toEqual([]);
  });

  it('the state canvass certifies regents on the fourth Monday', () => {
    // 3 November 2026 is a Tuesday; the fourth Monday after it is 30 November 2026.
    const date = rules.certificationDate({
      office: regentOffice(1),
      contest: { date: '2026-11-03', kind: 'general', party: null },
    });
    expect(date?.value).toBe('2026-11-30');
    expect(date?.citation.citation).toBe('Neb. Rev. Stat. 32-1037');
    expect(
      rules.certificationDate({
        office: office({ templateKey: 'board-of-education' }),
        contest: { date: '2026-11-03', kind: 'general', party: null },
      }),
    ).toBeNull();
  });

  it('no rules before the 2022 cycle', () => {
    expect(() =>
      rules.contests({ office: office({ templateKey: 'board-of-education' }), year: 2020 }),
    ).toThrow(RangeError);
  });

  it('run plans pass the shared check', () => {
    expect(neSchoolsPart.runPlanOfficeTypes).toEqual([
      'school-board',
      'community-college-board',
      'university-regent',
    ]);
    for (const type of neSchoolsPart.runPlanOfficeTypes) {
      for (const track of ['incumbent', 'nonpartisan', null] as const) {
        const template = rules.runPlan(type, track, '2026-01-05');
        expect(template, `${type} ${String(track)}`).not.toBeNull();
        if (template !== null) {
          expect(() => {
            assertRunPlanTemplate(template, 'NE');
          }).not.toThrow();
          expect(template.steps.map((s) => s.id)).toEqual([
            'check_eligibility',
            'choose_ballot_line',
            'collect_signatures',
            'prepare_declaration',
            'pay_filing_fee',
            'file_paperwork',
            'confirm_on_ballot',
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
