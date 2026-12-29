// South Dakota's school and education part alone (D-951): its fixtures through the shared checker
// with the federal holiday list, and its own cases worked by hand from SDCL 13-7-6, 13-7-7, 13-7-10
// and the Secretary of State's 2026 and 2027 city and school election calendars.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { SD_SCHOOLS_FIXTURES } from '../../__fixtures__/sd/schools/index.ts';
import { SCHOOL_BOARD } from '../../__fixtures__/sd/schools/offices.ts';
import {
  MONDAY,
  TUESDAY,
  addDays,
  federalHolidays,
  isBusinessDay,
  novemberElectionDay,
  nthWeekdayOfMonth,
  weekdayOf,
} from '../../dates.ts';
import {
  checkCitesStatute,
  checkCyclesPresent,
  checkMatchesCalendar,
  checkOfficialSource,
  checkThreeYearsAndRoll,
  checkValidFrom,
  checkZoneProof,
  fixtureOffice,
} from '../../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, IsoDate, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  SD_SCHOOL_BOARD,
  SD_SCHOOL_NONPARTISAN,
  schoolElectionOptions,
  sdSchoolsPart,
} from './schools.ts';

/** The part alone with the federal list: a family other than the statewide one gives no holidays. */
const rules = partRulesForTest('SD', sdSchoolsPart);

/**
 * The fixtures hold contests only: the schedule gives no contest, so no fixture case exercises a
 * track and no rule is declared (PIPE-rules-fixtures rule 5). The petition deadlines are the
 * hand-worked cases below.
 */
const declaredRules: readonly RuleDeclaration[] = [];

const suite: StateSuiteInput = {
  state: 'SD',
  rules,
  fixtures: SD_SCHOOLS_FIXTURES,
  declaredRules,
  officialHosts: ['sdsos.gov', 'sdlegislature.gov', 'www.scstatehouse.gov'],
  // School elections carry no party affiliation on the ballot (13-7-13).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

const board = fixtureOffice('SD', SCHOOL_BOARD, 'hand');

function general(date: IsoDate): ContestRef {
  return { date, kind: 'general', party: null };
}

function tracks(contest: ContestRef): readonly TrackOut[] {
  return rules.filingTracks({ office: board, contest });
}

function dates(out: readonly TrackOut[]) {
  return out.map((t) => [
    t.track,
    t.petitionOpens?.value ?? null,
    t.closesOn.value,
    t.closesTime?.value ?? null,
    t.withdrawalDeadline?.value ?? null,
  ]);
}

describe('SD school and education rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(async () => {
      expect([
        ...checkMatchesCalendar(suite),
        ...checkCitesStatute(suite),
        ...checkValidFrom(suite),
        ...checkThreeYearsAndRoll(suite),
        ...checkOfficialSource(suite),
        ...checkCyclesPresent(suite),
        ...(await checkZoneProof(suite)),
      ]).toEqual([]);
    });
  });

  it('ids carry the family prefix', () => {
    // That the fragment names each of them is the expansion test's case.
    expect(sdSchoolsPart.schedules).toEqual([SD_SCHOOL_BOARD]);
    expect(sdSchoolsPart.trackSets).toEqual([SD_SCHOOL_NONPARTISAN]);
    for (const id of [...sdSchoolsPart.schedules, ...sdSchoolsPart.trackSets]) {
      expect(id.startsWith('sd_school_'), id).toBe(true);
    }
  });

  it('school boards have no computed election', () => {
    // Each board picks the June or the November day by resolution every year (13-7-10).
    for (let year = 2024; year <= 2028; year++) {
      expect(rules.contests({ office: board, year }), String(year)).toEqual([]);
    }
  });

  it('one-of-two-days school election options for 2027 without fixing either day', () => {
    const options = schoolElectionOptions(2027);
    expect(
      options.map((o) => [
        o.season,
        o.electionDate,
        o.petitionOpens.value,
        o.closesOn.value,
        o.closesTime.value,
        o.withdrawalDeadline.value,
        o.unopposedNoElection,
      ]),
    ).toEqual([
      ['june', '2027-06-08', '2027-01-01', '2027-03-16', '17:00', '2027-03-18', true],
      ['november', '2027-11-02', '2027-06-01', '2027-08-17', '17:00', '2027-08-19', true],
    ]);
    expect(options[0]?.choiceDeadlineNote).toContain('first meeting after January 1');
    expect(schoolElectionOptions(2025)).toEqual([]);
  });

  it('the June 2026 petition under the seventy-day text', () => {
    // 2 June 2026 less 70 days is Tuesday 24 March; four months before is 2 February; a candidate
    // withdraws by the filing deadline. The 2026 city and school calendar prints "February 2nd" and
    // "(Tuesday) March 24th @ 5:00 PM" in its June 2, 2026 column.
    const out = tracks(general('2026-06-02'));
    expect(dates(out)).toEqual([
      ['nonpartisan', '2026-02-02', '2026-03-24', '17:00', '2026-03-24'],
    ]);
    const [track] = out;
    expect(track?.closesOn.citation.citation).toBe(
      'SDCL 13-7-6 (SL 2025, ch 40, § 14; struck by SL 2026, ch 35, § 7)',
    );
    expect(track?.closesOn.citation.validTo).toBe('2026-06-30');
    expect(track?.petitionDue?.value).toBe('2026-03-24');
    expect(track?.opensOn).toBeNull();
  });

  it('the November 2026 petition under the third-Tuesday text', () => {
    // From 1 July 2026: the third Tuesday of August 2026 is the 18th (the calendar's "(Tuesday)
    // August 18th @ 5:00 PM"); circulation from 1 June; withdrawal by Thursday 20 August (13-7-7).
    const out = tracks(general('2026-11-03'));
    expect(dates(out)).toEqual([
      ['nonpartisan', '2026-06-01', '2026-08-18', '17:00', '2026-08-20'],
    ]);
    expect(out[0]?.closesOn.citation.citation).toBe('SDCL 13-7-6 (SL 2026, ch 35, § 7)');
  });

  it('the 2027 petitions match the 2027 calendar', () => {
    // The 2027 calendar: schools from January 1 and June 1; "File: March 16 by 5 PM local",
    // "Withdraw: March 18"; "File: August 17", "Withdraw: August 19".
    expect(dates(tracks(general('2027-06-08')))).toEqual([
      ['nonpartisan', '2027-01-01', '2027-03-16', '17:00', '2027-03-18'],
    ]);
    expect(dates(tracks(general('2027-11-02')))).toEqual([
      ['nonpartisan', '2027-06-01', '2027-08-17', '17:00', '2027-08-19'],
    ]);
  });

  it('the petition is filed with the business manager with twenty signers', () => {
    const [track] = tracks(general('2027-06-08'));
    expect(track?.signatures?.value).toEqual({ kind: 'fixed', count: 20 });
    expect(track?.whereToFile?.value).toBe('the business manager of the school district');
    expect(track?.whereToFile?.citation.citation).toBe('SDCL 13-7-6');
    // 13-7-6 names no filing fee and no alternative to the petition.
    expect(track?.fee?.value).toEqual({ kind: 'none' });
    expect(track?.alternatives).toEqual([]);
  });

  it('one track of each kind and no write-in track', () => {
    for (const date of ['2026-06-02', '2026-11-03', '2027-06-08', '2027-11-02', '2028-06-06']) {
      const kinds = tracks(general(date)).map((t) => t.track);
      expect(kinds, date).toEqual(['nonpartisan']);
    }
  });

  it('only the two days of 13-7-10 from 2026 have a petition', () => {
    expect(tracks(general('2026-04-14'))).toEqual([]);
    expect(tracks({ date: '2026-06-02', kind: 'primary', party: null })).toEqual([]);
    // The text before 2026 is not read: nothing is answered for it.
    expect(tracks(general('2025-11-04'))).toEqual([]);
  });

  it('the third-Tuesday deadline never meets a holiday', () => {
    // The third Tuesday of March falls from the 15th to the 21st and of August from the 15th to the
    // 21st; no holiday of the federal list (nor of SDCL 1-5-1, whose fixed days are 1 January,
    // 19 June, 4 July, 11 November and 25 December) can fall in those weeks.
    for (let year = 2027; year <= 2060; year++) {
      const june = addDays(nthWeekdayOfMonth(year, 6, MONDAY, 1), 1);
      for (const [day, month] of [
        [june, '-03-'],
        [novemberElectionDay(year), '-08-'],
      ] as const) {
        const [track] = tracks(general(day));
        const closes = track?.closesOn.value ?? '';
        expect(closes.slice(4, 8), day).toBe(month);
        expect(weekdayOf(closes), day).toBe(TUESDAY);
        expect(Number(closes.slice(8)), day).toBeGreaterThanOrEqual(15);
        expect(Number(closes.slice(8)), day).toBeLessThanOrEqual(21);
        expect(
          isBusinessDay(closes, { state: 'SD', year, holidays: federalHolidays(year) }),
          closes,
        ).toBe(true);
      }
    }
  });

  it('school boards canvass by the second Monday of the following month under SDCL 13-8-10', () => {
    const june = rules.certificationDate({ office: board, contest: general('2027-06-08') });
    expect(june?.value).toBe('2027-07-12');
    expect(june?.citation.citation).toBe('SDCL §§ 13-7-18, 13-8-10');
    const nov = rules.certificationDate({ office: board, contest: general('2026-11-03') });
    expect(nov?.value).toBe('2026-12-14');
  });

  it('run plans pass the shared check', () => {
    expect(sdSchoolsPart.runPlanOfficeTypes).toEqual(['school-board']);
    const template = rules.runPlan('school-board', 'nonpartisan', '2027-01-01');
    expect(template).not.toBeNull();
    if (template !== null) {
      expect(() => {
        assertRunPlanTemplate(template, 'SD');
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
      expect(template.steps[3]?.note?.ruleCitation).toBe('SDCL 13-7-6');
    }
    expect(rules.runPlan('school-board', 'party_primary', '2027-01-01')).toBeNull();
    expect(rules.runPlan('school-board', 'write_in', '2027-01-01')).toBeNull();
    expect(rules.runPlan('school-board', 'nonpartisan', '2025-06-01')).toBeNull();
    expect(rules.runPlan('state-house', 'nonpartisan', '2027-01-01')).toBeNull();
  });

  it('an id the part does not own throws', () => {
    expect(() =>
      sdSchoolsPart.contests({ office: { ...board, schedule: 'sd_other' }, year: 2027 }, (year) =>
        rules.holidays(year),
      ),
    ).toThrow(RangeError);
    expect(() =>
      sdSchoolsPart.filingTracks(
        { office: { ...board, trackSet: 'sd_other' }, contest: general('2027-06-08') },
        (year) => rules.holidays(year),
      ),
    ).toThrow(RangeError);
  });

  it('no computed date in a fixture', () => {
    // Research's computed 2028 windows are never fixtures (D-380).
    for (const fixture of SD_SCHOOLS_FIXTURES) {
      expect(/2028-/.test(JSON.stringify(fixture)), fixture.source.url).toBe(false);
    }
  });
});
