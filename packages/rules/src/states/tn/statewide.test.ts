// Tennessee's statewide family part, run alone with the state's holidays. Every expected date is
// worked by hand from the key dates the fixtures quote and the rules the part cites, never read
// from the module's output.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { TN_STATEWIDE_FIXTURES } from '../../__fixtures__/tn/statewide/index.ts';
import {
  GOVERNOR,
  REPRESENTATIVE,
  SENATOR_EVEN,
  SENATOR_ODD,
  US_REPRESENTATIVE,
} from '../../__fixtures__/tn/statewide/offices.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { tnHolidays } from './holidays.ts';
import { TN_PARTISAN, TN_SENATE, TN_STATE_FEDERAL, tnStatewidePart } from './statewide.ts';

const rules = partRulesForTest('TN', tnStatewidePart, tnHolidays);

/**
 * The qualifying deadline is a Thursday in April through 2024 and the second Tuesday in March from
 * 2026; no Tennessee holiday falls on a Thursday in April's first week or on a Tuesday in March.
 */
const NEVER: RuleDeclaration['rolled'] = {
  never: true,
  fields: ['closesOn'],
  reason:
    'The qualifying deadline fell on Thursday 7 April 2022 and Thursday 4 April 2024 and is the second Tuesday in March (8 to 14 March) from 2026; of the holidays of Tenn. Code Ann. § 15-1-101 only Good Friday can fall in March or early April, and it is a Friday, so no holiday or weekend can meet the deadline.',
};

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'tn.tn_partisan.party_primary',
    trackSet: TN_PARTISAN,
    track: 'party_primary',
    rolled: NEVER,
  },
  { id: 'tn.tn_partisan.independent', trackSet: TN_PARTISAN, track: 'independent', rolled: NEVER },
];

runStateRulesSuite({
  state: 'TN',
  rules,
  fixtures: TN_STATEWIDE_FIXTURES,
  declaredRules,
  officialHosts: [
    'capitol.tn.gov',
    'marionvotes.com',
    'greenecountytngov.com',
    'electionsshelbytn.gov',
  ],
  partisanOfficeTypes: ['governor', 'state-senate', 'state-house', 'us-house', 'us-senate'],
  partyPrimaryExempt: false,
});

function office(partial: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'TN',
    templateKey: 'x',
    officeTypeId: 'x',
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: true,
    schedule: TN_STATE_FEDERAL,
    trackSet: TN_PARTISAN,
    staggerGroup: null,
    termYears: null,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...partial,
  };
}

const HOUSE = office(REPRESENTATIVE);
const dates = (o: OfficeRef, year: number) =>
  rules.contests({ office: o, year }).map((c) => `${c.date} ${c.kind} ${String(c.party)}`);

describe('TN statewide part', () => {
  it('the August qualifying deadline', async () => {
    await eachZone(() => {
      const primary: ContestRef = { date: '2026-08-06', kind: 'primary', party: 'republican' };
      const [only, ...rest] = rules.filingTracks({ office: HOUSE, contest: primary });
      expect(rest).toEqual([]);
      expect(only?.track).toBe('party_primary');
      expect(only?.closesOn.value).toBe('2026-03-10');
      expect(only?.closesTime?.value).toBe('12:00');
      expect(only?.signatures?.value).toEqual({ kind: 'fixed', count: 25 });
      expect(only?.fee?.value).toEqual({ kind: 'none' });
      expect(only?.withdrawalDeadline?.value).toBe('2026-03-17');
      expect(only?.petitionOpens?.value).toBe('2026-01-09');
    });
  });

  it('the rule from 2026 gives the next years', async () => {
    await eachZone(() => {
      // 2028: 1 March is a Wednesday, so the second Tuesday is 14 March; 60 days before it is
      // Friday 14 January; the seventh day after it 21 March. 1 August 2028 is a Tuesday, so the
      // first Thursday is 3 August; the general is 7 November.
      expect(dates(HOUSE, 2028)).toEqual([
        '2028-08-03 primary democratic',
        '2028-08-03 primary republican',
        '2028-11-07 general null',
      ]);
      const [primary] = rules.filingTracks({
        office: HOUSE,
        contest: { date: '2028-08-03', kind: 'primary', party: 'democratic' },
      });
      expect([
        primary?.petitionOpens?.value,
        primary?.closesOn.value,
        primary?.withdrawalDeadline?.value,
      ]).toEqual(['2028-01-14', '2028-03-14', '2028-03-21']);
      const [independent] = rules.filingTracks({
        office: HOUSE,
        contest: { date: '2028-11-07', kind: 'general', party: null },
      });
      expect([independent?.track, independent?.closesOn.value]).toEqual([
        'independent',
        '2028-03-14',
      ]);
      for (const row of [primary, independent]) {
        expect(row?.petitionDue?.value).toBe('2028-03-14');
        expect(row?.petitionDue?.citation.citation).toBe('Tenn. Code Ann. § 2-5-101(a)(2)');
        expect(row?.opensOn).toBeNull();
      }
      expect(dates(HOUSE, 2027)).toEqual([]);
      expect(() => rules.contests({ office: HOUSE, year: 2021 })).toThrow(RangeError);
    });
  });

  it('senate groups alternate', async () => {
    await eachZone(() => {
      const odd = office(SENATOR_ODD);
      const even = office(SENATOR_EVEN);
      const years = (o: OfficeRef) =>
        [2024, 2025, 2026, 2027, 2028, 2029, 2030].filter((y) => dates(o, y).length > 0);
      // Odd-numbered districts in 2022, 2026 and 2030; even-numbered in 2024 and 2028.
      expect(years(odd)).toEqual([2026, 2030]);
      expect(years(even)).toEqual([2024, 2028]);
      // The 2022 Senate deadline was moved for the reapportionment: no track is given.
      expect(
        rules.filingTracks({
          office: odd,
          contest: { date: '2022-08-04', kind: 'primary', party: 'democratic' },
        }),
      ).toEqual([]);
    });
  });

  it('a Senate office with an unknown group is refused', () => {
    expect(() =>
      rules.contests({ office: office({ ...SENATOR_ODD, staggerGroup: 'C' }), year: 2026 }),
    ).toThrow(RangeError);
  });

  it('the 2026 congressional special period', async () => {
    await eachZone(() => {
      const usHouse = office(US_REPRESENTATIVE);
      const [primary] = rules.filingTracks({
        office: usHouse,
        contest: { date: '2026-08-06', kind: 'primary', party: 'democratic' },
      });
      expect(primary?.petitionDue).toBeNull();
      expect([primary?.closesOn.value, primary?.closesTime?.value]).toEqual([
        '2026-05-15',
        '12:00',
      ]);
      expect(
        rules.filingTracks({
          office: usHouse,
          contest: { date: '2026-11-03', kind: 'general', party: null },
        }),
      ).toEqual([]);
    });
  });

  it('assigns statutory filing destinations by office level', () => {
    const contest: ContestRef = { date: '2026-08-06', kind: 'primary', party: 'democratic' };
    const general: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
    const ofType = (officeTypeId: string, c: ContestRef) =>
      rules.filingTracks({
        office: office({
          templateKey: officeTypeId,
          officeTypeId,
          schedule: TN_STATE_FEDERAL,
          trackSet: TN_PARTISAN,
        }),
        contest: c,
      })[0]?.whereToFile;
    expect(ofType('governor', contest)).toMatchObject({
      value:
        'the State Election Commission (original) and the Coordinator of Elections (certified duplicate)',
      citation: { citation: 'Tenn. Code Ann. § 2-5-103(a)' },
    });
    expect(ofType('us-senate', general)).toMatchObject({
      value:
        'the State Election Commission (original) and the Coordinator of Elections (certified duplicate)',
      citation: { citation: 'Tenn. Code Ann. § 2-5-103(a)' },
    });
    expect(ofType('us-house', contest)).toMatchObject({
      value:
        'the State Election Commission (or the county election commission for a single-county district)',
      citation: { citation: 'Tenn. Code Ann. § 2-5-104(b)' },
    });
    expect(ofType('state-house', contest)).toMatchObject({
      value:
        'the county election commission of the county of residence, with certified duplicates in each county of the district',
      citation: { citation: 'Tenn. Code Ann. § 2-5-104(a)' },
    });
    expect(ofType('state-senate', general)).toMatchObject({
      value:
        'the county election commission of the county of residence, with certified duplicates in each county of the district',
      citation: { citation: 'Tenn. Code Ann. § 2-5-104(a)' },
    });
  });

  it('one track of each kind', () => {
    for (const fixture of TN_STATEWIDE_FIXTURES) {
      for (const c of fixture.cases) {
        const tracks = rules.filingTracks({ office: office(c.office), contest: c.contest });
        const kinds = tracks.map((t) => t.track);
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

  it('holidays carry citations', () => {
    const calendar = tnHolidays(2026);
    for (const holiday of calendar.holidays) {
      expect(holiday.citation.citation).not.toBe('');
      expect(holiday.citation.quote).not.toBe('');
      expect(holiday.citation.sourceUrl).toMatch(/^https:\/\//);
    }
    // Worked by hand: 4 July 2026 is a Saturday, kept on Friday 3 July; Easter is 5 April.
    expect(calendar.holidays.map((h) => h.date)).toEqual([
      '2026-01-01',
      '2026-01-19',
      '2026-02-16',
      '2026-04-03',
      '2026-05-25',
      '2026-06-19',
      '2026-07-03',
      '2026-09-07',
      '2026-11-11',
      '2026-11-26',
      '2026-11-27',
      '2026-12-25',
    ]);
    // 1 January 2028 is a Saturday: kept on Friday 31 December 2027, in 2027's calendar.
    expect(tnHolidays(2027).holidays.map((h) => h.date)).toContain('2027-12-31');
    expect(tnHolidays(2028).holidays.map((h) => h.date)).not.toContain('2028-01-01');
  });

  it('ids carry the family prefix', () => {
    // That the fragment names each id is checked by the family's expansion test.
    expect(tnStatewidePart.schedules).toEqual([TN_STATE_FEDERAL, TN_SENATE]);
    expect(tnStatewidePart.trackSets).toEqual([TN_PARTISAN]);
    for (const id of tnStatewidePart.schedules) {
      expect(id).toMatch(/^tn_/);
    }
    for (const id of tnStatewidePart.trackSets) {
      expect(id).toMatch(/^tn_/);
    }
  });

  it('run plans pass the shared check', () => {
    for (const type of tnStatewidePart.runPlanOfficeTypes) {
      for (const track of ['party_primary', 'independent'] as const) {
        const plan = rules.runPlan(type, track, '2026-03-01');
        expect(plan, `${type} ${track}`).not.toBeNull();
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'TN');
          }).not.toThrow();
          expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
            ['check_eligibility', null],
            ['choose_ballot_line', null],
            ['collect_signatures', 'closes_on'],
            ['prepare_declaration', 'closes_on'],
            ['pay_filing_fee', 'closes_on'],
            ['file_paperwork', 'closes_on'],
            ['confirm_on_ballot', null],
          ]);
          const signatures = plan.steps.find((s) => s.id === 'collect_signatures');
          expect(signatures?.note?.quote).toContain('must be filed before 12:00 Noon');
        }
      }
      expect(rules.runPlan(type, 'write_in', '2026-03-01')).toBeNull();
      expect(rules.runPlan(type, null, '2026-03-01')).toBeNull();
    }
    expect(rules.runPlan('county-executive', 'party_primary', '2026-03-01')).toBeNull();
    expect(GOVERNOR.officeTypeId).toBe('governor');
  });
});
