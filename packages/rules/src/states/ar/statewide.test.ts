// Arkansas's statewide family part, run alone with the state's holidays. Every expected date is
// worked by hand from the handbooks the fixtures quote and the rules the part cites, never read
// from the module's output.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { AR_STATEWIDE_FIXTURES } from '../../__fixtures__/ar/statewide/index.ts';
import {
  GOVERNOR,
  LAND_COMMISSIONER,
  REPRESENTATIVE,
  SENATOR_A,
  SENATOR_B,
  US_REPRESENTATIVE,
} from '../../__fixtures__/ar/statewide/offices.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { arHolidays } from './holidays.ts';
import {
  AR_PARTY,
  AR_PENSION_BOARD,
  AR_PENSION_TRUSTEE,
  AR_PREFERENTIAL_PRIMARY,
  AR_SENATE,
  arStatewidePart,
} from './statewide.ts';

const rules = partRulesForTest('AR', arStatewidePart, arHolidays);

/**
 * The party filing period of the 2026 preferential primary opens on Monday 3 November 2025; its
 * eighth day is Tuesday 11 November, Veterans Day, and the 2026 handbook closes it on Wednesday
 * 12 November (Ark. Code § 7-1-108). The independent's notice closes with the period.
 */
const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ar.ar_party.party_primary',
    trackSet: AR_PARTY,
    track: 'party_primary',
    rolled: {
      caseId: 'ar-2026-state-house-primary',
      field: 'closesOn',
      unrolled: '2025-11-11',
      direction: 'next_business_day',
    },
  },
  {
    id: 'ar.ar_party.independent',
    trackSet: AR_PARTY,
    track: 'independent',
    rolled: {
      caseId: 'ar-2026-state-house-independent',
      field: 'closesOn',
      unrolled: '2025-11-11',
      direction: 'next_business_day',
    },
  },
];

runStateRulesSuite({
  state: 'AR',
  rules,
  fixtures: AR_STATEWIDE_FIXTURES,
  declaredRules,
  officialHosts: ['sos.arkansas.gov', 'sbec.arkansas.gov'],
  partisanOfficeTypes: [
    'governor',
    'statewide-executive-other',
    'attorney-general',
    'secretary-of-state',
    'state-treasurer',
    'oil-gas-land-commission',
    'state-senate',
    'state-house',
    'us-house',
    'us-senate',
  ],
  partyPrimaryExempt: false,
});

function office(partial: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'AR',
    templateKey: 'x',
    officeTypeId: 'x',
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: true,
    schedule: AR_PREFERENTIAL_PRIMARY,
    trackSet: AR_PARTY,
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

describe('AR statewide part', () => {
  it('the party filing period', async () => {
    await eachZone(() => {
      const primary: ContestRef = { date: '2026-03-03', kind: 'primary', party: 'republican' };
      const [party, ...rest] = rules.filingTracks({ office: HOUSE, contest: primary });
      expect(rest).toEqual([]);
      expect([
        party?.track,
        party?.opensOn?.value,
        party?.closesOn.value,
        party?.closesTime?.value,
        party?.whereToFile?.value,
      ]).toEqual(['party_primary', '2025-11-03', '2025-11-12', '12:00', 'the Secretary of State']);
      const general: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
      const [independent] = rules.filingTracks({ office: HOUSE, contest: general });
      expect([
        independent?.track,
        independent?.closesOn.value,
        independent?.petitionOpens?.value,
        independent?.petitionDue?.value,
        independent?.signatures?.value,
      ]).toEqual([
        'independent',
        '2025-11-12',
        '2026-01-31',
        '2026-05-01',
        { kind: 'percent_of_votes', percent: 3, base: 'last_governor' },
      ]);
    });
  });

  it('the party sets its own fee, while independent petitions have no fee', () => {
    for (const contest of rules.contests({ office: HOUSE, year: 2026 })) {
      for (const track of rules.filingTracks({ office: HOUSE, contest })) {
        if (track.track === 'party_primary') {
          expect(track.fee, `${contest.date} ${track.track}`).toBeNull();
        } else {
          expect(track.fee?.value, `${contest.date} ${track.track}`).toEqual({ kind: 'none' });
        }
      }
    }
  });

  it('the general primary is a runoff', async () => {
    await eachZone(() => {
      expect(dates(HOUSE, 2026)).toEqual([
        '2026-03-03 primary democratic',
        '2026-03-03 primary republican',
        '2026-03-31 primary_runoff democratic',
        '2026-03-31 primary_runoff republican',
        '2026-11-03 general null',
      ]);
      // Nothing is filed for the runoff.
      expect(
        rules.filingTracks({
          office: HOUSE,
          contest: { date: '2026-03-31', kind: 'primary_runoff', party: 'democratic' },
        }),
      ).toEqual([]);
    });
  });

  it('the texts from 2026 give the next years', async () => {
    await eachZone(() => {
      // 2028: the first Monday in March is the 6th, so the preferential primary is Tuesday 7 March
      // and the general primary four weeks later, 4 April; the general is 7 November. The filing
      // period opens on Monday 1 November 2027 and closes on its eighth day, Tuesday 9 November.
      expect(dates(HOUSE, 2028)).toEqual([
        '2028-03-07 primary democratic',
        '2028-03-07 primary republican',
        '2028-04-04 primary_runoff democratic',
        '2028-04-04 primary_runoff republican',
        '2028-11-07 general null',
      ]);
      const [party] = rules.filingTracks({
        office: HOUSE,
        contest: { date: '2028-03-07', kind: 'primary', party: 'republican' },
      });
      expect([party?.opensOn?.value, party?.closesOn.value]).toEqual(['2027-11-01', '2027-11-09']);
      // 1 May 2032 is a Saturday, so the 2032 petition is due on Monday 3 May 2032.
      const [independent] = rules.filingTracks({
        office: HOUSE,
        contest: { date: '2032-11-02', kind: 'general', party: null },
      });
      expect(independent?.petitionDue?.value).toBe('2032-05-03');
      expect(dates(HOUSE, 2027)).toEqual([]);
      expect(() => rules.contests({ office: HOUSE, year: 2021 })).toThrow(RangeError);
    });
  });

  it('constitutional officers in the governor years', () => {
    const years = (o: OfficeRef) =>
      [2022, 2024, 2026, 2028, 2030].filter((y) => dates(o, y).length > 0);
    expect(years(office(GOVERNOR))).toEqual([2022, 2026, 2030]);
    expect(years(office(LAND_COMMISSIONER))).toEqual([2022, 2026, 2030]);
    expect(years(office(US_REPRESENTATIVE))).toEqual([2022, 2024, 2026, 2028, 2030]);
  });

  it('senate groups alternate after the apportionment', () => {
    const years = (o: OfficeRef) =>
      [2022, 2024, 2026, 2028, 2030, 2032].filter((y) => dates(o, y).length > 0);
    expect(years(office(SENATOR_A))).toEqual([2022, 2026, 2030]);
    expect(years(office(SENATOR_B))).toEqual([2022, 2024, 2028, 2032]);
    expect(() =>
      rules.contests({ office: office({ ...SENATOR_A, staggerGroup: 'C' }), year: 2026 }),
    ).toThrow(RangeError);
  });

  it('pension trustees have no contest', () => {
    const trustee = office({
      templateKey: 'atrs-elected-trustees',
      officeTypeId: 'pension-board',
      schedule: AR_PENSION_BOARD,
      trackSet: AR_PENSION_TRUSTEE,
      partisan: false,
    });
    expect(rules.contests({ office: trustee, year: 2026 })).toEqual([]);
    expect(
      rules.filingTracks({
        office: trustee,
        contest: { date: '2026-11-03', kind: 'general', party: null },
      }),
    ).toEqual([]);
    expect(rules.runPlan('pension-board', 'party_primary', '2026-03-01')).toBeNull();
  });

  it('no closing hour without a source', () => {
    for (const fixture of AR_STATEWIDE_FIXTURES) {
      for (const c of fixture.cases) {
        for (const track of rules.filingTracks({ office: office(c.office), contest: c.contest })) {
          if (track.closesTime !== null) {
            expect(track.closesTime.citation.quote, c.id).toMatch(/noon/);
          }
        }
      }
    }
  });

  it('one track of each kind', () => {
    for (const fixture of AR_STATEWIDE_FIXTURES) {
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

  it('holidays carry citations', () => {
    const calendar = arHolidays(2025);
    for (const holiday of calendar.holidays) {
      expect(holiday.citation.citation).not.toBe('');
      expect(holiday.citation.quote).not.toBe('');
      expect(holiday.citation.sourceUrl).toMatch(/^https:\/\//);
    }
    // Worked by hand: the state's ten holidays of 2025 and the federal days that are not also
    // state holidays (Juneteenth on Thursday 19 June, Columbus Day on Monday 13 October).
    expect(calendar.holidays.map((h) => h.date)).toEqual([
      '2025-01-01',
      '2025-01-20',
      '2025-02-17',
      '2025-05-26',
      '2025-06-19',
      '2025-07-04',
      '2025-09-01',
      '2025-10-13',
      '2025-11-11',
      '2025-11-27',
      '2025-12-24',
      '2025-12-25',
    ]);
    // 4 July 2026 is a Saturday, kept on Friday 3 July; 1 January 2028 is a Saturday, kept on
    // Friday 31 December 2027.
    expect(arHolidays(2026).holidays.map((h) => h.date)).toContain('2026-07-03');
    expect(arHolidays(2027).holidays.map((h) => h.date)).toContain('2027-12-31');
    expect(arHolidays(2028).holidays.map((h) => h.date)).not.toContain('2028-01-01');
  });

  it('ids carry the family prefix', () => {
    // That the fragment names each id is checked by the family's expansion test.
    expect(arStatewidePart.schedules).toEqual([
      AR_PREFERENTIAL_PRIMARY,
      AR_SENATE,
      AR_PENSION_BOARD,
    ]);
    expect(arStatewidePart.trackSets).toEqual([AR_PARTY, AR_PENSION_TRUSTEE]);
    for (const id of [...arStatewidePart.schedules, ...arStatewidePart.trackSets]) {
      expect(id).toMatch(/^ar_/);
    }
  });

  it('run plans pass the shared check', () => {
    for (const type of arStatewidePart.runPlanOfficeTypes) {
      for (const track of ['party_primary', 'independent'] as const) {
        const plan = rules.runPlan(type, track, '2026-03-01');
        expect(plan, `${type} ${track}`).not.toBeNull();
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'AR');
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
        }
      }
      expect(rules.runPlan(type, 'write_in', '2026-03-01')).toBeNull();
      expect(rules.runPlan(type, null, '2026-03-01')).toBeNull();
      expect(rules.runPlan(type, 'party_primary', '2021-12-31')).toBeNull();
    }
    expect(rules.runPlan('county-commission', 'party_primary', '2026-03-01')).toBeNull();
  });
});
