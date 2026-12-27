// Delaware's schools family part, run alone on the federal holiday list (a family other than the
// statewide one gives none). Every expected date is worked by hand from 14 Del. C. §§ 1072(c) and
// 1075(a)(1)a., or read from the Department of Elections' published calendars the fixtures
// reproduce, never from the module's output.
import { RunPlanTemplateSchema } from '@citizenrun/shared';
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  DE_SCHOOLS_DECLARED_RULES,
  DE_SCHOOLS_FIXTURES,
  DE_SCHOOLS_STATE_TEST_CASES,
} from '../../__fixtures__/de/schools/index.ts';
import { FRIDAY, TUESDAY, weekdayOf } from '../../dates.ts';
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
import type { StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  DE_SCHOOL_BOARD,
  DE_SCHOOL_BOARD_TRACKS,
  DE_SCHOOL_KEY_SCHEDULES,
  DE_SCHOOL_RUN_PLAN_OFFICE_TYPES,
  deSchoolsPart,
} from './schools.ts';

const rules = partRulesForTest('DE', deSchoolsPart);

const suite: StateSuiteInput = {
  state: 'DE',
  rules,
  fixtures: DE_SCHOOLS_FIXTURES,
  declaredRules: DE_SCHOOLS_DECLARED_RULES,
  officialHosts: ['elections.delaware.gov', 'delcode.delaware.gov'],
  // School board candidates are listed without a party (§ 1076(b)(1)): no partisan office type.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

const BOARD: OfficeRef = {
  state: 'DE',
  templateKey: 'school-board',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  countyGeoid: null,
  partisan: false,
  schedule: DE_SCHOOL_BOARD,
  trackSet: DE_SCHOOL_BOARD_TRACKS,
  staggerGroup: null,
  termYears: 4,
  payAnnualCents: null,
  population: null,
  derivedCycle: null,
};

const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

const contestsOf = (year: number) =>
  rules
    .contests({ office: BOARD, year })
    .map((c) => `${c.date} ${c.kind}${c.party === null ? '' : ` ${c.party}`}`);

function onlyTrack(tracks: readonly TrackOut[]): TrackOut {
  expect(tracks.map((t) => t.track)).toEqual(['nonpartisan']);
  const [only] = tracks;
  if (only === undefined) {
    throw new Error('no nonpartisan track');
  }
  return only;
}

// The published dates of the Department's calendars, as the fixtures hold them.
const PUBLISHED: readonly (readonly [year: number, election: string, filing: string])[] = [
  [2022, '2022-05-10', '2022-03-04'],
  [2023, '2023-05-09', '2023-03-03'],
  [2024, '2024-05-14', '2024-03-01'],
  [2025, '2025-05-13', '2025-03-07'],
  [2026, '2026-05-12', '2026-03-06'],
];

describe('DE schools part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      expect(checkMatchesCalendar(suite)).toEqual([]);
      expect(checkCitesStatute(suite)).toEqual([]);
      expect(checkValidFrom(suite)).toEqual([]);
      expect(checkThreeYearsAndRoll(suite)).toEqual([]);
      expect(checkCyclesPresent(suite)).toEqual([]);
      expect(checkOfficialSource(suite)).toEqual([]);
      expect(checkPartyAndIndependent(suite)).toEqual([]);
    });
    expect(await checkZoneProof(suite)).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    for (const id of [...deSchoolsPart.schedules, ...deSchoolsPart.trackSets]) {
      expect(id).toMatch(/^de_school_[a-z0-9_]+$/);
    }
    expect(deSchoolsPart.family).toBe('schools');
    expect(deSchoolsPart.schedules).toEqual(['de_school_board']);
    expect(deSchoolsPart.trackSets).toEqual(['de_school_board']);
  });

  it('no case needs the state test', () => {
    expect(DE_SCHOOLS_STATE_TEST_CASES).toEqual([]);
  });

  it('one track of each kind', () => {
    for (const fixture of DE_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const o = fixtureOffice('DE', fixtureCase.office, fixtureCase.id);
        const kinds = rules
          .filingTracks({ office: o, contest: fixtureCase.contest })
          .map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
  });

  it('school boards elect in May', () => {
    // § 1072(c): every year on the second Tuesday of May, a general contest the highest vote decides
    // (§ 1083(a)); the notice of candidacy by 4:30 p.m. on the first Friday in March (§ 1075(a)(1)a.).
    for (const [year, election, filing] of PUBLISHED) {
      expect(contestsOf(year), String(year)).toEqual([`${election} general`]);
      const track = onlyTrack(rules.filingTracks({ office: BOARD, contest: general(election) }));
      expect(track.closesOn.value, String(year)).toBe(filing);
      expect(track.closesTime?.value, String(year)).toBe('16:30');
    }
    expect(rules.contests({ office: BOARD, year: 2026 }).map((c) => c.electsOutright)).toEqual([
      true,
    ]);
  });

  it('the next elections by hand', () => {
    // 2027: May 1 is a Saturday, so the Tuesdays are May 4 and 11; March 1 is a Monday, so the first
    // Friday is March 5. 2028: May 1 is a Monday (Tuesdays May 2 and 9); March 1 is a Wednesday
    // (first Friday March 3).
    expect(contestsOf(2027)).toEqual(['2027-05-11 general']);
    expect(contestsOf(2028)).toEqual(['2028-05-09 general']);
    expect(weekdayOf('2027-05-11')).toBe(TUESDAY);
    expect(weekdayOf('2028-03-03')).toBe(FRIDAY);
    const track2027 = onlyTrack(
      rules.filingTracks({ office: BOARD, contest: general('2027-05-11') }),
    );
    expect(track2027.closesOn.value).toBe('2027-03-05');
    const track2028 = onlyTrack(
      rules.filingTracks({ office: BOARD, contest: general('2028-05-09') }),
    );
    expect(track2028.closesOn.value).toBe('2028-03-03');
    expect(track2028.closesOn.citation.citation).toBe('14 Del. C. § 1075(a)(1)a.');
    expect(track2028.fee?.value).toEqual({ kind: 'none' });
    expect(track2028.signatures?.value).toEqual({ kind: 'none' });
    expect(track2028.petitionDue).toBeNull();
    expect(track2028.withdrawalDeadline).toBeNull();
    expect(track2028.whereToFile?.citation.citation).toBe('14 Del. C. § 1071(b)(1)');
  });

  it('no party primary and no other track', () => {
    // The ballot lists school board candidates without a party (§ 1076(b)(1)): no primary contest
    // and no party, independent or write-in track.
    expect(rules.contests({ office: BOARD, year: 2026 }).every((c) => c.party === null)).toBe(true);
    expect(
      rules.filingTracks({
        office: BOARD,
        contest: { date: '2026-05-12', kind: 'primary', party: 'democratic' },
      }),
    ).toEqual([]);
  });

  it('no closing hour without a source', () => {
    for (const fixture of DE_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const o = fixtureOffice('DE', fixtureCase.office, fixtureCase.id);
        for (const track of rules.filingTracks({ office: o, contest: fixtureCase.contest })) {
          if (track.closesTime !== null) {
            expect(track.closesTime.citation.quote, fixtureCase.id).toContain('4:30 p.m.');
          }
        }
      }
    }
  });

  it('no year before the calendars it reproduces', () => {
    expect(() => rules.contests({ office: BOARD, year: 2021 })).toThrow(RangeError);
  });

  it('run plans pass the shared check', () => {
    for (const officeTypeId of DE_SCHOOL_RUN_PLAN_OFFICE_TYPES) {
      const plan = deSchoolsPart.runPlan(officeTypeId, 'nonpartisan', '2027-01-04');
      expect(plan, officeTypeId).not.toBeNull();
      if (plan !== null) {
        assertRunPlanTemplate(plan, 'DE');
        expect(RunPlanTemplateSchema.safeParse(plan).success).toBe(true);
      }
    }
  });

  it('run plan for a school board filer', () => {
    const plan = rules.runPlan('school-board', 'nonpartisan', '2027-01-04');
    expect(plan?.steps.map((s) => [s.id, s.when, s.anchor])).toEqual([
      ['check_eligibility', 'always', null],
      ['choose_ballot_line', 'partisan', null],
      ['collect_signatures', 'signatures', 'petition_due'],
      ['prepare_declaration', 'always', 'closes_on'],
      ['register_committee', 'always', null],
      ['pay_filing_fee', 'fee', 'closes_on'],
      ['file_paperwork', 'always', 'closes_on'],
      ['confirm_on_ballot', 'always', null],
    ]);
    expect(plan?.steps.find((s) => s.id === 'register_committee')?.note?.ruleCitation).toBe(
      '15 Del. C. § 8003(a)',
    );
  });

  it('no run plan for another track or office type', () => {
    expect(rules.runPlan('school-board', 'party_primary', '2027-01-04')).toBeNull();
    expect(rules.runPlan('school-board', null, '2027-01-04')).toBeNull();
    expect(rules.runPlan('state-house', 'party_primary', '2027-01-04')).toBeNull();
    expect(rules.runPlan('school-board', 'nonpartisan', '2021-06-01')).toBeNull();
  });

  it('no certification day is computed', () => {
    // § 1083(a) gives only a latest day for the canvass (D-322).
    expect(
      rules.certificationDate({ office: BOARD, contest: general('2026-05-12') }),
    ).not.toBeNull();
  });

  it('an unknown id is refused', () => {
    expect(() =>
      deSchoolsPart.contests({ office: { ...BOARD, schedule: 'de_other' }, year: 2026 }, () => ({
        state: 'DE',
        year: 2026,
        holidays: [],
      })),
    ).toThrow(RangeError);
  });

  it('per-seat schedules follow the Delaware Department of Elections office schedule', () => {
    const yearsFor = (templateKey: string, years: readonly number[]) =>
      years.filter(
        (year) => rules.contests({ office: { ...BOARD, templateKey }, year }).length > 0,
      );
    const RANGE = [2026, 2027, 2028, 2029, 2030, 2031, 2032, 2033, 2034, 2035];

    expect(Object.keys(DE_SCHOOL_KEY_SCHEDULES)).toHaveLength(41);

    // Brandywine: A/C in 2027, G in 2028, B/E in 2029, D/F in 2026/2030.
    expect(yearsFor('brandywine-school-board-district-a', RANGE)).toEqual([2027, 2031, 2035]);
    expect(yearsFor('brandywine-school-board-district-f', RANGE)).toEqual([2026, 2030, 2034]);
    expect(yearsFor('brandywine-school-board-district-g', RANGE)).toEqual([2028, 2032]);

    // Christina District A had a 3-year short term in 2026, then regular 4-year cycle from 2029.
    expect(yearsFor('christina-school-board-district-a', RANGE)).toEqual([2026, 2029, 2033]);
    expect(yearsFor('christina-school-board-district-c', RANGE)).toEqual([2027, 2031, 2035]);

    // Colonial District G had a 2-year short term in 2026, then regular 4-year cycle from 2028.
    expect(yearsFor('colonial-school-board-district-g', RANGE)).toEqual([2026, 2028, 2032]);

    // Red Clay District B has a 2027 unexpired-term election (YES*), then regular 2029/2033 cycle.
    expect(yearsFor('red-clay-consolidated-school-board-district-b', RANGE)).toEqual([
      2027, 2029, 2033,
    ]);
    expect(yearsFor('red-clay-consolidated-school-board-district-c', RANGE)).toEqual([
      2026, 2030, 2034,
    ]);

    // Cape Henlopen and Milford nominating areas.
    expect(yearsFor('cape-henlopen-school-board-district-a', RANGE)).toEqual([2027, 2031, 2035]);
    expect(yearsFor('milford-school-board-district-b', RANGE)).toEqual([2028, 2032]);

    // Indian River representative districts (2 seats each).
    expect(yearsFor('indian-river-school-board-district-1', RANGE)).toEqual([2027, 2029, 2033]);
    expect(yearsFor('indian-river-school-board-district-2', RANGE)).toEqual([
      2027, 2029, 2031, 2033, 2035,
    ]);
    expect(yearsFor('indian-river-school-board-district-3', RANGE)).toEqual([
      2027, 2028, 2031, 2032, 2035,
    ]);
    expect(yearsFor('indian-river-school-board-district-4', RANGE)).toEqual([
      2028, 2029, 2032, 2033,
    ]);
    expect(yearsFor('indian-river-school-board-district-5', RANGE)).toEqual([2028, 2032]);
  });
});
