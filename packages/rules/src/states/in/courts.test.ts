import { describe, expect, it } from 'vitest';
import { IN_COURTS_FIXTURES } from '../../__fixtures__/in/courts/index.ts';
import {
  ALLEN_SUPERIOR_JUDGE,
  APPEALS_FOURTH_DISTRICT_JUDGE,
  CIRCUIT_JUDGE,
  LAKE_SUPERIOR_JUDGE,
  SMALL_CLAIMS_JUDGE,
  SUPREME_COURT_JUSTICE,
  inYear,
} from '../../__fixtures__/in/courts/offices.ts';
import { MARION_SUPERIOR_JUDGE } from '../../__fixtures__/in/courts/retention-offices.ts';
import { fixtureOffice, runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { fixtureDerivedCycle } from '../../testing/derived-cycle.ts';
import { federalHolidayCalendar, partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  IN_COURT_APPELLATE,
  IN_COURT_LOCAL_RETENTION,
  IN_COURT_MARION_RETENTION,
  IN_COURT_NONPARTISAN,
  IN_COURT_PARTISAN,
  IN_COURT_RETENTION,
  IN_COURT_RUN_PLAN,
  IN_COURT_SMALL_CLAIMS,
  inCourtsPart,
  primaryDate,
} from './courts.ts';

/** The part alone, with the federal holidays (a family other than the statewide one gives none). */
const rules = partRulesForTest('IN', inCourtsPart);
const holidays = federalHolidayCalendar('IN');

const WINDOW_REASON =
  'The declaration opens 118 days and closes 88 days before the primary, the first Tuesday after the first Monday in May (May 2 to 8): the first day is always a Wednesday from January 4 to 10 and the last a Friday from February 3 to 9. No holiday of IC 1-1-9-1 or of the federal list falls on those days (New Year’s Day is observed on January 2 at the latest, Martin Luther King Jr. Day is a Monday, Lincoln’s Birthday is February 12), so neither date can move.';

const JULY_15_REASON =
  'IC 33-24-2-2, IC 33-25-2-2, IC 33-33-45-42 and IC 33-33-71-43 put the retention statement at noon July 15 of the election year, a day whose weekday varies; the 2022, 2024 and 2026 calendars publish it on a Friday, a Monday and a Wednesday, so no published year shows a move, and the part rolls a weekend or holiday to the next business day as it rolls its other July deadlines (IC 3-5-4-1.5)';

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'in.in_court_partisan.party_primary',
    trackSet: IN_COURT_PARTISAN,
    track: 'party_primary',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: WINDOW_REASON },
  },
  {
    id: 'in.in_court_partisan.independent',
    trackSet: IN_COURT_PARTISAN,
    track: 'independent',
    rolled: {
      caseId: 'in-2024-general-circuit',
      field: 'petitionDue',
      unrolled: '2024-06-30',
      direction: 'next_business_day',
    },
  },
  {
    id: 'in.in_court_partisan.write_in',
    trackSet: IN_COURT_PARTISAN,
    track: 'write_in',
    rolled: {
      caseId: 'in-2022-general-circuit',
      field: 'closesOn',
      unrolled: '2022-07-03',
      direction: 'next_business_day',
    },
  },
  {
    id: 'in.in_court_nonpartisan.nonpartisan',
    trackSet: IN_COURT_NONPARTISAN,
    track: 'nonpartisan',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: WINDOW_REASON },
  },
  {
    id: 'in.in_court_nonpartisan.write_in',
    trackSet: IN_COURT_NONPARTISAN,
    track: 'write_in',
    rolled: {
      caseId: 'in-2022-general-allen',
      field: 'closesOn',
      unrolled: '2022-07-03',
      direction: 'next_business_day',
    },
  },
  {
    id: 'in.in_court_retention.incumbent',
    trackSet: IN_COURT_RETENTION,
    track: 'incumbent',
    rolled: {
      published: false,
      fields: [{ field: 'closesOn', weekday: null }],
      direction: 'next_business_day',
      searchedYears: [2022, 2024, 2026],
      rollCase: { year: 2034, field: 'closesOn', unrolled: '2034-07-15', expected: '2034-07-17' },
      reason: JULY_15_REASON,
    },
  },
  {
    id: 'in.in_court_marion_retention.incumbent',
    trackSet: IN_COURT_MARION_RETENTION,
    track: 'incumbent',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: WINDOW_REASON },
  },
];

describe('the courts part', () => {
  runStateRulesSuite({
    state: 'IN',
    rules,
    fixtures: IN_COURTS_FIXTURES,
    declaredRules,
    officialHosts: ['in.gov', 'www.scstatehouse.gov'],
    // Circuit, superior, probate and small claims judges are nominated at the party primary; the
    // seats elected without party designation and the retention questions are not partisan.
    partisanOfficeTypes: ['trial-judge'],
    partyPrimaryExempt: false,
  });
});

function office(fields: Parameters<typeof fixtureOffice>[1], label: string): OfficeRef {
  return fixtureOffice('IN', fields, label);
}

const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

describe('Indiana courts part', () => {
  it('fixtures reproduce the published calendars', () => {
    const circuit = office(inYear(CIRCUIT_JUDGE, 2026), 'circuit 2026');
    expect(
      rules.contests({ office: circuit, year: 2026 }).map((c) => [c.date, c.kind, c.party]),
    ).toEqual([
      ['2026-05-05', 'primary', 'democratic'],
      ['2026-05-05', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
    ]);
    const [declaration] = rules.filingTracks({
      office: circuit,
      contest: { date: '2026-05-05', kind: 'primary', party: 'democratic' },
    });
    expect([
      declaration?.track,
      declaration?.opensOn?.value,
      declaration?.closesOn.value,
      declaration?.closesTime?.value,
      declaration?.withdrawalDeadline?.value,
      declaration?.whereToFile?.value,
    ]).toEqual([
      'party_primary',
      '2026-01-07',
      '2026-02-06',
      '12:00',
      '2026-02-13',
      'the Indiana Election Division',
    ]);
    const generalTracks = rules.filingTracks({
      office: circuit,
      contest: { date: '2026-11-03', kind: 'general', party: null },
    });
    const independent = generalTracks.find((t) => t.track === 'independent');
    const writeIn = generalTracks.find((t) => t.track === 'write_in');
    expect(independent?.petitionOpens?.value).toBe('2026-01-07');
    expect(independent?.petitionOpens?.citation.citation).toBe('IC 3-8-6-10');
    expect(writeIn?.opensOn?.value).toBe('2026-01-07');
    expect(writeIn?.opensOn?.citation.citation).toBe('IC 3-8-2-2.5; IC 3-8-2-4');
    // Each calendar is the source of two files: its contests and tracks, and its retention
    // statements.
    expect(IN_COURTS_FIXTURES.map((f) => f.source.sha256)).toEqual([
      '5c433a536b5330ddbddb1b5ac2e83b810b760c229db030cccf66504e9be0788e',
      '5c433a536b5330ddbddb1b5ac2e83b810b760c229db030cccf66504e9be0788e',
      'fbcf5da31c243e945d38bd7d7b65d8fe01d8dbb0aea8c18d517c285cc50c3245',
      'fbcf5da31c243e945d38bd7d7b65d8fe01d8dbb0aea8c18d517c285cc50c3245',
      'a506611a7081586a836034f5578ed58cb0226a0a4c043390138cc16ab1ef882b',
      'a506611a7081586a836034f5578ed58cb0226a0a4c043390138cc16ab1ef882b',
    ]);
  });

  it('ids carry the family prefix', () => {
    expect(inCourtsPart.family).toBe('courts');
    expect(inCourtsPart.schedules).toEqual([
      IN_COURT_PARTISAN,
      IN_COURT_SMALL_CLAIMS,
      IN_COURT_NONPARTISAN,
      IN_COURT_APPELLATE,
      IN_COURT_LOCAL_RETENTION,
    ]);
    expect(inCourtsPart.trackSets).toEqual([
      IN_COURT_PARTISAN,
      IN_COURT_NONPARTISAN,
      IN_COURT_RETENTION,
      IN_COURT_MARION_RETENTION,
    ]);
    for (const id of [...inCourtsPart.schedules, ...inCourtsPart.trackSets]) {
      expect(id.startsWith('in_court_'), id).toBe(true);
    }
    // The pipeline's family test checks that data/templates/in/courts.yaml names each id.
  });

  it('one track of each kind', () => {
    for (const fixture of IN_COURTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({
            office: office(fixtureCase.office, fixtureCase.id),
            contest: fixtureCase.contest,
          })
          .map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(inCourtsPart.runPlanOfficeTypes).toEqual(['trial-judge']);
    const tracks: (TrackKind | null)[] = [
      'party_primary',
      'independent',
      'write_in',
      'nonpartisan',
      null,
    ];
    for (const track of tracks) {
      const plan = rules.runPlan('trial-judge', track, '2026-01-01');
      if (track === 'write_in') {
        expect(plan, track).toBe(IN_COURT_RUN_PLAN);
      } else {
        expect(plan, String(track)).not.toBeNull();
        expect(plan?.steps.find((s) => s.id === 'prepare_declaration')?.note?.ruleCitation).toBe(
          'IC 3-5-7-5',
        );
      }
      if (plan !== null) {
        assertRunPlanTemplate(plan, 'IN');
        expect(plan.steps.map((s) => s.id)).toEqual([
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
    // A retention question's only paper is the sitting judge's statement: no plan for it.
    expect(rules.runPlan('trial-judge', 'incumbent', '2026-01-01')).toBeNull();
    expect(rules.runPlan('state-appellate-judge', null, '2026-01-01')).toBeNull();
    expect(rules.runPlan('trial-judge', 'party_primary', '2021-12-31')).toBeNull();
  });

  it('retention contests are retention', () => {
    // The Court of Appeals' Fourth District, on the 2026 ballot (the Judicial Branch's list): one
    // yes-or-no question, no party, and the judge's statement with the Secretary of State.
    const appeals = office(APPEALS_FOURTH_DISTRICT_JUDGE, 'appeals');
    const [retention, ...more] = rules.contests({ office: appeals, year: 2026 });
    expect(more).toEqual([]);
    expect([retention?.date, retention?.kind, retention?.party, retention?.electsOutright]).toEqual(
      ['2026-11-03', 'retention', null, false],
    );
    expect(retention?.dateCitation.sourceUrl).toBe('https://www.in.gov/courts/retention');
    const statement = (o: OfficeRef, date: string) =>
      rules
        .filingTracks({ office: o, contest: { date, kind: 'retention', party: null } })
        .map((t) => [
          t.track,
          t.opensOn?.value ?? null,
          t.closesOn.value,
          t.closesTime?.value ?? null,
          t.whereToFile?.value ?? null,
          t.closesOn.citation.citation,
        ]);
    expect(statement(appeals, '2026-11-03')).toEqual([
      [
        'incumbent',
        null,
        '2026-07-15',
        '12:00',
        'the Indiana Secretary of State',
        'IC 33-24-2-2; IC 33-25-2-2',
      ],
    ]);
    // A Lake Superior Court judge files with the Secretary of State by the same day.
    const lake = office(inYear(LAKE_SUPERIOR_JUDGE, 2026), 'lake');
    const [lakeRetention] = rules.contests({ office: lake, year: 2026 });
    expect([lakeRetention?.kind, lakeRetention?.party]).toEqual(['retention', null]);
    expect(statement(lake, '2026-11-03')).toEqual([
      [
        'incumbent',
        null,
        '2026-07-15',
        '12:00',
        'the Indiana Secretary of State',
        'IC 33-33-45-42; IC 33-33-71-43',
      ],
    ]);
    // A Marion Superior Court judge files with the clerk and the Secretary of State in the
    // primary's declaration window.
    const marion = office(inYear(MARION_SUPERIOR_JUDGE, 2026), 'marion');
    expect(rules.contests({ office: marion, year: 2026 }).map((c) => c.kind)).toEqual([
      'retention',
    ]);
    expect(statement(marion, '2026-11-03')).toEqual([
      [
        'incumbent',
        '2026-01-07',
        '2026-02-06',
        '12:00',
        'the Indiana Secretary of State and the Marion County circuit court clerk',
        'IC 33-33-49-13.3; IC 3-8-2-4',
      ],
    ]);
    // July 15, 2034 is a Saturday: the statement is due on Monday, July 17.
    expect(statement(appeals, '2034-11-07')[0]?.[2]).toBe('2034-07-17');
    // A retention track set gives nothing for a contest that is not a retention question.
    expect(rules.filingTracks({ office: appeals, contest: general('2026-11-03') })).toEqual([]);
    expect(rules.filingTracks({ office: marion, contest: general('2026-11-03') })).toEqual([]);
  });

  it('no retention without an anchored year', () => {
    // The Court of Appeals' Fourth District has no calendar year but 2026, and no derived cycle:
    // no question in any other year, so it reads "not known yet".
    const appeals = office(APPEALS_FOURTH_DISTRICT_JUDGE, 'appeals');
    const marion = office(MARION_SUPERIOR_JUDGE, 'marion');
    for (let year = 2022; year <= 2040; year += 1) {
      const appealsContests = rules.contests({ office: appeals, year });
      expect(appealsContests.length, `appeals ${String(year)}`).toBe(year === 2026 ? 1 : 0);
      expect(rules.contests({ office: marion, year }), `marion ${String(year)}`).toEqual([]);
    }
  });

  it('judicial contests follow their cycle', () => {
    // A circuit seat whose derived cycle elects it in 2026 and every sixth year after: a primary of
    // each major party and the general in those years, and nothing in the years between.
    const circuit = office(inYear(CIRCUIT_JUDGE, 2026), 'circuit');
    const kinds = (year: number) => rules.contests({ office: circuit, year }).map((c) => c.kind);
    expect(kinds(2026)).toEqual(['primary', 'primary', 'general']);
    expect(kinds(2032)).toEqual(['primary', 'primary', 'general']);
    for (const year of [2024, 2028, 2030]) {
      expect(kinds(year), String(year)).toEqual([]);
    }
    // A Lake Superior Court seat on the same cycle stands for retention in those years only.
    const lake = office(inYear(LAKE_SUPERIOR_JUDGE, 2026), 'lake');
    expect(rules.contests({ office: lake, year: 2032 }).map((c) => c.kind)).toEqual(['retention']);
    expect(rules.contests({ office: lake, year: 2028 })).toEqual([]);
  });

  it('the Supreme Court stands in the years the calendars name, and else in its derived cycle', () => {
    const supreme = office(SUPREME_COURT_JUSTICE, 'supreme');
    const years = (o: OfficeRef) =>
      [2022, 2024, 2026, 2028, 2030, 2032].filter(
        (year) => rules.contests({ office: o, year }).length > 0,
      );
    expect(years(supreme)).toEqual([2022, 2024]);
    const derived = office(
      { ...SUPREME_COURT_JUSTICE, derivedCycle: fixtureDerivedCycle(2030, 10) },
      'supreme derived',
    );
    expect(years(derived)).toEqual([2022, 2024, 2030]);
    // A derived cycle in odd years elects no judicial seat: Indiana elects judges in even years.
    const odd = office(
      { ...SUPREME_COURT_JUSTICE, derivedCycle: fixtureDerivedCycle(2027, 2) },
      'supreme odd',
    );
    expect(years(odd)).toEqual([2022, 2024]);
  });

  it('a seat with no named year and no derived cycle has no contest', () => {
    for (const [fields, label] of [
      [{ ...CIRCUIT_JUDGE, templateKey: 'unmapped-circuit-court' }, 'unmapped-circuit'],
      [{ ...ALLEN_SUPERIOR_JUDGE, templateKey: 'unmapped-allen-superior' }, 'unmapped-allen'],
      [LAKE_SUPERIOR_JUDGE, 'lake'],
    ] as const) {
      const o = office(fields, label);
      for (let year = 2022; year <= 2040; year += 1) {
        expect(rules.contests({ office: o, year }), `${label} ${String(year)}`).toEqual([]);
      }
    }
    // A verified circuit court seat returns its 6-year class cycle.
    const verified = office(CIRCUIT_JUDGE, 'verified-circuit');
    expect(rules.contests({ office: verified, year: 2024 }).map((c) => c.date)).toContain(
      '2024-11-05',
    );
    expect(rules.contests({ office: verified, year: 2026 })).toEqual([]);
  });

  it('the Marion County small claims judges are elected in the calendars’ years', () => {
    const judge = office(SMALL_CLAIMS_JUDGE, 'small claims');
    const years = [2022, 2024, 2026, 2028, 2030].filter(
      (year) => rules.contests({ office: judge, year }).length > 0,
    );
    expect(years).toEqual([2022, 2026]);
  });

  it('seats without party designation file a CAN-41 declaration in the primary window', () => {
    const allen = office(inYear(ALLEN_SUPERIOR_JUDGE, 2026), 'allen');
    const contests = rules.contests({ office: allen, year: 2026 });
    expect(contests.map((c) => [c.date, c.kind, c.party])).toEqual([
      ['2026-11-03', 'general', null],
    ]);
    const tracks = rules.filingTracks({ office: allen, contest: general('2026-11-03') });
    expect(tracks.map((t) => [t.track, t.opensOn?.value ?? null, t.closesOn.value])).toEqual([
      ['nonpartisan', '2026-01-07', '2026-02-06'],
      ['write_in', '2026-01-07', '2026-07-06'],
    ]);
    expect(tracks[0]?.whereToFile?.citation.quote).toContain('(CAN-41)');
  });

  it('closes at noon, as the calendars state it', () => {
    for (const fixture of IN_COURTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        for (const track of rules.filingTracks({
          office: office(fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        })) {
          expect(track.closesTime?.value, fixtureCase.id).toBe('12:00');
          expect(track.closesTime?.citation.quote.toLowerCase(), fixtureCase.id).toContain('noon');
        }
      }
    }
  });

  it('the primary falls on the first Tuesday after the first Monday in May', () => {
    for (let year = 2022; year <= 2060; year += 2) {
      const primary = primaryDate(year);
      expect(new Date(`${primary}T12:00:00Z`).getUTCDay(), primary).toBe(2);
      expect(Number(primary.slice(8)), primary).toBeGreaterThanOrEqual(2);
      expect(Number(primary.slice(8)), primary).toBeLessThanOrEqual(8);
    }
  });

  it('another id, a contest before the texts or another kind gets nothing', () => {
    const circuit = office(inYear(CIRCUIT_JUDGE, 2026), 'circuit');
    expect(rules.filingTracks({ office: circuit, contest: general('2020-11-03') })).toEqual([]);
    expect(
      rules.filingTracks({
        office: circuit,
        contest: { date: '2026-11-03', kind: 'retention', party: null },
      }),
    ).toEqual([]);
    expect(rules.contests({ office: circuit, year: 2020 })).toEqual([]);
    const other = office(
      {
        ...inYear(CIRCUIT_JUDGE, 2026),
        schedule: 'in_muni_municipal',
        trackSet: 'in_muni_partisan',
      },
      'other',
    );
    expect(() => inCourtsPart.contests({ office: other, year: 2026 }, holidays)).toThrow(
      RangeError,
    );
    expect(() =>
      inCourtsPart.filingTracks({ office: other, contest: general('2026-11-03') }, holidays),
    ).toThrow(RangeError);
    expect(rules.certificationDate({ office: circuit, contest: general('2026-11-03') })).toBeNull();
  });
});
