// Indiana's school and education part alone (D-950): its fixtures through the shared checker with
// the federal holiday list, and its own cases worked by hand from IC 3-8-2.5-4 as SEA 177
// (P.L. 34-2023) left it, IC 3-5-4-1.5 and the Election Division's 2024 and 2026 guides.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { IN_SCHOOLS_FIXTURES } from '../../__fixtures__/in/schools/index.ts';
import { SCHOOL_BOARD, SCHOOL_BOARD_CENTRAL } from '../../__fixtures__/in/schools/offices.ts';
import { THURSDAY, TUESDAY, weekdayOf } from '../../dates.ts';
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
  IN_SCHOOL_GENERAL,
  IN_SCHOOL_PETITION,
  IN_SCHOOL_TEXT_FROM,
  IN_SCHOOL_WINDOW,
  inSchoolsPart,
} from './schools.ts';

/** The part alone with the federal list: a family other than the statewide one gives no holidays. */
const rules = partRulesForTest('IN', inSchoolsPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'in.in_school_petition.nonpartisan',
    trackSet: IN_SCHOOL_PETITION,
    track: 'nonpartisan',
    years: {
      newRegime: true,
      since: IN_SCHOOL_TEXT_FROM,
      statute: IN_SCHOOL_WINDOW,
      fields: ['opensOn', 'closesOn'],
      reason:
        'SEA 177 (P.L. 34-2023) moved the school board petition window to the weeks after the primary from 1 July 2023; its first general elections are 2024 and 2026, and 2028 is not yet published',
    },
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'The window opens 14 days after the primary (a Tuesday from 2 to 8 May): a Tuesday from 16 to 22 May; it closes 30 days later, a Thursday from 15 to 21 June. Memorial Day is a Monday and no holiday of IC 1-1-9 falls from 15 to 22 May or from 15 to 21 June; under the federal list the module moves Juneteenth on a Thursday (19 June 2036) to the Friday',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'IN',
  rules,
  fixtures: IN_SCHOOLS_FIXTURES,
  declaredRules,
  officialHosts: ['in.gov', 'www.scstatehouse.gov'],
  // School board candidates show a party on the ballot (IC 3-8-2.5-2.5) but no party nominates
  // them at a primary: each files a petition of nomination (IC 3-8-2.5-2), so the type has no
  // party-primary filer and is left out here, as an office nominated outside a primary is.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function tracks(office: typeof SCHOOL_BOARD, contest: ContestRef, caseId = 'hand') {
  return rules.filingTracks({ office: fixtureOffice('IN', office, caseId), contest });
}

function dates(out: readonly TrackOut[]) {
  return out.map((t) => [
    t.track,
    t.opensOn?.value ?? null,
    t.closesOn.value,
    t.closesTime?.value ?? null,
    t.withdrawalDeadline?.value ?? null,
  ]);
}

const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

describe('IN school and education rules', () => {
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
    expect(inSchoolsPart.schedules).toEqual([IN_SCHOOL_GENERAL]);
    expect(inSchoolsPart.trackSets).toEqual([IN_SCHOOL_PETITION]);
    for (const id of [...inSchoolsPart.schedules, ...inSchoolsPart.trackSets]) {
      expect(id.startsWith('in_school_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of IN_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = tracks(fixtureCase.office, fixtureCase.contest, fixtureCase.id).map(
          (t) => t.track,
        );
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
        expect(kinds, fixtureCase.id).toEqual(['nonpartisan']);
      }
    }
    // No primary nominates a school board candidate: a primary contest has no track.
    expect(tracks(SCHOOL_BOARD, { date: '2026-05-05', kind: 'primary', party: null })).toEqual([]);
  });

  it('school boards file a nonpartisan petition', () => {
    // The 2026 primary is Tuesday 5 May: the window opens 14 days later, Tuesday 19 May, and closes
    // at noon 30 days after that, Thursday 18 June; withdrawal closes at noon on 15 July.
    const out = tracks(SCHOOL_BOARD, GENERAL_2026);
    expect(dates(out)).toEqual([
      ['nonpartisan', '2026-05-19', '2026-06-18', '12:00', '2026-07-15'],
    ]);
    const [track] = out;
    expect(track?.opensOn?.citation.citation).toBe('IC 3-8-2.5-4 (SEA 177, P.L. 34-2023)');
    expect(track?.closesTime?.citation.quote).toContain('end at noon');
    expect(track?.whereToFile?.citation.citation).toBe('IC 3-8-2-6');
    // The signature count is the corporation's organization law's, which the office does not carry;
    // no fee is read.
    expect(track?.signatures).toBeNull();
    expect(track?.fee?.value).toEqual({ kind: 'none' });
    expect(track?.petitionOpens?.value).toBe('2026-05-19');
    expect(track?.petitionDue?.value).toBe('2026-06-18');
    expect(track?.alternatives).toEqual([]);
  });

  it('the window counts from the primary', () => {
    // Worked by hand: 2024's primary is 7 May (21 May to 20 June); 2030's is 7 May (21 May to 20
    // June); 2032's is 4 May (18 May to 17 June). Always a Tuesday to a Thursday.
    for (const [general, opens, closes] of [
      ['2024-11-05', '2024-05-21', '2024-06-20'],
      ['2030-11-05', '2030-05-21', '2030-06-20'],
      ['2032-11-02', '2032-05-18', '2032-06-17'],
    ] as const) {
      const [track] = tracks(SCHOOL_BOARD, { date: general, kind: 'general', party: null });
      expect([track?.opensOn?.value, track?.closesOn.value], general).toEqual([opens, closes]);
      expect(weekdayOf(opens)).toBe(TUESDAY);
      expect(weekdayOf(closes)).toBe(THURSDAY);
    }
  });

  it('a last day the office is closed moves to the next day it is open', () => {
    // No published year shows it; worked by hand with a calendar that makes the 2026 closing day,
    // Thursday 18 June, a holiday: IC 3-5-4-1.5 moves it to Friday 19 June. The withdrawal day of
    // 2028, 15 July, is a Saturday and moves to Monday 17 July.
    const closed = partRulesForTest('IN', inSchoolsPart, (year) => ({
      state: 'IN',
      year,
      holidays:
        year === 2026
          ? [
              {
                date: '2026-06-18',
                name: 'test holiday',
                citation: {
                  citation: 'test',
                  sourceUrl: 'https://www.in.gov/spd/benefits/state-holidays/',
                  quote: 'test',
                  validFrom: '2023-07-01',
                  validTo: null,
                },
              },
            ]
          : [],
    }));
    const [track] = closed.filingTracks({
      office: fixtureOffice('IN', SCHOOL_BOARD, 'hand'),
      contest: GENERAL_2026,
    });
    expect(track?.closesOn.value).toBe('2026-06-19');
    expect(track?.closesOn.citation.citation).toBe('IC 3-5-4-1.5');
    expect(track?.opensOn?.value).toBe('2026-05-19');
    const [later] = tracks(SCHOOL_BOARD, { date: '2028-11-07', kind: 'general', party: null });
    expect(later?.withdrawalDeadline?.value).toBe('2028-07-17');
    expect(later?.withdrawalDeadline?.citation.citation).toBe('IC 3-5-4-1.5');
  });

  it('a Central county keeps local dates', () => {
    // Deadlines are local dates (00 section 4.3): Lake County, on Central time, files on the same days.
    expect(dates(tracks(SCHOOL_BOARD_CENTRAL, GENERAL_2026))).toEqual(
      dates(tracks(SCHOOL_BOARD, GENERAL_2026)),
    );
  });

  it('the general only in the years the office cycle names', () => {
    const board = fixtureOffice('IN', SCHOOL_BOARD, 'hand');
    expect(rules.contests({ office: board, year: 2026 }).map((c) => [c.date, c.kind])).toEqual([
      ['2026-11-03', 'general'],
    ]);
    expect(rules.contests({ office: board, year: 2028 }).map((c) => [c.date, c.kind])).toEqual([
      ['2028-11-07', 'general'],
    ]);
    expect(rules.contests({ office: board, year: 2027 })).toEqual([]);
    const [general] = rules.contests({ office: board, year: 2026 });
    expect(general?.party).toBeNull();
    expect(general?.electsOutright).toBe(false);
    expect(general?.dateCitation.citation).toBe('IC 3-10-2-1');
    // Without a restricting derived cycle, school boards elect in every even-numbered year (IC 20-23-4-29.1).
    const biennial = fixtureOffice('IN', { ...SCHOOL_BOARD, derivedCycle: null }, 'hand');
    expect(rules.contests({ office: biennial, year: 2026 }).map((c) => c.date)).toEqual([
      '2026-11-03',
    ]);
    expect(rules.contests({ office: biennial, year: 2027 })).toEqual([]);
    expect(rules.contests({ office: biennial, year: 2028 }).map((c) => c.date)).toEqual([
      '2028-11-07',
    ]);
    // A cycle on the odd years names no general election.
    const odd = fixtureOffice(
      'IN',
      {
        ...SCHOOL_BOARD,
        derivedCycle: { first: 2025, every: 2, citation: IN_SCHOOL_WINDOW },
      },
      'hand',
    );
    expect(rules.contests({ office: odd, year: 2027 })).toEqual([]);
    expect(() => rules.contests({ office: board, year: 2022 })).toThrow(RangeError);
  });

  it('no certification date is read', () => {
    expect(
      rules.certificationDate({
        office: fixtureOffice('IN', SCHOOL_BOARD, 'hand'),
        contest: GENERAL_2026,
      }),
    ).not.toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(inSchoolsPart.runPlanOfficeTypes).toEqual(['school-board']);
    const template = rules.runPlan('school-board', 'nonpartisan', '2026-05-19');
    expect(template).not.toBeNull();
    if (template !== null) {
      expect(() => {
        assertRunPlanTemplate(template, 'IN');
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
      expect(template.steps[1]?.note?.ruleCitation).toBe('IC 3-8-2.5-2.5');
      expect(template.steps[3]?.note?.ruleCitation).toBe('IC 3-8-2.5-2; IC 3-5-7-5');
    }
    // No other track is filed for a school board, no other type is this part's, and no plan is
    // given before the text took effect.
    expect(rules.runPlan('school-board', 'party_primary', '2026-05-19')).toBeNull();
    expect(rules.runPlan('school-board', 'write_in', '2026-05-19')).toBeNull();
    expect(rules.runPlan('school-board', null, '2026-05-19')).toBeNull();
    expect(rules.runPlan('school-board', 'nonpartisan', '2022-05-19')).toBeNull();
    expect(rules.runPlan('county-commission', 'nonpartisan', '2026-05-19')).toBeNull();
  });

  it('no computed date in a fixture', () => {
    // The wave-dates row of IN (2028-01-05, computed from statute) and any 2028 date are never
    // fixtures (D-380).
    for (const fixture of IN_SCHOOLS_FIXTURES) {
      const text = JSON.stringify(fixture);
      expect(/2028-/.test(text), fixture.source.url).toBe(false);
    }
  });
});
