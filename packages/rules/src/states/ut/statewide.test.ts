// Utah's statewide family part, run alone on the state's holidays (D-951). Every expected date is
// worked by hand from the cited sections and the official candidate manuals and calendar, never
// read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { UT_STATEWIDE_FIXTURES } from '../../__fixtures__/ut/statewide/index.ts';
import {
  GOVERNOR,
  LIEUTENANT_GOVERNOR,
  REPRESENTATIVE,
  SENATOR_GROUP_A,
  SENATOR_GROUP_B,
  STATE_AUDITOR,
} from '../../__fixtures__/ut/statewide/offices.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { utHolidays } from './holidays.ts';
import { UT_STATEWIDE_RUN_PLAN_TYPES, utStatewidePart } from './statewide.ts';

const rules = partRulesForTest('UT', utStatewidePart, utHolidays);

/**
 * One declaration per (track set, track) the fixtures exercise, each a published move: 1 January
 * 2026 was New Year's Day, so the declaration period opened on the first business day, 2 January
 * (20A-9-201.5(1)(a)); 15 June 2024 was a Saturday and 17 June the Juneteenth holiday, so the
 * unaffiliated deadline was 18 June (20A-9-502(5)(a), 20A-1-104); 1 September 2024, the 65th day
 * before the general election, was a Sunday and 2 September Labor Day, so the write-in deadline
 * was 3 September (20A-9-601(1)(a), 20A-1-104).
 */
const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ut.ut_qpp.party_primary',
    trackSet: 'ut_qpp',
    track: 'party_primary',
    rolled: {
      caseId: 'ut-2026-primary-house-declaration',
      field: 'opensOn',
      unrolled: '2026-01-01',
      direction: 'next_business_day',
    },
  },
  {
    id: 'ut.ut_qpp.independent',
    trackSet: 'ut_qpp',
    track: 'independent',
    rolled: {
      caseId: 'ut-2024-general-house-unaffiliated',
      field: 'closesOn',
      unrolled: '2024-06-15',
      direction: 'next_business_day',
    },
  },
  {
    id: 'ut.ut_qpp.write_in',
    trackSet: 'ut_qpp',
    track: 'write_in',
    rolled: {
      caseId: 'ut-2024-general-house-write-in',
      field: 'closesOn',
      unrolled: '2024-09-01',
      direction: 'next_business_day',
    },
  },
];

runStateRulesSuite({
  state: 'UT',
  rules,
  fixtures: UT_STATEWIDE_FIXTURES,
  declaredRules,
  officialHosts: ['vote.utah.gov', 'le.utah.gov'],
  partisanOfficeTypes: [
    'governor',
    'attorney-general',
    'statewide-executive-other',
    'state-treasurer',
    'state-senate',
    'state-house',
  ],
  partyPrimaryExempt: false,
});

function office(
  partial: Partial<OfficeRef> &
    Pick<OfficeRef, 'templateKey' | 'officeTypeId' | 'schedule' | 'trackSet'>,
): OfficeRef {
  return {
    state: 'UT',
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

const house = office(REPRESENTATIVE);
const senatorA = office(SENATOR_GROUP_A);
const senatorB = office(SENATOR_GROUP_B);
const governor = office(GOVERNOR);
const auditor = office(STATE_AUDITOR);
const lieutenant = office(LIEUTENANT_GOVERNOR);

const primary = (date: string, party: string): ContestRef => ({ date, kind: 'primary', party });
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

function tracksOf(of: OfficeRef, contest: ContestRef) {
  return rules.filingTracks({ office: of, contest });
}

function only(of: OfficeRef, contest: ContestRef, kind: TrackKind) {
  const found = tracksOf(of, contest).filter((t) => t.track === kind);
  expect(found, kind).toHaveLength(1);
  const [one] = found;
  if (one === undefined) {
    throw new Error(`no ${kind} track`);
  }
  return one;
}

function years(of: OfficeRef, from: number, to: number): number[] {
  const out: number[] = [];
  for (let year = from; year <= to; year += 1) {
    if (rules.contests({ office: of, year }).length > 0) {
      out.push(year);
    }
  }
  return out;
}

describe('UT statewide part', () => {
  it('the 2026 declaration period', async () => {
    await eachZone(() => {
      // 20A-9-201.5(1): the first to the fifth business day of January; 1 January is a holiday.
      const t = only(house, primary('2026-06-23', 'republican'), 'party_primary');
      expect([t.opensOn?.value, t.closesOn.value, t.closesTime?.value]).toEqual([
        '2026-01-02',
        '2026-01-08',
        '17:00',
      ]);
      expect(t.closesOn.citation.citation).toBe('Utah Code 20A-9-201.5(1)(b)');
    });
  });

  it('the signature path rides on the party track', async () => {
    await eachZone(() => {
      const contest = primary('2026-06-23', 'democratic');
      const kinds = tracksOf(house, contest).map((t) => t.track);
      expect(kinds).toEqual(['party_primary']);
      const t = only(house, contest, 'party_primary');
      expect(t.petitionOpens?.value).toBe('2026-01-02');
      // 20A-9-408(12): due 14 days before the party's own convention, a day no statute fixes.
      expect(t.petitionDue).toBeNull();
      expect(t.signatures?.value).toEqual({ kind: 'fixed', count: 1000 });
      expect(t.signatures?.citation.citation).toBe('Utah Code 20A-9-408(8)(b)(iv)');
      const senate = only(senatorA, contest, 'party_primary');
      expect(senate.signatures?.value).toEqual({ kind: 'fixed', count: 2000 });
      const gov = only(governor, primary('2028-06-27', 'republican'), 'party_primary');
      expect(gov.signatures?.value).toEqual({ kind: 'fixed', count: 28_000 });
      // A running mate files the governor candidate's letter and gathers none (20A-9-408(5)).
      const mate = only(lieutenant, primary('2028-06-27', 'republican'), 'party_primary');
      expect([mate.signatures, mate.petitionOpens]).toEqual([null, null]);
      expect(mate.closesOn.value).toBe('2028-01-07');
    });
  });

  it('unaffiliated candidates file their own way', async () => {
    await eachZone(() => {
      // 20A-9-502(5)(a): June 15; 15 June 2026 was the Juneteenth holiday, so 16 June.
      const t = only(house, general('2026-11-03'), 'independent');
      expect([t.opensOn?.value, t.closesOn.value, t.petitionDue?.value]).toEqual([
        '2026-01-02',
        '2026-06-16',
        '2026-06-16',
      ]);
      // A district's count is 300 or 5%, whichever is less: not a fixed count.
      expect(t.signatures).toBeNull();
      const statewide = only(auditor, general('2028-11-07'), 'independent');
      expect(statewide.signatures?.value).toEqual({ kind: 'fixed', count: 1000 });
      // 15 June 2028 is a Thursday.
      expect(statewide.closesOn.value).toBe('2028-06-15');
      const mate = only(lieutenant, general('2028-11-07'), 'independent');
      expect(mate.closesOn.citation.citation).toBe('Utah Code 20A-9-504(1)(b)');
    });
  });

  it("business days are counted with Utah's holidays", async () => {
    await eachZone(() => {
      // 2024: 2 January a Tuesday; the fourth business day after it 8 January.
      const t2024 = only(house, primary('2024-06-25', 'republican'), 'party_primary');
      expect([t2024.opensOn?.value, t2024.closesOn.value]).toEqual(['2024-01-02', '2024-01-08']);
      expect(t2024.closesOn.citation.quote).toContain('fourth business day');
      // 2028: 1 January a Saturday (New Year's Day held on 31 December 2027), 3 January the first
      // business day, 7 January the fifth.
      const t2028 = only(house, primary('2028-06-27', 'republican'), 'party_primary');
      expect([t2028.opensOn?.value, t2028.closesOn.value]).toEqual(['2028-01-03', '2028-01-07']);
      expect(t2028.closesOn.citation.quote).toContain('fifth business day');
      expect(utHolidays(2027).holidays.map((h) => h.date)).toContain('2027-12-31');
    });
  });

  it('the 2026 congressional period is its own', async () => {
    await eachZone(() => {
      const rep = office({
        templateKey: 'us-house',
        officeTypeId: 'us-house',
        schedule: 'ut_federal',
        trackSet: 'ut_qpp',
      });
      const t = only(rep, primary('2026-06-23', 'republican'), 'party_primary');
      expect([t.opensOn?.value, t.closesOn.value, t.petitionOpens?.value]).toEqual([
        '2026-03-09',
        '2026-03-13',
        '2026-01-02',
      ]);
      expect(t.signatures?.value).toEqual({ kind: 'fixed', count: 7000 });
      // 2028: back to January.
      expect(only(rep, primary('2028-06-27', 'republican'), 'party_primary').opensOn?.value).toBe(
        '2028-01-03',
      );
    });
  });

  it('write-in deadlines', async () => {
    await eachZone(() => {
      // From 7 May 2025, the last business day at least 65 calendar days before: 2028-11-07 less
      // 65 days is Sunday 3 September, so Friday 1 September.
      const t = only(house, general('2028-11-07'), 'write_in');
      expect([t.closesOn.value, t.closesTime?.value]).toEqual(['2028-09-01', '17:00']);
      expect(t.signatures?.value).toEqual({ kind: 'none' });
      // 2022: 4 September (Sunday) moved past Labor Day to 6 September by the 2019 text.
      expect(only(house, general('2022-11-08'), 'write_in').closesOn.value).toBe('2022-09-06');
    });
  });

  it('senate groups alternate', async () => {
    await eachZone(() => {
      // 36-1-102(1): group A in 2022, group B in 2024, each for four years.
      expect(years(senatorA, 2024, 2030)).toEqual([2026, 2030]);
      expect(years(senatorB, 2024, 2030)).toEqual([2024, 2028]);
      expect(years(house, 2024, 2030)).toEqual([2024, 2026, 2028, 2030]);
      expect(years(governor, 2024, 2030)).toEqual([2024, 2028]);
    });
  });

  it('elections on the statutory days', async () => {
    await eachZone(() => {
      const contests = rules
        .contests({ office: house, year: 2026 })
        .map((c) => `${c.date} ${c.kind} ${String(c.party)}`);
      // The fourth Tuesday of June; the first Tuesday after the first Monday of November; the
      // parties of the 2026 general election certification.
      expect(contests).toEqual([
        '2026-06-23 primary constitution',
        '2026-06-23 primary democratic',
        '2026-06-23 primary forward',
        '2026-06-23 primary green',
        '2026-06-23 primary independent_american',
        '2026-06-23 primary libertarian',
        '2026-06-23 primary peoples_freedom',
        '2026-06-23 primary republican',
        '2026-11-03 general null',
      ]);
      expect(rules.contests({ office: house, year: 2028 })[0]?.date).toBe('2028-06-27');
      expect(() => rules.contests({ office: house, year: 2022 })).toThrow(RangeError);
    });
  });

  it('results are final with the state canvass', async () => {
    await eachZone(() => {
      // The fourth Monday of November 2026 is 23 November (20A-4-306(1)(a)(i)).
      const certify = (contest: ContestRef) =>
        rules.certificationDate({ office: house, contest })?.value ?? null;
      expect(certify(general('2026-11-03'))).toBe('2026-11-23');
      expect(certify(general('2024-11-05'))).toBe('2024-11-25');
      expect(certify(primary('2026-06-23', 'republican'))).toBeNull();
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const fixture of UT_STATEWIDE_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const kinds = tracksOf(office(fixtureCase.office), fixtureCase.contest).map(
            (t) => t.track,
          );
          expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
        }
      }
    });
  });

  it('holidays carry citations', async () => {
    await eachZone(() => {
      const calendar = utHolidays(2026);
      for (const holiday of calendar.holidays) {
        expect(holiday.citation.citation).toBe('Utah Code 63G-1-301');
        expect(holiday.citation.quote.length).toBeGreaterThan(0);
        expect(holiday.citation.validFrom <= holiday.date).toBe(true);
      }
      // Good Friday from 6 May 2026 (the 2026 text) and Juneteenth on the Monday before a Friday.
      expect(calendar.holidays.map((h) => h.date)).toEqual([
        '2026-01-01',
        '2026-01-19',
        '2026-02-16',
        '2026-05-25',
        '2026-06-15',
        '2026-07-03',
        '2026-07-24',
        '2026-09-07',
        '2026-10-12',
        '2026-11-11',
        '2026-11-26',
        '2026-12-25',
      ]);
      // 2027: Good Friday (26 March) and Juneteenth on June 19, a Saturday, held on Friday 18 June.
      const dates2027 = utHolidays(2027).holidays.map((h) => h.date);
      expect(dates2027).toContain('2027-03-26');
      expect(dates2027).toContain('2027-06-18');
      // 2024: Juneteenth (a Wednesday) on Monday 17 June; no Good Friday before 2026.
      const dates2024 = utHolidays(2024).holidays.map((h) => h.date);
      expect(dates2024).toContain('2024-06-17');
      expect(dates2024).not.toContain('2024-03-29');
      // 2020: no Juneteenth yet.
      expect(utHolidays(2020).holidays.map((h) => h.name)).not.toContain(
        'Juneteenth National Freedom Day',
      );
    });
  });

  it('ids carry the family prefix', () => {
    // That each id is named by the fragment is checked by the family's expansion test.
    for (const id of [...utStatewidePart.schedules, ...utStatewidePart.trackSets]) {
      expect(id).toMatch(/^ut_[a-z0-9_]+$/);
      // No id of another family's prefix (D-950).
      expect(id).not.toMatch(/^ut_(county|muni|school|district|court|party)_/);
    }
  });

  it('run plans pass the shared check', () => {
    const tracks: (TrackKind | null)[] = ['party_primary', 'independent', 'write_in', null];
    for (const officeTypeId of UT_STATEWIDE_RUN_PLAN_TYPES) {
      for (const track of tracks) {
        const plan = rules.runPlan(officeTypeId, track, '2026-06-01');
        expect(plan, `${officeTypeId} ${String(track)}`).not.toBeNull();
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'UT');
          }).not.toThrow();
        }
      }
    }
    expect(rules.runPlan('county-clerk', 'party_primary', '2026-06-01')).toBeNull();
    expect(rules.runPlan('governor', 'party_primary', '2026-05-24')).toBeNull();
  });

  it('run plan for a qualified-party filer', () => {
    const plan = rules.runPlan('state-house', 'party_primary', '2026-06-01');
    expect(plan).not.toBeNull();
    if (plan === null) {
      return;
    }
    assertRunPlanTemplate(plan, 'UT');
    expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    const signatures = plan.steps.find((s) => s.id === 'collect_signatures');
    expect(signatures?.note?.ruleCitation).toBe('Utah Code 20A-9-406(3)');
    expect(signatures?.note?.quote).toContain('Section 20A-9-407, Section 20A-9-408, or both');
    // A state office candidate selects a personal campaign committee (20A-11-202(1)(a)(i)).
    const gov = rules.runPlan('governor', 'party_primary', '2026-06-01');
    const ids = gov?.steps.map((s) => s.id) ?? [];
    expect(ids.indexOf('register_committee')).toBe(ids.indexOf('prepare_declaration') + 1);
  });

  it('run plan for an unaffiliated filer', () => {
    const plan = rules.runPlan('state-house', 'independent', '2026-06-01');
    expect(plan).not.toBeNull();
    if (plan === null) {
      return;
    }
    assertRunPlanTemplate(plan, 'UT');
    expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    const signatures = plan.steps.find((s) => s.id === 'collect_signatures');
    expect(signatures?.note?.ruleCitation).toBe('Utah Code 20A-9-502(5)(a)');
  });

  it('no computed 2028 date in a fixture', () => {
    expect(JSON.stringify(UT_STATEWIDE_FIXTURES)).not.toMatch(/2027-1[12]-|2028-/);
  });
});

it('gives both legislative filing options and reserves the lieutenant governor alone for federal and constitutional offices', () => {
  const p = primary('2028-06-27', 'democratic');
  const g = general('2028-11-07');
  for (const candidate of [
    house,
    senatorB,
    governor,
    lieutenant,
    auditor,
    { ...house, schedule: 'ut_federal', officeTypeId: 'us-house' },
  ]) {
    const legislative = candidate.schedule === 'ut_legislature';
    for (const track of [...tracksOf(candidate, p), ...tracksOf(candidate, g)]) {
      expect(track.whereToFile?.value).toBe(
        legislative
          ? 'the lieutenant governor or the county clerk (for a multicounty district, the clerk in your county of residence)'
          : 'the lieutenant governor',
      );
      expect(track.whereToFile?.citation.sourceUrl).toBe(
        legislative
          ? 'https://le.utah.gov/xcode/Title20A/Chapter9/C20A-9-S101_2026050620260506.pdf'
          : 'https://le.utah.gov/xcode/Title20A/Chapter9/C20A-9_1800010118000101.pdf',
      );
    }
  }
  expect(
    only({ ...auditor, templateKey: 'unverified' }, p, 'party_primary').whereToFile,
  ).toBeNull();
  expect(only(house, general('2026-11-03'), 'independent').whereToFile?.citation.citation).toBe(
    'Utah Code 20A-9-101(6)(b)–(d)',
  );
});
