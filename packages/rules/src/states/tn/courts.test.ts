import { describe, expect, it } from 'vitest';
import { TN_COURTS_FIXTURES } from '../../__fixtures__/tn/courts/index.ts';
import {
  COURT_OF_APPEALS_JUDGE,
  COURT_OF_CRIMINAL_APPEALS_JUDGE,
  SHELBY_CIRCUIT_JUDGE,
  SUPREME_COURT_JUSTICE,
} from '../../__fixtures__/tn/courts/offices.ts';
import { federalHolidays } from '../../dates.ts';
import { fixtureOffice, runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { federalHolidayCalendar, partRulesForTest } from '../../testing/part.ts';
import type { OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  PUBLISHED_AUGUST,
  RETENTION_CYCLE_FROM,
  RETENTION_EVERY,
  TN_COURT_RETENTION,
  TN_COURT_SHELBY,
  TN_COURT_UNSCHEDULED,
  tnCourtsPart,
} from './courts.ts';

/** The part alone, with the federal holidays (a family other than the statewide one gives none). */
const rules = partRulesForTest('TN', tnCourtsPart);
const holidays = federalHolidayCalendar('TN');

const NEVER_ROLLS_REASON =
  'The part gives the qualifying deadline only as each published calendar states it (2022-04-07 and 2024-04-04, Thursdays; 2026-03-10, a Tuesday), and no date for a year with no published calendar; each published date is a business day, so no date the part gives can fall on a weekend or a holiday';

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'tn.tn_court_shelby.independent',
    trackSet: TN_COURT_SHELBY,
    track: 'independent',
    rolled: { never: true, fields: ['closesOn'], reason: NEVER_ROLLS_REASON },
  },
];

describe('the courts part', () => {
  runStateRulesSuite({
    state: 'TN',
    rules,
    fixtures: TN_COURTS_FIXTURES,
    declaredRules,
    officialHosts: ['electionsshelbytn.gov'],
    // The courts' candidates qualify for the August general when no party nominated them at the
    // county primary; the part writes no partisan office type.
    partisanOfficeTypes: [],
    partyPrimaryExempt: false,
  });
});

const circuit: OfficeRef = fixtureOffice('TN', SHELBY_CIRCUIT_JUDGE, 'shelby circuit');

describe('Tennessee courts part', () => {
  it('fixtures reproduce the published calendars', () => {
    expect(
      rules.contests({ office: circuit, year: 2022 }).map((c) => [c.date, c.kind, c.party]),
    ).toEqual([['2022-08-04', 'general', null]]);
    // The courts are on no published ballot of 2024 or 2026 for a full term, and no calendar of
    // another year was read: no contest.
    for (const year of [2020, 2024, 2026, 2028, 2030]) {
      expect(rules.contests({ office: circuit, year })).toEqual([]);
    }
    const tracks = PUBLISHED_AUGUST.map(
      (e) =>
        rules.filingTracks({
          office: circuit,
          contest: { date: e.electionDate, kind: 'general', party: null },
        })[0],
    );
    expect(
      tracks.map((t) => [
        t?.track,
        t?.petitionOpens?.value,
        t?.closesOn.value,
        t?.closesTime?.value,
        t?.withdrawalDeadline?.value,
      ]),
    ).toEqual([
      ['independent', '2022-02-07', '2022-04-07', '12:00', '2022-04-14'],
      ['independent', '2024-02-05', '2024-04-04', '12:00', '2024-04-11'],
      ['independent', '2026-01-09', '2026-03-10', '12:00', '2026-03-17'],
    ]);
    expect(TN_COURTS_FIXTURES.map((f) => f.source.sha256)).toEqual([
      '220a062bcb81ee46fc38bb804790dfa393db6564c39e8164a2c2ad3566ff5263',
      '64cfc5f3b1108fbe0720b28e1b5e0ec006e5fc489bca6b189e60f7cbcbd346e8',
      '7774405d96e5fc9d7d2bb3158f08561e60ce741cc4c19bb597b1b0e258056af6',
    ]);
  });

  it('ids carry the family prefix', () => {
    expect(tnCourtsPart.family).toBe('courts');
    expect(tnCourtsPart.schedules).toEqual([
      'tn_court_shelby',
      'tn_court_unscheduled',
      'tn_court_retention',
    ]);
    expect(tnCourtsPart.trackSets).toEqual(['tn_court_shelby', 'tn_court_retention']);
    for (const id of [...tnCourtsPart.schedules, ...tnCourtsPart.trackSets]) {
      expect(id.startsWith('tn_court_')).toBe(true);
      // The fixtures run on each id of the part that gives a contest or a track.
      if (id === TN_COURT_UNSCHEDULED) {
        continue;
      }
      expect(
        TN_COURTS_FIXTURES.some(
          (f) =>
            f.cases.some((c) => c.office.schedule === id || c.office.trackSet === id) ||
            f.contests.some((c) => c.office.schedule === id || c.office.trackSet === id),
        ),
        id,
      ).toBe(true);
    }
  });

  it('an office with no election year read gives no contest', () => {
    // The district attorneys general of the districts whose last election no source read, and the
    // 4th district's public defender, whose term no source read: "not known yet".
    const unscheduled = fixtureOffice(
      'TN',
      {
        ...SHELBY_CIRCUIT_JUDGE,
        templateKey: 'district-attorney-general-1',
        officeTypeId: 'district-attorney',
        jurisdictionKind: 'state',
        partisan: true,
        schedule: TN_COURT_UNSCHEDULED,
        trackSet: 'tn_county_partisan',
      },
      'unscheduled',
    );
    for (let year = 2022; year <= 2040; year += 1) {
      expect(rules.contests({ office: unscheduled, year }), String(year)).toEqual([]);
    }
    expect(
      rules.certificationDate({
        office: unscheduled,
        contest: { date: '2030-08-01', kind: 'general', party: null },
      }),
    ).toBeNull();
  });

  it('appellate judges stand for retention', () => {
    // The three appellate courts' retention questions on the August 4, 2022 ballot (the Shelby
    // County Election Commission's list), and in no year between two eight-year cycles: a judge
    // appointed to a vacancy stands at another August, which arrives as a notice.
    for (const [appellate, label] of [
      [SUPREME_COURT_JUSTICE, 'supreme'],
      [COURT_OF_APPEALS_JUDGE, 'appeals'],
      [COURT_OF_CRIMINAL_APPEALS_JUDGE, 'criminal appeals'],
    ] as const) {
      const office = fixtureOffice('TN', appellate, label);
      const [contest, ...more] = rules.contests({ office, year: 2022 });
      expect(more, label).toEqual([]);
      expect([contest?.date, contest?.kind, contest?.party], label).toEqual([
        '2022-08-04',
        'retention',
        null,
      ]);
      expect(contest?.dateCitation.quote, label).toContain('Judicial Retention Question');
      expect(contest?.dateCitation.sourceUrl.startsWith('https://www.electionsshelbytn.gov/')).toBe(
        true,
      );
      for (const year of [2020, 2024, 2026, 2028]) {
        expect(rules.contests({ office, year }), `${label} ${String(year)}`).toEqual([]);
      }
      // No filing track: the judge's declaration is not a track the part writes.
      expect(
        rules.filingTracks({
          office,
          contest: { date: '2022-08-04', kind: 'retention', party: null },
        }),
      ).toEqual([]);
      expect(
        rules.certificationDate({
          office,
          contest: { date: '2022-08-04', kind: 'retention', party: null },
        }),
      ).toBeNull();
      expect(office.schedule).toBe(TN_COURT_RETENTION);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of TN_COURTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const office = fixtureOffice('TN', fixtureCase.office, fixtureCase.id);
        const kinds = rules
          .filingTracks({ office, contest: fixtureCase.contest })
          .map((track) => track.track);
        expect(new Set(kinds).size).toBe(kinds.length);
        expect(kinds).toEqual(['independent']);
      }
    }
  });

  it('run plans pass the shared check', () => {
    // The part answers no office type's run plan: the generic template serves the judges.
    expect(tnCourtsPart.runPlanOfficeTypes).toEqual([]);
    const tracks: (TrackKind | null)[] = ['party_primary', 'independent', 'nonpartisan', null];
    for (const officeTypeId of ['state-appellate-judge', 'trial-judge']) {
      for (const track of tracks) {
        const plan = rules.runPlan(officeTypeId, track, '2026-01-01');
        expect(plan).toBeNull();
        if (plan !== null) {
          assertRunPlanTemplate(plan, 'TN');
        }
      }
    }
  });

  it('closes at noon, as each calendar states it', () => {
    for (const e of PUBLISHED_AUGUST) {
      const [track] = rules.filingTracks({
        office: circuit,
        contest: { date: e.electionDate, kind: 'general', party: null },
      });
      expect(track?.closesTime?.value).toBe('12:00');
      expect(track?.closesTime?.citation.quote).toBe(e.quotes.qualifying);
      expect(track?.closesTime?.citation.quote.toLowerCase()).toContain('noon');
      expect(
        track?.closesOn.citation.sourceUrl.startsWith('https://www.electionsshelbytn.gov/'),
      ).toBe(true);
      expect(track?.signatures?.value).toEqual({ kind: 'fixed', count: 25 });
      expect(track?.fee?.value).toEqual({ kind: 'none' });
      expect(track?.whereToFile?.value).toBe('the county election commission');
      expect(track?.petitionDue?.value).toBe(e.qualifyingDeadline);
    }
  });

  it('every published deadline is a business day under the federal holidays', () => {
    for (const e of PUBLISHED_AUGUST) {
      const year = Number(e.qualifyingDeadline.slice(0, 4));
      const day = new Date(`${e.qualifyingDeadline}T12:00:00Z`).getUTCDay();
      expect(day === 0 || day === 6).toBe(false);
      expect(federalHolidays(year).map((h) => h.date)).not.toContain(e.qualifyingDeadline);
      expect(holidays(year).holidays.map((h) => h.date)).not.toContain(e.qualifyingDeadline);
    }
  });

  it('a primary, another date or another id gets nothing', () => {
    expect(
      rules.filingTracks({
        office: circuit,
        contest: { date: '2022-05-03', kind: 'primary', party: 'republican' },
      }),
    ).toEqual([]);
    expect(
      rules.filingTracks({
        office: circuit,
        contest: { date: '2030-08-01', kind: 'general', party: null },
      }),
    ).toEqual([]);
    const other: OfficeRef = fixtureOffice(
      'TN',
      { ...SHELBY_CIRCUIT_JUDGE, schedule: 'tn_august', trackSet: 'tn_partisan' },
      'another id',
    );
    expect(() =>
      tnCourtsPart.filingTracks(
        { office: other, contest: { date: '2022-08-04', kind: 'general', party: null } },
        holidays,
      ),
    ).toThrow(RangeError);
    expect(() => tnCourtsPart.contests({ office: other, year: 2022 }, holidays)).toThrow(
      RangeError,
    );
    expect(
      rules.certificationDate({
        office: circuit,
        contest: { date: '2022-08-04', kind: 'general', party: null },
      }),
    ).toBeNull();
  });
});

describe('Tennessee statute pass, court rules', () => {
  const appellate = [
    fixtureOffice('TN', SUPREME_COURT_JUSTICE, 'supreme'),
    fixtureOffice('TN', COURT_OF_APPEALS_JUDGE, 'appeals'),
    fixtureOffice('TN', COURT_OF_CRIMINAL_APPEALS_JUDGE, 'criminal appeals'),
  ];

  it('retention contests are retention', () => {
    // Tenn. Const. art. VI, sec. 3 and Tenn. Code Ann. 17-4-105: a retention election by the
    // qualified voters of the state at the regular August election preceding the end of the
    // eight-year term. 2022 from the published list; 2030, eight years on, on the first Thursday in
    // August (art. VII, sec. 5).
    for (const office of appellate) {
      expect(
        rules
          .contests({ office, year: 2022 })
          .map((c) => [c.date, c.kind, c.party, c.electsOutright]),
        office.templateKey,
      ).toEqual([['2022-08-04', 'retention', null, false]]);
      const [later, ...more] = rules.contests({ office, year: 2030 });
      expect(more).toEqual([]);
      expect([later?.date, later?.kind, later?.party, later?.electsOutright]).toEqual([
        '2030-08-01',
        'retention',
        null,
        false,
      ]);
      expect([later?.dateCitation.citation, later?.dateCitation.sourceUrl]).toEqual([
        'Tenn. Const. art. VII, sec. 5',
        'https://criminalcourt.knoxcounty.org/assets/pdfs/Tennessee-Constitution.pdf',
      ]);
      expect(later?.dateCitation.quote).toContain('first Thursday in August');
      // No paper the part writes: the question's tracks are empty, as the 2022 fixture's.
      expect(
        rules.filingTracks({
          office,
          contest: { date: '2030-08-01', kind: 'retention', party: null },
        }),
      ).toEqual([]);
    }
    // Every contest of every year is a retention question with no party, on the first Thursday in
    // August.
    for (const office of appellate) {
      for (let year = 2018; year <= 2070; year += 1) {
        for (const contest of rules.contests({ office, year })) {
          expect([contest.kind, contest.party, contest.electsOutright]).toEqual([
            'retention',
            null,
            false,
          ]);
          expect(contest.date.slice(5, 7)).toBe('08');
          expect(new Date(`${contest.date}T12:00:00Z`).getUTCDay()).toBe(4);
          expect(Number(contest.date.slice(8, 10))).toBeLessThanOrEqual(7);
        }
      }
    }
  });

  it('no retention without an anchored year', () => {
    // A question of a judge confirmed to a vacancy stands at another August: no source read anchors
    // it, so 2024 and 2026 give nothing (D-923); before the cycle's first year, nothing either.
    for (const office of appellate) {
      for (const year of [2014, 2018, 2020, 2021, 2023, 2024, 2026, 2028, 2029, 2031]) {
        expect(rules.contests({ office, year }), `${office.templateKey} ${String(year)}`).toEqual(
          [],
        );
      }
    }
    const years: number[] = [];
    for (let year = 2018; year <= 2050; year += 1) {
      if (rules.contests({ office: appellate[0] ?? circuit, year }).length > 0) {
        years.push(year);
      }
    }
    expect(years).toEqual([2022, 2030, 2038, 2046]);
    expect([RETENTION_CYCLE_FROM, RETENTION_EVERY]).toEqual([2022, 8]);
    // An office on the retention schedule with no retention line of the part gets no question.
    const stray = fixtureOffice(
      'TN',
      { ...SUPREME_COURT_JUSTICE, templateKey: 'shelby-circuit-court-judge' },
      'stray',
    );
    expect(rules.contests({ office: stray, year: 2030 })).toEqual([]);
  });

  it('judicial contests follow their cycle', () => {
    // The Shelby County courts: the 2022 county general that the published list names for the full
    // eight-year terms of art. VI, sec. 4; the unpublished 2030 August and the years between give
    // no contest (D-380).
    expect(
      rules.contests({ office: circuit, year: 2022 }).map((c) => [c.date, c.kind, c.party]),
    ).toEqual([['2022-08-04', 'general', null]]);
    for (const year of [2023, 2024, 2026, 2028, 2030]) {
      expect(rules.contests({ office: circuit, year }), String(year)).toEqual([]);
    }
  });
});
