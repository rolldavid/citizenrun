// Oklahoma's school and education part alone (D-951): its fixtures through the shared checker with
// the federal holidays (the family gives none of the state's), and its own cases worked by hand
// from 26 O.S. §§ 1-101 to 1-103, 5-110, 5-112, 5-115, 7-136, 13A-103 and 13A-105.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  OK_SCHOOLS_DECLARED_RULES,
  OK_SCHOOLS_FIXTURES,
} from '../../__fixtures__/ok/schools/index.ts';
import { BOARD_MEMBER, SUPERINTENDENT } from '../../__fixtures__/ok/schools/offices.ts';
import { FRIDAY, MONDAY, TUESDAY, WEDNESDAY, weekdayOf } from '../../dates.ts';
import {
  checkCitesStatute,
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
  OK_SCHOOL_BOARD,
  OK_SCHOOL_NONPARTISAN,
  OK_SCHOOL_PARTISAN,
  OK_SCHOOL_SUPERINTENDENT,
  okSchoolsPart,
} from './schools.ts';

const rules = partRulesForTest('OK', okSchoolsPart);

const suite: StateSuiteInput = {
  state: 'OK',
  rules,
  fixtures: OK_SCHOOLS_FIXTURES,
  declaredRules: OK_SCHOOLS_DECLARED_RULES,
  officialHosts: ['oklahoma.gov', 'oklegislature.gov'],
  partisanOfficeTypes: ['state-education-board'],
  partyPrimaryExempt: false,
};

const board = (id = 'board'): OfficeRef => fixtureOffice('OK', BOARD_MEMBER, id);
const superintendent = (id = 'superintendent'): OfficeRef =>
  fixtureOffice('OK', SUPERINTENDENT, id);

function tracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  return rules.filingTracks({ office, contest });
}

describe('OK school and education rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(async () => {
      expect([
        ...checkMatchesCalendar(suite),
        ...checkCitesStatute(suite),
        ...checkValidFrom(suite),
        ...checkThreeYearsAndRoll(suite),
        ...checkOfficialSource(suite),
        ...checkPartyAndIndependent(suite),
        ...(await checkZoneProof(suite)),
      ]).toEqual([]);
    });
  });

  // That each id is named by an entry of data/templates/ok/schools.yaml is asserted in
  // pipeline/stages/pilots/ok.schools.test.ts, which reads the fragment.
  it('ids carry the family prefix', () => {
    expect(okSchoolsPart.schedules).toEqual([OK_SCHOOL_BOARD, OK_SCHOOL_SUPERINTENDENT]);
    expect(okSchoolsPart.trackSets).toEqual([OK_SCHOOL_NONPARTISAN, OK_SCHOOL_PARTISAN]);
    for (const id of [...okSchoolsPart.schedules, ...okSchoolsPart.trackSets]) {
      expect(id.startsWith('ok_school_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of OK_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const office = fixtureOffice('OK', fixtureCase.office, fixtureCase.id);
        const kinds = tracks(office, fixtureCase.contest).map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
        expect(kinds.length, fixtureCase.id).toBe(1);
      }
    }
  });

  it('school boards file in December', () => {
    // 2028: the first Monday in December 2027 is December 6; filing closes Wednesday December 8 at
    // 5:00 p.m., and a candidate may withdraw until Friday December 10. The primary is the second
    // Tuesday in February (February 1 and 8, so the 8th) and the general the first Tuesday of April
    // (April 4).
    expect(
      rules
        .contests({ office: board(), year: 2028 })
        .map((c) => [c.date, c.kind, c.party, c.electsOutright]),
    ).toEqual([
      ['2028-02-08', 'primary', null, true],
      ['2028-04-04', 'general', null, false],
    ]);
    const [track] = tracks(board(), { date: '2028-02-08', kind: 'primary', party: null });
    expect(track?.track).toBe('nonpartisan');
    expect(track?.opensOn?.value).toBe('2027-12-06');
    expect(weekdayOf('2027-12-06')).toBe(MONDAY);
    expect(track?.closesOn.value).toBe('2027-12-08');
    expect(weekdayOf('2027-12-08')).toBe(WEDNESDAY);
    expect(track?.closesTime?.value).toBe('17:00');
    expect(track?.withdrawalDeadline?.value).toBe('2027-12-10');
    expect(weekdayOf('2027-12-10')).toBe(FRIDAY);
    expect(track?.opensOn?.citation.citation).toBe('26 O.S. § 13A-105');
    expect(track?.fee?.value).toEqual({ kind: 'none' });
    expect(track?.signatures?.value).toEqual({ kind: 'none' });
    expect(track?.whereToFile?.value).toMatch(/county election board/);
    // The April general takes no second filing.
    expect(tracks(board(), { date: '2028-04-04', kind: 'general', party: null })).toEqual([]);
  });

  it('every year elects a board', () => {
    for (const year of [2026, 2027, 2028, 2029]) {
      const contests = rules.contests({ office: board(), year });
      expect(
        contests.map((c) => c.kind),
        String(year),
      ).toEqual(['primary', 'general']);
      expect(contests.map((c) => weekdayOf(c.date))).toEqual([TUESDAY, TUESDAY]);
    }
  });

  it('the superintendent is elected every fourth year', () => {
    expect(rules.contests({ office: superintendent(), year: 2027 })).toEqual([]);
    expect(rules.contests({ office: superintendent(), year: 2028 })).toEqual([]);
    // 2030: primaries Tuesday June 18, runoff primaries Tuesday August 27 (August 6, 13, 20, 27),
    // general Tuesday November 5.
    expect(
      rules
        .contests({ office: superintendent(), year: 2030 })
        .map((c) => [c.date, c.kind, c.party]),
    ).toEqual([
      ['2030-06-18', 'primary', 'democratic'],
      ['2030-06-18', 'primary', 'libertarian'],
      ['2030-06-18', 'primary', 'republican'],
      ['2030-08-27', 'primary_runoff', 'democratic'],
      ['2030-08-27', 'primary_runoff', 'libertarian'],
      ['2030-08-27', 'primary_runoff', 'republican'],
      ['2030-11-05', 'general', null],
    ]);
  });

  it('a runoff takes no filing', () => {
    for (const contest of rules.contests({ office: superintendent(), year: 2026 })) {
      expect(tracks(superintendent(), contest).length, `${contest.kind} ${contest.date}`).toBe(
        contest.kind === 'primary_runoff' ? 0 : 1,
      );
    }
  });

  it('the superintendent pays the fee or files a petition', () => {
    const [track] = tracks(superintendent(), {
      date: '2026-06-16',
      kind: 'primary',
      party: 'democratic',
    });
    expect(track?.fee?.value).toEqual({ kind: 'fixed', cents: 100_000 });
    expect(track?.signatures?.value).toEqual({ kind: 'none' });
    expect(track?.alternatives.map((a) => a.signatures.value)).toEqual([
      { kind: 'percent_of_registered', percent: 2 },
    ]);
    // April 3, 2026 is a Friday; the second business day after it is Tuesday April 7.
    expect(track?.withdrawalDeadline?.value).toBe('2026-04-07');
    expect(track?.whereToFile?.value).toBe('the Secretary of the State Election Board');
  });

  it('state results are certified on the Tuesday after', () => {
    expect(
      rules.certificationDate({
        office: superintendent(),
        contest: { date: '2026-11-03', kind: 'general', party: null },
      })?.value,
    ).toBe('2026-11-10');
    expect(
      rules.certificationDate({
        office: board(),
        contest: { date: '2026-04-07', kind: 'general', party: null },
      })?.value,
    ).toBe('2026-04-10');
  });

  it('no closing hour without a source', () => {
    for (const fixture of OK_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const office = fixtureOffice('OK', fixtureCase.office, fixtureCase.id);
        for (const track of tracks(office, fixtureCase.contest)) {
          expect(track.closesTime, fixtureCase.id).not.toBeNull();
          expect(track.closesTime?.citation.quote, fixtureCase.id).toMatch(/5:00 [pP]\.[mM]\./);
        }
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(okSchoolsPart.runPlanOfficeTypes).toEqual(['school-board', 'state-education-board']);
    for (const [type, track] of [
      ['school-board', 'nonpartisan'],
      ['state-education-board', 'party_primary'],
      ['state-education-board', 'independent'],
    ] as const) {
      const t = rules.runPlan(type, track, '2027-12-06');
      expect(t, `${type} ${track}`).not.toBeNull();
      if (t !== null) {
        expect(() => {
          assertRunPlanTemplate(t, 'OK');
        }).not.toThrow();
      }
    }
    expect(rules.runPlan('school-board', 'party_primary', '2027-12-06')).toBeNull();
    expect(rules.runPlan('university-regent', 'nonpartisan', '2027-12-06')).toBeNull();
  });

  it('run plan for a school board filer', () => {
    const t = rules.runPlan('school-board', 'nonpartisan', '2027-12-06');
    expect(t?.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['register_committee', null],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    expect(t?.steps.find((s) => s.id === 'prepare_declaration')?.note?.ruleCitation).toBe(
      '26 O.S. § 13A-105',
    );
    expect(t?.steps.find((s) => s.id === 'register_committee')?.note?.quote).toMatch(
      /within 10 days after a candidate has accepted or spent more than \$1,000/,
    );
  });

  it('no computed date in a fixture', () => {
    // D-380: Oklahoma's first_2028_window_opens of data/wave-dates.yaml is 2027-12-06, computed from
    // § 13A-105 (basis computed_from_statute); no fixture holds it or any 2028 date.
    for (const fixture of OK_SCHOOLS_FIXTURES) {
      const text = JSON.stringify(fixture);
      expect(text, fixture.source.url).not.toContain('2027-12-06');
      expect(text, fixture.source.url).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});
