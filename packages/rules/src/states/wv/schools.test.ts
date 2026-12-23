// West Virginia's school and education part alone (D-951): its fixtures through the shared checker
// with the federal holiday list, and its own cases worked by hand from W. Va. Code §§ 3-5-1, 3-5-6,
// 3-5-7, 3-5-8, 3-5-11, 3-6-4a and 18-5-1b.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { WV_SCHOOLS_FIXTURES } from '../../__fixtures__/wv/schools/index.ts';
import { KANAWHA_BOARD } from '../../__fixtures__/wv/schools/offices.ts';
import { MONDAY, SATURDAY, TUESDAY, weekdayOf } from '../../dates.ts';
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
import { WV_SCHOOL_BOARD, WV_SCHOOL_NONPARTISAN, wvSchoolsPart } from './schools.ts';

const rules = partRulesForTest('WV', wvSchoolsPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'wv.wv_school_nonpartisan.nonpartisan',
    trackSet: WV_SCHOOL_NONPARTISAN,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn'],
      reason:
        'W. Va. Code 3-5-7(c) opens the filing period on the second Monday in January, which falls from 8 to 14 January; no holiday of W. Va. Code 2-2-1(a) or the federal list falls on a Monday in that range (New Year’s Day is 1 January and Martin Luther King’s Birthday the third Monday). The closing day is the last Saturday in January, which the same subsection names and on which it opens the county clerk’s office, so the calendars of 2022, 2024 and 2026 keep it on the Saturday.',
    },
  },
  {
    id: 'wv.wv_school_nonpartisan.write_in',
    trackSet: WV_SCHOOL_NONPARTISAN,
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'W. Va. Code 3-6-4a(c)(1) closes the write-in certificate on the forty-ninth day before the primary, the second Tuesday in May (8 to 14 May), so always a Tuesday from 20 to 26 March; no holiday of W. Va. Code 2-2-1(a) or the federal list falls in that range.',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'WV',
  rules,
  fixtures: WV_SCHOOLS_FIXTURES,
  declaredRules,
  officialHosts: ['sos.wv.gov', 'code.wvlegislature.gov'],
  // The county boards of education are elected on a nonpartisan ballot (W. Va. Code 3-5-6(a)).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

const BOARD = fixtureOffice('WV', KANAWHA_BOARD, 'hand');

function tracksFor(contest: ContestRef): readonly TrackOut[] {
  return rules.filingTracks({ office: BOARD, contest });
}

describe('WV school and education rules', () => {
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

  // That each id is named by an entry of data/templates/wv/schools.yaml is asserted in
  // pipeline/stages/pilots/wv.schools.test.ts, which reads the fragment.
  it('ids carry the family prefix', () => {
    expect(wvSchoolsPart.schedules).toEqual([WV_SCHOOL_BOARD]);
    expect(wvSchoolsPart.trackSets).toEqual([WV_SCHOOL_NONPARTISAN]);
    for (const id of [...wvSchoolsPart.schedules, ...wvSchoolsPart.trackSets]) {
      expect(id.startsWith('wv_school_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of WV_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = tracksFor(fixtureCase.contest).map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
        expect(kinds, fixtureCase.id).toEqual(['nonpartisan', 'write_in']);
      }
    }
  });

  it('a board of education is elected on primary day', () => {
    // The second Tuesday in May (W. Va. Code 3-5-1): 14 May 2024 and 12 May 2026; one contest of
    // kind general, with no party, which decides the seats (W. Va. Code 3-5-6(a)).
    for (const [year, date] of [
      [2024, '2024-05-14'],
      [2026, '2026-05-12'],
    ] as const) {
      const contests = rules.contests({ office: BOARD, year });
      expect(contests.map((c) => [c.date, c.kind, c.party, c.electsOutright])).toEqual([
        [date, 'general', null, false],
      ]);
      expect(weekdayOf(date)).toBe(TUESDAY);
      expect(contests[0]?.dateCitation.citation).toBe('W. Va. Code § 3-5-1');
    }
  });

  it('members are elected at every regular primary and in no odd year', () => {
    // W. Va. Code 18-5-1b: members are elected at each regular primary election; the primary is
    // held in each second year (3-5-1). 2028 and 2030 are worked by hand, not fixtures.
    expect(rules.contests({ office: BOARD, year: 2028 }).map((c) => c.date)).toEqual([
      '2028-05-09',
    ]);
    expect(rules.contests({ office: BOARD, year: 2030 }).map((c) => c.date)).toEqual([
      '2030-05-14',
    ]);
    for (const year of [2023, 2025, 2027, 2029]) {
      expect(rules.contests({ office: BOARD, year }), String(year)).toEqual([]);
    }
  });

  it('the 2026 certificate of announcement window', () => {
    const [nonpartisan, writeIn] = tracksFor({ date: '2026-05-12', kind: 'general', party: null });
    expect(nonpartisan?.track).toBe('nonpartisan');
    expect(nonpartisan?.opensOn?.value).toBe('2026-01-12');
    expect(weekdayOf('2026-01-12')).toBe(MONDAY);
    expect(nonpartisan?.closesOn.value).toBe('2026-01-31');
    expect(weekdayOf('2026-01-31')).toBe(SATURDAY);
    expect(nonpartisan?.closesTime?.value).toBe('12:00');
    expect(nonpartisan?.closesTime?.citation.quote).toContain('from 9:00 a.m. until 12:00 p.m.');
    expect(nonpartisan?.closesOn.citation.citation).toBe('W. Va. Code § 3-5-7(c)');
    expect(nonpartisan?.fee?.value).toEqual({ kind: 'fixed', cents: 2500 });
    expect(nonpartisan?.fee?.citation.quote).toContain('shall pay a fee of $25');
    expect(nonpartisan?.alternatives.map((a) => [a.kind, a.signatures.value])).toEqual([
      ['petition_in_lieu_of_fee', { kind: 'fixed', count: 100 }],
    ]);
    expect(nonpartisan?.alternatives[0]?.signatures.citation.citation).toBe('W. Va. Code § 3-5-8a');
    expect(nonpartisan?.signatures?.value).toEqual({ kind: 'none' });
    expect(nonpartisan?.whereToFile?.value).toBe('the clerk of the county commission');
    expect(nonpartisan?.withdrawalDeadline?.value).toBe('2026-02-17');
    expect(writeIn?.track).toBe('write_in');
    expect(writeIn?.closesOn.value).toBe('2026-03-24');
    expect(writeIn?.closesTime).toBeNull();
    expect(writeIn?.fee?.value).toEqual({ kind: 'none' });
    expect(writeIn?.signatures?.value).toEqual({ kind: 'none' });
  });

  it('the 2030 window, worked by hand', () => {
    // 14 May 2030 is the second Tuesday in May. The second Monday in January 2030 is 14 January,
    // the last Saturday 26 January; the third Tuesday after it is 12 February; 49 days before the
    // primary is Tuesday 26 March.
    const [nonpartisan, writeIn] = tracksFor({ date: '2030-05-14', kind: 'general', party: null });
    expect([
      nonpartisan?.opensOn?.value,
      nonpartisan?.closesOn.value,
      nonpartisan?.withdrawalDeadline?.value,
      writeIn?.closesOn.value,
    ]).toEqual(['2030-01-14', '2030-01-26', '2030-02-12', '2030-03-26']);
    expect(weekdayOf('2030-02-12')).toBe(TUESDAY);
    expect(weekdayOf('2030-03-26')).toBe(TUESDAY);
  });

  it('no track for a contest that is not the primary-day election', () => {
    expect(tracksFor({ date: '2026-11-03', kind: 'general', party: null })).toEqual([]);
    expect(tracksFor({ date: '2026-05-12', kind: 'primary', party: 'republican' })).toEqual([]);
  });

  it('no closing hour without a source', () => {
    for (const fixture of WV_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        for (const track of tracksFor(fixtureCase.contest)) {
          if (track.closesTime !== null) {
            expect(track.closesTime.citation.quote, fixtureCase.id).toMatch(
              /\d{1,2}:\d{2} [ap]\.m\./,
            );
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
        contest: { date: '2026-05-12', kind: 'general', party: null },
      }),
    ).toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(wvSchoolsPart.runPlanOfficeTypes).toEqual(['school-board']);
    for (const track of ['nonpartisan', 'write_in'] as const) {
      for (const on of ['2024-01-08', '2026-01-12']) {
        const template = rules.runPlan('school-board', track, on);
        expect(template, `${track} ${on}`).not.toBeNull();
        if (template === null) {
          continue;
        }
        expect(() => {
          assertRunPlanTemplate(template, 'WV');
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
    expect(rules.runPlan('school-board', 'party_primary', '2026-01-12')).toBeNull();
    expect(rules.runPlan('school-board', null, '2026-01-12')).toBeNull();
    expect(rules.runPlan('state-education-board', 'nonpartisan', '2026-01-12')).toBeNull();
  });
});
