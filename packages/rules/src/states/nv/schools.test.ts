// Nevada's school and education part alone (D-950): its fixtures through the shared checker with
// the federal holiday list, and its own cases worked by hand from NRS 293.175, 293.177, 293.202,
// 293.260, 293.270, 293.387, 293.395, 385.021 and 396.040.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { NV_SCHOOLS_FIXTURES } from '../../__fixtures__/nv/schools/index.ts';
import {
  CLARK_TRUSTEES,
  REGENTS_DISTRICT_1,
  REGENTS_DISTRICT_2,
  STATE_BOARD_DISTRICT_1,
} from '../../__fixtures__/nv/schools/offices.ts';
import { FRIDAY, MONDAY, TUESDAY, federalHolidays, weekdayOf } from '../../dates.ts';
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
import {
  NV_SCHOOL_NONPARTISAN,
  NV_SCHOOL_REGENTS,
  NV_SCHOOL_STATE_BOARD,
  NV_SCHOOL_TRUSTEE,
  nvSchoolsPart,
} from './schools.ts';

const rules = partRulesForTest('NV', nvSchoolsPart, (year) => ({
  state: 'NV',
  year,
  holidays: federalHolidays(year),
}));

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'nv.nv_school_nonpartisan.nonpartisan',
    trackSet: NV_SCHOOL_NONPARTISAN,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'NRS 293.177(1)(b) opens the period on the first Monday in March (1 to 7 March) and closes it at 5 p.m. on the second Friday after (12 to 18 March). No holiday of NRS 236.015 or of the federal list falls in March, so neither day is ever a holiday, and NRS 293.1275(2) never moves the closing day.',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'NV',
  rules,
  fixtures: NV_SCHOOLS_FIXTURES,
  declaredRules,
  officialHosts: ['clarkcountynv.gov', 'leg.state.nv.us'],
  // School offices, the Board of Regents and the State Board of Education are nonpartisan (NRS 293.195).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

const TRUSTEES = fixtureOffice('NV', CLARK_TRUSTEES, 'hand');
const STATE_BOARD = fixtureOffice('NV', STATE_BOARD_DISTRICT_1, 'hand');
const REGENT_1 = fixtureOffice('NV', REGENTS_DISTRICT_1, 'hand');
const REGENT_2 = fixtureOffice('NV', REGENTS_DISTRICT_2, 'hand');

function regent(district: number): OfficeRef {
  return { ...REGENT_1, templateKey: `board-of-regents-district-${String(district)}` };
}

function stateBoard(district: number): OfficeRef {
  return { ...STATE_BOARD, templateKey: `state-board-of-education-district-${String(district)}` };
}

function tracksFor(contest: ContestRef, office: OfficeRef = TRUSTEES): readonly TrackOut[] {
  return rules.filingTracks({ office, contest });
}

function years(office: OfficeRef, from: number, to: number): number[] {
  const out: number[] = [];
  for (let year = from; year <= to; year++) {
    if (rules.contests({ office, year }).length > 0) {
      out.push(year);
    }
  }
  return out;
}

/** data/wave-dates.yaml's Nevada row, `basis: computed_from_statute`. */
const COMPUTED_2028_WINDOW = '2028-01-03';

describe('NV school and education rules', () => {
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

  // That each id is named by an entry of data/templates/nv/schools.yaml is asserted in
  // pipeline/stages/pilots/nv.schools.test.ts, which reads the fragment.
  it('ids carry the family prefix', () => {
    expect(nvSchoolsPart.schedules).toEqual([
      NV_SCHOOL_TRUSTEE,
      NV_SCHOOL_STATE_BOARD,
      NV_SCHOOL_REGENTS,
    ]);
    expect(nvSchoolsPart.trackSets).toEqual([NV_SCHOOL_NONPARTISAN]);
    for (const id of [...nvSchoolsPart.schedules, ...nvSchoolsPart.trackSets]) {
      expect(id.startsWith('nv_school_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of NV_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const office = fixtureOffice('NV', fixtureCase.office, fixtureCase.id);
        const kinds = tracksFor(fixtureCase.contest, office).map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
        expect(kinds, fixtureCase.id).toEqual(['nonpartisan']);
      }
    }
  });

  it('a nonpartisan office has no party track', () => {
    // NRS 293.175(1): the second Tuesday in June; 293.12755: the November general. 2026: June 9 and
    // November 3. The primary has no party (NRS 293.195), and it can elect (NRS 293.260(5)(b)).
    const contests = rules.contests({ office: TRUSTEES, year: 2026 });
    expect(contests.map((c) => [c.date, c.kind, c.party, c.electsOutright])).toEqual([
      ['2026-06-09', 'primary', null, true],
      ['2026-11-03', 'general', null, false],
    ]);
    expect(weekdayOf('2026-06-09')).toBe(TUESDAY);
    expect(contests[0]?.dateCitation.citation).toBe('NRS 293.175(1)');
    for (const contest of contests) {
      expect(tracksFor(contest).some((t) => t.track === 'party_primary')).toBe(false);
    }
  });

  it('the write-in rule as cited', () => {
    // NRS 293.270(2): "no person may write in the name of an additional candidate for any office".
    for (const office of [TRUSTEES, STATE_BOARD, REGENT_1]) {
      for (const year of [2022, 2024, 2026, 2028, 2030]) {
        for (const contest of rules.contests({ office, year })) {
          expect(tracksFor(contest, office).some((t) => t.track === 'write_in')).toBe(false);
        }
      }
    }
  });

  it('a runoff follows its contest', () => {
    // NRS 293.260 nominates the top two (or elects a majority winner) at the primary; no section
    // read holds a runoff for these offices.
    for (const office of [TRUSTEES, STATE_BOARD, REGENT_1, REGENT_2]) {
      for (let year = 2024; year <= 2027; year++) {
        const kinds = rules.contests({ office, year }).map((c) => c.kind);
        expect(kinds.includes('primary_runoff') || kinds.includes('general_runoff')).toBe(false);
      }
    }
  });

  it('a runoff takes no filing', () => {
    expect(tracksFor({ date: '2026-06-23', kind: 'primary_runoff', party: null })).toEqual([]);
  });

  it('the 2026 filing period and withdrawal day, worked by hand', () => {
    // First Monday in March 2026: 2 March. Second Friday after it: 13 March, at 5 p.m. Seven days
    // after it, Saturdays and Sundays excluded: 16, 17, 18, 19, 20, 23, 24 March.
    const [track] = tracksFor({ date: '2026-06-09', kind: 'primary', party: null });
    expect(track?.track).toBe('nonpartisan');
    expect(track?.opensOn?.value).toBe('2026-03-02');
    expect(track?.closesOn.value).toBe('2026-03-13');
    expect(weekdayOf('2026-03-02')).toBe(MONDAY);
    expect(weekdayOf('2026-03-13')).toBe(FRIDAY);
    expect(track?.closesTime?.value).toBe('17:00');
    expect(track?.closesOn.citation.citation).toBe('NRS 293.177(1)(b)');
    expect(track?.withdrawalDeadline?.value).toBe('2026-03-24');
    expect(track?.withdrawalDeadline?.citation.citation).toBe('NRS 293.202(1)');
    expect(track?.fee?.value).toEqual({ kind: 'fixed', cents: 3000 });
    expect(track?.signatures?.value).toEqual({ kind: 'none' });
    expect(track?.signatures?.citation.citation).toBe('NRS 293.177(1)');
    expect(track?.whereToFile?.citation.citation).toBe('NRS 386.250(2)');
  });

  it('the 2030 filing period, worked by hand', () => {
    // 1 March 2030 is a Friday, so the first Monday is 4 March; the second Friday after it is
    // 15 March; seven working days later is Tuesday 26 March.
    const [track] = tracksFor({ date: '2030-06-11', kind: 'primary', party: null });
    expect([
      track?.opensOn?.value,
      track?.closesOn.value,
      track?.withdrawalDeadline?.value,
    ]).toEqual(['2030-03-04', '2030-03-15', '2030-03-26']);
  });

  it('a regent files with no fee, and earlier fees are not known', () => {
    const [regent2026] = tracksFor({ date: '2026-06-09', kind: 'primary', party: null }, REGENT_2);
    expect(regent2026?.fee?.value).toEqual({ kind: 'none' });
    expect(regent2026?.whereToFile?.citation.citation).toBe('NRS 293.185');
    const [stateBoard2024] = tracksFor(
      { date: '2024-06-11', kind: 'primary', party: null },
      STATE_BOARD,
    );
    expect(stateBoard2024?.fee?.value).toEqual({ kind: 'fixed', cents: 20_000 });
    expect(stateBoard2024?.fee?.citation.citation).toBe('NRS 293.193(1)');
    const [trustee2024] = tracksFor({ date: '2024-06-11', kind: 'primary', party: null });
    expect(trustee2024?.fee).toBeNull();
  });

  it('the general takes no filing', () => {
    expect(tracksFor({ date: '2026-11-03', kind: 'general', party: null })).toEqual([]);
    expect(tracksFor({ date: '2025-06-10', kind: 'primary', party: null })).toEqual([]);
  });

  it('no contest before 2022', () => {
    for (const year of [2018, 2020]) {
      expect(rules.contests({ office: TRUSTEES, year }), String(year)).toEqual([]);
    }
    expect(tracksFor({ date: '2020-06-09', kind: 'primary', party: null })).toEqual([]);
  });

  it('the State Board of Education is elected in 2024 and every fourth year', () => {
    for (const district of [1, 2, 3, 4]) {
      expect(years(stateBoard(district), 2022, 2034), String(district)).toEqual([2024, 2028, 2032]);
    }
    expect(rules.contests({ office: stateBoard(5), year: 2024 })).toEqual([]);
  });

  it('the Regents follow NRS 396.040 in each text', () => {
    // To 2029: districts 2, 3, 5 and 10 from 2002, 6, 7, 8, 11 and 13 from 2004, 1, 4, 9 and 12
    // from 2006, every six years. The text from 2029-01-02 elects 1, 4, 6, 7 and 9 in 2028 and
    // 2, 3, 5 and 8 in 2030, every four years; districts 10 to 13 are not elected again.
    expect(years(regent(1), 2022, 2034)).toEqual([2024, 2028, 2032]);
    expect(years(regent(2), 2022, 2034)).toEqual([2026, 2030, 2034]);
    expect(years(regent(6), 2022, 2034)).toEqual([2022, 2028, 2032]);
    expect(years(regent(8), 2022, 2034)).toEqual([2022, 2030, 2034]);
    expect(years(regent(10), 2022, 2034)).toEqual([2026]);
    expect(years(regent(11), 2022, 2034)).toEqual([2022]);
    expect(years(regent(12), 2022, 2034)).toEqual([2024]);
    expect(years(regent(13), 2022, 2034)).toEqual([2022]);
    expect(rules.contests({ office: regent(14), year: 2024 })).toEqual([]);
  });

  it('certification follows the canvass sections', () => {
    // NRS 293.387(1): the county canvass on or before the 10th day after the election.
    expect(
      rules.certificationDate({
        office: TRUSTEES,
        contest: { date: '2026-06-09', kind: 'primary', party: null },
      })?.value,
    ).toBe('2026-06-19');
    expect(
      rules.certificationDate({
        office: TRUSTEES,
        contest: { date: '2026-11-03', kind: 'general', party: null },
      })?.value,
    ).toBe('2026-11-13');
    // NRS 293.395(2): the fourth Tuesday of November, 24 November 2026.
    expect(
      rules.certificationDate({
        office: REGENT_2,
        contest: { date: '2026-11-03', kind: 'general', party: null },
      })?.value,
    ).toBe('2026-11-24');
    expect(
      rules.certificationDate({
        office: REGENT_2,
        contest: { date: '2026-06-09', kind: 'primary', party: null },
      }),
    ).toBeNull();
  });

  it('no closing hour without a source', () => {
    for (const fixture of NV_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const office = fixtureOffice('NV', fixtureCase.office, fixtureCase.id);
        for (const track of tracksFor(fixtureCase.contest, office)) {
          if (track.closesTime !== null) {
            expect(track.closesTime.citation.quote, fixtureCase.id).toContain('5 p.m.');
          }
        }
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(nvSchoolsPart.runPlanOfficeTypes).toEqual([
      'school-board',
      'state-education-board',
      'university-regent',
    ]);
    for (const officeType of nvSchoolsPart.runPlanOfficeTypes) {
      for (const on of ['2022-03-07', '2026-03-02']) {
        const template = rules.runPlan(officeType, 'nonpartisan', on);
        expect(template, `${officeType} ${on}`).not.toBeNull();
        if (template === null) {
          continue;
        }
        expect(() => {
          assertRunPlanTemplate(template, 'NV');
        }).not.toThrow();
      }
    }
    expect(rules.runPlan('school-board', 'party_primary', '2026-03-02')).toBeNull();
    expect(rules.runPlan('school-board', 'write_in', '2026-03-02')).toBeNull();
    expect(rules.runPlan('community-college-board', 'nonpartisan', '2026-03-02')).toBeNull();
  });

  it('run plan for a trustee filer', () => {
    const template = rules.runPlan('school-board', 'nonpartisan', '2026-03-02');
    expect(template).not.toBeNull();
    if (template === null) {
      return;
    }
    assertRunPlanTemplate(template, 'NV');
    // The seven generic steps with their generic anchors, and no register_committee step: no
    // campaign-finance registration section was read.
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

  it('no computed 2028 date in a fixture', () => {
    for (const fixture of NV_SCHOOLS_FIXTURES) {
      expect(JSON.stringify(fixture).includes(COMPUTED_2028_WINDOW), fixture.source.url).toBe(
        false,
      );
    }
  });
});
