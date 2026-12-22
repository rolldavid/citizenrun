// Iowa's statewide family part, run alone on the state's holidays (D-951). Every expected date is
// worked by hand from the cited sections and the Secretary of State's published candidate's guides,
// never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { IA_STATEWIDE_FIXTURES } from '../../__fixtures__/ia/statewide/index.ts';
import {
  ATTORNEY_GENERAL,
  AUDITOR_OF_STATE,
  GOVERNOR,
  LIEUTENANT_GOVERNOR,
  REPRESENTATIVE,
  SECRETARY_OF_AGRICULTURE,
  SECRETARY_OF_STATE,
  SENATOR_EVEN,
  SENATOR_ODD,
  TREASURER_OF_STATE,
  US_REPRESENTATIVE,
  US_SENATOR,
} from '../../__fixtures__/ia/statewide/offices.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { iaHolidays } from './holidays.ts';
import { IA_STATEWIDE_RUN_PLAN_TYPES, iaPrimaryDay, iaStatewidePart } from './statewide.ts';

const rules = partRulesForTest('IA', iaStatewidePart, iaHolidays);

/**
 * One declaration per (track set, track) the fixtures exercise. No section of the election code
 * moves these dates. The primary falls on June 2 to 8, a Tuesday, so the ninety-ninth day before
 * it is a Monday from February 23 to March 1 and the eighty-first a Friday from March 13 to 19; the
 * ninety-ninth day before a general on November 2 to 8 is a Monday from July 26 to August 1. No day
 * of Iowa Code 4.1(34) falls in those ranges: Lincoln's Birthday is February 12 and Washington's
 * Birthday the third Monday in February (February 15 to 21).
 */
const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ia.ia_partisan.party_primary',
    trackSet: 'ia_partisan',
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'Iowa Code 43.11(2): the ninety-ninth day before the primary is a Monday from February 23 to March 1 and the eighty-first a Friday from March 13 to 19; no day of Iowa Code 4.1(34) falls in either range',
    },
  },
  {
    id: 'ia.ia_partisan.independent',
    trackSet: 'ia_partisan',
    track: 'independent',
    rolled: {
      never: true,
      fields: ['opensOn'],
      reason:
        'Iowa Code 44.4(1): the ninety-ninth day before the general (to 2025) is a Monday from July 26 to August 1, and before the primary (from 2025) a Monday from February 23 to March 1; no day of Iowa Code 4.1(34) falls in either range',
    },
  },
];

describe('IA statewide part', () => {
  runStateRulesSuite({
    state: 'IA',
    rules,
    fixtures: IA_STATEWIDE_FIXTURES,
    declaredRules,
    // The Secretary of State's host and the General Assembly's host.
    officialHosts: ['sos.iowa.gov', 'legis.iowa.gov'],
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
    state: 'IA',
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

const PRIMARY_2026: ContestRef = { date: '2026-06-02', kind: 'primary', party: 'republican' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
const GENERAL_2024: ContestRef = { date: '2024-11-05', kind: 'general', party: null };
const PRIMARY_2028: ContestRef = { date: '2028-06-06', kind: 'primary', party: 'democratic' };

const PARTISAN = (primary: string, general: string, parties: readonly string[]) => [
  ...parties.map((party) => `${primary} primary ${party}`),
  `${general} general null`,
];
const TWO = ['democratic', 'republican'] as const;

describe('IA statewide part, rules', () => {
  it('dates the petition for each route and keeps primary papers off independent instructions', () => {
    const regular: ContestRef = { date: '2028-11-07', kind: 'general', party: null };
    for (const ref of [REPRESENTATIVE, US_REPRESENTATIVE]) {
      const primary = trackOf(office(ref), PRIMARY_2028, 'party_primary');
      const independent = trackOf(office(ref), regular, 'independent');
      expect(primary?.petitionDue?.value).toBe('2028-03-17');
      expect(independent?.petitionDue?.value).toBe('2028-06-06');
      for (const track of [primary, independent]) {
        expect(track?.petitionDue).toEqual(track?.closesOn);
        expect(track?.petitionOpens).toBeNull();
      }
    }
    expect(trackOf(office(REPRESENTATIVE), GENERAL_2024, 'independent')?.petitionDue).toBeNull();
    const instructions = (track: TrackKind) =>
      rules
        .runPlan('state-house', track, '2028-02-28')
        ?.steps.slice(2, 4)
        .map((s) => s.note);
    expect(instructions('independent')?.map((n) => n?.ruleCitation)).toEqual([
      'Iowa Code 45.2',
      'Iowa Code 45.3',
    ]);
    expect(instructions('independent')?.[1]?.quote).toContain(
      'at the same time as the nomination petition',
    );
    expect(instructions('party_primary')?.map((n) => n?.ruleCitation)).toEqual([
      'Iowa Code 43.14(1)',
      'Iowa Code 43.11(2)',
    ]);
  });

  it('the 2026 primary nomination window', async () => {
    await eachZone(() => {
      const track = trackOf(office(GOVERNOR), PRIMARY_2026, 'party_primary');
      // The 2026 Primary Candidate's Guide: "First day: Monday, February 23, 2026 Last day: Friday,
      // March 13, 2026 – 5:00 p.m."; withdrawal "Wed, Mar 18".
      expect(track?.opensOn?.value).toBe('2026-02-23');
      expect(track?.closesOn.value).toBe('2026-03-13');
      expect(track?.closesTime?.value).toBe('17:00');
      expect(track?.closesTime?.citation.quote).toContain('5:00 p.m. on the eighty-first day');
      expect(track?.withdrawalDeadline?.value).toBe('2026-03-18');
      expect(track?.fee?.value).toEqual({ kind: 'none' });
      expect(track?.signatures?.value).toEqual({ kind: 'fixed', count: 3500 });
      expect(track?.signatures?.citation.citation).toBe('Iowa Code 45.1(1)');
    });
  });

  it('state offices file with the Secretary of State', async () => {
    await eachZone(() => {
      // Iowa Code 43.11(2): state, legislative and federal papers go to the state commissioner;
      // county offices file with the county commissioner (43.11(1)), which the counties family's
      // part answers.
      for (const of of [
        GOVERNOR,
        AUDITOR_OF_STATE,
        SENATOR_ODD,
        REPRESENTATIVE,
        US_REPRESENTATIVE,
      ]) {
        const track = trackOf(office(of), PRIMARY_2026, 'party_primary');
        expect(track?.whereToFile?.value, of.templateKey).toBe('the Secretary of State');
        expect(track?.whereToFile?.citation.citation, of.templateKey).toBe('Iowa Code 43.11(2)');
      }
    });
  });

  it('signatures by office', async () => {
    await eachZone(() => {
      const counts: [OfficeRef, number, string][] = [
        [office(GOVERNOR), 3500, 'Iowa Code 45.1(1)'],
        [office(US_SENATOR), 3500, 'Iowa Code 45.1(1)'],
        [office(SECRETARY_OF_STATE), 2500, 'Iowa Code 45.1(2)'],
        [office(SECRETARY_OF_AGRICULTURE), 2500, 'Iowa Code 45.1(2)'],
        [office(US_REPRESENTATIVE), 1726, 'Iowa Code 45.1(3)'],
        [office(SENATOR_ODD), 100, 'Iowa Code 45.1(4)'],
        [office(REPRESENTATIVE), 50, 'Iowa Code 45.1(5)'],
      ];
      for (const [of, count, citation] of counts) {
        const track = trackOf(of, PRIMARY_2026, 'party_primary');
        expect(track?.signatures?.value, of.templateKey).toEqual({ kind: 'fixed', count });
        expect(track?.signatures?.citation.citation, of.templateKey).toBe(citation);
      }
    });
  });

  it('the primary of a leap year', async () => {
    await eachZone(() => {
      // Iowa Code 43.7: June 2028 begins on a Thursday, so its first Monday is June 5 and the
      // primary is Tuesday, June 6 (a rule test of the statute's words, not a fixture).
      expect(iaPrimaryDay(2028)).toBe('2028-06-06');
      const track = trackOf(office(REPRESENTATIVE), PRIMARY_2028, 'party_primary');
      // 99 days before June 6, 2028 is Monday, February 28; 81 days, Friday, March 17.
      expect(track?.opensOn?.value).toBe('2028-02-28');
      expect(track?.closesOn.value).toBe('2028-03-17');
    });
  });

  it('an independent files a petition for the general', async () => {
    await eachZone(() => {
      // 2024 (the 2024 General Election Candidate's Guide): Monday, July 29 to Saturday, August
      // 24, 2024 at 5 p.m., the ninety-ninth and seventy-third days before November 5.
      const in2024 = trackOf(office(SENATOR_EVEN), GENERAL_2024, 'independent');
      expect(in2024?.opensOn?.value).toBe('2024-07-29');
      expect(in2024?.closesOn.value).toBe('2024-08-24');
      expect(in2024?.closesOn.citation.validTo).toBe('2025-06-30');
      expect(in2024?.signatures?.value).toEqual({ kind: 'fixed', count: 100 });
      expect(in2024?.withdrawalDeadline).toBeNull();
      // 2026 (Iowa Code 44.4(1) as amended in 2025): from Monday, February 23 to 5:00 p.m. on the
      // primary day, Tuesday, June 2, 2026; withdrawal 81 days before the general (Iowa Code 44.9(1)).
      const in2026 = trackOf(office(GOVERNOR), GENERAL_2026, 'independent');
      expect(in2026?.opensOn?.value).toBe('2026-02-23');
      expect(in2026?.closesOn.value).toBe('2026-06-02');
      expect(in2026?.closesTime?.value).toBe('17:00');
      expect(in2026?.closesOn.citation.validFrom).toBe('2025-07-01');
      expect(in2026?.whereToFile?.value).toBe('the Secretary of State');
      expect(in2026?.fee?.value).toEqual({ kind: 'none' });
      expect(in2026?.withdrawalDeadline?.value).toBe('2026-08-14');
      expect(in2026?.withdrawalDeadline?.citation.citation).toBe('Iowa Code 44.9(1)');
      // The Lieutenant Governor files as a team with the Governor, on the Governor's petition.
      const team = trackOf(office(LIEUTENANT_GOVERNOR), GENERAL_2026, 'independent');
      expect(team?.signatures?.value).toEqual({ kind: 'fixed', count: 3500 });
    });
  });

  it('no write-in track without a filing rule', async () => {
    await eachZone(() => {
      // Iowa Code 43.66 counts write-in votes with no filing: no write_in track in any track set.
      for (const contest of [PRIMARY_2026, GENERAL_2026]) {
        const kinds = rules
          .filingTracks({ office: office(REPRESENTATIVE), contest })
          .map((t) => t.track);
        expect(kinds).not.toContain('write_in');
      }
      expect(
        rules
          .filingTracks({ office: office(REPRESENTATIVE), contest: PRIMARY_2026 })
          .map((t) => t.track),
      ).toEqual(['party_primary']);
      expect(
        rules
          .filingTracks({ office: office(REPRESENTATIVE), contest: GENERAL_2026 })
          .map((t) => t.track),
      ).toEqual(['independent']);
    });
  });

  it('no closing hour without a source', async () => {
    await eachZone(() => {
      for (const fixture of IA_STATEWIDE_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          for (const track of rules.filingTracks({
            office: office(fixtureCase.office),
            contest: fixtureCase.contest,
          })) {
            expect(track.closesTime?.citation.quote, fixtureCase.id).toContain('5:00 p.m.');
          }
        }
      }
    });
  });

  it('senate groups alternate', async () => {
    await eachZone(() => {
      // The odd-numbered districts in 2022 and 2026, the even-numbered in 2024 and 2028.
      expect(dates(office(SENATOR_ODD), 2026)).toEqual(PARTISAN('2026-06-02', '2026-11-03', TWO));
      expect(dates(office(SENATOR_ODD), 2024)).toEqual([]);
      expect(dates(office(SENATOR_EVEN), 2024)).toEqual(
        PARTISAN('2024-06-04', '2024-11-05', ['democratic', 'libertarian', 'republican']),
      );
      expect(dates(office(SENATOR_EVEN), 2028)).toEqual(PARTISAN('2028-06-06', '2028-11-07', TWO));
      expect(dates(office({ ...SENATOR_ODD, staggerGroup: null }), 2026)).toEqual([]);
    });
  });

  it('elections follow the schedules', async () => {
    await eachZone(() => {
      // Iowa Code 39.9: the state officers in 1974 and every four years: 2022, 2026, 2030.
      for (const of of [
        GOVERNOR,
        SECRETARY_OF_STATE,
        AUDITOR_OF_STATE,
        TREASURER_OF_STATE,
        SECRETARY_OF_AGRICULTURE,
        ATTORNEY_GENERAL,
      ]) {
        expect(dates(office(of), 2022), of.templateKey).toEqual(
          PARTISAN('2022-06-07', '2022-11-08', TWO),
        );
        expect(dates(office(of), 2026), of.templateKey).toEqual(
          PARTISAN('2026-06-02', '2026-11-03', TWO),
        );
        expect(dates(office(of), 2028), of.templateKey).toEqual([]);
        expect(dates(office(of), 2030), of.templateKey).toEqual(
          PARTISAN('2030-06-04', '2030-11-05', TWO),
        );
      }
      // The House and the members of Congress: every even year; nothing in an odd year.
      expect(dates(office(REPRESENTATIVE), 2028)).toEqual(
        PARTISAN('2028-06-06', '2028-11-07', TWO),
      );
      expect(dates(office(US_REPRESENTATIVE), 2027)).toEqual([]);
      // A statewide-executive-other office the table does not know has no cited cycle (D-923).
      expect(
        dates(office({ ...AUDITOR_OF_STATE, templateKey: 'state-comptroller' }), 2026),
      ).toEqual([]);
      expect(() => dates(office(GOVERNOR), 2021)).toThrow(RangeError);
    });
  });

  it('the Lieutenant Governor is nominated at the state convention', async () => {
    await eachZone(() => {
      // Iowa Code 43.123: no primary carries the office; it is elected with the Governor.
      expect(dates(office(LIEUTENANT_GOVERNOR), 2026)).toEqual(['2026-11-03 general null']);
      expect(dates(office(LIEUTENANT_GOVERNOR), 2028)).toEqual([]);
      const plan = rules.runPlan('statewide-executive-other', null, '2026-03-01');
      expect(plan?.steps.find((s) => s.id === 'choose_ballot_line')?.note?.ruleCitation).toBe(
        'Iowa Code 43.123',
      );
      expect(
        rules
          .runPlan('governor', null, '2026-03-01')
          ?.steps.find((s) => s.id === 'choose_ballot_line')?.note,
      ).toBeNull();
    });
  });

  it('the state canvass is due twenty-seven days after the election', async () => {
    await eachZone(() => {
      // The candidate's guides: "Mon, Nov 30 State Canvass of Votes Must Be Complete §50.38"
      // (2026), "Mon, Dec 2" (2024), "Mon, June 29" after the 2026 primary.
      expect(
        rules.certificationDate({ office: office(GOVERNOR), contest: GENERAL_2026 })?.value,
      ).toBe('2026-11-30');
      expect(
        rules.certificationDate({ office: office(SENATOR_EVEN), contest: GENERAL_2024 })?.value,
      ).toBe('2024-12-02');
      expect(
        rules.certificationDate({ office: office(GOVERNOR), contest: PRIMARY_2026 })?.value,
      ).toBe('2026-06-29');
    });
  });

  it('the pension trustees have no contest and no track', async () => {
    await eachZone(() => {
      const trustee = office({
        templateKey: 'pors-active-member-trustee',
        officeTypeId: 'pension-board',
        schedule: 'ia_pension_board',
        trackSet: 'ia_pension_trustee',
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
      const of2026 = iaHolidays(2026).holidays.map((h) => h.date);
      // Iowa Code 4.1(34)'s ten days in 2026; Independence Day is a Saturday and stays there.
      expect(of2026).toEqual([
        '2026-01-01',
        '2026-01-19',
        '2026-02-12',
        '2026-02-16',
        '2026-05-25',
        '2026-07-04',
        '2026-09-07',
        '2026-11-11',
        '2026-11-26',
        '2026-12-25',
      ]);
      for (const holiday of iaHolidays(2026).holidays) {
        expect(holiday.citation.citation).toBe('Iowa Code 4.1(34)');
        expect(holiday.citation.quote.length).toBeGreaterThan(0);
      }
      // 2023: New Year's Day is a Sunday, kept on Monday, January 2; Lincoln's Birthday is a
      // Sunday, kept on Monday, February 13.
      const of2023 = iaHolidays(2023).holidays.map((h) => h.date);
      expect(of2023).toContain('2023-01-02');
      expect(of2023).toContain('2023-02-13');
      expect(of2023).not.toContain('2023-01-01');
      expect(() => iaHolidays(2015)).toThrow(RangeError);
    });
  });

  it('ids carry the family prefix', () => {
    // The fragment names each id: pipeline/stages/pilots/ia.statewide.test.ts checks it.
    expect([...iaStatewidePart.schedules, ...iaStatewidePart.trackSets]).toEqual([
      'ia_primary',
      'ia_senate',
      'ia_lieutenant_governor',
      'ia_pension_board',
      'ia_partisan',
      'ia_pension_trustee',
    ]);
    for (const id of [...iaStatewidePart.schedules, ...iaStatewidePart.trackSets]) {
      expect(id).toMatch(/^ia_[a-z0-9_]+$/);
      expect(id).not.toMatch(/^ia_(county|muni|school|district|court|party)_/);
    }
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const fixture of IA_STATEWIDE_FIXTURES) {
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
    const kinds: (TrackKind | null)[] = ['party_primary', 'independent', null];
    for (const officeTypeId of IA_STATEWIDE_RUN_PLAN_TYPES) {
      for (const track of kinds) {
        const plan = rules.runPlan(officeTypeId, track, '2026-03-01');
        expect(plan, `${officeTypeId} ${String(track)}`).not.toBeNull();
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'IA');
          }).not.toThrow();
        }
      }
    }
    expect(rules.runPlan('county-clerk', 'party_primary', '2026-03-01')).toBeNull();
    expect(rules.runPlan('governor', 'write_in', '2026-03-01')).toBeNull();
    expect(rules.runPlan('governor', 'party_primary', '2021-12-31')).toBeNull();
  });

  it('run plan for a party-primary filer and for an independent filer', () => {
    for (const track of ['party_primary', 'independent'] as const) {
      const plan = rules.runPlan('state-senate', track, '2026-03-01');
      expect(plan).not.toBeNull();
      if (plan === null) {
        continue;
      }
      assertRunPlanTemplate(plan, 'IA');
      expect(plan.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
        ['check_eligibility', 'always', null, []],
        ['choose_ballot_line', 'partisan', null, []],
        ['collect_signatures', 'signatures', 'closes_on', ['petition']],
        ['prepare_declaration', 'always', 'closes_on', ['declaration']],
        ['register_committee', 'always', null, ['finance_registration']],
        ['pay_filing_fee', 'fee', 'closes_on', []],
        ['file_paperwork', 'always', 'closes_on', []],
        ['confirm_on_ballot', 'always', null, []],
      ]);
      expect(plan.steps.find((s) => s.id === 'register_committee')?.note?.ruleCitation).toBe(
        'Iowa Code 68A.201(1)(a)',
      );
      expect(plan.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
        'Iowa Code 43.14(1)',
      );
    }
  });

  it('no computed 2028 date in a fixture', () => {
    // data/wave-dates.yaml: IA's first 2028 window opens 2028-02-28, computed from statute.
    const text = JSON.stringify(IA_STATEWIDE_FIXTURES);
    expect(text).not.toContain('2028-02-28');
    expect(text).not.toMatch(/2028-/);
  });
});
