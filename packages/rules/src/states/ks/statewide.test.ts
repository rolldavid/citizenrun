// Kansas's statewide family part, run alone with the state's holidays. Every expected date is
// worked by hand from the Secretary of State's publications the fixtures quote and the sections the
// part cites, never read from the module's output.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { KS_STATEWIDE_FIXTURES } from '../../__fixtures__/ks/statewide/index.ts';
import {
  GOVERNOR,
  INSURANCE,
  REPRESENTATIVE,
  SECRETARY_OF_STATE,
  SENATOR,
  US_REPRESENTATIVE,
  US_SENATOR,
} from '../../__fixtures__/ks/statewide/offices.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { ksHolidays } from './holidays.ts';
import {
  KS_BIENNIAL,
  KS_INDEPENDENT_DEADLINE,
  KS_JUNE_FIRST,
  KS_JUNE_TENTH,
  KS_LEGISLATURE,
  KS_PARTISAN,
  KS_PENSION_BOARD,
  KS_QUADRENNIAL,
  ksPrimary,
  ksStatewidePart,
} from './statewide.ts';

const rules = partRulesForTest('KS', ksStatewidePart, ksHolidays);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ks.ks_partisan.party_primary',
    trackSet: KS_PARTISAN,
    track: 'party_primary',
    // 1 June 2024 was a Saturday: K.S.A. 25-205(a)(1) moves the deadline to "the next following day
    // that is not a Saturday, Sunday or a holiday", Monday 3 June, as the Secretary of State's
    // release of 30 May 2024 publishes it.
    rolled: {
      caseId: 'ks-2024-senate-declaration',
      field: 'closesOn',
      unrolled: '2024-06-01',
      direction: 'next_business_day',
    },
  },
  {
    id: 'ks.ks_partisan.independent',
    trackSet: KS_PARTISAN,
    track: 'independent',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        "An independent's nomination petition is due by 12:00 noon on the Monday before the primary (K.S.A. 25-305(b)), and the primary is the first Tuesday of August (K.S.A. 25-203), so the deadline is a Monday from 31 July to 6 August. No holiday of K.S.A. 35-107(a) falls in that range: the summer's only one is Independence Day, July 4, and the next is Labor Day, the first Monday in September. The 2022, 2024 and 2026 publications show 1 August, 5 August and 3 August.",
    },
  },
];

describe('fixtures reproduce the published calendars', () => {
  runStateRulesSuite({
    state: 'KS',
    rules,
    fixtures: KS_STATEWIDE_FIXTURES,
    declaredRules,
    // The Secretary of State's host and the Revisor of Statutes'.
    officialHosts: ['sos.ks.gov', 'www.ksrevisor.gov'],
    partisanOfficeTypes: [
      'governor',
      'statewide-executive-other',
      'secretary-of-state',
      'attorney-general',
      'state-treasurer',
      'insurance-commissioner',
      'state-senate',
      'state-house',
      'us-house',
      'us-senate',
    ],
    partyPrimaryExempt: false,
  });
});

function office(partial: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'KS',
    templateKey: 'x',
    officeTypeId: 'x',
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: true,
    schedule: KS_QUADRENNIAL,
    trackSet: KS_PARTISAN,
    staggerGroup: null,
    termYears: null,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...partial,
  };
}

const dates = (o: OfficeRef, year: number) =>
  rules.contests({ office: o, year }).map((c) => `${c.date} ${c.kind} ${String(c.party)}`);

/** An even year's contests: the Democratic and Republican primaries, then the general. */
const year = (primary: string, general: string) => [
  `${primary} primary democratic`,
  `${primary} primary republican`,
  `${general} general null`,
];

const GOVERNOR_REF = office(GOVERNOR);
const SENATOR_REF = office(SENATOR);
const REPRESENTATIVE_REF = office(REPRESENTATIVE);
const primaryOf = (date: string): ContestRef => ({ date, kind: 'primary', party: 'republican' });
const generalOf = (date: string): ContestRef => ({ date, kind: 'general', party: null });

function track(o: OfficeRef, c: ContestRef, kind: string) {
  return rules.filingTracks({ office: o, contest: c }).find((t) => t.track === kind);
}

describe('KS statewide part', () => {
  it('the primary is the first Tuesday of August, the general in November', async () => {
    await eachZone(() => {
      // The 2026 release of 1 September: 4 August and 3 November; 2024: 6 August and 5 November;
      // the 2022 guide: 2 August and 8 November.
      expect(dates(GOVERNOR_REF, 2026)).toEqual(year('2026-08-04', '2026-11-03'));
      expect(dates(REPRESENTATIVE_REF, 2024)).toEqual(year('2024-08-06', '2024-11-05'));
      expect(dates(GOVERNOR_REF, 2022)).toEqual(year('2022-08-02', '2022-11-08'));
      expect(ksPrimary(2026).citation.citation).toBe('K.S.A. 25-203');
      // Worked by hand: August 2028 starts on a Tuesday, so the primary is 1 August.
      expect(ksPrimary(2028).value).toBe('2028-08-01');
    });
  });

  it('the June 1 noon deadline', async () => {
    await eachZone(() => {
      // The Candidate Information page: "Primary Election: 12:00 p.m. Monday, June 1, 2026".
      const party = track(REPRESENTATIVE_REF, primaryOf('2026-08-04'), 'party_primary');
      expect([
        party?.closesOn.value,
        party?.closesTime?.value,
        party?.opensOn?.value ?? null,
      ]).toEqual(['2026-06-01', '12:00', null]);
      expect(party?.opensOn).toMatchObject({ kind: 'not_set_by_law', value: null });
      expect(party?.closesOn.citation).toEqual(KS_JUNE_FIRST);
      expect(party?.whereToFile?.value).toBe('Secretary of State');
    });
  });

  it('a weekend June 1 moves as the statute says', () => {
    // 1 June 2024 was a Saturday; the release of 30 May 2024: "by 12:00 p.m. on Monday, June 3".
    expect(track(SENATOR_REF, primaryOf('2024-08-06'), 'party_primary')?.closesOn.value).toBe(
      '2024-06-03',
    );
    // Worked by hand: 1 June 2030 is a Saturday, so Monday 3 June; 1 June 2031 is a Sunday.
    expect(
      track(REPRESENTATIVE_REF, primaryOf('2030-08-06'), 'party_primary')?.closesOn.value,
    ).toBe('2030-06-03');
  });

  it('offices redistricted after May 10, 2022 file by June 10', () => {
    // The release of 7 June 2022: the U.S. House and the Kansas House file by noon on 10 June 2022;
    // the release of 26 May 2022: statewide candidates by noon on 1 June 2022.
    const house = track(REPRESENTATIVE_REF, primaryOf('2022-08-02'), 'party_primary');
    expect([house?.closesOn.value, house?.closesOn.citation]).toEqual([
      '2022-06-10',
      KS_JUNE_TENTH,
    ]);
    expect(house?.alternatives[0]?.signatures.value).toEqual({ kind: 'fixed', count: 25 });
    const congress = track(office(US_REPRESENTATIVE), primaryOf('2022-08-02'), 'party_primary');
    expect(congress?.closesOn.value).toBe('2022-06-10');
    expect(congress?.alternatives[0]?.signatures.value).toEqual({ kind: 'fixed', count: 1_000 });
    expect(track(GOVERNOR_REF, primaryOf('2022-08-02'), 'party_primary')?.closesOn.value).toBe(
      '2022-06-01',
    );
    // No other year is listed: 2026's House files by 1 June.
    expect(
      track(REPRESENTATIVE_REF, primaryOf('2026-08-04'), 'party_primary')?.closesOn.value,
    ).toBe('2026-06-01');
  });

  it('each office pays its own fee or files a petition in its place', () => {
    const party = (o: Partial<OfficeRef>) =>
      track(office(o), primaryOf('2026-08-04'), 'party_primary');
    // K.S.A. 25-206(a): 1% of the salary for state and national offices; $75 and $50 for the
    // Legislature. K.S.A. 25-205(e): petitions of 1% of the party's registration statewide, 2% in a
    // district.
    expect(party(GOVERNOR)?.fee?.value).toEqual({ kind: 'percent_of_annual_pay', percent: 1 });
    expect(party(SENATOR)?.fee?.value).toEqual({ kind: 'fixed', cents: 7_500 });
    expect(party(REPRESENTATIVE)?.fee?.value).toEqual({ kind: 'fixed', cents: 5_000 });
    expect(party(US_SENATOR)?.alternatives.map((a) => a.signatures.value)).toEqual([
      { kind: 'percent_of_registered', percent: 1 },
    ]);
    expect(party(REPRESENTATIVE)?.alternatives.map((a) => a.signatures.value)).toEqual([
      { kind: 'percent_of_registered', percent: 2 },
    ]);
  });

  it('an independent files a petition by noon on the Monday before the primary', async () => {
    await eachZone(() => {
      // The Candidate Information page: "Independent Nominations: 12:00 p.m. Monday, August 3, 2026".
      const statewide = track(office(INSURANCE), generalOf('2026-11-03'), 'independent');
      expect([
        statewide?.closesOn.value,
        statewide?.closesTime?.value,
        statewide?.fee?.value,
        statewide?.signatures?.value,
      ]).toEqual(['2026-08-03', '12:00', { kind: 'none' }, { kind: 'fixed', count: 5_000 }]);
      expect(statewide?.closesOn.citation).toEqual(KS_INDEPENDENT_DEADLINE);
      // K.S.A. 25-303(d): 4% of the district's voters.
      const district = track(REPRESENTATIVE_REF, generalOf('2026-11-03'), 'independent');
      expect(district?.signatures?.value).toEqual({ kind: 'percent_of_registered', percent: 4 });
      // No independent track at a primary, and no party track at a general.
      expect(track(REPRESENTATIVE_REF, primaryOf('2026-08-04'), 'independent')).toBeUndefined();
      expect(track(REPRESENTATIVE_REF, generalOf('2026-11-03'), 'party_primary')).toBeUndefined();
    });
  });

  it('write-in follows the code', () => {
    // K.S.A. 25-305(c): the Governor's ticket by noon on the fourth Monday before the general, so
    // 12 October 2026 (the Mondays before 3 November are 2 November, 26, 19 and 12 October); none
    // for its primary. It is Columbus Day, and the section moves no date.
    const governor = track(GOVERNOR_REF, generalOf('2026-11-03'), 'write_in');
    expect([governor?.closesOn.value, governor?.closesTime?.value]).toEqual([
      '2026-10-12',
      '12:00',
    ]);
    expect(governor?.closesOn.citation.citation).toBe('K.S.A. 25-305(c)');
    expect(track(GOVERNOR_REF, primaryOf('2026-08-04'), 'write_in')).toBeUndefined();
    // K.S.A. 25-305(f), (g): another statewide office and a legislator also for the primary: the
    // Mondays before 4 August 2026 are 3 August, 27, 20 and 13 July.
    expect(
      track(office(SECRETARY_OF_STATE), primaryOf('2026-08-04'), 'write_in')?.closesOn.value,
    ).toBe('2026-07-13');
    expect(track(REPRESENTATIVE_REF, primaryOf('2024-08-06'), 'write_in')?.closesOn.value).toBe(
      '2024-07-15',
    );
    // K.S.A. 25-305(e): Congress, 14 October 2024 before the general of 5 November.
    expect(
      track(office(US_REPRESENTATIVE), generalOf('2024-11-05'), 'write_in')?.closesOn.value,
    ).toBe('2024-10-14');
    // Before L. 2023, ch. 79 took effect on 1 July 2023 the text is not modelled: no track.
    expect(track(GOVERNOR_REF, generalOf('2022-11-08'), 'write_in')).toBeUndefined();
  });

  it('the executive officers every fourth year, the Senate all together', () => {
    // K.S.A. 25-101a(a): 1978 and each four years thereafter.
    expect(dates(GOVERNOR_REF, 2024)).toEqual([]);
    expect(dates(GOVERNOR_REF, 2030)).toHaveLength(3);
    // K.S.A. 25-101(a)(8): every senator at each alternate election; the 2024 release counts primaries
    // in "40 districts".
    expect(dates(SENATOR_REF, 2024)).toHaveLength(3);
    expect(dates(SENATOR_REF, 2026)).toEqual([]);
    expect(dates(SENATOR_REF, 2028)).toHaveLength(3);
    expect(dates(REPRESENTATIVE_REF, 2028)).toHaveLength(3);
    expect(dates(office({ schedule: KS_LEGISLATURE, officeTypeId: 'state-house' }), 2027)).toEqual(
      [],
    );
    expect(dates(office({ ...US_REPRESENTATIVE, schedule: KS_BIENNIAL }), 2026)).toHaveLength(3);
    expect(() =>
      rules.contests({ office: office({ ...SENATOR, staggerGroup: null }), year: 2024 }),
    ).toThrow(RangeError);
  });

  it('pension trustees have no contest', () => {
    // K.S.A. 74-4905(a)(2): the system's members elect them as the board's rules provide.
    const trustees = office({
      templateKey: 'kpers-board-member-elected-trustees',
      officeTypeId: 'pension-board',
      schedule: KS_PENSION_BOARD,
      trackSet: KS_PENSION_BOARD,
      partisan: null,
    });
    for (const y of [2026, 2027, 2028]) {
      expect(rules.contests({ office: trustees, year: y })).toEqual([]);
    }
    expect(rules.filingTracks({ office: trustees, contest: generalOf('2026-11-03') })).toEqual([]);
    expect(
      rules.certificationDate({ office: trustees, contest: generalOf('2026-11-03') }),
    ).toBeNull();
    expect(rules.runPlan('pension-board', 'nonpartisan', '2026-03-01')).toBeNull();
  });

  it('the State Board of Canvassers meets by its statutory day', () => {
    const certify = (c: ContestRef) =>
      rules.certificationDate({ office: GOVERNOR_REF, contest: c })?.value;
    // K.S.A. 25-3205(a), 25-3206(b); the Important Election Dates page: "December 1 Last day for
    // State Board of Canvassers to certify official results." for 2026.
    expect(certify(primaryOf('2026-08-04'))).toBe('2026-09-01');
    expect(certify(generalOf('2026-11-03'))).toBe('2026-12-01');
    // Worked by hand: 1 September 2024 was a Sunday and Monday 2 September Labor Day, so Tuesday
    // 3 September; 1 December 2024 was a Sunday, so Monday 2 December.
    expect(certify(primaryOf('2024-08-06'))).toBe('2024-09-03');
    expect(certify(generalOf('2024-11-05'))).toBe('2024-12-02');
  });

  it('one track of each kind', () => {
    for (const fixture of KS_STATEWIDE_FIXTURES) {
      for (const c of fixture.cases) {
        const kinds = rules
          .filingTracks({ office: office(c.office), contest: c.contest })
          .map((t) => t.track);
        expect(new Set(kinds).size, c.id).toBe(kinds.length);
      }
      for (const c of fixture.contests) {
        for (const contest of rules.contests({ office: office(c.office), year: c.year })) {
          const kinds = rules
            .filingTracks({ office: office(c.office), contest })
            .map((t) => t.track);
          expect(new Set(kinds).size, c.id).toBe(kinds.length);
        }
      }
    }
  });

  it('no closing hour without a source', () => {
    for (const fixture of KS_STATEWIDE_FIXTURES) {
      for (const c of fixture.cases) {
        for (const t of rules.filingTracks({ office: office(c.office), contest: c.contest })) {
          if (t.closesTime !== null) {
            expect(t.closesTime.citation.quote, c.id).toContain('noon');
          }
        }
      }
    }
  });

  it('holidays carry citations', () => {
    const calendar = ksHolidays(2026);
    for (const holiday of calendar.holidays) {
      expect(holiday.citation.citation).toBe('K.S.A. 35-107(a)');
      expect(holiday.citation.quote).not.toBe('');
      expect(holiday.citation.sourceUrl).toMatch(/^https:\/\/www\.ksrevisor\.gov\//);
    }
    // Worked by hand from § 35-107(a): no holiday is moved off a weekend (Independence Day 2026 is
    // a Saturday and stays 4 July).
    expect(calendar.holidays.map((h) => h.date)).toEqual([
      '2026-01-01',
      '2026-01-19',
      '2026-02-16',
      '2026-05-25',
      '2026-07-04',
      '2026-09-07',
      '2026-10-12',
      '2026-11-11',
      '2026-11-26',
      '2026-12-25',
    ]);
    expect(() => ksHolidays(2018)).toThrow(RangeError);
  });

  it('ids carry the family prefix', () => {
    // That the fragment names each id is checked by the family's expansion test.
    expect(ksStatewidePart.schedules).toEqual([
      KS_QUADRENNIAL,
      KS_LEGISLATURE,
      KS_BIENNIAL,
      KS_PENSION_BOARD,
    ]);
    expect(ksStatewidePart.trackSets).toEqual([KS_PARTISAN, KS_PENSION_BOARD]);
    for (const id of [...ksStatewidePart.schedules, ...ksStatewidePart.trackSets]) {
      expect(id).toMatch(/^ks_[a-z0-9_]+$/);
      expect(id).not.toMatch(/^ks_(county|muni|school|court|district|party)_/);
    }
  });

  it('run plans pass the shared check', () => {
    for (const type of ksStatewidePart.runPlanOfficeTypes) {
      for (const kind of ['party_primary', 'independent'] as const) {
        const plan = rules.runPlan(type, kind, '2026-01-01');
        expect(plan, `${type} ${kind}`).not.toBeNull();
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'KS');
          }).not.toThrow();
        }
      }
      expect(rules.runPlan(type, 'write_in', '2026-01-01')).toBeNull();
      expect(rules.runPlan(type, null, '2026-01-01')).toBeNull();
      expect(rules.runPlan(type, 'party_primary', '2019-12-31')).toBeNull();
    }
    // The county and city filers' plans are their families'.
    expect(rules.runPlan('county-clerk', 'party_primary', '2026-01-01')).toBeNull();
  });

  const STEPS = [
    ['check_eligibility', null],
    ['choose_ballot_line', null],
    ['collect_signatures', 'closes_on'],
    ['prepare_declaration', 'closes_on'],
    ['register_committee', null],
    ['pay_filing_fee', 'closes_on'],
    ['file_paperwork', 'closes_on'],
    ['confirm_on_ballot', null],
  ];

  it('run plan for a party-primary filer', () => {
    // A State Representative in 2026: the petition in place of the fee is due by the noon deadline.
    const plan = rules.runPlan('state-house', 'party_primary', '2026-05-01');
    expect(plan?.steps.map((s) => [s.id, s.anchor])).toEqual(STEPS);
    expect(plan?.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      'K.S.A. 25-205(a)(1)',
    );
  });

  it('run plan for an independent filer', () => {
    const plan = rules.runPlan('governor', 'independent', '2026-05-01');
    expect(plan?.steps.map((s) => [s.id, s.anchor])).toEqual(STEPS);
    expect(plan?.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      'K.S.A. 25-305(b)',
    );
    expect(plan?.state).toBe('KS');
  });

  it('no computed date in a fixture', () => {
    // data/wave-dates.yaml holds no KS row, and no 2028 calendar is published (D-380).
    expect(JSON.stringify(KS_STATEWIDE_FIXTURES)).not.toMatch(/2028-/);
  });

  it('years outside the rules throw', () => {
    expect(() => rules.contests({ office: GOVERNOR_REF, year: 2018 })).toThrow(RangeError);
    expect(() =>
      rules.filingTracks({ office: GOVERNOR_REF, contest: primaryOf('2102-08-02') }),
    ).toThrow(RangeError);
  });
});
