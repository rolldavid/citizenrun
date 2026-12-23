import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  CIRCUIT_COURT_JUDGE,
  DISTRICT_COURT_JUDGE,
  SUPREME_COURT_JUSTICE,
  WY_COURTS_DECLARED_RULES,
  WY_COURTS_FIXTURES,
} from '../../__fixtures__/wy/courts/index.ts';
import { weekdayOf } from '../../dates.ts';
import {
  checkCitesStatute,
  checkMatchesCalendar,
  checkThreeYearsAndRoll,
  checkValidFrom,
  fixtureOffice,
  runStateRulesSuite,
} from '../../testing/check-fixtures.ts';
import type { StateSuiteInput } from '../../testing/check-fixtures.ts';
import { federalHolidayCalendar, partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { wyRules } from '../wy.ts';
import {
  FIRST_SERVED_DATE,
  WY_COURT_MAGISTRATE,
  WY_COURT_OFFICE_TYPES,
  WY_COURT_RETENTION,
  WY_COURT_RETENTION_PLAN,
  declarationCloses,
  declarationOpens,
  monthsBefore,
  wyCourtsPart,
} from './courts.ts';
import { wyHolidays } from './holidays.ts';

/**
 * The part alone with the federal holidays: the declaration's first day is a Sunday in early May
 * and its last a Monday in early August, and no holiday of the federal list or of W.S. 8-4-101
 * falls on the days a roll reaches, so no case waits for the state's own list.
 */
const rules = partRulesForTest('WY', wyCourtsPart);
const holidays = federalHolidayCalendar('WY');

const suite: StateSuiteInput = {
  state: 'WY',
  rules,
  fixtures: WY_COURTS_FIXTURES,
  declaredRules: WY_COURTS_DECLARED_RULES,
  officialHosts: ['sos.wyo.gov', 'wyoleg.gov'],
  // Every justice and judge stands for retention on a nonpartisan ballot: no partisan court office.
  partisanOfficeTypes: [],
  partyPrimaryExempt: true,
};

describe('the courts part alone', () => {
  runStateRulesSuite(suite);
});

const supreme: OfficeRef = fixtureOffice('WY', SUPREME_COURT_JUSTICE, 'supreme court');
const district: OfficeRef = fixtureOffice('WY', DISTRICT_COURT_JUDGE, 'district court');
const circuit: OfficeRef = fixtureOffice('WY', CIRCUIT_COURT_JUDGE, 'circuit court');
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'retention', party: null };
const ALL_TRACKS: (TrackKind | null)[] = [
  'incumbent',
  'party_primary',
  'independent',
  'nonpartisan',
  'write_in',
  null,
];

/** A full-time circuit court magistrate, as the fragment's county extension entry writes it. */
const magistrate: OfficeRef = {
  state: 'WY',
  templateKey: 'circuit-court-magistrate',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'county',
  countyGeoid: '56003',
  partisan: false,
  schedule: WY_COURT_RETENTION,
  trackSet: WY_COURT_MAGISTRATE,
  staggerGroup: null,
  termYears: 4,
  payAnnualCents: null,
  population: null,
  derivedCycle: null,
};

describe('Wyoming courts part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      expect([
        ...checkMatchesCalendar(suite),
        ...checkCitesStatute(suite),
        ...checkValidFrom(suite),
        ...checkThreeYearsAndRoll(suite),
      ]).toEqual([]);
    });
    // The three calendars' published last days, written by hand; the first day only where the
    // calendar follows W.S. 22-2-110(a) (2026). The module's first days of the earlier years are
    // the Friday before the Sunday six months out, where those calendars printed the Monday after
    // (earlier practice, D-962).
    for (const [year, general, opens, closes] of [
      [2022, '2022-11-08', '2022-05-06', '2022-08-08'],
      [2024, '2024-11-05', '2024-05-03', '2024-08-05'],
      [2026, '2026-11-03', '2026-05-01', '2026-08-03'],
    ] as const) {
      for (const office of [supreme, district, circuit]) {
        expect(
          rules.contests({ office, year }).map(({ date, kind, party }) => [date, kind, party]),
        ).toEqual([[general, 'retention', null]]);
        const tracks = rules.filingTracks({
          office,
          contest: { date: general, kind: 'retention', party: null },
        });
        expect(tracks.map((t) => [t.track, t.opensOn?.value, t.closesOn.value])).toEqual([
          ['incumbent', opens, closes],
        ]);
      }
    }
    expect(WY_COURTS_FIXTURES.map((f) => f.source.sha256)).toEqual([
      '4af29eb4def6116756b3fc1b19c87a39ed55279aaf54b68282b60edd1b15d3bd',
      'd778b87885904f74f95994467abdeb05cc9eca60208b8612b78f531906a304e7',
      '4f9539dbe25c844ec85bce3c9555865e94571aa0ef7d1a834299638c9709a818',
    ]);
  });

  it('the first day rolls back off its Sunday', () => {
    const [declaration] = WY_COURTS_DECLARED_RULES;
    expect(declaration?.id).toBe('wy.wy_court_retention.incumbent');
    expect(declaration?.rolled).toEqual({
      caseId: 'wy-2026-supreme-court-justice-declaration',
      field: 'opensOn',
      unrolled: '2026-05-03',
      direction: 'previous_business_day',
    });
    // Six months before Tuesday, 3 November 2026 is Sunday, 3 May; the Friday before is 1 May.
    expect(monthsBefore('2026-11-03', 6)).toBe('2026-05-03');
    expect(weekdayOf('2026-05-03')).toBe(0);
    expect(declarationOpens('2026-11-03', holidays).value).toBe('2026-05-01');
    expect(declarationOpens('2026-11-03', holidays).citation.citation).toBe(
      'Wyo. Const. art. 5, § 4(h); W.S. 22-2-110(a)',
    );
    // May 2 to 8 lie 184 days (26 weeks and 2 days) before November 2 to 8, so the first day is
    // always a Sunday; August 2 to 8 lie 92 days (13 weeks and 1 day) before, so the last day is
    // always a Monday, and no holiday of W.S. 8-4-101 or of the federal list falls on either, or on
    // the Friday before the Sunday, in any year the module serves.
    const state = wyHolidays;
    for (let year = 2022; year <= 2060; year += 2) {
      const general = `${String(year)}-11-0${String(
        [2, 3, 4, 5, 6, 7, 8].find((d) => weekdayOf(`${String(year)}-11-0${String(d)}`) === 2),
      )}`;
      expect(weekdayOf(monthsBefore(general, 6)), general).toBe(0);
      expect(weekdayOf(monthsBefore(general, 3)), general).toBe(1);
      const opens = declarationOpens(general, state).value;
      expect(weekdayOf(opens), general).toBe(5);
      expect(declarationCloses(general, state).value, general).toBe(monthsBefore(general, 3));
      expect(state(year).holidays.some((h) => h.date === opens)).toBe(false);
    }
  });

  it('ids carry the family prefix', () => {
    expect(wyCourtsPart.family).toBe('courts');
    expect(wyCourtsPart.schedules).toEqual(['wy_court_retention']);
    expect(wyCourtsPart.trackSets).toEqual(['wy_court_retention', 'wy_court_magistrate']);
    // The pipeline's fragment test (stages/pilots/wy.courts.test.ts) checks that the fragment names
    // each id and no other.
    for (const id of [...wyCourtsPart.schedules, ...wyCourtsPart.trackSets]) {
      expect(id.startsWith('wy_court_')).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of WY_COURTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const office = fixtureOffice('WY', fixtureCase.office, fixtureCase.id);
        const kinds = rules
          .filingTracks({ office, contest: fixtureCase.contest })
          .map((track) => track.track);
        expect(new Set(kinds).size).toBe(kinds.length);
        expect(kinds).toEqual(['incumbent']);
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(wyCourtsPart.runPlanOfficeTypes).toEqual(['state-appellate-judge', 'trial-judge']);
    for (const officeTypeId of WY_COURT_OFFICE_TYPES) {
      for (const track of ALL_TRACKS) {
        const plan = rules.runPlan(officeTypeId, track, '2026-06-01');
        if (track !== 'incumbent') {
          // Only the sitting justice or judge files, and only the declaration of intent.
          expect(plan, `${officeTypeId} ${String(track)}`).toBeNull();
          continue;
        }
        expect(plan).toEqual(WY_COURT_RETENTION_PLAN);
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'WY');
          }).not.toThrow();
          expect(plan.steps.map((s) => [s.id, s.when, s.anchor])).toEqual([
            ['check_eligibility', 'always', null],
            ['choose_ballot_line', 'partisan', null],
            ['collect_signatures', 'signatures', 'petition_due'],
            ['prepare_declaration', 'always', 'closes_on'],
            ['pay_filing_fee', 'fee', 'closes_on'],
            ['file_paperwork', 'always', 'closes_on'],
            ['confirm_on_ballot', 'always', null],
          ]);
          expect(plan.steps[6]?.note?.ruleCitation).toBe('Wyo. Const. art. 5, § 4(h)');
          expect(plan.steps[6]?.note?.quote).toContain('nonpartisan judicial ballot');
          expect(plan.notarizationCents).toBeNull();
        }
      }
    }
    expect(rules.runPlan('county-commission', 'incumbent', '2026-06-01')).toBeNull();
    expect(rules.runPlan('state-appellate-judge', 'incumbent', '2021-12-31')).toBeNull();
  });

  it('retention follows the code', () => {
    // The brief's case: a Supreme Court office's 2026 general. The code requires the judge's
    // declaration of intent (art. 5, sec. 4(h)), so the one track is the incumbent's, equal to the
    // 2026 fixture's dates.
    const [general] = rules.contests({ office: supreme, year: 2026 });
    expect(general?.date).toBe('2026-11-03');
    expect(general?.kind).toBe('retention');
    expect(general?.party).toBeNull();
    expect(general?.electsOutright).toBe(false);
    expect(general?.dateCitation.citation).toBe('W.S. 22-2-104(a)');
    const tracks = rules.filingTracks({ office: supreme, contest: GENERAL_2026 });
    expect(
      tracks.map((t) => [
        t.track,
        t.opensOn?.value,
        t.closesOn.value,
        t.closesOn.citation.citation,
      ]),
    ).toEqual([
      ['incumbent', '2026-05-01', '2026-08-03', 'Wyo. Const. art. 5, § 4(h); W.S. 22-2-110(a)'],
    ]);
    const [track] = tracks;
    // No fee or signatures are required; no petition, place, or withdrawal day is set in the text.
    expect(track?.fee?.value).toEqual({ kind: 'none' });
    expect(track?.signatures?.value).toEqual({ kind: 'none' });
    expect(track?.petitionDue).toBeNull();
    expect(track?.whereToFile).toBeNull();
    expect(track?.withdrawalDeadline).toBeNull();
    expect(track?.alternatives).toEqual([]);
    // A candidates' general or primary is not the retention question.
    for (const contest of [
      { date: '2026-11-03', kind: 'general', party: null },
      { date: '2026-08-18', kind: 'primary', party: null },
    ] as const) {
      expect(rules.filingTracks({ office: supreme, contest })).toEqual([]);
    }
    // The canvass closes on no fixed day (D-322).
    expect(rules.certificationDate({ office: supreme, contest: GENERAL_2026 })).toBeNull();
  });

  it('a magistrate is retained with no paper filed', () => {
    // 5-9-207(b): the full-time magistrate stands for retention in the county; no section gives a
    // declaration or another paper, so the track set returns no track (no declaration of a rule).
    expect(
      rules.contests({ office: magistrate, year: 2028 }).map((c) => [c.date, c.kind, c.party]),
    ).toEqual([['2028-11-07', 'retention', null]]);
    expect(
      rules.filingTracks({
        office: magistrate,
        contest: { date: '2028-11-07', kind: 'retention', party: null },
      }),
    ).toEqual([]);
    expect(rules.filingTracks({ office: magistrate, contest: GENERAL_2026 })).toEqual([]);
  });

  it('retention is on the general election ballot of each even year alone', () => {
    for (const office of [supreme, district, circuit, magistrate]) {
      for (const year of [2023, 2025, 2027, 2029]) {
        expect(rules.contests({ office, year }), String(year)).toEqual([]);
      }
    }
    const [general] = rules.contests({ office: circuit, year: 2030 });
    expect(general?.date).toBe('2030-11-05');
    expect(() => rules.contests({ office: supreme, year: 2020 })).toThrow(RangeError);
  });

  it('no closing hour without a source', () => {
    // Art. 5, sec. 4(h) states no hour.
    for (const fixture of WY_COURTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const office = fixtureOffice('WY', fixtureCase.office, fixtureCase.id);
        for (const track of rules.filingTracks({ office, contest: fixtureCase.contest })) {
          expect(track.closesTime).toBeNull();
        }
      }
    }
  });

  it('a contest before the texts read, or another schedule or track set, gets nothing', () => {
    expect(FIRST_SERVED_DATE).toBe('2022-01-01');
    expect(
      rules.filingTracks({
        office: supreme,
        contest: { date: '2020-11-03', kind: 'retention', party: null },
      }),
    ).toEqual([]);
    const other: OfficeRef = {
      ...magistrate,
      templateKey: 'county-clerk',
      officeTypeId: 'county-clerk',
      schedule: 'wy_county_officers',
      trackSet: 'wy_county_partisan',
    };
    expect(() =>
      wyCourtsPart.filingTracks({ office: other, contest: GENERAL_2026 }, holidays),
    ).toThrow(RangeError);
    expect(() => wyCourtsPart.contests({ office: other, year: 2026 }, holidays)).toThrow(
      RangeError,
    );
    expect(() =>
      wyCourtsPart.certificationDate({ office: other, contest: GENERAL_2026 }, holidays),
    ).toThrow(RangeError);
  });

  it('no computed date in a fixture', () => {
    // data/wave-dates.yaml's Wyoming row (2028-01-01) is computed_from_statute, and the 2028
    // calendar is not published (D-380).
    const text = JSON.stringify(WY_COURTS_FIXTURES);
    expect(text).not.toContain('2028-01-01');
    expect(text).not.toMatch(/2027-|2028-/);
  });
});

// The statute pass's rules cases, run on the registered module (every family's part, with the
// state's holidays). The courts part is unchanged: each justice and judge stands only for
// retention, at the general election of an even year (art. 5, sec. 4(g), (h); 22-2-104(a)).
// Wyoming elects no judge in a contested race, so the contested-cycle case has no subject.
describe('Wyoming statute pass, court rules', () => {
  it('retention contests are retention', () => {
    for (const office of [supreme, district, circuit]) {
      expect(
        wyRules
          .contests({ office, year: 2026 })
          .map(({ date, kind, party, electsOutright }) => [date, kind, party, electsOutright]),
        office.templateKey,
      ).toEqual([['2026-11-03', 'retention', null, false]]);
      // The 2026 calendar's declaration window, as the fixture writes it.
      expect(
        wyRules
          .filingTracks({ office, contest: GENERAL_2026 })
          .map((t) => [t.track, t.opensOn?.value, t.closesOn.value]),
        office.templateKey,
      ).toEqual([['incumbent', '2026-05-01', '2026-08-03']]);
    }
    // A full-time magistrate's question is on the county's ballot with no paper filed (5-9-207(b)).
    expect(
      wyRules.contests({ office: magistrate, year: 2026 }).map(({ kind, party }) => [kind, party]),
    ).toEqual([['retention', null]]);
    expect(wyRules.filingTracks({ office: magistrate, contest: GENERAL_2026 })).toEqual([]);
  });

  it('no retention without an anchored year', () => {
    // No general election is held in an odd year (22-2-104(a)).
    for (const office of [supreme, district, circuit, magistrate]) {
      for (const year of [2023, 2025, 2027, 2029]) {
        expect(wyRules.contests({ office, year }), `${office.templateKey} ${String(year)}`).toEqual(
          [],
        );
      }
    }
  });
});
