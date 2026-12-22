// Nevada's statewide family part, run alone on the state's holidays (D-950). Every expected date is
// worked by hand from the cited sections and the published calendars, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { NV_STATEWIDE_FIXTURES } from '../../__fixtures__/nv/statewide/index.ts';
import {
  ASSEMBLY_MEMBER,
  ATTORNEY_GENERAL,
  GOVERNOR,
  LIEUTENANT_GOVERNOR,
  SENATOR_A,
  SENATOR_B,
  STATE_CONTROLLER,
} from '../../__fixtures__/nv/statewide/offices.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { nvHolidays } from './holidays.ts';
import { NV_STATEWIDE_RUN_PLAN_TYPES, nvPrimaryDay, nvStatewidePart } from './statewide.ts';

const rules = partRulesForTest('NV', nvStatewidePart, nvHolidays);

/**
 * NRS 293.177(1)(b) and 293.200(11): the declaration period runs from the first Monday in March
 * (March 1 to 7) to the second Friday after it (March 12 to 18). NRS 236.015 names no holiday in
 * March, so NRS 293.1275(2) never moves the close. The independent's petition of candidacy is due
 * on the third Friday in June (NRS 293.200(4)), June 15 to 21, which Juneteenth Day (June 19, a
 * legal holiday from June 8, 2023) can fall on: in 2026 Clark County's calendar moves it to Monday,
 * June 22.
 */
const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'nv.nv_partisan.party_primary',
    trackSet: 'nv_partisan',
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'NRS 293.177(1)(b): the second Friday after the first Monday in March, always March 12 to 18; NRS 236.015 names no holiday in March.',
    },
  },
  {
    id: 'nv.nv_partisan.independent',
    trackSet: 'nv_partisan',
    track: 'independent',
    rolled: {
      caseId: 'nv-2026-general-assembly-independent-petition',
      field: 'petitionDue',
      unrolled: '2026-06-19',
      direction: 'next_business_day',
    },
  },
];

const PARTISAN_TYPES = [
  'governor',
  'statewide-executive-other',
  'secretary-of-state',
  'state-treasurer',
  'attorney-general',
  'state-senate',
  'state-house',
];

describe('fixtures reproduce the published calendars', () => {
  runStateRulesSuite({
    state: 'NV',
    rules,
    fixtures: NV_STATEWIDE_FIXTURES,
    declaredRules,
    officialHosts: ['nv.gov', 'clarkcountynv.gov'],
    // Every office of this family is nominated at a major party's primary (NRS 293.175(2)) and may
    // be won by an independent candidate (NRS 293.200).
    partisanOfficeTypes: PARTISAN_TYPES,
    partyPrimaryExempt: false,
  });
});

function office(
  partial: Partial<OfficeRef> &
    Pick<OfficeRef, 'templateKey' | 'officeTypeId' | 'schedule' | 'trackSet'>,
): OfficeRef {
  return {
    state: 'NV',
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

const assembly = office(ASSEMBLY_MEMBER);
const governor = office(GOVERNOR);
const usSenate = office({
  templateKey: 'us-senate',
  officeTypeId: 'us-senate',
  schedule: 'nv_federal',
  trackSet: 'nv_partisan',
});

const primary = (date: string, party: string): ContestRef => ({ date, kind: 'primary', party });
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

function dates(of: OfficeRef, year: number): string[] {
  return rules.contests({ office: of, year }).map((c) => `${c.date} ${c.kind} ${String(c.party)}`);
}

function years(of: OfficeRef, from: number, to: number): number[] {
  const out: number[] = [];
  for (let year = from; year <= to; year++) {
    if (rules.contests({ office: of, year }).length > 0) {
      out.push(year);
    }
  }
  return out;
}

describe('NV statewide part', () => {
  it('the 2026 filing period for a partisan office', async () => {
    await eachZone(() => {
      const [track, ...rest] = rules.filingTracks({
        office: assembly,
        contest: primary('2026-06-09', 'republican'),
      });
      expect(rest).toEqual([]);
      // Clark County's 2026 dates: March 2 to 5 p.m. on March 13; withdrawal by March 24.
      expect(track?.track).toBe('party_primary');
      expect(track?.opensOn?.value).toBe('2026-03-02');
      expect(track?.closesOn.value).toBe('2026-03-13');
      expect(track?.closesTime?.value).toBe('17:00');
      expect(track?.closesOn.citation.citation).toBe('NRS 293.177(1)(b)');
      expect(track?.withdrawalDeadline?.value).toBe('2026-03-24');
      expect(track?.fee?.value).toEqual({ kind: 'fixed', cents: 10000 });
      expect(track?.signatures?.value).toEqual({ kind: 'none' });
      expect(track?.signatures?.citation.citation).toBe('NRS 293.177(1)');
      expect(track?.whereToFile?.citation.citation).toBe('NRS 293.185(2)');
      expect(track?.petitionDue).toBeNull();
    });
  });

  it('fees by office', async () => {
    await eachZone(() => {
      const contest = primary('2026-06-09', 'democratic');
      const feeOf = (of: OfficeRef) =>
        rules.filingTracks({ office: of, contest }).find((t) => t.track === 'party_primary')?.fee
          ?.value;
      // NRS 293.193(1): Governor $300, any other state office $200, State Senator $100, U.S.
      // Senator $500.
      expect(feeOf(governor)).toEqual({ kind: 'fixed', cents: 30000 });
      expect(feeOf(office(LIEUTENANT_GOVERNOR))).toEqual({ kind: 'fixed', cents: 20000 });
      expect(feeOf(office(STATE_CONTROLLER))).toEqual({ kind: 'fixed', cents: 20000 });
      expect(feeOf(office(ATTORNEY_GENERAL))).toEqual({ kind: 'fixed', cents: 20000 });
      expect(feeOf(office(SENATOR_A))).toEqual({ kind: 'fixed', cents: 10000 });
      expect(feeOf(usSenate)).toEqual({ kind: 'fixed', cents: 50000 });
      const [statewide] = rules.filingTracks({ office: governor, contest });
      expect(statewide?.whereToFile?.value).toBe('the Secretary of State');
    });
  });

  it('an independent has its own track', async () => {
    await eachZone(() => {
      // 2030: the first Monday in March is March 4, the second Friday after it March 15; the third
      // Friday in June is June 21, a business day; seven working days after March 15 is March 26.
      const [track, ...rest] = rules.filingTracks({
        office: governor,
        contest: general('2030-11-05'),
      });
      expect(rest).toEqual([]);
      expect([
        track?.track,
        track?.opensOn?.value,
        track?.closesOn.value,
        track?.closesTime?.value,
        track?.petitionOpens?.value,
        track?.petitionDue?.value,
        track?.withdrawalDeadline?.value,
      ]).toEqual([
        'independent',
        '2030-03-04',
        '2030-03-15',
        '17:00',
        '2030-03-04',
        '2030-06-21',
        '2030-03-26',
      ]);
      expect(track?.petitionDue?.citation.citation).toBe('NRS 293.200(4)');
      // NRS 293.200(1)(b)(2): 250 signatures for a statewide office, 100 for any other.
      expect(track?.signatures?.value).toEqual({ kind: 'fixed', count: 250 });
      const [district] = rules.filingTracks({ office: assembly, contest: general('2030-11-05') });
      expect(district?.signatures?.value).toEqual({ kind: 'fixed', count: 100 });
      // No independent at the primary (NRS 293.200(7)).
      expect(
        rules
          .filingTracks({ office: assembly, contest: primary('2030-06-11', 'democratic') })
          .map((t) => t.track),
      ).toEqual(['party_primary']);
    });
  });

  it('the petition moves off Juneteenth Day', async () => {
    await eachZone(() => {
      // 2026: the third Friday in June is June 19, a legal holiday (NRS 236.015 since June 8, 2023);
      // the period expires the following business day, Monday June 22 (NRS 293.1275(2)). 2020's
      // third Friday was also June 19, but the part serves no year before 2022.
      const [track] = rules.filingTracks({ office: assembly, contest: general('2026-11-03') });
      expect(track?.petitionDue?.value).toBe('2026-06-22');
      // 2037: June 19 is a Friday, the third Friday in June, so the due day moves to June 22.
      const [later] = rules.filingTracks({ office: assembly, contest: general('2037-11-03') });
      expect(later?.petitionDue?.value).toBe('2037-06-22');
    });
  });

  it('the write-in rule as cited', async () => {
    await eachZone(() => {
      // NRS 293.270(2): "no person may write in the name of an additional candidate for any office";
      // no track set of the part gives a write_in track.
      for (const fixtureCase of NV_STATEWIDE_FIXTURES.flatMap((f) => f.cases)) {
        const kinds = rules
          .filingTracks({ office: office(fixtureCase.office), contest: fixtureCase.contest })
          .map((t) => t.track);
        expect(kinds, fixtureCase.id).not.toContain('write_in');
      }
    });
  });

  it('a runoff follows its contest', async () => {
    await eachZone(() => {
      // Nevada holds no runoff: the plurality wins (NRS 293.395(3)); no contest of a runoff kind.
      for (const of of [governor, assembly, office(SENATOR_A), office(SENATOR_B), usSenate]) {
        for (let year = 2024; year <= 2027; year++) {
          const kinds = rules.contests({ office: of, year }).map((c) => c.kind);
          expect(kinds).not.toContain('primary_runoff');
          expect(kinds).not.toContain('general_runoff');
        }
      }
    });
  });

  it('a runoff takes no filing', () => {
    expect(
      rules.filingTracks({
        office: assembly,
        contest: { date: '2026-07-07', kind: 'primary_runoff', party: 'democratic' },
      }),
    ).toEqual([]);
  });

  it('elections follow the schedules', async () => {
    await eachZone(() => {
      // NRS 293.175(1): the second Tuesday in June (June 9, 2026); the general of November 3, with
      // the two major parties' primaries.
      expect(nvPrimaryDay(2026)).toBe('2026-06-09');
      expect(nvPrimaryDay(2028)).toBe('2028-06-13');
      expect(dates(assembly, 2026)).toEqual([
        '2026-06-09 primary democratic',
        '2026-06-09 primary republican',
        '2026-11-03 general null',
      ]);
      expect(dates(assembly, 2027)).toEqual([]);
      // No official page read names the 2024 primary's parties: the general alone.
      expect(dates(assembly, 2024)).toEqual(['2024-11-05 general null']);
      // The executive officers: 1866 and every fourth year (NRS 223.020 to 228.020).
      expect(years(governor, 2022, 2035)).toEqual([2022, 2026, 2030, 2034]);
      // The Senate's halves: group A in 2022 and 2026, group B in 2024 and 2028.
      expect(years(office(SENATOR_A), 2022, 2031)).toEqual([2022, 2026, 2030]);
      expect(years(office(SENATOR_B), 2022, 2031)).toEqual([2024, 2028]);
      // The Assembly and Congress every even year.
      expect(years(assembly, 2022, 2028)).toEqual([2022, 2024, 2026, 2028]);
      expect(years(usSenate, 2025, 2028)).toEqual([2026, 2028]);
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const fixtureCase of NV_STATEWIDE_FIXTURES.flatMap((f) => f.cases)) {
        const kinds = rules
          .filingTracks({ office: office(fixtureCase.office), contest: fixtureCase.contest })
          .map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    });
  });

  it('the Supreme Court canvasses the general on the fourth Tuesday of November', () => {
    // NRS 293.395(2): November 24, 2026; November 28, 2028. The primary has no fixed day.
    expect(
      rules.certificationDate({ office: governor, contest: general('2026-11-03') })?.value,
    ).toBe('2026-11-24');
    expect(
      rules.certificationDate({ office: assembly, contest: general('2028-11-07') })?.value,
    ).toBe('2028-11-28');
    expect(
      rules.certificationDate({ office: assembly, contest: primary('2026-06-09', 'democratic') }),
    ).toBeNull();
  });

  it('holidays carry citations', async () => {
    await eachZone(() => {
      const calendar = nvHolidays(2026);
      for (const holiday of calendar.holidays) {
        expect(holiday.citation.citation).toBe('NRS 236.015(1)');
        expect(holiday.citation.quote.length).toBeGreaterThan(0);
      }
      // July 4, 2026 is a Saturday: the preceding Friday (NRS 236.015(3)). Nevada Day is the last
      // Friday in October; Family Day the Friday after Thanksgiving.
      expect(calendar.holidays.map((h) => h.date)).toEqual([
        '2026-01-01',
        '2026-01-19',
        '2026-02-16',
        '2026-05-25',
        '2026-06-19',
        '2026-07-03',
        '2026-09-07',
        '2026-10-30',
        '2026-11-11',
        '2026-11-26',
        '2026-11-27',
        '2026-12-25',
      ]);
      // Juneteenth Day is a legal holiday from June 8, 2023 (Chapter 231, Statutes of Nevada 2023):
      // none in 2022; June 19, 2023 a Monday.
      expect(nvHolidays(2022).holidays.map((h) => h.date)).not.toContain('2022-06-19');
      expect(nvHolidays(2022).holidays.map((h) => h.date)).not.toContain('2022-06-20');
      expect(nvHolidays(2023).holidays.map((h) => h.date)).toContain('2023-06-19');
      // June 19, 2027 is a Saturday: Friday June 18. Christmas 2027 a Saturday: Friday December 24;
      // New Year's Day 2028 a Saturday: Friday December 31, 2027.
      const odd = nvHolidays(2027).holidays.map((h) => h.date);
      expect(odd).toContain('2027-06-18');
      expect(odd).toContain('2027-12-24');
      expect(odd).toContain('2027-12-31');
      expect(() => nvHolidays(2017)).toThrow(RangeError);
    });
  });

  it('no closing hour without a source', async () => {
    await eachZone(() => {
      // Every closing hour the part gives is the "5 p.m." of the section it cites.
      for (const fixtureCase of NV_STATEWIDE_FIXTURES.flatMap((f) => f.cases)) {
        for (const track of rules.filingTracks({
          office: office(fixtureCase.office),
          contest: fixtureCase.contest,
        })) {
          if (track.closesTime !== null) {
            expect(track.closesTime.value).toBe('17:00');
            expect(track.closesTime.citation.quote).toContain('5 p.m.');
          }
        }
      }
    });
  });

  it('run plans for a party-primary filer and an independent filer', () => {
    const expected = [
      ['check_eligibility', 'always', null, []],
      ['choose_ballot_line', 'partisan', null, []],
      ['collect_signatures', 'signatures', 'petition_due', ['petition']],
      ['prepare_declaration', 'always', 'closes_on', ['declaration']],
      ['register_committee', 'always', null, ['finance_registration']],
      ['pay_filing_fee', 'fee', 'closes_on', []],
      ['file_paperwork', 'always', 'closes_on', []],
      ['confirm_on_ballot', 'always', null, []],
    ];
    for (const track of ['party_primary', 'independent'] as const) {
      const plan = rules.runPlan('state-house', track, '2026-02-01');
      expect(plan).not.toBeNull();
      if (plan !== null) {
        assertRunPlanTemplate(plan, 'NV');
        expect(plan.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual(expected);
        expect(plan.steps.find((s) => s.id === 'register_committee')?.note?.ruleCitation).toBe(
          'NRS 294A.130(1)',
        );
      }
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
    let checked = 0;
    for (const officeTypeId of NV_STATEWIDE_RUN_PLAN_TYPES) {
      for (const track of tracks) {
        const plan = rules.runPlan(officeTypeId, track, '2026-02-01');
        if (plan !== null) {
          checked += 1;
          expect(() => {
            assertRunPlanTemplate(plan, 'NV');
          }).not.toThrow();
        }
      }
    }
    // Seven office types, each with party_primary, independent and no track.
    expect(checked).toBe(7 * 3);
    expect(rules.runPlan('county-clerk', 'party_primary', '2026-02-01')).toBeNull();
    expect(rules.runPlan('governor', 'write_in', '2026-02-01')).toBeNull();
    expect(rules.runPlan('governor', 'party_primary', '2021-12-31')).toBeNull();
  });

  it('ids carry the family prefix', () => {
    // That the fragment names each id, and names no other, is asserted where the fragment is read:
    // `pipeline/stages/pilots/nv.statewide.test.ts` (this package reads no file).
    expect([...nvStatewidePart.schedules, ...nvStatewidePart.trackSets]).toEqual([
      'nv_executive',
      'nv_legislature',
      'nv_federal',
      'nv_partisan',
    ]);
    for (const id of [...nvStatewidePart.schedules, ...nvStatewidePart.trackSets]) {
      expect(id).toMatch(/^nv_[a-z0-9_]+$/);
      expect(id).not.toMatch(/^nv_(county|muni|school|district|court|party)_/);
    }
  });

  it('no computed 2028 date in a fixture', () => {
    // The state's first 2028 window in the wave dates is computed from statute (2028-01-03).
    const text = JSON.stringify(NV_STATEWIDE_FIXTURES);
    expect(text).not.toContain('2028-01-03');
    expect(text).not.toMatch(/2027-|2028-/);
  });
});
