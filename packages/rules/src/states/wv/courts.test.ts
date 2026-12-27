// West Virginia's courts part alone (D-951): its fixtures through the shared checker with the
// federal holiday list, and its own cases worked by hand from W. Va. Code §§ 3-1-16, 3-1-17, 3-5-1,
// 3-5-7, 3-5-8, 3-5-11, 3-6-4a and 51-2A-3.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  WV_COURTS_FIXTURES,
  WV_COURTS_STATE_TEST_CASES,
} from '../../__fixtures__/wv/courts/index.ts';
import {
  APPEALS_JUDGE,
  EIGHTH_CIRCUIT_JUDGE,
  ELEVENTH_FAMILY_JUDGE,
  KANAWHA_MAGISTRATE,
  SUPREME_JUSTICE,
} from '../../__fixtures__/wv/courts/offices.ts';
import type { StateHolidays } from '../../compose.ts';
import { MONDAY, SATURDAY, TUESDAY, federalHolidays, weekdayOf } from '../../dates.ts';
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
import type { Citation, ContestRef, TrackKind, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  WV_COURT_APPEALS,
  WV_COURT_CIRCUIT,
  WV_COURT_FAMILY,
  WV_COURT_MAGISTRATE,
  WV_COURT_MUNICIPAL_LOCAL,
  WV_COURT_MUNICIPAL_LOCAL_FILING,
  WV_COURT_NONPARTISAN,
  WV_COURT_SUPREME,
  primaryDay,
  wvCourtsPart,
} from './courts.ts';

const rules = partRulesForTest('WV', wvCourtsPart);

const AWAITED =
  'The Secretary of State\u2019s 2028 elections calendar (justices, an appeals judge and the magistrates are elected on 9 May 2028), when it is published.';

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'wv.wv_court_nonpartisan.nonpartisan',
    trackSet: WV_COURT_NONPARTISAN,
    track: 'nonpartisan',
    rolled: {
      sparse: true,
      publishedYears: [2024, 2026],
      awaited: AWAITED,
      reason:
        'Judges are elected only in even years the code names (2020, 2024, 2026 and 2028 at the nearest); the 2020 calendar is published, but its cases need the holidays of 2019 to 2021, which the federal list does not serve, so they run in the state test and a 2032 statute case makes the third year.',
      roll: {
        never: true,
        fields: ['opensOn'],
        reason:
          'The filing period opens on the second Monday in January (8 to 14 January), which neither New Year\u2019s Day nor the third Monday of January can reach. It closes on the last Saturday in January, a day W. Va. Code 3-5-7(c) names and keeps the filing offices open on, so it does not move: the 2020, 2024 and 2026 calendars publish 25, 27 and 31 January, each a Saturday.',
      },
    },
  },
  {
    id: 'wv.wv_court_nonpartisan.write_in',
    trackSet: WV_COURT_NONPARTISAN,
    track: 'write_in',
    rolled: {
      sparse: true,
      publishedYears: [2024, 2026],
      awaited: AWAITED,
      reason:
        'Judges are elected only in even years the code names; the 2020 calendar\u2019s write-in case runs in the state test with the state\u2019s holidays, and a 2032 statute case makes the third year.',
      roll: {
        never: true,
        fields: ['closesOn'],
        reason:
          'The write-in certificate is due on the 49th day (seven weeks) before the election on the second Tuesday in May (8 to 14 May), so always a Tuesday from 20 to 26 March, which no holiday of W. Va. Code 2-2-1 or of the federal list reaches.',
      },
    },
  },
];

const suite: StateSuiteInput = {
  state: 'WV',
  rules,
  fixtures: WV_COURTS_FIXTURES,
  declaredRules,
  officialHosts: ['sos.wv.gov', 'code.wvlegislature.gov'],
  // Every judicial office is elected on a nonpartisan ballot (§§ 3-1-17(c), 51-1-1, 51-2A-5, 51-11-6).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

type Office = typeof SUPREME_JUSTICE;

function tracksFor(office: Office, contest: ContestRef): readonly TrackOut[] {
  return rules.filingTracks({ office: fixtureOffice('WV', office, 'hand'), contest });
}

function contestsOf(office: Office, year: number) {
  return rules
    .contests({ office: fixtureOffice('WV', office, 'hand'), year })
    .map((c) => [c.date, c.kind, c.party]);
}

function only(tracks: readonly TrackOut[], kind: TrackKind): TrackOut {
  const found = tracks.filter((t) => t.track === kind);
  const [first] = found;
  if (first === undefined || found.length !== 1) {
    throw new Error(`expected one ${kind} track, got ${String(found.length)}`);
  }
  return first;
}

const TEST_CITATION: Citation = {
  citation: 'Test calendar',
  sourceUrl: 'https://example.test/holidays',
  quote: 'Test holiday',
  validFrom: '2026-01-01',
  validTo: null,
};

const ELECTION_2026: ContestRef = { date: '2026-05-12', kind: 'general', party: null };
const ELECTION_2028: ContestRef = { date: '2028-05-09', kind: 'general', party: null };

describe('WV courts rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(async () => {
      expect([
        ...checkMatchesCalendar(suite),
        ...checkCitesStatute(suite),
        ...checkValidFrom(suite),
        ...checkThreeYearsAndRoll(suite),
        ...checkCyclesPresent(suite),
        ...checkOfficialSource(suite),
        ...checkPartyAndIndependent(suite),
        ...(await checkZoneProof(suite)),
      ]).toEqual([]);
    });
    expect(WV_COURTS_FIXTURES.map((f) => f.source.sha256)).toEqual([
      '9a5e09b122184d62df56f13d6ad4299457c5db93a41b7b025a0750e965daa206',
      'efa995643ee8c22ee52ec5a5e7cdeaef48bcfdd9238ad4311b69f6874a2e47bb',
      '7300cac51a622452919660a96e13abd37e6597b076894943e59d39b060cd5363',
      'c889e095607b1d10d7af9245b2ef85a340414c7bf56ee91ad06cb3b60283736e',
      'a29f29e02c1514c913ff89b6a3191bb8f9c6df5eb034206bc6dc18bbee0d4084',
    ]);
  });

  it('the 2020 calendar\u2019s filing cases match the part', () => {
    // The roll walk of these cases needs the holidays of 2019 to 2021 (the state test runs them);
    // their dates need none, so they are matched here against the federal-list part.
    const [first] = WV_COURTS_FIXTURES;
    expect(first?.source.title).toContain('2020 Elections Calendar');
    if (first !== undefined) {
      expect(
        checkMatchesCalendar({
          ...suite,
          fixtures: [{ ...first, contests: [], cases: WV_COURTS_STATE_TEST_CASES }],
        }),
      ).toEqual([]);
    }
    expect(WV_COURTS_STATE_TEST_CASES.map((c) => c.id)).toEqual([
      'wv-2020-supreme-certificate',
      'wv-2020-magistrate-certificate',
      'wv-2020-supreme-write-in',
    ]);
  });

  it('ids carry the family prefix', () => {
    const ids = [...wvCourtsPart.schedules, ...wvCourtsPart.trackSets];
    expect(ids).toEqual([
      WV_COURT_SUPREME,
      WV_COURT_APPEALS,
      WV_COURT_CIRCUIT,
      WV_COURT_FAMILY,
      WV_COURT_MAGISTRATE,
      WV_COURT_MUNICIPAL_LOCAL,
      WV_COURT_NONPARTISAN,
      WV_COURT_MUNICIPAL_LOCAL_FILING,
    ]);
    // Each id is named by an entry of data/templates/wv/courts.yaml: the family's expansion test
    // (pipeline/stages/pilots/wv.courts.test.ts) checks it on the fragment itself.
    for (const id of ids) {
      expect(id.startsWith('wv_court_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of WV_COURTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const office = fixtureOffice('WV', fixtureCase.office, fixtureCase.id);
        for (const contest of rules.contests({
          office,
          year: Number(fixtureCase.contest.date.slice(0, 4)),
        })) {
          const kinds = rules
            .filingTracks({
              office,
              contest: { date: contest.date, kind: contest.kind, party: contest.party },
            })
            .map((t) => t.track);
          expect(new Set(kinds).size).toBe(kinds.length);
          // The runoff takes no new filing (§ 3-1-17(d)).
          expect(kinds).toEqual(contest.kind === 'general' ? ['nonpartisan', 'write_in'] : []);
        }
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(wvCourtsPart.runPlanOfficeTypes).toEqual(['state-appellate-judge', 'trial-judge']);
    for (const officeTypeId of wvCourtsPart.runPlanOfficeTypes) {
      for (const on of ['2024-01-01', '2026-01-01']) {
        for (const kind of ['nonpartisan', 'write_in'] as const) {
          const plan = rules.runPlan(officeTypeId, kind, on);
          expect(plan, `${officeTypeId} ${kind} ${on}`).not.toBeNull();
          if (plan !== null) {
            expect(() => {
              assertRunPlanTemplate(plan, 'WV');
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
          }
        }
        // No judge files a party's papers or an independent's nomination certificate.
        expect(rules.runPlan(officeTypeId, 'party_primary', on)).toBeNull();
        expect(rules.runPlan(officeTypeId, 'independent', on)).toBeNull();
      }
    }
    // The certificate's text changed on 2025-01-01 (§ 3-5-7(j)): each plan cites the text in force.
    expect(rules.runPlan('trial-judge', 'nonpartisan', '2024-01-01')?.validFrom).toBe('2020-01-01');
    expect(rules.runPlan('trial-judge', 'nonpartisan', '2026-01-01')?.validFrom).toBe('2025-01-01');
    expect(rules.runPlan('county-commission', 'nonpartisan', '2026-01-01')).toBeNull();
    expect(rules.runPlan('trial-judge', 'nonpartisan', '2019-06-01')).toBeNull();
  });

  it('judges are elected on the primary day, in the years the code gives each court', () => {
    // § 3-5-1: the second Tuesday in May. 1 May 2028 is a Monday, so the second Tuesday is 9 May.
    expect(primaryDay(2028)).toBe('2028-05-09');
    expect(weekdayOf(primaryDay(2030))).toBe(TUESDAY);
    // § 3-1-16(b): justices in 2016, 2020 and 2024 and every twelfth year after each, so every
    // fourth year from 2016; § 3-1-16(c): one appeals judge in 2024, 2026 and 2028 and every tenth
    // year after each.
    expect(contestsOf(SUPREME_JUSTICE, 2028)).toEqual([['2028-05-09', 'general', null]]);
    expect(contestsOf(SUPREME_JUSTICE, 2026)).toEqual([]);
    expect(contestsOf(SUPREME_JUSTICE, 2032)).toEqual([['2032-05-11', 'general', null]]);
    expect(contestsOf(APPEALS_JUDGE, 2026)).toEqual([['2026-05-12', 'general', null]]);
    expect(contestsOf(APPEALS_JUDGE, 2030)).toEqual([]);
    expect(contestsOf(APPEALS_JUDGE, 2034)).toEqual([['2034-05-09', 'general', null]]);
    expect(contestsOf(APPEALS_JUDGE, 2022)).toEqual([]);
    // § 3-1-17(a): magistrates every fourth year from 2016; § 51-2A-3(b): family court judges in
    // 2024 and every eighth year.
    expect(contestsOf(KANAWHA_MAGISTRATE, 2028)).toEqual([['2028-05-09', 'general', null]]);
    expect(contestsOf(KANAWHA_MAGISTRATE, 2026)).toEqual([]);
    expect(contestsOf(ELEVENTH_FAMILY_JUDGE, 2032)).toEqual([['2032-05-11', 'general', null]]);
    expect(contestsOf(ELEVENTH_FAMILY_JUDGE, 2028)).toEqual([]);
    expect(contestsOf(ELEVENTH_FAMILY_JUDGE, 2016)).toEqual([]);
  });

  it('an elected municipal judge on the municipality\u2019s own day gets no contest except Charleston quadrennial November elections', () => {
    // § 8-10-2(a) leaves the judge to the charter, and § 8-5-5 the day to the municipality: no
    // contest is computed for generic municipal judges (D-330), while Charleston City Charter § 35
    // sets quadrennial elections concurrent with the November general election (2018, 2022, 2026, 2030).
    const genericJudge = {
      ...KANAWHA_MAGISTRATE,
      templateKey: 'municipal-judge',
      jurisdictionKind: 'city',
      partisan: null,
      schedule: WV_COURT_MUNICIPAL_LOCAL,
      trackSet: WV_COURT_MUNICIPAL_LOCAL_FILING,
    } as Office;
    for (const year of [2026, 2027, 2028, 2030]) {
      expect(contestsOf(genericJudge, year), String(year)).toEqual([]);
    }
    expect(tracksFor(genericJudge, { date: '2026-11-03', kind: 'general', party: null })).toEqual(
      [],
    );

    const charlestonJudge = {
      ...genericJudge,
      templateKey: 'charleston-municipal-judge',
      partisan: true,
    } as Office;
    expect(contestsOf(charlestonJudge, 2026)).toEqual([['2026-11-03', 'general', null]]);
    expect(contestsOf(charlestonJudge, 2030)).toEqual([['2030-11-05', 'general', null]]);
    expect(contestsOf(charlestonJudge, 2027)).toEqual([]);
    expect(contestsOf(charlestonJudge, 2028)).toEqual([]);
    expect(
      tracksFor(charlestonJudge, { date: '2026-11-03', kind: 'general', party: null }),
    ).toEqual([]);
  });

  it('a circuit division with no candidate over 30 percent goes to a runoff in November', () => {
    // § 3-1-17(a) and (d): circuit judges in 2016 and every eighth year; a runoff from 2024 at the
    // general election, the Tuesday after the first Monday in November.
    expect(contestsOf(EIGHTH_CIRCUIT_JUDGE, 2016)).toEqual([['2016-05-10', 'general', null]]);
    expect(contestsOf(EIGHTH_CIRCUIT_JUDGE, 2032)).toEqual([
      ['2032-05-11', 'general', null],
      ['2032-11-02', 'general_runoff', null],
    ]);
    expect(contestsOf(EIGHTH_CIRCUIT_JUDGE, 2028)).toEqual([]);
    const office = fixtureOffice('WV', EIGHTH_CIRCUIT_JUDGE, 'hand');
    const runoff = rules.contests({ office, year: 2032 })[1];
    expect(runoff?.dateCitation.citation).toBe('W. Va. Code § 3-1-17(d)');
    expect(
      tracksFor(EIGHTH_CIRCUIT_JUDGE, { date: '2032-11-02', kind: 'general_runoff', party: null }),
    ).toEqual([]);
  });

  it('the 2026 certificate of announcement window', () => {
    const certificate = only(tracksFor(APPEALS_JUDGE, ELECTION_2026), 'nonpartisan');
    expect([
      certificate.opensOn?.value,
      certificate.closesOn.value,
      certificate.closesTime?.value,
      certificate.withdrawalDeadline?.value,
    ]).toEqual(['2026-01-12', '2026-01-31', '23:59', '2026-02-17']);
    expect(weekdayOf('2026-01-12')).toBe(MONDAY);
    expect(weekdayOf('2026-01-31')).toBe(SATURDAY);
    expect(certificate.closesOn.citation.citation).toBe('W. Va. Code § 3-5-7(c)');
    expect(certificate.withdrawalDeadline?.citation.citation).toBe('W. Va. Code § 3-5-11(b)(1)');
    expect(certificate.whereToFile?.value).toBe('the Secretary of State');
    // A magistrate files with the county clerk (§ 3-5-7(b)(2)).
    const magistrate = only(tracksFor(KANAWHA_MAGISTRATE, ELECTION_2028), 'nonpartisan');
    expect(magistrate.whereToFile?.value).toBe('the clerk of the county commission');
    expect([magistrate.opensOn?.value, magistrate.closesOn.value]).toEqual([
      '2028-01-10',
      '2028-01-29',
    ]);
  });

  it('the filing fee is a share of salary', () => {
    const cases: readonly [Office, string][] = [
      [SUPREME_JUSTICE, 'W. Va. Code § 3-5-8(a)(1)'],
      [APPEALS_JUDGE, 'W. Va. Code § 3-5-8(a)(1)'],
      [EIGHTH_CIRCUIT_JUDGE, 'W. Va. Code § 3-5-8(a)(2)'],
      [ELEVENTH_FAMILY_JUDGE, 'W. Va. Code § 3-5-8(a)(2)'],
      [KANAWHA_MAGISTRATE, 'W. Va. Code § 3-5-8(a)(4)'],
    ];
    for (const [office, citation] of cases) {
      const certificate = only(tracksFor(office, ELECTION_2028), 'nonpartisan');
      expect(certificate.fee?.value).toEqual({ kind: 'percent_of_annual_pay', percent: 1 });
      expect(certificate.fee?.citation.citation).toBe(citation);
      expect(certificate.fee?.citation.quote).toContain('one percent');
    }
  });

  it('no closing hour without a source', () => {
    for (const fixture of WV_COURTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        for (const out of tracksFor(fixtureCase.office, fixtureCase.contest)) {
          if (out.closesTime === null) {
            continue;
          }
          expect(out.closesTime.citation.quote, fixtureCase.id).toMatch(/11:59 p\.m\.|midnight/);
        }
        // The write-in certificate is due by the close of business, which states no hour.
        expect(
          only(tracksFor(fixtureCase.office, fixtureCase.contest), 'write_in').closesTime,
        ).toBeNull();
      }
    }
  });

  it('a withdrawal day or write-in day on a holiday moves to the next business day', () => {
    // § 2-2-2(a): with a holiday on Tuesday 17 February 2026 and on Tuesday 24 March 2026, the
    // last day to withdraw is Wednesday 18 February and the write-in day Wednesday 25 March.
    const holidays: StateHolidays = (year) => ({
      state: 'WV',
      year,
      holidays: [
        ...federalHolidays(year),
        ...(year === 2026
          ? [
              { date: '2026-02-17', name: 'Test holiday', citation: TEST_CITATION },
              { date: '2026-03-24', name: 'Test holiday', citation: TEST_CITATION },
            ]
          : []),
      ],
    });
    const office = fixtureOffice('WV', APPEALS_JUDGE, 'hand');
    const tracks = wvCourtsPart.filingTracks({ office, contest: ELECTION_2026 }, holidays);
    expect(only(tracks, 'nonpartisan').withdrawalDeadline?.value).toBe('2026-02-18');
    expect(only(tracks, 'nonpartisan').withdrawalDeadline?.citation.citation).toContain('2-2-2');
    expect(only(tracks, 'write_in').closesOn.value).toBe('2026-03-25');
    // The last Saturday in January stays where it is.
    expect(only(tracks, 'nonpartisan').closesOn.value).toBe('2026-01-31');
  });

  it('a contest before the text read, an unknown id or another kind gets nothing', () => {
    expect(
      tracksFor(SUPREME_JUSTICE, { date: '2016-05-10', kind: 'general', party: null }),
    ).toEqual([]);
    expect(
      tracksFor(SUPREME_JUSTICE, { date: '2026-11-03', kind: 'special', party: null }),
    ).toEqual([]);
    const other = fixtureOffice('WV', { ...SUPREME_JUSTICE, trackSet: 'wv_other' }, 'hand');
    const noHolidays = (year: number) => ({ state: 'WV', year, holidays: [] });
    expect(() =>
      wvCourtsPart.filingTracks({ office: other, contest: ELECTION_2026 }, noHolidays),
    ).toThrow(RangeError);
    const office = fixtureOffice('WV', SUPREME_JUSTICE, 'hand');
    expect(() => rules.contests({ office, year: 2014 })).toThrow(RangeError);
    const unknown = fixtureOffice('WV', { ...SUPREME_JUSTICE, schedule: 'wv_other' }, 'hand');
    expect(() => wvCourtsPart.contests({ office: unknown, year: 2026 }, noHolidays)).toThrow(
      RangeError,
    );
    expect(rules.certificationDate({ office, contest: ELECTION_2026 })).toBeNull();
  });
});
