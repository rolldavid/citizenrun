import { describe, expect, it } from 'vitest';
import { NE_COURTS_FIXTURES } from '../../__fixtures__/ne/courts/index.ts';
import { DISTRICT_COURT_JUDGE, SUPREME_COURT_JUDGE } from '../../__fixtures__/ne/courts/offices.ts';
import { fixtureOffice, runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { federalHolidayCalendar, partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  FIRST_SERVED_DATE,
  NE_COURT_OFFICE_TYPES,
  NE_COURT_RETENTION,
  NE_COURT_RETENTION_PLAN,
  neCourtsPart,
  retentionRequestDue,
} from './courts.ts';

/** The part alone with the federal holidays: no date of its fixtures falls near a state-only holiday. */
const rules = partRulesForTest('NE', neCourtsPart);
const holidays = federalHolidayCalendar('NE');

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ne.ne_court_retention.incumbent',
    trackSet: NE_COURT_RETENTION,
    track: 'incumbent',
    // 24-814's August 1 fell on Saturday in 2026; 32-206(3) gives the next business day, Monday 3.
    rolled: {
      caseId: 'ne-2026-supreme-court-retention-request',
      field: 'closesOn',
      unrolled: '2026-08-01',
      direction: 'next_business_day',
    },
  },
];

describe('the courts part alone', () => {
  runStateRulesSuite({
    state: 'NE',
    rules,
    fixtures: NE_COURTS_FIXTURES,
    declaredRules,
    officialHosts: ['sos.nebraska.gov', 'nebraskalegislature.gov'],
    // Every judge stands for retention on the nonpolitical ballot (24-815): no partisan court office.
    partisanOfficeTypes: [],
    partyPrimaryExempt: true,
  });
});

const supreme: OfficeRef = fixtureOffice('NE', SUPREME_COURT_JUDGE, 'supreme court');
const district: OfficeRef = fixtureOffice('NE', DISTRICT_COURT_JUDGE, 'district court');
const RETENTION_2026: ContestRef = { date: '2026-11-03', kind: 'retention', party: null };

describe('Nebraska courts part', () => {
  it('fixtures reproduce the published calendars', () => {
    for (const office of [supreme, district]) {
      for (const [year, general, due] of [
        [2022, '2022-11-08', '2022-08-01'],
        [2024, '2024-11-05', '2024-08-01'],
        [2026, '2026-11-03', '2026-08-03'],
      ] as const) {
        expect(
          rules.contests({ office, year }).map(({ date, kind, party }) => [date, kind, party]),
        ).toEqual([[general, 'retention', null]]);
        const tracks = rules.filingTracks({
          office,
          contest: { date: general, kind: 'retention', party: null },
        });
        expect(tracks.map((t) => [t.track, t.closesOn.value])).toEqual([['incumbent', due]]);
      }
    }
    expect(NE_COURTS_FIXTURES.map((f) => f.source.sha256)).toEqual([
      'cbcc375c3cc7cbeef89247cf90b6ee58116e500692ef3ef936eba393f2b946d6',
      '85bbbd02faca66d12c536ef80968b8d29488f7e970a9a0a6b24e29549fbee79a',
      'eaed3cbc0ed98b22335afb280de9fd89f4ec66c2e8892a46c78add3b7ab11dba',
    ]);
  });

  it('ids carry the family prefix', () => {
    // The pipeline's fragment test (stages/pilots/ne.courts.test.ts) checks that the fragment names
    // each id and no other.
    expect(neCourtsPart.family).toBe('courts');
    expect(neCourtsPart.schedules).toEqual(['ne_court_retention']);
    expect(neCourtsPart.trackSets).toEqual(['ne_court_retention']);
    for (const id of [...neCourtsPart.schedules, ...neCourtsPart.trackSets]) {
      expect(id.startsWith('ne_court_')).toBe(true);
      // The fixtures run on each id of the part.
      expect(
        NE_COURTS_FIXTURES.some((f) =>
          f.cases.some((c) => c.office.trackSet === id && c.office.schedule === id),
        ),
      ).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of NE_COURTS_FIXTURES) {
      for (const contest of fixture.contests) {
        const office = fixtureOffice('NE', contest.office, contest.id);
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
    expect(neCourtsPart.runPlanOfficeTypes).toEqual(['state-appellate-judge', 'trial-judge']);
    const tracks: (TrackKind | null)[] = [
      'incumbent',
      'party_primary',
      'independent',
      'nonpartisan',
      'write_in',
      null,
    ];
    for (const officeTypeId of NE_COURT_OFFICE_TYPES) {
      for (const track of tracks) {
        const plan = rules.runPlan(officeTypeId, track, '2026-06-01');
        if (track !== 'incumbent') {
          // Only the sitting judge files, and only the request to be retained.
          expect(plan, `${officeTypeId} ${String(track)}`).toBeNull();
          continue;
        }
        expect(plan).toEqual(NE_COURT_RETENTION_PLAN);
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'NE');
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
          expect(plan.steps[3]?.note?.ruleCitation).toBe('Neb. Rev. Stat. 24-814(1)');
        }
      }
    }
    expect(rules.runPlan('county-clerk', 'incumbent', '2026-06-01')).toBeNull();
    expect(rules.runPlan('trial-judge', 'incumbent', '2021-12-31')).toBeNull();
  });

  it('retention is on the general election ballot of each even year alone', () => {
    // 32-403: the first Tuesday after the first Monday in November of each even-numbered year.
    expect(rules.contests({ office: supreme, year: 2027 })).toEqual([]);
    const [general] = rules.contests({ office: supreme, year: 2030 });
    expect(general?.date).toBe('2030-11-05');
    expect(general?.party).toBeNull();
    expect(general?.electsOutright).toBe(false);
    expect(general?.dateCitation.citation).toBe('Neb. Rev. Stat. 32-403');
    expect(() => rules.contests({ office: supreme, year: 2020 })).toThrow(RangeError);
  });

  it('only the sitting judge files, with the Secretary of State, by August 1', () => {
    const [track] = rules.filingTracks({ office: district, contest: RETENTION_2026 });
    expect(track?.track).toBe('incumbent');
    expect(track?.opensOn).toBeNull();
    expect(track?.fee?.value).toEqual({ kind: 'none' });
    expect(track?.signatures?.value).toEqual({ kind: 'none' });
    expect(track?.whereToFile?.value).toBe('the Secretary of State');
    expect(track?.whereToFile?.citation.citation).toBe('Neb. Rev. Stat. 24-814(1)');
    // 32-206(3) states the hour: 5 p.m.
    expect(track?.closesTime?.value).toBe('17:00');
    expect(track?.closesTime?.citation.citation).toBe('Neb. Rev. Stat. 32-206(3)');
  });

  it('the 2026 request rolled off a Saturday', () => {
    const rolled = retentionRequestDue(2026, holidays);
    expect(rolled.value).toBe('2026-08-03');
    expect(rolled.citation.citation).toBe('Neb. Rev. Stat. 32-206(3)');
    const plain = retentionRequestDue(2024, holidays);
    expect(plain.value).toBe('2024-08-01');
    expect(plain.citation.quote).toContain('on or before August 1');
    // 1 August 2032 is a Sunday: Monday 2 August.
    expect(retentionRequestDue(2032, holidays).value).toBe('2032-08-02');
  });

  it('the state canvass is the fourth Monday after the general', () => {
    // 2026-11-03 is a Tuesday: the first Monday after is 9 November, the fourth 30 November.
    const date = rules.certificationDate({ office: supreme, contest: RETENTION_2026 });
    expect(date?.value).toBe('2026-11-30');
    expect(date?.citation.citation).toBe('Neb. Rev. Stat. 32-1037');
    expect(
      rules.certificationDate({
        office: supreme,
        contest: { date: '2024-11-05', kind: 'retention', party: null },
      })?.value,
    ).toBe('2024-12-02');
  });

  it('a contest before the texts read, another kind, or another track set gets no track', () => {
    expect(
      rules.filingTracks({
        office: supreme,
        contest: { date: '2021-11-02', kind: 'retention', party: null },
      }),
    ).toEqual([]);
    expect(
      rules.filingTracks({
        office: supreme,
        contest: { date: '2026-05-12', kind: 'primary', party: null },
      }),
    ).toEqual([]);
    // The general's date as a candidates' general: not the retention question.
    expect(
      rules.filingTracks({
        office: supreme,
        contest: { date: '2026-11-03', kind: 'general', party: null },
      }),
    ).toEqual([]);
    expect(
      rules.certificationDate({
        office: supreme,
        contest: { date: '2026-11-03', kind: 'general', party: null },
      }),
    ).toBeNull();
    expect(FIRST_SERVED_DATE).toBe('2022-01-01');
    const other: OfficeRef = {
      state: 'NE',
      templateKey: 'county-clerk',
      officeTypeId: 'county-clerk',
      jurisdictionKind: 'county',
      countyGeoid: '31059',
      partisan: true,
      schedule: 'ne_general',
      trackSet: 'ne_partisan',
      staggerGroup: null,
      termYears: 4,
      payAnnualCents: null,
      population: null,
      derivedCycle: null,
    };
    expect(() =>
      neCourtsPart.filingTracks({ office: other, contest: RETENTION_2026 }, holidays),
    ).toThrow(RangeError);
    expect(() => neCourtsPart.contests({ office: other, year: 2026 }, holidays)).toThrow(
      RangeError,
    );
  });

  it('no computed 2028 date in a fixture', () => {
    const text = JSON.stringify(NE_COURTS_FIXTURES);
    expect(text).not.toMatch(/2027-12-|2028-0[1-3]-/);
  });
});

describe('Nebraska courts statute pass', () => {
  /** The fixtures' request case of one office in one year. */
  function requestCase(templateKey: string, year: number) {
    const found = NE_COURTS_FIXTURES.flatMap((f) => f.cases).find(
      (c) => c.office.templateKey === templateKey && c.contest.date.startsWith(String(year)),
    );
    if (found === undefined) {
      throw new Error(`no request case for ${templateKey} in ${String(year)}`);
    }
    return found;
  }

  it('retention contests are retention', () => {
    // 24-815: the question goes to the next general election, held in each even year (32-403);
    // 24-817: a majority voting yes keeps the judge, so the contest elects nobody outright.
    for (const office of [supreme, district]) {
      for (const year of [2022, 2024, 2026]) {
        const contests = rules.contests({ office, year });
        expect(contests.map((c) => [c.kind, c.party, c.electsOutright])).toEqual([
          ['retention', null, false],
        ]);
        const fixture = requestCase(office.templateKey, year);
        for (const contest of contests) {
          expect(contest.date).toBe(fixture.contest.date);
          const tracks = rules.filingTracks({
            office,
            contest: { date: contest.date, kind: contest.kind, party: contest.party },
          });
          expect(tracks.map((t) => ({ track: t.track, closesOn: t.closesOn.value }))).toEqual(
            fixture.expect,
          );
        }
      }
    }
  });

  it('no retention without an anchored year', () => {
    // No statewide general election is held in an odd year (32-403), so no retention question.
    for (const office of [supreme, district]) {
      for (const year of [2023, 2025, 2027, 2029]) {
        expect(rules.contests({ office, year }), String(year)).toEqual([]);
      }
    }
  });
});
