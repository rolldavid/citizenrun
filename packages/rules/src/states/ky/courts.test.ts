import { describe, expect, it } from 'vitest';
import { KY_COURTS_FIXTURES } from '../../__fixtures__/ky/courts/index.ts';
import {
  CIRCUIT_FIRST,
  DISTRICT_FIRST,
  SUPREME_FIFTH,
  SUPREME_THIRD,
} from '../../__fixtures__/ky/courts/offices.ts';
import { weekdayOf } from '../../dates.ts';
import { federalHolidayCalendar, partRulesForTest } from '../../testing/part.ts';
import { fixtureOffice, runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { KY_COURT_JUDICIAL, kyCourtsPart } from './courts.ts';

/** The part alone, with the federal list as the state's holidays (D-951). */
const rules = partRulesForTest('KY', kyCourtsPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ky.ky_court_judicial.nonpartisan',
    trackSet: KY_COURT_JUDICIAL,
    track: 'nonpartisan',
    // KRS 118A.060(2): the first Friday following the first Monday in January falls on January 5
    // to 11, and no holiday of KRS 2.110 or the federal list falls in that range. The November
    // opening is proved by its own test below: the walk would read a 2020 holiday list.
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'KRS 118A.060(2) fixes a Friday from January 5 to 11; no holiday of KRS 2.110 falls in that range, and 2022 Ky. Acts ch. 1 set Tuesday January 25, 2022.',
    },
  },
];

describe('the courts part', () => {
  runStateRulesSuite({
    state: 'KY',
    rules,
    fixtures: KY_COURTS_FIXTURES,
    declaredRules,
    officialHosts: ['elect.ky.gov', 'apps.legislature.ky.gov'],
    // Every judge stands on the nonpartisan judicial ballot (Ky. Const. § 117, KRS 118A.060(8)).
    partisanOfficeTypes: [],
    partyPrimaryExempt: false,
  });
});

/** A whole OfficeRef from a fixture office: the keys the fixture does not state, as the expansion sets them for a state office. */
const ref = (fixture: typeof CIRCUIT_FIRST, over: Partial<OfficeRef> = {}): OfficeRef => ({
  state: 'KY',
  templateKey: fixture.templateKey,
  officeTypeId: fixture.officeTypeId,
  jurisdictionKind: 'state',
  countyGeoid: null,
  partisan: false,
  schedule: fixture.schedule,
  trackSet: fixture.trackSet,
  staggerGroup: null,
  termYears: null,
  payAnnualCents: null,
  population: null,
  derivedCycle: null,
  ...over,
});
const circuit = ref(CIRCUIT_FIRST);
const district = ref(DISTRICT_FIRST);
const supremeThird = ref(SUPREME_THIRD);
const supremeFifth = ref(SUPREME_FIFTH);
const office = (over: Partial<OfficeRef>): OfficeRef => ({ ...circuit, ...over });
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });
const primary = (date: string): ContestRef => ({ date, kind: 'primary', party: null });
const generalYears = (ref: OfficeRef, from: number, to: number): number[] =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i).filter((year) =>
    rules.contests({ office: ref, year }).some((c) => c.kind === 'general'),
  );

describe('Kentucky courts part', () => {
  it('fixtures reproduce the published calendars', () => {
    const [track] = rules.filingTracks({ office: district, contest: primary('2026-05-19') });
    expect([
      track?.track,
      track?.opensOn?.value,
      track?.closesOn.value,
      track?.closesTime?.value,
      track?.fee?.value,
      track?.signatures?.value,
      track?.whereToFile?.value,
    ]).toEqual([
      'nonpartisan',
      '2025-11-05',
      '2026-01-09',
      '16:00',
      { kind: 'fixed', cents: 20_000 },
      { kind: 'fixed', count: 2 },
      'the Secretary of State',
    ]);
    // 2022 Ky. Acts ch. 1 moved the 2022 deadline to January 25, for that primary alone.
    const [track2022] = rules.filingTracks({ office: circuit, contest: primary('2022-05-17') });
    expect(track2022?.closesOn.value).toBe('2022-01-25');
    expect(track2022?.closesOn.citation.citation).toBe('2022 Ky. Acts ch. 1, § 1(1)');
    expect(KY_COURTS_FIXTURES.map((f) => f.source.sha256)).toEqual([
      '52b459802d72bc0bc84791bbac730d526ad4b350ae94e0b9cd7076539cc971f9',
      '014fcbe046e652adfbdf2c17165f8c7c6cc427f4d3e81ebf255caad734c44e5a',
      '432176ac6ded760f208596e34e360d173bbcd67e74ecdba33ee0e1155165b5ac',
    ]);
  });

  it('ids carry the family prefix', () => {
    // pipeline/stages/pilots/ky.courts.test.ts checks that data/templates/ky/courts.yaml names each.
    expect(kyCourtsPart.family).toBe('courts');
    expect(kyCourtsPart.schedules).toEqual([
      'ky_court_supreme',
      'ky_court_appeals',
      'ky_court_circuit',
      'ky_court_district',
    ]);
    expect(kyCourtsPart.trackSets).toEqual(['ky_court_judicial']);
    for (const id of [...kyCourtsPart.schedules, ...kyCourtsPart.trackSets]) {
      expect(id).toMatch(/^ky_court_[a-z0-9_]+$/);
    }
    for (const id of kyCourtsPart.trackSets) {
      expect(KY_COURTS_FIXTURES.some((f) => f.cases.some((c) => c.office.trackSet === id))).toBe(
        true,
      );
    }
  });

  it('one track of each kind', () => {
    for (const fixture of KY_COURTS_FIXTURES) {
      for (const contest of fixture.contests) {
        const ref = fixtureOffice('KY', contest.office, contest.id);
        for (const out of rules.contests({ office: ref, year: contest.year })) {
          const kinds = rules
            .filingTracks({
              office: ref,
              contest: { date: out.date, kind: out.kind, party: out.party },
            })
            .map((track) => track.track);
          expect(new Set(kinds).size).toBe(kinds.length);
          expect(kinds).toEqual(out.kind === 'primary' ? ['nonpartisan'] : ['write_in']);
        }
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(kyCourtsPart.runPlanOfficeTypes).toEqual(['state-appellate-judge', 'trial-judge']);
    const tracks: (TrackKind | null)[] = ['nonpartisan', null];
    for (const officeTypeId of kyCourtsPart.runPlanOfficeTypes) {
      for (const on of ['2022-01-10', '2025-12-01', '2027-11-10']) {
        for (const track of tracks) {
          const plan = rules.runPlan(officeTypeId, track, on);
          expect(plan, `${officeTypeId} ${String(track)} ${on}`).not.toBeNull();
          if (plan !== null) {
            expect(() => {
              assertRunPlanTemplate(plan, 'KY');
            }).not.toThrow();
          }
        }
      }
      // A judge files no party or independent papers; the part serves no date before 2021-06-29.
      expect(rules.runPlan(officeTypeId, 'party_primary', '2026-01-01')).toBeNull();
      expect(rules.runPlan(officeTypeId, 'independent', '2026-01-01')).toBeNull();
      expect(rules.runPlan(officeTypeId, 'write_in', '2026-01-01')).toBeNull();
      expect(rules.runPlan(officeTypeId, 'nonpartisan', '2021-06-28')).toBeNull();
    }
    expect(rules.runPlan('sheriff', 'nonpartisan', '2026-01-01')).toBeNull();
  });

  it('run plan for a judicial filer', () => {
    const plan = rules.runPlan('trial-judge', 'nonpartisan', '2025-12-01');
    expect(plan).not.toBeNull();
    if (plan === null) {
      return;
    }
    assertRunPlanTemplate(plan, 'KY');
    expect(plan.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
      ['check_eligibility', 'always', null, []],
      ['choose_ballot_line', 'partisan', null, []],
      ['collect_signatures', 'signatures', 'closes_on', ['petition']],
      ['prepare_declaration', 'always', 'closes_on', ['declaration']],
      ['pay_filing_fee', 'fee', 'closes_on', []],
      ['file_paperwork', 'always', 'closes_on', []],
      ['confirm_on_ballot', 'always', null, []],
    ]);
    // The petition is sworn by the candidate and two voters and filed with it (KRS 118A.060(2)).
    expect(plan.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      'KRS 118A.060(2)',
    );
  });

  it('judges run without party', () => {
    const contests = rules.contests({ office: circuit, year: 2030 });
    expect(contests.map(({ date, kind, party }) => [date, kind, party])).toEqual([
      ['2030-05-21', 'primary', null],
      ['2030-11-05', 'general', null],
    ]);
    expect(contests.every((c) => !c.electsOutright)).toBe(true);
    expect(rules.filingTracks({ office: circuit, contest: primary('2030-05-21') })).toHaveLength(1);
    expect(
      rules
        .filingTracks({ office: circuit, contest: primary('2030-05-21') })
        .some((t) => t.track === 'party_primary' || t.track === 'independent'),
    ).toBe(false);
  });

  it('the November opening is never a holiday', () => {
    // The first Wednesday after the first Monday in November falls on November 3 to 9, before
    // Veterans Day; KRS 2.110 names no day in that range.
    for (let year = 2021; year <= 2059; year++) {
      const [track] = rules.filingTracks({
        office: circuit,
        contest: primary(`${String(year + 1)}-05-20`),
      });
      const opens = track?.opensOn?.value ?? '';
      expect(opens.slice(0, 7)).toBe(`${String(year)}-11`);
      expect(Number(opens.slice(8))).toBeGreaterThanOrEqual(3);
      expect(Number(opens.slice(8))).toBeLessThanOrEqual(9);
      expect(weekdayOf(opens)).toBe(3);
    }
  });

  it('no closing hour without a source', () => {
    for (const fixture of KY_COURTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const ref = fixtureOffice('KY', fixtureCase.office, fixtureCase.id);
        for (const track of rules.filingTracks({ office: ref, contest: fixtureCase.contest })) {
          if (track.closesTime !== null) {
            expect(fixtureCase.quote).toContain('4:00 PM');
            expect(track.closesTime.citation.quote).toMatch(/4 p\.m\. local time/);
          }
        }
      }
    }
  });

  it('each court is elected in the years its cycle gives', () => {
    // KRS 21A.020: the third district in 1978, the fifth in 1976, the seventh in 1980, the rest in
    // 1982, each every eighth year after.
    expect(generalYears(supremeThird, 2022, 2036)).toEqual([2026, 2034]);
    expect(generalYears(supremeFifth, 2022, 2036)).toEqual([2024, 2032]);
    expect(
      generalYears(
        office({ ...supremeFifth, templateKey: 'supreme-court-justice-district-7' }),
        2022,
        2036,
      ),
    ).toEqual([2028, 2036]);
    expect(
      generalYears(
        office({ ...supremeFifth, templateKey: 'supreme-court-justice-district-4' }),
        2022,
        2036,
      ),
    ).toEqual([2022, 2030]);
    // A Supreme Court key the part does not know gets no year.
    expect(generalYears(office({ ...supremeFifth, templateKey: 'other' }), 2022, 2036)).toEqual([]);
    // The State Board's schedules: the Court of Appeals and the circuit courts in 2022 and 2030,
    // the district courts in 2022, 2026, 2030 and 2034.
    const appeals = office({
      templateKey: 'court-of-appeals-judge-district-1',
      officeTypeId: 'state-appellate-judge',
      schedule: 'ky_court_appeals',
    });
    expect(generalYears(appeals, 2022, 2040)).toEqual([2022, 2030, 2038]);
    expect(generalYears(circuit, 2022, 2040)).toEqual([2022, 2030, 2038]);
    expect(generalYears(district, 2022, 2040)).toEqual([2022, 2026, 2030, 2034, 2038]);
    expect(rules.contests({ office: circuit, year: 2026 })).toEqual([]);
    // After 2036 the year rests on the term Ky. Const. § 119 fixes.
    expect(rules.contests({ office: circuit, year: 2038 })[1]?.dateCitation.citation).toBe(
      'Ky. Const. § 119',
    );
  });

  it('district courts that 2031 redraws get no contest from 2030', () => {
    const fourth = office({ ...district, templateKey: 'district-judge-district-4' });
    expect(generalYears(fourth, 2022, 2034)).toEqual([2022, 2026]);
    expect(generalYears(district, 2022, 2034)).toEqual([2022, 2026, 2030, 2034]);
  });

  it('write-in candidates file a declaration for the regular election', () => {
    const writeIn = (ref: OfficeRef, date: string) => {
      const [track] = rules.filingTracks({ office: ref, contest: general(date) });
      return [
        track?.track,
        track?.opensOn?.value,
        track?.closesOn.value,
        track?.closesTime?.value,
        track?.fee?.value,
        track?.whereToFile?.value,
      ];
    };
    // The State Board's calendars: "Friday 10/28 4:00 PM Last day to file a declaration of intent
    // to be a write-in candidate (on or before fourth Friday in October)" (2022), Friday 10/25
    // (2024), and "Monday 8/24 4:00 PM ... (on or before fourth Monday in August)" (2026).
    expect(writeIn(circuit, '2022-11-08')).toEqual([
      'write_in',
      '2021-11-03',
      '2022-10-28',
      '16:00',
      { kind: 'fixed', cents: 5000 },
      'the Secretary of State',
    ]);
    expect(writeIn(supremeFifth, '2024-11-05')).toEqual([
      'write_in',
      '2023-11-08',
      '2024-10-25',
      '16:00',
      { kind: 'fixed', cents: 5000 },
      'the Secretary of State',
    ]);
    expect(writeIn(district, '2026-11-03')).toEqual([
      'write_in',
      '2025-11-05',
      '2026-08-24',
      '16:00',
      { kind: 'fixed', cents: 5000 },
      'the Secretary of State',
    ]);
    // KRS 118.215(1)(c) in a presidential year: the Monday after the Friday following the first
    // Tuesday in September (2028: Tuesday September 5, Friday the 8th, Monday the 11th).
    const [track2028] = rules.filingTracks({
      office: office({ ...supremeFifth, templateKey: 'supreme-court-justice-district-7' }),
      contest: general('2028-11-07'),
    });
    expect(track2028?.closesOn.value).toBe('2028-09-11');
    expect(track2028?.closesOn.citation.citation).toMatch(/^KRS 118\.215\(1\)\(c\)/);
    // In 2048 that Monday is September 7, Labor Day (KRS 2.110), and no section moves it.
    const [track2048] = rules.filingTracks({
      office: supremeFifth,
      contest: general('2048-11-03'),
    });
    expect(track2048?.closesOn.value).toBe('2048-09-07');
    expect(weekdayOf('2048-09-07')).toBe(1);
  });

  it('the State Board certifies by the third Monday after the election', () => {
    // The 2026 calendar: "Monday 6/8 Last day for state board of elections to meet to tabulate
    // votes and make out certificates of nomination (not later than the third Monday after
    // election)."
    expect(
      rules.certificationDate({ office: district, contest: primary('2026-05-19') })?.value,
    ).toBe('2026-06-08');
    expect(
      rules.certificationDate({ office: district, contest: general('2026-11-03') })?.value,
    ).toBe('2026-11-23');
  });

  it('a contest before the text read, another track set or another schedule gets nothing', () => {
    expect(rules.contests({ office: circuit, year: 2014 })).toEqual([]);
    expect(rules.filingTracks({ office: circuit, contest: primary('2014-05-20') })).toEqual([]);
    expect(() =>
      kyCourtsPart.filingTracks(
        { office: office({ trackSet: 'ky_other' }), contest: primary('2026-05-19') },
        federalHolidayCalendar('KY'),
      ),
    ).toThrow(RangeError);
    expect(() =>
      kyCourtsPart.contests(
        { office: office({ schedule: 'ky_other' }), year: 2026 },
        federalHolidayCalendar('KY'),
      ),
    ).toThrow(RangeError);
  });
});
