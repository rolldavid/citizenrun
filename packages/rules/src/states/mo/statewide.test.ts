// Missouri's statewide family part, run alone on the state's holidays (D-951). Every expected date is
// worked by hand from the cited sections and the Secretary of State's published calendars and
// candidate sheets, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  MO_STATEWIDE_FIXTURES,
  MO_STATEWIDE_STATUTE_CASES,
} from '../../__fixtures__/mo/statewide/index.ts';
import {
  ATTORNEY_GENERAL,
  GOVERNOR,
  LIEUTENANT_GOVERNOR,
  REPRESENTATIVE,
  SECRETARY_OF_STATE,
  SENATOR_EVEN,
  SENATOR_ODD,
  STATE_AUDITOR,
  STATE_TREASURER,
  US_REPRESENTATIVE,
  US_SENATOR,
} from '../../__fixtures__/mo/statewide/offices.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { moHolidays } from './holidays.ts';
import { MO_STATEWIDE_RUN_PLAN_TYPES, moPrimaryDay, moStatewidePart } from './statewide.ts';

const rules = partRulesForTest('MO', moStatewidePart, moHolidays);

/**
 * One declaration per (track set, track) the fixtures exercise. No section of the election code
 * moves these dates, and each falls on a weekday no Missouri holiday (RSMo 9.010) or federal
 * observed holiday can take in its range: the last Tuesday in February is February 22 to 29 (Lincoln's
 * Birthday is February 12, Washington's Birthday the third Monday), the last Tuesday in March is March
 * 25 to 31 (no holiday in March), the fifteenth Monday before a general on November 2 to 8 is July 26
 * to August 1 (no holiday), and the second Friday before it is October 22 to 28 (Columbus Day is the
 * second Monday of October, Veterans Day November 11).
 */
const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'mo.mo_partisan.party_primary',
    trackSet: 'mo_partisan',
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'RSMo 115.349: the last Tuesday in February (February 22 to 29) and the last Tuesday in March (March 25 to 31); no RSMo 9.010 or federal holiday falls in either range',
    },
  },
  {
    id: 'mo.mo_partisan.independent',
    trackSet: 'mo_partisan',
    track: 'independent',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        'RSMo 115.329.1: the fifteenth Monday before a general on November 2 to 8 is July 26 to August 1, where no RSMo 9.010 or federal holiday falls',
    },
  },
  {
    id: 'mo.mo_partisan.write_in',
    trackSet: 'mo_partisan',
    track: 'write_in',
    rolled: {
      sparse: true,
      publishedYears: [2024, 2026],
      awaited:
        'The Secretary of State’s Write-In Candidate Information sheet for the November 8, 2022 general election, no longer published on sos.mo.gov; it replaces the 2022 statute case when a copy is read from the Secretary of State’s own host.',
      roll: {
        never: true,
        fields: ['closesOn'],
        reason:
          'RSMo 115.453(4): the second Friday before a general on November 2 to 8 is October 22 to 28; Columbus Day is the second Monday of October and Veterans Day November 11, so no holiday falls there',
      },
      reason:
        'The Secretary of State publishes the write-in sheet of the current election only, so its 2024 and 2026 sheets are the published years in reach; the 2022 statute case is worked by hand from RSMo 115.453(4).',
    },
  },
];

describe('MO statewide part', () => {
  runStateRulesSuite({
    state: 'MO',
    rules,
    fixtures: [...MO_STATEWIDE_FIXTURES, ...MO_STATEWIDE_STATUTE_CASES],
    declaredRules,
    // The Secretary of State's host and the Revisor of Statutes' host.
    officialHosts: ['sos.mo.gov', 'revisor.mo.gov', 'www.stlouis-mo.gov'],
    partisanOfficeTypes: [
      'governor',
      'statewide-executive-other',
      'secretary-of-state',
      'state-treasurer',
      'attorney-general',
      'state-senate',
      'state-house',
    ],
    partyPrimaryExempt: false,
  });
});

function office(
  partial: Partial<OfficeRef> &
    Pick<OfficeRef, 'templateKey' | 'officeTypeId' | 'schedule' | 'trackSet'>,
): OfficeRef {
  return {
    state: 'MO',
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

function trackOf(of: OfficeRef, contest: ContestRef, kind: TrackKind) {
  const found = rules.filingTracks({ office: of, contest }).filter((t) => t.track === kind);
  expect(found, kind).toHaveLength(1);
  return found[0];
}

const PRIMARY_2026: ContestRef = { date: '2026-08-04', kind: 'primary', party: 'republican' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
const PRIMARY_2028: ContestRef = { date: '2028-08-08', kind: 'primary', party: 'democratic' };
const GENERAL_2024: ContestRef = { date: '2024-11-05', kind: 'general', party: null };

const PARTISAN = (primary: string, general: string, parties: readonly string[]) => [
  ...parties.map((party) => `${primary} primary ${party}`),
  `${general} general null`,
];
const ESTABLISHED = ['republican', 'democratic', 'libertarian'] as const;

describe('MO statewide part, rules', () => {
  it('the 2026 primary filing window', async () => {
    await eachZone(() => {
      const track = trackOf(office(REPRESENTATIVE), PRIMARY_2026, 'party_primary');
      // The 2026 candidate filing sheet: opens February 24, 2026 at 8:00 a.m., closes March 31,
      // 2026 at 5:00 p.m.
      expect(track?.opensOn?.value).toBe('2026-02-24');
      expect(track?.closesOn.value).toBe('2026-03-31');
      expect(track?.closesTime?.value).toBe('17:00');
      expect(track?.closesTime?.citation.quote).toContain(
        'by 5:00 p.m. on the last Tuesday in March',
      );
      expect(track?.whereToFile?.value).toBe('the Secretary of State');
      // The eleventh Tuesday before Tuesday, August 4, 2026 is May 19, 2026 (RSMo 115.359.1).
      expect(track?.withdrawalDeadline?.value).toBe('2026-05-19');
    });
  });

  it('the last Tuesday in February of a leap year', async () => {
    await eachZone(() => {
      // RSMo 115.121.2: August 2028 begins on a Tuesday, so its first Monday is August 7 and the
      // primary is Tuesday, August 8 (a rule test of the statute's words, not a fixture).
      expect(moPrimaryDay(2028)).toBe('2028-08-08');
      const track = trackOf(office(REPRESENTATIVE), PRIMARY_2028, 'party_primary');
      // 2028 is a leap year: the last Tuesday in February is February 29; in March, March 28.
      expect(track?.opensOn?.value).toBe('2028-02-29');
      expect(track?.closesOn.value).toBe('2028-03-28');
    });
  });

  it('the fee has a petition alternative', async () => {
    await eachZone(() => {
      const fees: [OfficeRef, number, number][] = [
        [office(STATE_AUDITOR), 50_000, 0.5],
        [office(US_SENATOR), 50_000, 0.5],
        [office(SENATOR_EVEN), 30_000, 1],
        [office(US_REPRESENTATIVE), 30_000, 1],
        [office(REPRESENTATIVE), 15_000, 1],
      ];
      for (const [of, cents, percent] of fees) {
        const track = trackOf(of, PRIMARY_2026, 'party_primary');
        expect(track?.fee?.value, of.officeTypeId).toEqual({ kind: 'fixed', cents });
        expect(track?.fee?.citation.citation).toBe('RSMo 115.357.1(1)');
        expect(track?.signatures?.value, of.officeTypeId).toEqual({ kind: 'none' });
        expect(track?.alternatives, of.officeTypeId).toHaveLength(1);
        const [alternative] = track?.alternatives ?? [];
        expect(alternative?.kind).toBe('petition_in_lieu_of_fee');
        expect(alternative?.signatures.value).toEqual({
          kind: 'percent_of_votes',
          percent,
          base: 'last_same_office',
        });
        expect(alternative?.signatures.citation.citation).toBe('RSMo 115.357.3');
      }
    });
  });

  it('senate groups alternate', async () => {
    await eachZone(() => {
      // Mo. Const. art. III, sec. 11: the even-numbered districts in 2022 and 2026, the odd in
      // 2024 and 2028.
      expect(dates(office(SENATOR_EVEN), 2026)).toEqual(
        PARTISAN('2026-08-04', '2026-11-03', ESTABLISHED),
      );
      expect(dates(office(SENATOR_EVEN), 2024)).toEqual([]);
      expect(dates(office(SENATOR_ODD), 2024)).toEqual(
        PARTISAN('2024-08-06', '2024-11-05', ESTABLISHED),
      );
      expect(dates(office(SENATOR_ODD), 2026)).toEqual([]);
      expect(dates(office({ ...SENATOR_ODD, staggerGroup: null }), 2026)).toEqual([]);
    });
  });

  it('elections follow the schedules', async () => {
    await eachZone(() => {
      // The presidential-year officers: 2024 and 2028; the State Auditor 2022 and 2026.
      for (const of of [
        GOVERNOR,
        LIEUTENANT_GOVERNOR,
        SECRETARY_OF_STATE,
        STATE_TREASURER,
        ATTORNEY_GENERAL,
      ]) {
        expect(dates(office(of), 2024), of.templateKey).toEqual(
          PARTISAN('2024-08-06', '2024-11-05', ESTABLISHED),
        );
        expect(dates(office(of), 2026), of.templateKey).toEqual([]);
        expect(dates(office(of), 2028), of.templateKey).toEqual(
          PARTISAN('2028-08-08', '2028-11-07', ESTABLISHED),
        );
      }
      expect(dates(office(STATE_AUDITOR), 2024)).toEqual([]);
      // The 2022 primary also carried the Constitution party's ballot.
      expect(dates(office(STATE_AUDITOR), 2022)).toEqual(
        PARTISAN('2022-08-02', '2022-11-08', [...ESTABLISHED, 'constitution']),
      );
      expect(dates(office(STATE_AUDITOR), 2026)).toEqual(
        PARTISAN('2026-08-04', '2026-11-03', ESTABLISHED),
      );
      // The House and the members of Congress: every even year; nothing in an odd year.
      expect(dates(office(REPRESENTATIVE), 2026)).toEqual(
        PARTISAN('2026-08-04', '2026-11-03', ESTABLISHED),
      );
      expect(dates(office(US_REPRESENTATIVE), 2027)).toEqual([]);
      // A statewide-executive-other office the table does not know has no cited cycle (D-923).
      expect(
        dates(office({ ...STATE_AUDITOR, templateKey: 'lieutenant-governor-other' }), 2026),
      ).toEqual([]);
      expect(() => dates(office(GOVERNOR), 2021)).toThrow(RangeError);
    });
  });

  it('the independent petition and the write-in', async () => {
    await eachZone(() => {
      const statewide = trackOf(office(GOVERNOR), GENERAL_2024, 'independent');
      // RSMo 115.329.1: from 8:00 a.m. on November 9, 2022 (the day after the general election
      // next preceding, November 8, 2022) to 5:00 p.m. on the fifteenth Monday before November 5,
      // 2024, July 29, 2024.
      expect(statewide?.opensOn?.value).toBe('2022-11-09');
      expect(statewide?.petitionOpens?.value).toBe('2022-11-09');
      expect(statewide?.closesOn.value).toBe('2024-07-29');
      expect(statewide?.petitionDue?.value).toBe('2024-07-29');
      expect(statewide?.fee?.value).toEqual({ kind: 'none' });
      expect(statewide?.signatures?.value).toEqual({ kind: 'fixed', count: 10_000 });
      expect(statewide?.signatures?.citation.citation).toBe('RSMo 115.321.3');
      expect(statewide?.withdrawalDeadline?.value).toBe('2024-08-20');
      expect(statewide?.withdrawalDeadline?.citation.citation).toBe('RSMo 115.359.1');
      const district = trackOf(office(REPRESENTATIVE), GENERAL_2026, 'independent');
      expect(district?.signatures?.value).toEqual({ kind: 'fixed', count: 10_000 });
      expect(district?.signatures?.citation.quote).toContain('whichever is less');
      expect(district?.withdrawalDeadline?.value).toBe('2026-08-18');
      // The write-in: 5:00 p.m. on the second Friday before the general, October 23, 2026, under
      // the 2026 text of RSMo 115.453.
      const writeIn = trackOf(office(REPRESENTATIVE), GENERAL_2026, 'write_in');
      expect(writeIn?.closesOn.value).toBe('2026-10-23');
      expect(writeIn?.closesOn.citation.validFrom).toBe('2026-08-28');
      expect(writeIn?.opensOn).toBeNull();
      // RSMo 115.329.1 for the 2028 general election (2028-11-07): petition window opens the day
      // after the preceding general (2026-11-04 at 08:00) and closes on the fifteenth Monday
      // before 2028-11-07 (2028-07-31 at 17:00).
      const general2028: ContestRef = {
        date: '2028-11-07',
        kind: 'general',
        party: null,
        electsOutright: true,
      };
      const indep2028 = trackOf(office(REPRESENTATIVE), general2028, 'independent');
      expect(indep2028?.opensOn?.value).toBe('2026-11-04');
      expect(indep2028?.closesOn.value).toBe('2028-07-31');
      // No write-in is filed for the primary.
      expect(
        rules
          .filingTracks({ office: office(REPRESENTATIVE), contest: PRIMARY_2026 })
          .map((t) => t.track),
      ).toEqual(['party_primary']);
    });
  });

  it('the state canvass is due on the second Tuesday in December', async () => {
    await eachZone(() => {
      expect(
        rules.certificationDate({ office: office(GOVERNOR), contest: GENERAL_2024 })?.value,
      ).toBe('2024-12-10');
      expect(
        rules.certificationDate({ office: office(STATE_AUDITOR), contest: GENERAL_2026 })?.value,
      ).toBe('2026-12-08');
      expect(
        rules.certificationDate({ office: office(STATE_AUDITOR), contest: PRIMARY_2026 }),
      ).toBeNull();
    });
  });

  it('the pension trustees have no contest and no track', async () => {
    await eachZone(() => {
      const trustee = office({
        templateKey: 'psrs-peers-elected-trustee',
        officeTypeId: 'pension-board',
        schedule: 'mo_pension_board',
        trackSet: 'mo_pension_trustee',
        partisan: null,
      });
      for (const year of [2024, 2025, 2026]) {
        expect(dates(trustee, year)).toEqual([]);
      }
      expect(rules.filingTracks({ office: trustee, contest: GENERAL_2026 })).toEqual([]);
      expect(rules.certificationDate({ office: trustee, contest: GENERAL_2026 })).toBeNull();
      expect(rules.runPlan('pension-board', null, '2026-03-01')).toBeNull();
    });
  });

  it('holidays carry citations', async () => {
    await eachZone(() => {
      const of2026 = moHolidays(2026).holidays.map((h) => `${h.date} ${h.citation.citation}`);
      // RSMo 9.010's days of 2026, with Independence Day on Saturday, July 4 kept there and the
      // federal observed day, Friday, July 3, beside it.
      expect(of2026).toEqual([
        '2026-01-01 RSMo 9.010',
        '2026-01-19 RSMo 9.010',
        '2026-02-12 RSMo 9.010',
        '2026-02-16 RSMo 9.010',
        '2026-05-08 RSMo 9.010',
        '2026-05-25 RSMo 9.010',
        '2026-06-19 RSMo 9.010',
        '2026-07-03 5 U.S.C. 6103',
        '2026-07-04 RSMo 9.010',
        '2026-09-07 RSMo 9.010',
        '2026-10-12 RSMo 9.010',
        '2026-11-11 RSMo 9.010',
        '2026-11-26 RSMo 9.010',
        '2026-12-25 RSMo 9.010',
      ]);
      // 2022: Juneteenth is not yet in RSMo 9.010 (amended from August 28, 2022); the federal
      // day, observed Monday, June 20, stands in its place. New Year's Day 2023 is a Sunday, kept
      // on Monday, January 2.
      const of2022 = moHolidays(2022).holidays;
      expect(of2022.find((h) => h.date === '2022-06-20')?.citation.citation).toBe('5 U.S.C. 6103');
      expect(of2022.find((h) => h.date === '2022-02-12')?.citation.validTo).toBe('2022-08-27');
      expect(moHolidays(2023).holidays.find((h) => h.name === 'New Year’s Day')?.date).toBe(
        '2023-01-02',
      );
      expect(() => moHolidays(2020)).toThrow(RangeError);
    });
  });

  it('ids carry the family prefix', () => {
    // The fragment names each id: pipeline/stages/pilots/mo.statewide.test.ts checks it.
    expect([...moStatewidePart.schedules, ...moStatewidePart.trackSets]).toEqual([
      'mo_primary',
      'mo_senate',
      'mo_pension_board',
      'mo_partisan',
      'mo_pension_trustee',
    ]);
    for (const id of [...moStatewidePart.schedules, ...moStatewidePart.trackSets]) {
      expect(id).toMatch(/^mo_[a-z0-9_]+$/);
      expect(id).not.toMatch(/^mo_(county|muni|school|district|court|party)_/);
    }
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const fixture of [...MO_STATEWIDE_FIXTURES, ...MO_STATEWIDE_STATUTE_CASES]) {
        for (const fixtureCase of fixture.cases) {
          const kinds = rules
            .filingTracks({ office: office(fixtureCase.office), contest: fixtureCase.contest })
            .map((t) => t.track);
          expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
        }
      }
    });
  });

  it('run plans pass the shared check', () => {
    const kinds: (TrackKind | null)[] = ['party_primary', 'independent', 'write_in', null];
    for (const officeTypeId of MO_STATEWIDE_RUN_PLAN_TYPES) {
      for (const track of kinds) {
        const plan = rules.runPlan(officeTypeId, track, '2026-03-01');
        expect(plan, `${officeTypeId} ${String(track)}`).not.toBeNull();
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'MO');
          }).not.toThrow();
        }
      }
    }
    expect(rules.runPlan('county-clerk', 'party_primary', '2026-03-01')).toBeNull();
    expect(rules.runPlan('governor', 'nonpartisan', '2026-03-01')).toBeNull();
    expect(rules.runPlan('governor', 'party_primary', '2021-12-31')).toBeNull();
  });

  it('run plan for a party-primary filer and for an independent filer', () => {
    for (const track of ['party_primary', 'independent'] as const) {
      const plan = rules.runPlan('state-senate', track, '2026-03-01');
      expect(plan).not.toBeNull();
      if (plan === null) {
        continue;
      }
      assertRunPlanTemplate(plan, 'MO');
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
        'RSMo 130.021.5',
      );
      expect(plan.steps.find((s) => s.id === 'prepare_declaration')?.note?.ruleCitation).toBe(
        track === 'independent' ? 'RSMo 115.327' : 'RSMo 115.349.1',
      );
    }
  });

  it('no computed 2028 date in a fixture', () => {
    // data/wave-dates.yaml: MO's first 2028 window opens 2027-12-14, computed from statute.
    const text = JSON.stringify([...MO_STATEWIDE_FIXTURES, ...MO_STATEWIDE_STATUTE_CASES]);
    expect(text).not.toContain('2027-12-14');
    expect(text).not.toMatch(/2028-/);
  });
});
