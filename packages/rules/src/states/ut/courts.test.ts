import { describe, expect, it } from 'vitest';
import { UT_COURTS_FIXTURES } from '../../__fixtures__/ut/courts/index.ts';
import {
  DISTRICT_COURT_JUDGE,
  SUPREME_COURT_JUSTICE,
} from '../../__fixtures__/ut/courts/offices.ts';
import { fixtureOffice, runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { federalHolidayCalendar, partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  declarationCloses,
  declarationOpens,
  FEE_TEXT_FROM,
  FIRST_SERVED_DATE,
  UT_COURT_OFFICE_TYPES,
  UT_COURT_RETENTION,
  UT_COURT_RETENTION_PLAN,
  utCourtsPart,
} from './courts.ts';

/**
 * The part alone with the federal holidays: no date of its fixtures falls near a Utah-only holiday
 * (Pioneer Day is July 24, after every July 15 the declaration period can reach).
 */
const rules = partRulesForTest('UT', utCourtsPart);
const holidays = federalHolidayCalendar('UT');

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ut.ut_court_retention.incumbent',
    trackSet: UT_COURT_RETENTION,
    track: 'incumbent',
    // No published notice searched from 2022 on shows the period moved; the 2018 notice moved both
    // ends off Sundays (July 2 to July 16), but no holiday list serves 2018, so it is no fixture.
    rolled: {
      published: false,
      fields: [
        { field: 'opensOn', weekday: null },
        { field: 'closesOn', weekday: null },
      ],
      direction: 'next_business_day',
      searchedYears: [2022, 2024, 2026],
      // 2030 and 2032 keep July 1 and July 15 on a Monday and a Thursday; in 2034 July 15 is a
      // Saturday, which 20A-1-104(4) extends to Monday, July 17.
      rollCase: { year: 2034, field: 'closesOn', unrolled: '2034-07-15', expected: '2034-07-17' },
      reason:
        'July 1 and July 15 fall on any weekday; 20A-1-104(4) extends a deadline that ends on a weekend or holiday to the next business day, and the 2022, 2024 and 2026 notices fall on business days.',
    },
  },
];

describe('the courts part alone', () => {
  runStateRulesSuite({
    state: 'UT',
    rules,
    fixtures: UT_COURTS_FIXTURES,
    declaredRules,
    officialHosts: ['vote.utah.gov', 'le.utah.gov'],
    // Every justice and judge stands for retention on the nonpartisan ballot: no partisan court office.
    partisanOfficeTypes: [],
    partyPrimaryExempt: true,
  });
});

const supreme: OfficeRef = fixtureOffice('UT', SUPREME_COURT_JUSTICE, 'supreme court');
const district: OfficeRef = fixtureOffice('UT', DISTRICT_COURT_JUDGE, 'district court');
const RETENTION_2026: ContestRef = { date: '2026-11-03', kind: 'retention', party: null };

describe('Utah courts part', () => {
  it('fixtures reproduce the published calendars', () => {
    for (const office of [supreme, district]) {
      for (const [year, general, opens, closes] of [
        [2022, '2022-11-08', '2022-07-01', '2022-07-15'],
        [2024, '2024-11-05', '2024-07-01', '2024-07-15'],
        [2026, '2026-11-03', '2026-07-01', '2026-07-15'],
      ] as const) {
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
    expect(UT_COURTS_FIXTURES.map((f) => f.source.sha256)).toEqual([
      '43ba84d1dec40bfaf70b67adffcc5dbb86f30dee5b94751a60361cb65f72c5d0',
      '2c834d5ae84e2747647f1dea142b754b3ecfc5abff7db494a5315e1692d71d40',
      '5e0bb63570aa68bc97807fdd2227518f5be2473e8cac021fe6373e0aceeadb6d',
    ]);
  });

  it('ids carry the family prefix', () => {
    // The pipeline's fragment test (stages/pilots/ut.courts.test.ts) checks that the fragment names
    // each id and no other.
    expect(utCourtsPart.family).toBe('courts');
    expect(utCourtsPart.schedules).toEqual(['ut_court_retention']);
    expect(utCourtsPart.trackSets).toEqual(['ut_court_retention']);
    for (const id of [...utCourtsPart.schedules, ...utCourtsPart.trackSets]) {
      expect(id.startsWith('ut_court_')).toBe(true);
      expect(
        UT_COURTS_FIXTURES.some((f) =>
          f.cases.some((c) => c.office.trackSet === id && c.office.schedule === id),
        ),
      ).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of UT_COURTS_FIXTURES) {
      for (const contest of fixture.contests) {
        const office = fixtureOffice('UT', contest.office, contest.id);
        for (const out of rules.contests({ office, year: contest.year })) {
          const kinds = rules
            .filingTracks({ office, contest: { date: out.date, kind: out.kind, party: out.party } })
            .map((track) => track.track);
          expect(new Set(kinds).size).toBe(kinds.length);
          expect(kinds).toEqual(['incumbent']);
        }
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(utCourtsPart.runPlanOfficeTypes).toEqual(['state-appellate-judge', 'trial-judge']);
    const tracks: (TrackKind | null)[] = [
      'incumbent',
      'party_primary',
      'independent',
      'nonpartisan',
      'write_in',
      null,
    ];
    for (const officeTypeId of UT_COURT_OFFICE_TYPES) {
      for (const track of tracks) {
        const plan = rules.runPlan(officeTypeId, track, '2026-06-01');
        if (track !== 'incumbent') {
          // Only the sitting justice or judge files, and only the declaration to be retained.
          expect(plan, `${officeTypeId} ${String(track)}`).toBeNull();
          continue;
        }
        expect(plan).toEqual(UT_COURT_RETENTION_PLAN);
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'UT');
          }).not.toThrow();
          expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
            ['check_eligibility', null],
            ['choose_ballot_line', null],
            ['collect_signatures', 'petition_due'],
            ['prepare_declaration', 'closes_on'],
            ['pay_filing_fee', 'closes_on'],
            ['file_paperwork', 'closes_on'],
            ['confirm_on_ballot', null],
          ]);
          expect(plan.steps[3]?.note?.ruleCitation).toBe('Utah Code 20A-12-201(2)(a)(i)');
          expect(plan.steps[4]?.note?.ruleCitation).toBe('Utah Code 20A-12-201(2)(a)(ii)');
          expect(plan.steps[6]?.note?.ruleCitation).toBe('Utah Code 20A-12-201(1)(a)');
        }
      }
    }
    expect(rules.runPlan('county-clerk', 'incumbent', '2026-06-01')).toBeNull();
    expect(rules.runPlan('trial-judge', 'incumbent', '2026-03-12')).toBeNull();
  });

  it('retention is on the regular general election ballot of each even year alone', () => {
    // 20A-1-201(1): the first Tuesday after the first Monday in November of each even year.
    expect(rules.contests({ office: supreme, year: 2027 })).toEqual([]);
    const [general] = rules.contests({ office: supreme, year: 2030 });
    expect(general?.date).toBe('2030-11-05');
    expect(general?.party).toBeNull();
    expect(general?.electsOutright).toBe(false);
    expect(general?.dateCitation.citation).toBe('Utah Code 20A-1-201(1)');
    expect(() => rules.contests({ office: supreme, year: 2020 })).toThrow(RangeError);
  });

  it('the sitting judge files a declaration with its fee from July 1 to 5 p.m. on July 15', () => {
    const [track] = rules.filingTracks({ office: district, contest: RETENTION_2026 });
    expect(track?.track).toBe('incumbent');
    expect(track?.opensOn?.value).toBe('2026-07-01');
    expect(track?.closesOn.value).toBe('2026-07-15');
    expect(track?.closesTime?.value).toBe('17:00');
    expect(track?.closesTime?.citation.citation).toBe('Utah Code 20A-12-201(2)(a)(i)');
    expect(track?.fee?.value).toEqual({ kind: 'fixed', cents: 5000 });
    expect(track?.fee?.citation.citation).toBe('Utah Code 20A-12-201(2)(a)(ii)');
    expect(track?.whereToFile?.value).toBe(
      "the lieutenant governor, or the county clerk of the candidate's county of residence",
    );
    expect(track?.signatures?.value).toEqual({ kind: 'none' });
    expect(track?.signatures?.citation.citation).toBe('Utah Code 20A-12-201(2)(a)(i)');
    expect(track?.petitionDue).toBeNull();
    // The fee and the filing office are cited only from the version of the section read.
    const [older] = rules.filingTracks({
      office: district,
      contest: { date: '2024-11-05', kind: 'retention', party: null },
    });
    expect(FEE_TEXT_FROM).toBe('2026-03-13');
    expect(older?.fee).toBeNull();
    expect(older?.whereToFile).toBeNull();
  });

  it('a period that meets a weekend moves to the next business day', () => {
    // The opening moves as the 2018 notice moved it (July 1 and July 15, 2018 were Sundays; the
    // notice gives Monday, July 2 to Monday, July 16); no holiday list serves 2018, so 2034 shows it.
    const opens = declarationOpens(2034, holidays);
    expect(opens.value).toBe('2034-07-03');
    expect(opens.citation.sourceUrl).toBe(
      'https://vote.utah.gov/wp-content/uploads/2023/09/2018-Election-Notice.pdf',
    );
    const closes = declarationCloses(2034, holidays);
    expect(closes.value).toBe('2034-07-17');
    expect(closes.citation.citation).toBe('Utah Code 20A-1-104(4)');
    const plain = declarationCloses(2026, holidays);
    expect(plain.value).toBe('2026-07-15');
    expect(plain.citation.quote).toContain('ending at 5 p.m. on July 15');
    expect(declarationOpens(2026, holidays).citation.citation).toBe(
      'Utah Code 20A-12-201(2)(a)(i)',
    );
  });

  it('the state canvass is the fourth Monday of November', () => {
    const date = rules.certificationDate({ office: supreme, contest: RETENTION_2026 });
    expect(date?.value).toBe('2026-11-23');
    expect(date?.citation.citation).toBe('Utah Code 20A-4-306(1)(a)(i)');
    expect(
      rules.certificationDate({
        office: district,
        contest: { date: '2024-11-05', kind: 'retention', party: null },
      })?.value,
    ).toBe('2024-11-25');
  });

  it('a contest before the texts read, another kind, or another track set gets no track', () => {
    expect(FIRST_SERVED_DATE).toBe('2022-01-01');
    expect(
      rules.filingTracks({
        office: supreme,
        contest: { date: '2020-11-03', kind: 'retention', party: null },
      }),
    ).toEqual([]);
    expect(
      rules.filingTracks({
        office: supreme,
        contest: { date: '2026-06-23', kind: 'primary', party: null },
      }),
    ).toEqual([]);
    const other: OfficeRef = {
      state: 'UT',
      templateKey: 'county-clerk',
      officeTypeId: 'county-clerk',
      jurisdictionKind: 'county',
      countyGeoid: '49035',
      partisan: true,
      schedule: 'ut_county_regular',
      trackSet: 'ut_county_partisan',
      staggerGroup: null,
      termYears: 4,
      payAnnualCents: null,
      population: null,
      derivedCycle: null,
    };
    expect(() =>
      utCourtsPart.filingTracks({ office: other, contest: RETENTION_2026 }, holidays),
    ).toThrow(RangeError);
    expect(() => utCourtsPart.contests({ office: other, year: 2026 }, holidays)).toThrow(
      RangeError,
    );
  });

  it('no computed 2028 date in a fixture', () => {
    const text = JSON.stringify(UT_COURTS_FIXTURES);
    expect(text).not.toMatch(/2027-|2028-/);
  });
});

describe('Utah courts statute pass', () => {
  /** The fixtures' declaration case of one office in one year. */
  function declarationCase(templateKey: string, year: number) {
    const found = UT_COURTS_FIXTURES.flatMap((f) => f.cases).find(
      (c) => c.office.templateKey === templateKey && c.contest.date.startsWith(String(year)),
    );
    if (found === undefined) {
      throw new Error(`no declaration case for ${templateKey} in ${String(year)}`);
    }
    return found;
  }

  it('retention contests are retention', () => {
    // 20A-12-201(1): the unopposed retention question is on the regular general election ballot,
    // held in each even year (20A-1-201(1)); 20A-12-201(5)(a): more yes than no votes keeps the
    // judge, so the contest elects nobody outright and carries no party.
    for (const office of [supreme, district]) {
      for (const year of [2022, 2024, 2026]) {
        const contests = rules.contests({ office, year });
        expect(contests.map((c) => [c.kind, c.party, c.electsOutright])).toEqual([
          ['retention', null, false],
        ]);
        const fixture = declarationCase(office.templateKey, year);
        for (const contest of contests) {
          expect(contest.date).toBe(fixture.contest.date);
          const tracks = rules.filingTracks({
            office,
            contest: { date: contest.date, kind: contest.kind, party: contest.party },
          });
          expect(
            tracks.map((t) => ({
              track: t.track,
              opensOn: t.opensOn?.value,
              closesOn: t.closesOn.value,
            })),
          ).toEqual(fixture.expect);
        }
      }
    }
  });

  it('no retention without an anchored year', () => {
    // No regular general election is held in an odd year (20A-1-201(1)), so no retention question.
    for (const office of [supreme, district]) {
      for (const year of [2023, 2025, 2027, 2029]) {
        expect(rules.contests({ office, year }), String(year)).toEqual([]);
      }
    }
  });

  it('a candidates’ general on the same date is not the retention question', () => {
    const general: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
    expect(rules.filingTracks({ office: supreme, contest: general })).toEqual([]);
    expect(rules.certificationDate({ office: supreme, contest: general })).toBeNull();
  });
});
