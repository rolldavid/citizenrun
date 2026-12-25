// Missouri's school and education part alone (D-950): its fixtures through the shared checker with
// the federal holiday list, and its own cases worked by hand from RSMo 115.121.3, 115.127.5 (as
// H.B. 271, 2021, and H.B. 1871 and H.B. 1940, 2026, left it), 115.453(4), 162.082, 162.492.3 and
// 162.603, and the Secretary of State's 2022 to 2027 election calendars.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { MO_SCHOOLS_FIXTURES } from '../../__fixtures__/mo/schools/index.ts';
import {
  KANSAS_CITY_AT_LARGE,
  KANSAS_CITY_SUBDISTRICT,
  SCHOOL_BOARD,
  SCHOOL_BOARD_ST_CHARLES,
  SPECIAL_BOARD,
  ST_LOUIS_BOARD,
  TRUSTEE,
} from '../../__fixtures__/mo/schools/offices.ts';
import { FRIDAY, TUESDAY, WEDNESDAY, weekdayOf } from '../../dates.ts';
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
  MO_SCHOOL_APRIL,
  MO_SCHOOL_APRIL_CYCLE,
  MO_SCHOOL_CHARTER_DATE,
  MO_SCHOOL_DECLARATION,
  MO_SCHOOL_KANSAS_CITY,
  MO_SCHOOL_ST_CHARLES,
  MO_SCHOOL_ST_LOUIS_PETITION,
  MO_SCHOOL_WINDOW_2026,
  aprilElectionDay,
  moSchoolsPart,
} from './schools.ts';

/** The part alone with the federal list: a family other than the statewide one gives no holidays. */
const rules = partRulesForTest('MO', moSchoolsPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'mo.mo_school_declaration.nonpartisan',
    trackSet: MO_SCHOOL_DECLARATION,
    track: 'nonpartisan',
    rolled: {
      published: false,
      fields: [{ field: 'closesOn', weekday: TUESDAY }],
      direction: 'next_business_day',
      searchedYears: [2022, 2023, 2024, 2025, 2026, 2027],
      rollCase: { year: 2030, field: 'closesOn', unrolled: '2030-01-01', expected: '2030-01-02' },
      reason:
        'The window closes on a Tuesday: the fourteenth before the April election under the 2021 text (December 25 to 31; Christmas on a Tuesday falls in no year that text governs) and the thirteenth under the 2026 text (January 1 to 7), which moves a closing day on a holiday to the next day that is not one. No calendar of 2022 to 2027 shows a move; the first is New Year’s Day, Tuesday 1 January 2030, before the election of Tuesday 2 April 2030',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'MO',
  rules,
  fixtures: MO_SCHOOLS_FIXTURES,
  declaredRules,
  officialHosts: ['sos.mo.gov', 'revisor.mo.gov', 'www.stlouis-mo.gov'],
  // School directors and trustees file a declaration for a ballot with no party primary: no office
  // type of the family is nominated at a primary.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

type Office = typeof SCHOOL_BOARD;

function tracks(office: Office, contest: ContestRef, caseId = 'hand'): readonly TrackOut[] {
  return rules.filingTracks({ office: fixtureOffice('MO', office, caseId), contest });
}

function dates(out: readonly TrackOut[]) {
  return out.map((t) => [
    t.track,
    t.opensOn?.value ?? null,
    t.closesOn.value,
    t.closesTime?.value ?? null,
  ]);
}

function contests(office: Office, year: number) {
  return rules
    .contests({ office: fixtureOffice('MO', office, 'hand'), year })
    .map((c) => [c.date, c.kind, c.party]);
}

const APRIL_2026: ContestRef = { date: '2026-04-07', kind: 'general', party: null };

describe('MO school and education rules', () => {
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

  it('ids carry the family prefix', () => {
    // That the fragment names each of them is the expansion test's case.
    expect(moSchoolsPart.schedules).toEqual([
      MO_SCHOOL_APRIL,
      MO_SCHOOL_APRIL_CYCLE,
      MO_SCHOOL_ST_CHARLES,
      MO_SCHOOL_CHARTER_DATE,
    ]);
    expect(moSchoolsPart.trackSets).toEqual([
      MO_SCHOOL_DECLARATION,
      MO_SCHOOL_ST_LOUIS_PETITION,
      MO_SCHOOL_KANSAS_CITY,
    ]);
    for (const id of [...moSchoolsPart.schedules, ...moSchoolsPart.trackSets]) {
      expect(id.startsWith('mo_school_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of MO_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = tracks(fixtureCase.office, fixtureCase.contest, fixtureCase.id).map(
          (t) => t.track,
        );
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
        expect(kinds, fixtureCase.id).toEqual(['nonpartisan', 'write_in']);
      }
    }
    for (const office of [ST_LOUIS_BOARD, KANSAS_CITY_SUBDISTRICT, TRUSTEE, SPECIAL_BOARD]) {
      const kinds = tracks(office, APRIL_2026).map((t) => t.track);
      expect(kinds, office.templateKey).toEqual(['nonpartisan', 'write_in']);
    }
    // No primary nominates a school director: a primary contest has no track.
    expect(tracks(SCHOOL_BOARD, { date: '2026-08-04', kind: 'primary', party: null })).toEqual([]);
  });

  it('the April window counts Tuesdays', () => {
    // The 2026 April election is Tuesday 7 April: the 2021 text opens filing at 8:00 a.m. on the
    // seventeenth Tuesday before it, 9 December 2025, and closes it at 5:00 p.m. on the fourteenth,
    // 30 December 2025, as the 2026 calendar prints. The opening hour has no field (LR-2).
    const out = tracks(SCHOOL_BOARD, APRIL_2026);
    expect(dates(out)).toEqual([
      ['nonpartisan', '2025-12-09', '2025-12-30', '17:00'],
      ['write_in', null, '2026-03-27', '17:00'],
    ]);
    const [declaration] = out;
    expect(declaration?.closesOn.citation.citation).toBe('RSMo 115.127.5 (H.B. 271, 2021)');
    expect(declaration?.closesTime?.citation.quote).toContain('5:00 p.m., the fourteenth Tuesday');
    expect(declaration?.fee?.value).toEqual({ kind: 'none' });
    expect(declaration?.signatures?.value).toEqual({ kind: 'none' });
    expect(declaration?.whereToFile?.value).toBe('the school district conducting the election');
    expect(declaration?.withdrawalDeadline?.value).toBe('2026-02-10');
    expect(declaration?.withdrawalDeadline?.citation.citation).toBe('RSMo 115.127.6');
    // The 2027 election, Tuesday 6 April, falls under the 2026 text: the sixteenth Tuesday before
    // it, 15 December 2026, to the thirteenth, 5 January 2027.
    const [later] = tracks(SCHOOL_BOARD, { date: '2027-04-06', kind: 'general', party: null });
    expect([later?.opensOn?.value, later?.closesOn.value]).toEqual(['2026-12-15', '2027-01-05']);
    expect(later?.closesOn.citation).toEqual(MO_SCHOOL_WINDOW_2026);
    for (const d of ['2025-12-09', '2025-12-30', '2026-12-15', '2027-01-05']) {
      expect(weekdayOf(d), d).toBe(TUESDAY);
    }
  });

  it('a closing day on a holiday moves to the next day that is not one', () => {
    // Worked by hand: 1 April 2030 is a Monday, so the election is Tuesday 2 April 2030; the
    // thirteenth Tuesday before it is New Year's Day, 1 January 2030, and the 2026 text moves the
    // closing day to Wednesday 2 January. The opening day, the sixteenth Tuesday, is 11 December 2029.
    expect(aprilElectionDay(2030)).toBe('2030-04-02');
    const [track] = tracks(SCHOOL_BOARD, { date: '2030-04-02', kind: 'general', party: null });
    expect([track?.opensOn?.value, track?.closesOn.value]).toEqual(['2029-12-11', '2030-01-02']);
    expect(weekdayOf('2030-01-02')).toBe(WEDNESDAY);
  });

  it('the April election every year for a seven-director board', () => {
    expect(contests(SCHOOL_BOARD, 2026)).toEqual([['2026-04-07', 'general', null]]);
    expect(contests(SCHOOL_BOARD, 2027)).toEqual([['2027-04-06', 'general', null]]);
    expect(contests(SPECIAL_BOARD, 2028)).toEqual([['2028-04-04', 'general', null]]);
    const [contest] = rules.contests({
      office: fixtureOffice('MO', SCHOOL_BOARD, 'hand'),
      year: 2026,
    });
    expect(contest?.dateCitation.citation).toBe('RSMo 115.121.3');
    expect(contest?.electsOutright).toBe(false);
    expect(() =>
      rules.contests({ office: fixtureOffice('MO', SCHOOL_BOARD, 'hand'), year: 2021 }),
    ).toThrow(RangeError);
  });

  it('St. Charles County districts move to November of even-numbered years from 2028', () => {
    expect(contests(SCHOOL_BOARD_ST_CHARLES, 2026)).toEqual([['2026-04-07', 'general', null]]);
    expect(contests(SCHOOL_BOARD_ST_CHARLES, 2027)).toEqual([]);
    expect(contests(SCHOOL_BOARD_ST_CHARLES, 2028)).toEqual([['2028-11-07', 'general', null]]);
    expect(contests(SCHOOL_BOARD_ST_CHARLES, 2029)).toEqual([]);
    expect(contests(SCHOOL_BOARD_ST_CHARLES, 2030)).toEqual([['2030-11-05', 'general', null]]);
    // The November 2028 window: the sixteenth Tuesday before 7 November, 18 July, to the
    // thirteenth, 8 August.
    const [track] = tracks(SCHOOL_BOARD_ST_CHARLES, {
      date: '2028-11-07',
      kind: 'general',
      party: null,
    });
    expect([track?.opensOn?.value, track?.closesOn.value]).toEqual(['2028-07-18', '2028-08-08']);
  });

  it('no election year is guessed for a body the statute gives none', () => {
    for (const year of [2026, 2027, 2028]) {
      expect(contests(TRUSTEE, year), String(year)).toEqual([]);
      expect(contests(ST_LOUIS_BOARD, year), String(year)).toEqual([]);
      expect(contests(KANSAS_CITY_SUBDISTRICT, year), String(year)).toEqual([]);
    }
    const cycled = {
      ...TRUSTEE,
      derivedCycle: {
        first: 2024,
        every: 2,
        citation: MO_SCHOOL_WINDOW_2026,
      },
    };
    expect(contests(cycled, 2026)).toEqual([['2026-04-07', 'general', null]]);
    expect(contests(cycled, 2027)).toEqual([]);
  });

  it('a write-in declaration closes on the second Friday before the election', () => {
    // 7 April 2026 is a Tuesday: the Fridays before it are 3 April and 27 March.
    const writeIn = tracks(SCHOOL_BOARD, APRIL_2026).find((t) => t.track === 'write_in');
    expect(writeIn?.closesOn.value).toBe('2026-03-27');
    expect(weekdayOf('2026-03-27')).toBe(FRIDAY);
    expect(writeIn?.closesOn.citation.citation).toBe('RSMo 115.453(4)');
    expect(writeIn?.whereToFile?.value).toBe('the election authority');
  });

  it('St. Louis and Kansas City candidates file as their sections say', () => {
    const [stLouis] = tracks(ST_LOUIS_BOARD, APRIL_2026);
    expect(stLouis?.fee?.value).toEqual({ kind: 'fixed', cents: 10_000 });
    expect(stLouis?.fee?.citation.citation).toBe('RSMo 162.603');
    expect(stLouis?.whereToFile?.value).toBe(
      'the board of election commissioners of the city of St. Louis',
    );
    expect([stLouis?.opensOn?.value, stLouis?.closesOn.value]).toEqual([
      '2025-12-09',
      '2025-12-30',
    ]);
    // Kansas City: sixty days before an election day of the charter's, written by hand.
    const contest: ContestRef = { date: '2027-04-06', kind: 'general', party: null };
    const [sub] = tracks(KANSAS_CITY_SUBDISTRICT, contest);
    const [atLarge] = tracks(KANSAS_CITY_AT_LARGE, contest);
    expect(sub?.closesOn.value).toBe('2027-02-05');
    expect(sub?.opensOn).toBeNull();
    expect(sub?.signatures?.value).toEqual({ kind: 'fixed', count: 250 });
    expect(atLarge?.signatures?.value).toEqual({ kind: 'fixed', count: 500 });
    expect(atLarge?.signatures?.citation.citation).toBe('RSMo 162.492.3');
  });

  it('trustees and special board members file with their board secretary', () => {
    const [trustee] = tracks(TRUSTEE, APRIL_2026);
    expect(trustee?.whereToFile?.value).toBe('the secretary of the board of trustees');
    expect(trustee?.whereToFile?.citation.citation).toBe('RSMo 178.840.2');
    const [special] = tracks(SPECIAL_BOARD, APRIL_2026);
    expect(special?.whereToFile?.citation.citation).toBe('RSMo 162.910');
  });

  it('no certification date is read', () => {
    expect(
      rules.certificationDate({
        office: fixtureOffice('MO', SCHOOL_BOARD, 'hand'),
        contest: APRIL_2026,
      }),
    ).not.toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(moSchoolsPart.runPlanOfficeTypes).toEqual(['school-board', 'community-college-board']);
    for (const officeType of moSchoolsPart.runPlanOfficeTypes) {
      const template = rules.runPlan(officeType, 'nonpartisan', '2025-12-09');
      expect(template, officeType).not.toBeNull();
      if (template !== null) {
        expect(() => {
          assertRunPlanTemplate(template, 'MO');
        }).not.toThrow();
        expect(template.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
          ['check_eligibility', 'always', null, []],
          ['choose_ballot_line', 'partisan', null, []],
          ['collect_signatures', 'signatures', 'petition_due', ['petition']],
          ['prepare_declaration', 'always', 'closes_on', ['declaration']],
          ['pay_filing_fee', 'fee', 'closes_on', []],
          ['file_paperwork', 'always', 'closes_on', []],
          ['confirm_on_ballot', 'always', null, []],
        ]);
      }
    }
    expect(
      rules.runPlan('school-board', 'nonpartisan', '2025-12-09')?.steps[0]?.note?.ruleCitation,
    ).toBe('RSMo 162.291');
    const trustee = rules.runPlan('community-college-board', 'nonpartisan', '2025-12-09');
    expect(trustee?.steps[0]?.note?.ruleCitation).toBe('RSMo 178.820.5');
    expect(trustee?.steps[5]?.note?.ruleCitation).toBe('RSMo 178.840.2');
    // No other track, type or earlier text has a plan.
    expect(rules.runPlan('school-board', 'write_in', '2025-12-09')).toBeNull();
    expect(rules.runPlan('school-board', null, '2025-12-09')).toBeNull();
    expect(rules.runPlan('school-board', 'nonpartisan', '2020-12-09')).toBeNull();
    expect(rules.runPlan('county-commission', 'nonpartisan', '2025-12-09')).toBeNull();
  });

  it('no computed 2028 date in a fixture', () => {
    // The wave-dates row of MO (2027-12-14, computed from RSMo 115.127.5) and any 2028 date are
    // never fixtures (D-380).
    for (const fixture of MO_SCHOOLS_FIXTURES) {
      const text = JSON.stringify(fixture);
      expect(/2028-/.test(text), fixture.source.url).toBe(false);
      expect(text.includes('2027-12-14'), fixture.source.url).toBe(false);
    }
  });
});
