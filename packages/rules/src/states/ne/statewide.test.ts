// Nebraska's statewide family part, run alone on the state's holidays (D-951). Every expected date is
// worked by hand from the cited sections and the official calendars, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { NE_STATEWIDE_FIXTURES } from '../../__fixtures__/ne/statewide/index.ts';
import {
  COMMISSIONER_DISTRICT_1,
  COMMISSIONER_DISTRICT_2,
  GOVERNOR,
  MEMBER_EVEN_DISTRICT,
  MEMBER_ODD_DISTRICT,
} from '../../__fixtures__/ne/statewide/offices.ts';
import { evaluateFee } from '../../evaluate.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { neHolidays } from './holidays.ts';
import {
  NE_FEDERAL,
  NE_NO_FILING,
  NE_RUNNING_MATE,
  NE_STATEWIDE_RUN_PLAN_TYPES,
  neStatewidePart,
} from './statewide.ts';

const rules = partRulesForTest('NE', neStatewidePart, neHolidays);

/**
 * One declaration per (track set, track) the fixtures exercise. Each is a published roll under
 * Neb. Rev. Stat. 32-206(3): February 15, 2026 was a Sunday and February 16 President's Day; March
 * 1, 2026 a Sunday; April 29, 2022, the second Friday before the primary, Arbor Day; September 1,
 * 2024 a Sunday and September 2 Labor Day.
 */
const declaredRules: readonly RuleDeclaration[] = [
  ...(['ne_partisan', 'ne_nonpartisan'] as const).flatMap((trackSet) => {
    const who = trackSet === 'ne_partisan' ? 'governor' : 'legislature';
    const others = trackSet === 'ne_partisan' ? 'party_primary' : 'nonpartisan';
    const generalWho = trackSet === 'ne_partisan' ? 'commissioner' : 'legislature';
    return [
      {
        id: `ne.${trackSet}.incumbent`,
        trackSet,
        track: 'incumbent',
        rolled: {
          caseId: `ne-2026-primary-${who}-incumbent`,
          field: 'closesOn',
          unrolled: '2026-02-15',
          direction: 'next_business_day',
        },
      },
      {
        id: `ne.${trackSet}.${others}`,
        trackSet,
        track: others,
        rolled: {
          caseId: `ne-2026-primary-${who}-others`,
          field: 'closesOn',
          unrolled: '2026-03-01',
          direction: 'next_business_day',
        },
      },
      {
        id: `ne.${trackSet}.write_in`,
        trackSet,
        track: 'write_in',
        rolled: {
          caseId: `ne-2022-primary-${who}-write-in`,
          field: 'closesOn',
          unrolled: '2022-04-29',
          direction: 'next_business_day',
        },
      },
      {
        id: `ne.${trackSet}.independent`,
        trackSet,
        track: 'independent',
        rolled: {
          caseId: `ne-2024-general-${generalWho}-petition`,
          field: 'closesOn',
          unrolled: '2024-09-01',
          direction: 'next_business_day',
        },
      },
    ] satisfies RuleDeclaration[];
  }),
];

runStateRulesSuite({
  state: 'NE',
  rules,
  fixtures: NE_STATEWIDE_FIXTURES,
  declaredRules,
  officialHosts: ['sos.nebraska.gov', 'nebraskalegislature.gov'],
  partisanOfficeTypes: [
    'governor',
    'secretary-of-state',
    'attorney-general',
    'state-treasurer',
    'statewide-executive-other',
    'utility-commission',
  ],
  partyPrimaryExempt: false,
});

function office(
  partial: Partial<OfficeRef> &
    Pick<OfficeRef, 'templateKey' | 'officeTypeId' | 'schedule' | 'trackSet'>,
): OfficeRef {
  return {
    state: 'NE',
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: null,
    staggerGroup: null,
    termYears: null,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...partial,
  };
}

const governor = office({ ...GOVERNOR, partisan: true, termYears: 4 });
const evenMember = office({ ...MEMBER_EVEN_DISTRICT, partisan: false, termYears: 4 });
const oddMember = office({ ...MEMBER_ODD_DISTRICT, partisan: false, termYears: 4 });

const primary2026 = (party: string | null): ContestRef => ({
  date: '2026-05-12',
  kind: 'primary',
  party,
});

function dates(of: OfficeRef, year: number): string[] {
  return rules.contests({ office: of, year }).map((c) => `${c.date} ${c.kind} ${String(c.party)}`);
}

function closing(of: OfficeRef, contest: ContestRef): [TrackKind, string | null, string][] {
  return rules
    .filingTracks({ office: of, contest })
    .map((t) => [t.track, t.opensOn?.value ?? null, t.closesOn.value]);
}

describe('NE statewide part', () => {
  it('incumbents and others have separate deadlines', async () => {
    await eachZone(() => {
      expect(closing(governor, primary2026('republican'))).toEqual([
        ['incumbent', '2026-01-05', '2026-02-17'],
        ['party_primary', '2026-01-05', '2026-03-02'],
        ['write_in', '2026-01-05', '2026-05-01'],
      ]);
      const [incumbent, others] = rules.filingTracks({
        office: governor,
        contest: primary2026('republican'),
      });
      expect(incumbent?.closesOn.citation.citation).toBe('Neb. Rev. Stat. 32-606(1)');
      expect(others?.closesOn.citation.citation).toBe('Neb. Rev. Stat. 32-606(1)');
    });
  });

  it('the 2026 deadlines rolled', async () => {
    await eachZone(() => {
      const [incumbent, others] = rules.filingTracks({
        office: governor,
        contest: primary2026('republican'),
      });
      expect(incumbent?.closesOn.citation.quote).toContain('between January 5 and February 15');
      expect(others?.closesOn.citation.quote).toContain('between January 5 and March 1');
      // 15 February 2026 is a Sunday and 16 February President's Day; 1 March 2026 is a Sunday.
      const holidays = neHolidays(2026).holidays.map((h) => h.date);
      expect(holidays).toContain('2026-02-16');
      expect(incumbent?.closesOn.value).toBe('2026-02-17');
      expect(others?.closesOn.value).toBe('2026-03-02');
      expect(incumbent?.closesTime?.value).toBe('17:00');
      expect(incumbent?.closesTime?.citation.citation).toBe('Neb. Rev. Stat. 32-206(3)');
      // The declination of 32-622(1) moves with the March 1 deadline.
      expect(incumbent?.withdrawalDeadline?.value).toBe('2026-03-02');
    });
  });

  it('no roll in 2024', async () => {
    await eachZone(() => {
      const contest: ContestRef = { date: '2024-05-14', kind: 'primary', party: 'democratic' };
      expect(
        closing(
          office({ ...COMMISSIONER_DISTRICT_1, partisan: true, termYears: 6 }),
          contest,
        ).slice(0, 2),
      ).toEqual([
        ['incumbent', '2024-01-05', '2024-02-15'],
        ['party_primary', '2024-01-05', '2024-03-01'],
      ]);
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const fixture of NE_STATEWIDE_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const tracks = rules.filingTracks({
            office: office(fixtureCase.office),
            contest: fixtureCase.contest,
          });
          const kinds = tracks.map((t) => t.track);
          expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
        }
      }
    });
  });

  it('the legislature is nonpartisan', async () => {
    await eachZone(() => {
      expect(dates(evenMember, 2026)).toEqual([
        '2026-05-12 primary null',
        '2026-11-03 general null',
      ]);
      const kinds = rules
        .filingTracks({ office: evenMember, contest: primary2026(null) })
        .map((t) => t.track);
      expect(kinds).toEqual(['incumbent', 'nonpartisan', 'write_in']);
      expect(kinds).not.toContain('party_primary');
    });
  });

  it('legislative groups alternate', async () => {
    await eachZone(() => {
      // 32-508: even-numbered districts in 1994 and each four years, odd-numbered in 1996.
      const years = (of: OfficeRef) =>
        [2024, 2025, 2026, 2027, 2028, 2029, 2030].filter((y) => dates(of, y).length > 0);
      expect(years(evenMember)).toEqual([2026, 2030]);
      expect(years(oddMember)).toEqual([2024, 2028]);
    });
  });

  it('the executive officers and the commissioners are elected in their years', async () => {
    await eachZone(() => {
      // 32-506 and 32-507: 1994 and each four years; four parties' primaries (the 2026 list).
      expect(dates(governor, 2026)).toEqual([
        '2026-05-12 primary republican',
        '2026-05-12 primary democratic',
        '2026-05-12 primary libertarian',
        '2026-05-12 primary legal_marijuana_now',
        '2026-11-03 general null',
      ]);
      expect(dates(governor, 2028)).toEqual([]);
      // 2030: the second Monday of May is 13 May, the general 5 November.
      expect(dates(governor, 2030).at(-1)).toBe('2030-11-05 general null');
      expect(dates(governor, 2030)[0]).toBe('2030-05-14 primary republican');
      // 32-509(2): district two in 1996 and each six years (2026, 2032); district one in 1994 (2030).
      const second = office({ ...COMMISSIONER_DISTRICT_2, partisan: true, termYears: 6 });
      const first = office({ ...COMMISSIONER_DISTRICT_1, partisan: true, termYears: 6 });
      const years = (of: OfficeRef) =>
        [2026, 2028, 2030, 2032].filter((y) => dates(of, y).length > 0);
      expect(years(second)).toEqual([2026, 2032]);
      expect(years(first)).toEqual([2030]);
      // No list of the parties of an earlier primary was read.
      expect(() => dates(governor, 2022)).toThrow(RangeError);
    });
  });

  it('the running mate files nothing', async () => {
    await eachZone(() => {
      const lieutenant = office({
        templateKey: 'lieutenant-governor',
        officeTypeId: 'statewide-executive-other',
        schedule: NE_RUNNING_MATE,
        trackSet: NE_NO_FILING,
      });
      expect(dates(lieutenant, 2026)).toEqual(['2026-11-03 general null']);
      expect(
        rules.filingTracks({
          office: lieutenant,
          contest: { date: '2026-11-03', kind: 'general', party: null },
        }),
      ).toEqual([]);
    });
  });

  it('the filing fee is a share of salary', async () => {
    await eachZone(() => {
      // A member of the Legislature at $12,000 a year: one percent is $120.00.
      const paid = office({ ...evenMember, payAnnualCents: 1_200_000 });
      const [incumbent] = rules.filingTracks({ office: paid, contest: primary2026(null) });
      expect(incumbent?.fee?.value).toEqual({ kind: 'percent_of_annual_pay', percent: 1 });
      expect(incumbent?.fee?.citation.citation).toBe('Neb. Rev. Stat. 32-608(2)(a)');
      if (incumbent?.fee !== null && incumbent?.fee !== undefined) {
        expect(evaluateFee(incumbent.fee.value, paid)).toBe(12_000);
      }
    });
  });

  it('a statewide petition needs four thousand signatures', async () => {
    await eachZone(() => {
      const general = { date: '2026-11-03', kind: 'general', party: null } as const;
      const [petition] = rules.filingTracks({ office: governor, contest: general });
      expect(petition?.track).toBe('independent');
      expect(petition?.signatures?.value).toEqual({ kind: 'fixed', count: 4000 });
      // 2026 (Laws 2025, LB521): partisan petitions by August 1, a Saturday; nonpartisan September 1.
      expect(petition?.petitionDue?.value).toBe('2026-08-03');
      const [memberPetition] = rules.filingTracks({ office: evenMember, contest: general });
      expect(memberPetition?.closesOn.value).toBe('2026-09-01');
      expect(memberPetition?.signatures).toBeNull();
    });
  });

  it('results are final with the state canvass', async () => {
    await eachZone(() => {
      // The fourth Monday after 12 May 2026 is 8 June; after 3 November, 30 November.
      const certify = (of: OfficeRef, contest: ContestRef) =>
        rules.certificationDate({ office: of, contest })?.value ?? null;
      expect(certify(evenMember, primary2026(null))).toBe('2026-06-08');
      expect(certify(evenMember, { date: '2026-11-03', kind: 'general', party: null })).toBe(
        '2026-11-30',
      );
      expect(certify(governor, primary2026('republican'))).toBe('2026-06-08');
      // 32-1039: the Legislature canvasses the executive officers' general election votes.
      expect(certify(governor, { date: '2026-11-03', kind: 'general', party: null })).toBeNull();
      const senator = office({
        templateKey: 'us-senate',
        officeTypeId: 'us-senate',
        schedule: NE_FEDERAL,
        trackSet: 'ne_partisan',
      });
      expect(certify(senator, { date: '2026-11-03', kind: 'general', party: null })).toBe(
        '2026-11-30',
      );
    });
  });

  it('holidays carry citations', async () => {
    await eachZone(() => {
      const calendar = neHolidays(2026);
      for (const holiday of calendar.holidays) {
        expect(holiday.citation.citation).toBe('Neb. Rev. Stat. 25-2221');
        expect(holiday.citation.quote.length).toBeGreaterThan(0);
      }
      expect(calendar.holidays.map((h) => h.date)).toEqual([
        '2026-01-01',
        '2026-01-19',
        '2026-02-16',
        '2026-04-24',
        '2026-05-25',
        '2026-06-19',
        '2026-07-03',
        '2026-09-07',
        '2026-10-12',
        '2026-11-11',
        '2026-11-26',
        '2026-11-27',
        '2026-12-25',
      ]);
    });
  });

  it('ids carry the family prefix', () => {
    for (const id of [...neStatewidePart.schedules, ...neStatewidePart.trackSets]) {
      expect(id).toMatch(/^ne_[a-z0-9_]+$/);
      // No id of another family's prefix (D-950).
      expect(id).not.toMatch(/^ne_(county|muni|school|district|court|party)_/);
    }
  });

  it('run plans pass the shared check', () => {
    const tracks: (TrackKind | null)[] = [
      'incumbent',
      'party_primary',
      'nonpartisan',
      'independent',
      'write_in',
      null,
    ];
    for (const officeTypeId of NE_STATEWIDE_RUN_PLAN_TYPES) {
      for (const track of tracks) {
        const plan = rules.runPlan(officeTypeId, track, '2026-03-01');
        expect(plan, `${officeTypeId} ${String(track)}`).not.toBeNull();
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'NE');
          }).not.toThrow();
          expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
            ['check_eligibility', null],
            ['choose_ballot_line', null],
            ['collect_signatures', 'petition_due'],
            ['prepare_declaration', 'closes_on'],
            ['register_committee', null],
            ['pay_filing_fee', 'closes_on'],
            ['file_paperwork', 'closes_on'],
            ['confirm_on_ballot', null],
          ]);
        }
      }
    }
    // An office type of another family gets no plan from this part.
    expect(rules.runPlan('county-clerk', 'incumbent', '2026-03-01')).toBeNull();
    expect(rules.runPlan('governor', 'incumbent', '2021-12-31')).toBeNull();
  });

  it('no computed 2028 date in a fixture', () => {
    expect(JSON.stringify(NE_STATEWIDE_FIXTURES)).not.toMatch(/2027-12-|2028-0[1-3]-/);
  });
});
