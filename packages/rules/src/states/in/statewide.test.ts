// Indiana's statewide family part, run alone on the state's holidays (D-951). Every expected date is
// worked by hand from the cited texts and the Election Division's calendars, never read from the
// module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { IN_STATEWIDE_FIXTURES } from '../../__fixtures__/in/statewide/index.ts';
import {
  ATTORNEY_GENERAL,
  GOVERNOR,
  LIEUTENANT_GOVERNOR,
  REPRESENTATIVE,
  SECRETARY_OF_STATE,
  SENATOR_2022_DISTRICT,
  SENATOR_2024_DISTRICT,
  STATE_COMPTROLLER,
  TREASURER_OF_STATE,
  US_SENATOR,
} from '../../__fixtures__/in/statewide/offices.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { inHolidays } from './holidays.ts';
import {
  IN_CONVENTION_RUN_PLAN_TYPES,
  IN_STATEWIDE_RUN_PLAN_TYPES,
  inStatewidePart,
} from './statewide.ts';

const rules = partRulesForTest('IN', inStatewidePart, inHolidays);

/**
 * One declaration per (track set, track) the fixtures exercise. The declaration window is the 118th
 * to the 88th day before the primary, the first Tuesday after the first Monday in May (May 2 to 8):
 * it opens on a Wednesday from January 4 to 10 (January 5 to 11 in a leap year) and closes on a
 * Friday from February 3 to 9 (February 4 to 10). No Indiana holiday can fall there: New Year's Day is observed no
 * later than Monday January 2, Martin Luther King Jr. Day is the third Monday of January, and
 * Lincoln's and Washington's Birthdays are observed in November and December in every published
 * designation. The independent petition's June 30 rolled in 2024 (a Sunday), the write-in's July 3
 * in 2026 (the observed Independence Day).
 */
const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'in.in_partisan.party_primary',
    trackSet: 'in_partisan',
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'IC 3-8-2-4: 118 days (16 weeks and 6 days) and 88 days (12 weeks and 4 days) before a Tuesday from May 2 to 8 give a Wednesday from January 4 to 11 and a Friday from February 3 to 10, days no Indiana holiday takes',
    },
  },
  {
    id: 'in.in_partisan.independent',
    trackSet: 'in_partisan',
    track: 'independent',
    rolled: {
      caseId: 'in-2024-general-governor-independent-county',
      field: 'petitionDue',
      unrolled: '2024-06-30',
      direction: 'next_business_day',
    },
  },
  {
    id: 'in.in_partisan.write_in',
    trackSet: 'in_partisan',
    track: 'write_in',
    rolled: {
      caseId: 'in-2026-general-senate-write-in',
      field: 'closesOn',
      unrolled: '2026-07-03',
      direction: 'next_business_day',
    },
  },
  {
    id: 'in.in_convention_office.independent',
    trackSet: 'in_convention_office',
    track: 'independent',
    rolled: {
      caseId: 'in-2024-general-attorney-general-independent-county',
      field: 'petitionDue',
      unrolled: '2024-06-30',
      direction: 'next_business_day',
    },
  },
  {
    id: 'in.in_convention_office.write_in',
    trackSet: 'in_convention_office',
    track: 'write_in',
    rolled: {
      caseId: 'in-2026-general-secretary-of-state-write-in',
      field: 'closesOn',
      unrolled: '2026-07-03',
      direction: 'next_business_day',
    },
  },
];

runStateRulesSuite({
  state: 'IN',
  rules,
  fixtures: IN_STATEWIDE_FIXTURES,
  declaredRules,
  officialHosts: ['in.gov', 'iga.in.gov', 'www.scstatehouse.gov'],
  // The convention offices (the Lieutenant Governor, the Attorney General, the Secretary of State,
  // the State Comptroller, the Treasurer of State) are left out: every one of them is nominated by
  // a state convention, so none has a party-primary case (PIPE-rules-fixtures rule 2).
  partisanOfficeTypes: ['governor', 'state-senate', 'state-house'],
  partyPrimaryExempt: false,
});

function office(
  partial: Partial<OfficeRef> &
    Pick<OfficeRef, 'templateKey' | 'officeTypeId' | 'schedule' | 'trackSet'>,
): OfficeRef {
  return {
    state: 'IN',
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: true,
    staggerGroup: null,
    termYears: null,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...partial,
  };
}

function dates(of: OfficeRef, year: number): string[] {
  return rules.contests({ office: of, year }).map((c) => `${c.date} ${c.kind} ${String(c.party)}`);
}

function tracks(of: OfficeRef, contest: ContestRef): [TrackKind, string | null, string][] {
  return rules
    .filingTracks({ office: of, contest })
    .map((t) => [t.track, t.opensOn?.value ?? null, t.closesOn.value]);
}

const PRIMARY_2026: ContestRef = { date: '2026-05-05', kind: 'primary', party: 'republican' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
const GENERAL_2024: ContestRef = { date: '2024-11-05', kind: 'general', party: null };

describe('IN statewide part', () => {
  it('the 2026 declaration window closes at the stated hour', async () => {
    await eachZone(() => {
      const [declaration] = rules.filingTracks({
        office: office(SENATOR_2022_DISTRICT),
        contest: PRIMARY_2026,
      });
      // The 2026 calendar: first day Wednesday, January 7; deadline noon Friday, February 6.
      expect(declaration?.track).toBe('party_primary');
      expect(declaration?.opensOn?.value).toBe('2026-01-07');
      expect(declaration?.closesOn.value).toBe('2026-02-06');
      expect(declaration?.closesTime?.value).toBe('12:00');
      expect(declaration?.closesTime?.citation.quote).toContain(
        'noon (prevailing local time), eighty-eight (88) days before the primary election',
      );
      expect(declaration?.whereToFile?.value).toBe('the Indiana Election Division');
      expect(declaration?.fee?.value).toEqual({ kind: 'none' });
    });
  });

  it('a convention office has no primary', async () => {
    await eachZone(() => {
      for (const officer of [SECRETARY_OF_STATE, STATE_COMPTROLLER, TREASURER_OF_STATE]) {
        expect(dates(office(officer), 2026), officer.templateKey).toEqual([
          '2026-11-03 general null',
        ]);
        expect(
          rules.filingTracks({ office: office(officer), contest: PRIMARY_2026 }),
          officer.templateKey,
        ).toEqual([]);
        expect(
          tracks(office(officer), GENERAL_2026).map(([kind]) => kind),
          officer.templateKey,
        ).toEqual(['independent', 'write_in']);
      }
      expect(dates(office(ATTORNEY_GENERAL), 2024)).toEqual(['2024-11-05 general null']);
      expect(dates(office(LIEUTENANT_GOVERNOR), 2026)).toEqual([]);
      for (const type of IN_CONVENTION_RUN_PLAN_TYPES) {
        expect(rules.runPlan(type, 'party_primary', '2026-03-01'), type).toBeNull();
        const plan = rules.runPlan(type, null, '2026-03-01');
        expect(plan, type).not.toBeNull();
        if (plan === null) {
          continue;
        }
        expect(() => {
          assertRunPlanTemplate(plan, 'IN');
        }).not.toThrow();
        expect(plan.steps.map((s) => s.id)).toEqual([
          'check_eligibility',
          'choose_ballot_line',
          'collect_signatures',
          'prepare_declaration',
          'register_committee',
          'pay_filing_fee',
          'file_paperwork',
          'confirm_on_ballot',
        ]);
        const ballotLine = plan.steps.find((s) => s.id === 'choose_ballot_line');
        expect(ballotLine?.note?.ruleCitation).toBe('IC 3-8-4-2');
        expect(ballotLine?.note?.quote).toContain(
          'will be nominated at their respective state conventions',
        );
        // The party's convention officers, not the candidate, file the certificate of nomination.
        expect(ballotLine?.note?.quote).toContain(
          'shall file with the Secretary of State a certificate of nomination',
        );
      }
      expect(
        rules.runPlan('attorney-general', null, '2026-03-01')?.steps[1]?.note?.quote,
      ).toContain('Candidates for the office of attorney general');
    });
  });

  it('a Central county keeps local dates', async () => {
    await eachZone(() => {
      // Lake County (18089) is in the Central zone; the dates are the same local dates.
      const eastern = office(SENATOR_2022_DISTRICT);
      const central = office({ ...SENATOR_2022_DISTRICT, countyGeoid: '18089' });
      expect(tracks(central, PRIMARY_2026)).toEqual(tracks(eastern, PRIMARY_2026));
      expect(tracks(central, GENERAL_2026)).toEqual([
        ['independent', null, '2026-07-15'],
        ['write_in', '2026-01-07', '2026-07-06'],
      ]);
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const fixture of IN_STATEWIDE_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const kinds = rules
            .filingTracks({ office: office(fixtureCase.office), contest: fixtureCase.contest })
            .map((t) => t.track);
          expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
        }
      }
    });
  });

  it('elections follow the schedules', async () => {
    await eachZone(() => {
      const partisan = (date: string, general: string) => [
        `${date} primary democratic`,
        `${date} primary republican`,
        `${general} general null`,
      ];
      // The Governor: 2024 and each four years; 2028's primary is May 2, its general November 7.
      expect(dates(office(GOVERNOR), 2024)).toEqual(partisan('2024-05-07', '2024-11-05'));
      expect(dates(office(GOVERNOR), 2026)).toEqual([]);
      expect(dates(office(GOVERNOR), 2028)).toEqual(partisan('2028-05-02', '2028-11-07'));
      // The Senate's groups: the 2022 districts in 2026, the 2024 districts in 2028.
      expect(dates(office(SENATOR_2022_DISTRICT), 2026)).toEqual(
        partisan('2026-05-05', '2026-11-03'),
      );
      expect(dates(office(SENATOR_2022_DISTRICT), 2028)).toEqual([]);
      expect(dates(office(SENATOR_2024_DISTRICT), 2026)).toEqual([]);
      expect(dates(office(SENATOR_2024_DISTRICT), 2028)).toEqual(
        partisan('2028-05-02', '2028-11-07'),
      );
      // The House and the members of Congress: every even year; nothing in an odd year.
      expect(dates(office(REPRESENTATIVE), 2026)).toEqual(partisan('2026-05-05', '2026-11-03'));
      expect(dates(office(US_SENATOR), 2027)).toEqual([]);
      // The convention officers: the Secretary in 2026 and 2030; the Lieutenant Governor in 2028.
      expect(dates(office(SECRETARY_OF_STATE), 2030)).toEqual(['2030-11-05 general null']);
      expect(dates(office(LIEUTENANT_GOVERNOR), 2028)).toEqual(['2028-11-07 general null']);
      expect(() => dates(office(GOVERNOR), 2021)).toThrow(RangeError);
    });
  });

  it('a statewide petition counts the Secretary of State vote', async () => {
    await eachZone(() => {
      const [independent] = rules.filingTracks({
        office: office(SECRETARY_OF_STATE),
        contest: GENERAL_2026,
      });
      // 2% of the 2022 vote for Secretary of State: 36,943 (the 2026 guide).
      expect(independent?.signatures?.value).toEqual({ kind: 'fixed', count: 36943 });
      expect(independent?.signatures?.citation.citation).toBe('IC 3-8-6-3');
      expect(independent?.petitionOpens?.value).toBe('2026-01-07');
      expect(independent?.petitionOpens?.citation.citation).toBe('IC 3-8-6-10');
      expect(independent?.withdrawalDeadline?.value).toBe('2026-07-15');
      expect(independent?.withdrawalDeadline?.citation.citation).toBe('IC 3-8-6-13.5');
      const [, writeIn2026] = rules.filingTracks({
        office: office(SECRETARY_OF_STATE),
        contest: GENERAL_2026,
      });
      expect(writeIn2026?.withdrawalDeadline?.value).toBe('2026-07-15');
      expect(writeIn2026?.withdrawalDeadline?.citation.citation).toBe('IC 3-8-2-2.7(a)');
      const [repPrimary] = rules.filingTracks({
        office: office(REPRESENTATIVE),
        contest: PRIMARY_2026,
      });
      expect(repPrimary?.signatures?.value).toEqual({ kind: 'none' });
      expect(repPrimary?.withdrawalDeadline?.value).toBe('2026-02-13');
      expect(repPrimary?.withdrawalDeadline?.citation.citation).toBe('IC 3-8-2-20');
      const [governor2022] = rules.filingTracks({
        office: office(US_SENATOR),
        contest: { date: '2022-11-08', kind: 'general', party: null },
      });
      expect(governor2022?.signatures?.value).toEqual({ kind: 'fixed', count: 44935 });
      // A district's count is counted on its own precincts; after 2027 the base is not published.
      const [senate] = rules.filingTracks({
        office: office(SENATOR_2022_DISTRICT),
        contest: GENERAL_2026,
      });
      expect(senate?.signatures).toBeNull();
      const [later] = rules.filingTracks({
        office: office(GOVERNOR),
        contest: { date: '2028-11-07', kind: 'general', party: null },
      });
      expect(later?.signatures).toBeNull();
      // The Governor's and the Senator's primary petition: 4,500 signatures.
      const [primary] = rules.filingTracks({
        office: office(GOVERNOR),
        contest: { date: '2024-05-07', kind: 'primary', party: 'democratic' },
      });
      expect(primary?.signatures?.value).toEqual({ kind: 'fixed', count: 4500 });
      expect(primary?.petitionDue?.value).toBe('2024-02-06');
      // A year no calendar has published gives no petition days.
      const [primary2028] = rules.filingTracks({
        office: office(GOVERNOR),
        contest: { date: '2028-05-02', kind: 'primary', party: 'democratic' },
      });
      expect(primary2028?.petitionDue).toBeNull();
      expect(primary2028?.closesOn.value).toBe('2028-02-04');
    });
  });

  it('the 2024 independent deadline rolled off a Sunday', async () => {
    await eachZone(() => {
      const [independent] = rules.filingTracks({ office: office(GOVERNOR), contest: GENERAL_2024 });
      expect(independent?.petitionDue?.value).toBe('2024-07-01');
      expect(independent?.closesOn.value).toBe('2024-07-15');
      expect(independent?.whereToFile?.value).toBe('the Indiana Election Division');
    });
  });

  it('results have no fixed certification day', async () => {
    await eachZone(() => {
      expect(
        rules.certificationDate({ office: office(GOVERNOR), contest: GENERAL_2024 }),
      ).not.toBeNull();
    });
  });

  it('holidays carry citations', async () => {
    await eachZone(() => {
      const calendar = inHolidays(2026);
      for (const holiday of calendar.holidays) {
        expect(holiday.citation.citation).toBe('IC 1-1-9');
        expect(holiday.citation.quote.length).toBeGreaterThan(0);
        expect(new URL(holiday.citation.sourceUrl).hostname).toBe('www.in.gov');
      }
      // The 2026 calendar and the Governor's 2026 memorandum.
      expect(calendar.holidays.map((h) => h.date)).toEqual([
        '2026-01-01',
        '2026-01-19',
        '2026-04-03',
        '2026-05-05',
        '2026-05-25',
        '2026-07-03',
        '2026-09-07',
        '2026-10-12',
        '2026-11-03',
        '2026-11-11',
        '2026-11-26',
        '2026-11-27',
        '2026-12-24',
        '2026-12-25',
      ]);
      // A year no publication covers: computed, without Washington's Birthday. In 2028 July 4 is
      // a Tuesday, Christmas a Monday, Veterans Day a Saturday (observed Friday, November 10).
      const later = inHolidays(2028).holidays.map((h) => `${h.date} ${h.name}`);
      expect(later).toContain('2028-11-10 Veterans Day');
      expect(later).toContain('2028-11-24 Lincoln’s Birthday');
      expect(later.some((h) => h.includes('Washington'))).toBe(false);
      expect(() => inHolidays(2020)).toThrow(RangeError);
    });
  });

  it('ids carry the family prefix', () => {
    for (const id of [...inStatewidePart.schedules, ...inStatewidePart.trackSets]) {
      expect(id).toMatch(/^in_[a-z0-9_]+$/);
      expect(id).not.toMatch(/^in_(county|muni|school|district|court|party)_/);
    }
  });

  it('run plans pass the shared check', () => {
    const kinds: (TrackKind | null)[] = ['party_primary', 'independent', 'write_in', null];
    for (const officeTypeId of IN_STATEWIDE_RUN_PLAN_TYPES) {
      for (const track of kinds) {
        const plan = rules.runPlan(officeTypeId, track, '2026-03-01');
        const convention = IN_CONVENTION_RUN_PLAN_TYPES.includes(officeTypeId);
        if (convention && track === 'party_primary') {
          expect(plan, `${officeTypeId} ${track}`).toBeNull();
          continue;
        }
        expect(plan, `${officeTypeId} ${String(track)}`).not.toBeNull();
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'IN');
          }).not.toThrow();
        }
      }
    }
    expect(rules.runPlan('county-clerk', 'party_primary', '2026-03-01')).toBeNull();
    expect(rules.runPlan('governor', 'party_primary', '2021-12-31')).toBeNull();
  });

  it('run plan for a party-primary filer and for an independent filer', () => {
    for (const track of ['party_primary', 'independent'] as const) {
      const plan = rules.runPlan('state-senate', track, '2026-03-01');
      expect(plan).not.toBeNull();
      if (plan === null) {
        continue;
      }
      assertRunPlanTemplate(plan, 'IN');
      expect(plan.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
        ['check_eligibility', 'always', null, []],
        ['choose_ballot_line', 'partisan', null, []],
        ['collect_signatures', 'signatures', 'petition_due', ['petition']],
        ['prepare_declaration', 'always', 'closes_on', ['declaration']],
        ['register_committee', 'always', null, ['finance_registration']],
        ['pay_filing_fee', 'fee', 'closes_on', []],
        ['file_paperwork', 'always', 'closes_on', []],
        ['confirm_on_ballot', 'always', null, []],
      ]);
      expect(plan.steps.find((s) => s.id === 'register_committee')?.note?.ruleCitation).toBe(
        'IC 3-9-1-5',
      );
    }
  });

  it('no computed date in a fixture', () => {
    // data/wave-dates.yaml: IN's first 2028 window opens 2028-01-05, computed from statute.
    const text = JSON.stringify(IN_STATEWIDE_FIXTURES);
    expect(text).not.toContain('2028-01-05');
    expect(text).not.toMatch(/2027-12-|2028-0[1-3]-/);
  });
});
