import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  AK_COURTS_DECLARED_RULES,
  AK_COURTS_FIXTURES,
  COURT_OF_APPEALS_JUDGE,
  SUPREME_COURT_JUSTICE,
} from '../../__fixtures__/ak/courts/index.ts';
import {
  checkCitesStatute,
  checkFallsWhereItFalls,
  checkMatchesCalendar,
  checkThreeYearsAndRoll,
  checkValidFrom,
  fixtureOffice,
  runStateRulesSuite,
} from '../../testing/check-fixtures.ts';
import type { FallsWhereItFalls, StateSuiteInput } from '../../testing/check-fixtures.ts';
import { federalHolidayCalendar, partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  AK_COURT_OFFICE_TYPES,
  AK_COURT_RETENTION,
  AK_COURT_RETENTION_PLAN,
  FIRST_SERVED_DATE,
  WITHDRAWAL_DAYS_BEFORE,
  akCourtsPart,
  declarationDue,
  withdrawalDue,
} from './courts.ts';

/**
 * The part alone with the federal holidays: the declaration's last day is August 1, which the code
 * leaves where it falls, so no case waits for the state's own list.
 */
const rules = partRulesForTest('AK', akCourtsPart);
const holidays = federalHolidayCalendar('AK');

const suite: StateSuiteInput = {
  state: 'AK',
  rules,
  fixtures: AK_COURTS_FIXTURES,
  declaredRules: AK_COURTS_DECLARED_RULES,
  officialHosts: ['www.elections.alaska.gov', 'www.akleg.gov'],
  // Every justice and judge stands for retention on a nonpartisan ballot: no partisan court office.
  partisanOfficeTypes: [],
  partyPrimaryExempt: true,
};

describe('the courts part alone', () => {
  runStateRulesSuite(suite);
});

const supreme: OfficeRef = fixtureOffice('AK', SUPREME_COURT_JUSTICE, 'supreme court');
const appeals: OfficeRef = fixtureOffice('AK', COURT_OF_APPEALS_JUDGE, 'court of appeals');
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'retention', party: null };
const ALL_TRACKS: (TrackKind | null)[] = [
  'incumbent',
  'party_primary',
  'independent',
  'nonpartisan',
  'write_in',
  null,
];

/** A trial court office as a held entry would write it, for the court-by-key cases. */
function trialOffice(templateKey: string): OfficeRef {
  return fixtureOffice(
    'AK',
    { ...SUPREME_COURT_JUSTICE, templateKey, officeTypeId: 'trial-judge' },
    templateKey,
  );
}

describe('Alaska courts part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      expect([
        ...checkMatchesCalendar(suite),
        ...checkCitesStatute(suite),
        ...checkValidFrom(suite),
        ...checkThreeYearsAndRoll(suite),
      ]).toEqual([]);
    });
    // The three packets' published dates, written by hand.
    for (const [year, general, closes, withdrawal] of [
      [2022, '2022-11-08', '2022-08-01', '2022-09-05'],
      [2024, '2024-11-05', '2024-08-01', '2024-09-02'],
      [2026, '2026-11-03', '2026-08-01', '2026-08-31'],
    ] as const) {
      for (const office of [supreme, appeals]) {
        expect(
          rules.contests({ office, year }).map(({ date, kind, party }) => [date, kind, party]),
        ).toEqual([[general, 'retention', null]]);
        const tracks = rules.filingTracks({
          office,
          contest: { date: general, kind: 'retention', party: null },
        });
        expect(
          tracks.map((t) => [
            t.track,
            t.opensOn?.value ?? null,
            t.closesOn.value,
            t.withdrawalDeadline?.value,
          ]),
        ).toEqual([['incumbent', null, closes, withdrawal]]);
        expect(tracks[0]?.opensOn).toMatchObject({ kind: 'not_set_by_law', value: null });
      }
    }
    expect(AK_COURTS_FIXTURES.map((f) => f.source.sha256)).toEqual([
      '9c58eec8ee1444242e8f2f156ba4afa9f679ff8134715cc63eb1d53706727575',
      '3c085f81b5f0e47723595385594fc2c41263352350945289329e61917fd80989',
      'ac8670ecc878466c259bfe255996e03ea54a0056cdc6d0bda26eaf39e4d8c6ac',
    ]);
  });

  it('the declaration falls where it falls', () => {
    const [declaration] = AK_COURTS_DECLARED_RULES;
    if (declaration === undefined) {
      throw new Error('no declaration');
    }
    expect(declaration.id).toBe('ak.ak_court_retention.incumbent');
    const proof = declaration.rolled as FallsWhereItFalls;
    expect(proof.fallsWhereItFalls).toBe(true);
    expect(proof.on).toEqual({ monthDay: '08-01' });
    expect(checkFallsWhereItFalls(suite, { ...declaration, rolled: proof })).toEqual([]);
    // Saturday, August 1, 2026 is published unmoved; Sunday, August 1, 2032 stays August 1.
    expect(new Date('2026-08-01T12:00:00Z').getUTCDay()).toBe(6);
    expect(declarationDue(supreme, '2032-11-02').value).toBe('2032-08-01');
    expect(new Date('2032-08-01T12:00:00Z').getUTCDay()).toBe(0);
    // A module that moved the 2026 date would fail the proof.
    const moved = {
      ...rules,
      filingTracks: (input: Parameters<typeof rules.filingTracks>[0]) =>
        rules
          .filingTracks(input)
          .map((t) =>
            t.closesOn.value === '2026-08-01'
              ? { ...t, closesOn: { ...t.closesOn, value: '2026-08-03' } }
              : t,
          ),
    };
    expect(
      checkFallsWhereItFalls({ ...suite, rules: moved }, { ...declaration, rolled: proof }).length,
    ).toBeGreaterThan(0);
  });

  it('ids carry the family prefix', () => {
    expect(akCourtsPart.family).toBe('courts');
    expect(akCourtsPart.schedules).toEqual(['ak_court_retention']);
    expect(akCourtsPart.trackSets).toEqual(['ak_court_retention']);
    // The pipeline's fragment test (stages/pilots/ak.courts.test.ts) checks that the fragment names
    // each id and no other.
    for (const id of [...akCourtsPart.schedules, ...akCourtsPart.trackSets]) {
      expect(id.startsWith('ak_court_')).toBe(true);
      expect(
        AK_COURTS_FIXTURES.some((f) =>
          f.cases.some((c) => c.office.trackSet === id && c.office.schedule === id),
        ),
      ).toBe(true);
    }
    expect(AK_COURT_RETENTION).toBe('ak_court_retention');
  });

  it('one track of each kind', () => {
    for (const fixture of AK_COURTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const office = fixtureOffice('AK', fixtureCase.office, fixtureCase.id);
        const kinds = rules
          .filingTracks({ office, contest: fixtureCase.contest })
          .map((track) => track.track);
        expect(new Set(kinds).size).toBe(kinds.length);
        expect(kinds).toEqual(['incumbent']);
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(akCourtsPart.runPlanOfficeTypes).toEqual(['state-appellate-judge']);
    for (const officeTypeId of AK_COURT_OFFICE_TYPES) {
      for (const track of ALL_TRACKS) {
        const plan = rules.runPlan(officeTypeId, track, '2026-06-01');
        if (track !== 'incumbent') {
          // Only the sitting justice or judge files, and only the declaration for retention.
          expect(plan, `${officeTypeId} ${String(track)}`).toBeNull();
          continue;
        }
        expect(plan).toEqual(AK_COURT_RETENTION_PLAN);
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'AK');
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
          expect(plan.steps[6]?.note?.ruleCitation).toBe('AS 15.15.030(10)');
          expect(plan.steps[6]?.note?.quote).toContain('nonpartisan ballot');
          expect(plan.notarizationCents).toBeNull();
        }
      }
    }
    expect(rules.runPlan('trial-judge', 'incumbent', '2026-06-01')).toBeNull();
    expect(rules.runPlan('county-commission', 'incumbent', '2026-06-01')).toBeNull();
    expect(rules.runPlan('state-appellate-judge', 'incumbent', '2021-12-31')).toBeNull();
  });

  it('retention contests take no candidate filing', () => {
    // The brief's case: no candidate files for a retention seat. The one paper is the sitting
    // justice's own declaration for retention (AS 15.35.040), written as the incumbent's track.
    const [general] = rules.contests({ office: supreme, year: 2026 });
    expect(general?.date).toBe('2026-11-03');
    expect(general?.kind).toBe('retention');
    expect(general?.dateCitation.citation).toBe('AS 15.15.020');
    const tracks = rules.filingTracks({ office: supreme, contest: GENERAL_2026 });
    expect(tracks.map((t) => t.track)).toEqual(['incumbent']);
    for (const kind of ['party_primary', 'independent', 'nonpartisan', 'write_in'] as const) {
      expect(tracks.some((t) => t.track === kind)).toBe(false);
    }
    // A candidates' general or primary on another date is not the retention question.
    for (const contest of [
      { date: '2026-11-03', kind: 'general', party: null },
      { date: '2026-08-18', kind: 'primary', party: null },
    ] as const) {
      expect(rules.filingTracks({ office: supreme, contest })).toEqual([]);
    }
  });

  it('the fee is the court’s own', () => {
    const fees = (office: OfficeRef) =>
      rules
        .filingTracks({ office, contest: GENERAL_2026 })
        .map((t) => [t.fee?.value, t.fee?.citation.citation]);
    expect(fees(supreme)).toEqual([[{ kind: 'fixed', cents: 10_000 }, 'AS 15.35.041']]);
    expect(fees(appeals)).toEqual([[{ kind: 'fixed', cents: 10_000 }, 'AS 15.35.057']]);
    // The trial courts' keys, once the template places them: $30 each.
    expect(fees(trialOffice('superior-court-judge-first-district'))).toEqual([
      [{ kind: 'fixed', cents: 3_000 }, 'AS 15.35.071'],
    ]);
    expect(fees(trialOffice('district-court-judge-third-district'))).toEqual([
      [{ kind: 'fixed', cents: 3_000 }, 'AS 15.35.120'],
    ]);
    expect(() =>
      rules.filingTracks({ office: trialOffice('magistrate'), contest: GENERAL_2026 }),
    ).toThrow(RangeError);
  });

  it('each court cites its own declaration section', () => {
    const cited = (office: OfficeRef) =>
      rules
        .filingTracks({ office, contest: GENERAL_2026 })
        .map((t) => t.closesOn.citation.citation);
    expect(cited(supreme)).toEqual(['AS 15.35.040']);
    expect(cited(appeals)).toEqual(['AS 15.35.055']);
    expect(cited(trialOffice('superior-court-judge-fourth-district'))).toEqual(['AS 15.35.070']);
    expect(cited(trialOffice('district-court-judge-second-district'))).toEqual(['AS 15.35.110']);
  });

  it('no write-in track without a filing rule', () => {
    // AS 15.35 provides no write-in filing for a retention question.
    for (const contest of [GENERAL_2026, { date: '2030-11-05', kind: 'retention', party: null }]) {
      for (const office of [supreme, appeals]) {
        expect(
          rules
            .filingTracks({ office, contest: contest as ContestRef })
            .some((t) => t.track === 'write_in'),
        ).toBe(false);
      }
    }
  });

  it('no closing hour without a source', () => {
    // AS 15.35 states no hour; the packets' 5:00 p.m. is the Division's office hours.
    for (const fixture of AK_COURTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const office = fixtureOffice('AK', fixtureCase.office, fixtureCase.id);
        for (const track of rules.filingTracks({ office, contest: fixtureCase.contest })) {
          expect(track.closesTime).toBeNull();
        }
      }
    }
  });

  it('retention is on the general election ballot of each even year alone', () => {
    // AS 15.15.020: the Tuesday after the first Monday in November in every even numbered year.
    for (const office of [supreme, appeals]) {
      for (const year of [2023, 2025, 2027, 2029]) {
        expect(rules.contests({ office, year }), String(year)).toEqual([]);
      }
    }
    const [general] = rules.contests({ office: appeals, year: 2030 });
    expect(general?.date).toBe('2030-11-05');
    expect(general?.party).toBeNull();
    expect(general?.electsOutright).toBe(false);
    expect(() => rules.contests({ office: supreme, year: 2020 })).toThrow(RangeError);
  });

  it('only the sitting judge files, with the director, and may withdraw 64 days before', () => {
    const [track] = rules.filingTracks({ office: appeals, contest: GENERAL_2026 });
    expect(track?.track).toBe('incumbent');
    expect(track?.whereToFile?.value).toBe('the director of the Division of Elections');
    expect(track?.whereToFile?.citation.citation).toBe('AS 15.35.055');
    expect(track?.signatures?.value).toEqual({ kind: 'none' });
    expect(track?.petitionDue).toBeNull();
    expect(track?.alternatives).toEqual([]);
    expect(track?.withdrawalDeadline?.value).toBe('2026-08-31');
    expect(track?.withdrawalDeadline?.citation.citation).toBe('AS 15.35.135(b)');
    expect(WITHDRAWAL_DAYS_BEFORE).toBe(64);
    // 64 days before Tuesday, 8 November 2022 is Monday, 5 September 2022, Labor Day, which the
    // Division printed unmoved.
    expect(withdrawalDue('2022-11-08').value).toBe('2022-09-05');
    expect(holidays(2022).holidays.some((h) => h.date === '2022-09-05')).toBe(true);
    // Official 2026 general certification date is returned; other elections stay null.
    expect(rules.certificationDate({ office: appeals, contest: GENERAL_2026 })?.value).toBe(
      '2026-11-23',
    );
    expect(
      rules.certificationDate({
        office: appeals,
        contest: { date: '2028-11-07', kind: 'retention', party: null },
      }),
    ).toBeNull();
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
      state: 'AK',
      templateKey: 'borough-assembly',
      officeTypeId: 'county-commission',
      jurisdictionKind: 'county',
      countyGeoid: '02170',
      partisan: false,
      schedule: 'ak_county_regular',
      trackSet: 'ak_county_regular',
      staggerGroup: null,
      termYears: 3,
      payAnnualCents: null,
      population: null,
      derivedCycle: null,
    };
    expect(() =>
      akCourtsPart.filingTracks({ office: other, contest: GENERAL_2026 }, holidays),
    ).toThrow(RangeError);
    expect(() => akCourtsPart.contests({ office: other, year: 2026 }, holidays)).toThrow(
      RangeError,
    );
    expect(() =>
      akCourtsPart.certificationDate({ office: other, contest: GENERAL_2026 }, holidays),
    ).toThrow(RangeError);
  });

  it('no computed date in a fixture', () => {
    // The 2028 cycle is not published yet (D-380); data/wave-dates.yaml has no AK row.
    const text = JSON.stringify(AK_COURTS_FIXTURES);
    expect(text).not.toMatch(/2027-|2028-/);
  });
});
