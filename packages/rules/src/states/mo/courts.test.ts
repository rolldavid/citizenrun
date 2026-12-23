import { describe, expect, it } from 'vitest';
import { MO_COURTS_FIXTURES } from '../../__fixtures__/mo/courts/index.ts';
import {
  ASSOCIATE_JUDGE,
  CIRCUIT_1_JUDGE,
  CIRCUIT_36_JUDGE,
  SUPREME_COURT_JUDGE,
} from '../../__fixtures__/mo/courts/offices.ts';
import { novemberElectionDay } from '../../dates.ts';
import { fixtureOffice, runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { fixtureDerivedCycle } from '../../testing/derived-cycle.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  ASSOCIATE_YEARS,
  CIRCUIT_YEARS,
  MO_COURT_ASSOCIATE,
  MO_COURT_CIRCUIT,
  MO_COURT_PARTISAN,
  MO_COURT_RETENTION,
  MO_COURT_RUN_PLAN,
  moCourtsPart,
  primaryDate,
} from './courts.ts';

/** The part alone, with the federal holidays (a family other than the statewide one gives none). */
const rules = partRulesForTest('MO', moCourtsPart);

const WINDOW_REASON =
  'The declaration opens on the last Tuesday in February (February 22 to 29) and closes on the last Tuesday in March (March 25 to 31). Neither range holds a holiday of RSMo 9.010 or of the federal list: February 12 and the third Monday in February fall earlier, and Sunday holidays move to a Monday, so neither date can move.';
const PETITION_REASON =
  'The petition is due on the fifteenth Monday before the general election, 99 days before a general held from November 2 to 8, so always a Monday from July 26 to August 1. No holiday of RSMo 9.010 or of the federal list falls on a Monday in that range (July 4, even moved from a Sunday to July 5, is earlier; Labor Day is in September), so the date cannot move.';

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'mo.mo_court_partisan.party_primary',
    trackSet: MO_COURT_PARTISAN,
    track: 'party_primary',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: WINDOW_REASON },
  },
  {
    id: 'mo.mo_court_partisan.independent',
    trackSet: MO_COURT_PARTISAN,
    track: 'independent',
    rolled: { never: true, fields: ['closesOn', 'petitionDue'], reason: PETITION_REASON },
  },
];

describe('the courts part', () => {
  runStateRulesSuite({
    state: 'MO',
    rules,
    fixtures: MO_COURTS_FIXTURES,
    declaredRules,
    officialHosts: ['sos.mo.gov', 'revisor.mo.gov', 'www.stlouis-mo.gov'],
    // Circuit and associate circuit judges outside the nonpartisan court plan are nominated at the
    // party primary; the retention questions are not partisan.
    partisanOfficeTypes: ['trial-judge'],
    partyPrimaryExempt: false,
  });
});

function office(fields: Parameters<typeof fixtureOffice>[1], label: string): OfficeRef {
  return fixtureOffice('MO', fields, label);
}

const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });
const primary = (date: string, party: string): ContestRef => ({ date, kind: 'primary', party });

/** The years from 2022 to 2060 in which the office has a contest. */
function contestYears(o: OfficeRef): number[] {
  const years: number[] = [];
  for (let year = 2022; year <= 2060; year += 1) {
    if (rules.contests({ office: o, year }).length > 0) {
      years.push(year);
    }
  }
  return years;
}

describe('Missouri courts part', () => {
  it('fixtures reproduce the published calendars', () => {
    const circuit = office(CIRCUIT_36_JUDGE, 'circuit 36');
    expect(
      rules.contests({ office: circuit, year: 2026 }).map((c) => [c.date, c.kind, c.party]),
    ).toEqual([
      ['2026-08-04', 'primary', 'democratic'],
      ['2026-08-04', 'primary', 'libertarian'],
      ['2026-08-04', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
    ]);
    const [declaration] = rules.filingTracks({
      office: circuit,
      contest: primary('2026-08-04', 'republican'),
    });
    expect([
      declaration?.track,
      declaration?.opensOn?.value,
      declaration?.closesOn.value,
      declaration?.closesTime?.value,
      declaration?.fee?.value,
      declaration?.whereToFile?.value,
    ]).toEqual([
      'party_primary',
      '2026-02-24',
      '2026-03-31',
      '17:00',
      { kind: 'fixed', cents: 30_000 },
      'the Secretary of State',
    ]);
    expect(MO_COURTS_FIXTURES.map((f) => f.source.sha256)).toEqual([
      '1cbf73836b609c8191b5149bf72506e6c0d91247f1fd996872b16a8f056d5f5e',
      '336eda247dd2730fe0f0d19a4bdbf2a1f2f58f033cbee9abb2858174ee9e80cc',
      '798903ca5ca73da580c2a20f2fc5233279716d7fdbb03bf03edd16b71ddb7e67',
    ]);
  });

  it('ids carry the family prefix', () => {
    expect(moCourtsPart.family).toBe('courts');
    expect(moCourtsPart.schedules).toEqual([
      MO_COURT_CIRCUIT,
      MO_COURT_ASSOCIATE,
      MO_COURT_RETENTION,
    ]);
    expect(moCourtsPart.trackSets).toEqual([MO_COURT_PARTISAN, MO_COURT_RETENTION]);
    for (const id of [...moCourtsPart.schedules, ...moCourtsPart.trackSets]) {
      expect(id.startsWith('mo_court_'), id).toBe(true);
    }
    // The pipeline's family test checks that data/templates/mo/courts.yaml names each id.
  });

  it('one track of each kind', () => {
    for (const fixture of MO_COURTS_FIXTURES) {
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
    expect(moCourtsPart.runPlanOfficeTypes).toEqual(['trial-judge']);
    const tracks: (TrackKind | null)[] = ['party_primary', 'independent', 'write_in', null];
    for (const track of tracks) {
      const plan = rules.runPlan('trial-judge', track, '2026-01-01');
      if (track === 'party_primary') {
        expect(plan?.steps.find((s) => s.id === 'pay_filing_fee')?.note?.ruleCitation).toContain(
          'RSMo 115.357.3',
        );
      } else if (track === 'independent') {
        expect(plan?.steps.find((s) => s.id === 'file_paperwork')?.note?.ruleCitation).toBe(
          'RSMo 115.321.4',
        );
      } else {
        expect(plan, String(track)).toBe(MO_COURT_RUN_PLAN);
      }
      if (plan !== null) {
        assertRunPlanTemplate(plan, 'MO');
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
    // A retention question needs no paper from anyone but the sitting judge: no plan.
    expect(rules.runPlan('trial-judge', 'nonpartisan', '2026-01-01')).toBeNull();
    expect(rules.runPlan('state-appellate-judge', null, '2026-01-01')).toBeNull();
    expect(rules.runPlan('trial-judge', 'party_primary', '2021-12-31')).toBeNull();
  });

  it('retention judges have no filing track', () => {
    const supreme = office(
      { ...SUPREME_COURT_JUDGE, derivedCycle: fixtureDerivedCycle(2026, 12) },
      'supreme',
    );
    const [retention, ...more] = rules.contests({ office: supreme, year: 2026 });
    expect(more).toEqual([]);
    expect([retention?.date, retention?.kind, retention?.party]).toEqual([
      '2026-11-03',
      'retention',
      null,
    ]);
    expect(
      rules.filingTracks({
        office: supreme,
        contest: { date: '2026-11-03', kind: 'retention', party: null },
      }),
    ).toEqual([]);
    expect(rules.filingTracks({ office: supreme, contest: general('2026-11-03') })).toEqual([]);
    // Without a derived cycle no source read gives a retention year (D-923).
    expect(contestYears(office(SUPREME_COURT_JUDGE, 'supreme bare'))).toEqual([]);
  });

  it('the last Tuesday in February of a leap year', () => {
    // A rule test of RSMo 115.349.2's words for the 2028 primary (August 8, 2028, written by hand
    // from RSMo 115.121.2), never a fixture: the First Circuit's judge is elected in 2028.
    expect(primaryDate(2028)).toBe('2028-08-08');
    const [declaration] = rules.filingTracks({
      office: office(CIRCUIT_1_JUDGE, 'circuit 1'),
      contest: primary('2028-08-08', 'republican'),
    });
    expect(declaration?.opensOn?.value).toBe('2028-02-29');
    expect(declaration?.closesOn.value).toBe('2028-03-28');
  });

  it('circuit seats are elected in the years their sections give', () => {
    const years = (key: string) =>
      contestYears(office({ ...CIRCUIT_1_JUDGE, templateKey: key }, key)).filter((y) => y <= 2040);
    expect(years('circuit-1-judge')).toEqual([2022, 2028, 2034, 2040]);
    expect(years('circuit-2-judge')).toEqual([2024, 2030, 2036]);
    expect(years('circuit-36-judge')).toEqual([2026, 2032, 2038]);
    expect(years('circuit-5-judge-division-2')).toEqual([2022, 2028, 2034, 2040]);
    expect(years('circuit-5-judge-division-1')).toEqual([2024, 2030, 2036]);
    // New divisions stand only from the year their sections first elect them.
    expect(years('circuit-25-judge-division-3')).toEqual([2028, 2032, 2038]);
    expect(years('circuit-32-judge-division-3')).toEqual([2028, 2034, 2040]);
    expect(years('circuit-13-judge-division-13')).toEqual([2030, 2036]);
    expect(years('circuit-24-judge-division-3')).toEqual([2030, 2036]);
    expect(years('circuit-19-judge-seat-2030')).toEqual([2030, 2036]);
    expect(years('circuit-26-judge-division-3')).toEqual([2026, 2032, 2038]);
    expect(years('circuit-46-judge')).toEqual([2024, 2030, 2036]);
    expect(years('circuit-38-judge-division-2')).toEqual([2022, 2028, 2034, 2040]);
    expect(CIRCUIT_YEARS.size).toBe(75);
    // A primary before the first published list of established parties gives no party contest.
    expect(
      rules
        .contests({ office: office(CIRCUIT_1_JUDGE, 'c1'), year: 2022 })
        .map((c) => [c.date, c.kind]),
    ).toEqual([['2022-11-08', 'general']]);
  });

  it('associate circuit judges stand in their cited cycles, else in their derived cycle', () => {
    expect(contestYears(office(ASSOCIATE_JUDGE, 'one judge')).filter((y) => y <= 2034)).toEqual([
      2022, 2026, 2030, 2034,
    ]);
    const key = (templateKey: string) =>
      contestYears(office({ ...ASSOCIATE_JUDGE, templateKey }, templateKey)).filter(
        (y) => y <= 2032,
      );
    expect(key('associate-circuit-judge-jefferson-division-11')).toEqual([2022, 2026, 2030]);
    expect(key('associate-circuit-judge-st-charles-2015')).toEqual([2024, 2028, 2032]);
    expect(key('associate-circuit-judge-st-charles-2019')).toEqual([2024, 2028, 2032]);
    expect(key('associate-circuit-judge-st-charles-treatment-court')).toEqual([2022, 2026, 2030]);
    expect(ASSOCIATE_YEARS.size).toBe(6);
    // A county of two or more judges: no cited year (seats added under RSMo 478.320 may stand in
    // either even-year phase), so only a derived cycle elects it, and only in even years.
    const two = { ...ASSOCIATE_JUDGE, templateKey: 'associate-circuit-judge-2' };
    expect(contestYears(office(two, 'two'))).toEqual([]);
    expect(
      contestYears(
        office({ ...two, derivedCycle: fixtureDerivedCycle(2024, 4) }, 'derived'),
      ).filter((y) => y <= 2032),
    ).toEqual([2024, 2028, 2032]);
    expect(
      contestYears(office({ ...two, derivedCycle: fixtureDerivedCycle(2025, 4) }, 'odd')),
    ).toEqual([]);
  });

  it('the fee and the filing office follow the seat', () => {
    const [county] = rules.filingTracks({
      office: office(ASSOCIATE_JUDGE, 'associate'),
      contest: primary('2026-08-04', 'democratic'),
    });
    expect([county?.fee?.value, county?.whereToFile?.value]).toEqual([
      { kind: 'fixed', cents: 10_000 },
      'the county election authority',
    ]);
    const [circuit] = rules.filingTracks({
      office: office(CIRCUIT_36_JUDGE, 'circuit'),
      contest: primary('2026-08-04', 'democratic'),
    });
    expect(circuit?.fee?.value).toEqual({ kind: 'fixed', cents: 30_000 });
    for (const track of [county, circuit]) {
      expect(track?.signatures?.value).toEqual({ kind: 'none' });
      expect(track?.alternatives).toMatchObject([
        {
          kind: 'petition_in_lieu_of_fee',
          signatures: {
            value: { kind: 'percent_of_votes', percent: 1, base: 'last_same_office' },
            citation: {
              citation: 'RSMo 115.357.3',
              quote: expect.stringContaining(
                'votes cast for the office at the last election in which a candidate ran for the office',
              ),
            },
          },
        },
      ]);
    }
    expect(county?.withdrawalDeadline?.value).toBe('2026-05-19');
    expect(county?.withdrawalDeadline?.citation.citation).toBe('RSMo 115.359');
    expect(circuit?.withdrawalDeadline?.value).toBe('2026-05-19');
    const tracks = rules.filingTracks({
      office: office(CIRCUIT_36_JUDGE, 'circuit'),
      contest: general('2026-11-03'),
    });
    expect(
      tracks.map((t) => [
        t.track,
        t.opensOn?.value ?? null,
        t.closesOn.value,
        t.closesTime?.value ?? null,
        t.signatures?.value ?? null,
        t.whereToFile?.value ?? null,
      ]),
    ).toEqual([
      [
        'independent',
        '2024-11-06',
        '2026-07-27',
        '17:00',
        { kind: 'fixed', count: 10_000 },
        'the Secretary of State',
      ],
      ['write_in', null, '2026-10-23', '17:00', { kind: 'none' }, 'the proper election authority'],
    ]);
    expect(tracks[0]?.petitionOpens?.value).toBe('2024-11-06');
    expect(tracks[0]?.withdrawalDeadline?.value).toBe('2026-08-18');
    expect(tracks[0]?.withdrawalDeadline?.citation.citation).toBe('RSMo 115.359');
    // The write-in text read is in force from 28 August 2026: the 2024 general has no write-in track.
    expect(
      rules
        .filingTracks({ office: office(CIRCUIT_1_JUDGE, 'c1'), contest: general('2024-11-05') })
        .map((t) => t.track),
    ).toEqual(['independent']);
  });

  it('certification follows the canvass that announces the result', () => {
    const at = (o: OfficeRef, contest: ContestRef) =>
      rules.certificationDate({ office: o, contest })?.value ?? null;
    expect(at(office(CIRCUIT_36_JUDGE, 'c36'), general('2026-11-03'))).toBe('2026-12-08');
    expect(at(office(CIRCUIT_36_JUDGE, 'c36'), primary('2026-08-04', 'republican'))).toBeNull();
    expect(at(office(ASSOCIATE_JUDGE, 'a'), general('2026-11-03'))).toBe('2026-11-17');
    expect(
      at(office(SUPREME_COURT_JUDGE, 's'), { date: '2026-11-03', kind: 'retention', party: null }),
    ).toBe('2026-12-08');
  });

  it('another id or a contest before the texts gets nothing', () => {
    const circuit = office(CIRCUIT_1_JUDGE, 'circuit');
    expect(rules.filingTracks({ office: circuit, contest: general('2020-11-03') })).toEqual([]);
    expect(rules.contests({ office: circuit, year: 2020 })).toEqual([]);
    expect(rules.contests({ office: circuit, year: 2027 })).toEqual([]);
    const other = office(
      { ...CIRCUIT_1_JUDGE, schedule: 'mo_county_general', trackSet: 'mo_county_partisan' },
      'other',
    );
    const holidays = (year: number) => ({ state: 'MO', year, holidays: [] });
    expect(() => moCourtsPart.contests({ office: other, year: 2026 }, holidays)).toThrow(
      RangeError,
    );
    expect(() =>
      moCourtsPart.filingTracks({ office: other, contest: general('2026-11-03') }, holidays),
    ).toThrow(RangeError);
  });

  it('no computed 2028 date in a fixture', () => {
    // Missouri's first_2028_window_opens in data/wave-dates.yaml is computed from statute.
    for (const fixture of MO_COURTS_FIXTURES) {
      const text = JSON.stringify(fixture);
      expect(text.includes('2027-12-14'), fixture.source.url).toBe(false);
      expect(text.includes('2028-'), fixture.source.url).toBe(false);
    }
  });
});

describe('Missouri statute pass, court rules', () => {
  // Mo. Const. art. V, sec. 25(c)(1): a judge under the nonpartisan court plan stands at the
  // general election before the term ends, on a separate judicial ballot without party
  // designation. Each judge's term ends on the December 31 after the first general election
  // following a year in office, so no section read names the year a seat is voted on: only a
  // result-derived cycle (D-942) anchors one, else none (D-923).
  type Fields = Parameters<typeof fixtureOffice>[1];
  const supreme: Fields = SUPREME_COURT_JUDGE;
  const planCircuit: Fields = {
    ...SUPREME_COURT_JUDGE,
    templateKey: 'circuit-6-judge-retention',
    officeTypeId: 'trial-judge',
  };
  const planAssociate: Fields = {
    ...SUPREME_COURT_JUDGE,
    templateKey: 'associate-circuit-judge-retention-3',
    officeTypeId: 'trial-judge',
    jurisdictionKind: 'county',
  };
  const retained: readonly (readonly [Fields, string, number, number])[] = [
    [supreme, 'supreme', 2026, 12],
    [planCircuit, 'plan circuit', 2028, 6],
    [planAssociate, 'plan associate', 2026, 4],
  ];

  it('retention contests are retention', () => {
    for (const [fields, label, first, every] of retained) {
      const o = office({ ...fields, derivedCycle: fixtureDerivedCycle(first, every) }, label);
      expect(
        rules
          .contests({ office: o, year: first })
          .map((c) => [c.date, c.kind, c.party, c.electsOutright, c.dateCitation.citation]),
        label,
      ).toEqual([[novemberElectionDay(first), 'retention', null, false, 'RSMo 115.121']]);
      // The judge's declaration to succeed himself is no track the part writes: no calendar read
      // states its day.
      expect(
        rules.filingTracks({
          office: o,
          contest: { date: novemberElectionDay(first), kind: 'retention', party: null },
        }),
        label,
      ).toEqual([]);
      // Every contest of every year is a retention question with no party, on the general.
      for (let year = 2022; year <= 2070; year += 1) {
        for (const contest of rules.contests({ office: o, year })) {
          expect([contest.date, contest.kind, contest.party], `${label} ${String(year)}`).toEqual([
            novemberElectionDay(year),
            'retention',
            null,
          ]);
        }
      }
    }
    // The plan county's question is certified by the county's verification board, the appellate
    // court's by the board of state canvassers.
    const at = (fields: Fields) =>
      rules.certificationDate({
        office: office(fields, 'cert'),
        contest: { date: '2026-11-03', kind: 'retention', party: null },
      })?.value;
    expect([at(supreme), at(planAssociate)]).toEqual(['2026-12-08', '2026-11-17']);
  });

  it('no retention without an anchored year', () => {
    for (const [fields, label, first, every] of retained) {
      // No derived cycle: no year at all.
      expect(contestYears(office(fields, `${label} bare`)), label).toEqual([]);
      // A derived cycle: only its own years.
      const o = office({ ...fields, derivedCycle: fixtureDerivedCycle(first, every) }, label);
      const years = contestYears(o);
      expect(years.length, label).toBeGreaterThan(0);
      for (const year of years) {
        expect(Math.abs((year - first) % every), `${label} ${String(year)}`).toBe(0);
      }
      expect(rules.contests({ office: o, year: first + 2 }), label).toEqual([]);
      // A derived cycle in odd years elects none: Missouri's general election is in even years.
      expect(
        contestYears(
          office(
            { ...fields, derivedCycle: fixtureDerivedCycle(first + 1, every) },
            `${label} odd`,
          ),
        ),
        label,
      ).toEqual([]);
    }
  });

  it('judicial contests follow their cycle', () => {
    // RSMo 478.010.2: the First Circuit's judge in 1980 and every six years, so 2028 and not 2026.
    const circuit = office(CIRCUIT_1_JUDGE, 'circuit 1');
    expect(
      rules.contests({ office: circuit, year: 2028 }).map((c) => [c.date, c.kind, c.party]),
    ).toEqual([
      ['2028-08-08', 'primary', 'democratic'],
      ['2028-08-08', 'primary', 'libertarian'],
      ['2028-08-08', 'primary', 'republican'],
      ['2028-11-07', 'general', null],
    ]);
    expect(rules.contests({ office: circuit, year: 2026 })).toEqual([]);
    // A cited cycle wins over a derived one.
    expect(
      contestYears(
        office({ ...CIRCUIT_1_JUDGE, derivedCycle: fixtureDerivedCycle(2026, 6) }, 'c1'),
      ),
    ).toEqual(contestYears(circuit));
    // A two-judge county's associate seats: no cited year, so none without a derived cycle.
    expect(
      contestYears(
        office({ ...ASSOCIATE_JUDGE, templateKey: 'associate-circuit-judge-2' }, 'two judges'),
      ),
    ).toEqual([]);
  });
});
