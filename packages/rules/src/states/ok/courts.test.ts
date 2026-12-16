import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  OK_COURTS_FIXTURES,
  OK_COURTS_STATE_TEST_CASES,
  OK_COURTS_STATUTE_CASES,
} from '../../__fixtures__/ok/courts/index.ts';
import {
  CIVIL_APPEALS_5_1,
  DISTRICT_14_OFFICE_1,
  DISTRICT_21_OFFICE_1,
  DISTRICT_7_OFFICE_5,
  RETENTION_FIXTURE_OFFICES,
  SUPREME_COURT_1,
  SUPREME_COURT_2,
  SUPREME_COURT_3,
  TRIAL_FIXTURE_OFFICES,
  TULSA_ASSOCIATE_JUDGE,
} from '../../__fixtures__/ok/courts/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/ok/courts/offices.ts';
import {
  checkCitesStatute,
  checkCyclesPresent,
  checkMatchesCalendar,
  checkOfficialSource,
  checkThreeYearsAndRoll,
  checkValidFrom,
  checkZoneProof,
  fixtureOffice,
  isStatuteCase,
  runStateRulesSuite,
} from '../../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, RulesFixture, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  ASSOCIATE_DISTRICT_JUDGE,
  OK_COURT_DISTRICT,
  OK_COURT_NOT_COEXTENSIVE,
  OK_COURT_RETENTION,
  OK_COURT_RETENTION_CYCLES,
  OK_COURT_RUN_PLAN_TYPES,
  OK_COURT_WRITE_IN_RULE,
  okCourtsPart,
  primaryElects,
} from './courts.ts';

// The family test runs on the federal list (D-951); the state's own holidays are the statewide
// family's.
const rules = partRulesForTest('OK', okCourtsPart);

const STATE_ONLY: ReadonlySet<string> = new Set(OK_COURTS_STATE_TEST_CASES);
/** The published calendars with the statute cases that make up three years (D-967, D-969). */
const fixtures: readonly RulesFixture[] = [...OK_COURTS_FIXTURES, ...OK_COURTS_STATUTE_CASES].map(
  (fixture) => ({
    ...fixture,
    cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
  }),
);

// 26 O.S. § 5-110 fixes the period from the first (before Laws 2023, c. 329, the second) Wednesday
// of April to the next Friday: always weekdays, and no Oklahoma holiday of 25 O.S. § 82.1 and no
// federal holiday falls in April, so no published year can show a roll (§ 3-101(C)).
const NEVER_ROLLS =
  'The filing period runs from a Wednesday in the first half of April to the Friday after it (26 O.S. § 5-110): always weekdays, and neither 25 O.S. § 82.1 nor the federal list holds a holiday in April, so the next-business-day rule of 26 O.S. § 3-101(C) never moves it.';

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ok.ok_court_district.nonpartisan',
    trackSet: OK_COURT_DISTRICT,
    track: 'nonpartisan',
    rolled: {
      sparse: true,
      publishedYears: [2022, 2026],
      awaited:
        "The State Election Board's 2030 District Judge and Associate District Judge filing packets, when published; its 2018 list book is in reach but older than the holiday lists the rules serve (2021).",
      roll: { never: true, fields: ['opensOn', 'closesOn'], reason: NEVER_ROLLS },
      reason:
        'District judges and associate district judges are elected every four years (Const. art. VII, § 8(f)), so the packets in reach give the rule 2022 and 2026; the 2030 period is worked by hand from 26 O.S. §§ 5-110 and 5-115.',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'OK',
  rules,
  fixtures,
  declaredRules,
  officialHosts: ['oklahoma.gov', 'oklegislature.gov'],
  // Every court office is elected without party designation (Const. art. VII, §§ 3 and 9).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

describe('the courts part alone', () => {
  runStateRulesSuite(suite);
});

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('OK', fixture, id);
}

function refs(contests: readonly ContestRef[]): ContestRef[] {
  return contests.map(({ date, kind, party }) => ({ date, kind, party }));
}

const ALL_TRACKS: (TrackKind | null)[] = [
  'party_primary',
  'independent',
  'nonpartisan',
  'write_in',
  'incumbent',
  null,
];

describe('Oklahoma courts family rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      expect([
        ...checkMatchesCalendar(suite),
        ...checkCitesStatute(suite),
        ...checkValidFrom(suite),
        ...checkThreeYearsAndRoll(suite),
        ...checkCyclesPresent(suite),
        ...checkOfficialSource(suite),
      ]).toEqual([]);
    });
    expect(await checkZoneProof(suite)).toEqual([]);
    expect(OK_COURTS_FIXTURES.map((f) => f.source.sha256)).toEqual([
      '5464d739a65ac95bd7fc4a4b95657a51e4464b77efa74182f196f2052d156e39',
      '9ab1d7f93e60f40b832cfda96a122d99f241b475beb2df327f9204179171cdaf',
      'd3d9b6e5b264f2e270bcff150a7f85cb0478203efccf8b12908217805a6ac3c4',
      '712d2fcb039c16c6c539a28bbc5b99d6c88d035118be067a479bf9d0ae25653e',
      '0150e158a513973babce7a5965b2a8a9b1d646e2bac7ca97bc32a2cd97f91f28',
    ]);
    // The rule has published cases in 2022 and 2026 and statute cases in 2030 only.
    const years = (statute: boolean) => [
      ...new Set(
        fixtures
          .flatMap((f) => f.cases)
          .filter((c) => isStatuteCase(c) === statute)
          .map((c) => Number(c.contest.date.slice(0, 4))),
      ),
    ];
    expect(years(false).sort()).toEqual([2022, 2026]);
    expect(years(true)).toEqual([2030]);
    expect(OK_COURTS_FIXTURES.every((f) => f.cases.every((c) => !isStatuteCase(c)))).toBe(true);
    // Without the statute cases the rule has two contest years, and the checker says so.
    expect(
      checkThreeYearsAndRoll({ ...suite, fixtures: OK_COURTS_FIXTURES }).map((p) => p.where),
    ).toContain('ok.ok_court_district.nonpartisan');
    expect(OK_COURTS_STATE_TEST_CASES).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    expect(okCourtsPart.family).toBe('courts');
    expect(okCourtsPart.schedules).toEqual([OK_COURT_RETENTION, OK_COURT_DISTRICT]);
    expect(okCourtsPart.trackSets).toEqual([OK_COURT_RETENTION, OK_COURT_DISTRICT]);
    // The pipeline's fragment test (stages/pilots/ok.courts.test.ts) checks that the fragment names
    // each id and no other.
    for (const id of [...okCourtsPart.schedules, ...okCourtsPart.trackSets]) {
      expect(id.startsWith('ok_court_'), id).toBe(true);
      expect(
        fixtures.some((f) => [...f.contests, ...f.cases].some((c) => c.office.schedule === id)),
        id,
      ).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of fixtures) {
      for (const fixtureCase of fixture.cases) {
        const tracks = rules.filingTracks({
          office: office(fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        });
        const kinds = tracks.map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
    for (const fixtureOfficeRef of TRIAL_FIXTURE_OFFICES) {
      const ref = office(fixtureOfficeRef, 'kinds');
      for (const contest of rules.contests({ office: ref, year: 2026 })) {
        const kinds = rules.filingTracks({ office: ref, contest }).map((t) => t.track);
        expect(new Set(kinds).size).toBe(kinds.length);
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(okCourtsPart.runPlanOfficeTypes).toEqual(OK_COURT_RUN_PLAN_TYPES);
    const given: [string, TrackKind | null][] = [
      ['trial-judge', 'nonpartisan'],
      ['state-appellate-judge', null],
    ];
    for (const [officeTypeId, track] of given) {
      const template = rules.runPlan(officeTypeId, track, '2026-01-15');
      if (template === null) {
        throw new Error(`no ${String(track)} run plan for ${officeTypeId}`);
      }
      expect(() => {
        assertRunPlanTemplate(template, 'OK');
      }).not.toThrow();
    }
    for (const officeTypeId of OK_COURT_RUN_PLAN_TYPES) {
      for (const track of ALL_TRACKS) {
        if (given.some(([type, kind]) => type === officeTypeId && kind === track)) {
          continue;
        }
        expect(
          rules.runPlan(officeTypeId, track, '2026-01-15'),
          `${officeTypeId} ${String(track)}`,
        ).toBeNull();
      }
    }
    expect(rules.runPlan('trial-judge', 'nonpartisan', '2021-12-31')).toBeNull();
    expect(rules.runPlan('county-clerk', 'nonpartisan', '2026-01-15')).toBeNull();
  });

  it('run plan for a district court filer', () => {
    const template = rules.runPlan('trial-judge', 'nonpartisan', '2026-01-15');
    expect(template?.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
      ['check_eligibility', 'always', null, []],
      ['choose_ballot_line', 'partisan', null, []],
      ['collect_signatures', 'signatures', 'closes_on', ['petition']],
      ['prepare_declaration', 'always', 'closes_on', ['declaration']],
      ['pay_filing_fee', 'fee', 'closes_on', []],
      ['file_paperwork', 'always', 'closes_on', []],
      ['confirm_on_ballot', 'always', null, []],
    ]);
    // The petition in lieu of the fee goes in with the declaration (26 O.S. § 5-112(A)), the fee is
    // $500 and the declaration goes to the State Election Board (§ 5-102).
    expect(template?.steps.map((s) => s.note?.ruleCitation ?? null)).toEqual([
      null,
      null,
      '26 O.S. § 5-112(A)',
      null,
      '26 O.S. § 5-112(A)(2)(g)',
      '26 O.S. § 5-102',
      null,
    ]);
  });

  it('run plan for a sitting appellate judge', () => {
    const template = rules.runPlan('state-appellate-judge', null, '2026-01-15');
    expect(template?.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    const declaration = template?.steps.find((s) => s.id === 'prepare_declaration')?.note;
    expect(declaration?.ruleCitation).toBe('Okla. Const. art. VII-B, § 2');
    expect(declaration?.quote).toContain(
      'not less than sixty (60) days before the date of such election',
    );
    expect(template?.steps.find((s) => s.id === 'pay_filing_fee')?.note?.ruleCitation).toBe(
      '26 O.S. § 11-104',
    );
  });

  it('retention contests take no filing', () => {
    // A Supreme Court seat's general: the question of its retention (Const. art. VII-B, § 2), with no
    // track; the declaration of candidacy is the run plan's note.
    const seat = office(SUPREME_COURT_1, 'retention');
    const contests = rules.contests({ office: seat, year: 2026 });
    expect(refs(contests)).toEqual([{ date: '2026-11-03', kind: 'retention', party: null }]);
    expect(contests.map((c) => c.electsOutright)).toEqual([false]);
    for (const contest of contests) {
      expect(rules.filingTracks({ office: seat, contest })).toEqual([]);
    }
    expect(
      rules.filingTracks({
        office: seat,
        contest: { date: '2026-11-03', kind: 'general', party: null },
      }),
    ).toEqual([]);
  });

  it('each retention seat stands in the year its term ends', () => {
    // The 2024 Terms of Office: Supreme Court District 1 next on the ballot in 2026, District 2 in
    // 2028, District 3 in 2024; six-year terms (Const. art. VII-B, § 5). Over 2024 to 2029 each seat
    // has one question, on the general election day of that year.
    const years = [2024, 2025, 2026, 2027, 2028, 2029];
    const dates = (fixture: FixtureOffice) =>
      years.flatMap((year) => refs(rules.contests({ office: office(fixture, 'cycle'), year })));
    expect(dates(SUPREME_COURT_3)).toEqual([
      { date: '2024-11-05', kind: 'retention', party: null },
    ]);
    expect(dates(SUPREME_COURT_1)).toEqual([
      { date: '2026-11-03', kind: 'retention', party: null },
    ]);
    expect(dates(SUPREME_COURT_2)).toEqual([
      { date: '2028-11-07', kind: 'retention', party: null },
    ]);
    expect(dates(CIVIL_APPEALS_5_1)).toEqual([
      { date: '2024-11-05', kind: 'retention', party: null },
    ]);
    // 2030 is six years after 2024.
    expect(refs(rules.contests({ office: office(SUPREME_COURT_3, 'cycle'), year: 2030 }))).toEqual([
      { date: '2030-11-05', kind: 'retention', party: null },
    ]);
    // Twenty-six seats: nine justices, five criminal and twelve civil appeals judges.
    expect(OK_COURT_RETENTION_CYCLES.size).toBe(26);
    for (const [key, cycle] of OK_COURT_RETENTION_CYCLES) {
      expect([2024, 2026, 2028], key).toContain(cycle.next);
      expect(cycle.citation.quote, key).toContain(` 6 ${String(cycle.next)}`);
    }
    // A key the sheet does not list has no year: no contest (D-923).
    const unknown = { ...office(SUPREME_COURT_1, 'unknown'), templateKey: 'supreme-court-justice' };
    expect(rules.contests({ office: unknown, year: 2026 })).toEqual([]);
    expect(RETENTION_FIXTURE_OFFICES).toHaveLength(8);
  });

  it('the district courts elect every four years from 2026', () => {
    for (const fixtureOfficeRef of TRIAL_FIXTURE_OFFICES) {
      const ref = office(fixtureOfficeRef, 'years');
      expect(rules.contests({ office: ref, year: 2024 }), fixtureOfficeRef.templateKey).toEqual([]);
      expect(rules.contests({ office: ref, year: 2027 }), fixtureOfficeRef.templateKey).toEqual([]);
      expect(refs(rules.contests({ office: ref, year: 2030 }))).toEqual([
        { date: '2030-06-18', kind: 'primary', party: null },
        { date: '2030-11-05', kind: 'general', party: null },
      ]);
    }
    // No runoff primary is held for a judicial office (26 O.S. §§ 11-110 to 11-113).
    const kinds = TRIAL_FIXTURE_OFFICES.flatMap((f) =>
      rules.contests({ office: office(f, 'kinds'), year: 2026 }).map((c) => c.kind),
    );
    expect(kinds).not.toContain('primary_runoff');
  });

  it('a majority at the primary elects only where the nominating district is the whole district', () => {
    // 26 O.S. § 11-113: an associate district judge, and a district judge nominated by the whole
    // judicial district; § 11-112: otherwise the two leaders go on to the general.
    const primaryOf = (fixture: FixtureOffice) =>
      rules
        .contests({ office: office(fixture, 'majority'), year: 2026 })
        .find((c) => c.kind === 'primary');
    expect(primaryOf(DISTRICT_7_OFFICE_5)?.electsOutright).toBe(true);
    expect(primaryOf(DISTRICT_21_OFFICE_1)?.electsOutright).toBe(true);
    expect(primaryOf(TULSA_ASSOCIATE_JUDGE)?.electsOutright).toBe(true);
    expect(primaryOf(DISTRICT_14_OFFICE_1)?.electsOutright).toBe(false);
    expect(OK_COURT_NOT_COEXTENSIVE.size).toBe(14);
    expect(primaryElects(ASSOCIATE_DISTRICT_JUDGE)).toBe(true);
    expect(primaryElects('district-judge-district-12-office-2')).toBe(true);
    expect(primaryElects('district-judge-district-12-office-3')).toBe(false);
  });

  it('district court filers file in the April period', () => {
    const ref = office(DISTRICT_14_OFFICE_1, 'april');
    const [primary, general] = rules.contests({ office: ref, year: 2026 });
    const tracks = rules.filingTracks({
      office: ref,
      contest: { date: primary?.date ?? '', kind: 'primary', party: null },
    });
    expect(
      tracks.map((t) => [
        t.track,
        t.opensOn?.value,
        t.closesOn.value,
        t.closesTime?.value,
        t.fee?.value,
        t.alternatives.map((a) => a.signatures.value),
        t.whereToFile?.value,
        t.withdrawalDeadline?.value,
      ]),
    ).toEqual([
      [
        'nonpartisan',
        '2026-04-01',
        '2026-04-03',
        '17:00',
        { kind: 'fixed', cents: 50_000 },
        [{ kind: 'percent_of_registered', percent: 2 }],
        'The Secretary of the State Election Board',
        '2026-04-07',
      ],
    ]);
    // The general election takes no filing of its own: its candidates are the April filers.
    expect(
      rules.filingTracks({
        office: ref,
        contest: { date: general?.date ?? '', kind: 'general', party: null },
      }),
    ).toEqual([]);
  });

  it('write-in follows the code', () => {
    // 26 O.S. § 7-127(1): a written-in name is not counted, so no write-in track.
    expect(OK_COURT_WRITE_IN_RULE.quote).toBe(
      'If the name of any person is written on a ballot, the name shall not be counted;',
    );
    for (const fixtureOfficeRef of [...TRIAL_FIXTURE_OFFICES, ...RETENTION_FIXTURE_OFFICES]) {
      const ref = office(fixtureOfficeRef, 'write-in');
      for (const year of [2024, 2026]) {
        for (const contest of rules.contests({ office: ref, year })) {
          expect(rules.filingTracks({ office: ref, contest }).map((t) => t.track)).not.toContain(
            'write_in',
          );
        }
      }
    }
  });

  it('no closing hour without a source', () => {
    for (const fixture of fixtures) {
      for (const fixtureCase of fixture.cases) {
        for (const track of rules.filingTracks({
          office: office(fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        })) {
          if (track.closesTime !== null) {
            expect(track.closesTime.citation.quote, fixtureCase.id).toContain('5:00 p.m.');
            expect(track.closesTime.value).toBe('17:00');
          }
        }
      }
    }
  });

  it('the retention result is certified on the Tuesday after the general', () => {
    // 26 O.S. § 11-106: by 5:00 p.m. on the Tuesday next following the general election.
    const certified = rules.certificationDate({
      office: office(SUPREME_COURT_1, 'certified'),
      contest: { date: '2026-11-03', kind: 'retention', party: null },
    });
    expect(certified?.value).toBe('2026-11-10');
    expect(certified?.citation.citation).toBe('26 O.S. § 11-106');
    expect(
      rules.certificationDate({
        office: office(DISTRICT_7_OFFICE_5, 'certified'),
        contest: { date: '2026-11-03', kind: 'general', party: null },
      }),
    ).toBeNull();
  });

  it('no computed date in a fixture', () => {
    // D-380: Oklahoma's computed first_2028_window_opens of data/wave-dates.yaml, and no 2028 date.
    for (const fixture of OK_COURTS_FIXTURES) {
      const text = JSON.stringify(fixture);
      expect(text, fixture.source.url).not.toContain('2027-12-06');
      expect(text, fixture.source.url).not.toMatch(/2028-\d\d-\d\d/);
    }
  });

  it('answers only its own ids and served years', () => {
    const other = { ...office(DISTRICT_7_OFFICE_5, 'other'), schedule: 'ok_other' };
    expect(() => rules.contests({ office: other, year: 2026 })).not.toThrow();
    expect(() =>
      okCourtsPart.contests({ office: other, year: 2026 }, (year) => rules.holidays(year)),
    ).toThrow(RangeError);
    expect(() =>
      rules.contests({ office: office(DISTRICT_7_OFFICE_5, 'early'), year: 2020 }),
    ).toThrow(RangeError);
  });
});
