// Maryland's courts part alone (D-951): its fixtures through the shared checker with the federal
// holiday list, and its own cases worked by hand from Md. Const. art. IV, §§ 3, 5, 5A and 40,
// art. XV, § 7, art. XVII, § 2, Election Law §§ 1-301, 5-301, 5-302, 5-303, 5-401, 5-502, 5-703 and
// 8-201, and Chapter 152 of 2023.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  MD_COURTS_FIXTURES,
  MD_COURTS_STATE_TEST_CASES,
} from '../../__fixtures__/md/courts/index.ts';
import {
  APPELLATE_JUDGE_AT_LARGE,
  CIRCUIT_JUDGE,
  ORPHANS_COURT_JUDGE,
  SUPREME_COURT_JUSTICE,
} from '../../__fixtures__/md/courts/offices.ts';
import type { StateHolidays } from '../../compose.ts';
import { FRIDAY, THURSDAY, TUESDAY, federalHolidays, weekdayOf } from '../../dates.ts';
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
import type { Citation, ContestRef, OfficeRef, TrackKind, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  MD_COURT_APPELLATE,
  MD_COURT_CANDIDATE,
  MD_COURT_CIRCUIT,
  MD_COURT_ORPHANS,
  MD_COURT_RETENTION,
  circuitContestsForTermEnd,
  circuitElectionYearFromTermEnd,
  mdCourtsPart,
  primaryDay,
} from './courts.ts';
import { MD_CIRCUIT_TERM_ENDS } from './circuit-cycles.ts';

const rules = partRulesForTest('MD', mdCourtsPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'md.md_court_candidate.nonpartisan',
    trackSet: MD_COURT_CANDIDATE,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'A circuit judge files by the last Tuesday in February of a gubernatorial year (22 February to 1 March) or the 95th day before the fourth Tuesday in April (a Friday from 17 to 23 January); the 2022 and 2024 days were set by the Court of Appeals and by Chapter 152 of 2023 (a Friday and a Friday). No federal or Maryland holiday falls on a Tuesday in late February or a Friday in mid-January: Presidents Day and the Martin Luther King Jr. day are Mondays.',
    },
  },
  {
    id: 'md.md_court_candidate.party_primary',
    trackSet: MD_COURT_CANDIDATE,
    track: 'party_primary',
    rolled: {
      sparse: true,
      publishedYears: [2022, 2026],
      awaited:
        'The State Board of Elections’ 2030 Gubernatorial Election Calendar (the orphans’ courts are next elected in 2030), when it is published.',
      reason:
        'Orphans’ court judges are elected only in gubernatorial years; the 2018 calendar is published, but its cases need the holidays of 2017 and 2018, which the federal list does not serve, so they run in the state test and a 2030 statute case makes the third year.',
      roll: {
        never: true,
        fields: ['closesOn'],
        reason:
          'An orphans’ court judge files by the last Tuesday in February of a gubernatorial year (22 February to 1 March), or on the day an order sets (Friday 15 April 2022); Presidents Day, the only holiday of February, is a Monday.',
      },
    },
  },
  {
    id: 'md.md_court_candidate.independent',
    trackSet: MD_COURT_CANDIDATE,
    track: 'independent',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        'The petition and the certificate are due on the first Monday in August (1 to 7 August, Election Law 5-703(d) and (f)); no federal or Maryland holiday falls in the first week of August.',
    },
  },
  {
    id: 'md.md_court_candidate.write_in',
    trackSet: MD_COURT_CANDIDATE,
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The write-in certificate is due on the 7th day before early voting begins on the second Thursday before the general election (2 to 8 November), so on a Thursday from 14 to 20 October; Columbus Day is a Monday and no other holiday falls in mid-October.',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'MD',
  rules,
  fixtures: MD_COURTS_FIXTURES,
  declaredRules,
  officialHosts: ['elections.maryland.gov', 'mgaleg.maryland.gov', 'msa.maryland.gov'],
  // The orphans' courts are elected on a party ballot (Election Law § 9-210(a)(7)); circuit and
  // appellate judges are not (§ 9-210(g)(3)).
  partisanOfficeTypes: ['trial-judge'],
  partyPrimaryExempt: false,
};

type Office = typeof CIRCUIT_JUDGE;

function contestsOf(office: Office, year: number) {
  return rules
    .contests({ office: fixtureOffice('MD', office, 'hand'), year })
    .map((c) => [c.date, c.kind, c.party]);
}

function tracksFor(office: Office, contest: ContestRef): readonly TrackOut[] {
  return rules.filingTracks({ office: fixtureOffice('MD', office, 'hand'), contest });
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

const PRIMARY_2026: ContestRef = { date: '2026-06-23', kind: 'primary', party: null };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

describe('MD courts rules', () => {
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
    expect(MD_COURTS_FIXTURES.map((f) => f.source.sha256)).toEqual([
      'e0b0549e06854e2e9b45dbbcb199d1fcff0e5fa19b7fcd679785d84223d8ddd5',
      'ee603dc9cbdc0a42b03f93699244affaa1623124481652895df3ba57e61f883f',
      '78091c1f1c2ada5b7cfd85f92c025d8466a390573c9b1459c4482cd654fd256e',
      '23ab7b0c4ef5b4420e5cad70ac293ee57d262b5714bbfea484920a04b943d89e',
      '8319b01f12e0c257210bbfde622e209beea4a9e3ce145e6433c3040ec9237ae0',
      '48ec72fbe2ce9538441cefbdbdcd88bf6dcc061b7c57cb81d24330a212f88da4',
    ]);
  });

  it('the 2018 and 2020 calendars’ filing cases match the part', () => {
    // The roll walk of these cases needs the holidays of 2017 to 2020 (the state test runs them);
    // their dates need none, so they are matched here against the federal-list part.
    const [first] = MD_COURTS_FIXTURES;
    expect(first?.source.title).toContain('2018 Gubernatorial Election Calendar');
    if (first !== undefined) {
      expect(
        checkMatchesCalendar({
          ...suite,
          fixtures: [{ ...first, contests: [], cases: MD_COURTS_STATE_TEST_CASES }],
        }),
      ).toEqual([]);
    }
    expect(MD_COURTS_STATE_TEST_CASES.map((c) => c.id)).toEqual([
      'md-2018-circuit-certificate',
      'md-2018-orphans-court-certificate',
      'md-2018-circuit-general',
      'md-2018-orphans-court-general',
      'md-2020-circuit-certificate',
      'md-2020-circuit-general',
    ]);
  });

  it('ids carry the family prefix', () => {
    const ids = [...mdCourtsPart.schedules, ...mdCourtsPart.trackSets];
    expect(ids).toEqual([
      MD_COURT_CIRCUIT,
      MD_COURT_ORPHANS,
      MD_COURT_APPELLATE,
      MD_COURT_CANDIDATE,
      MD_COURT_RETENTION,
    ]);
    // Each id is named by an entry of data/templates/md/courts.yaml: the family's expansion test
    // (pipeline/stages/pilots/md.courts.test.ts) checks it on the fragment itself.
    for (const id of ids) {
      expect(id.startsWith('md_court_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of MD_COURTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const office = fixtureOffice('MD', fixtureCase.office, fixtureCase.id);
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
        }
      }
    }
    expect(tracksFor(CIRCUIT_JUDGE, PRIMARY_2026).map((t) => t.track)).toEqual(['nonpartisan']);
    expect(
      tracksFor(ORPHANS_COURT_JUDGE, { ...PRIMARY_2026, party: 'republican' }).map((t) => t.track),
    ).toEqual(['party_primary']);
    expect(tracksFor(CIRCUIT_JUDGE, GENERAL_2026).map((t) => t.track)).toEqual([
      'independent',
      'write_in',
    ]);
  });

  it('run plans pass the shared check', () => {
    expect(mdCourtsPart.runPlanOfficeTypes).toEqual(['state-appellate-judge', 'trial-judge']);
    const generic = [
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ];
    for (const on of ['2022-01-01', '2024-01-01', '2026-01-01']) {
      for (const kind of ['party_primary', 'nonpartisan', 'independent', 'write_in'] as const) {
        const plan = rules.runPlan('trial-judge', kind, on);
        expect(plan, `trial-judge ${kind} ${on}`).not.toBeNull();
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'MD');
          }).not.toThrow();
          expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual(generic);
        }
      }
      // A sitting appellate judge files nothing: the plan quotes § 5-301(f)(2).
      const continuance = rules.runPlan('state-appellate-judge', null, on);
      expect(continuance).not.toBeNull();
      if (continuance !== null) {
        expect(() => {
          assertRunPlanTemplate(continuance, 'MD');
        }).not.toThrow();
        expect(
          continuance.steps.find((s) => s.id === 'prepare_declaration')?.note?.ruleCitation,
        ).toBe('Md. Code, Election Law § 5-301(f)(2); Md. Code, Election Law § 5-301(c)');
      }
      expect(rules.runPlan('state-appellate-judge', 'nonpartisan', on)).toBeNull();
      expect(rules.runPlan('trial-judge', null, on)).toBeNull();
    }
    expect(rules.runPlan('county-commission', 'party_primary', '2026-01-01')).toBeNull();
    expect(rules.runPlan('trial-judge', 'party_primary', '2016-01-01')).toBeNull();
  });

  it('presidential and gubernatorial primaries differ', () => {
    // § 8-201(a)(2): the fourth Tuesday in April of a presidential year (2028: 25 April, e.g.
    // Baltimore City Circuit Court) and, from 1 October 2025, the fourth Tuesday in June of a
    // gubernatorial year (2026: 23 June, while the last Tuesday is 30 June).
    const baltimore = { ...CIRCUIT_JUDGE, templateKey: 'circuit-judge-baltimore-city' };
    expect(contestsOf(baltimore, 2028)).toEqual([
      ['2028-04-25', 'primary', null],
      ['2028-11-07', 'general', null],
    ]);
    expect(contestsOf(CIRCUIT_JUDGE, 2026)).toEqual([
      ['2026-06-23', 'primary', null],
      ['2026-11-03', 'general', null],
    ]);
    expect(primaryDay(2018).date).toBe('2018-06-26');
    expect(primaryDay(2030).date).toBe('2030-06-25');
    expect(weekdayOf(primaryDay(2032).date)).toBe(TUESDAY);
    expect(contestsOf(CIRCUIT_JUDGE, 2027)).toEqual([]);
  });

  it('one-time dates come from their versions', () => {
    // 2020: the Governor's proclamation; 2022: the Court of Appeals' order; 2024: Chapter 152 of 2023.
    const primaryOf = (year: number) =>
      rules.contests({ office: fixtureOffice('MD', CIRCUIT_JUDGE, 'hand'), year })[0];
    expect([primaryOf(2020)?.date, primaryOf(2020)?.dateCitation.citation]).toEqual([
      '2020-06-02',
      'Governor’s proclamation, as the State Board of Elections’ 2020 calendar states it',
    ]);
    expect([primaryOf(2022)?.date, primaryOf(2022)?.dateCitation.citation]).toEqual([
      '2022-07-19',
      'Order of the Court of Appeals, as the State Board of Elections’ 2022 calendar states it',
    ]);
    expect([primaryOf(2024)?.date, primaryOf(2024)?.dateCitation.citation]).toEqual([
      '2024-05-14',
      'Chapter 152 of the Acts of 2023, § 2',
    ]);
    expect([primaryOf(2026)?.date, primaryOf(2026)?.dateCitation.citation]).toEqual([
      '2026-06-23',
      'Md. Code, Election Law § 8-201(a)(2)(i)',
    ]);
    // The 2022 order set the filing and withdrawal days too.
    const certificate2022 = only(
      tracksFor(CIRCUIT_JUDGE, { date: '2022-07-19', kind: 'primary', party: null }),
      'nonpartisan',
    );
    expect([certificate2022.closesOn.value, certificate2022.withdrawalDeadline?.value]).toEqual([
      '2022-04-15',
      '2022-04-18',
    ]);
  });

  it('the 2026 primary certificate deadline', () => {
    const certificate = only(
      tracksFor(ORPHANS_COURT_JUDGE, { ...PRIMARY_2026, party: 'democratic' }),
      'party_primary',
    );
    expect([
      certificate.closesOn.value,
      certificate.closesTime?.value,
      certificate.withdrawalDeadline?.value,
      certificate.fee?.value,
      certificate.whereToFile?.value,
    ]).toEqual([
      '2026-02-24',
      '21:00',
      '2026-03-06',
      { kind: 'fixed', cents: 2500 },
      'the local board of elections',
    ]);
    expect(certificate.closesOn.citation.citation).toBe('Md. Code, Election Law § 5-303(a)(1)');
    expect(certificate.closesTime?.citation.quote).toContain('9 p.m.');
    // A circuit judge files with the State Board (§ 5-302(b)(4)), on the same day.
    const circuit = only(tracksFor(CIRCUIT_JUDGE, PRIMARY_2026), 'nonpartisan');
    expect([circuit.closesOn.value, circuit.whereToFile?.value]).toEqual([
      '2026-02-24',
      'the State Board of Elections',
    ]);
    // In a presidential year, the 95th day before the primary (2028: Friday 21 January).
    const in2028 = only(
      tracksFor(CIRCUIT_JUDGE, { date: '2028-04-25', kind: 'primary', party: null }),
      'nonpartisan',
    );
    expect(in2028.closesOn.value).toBe('2028-01-21');
    expect(weekdayOf('2028-01-21')).toBe(FRIDAY);
  });

  it('circuit judges file without a party', () => {
    // § 5-203(b): no party affiliation is required of a judicial candidate; § 9-210(g)(3): no
    // party label. The primary is one contest with no party; the orphans' court has each party's.
    expect(contestsOf(CIRCUIT_JUDGE, 2026)[0]).toEqual(['2026-06-23', 'primary', null]);
    expect(contestsOf(ORPHANS_COURT_JUDGE, 2026)).toEqual([
      ['2026-06-23', 'primary', 'democratic'],
      ['2026-06-23', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
    ]);
    expect(contestsOf(ORPHANS_COURT_JUDGE, 2028)).toEqual([]);
    expect(contestsOf(ORPHANS_COURT_JUDGE, 2030).map((c) => c[0])).toEqual([
      '2030-06-25',
      '2030-06-25',
      '2030-11-05',
    ]);
  });

  it('independents file by petition', () => {
    const petition = only(tracksFor(CIRCUIT_JUDGE, GENERAL_2026), 'independent');
    expect([
      petition.closesOn.value,
      petition.petitionDue?.value,
      petition.closesTime?.value,
      petition.signatures?.value,
    ]).toEqual(['2026-08-03', '2026-08-03', '17:00', { kind: 'fixed', count: 10_000 }]);
    expect(petition.petitionDue?.citation.citation).toBe('Md. Code, Election Law § 5-703(f)(1)');
    expect(petition.signatures?.citation.quote).toContain('the lesser of 10,000 registered voters');
    const writeIn = only(tracksFor(CIRCUIT_JUDGE, GENERAL_2026), 'write_in');
    expect([writeIn.closesOn.value, writeIn.closesTime?.value, writeIn.fee?.value]).toEqual([
      '2026-10-15',
      '17:00',
      { kind: 'none' },
    ]);
    expect(weekdayOf('2026-10-15')).toBe(THURSDAY);
  });

  it('appellate judges stand for continuance with no paper', () => {
    expect(contestsOf(SUPREME_COURT_JUSTICE, 2026)).toEqual([['2026-11-03', 'retention', null]]);
    expect(contestsOf(APPELLATE_JUDGE_AT_LARGE, 2028)).toEqual([['2028-11-07', 'retention', null]]);
    const supreme = rules.contests({
      office: fixtureOffice('MD', SUPREME_COURT_JUSTICE, 'hand'),
      year: 2026,
    })[0];
    expect(supreme?.dateCitation.citation).toBe('Md. Const. art. IV, § 5A(c)');
    const appellate = rules.contests({
      office: fixtureOffice('MD', APPELLATE_JUDGE_AT_LARGE, 'hand'),
      year: 2026,
    })[0];
    expect(appellate?.dateCitation.citation).toBe('Md. Const. art. IV, § 5A(d)');
    expect(
      tracksFor(SUPREME_COURT_JUSTICE, { date: '2026-11-03', kind: 'retention', party: null }),
    ).toEqual([]);
  });

  it('a withdrawal day on a holiday moves to the next business day', () => {
    // § 1-301(b): with a holiday on Friday 6 March 2026, the last day to withdraw is Monday 9 March.
    const holidays: StateHolidays = (year) => ({
      state: 'MD',
      year,
      holidays: [
        ...federalHolidays(year),
        ...(year === 2026
          ? [{ date: '2026-03-06', name: 'Test holiday', citation: TEST_CITATION }]
          : []),
      ],
    });
    const office = fixtureOffice('MD', CIRCUIT_JUDGE, 'hand');
    const tracks = mdCourtsPart.filingTracks({ office, contest: PRIMARY_2026 }, holidays);
    expect(only(tracks, 'nonpartisan').withdrawalDeadline?.value).toBe('2026-03-09');
    expect(only(tracks, 'nonpartisan').withdrawalDeadline?.citation.citation).toBe(
      'Md. Code, Election Law § 1-301(b)',
    );
    // The last Tuesday in February is named by the code, not computed: it stays where it is.
    expect(only(tracks, 'nonpartisan').closesOn.value).toBe('2026-02-24');
  });

  it('an unserved year, an unknown id or another kind gets nothing', () => {
    const office = fixtureOffice('MD', CIRCUIT_JUDGE, 'hand');
    expect(() => rules.contests({ office, year: 2016 })).toThrow(RangeError);
    expect(tracksFor(CIRCUIT_JUDGE, { date: '2026-11-03', kind: 'special', party: null })).toEqual(
      [],
    );
    const noHolidays = (year: number) => ({ state: 'MD', year, holidays: [] });
    const unknown = fixtureOffice('MD', { ...CIRCUIT_JUDGE, schedule: 'md_other' }, 'hand');
    expect(() => mdCourtsPart.contests({ office: unknown, year: 2026 }, noHolidays)).toThrow(
      RangeError,
    );
    const other = fixtureOffice('MD', { ...CIRCUIT_JUDGE, trackSet: 'md_other' }, 'hand');
    expect(() =>
      mdCourtsPart.filingTracks({ office: other, contest: PRIMARY_2026 }, noHolidays),
    ).toThrow(RangeError);
    expect(rules.certificationDate({ office, contest: GENERAL_2026 })).toBeNull();
  });
});

describe('MD courts statute pass', () => {
  it('retention contests are retention', () => {
    // Art. IV, § 5A(c) and (d): the continuance in office of a justice or an appellate judge is
    // approved or rejected at a general election; § 5A(e): the voters vote yes or no, without
    // opposition. Election Law § 5-301(f)(2): no certificate of candidacy is filed for it.
    for (const office of [SUPREME_COURT_JUSTICE, APPELLATE_JUDGE_AT_LARGE]) {
      const found = rules.contests({ office: fixtureOffice('MD', office, 'hand'), year: 2026 });
      expect(found.map((c) => [c.date, c.kind, c.party, c.electsOutright])).toEqual([
        ['2026-11-03', 'retention', null, false],
      ]);
      expect(tracksFor(office, { date: '2026-11-03', kind: 'retention', party: null })).toEqual([]);
    }
  });

  it('no retention without an anchored year', () => {
    // Every continuance question is put at a general election (art. IV, § 5A(c), (d)), and art.
    // XVII, § 2 holds the general elections in even years only: an odd year has no question. Which
    // even year a seat is up follows its judge's appointment, which no source states (D-923).
    for (const year of [2025, 2027, 2029]) {
      expect(contestsOf(SUPREME_COURT_JUSTICE, year), String(year)).toEqual([]);
      expect(contestsOf(APPELLATE_JUDGE_AT_LARGE, year), String(year)).toEqual([]);
    }
  });

  it('judicial contests follow their cycle', () => {
    // The orphans' courts are elected with the Governor every fourth year (art. XVII, §§ 2, 3):
    // 2026 and 2030, never 2028. The circuit judges' primary and general election fall in every
    // even year (art. IV, § 3; Election Law § 8-201), never in an odd one.
    expect(contestsOf(ORPHANS_COURT_JUDGE, 2026)).toEqual([
      ['2026-06-23', 'primary', 'democratic'],
      ['2026-06-23', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
    ]);
    expect(contestsOf(ORPHANS_COURT_JUDGE, 2028)).toEqual([]);
    expect(contestsOf(ORPHANS_COURT_JUDGE, 2030).map(([date]) => date)).toEqual([
      '2030-06-25',
      '2030-06-25',
      '2030-11-05',
    ]);
    expect(contestsOf(CIRCUIT_JUDGE, 2027)).toEqual([]);
    // Montgomery's two 2028 term-end judges are held; its verified seats stand in 2032.
    expect(contestsOf(CIRCUIT_JUDGE, 2028)).toEqual([]);
    expect(contestsOf(CIRCUIT_JUDGE, 2032).map(([, kind]) => kind)).toEqual(['primary', 'general']);
    // Baltimore City has two judges whose 15-year terms end in 2027, standing in 2028.
    const baltimoreCity = { ...CIRCUIT_JUDGE, templateKey: 'circuit-judge-baltimore-city' };
    expect(contestsOf(baltimoreCity, 2028)).toEqual([
      ['2028-04-25', 'primary', null],
      ['2028-11-07', 'general', null],
    ]);
  });

  it('derives circuit judge election years from stored odd term ends and holds even or past years', () => {
    expect(circuitElectionYearFromTermEnd(2027)).toBe(2028);
    expect(circuitElectionYearFromTermEnd(2029)).toBe(2030);
    expect(circuitElectionYearFromTermEnd(2041)).toBe(2042);
    // Held: even or past term-end years (such as the 9 held Maryland judges).
    for (const heldYear of [2023, 2024, 2025, 2026, 2028, 2030]) {
      expect(circuitElectionYearFromTermEnd(heldYear), String(heldYear)).toBeNull();
      expect(circuitContestsForTermEnd(heldYear), String(heldYear)).toEqual([]);
    }
    expect(circuitContestsForTermEnd(2027).map((c) => [c.date, c.kind, c.party])).toEqual([
      ['2028-04-25', 'primary', null],
      ['2028-11-07', 'general', null],
    ]);
    // All 24 Maryland circuit courts cover 161 dated judges, 6 standing in 2028.
    const entries = Object.values(MD_CIRCUIT_TERM_ENDS);
    expect(entries).toHaveLength(24);
    const totalDated = entries.reduce(
      (sum, byYear) => sum + Object.values(byYear).reduce((s, n) => s + n, 0),
      0,
    );
    const total2028 = entries.reduce((sum, byYear) => sum + (byYear[2027] ?? 0), 0);
    expect(totalDated).toBe(161);
    expect(total2028).toBe(6);
    // A derivedCycle with an odd term-end year resolves to the following even-year election.
    const fromTermEnd: OfficeRef = {
      state: 'MD',
      templateKey: 'circuit-judge-custom',
      officeTypeId: 'trial-judge',
      jurisdictionKind: 'county',
      countyGeoid: null,
      partisan: false,
      schedule: MD_COURT_CIRCUIT,
      trackSet: MD_COURT_CANDIDATE,
      staggerGroup: null,
      termYears: 15,
      payAnnualCents: null,
      population: null,
      derivedCycle: { first: 2027, every: 15, citation: TEST_CITATION },
    };
    expect(
      rules.contests({ office: fromTermEnd, year: 2028 }).map((c) => [c.date, c.kind]),
    ).toEqual([
      ['2028-04-25', 'primary'],
      ['2028-11-07', 'general'],
    ]);
  });
});
