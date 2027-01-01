// Colorado's statewide family part, run alone on the state's holidays (D-951). Every expected date is
// worked by hand from the cited sections, the published calendars and the county candidate packet,
// never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { CO_STATEWIDE_FIXTURES } from '../../__fixtures__/co/statewide/index.ts';
import {
  GOVERNOR,
  LIEUTENANT_GOVERNOR,
  REPRESENTATIVE,
  SENATOR_GROUP_A,
  SENATOR_GROUP_B,
  STATE_TREASURER,
} from '../../__fixtures__/co/statewide/offices.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { coHolidays } from './holidays.ts';
import { CO_STATEWIDE_RUN_PLAN_TYPES, coStatewidePart } from './statewide.ts';

const rules = partRulesForTest('CO', coStatewidePart, coHolidays);

/**
 * One declaration per (track set, track) the fixtures exercise.
 *
 * The party petition's last day is the third Tuesday in March to 6 August 2024, and from 7 August
 * 2024 the later of that Tuesday and the 75th day after the first business day in January
 * (1-4-801(5)(a)), extended off a weekend or holiday (1-1-106(4)). The later date's weekday varies,
 * and no published calendar searched (2022, 2024, 2026) shows it moved. The first year after 2028
 * whose 75th day falls on a weekend and after the third Tuesday is 2038: 1 January 2038 is a
 * Friday, so the first business day is Monday 4 January; its 75th day after is Saturday 20 March,
 * later than the third Tuesday, 16 March; 1-1-106(4) moves it to Monday 22 March.
 *
 * The unaffiliated petition is due on the 117th day before the general election (1-4-802(1)(f)(I)):
 * the general election falls on 2 to 8 November, a Tuesday, so the day is a Thursday from 8 to 14
 * July, when no holiday of 24-11-101 falls. The write-in affidavit is due on the 67th day before
 * the primary (the last Tuesday in June, 24 to 30 June), a Friday from 18 to 24 April, or the 110th
 * before the general election, a Thursday from 15 to 21 July (1-4-1102(1)); no holiday of
 * 24-11-101 falls on either.
 */
const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'co.co_major_party.party_primary',
    trackSet: 'co_major_party',
    track: 'party_primary',
    rolled: {
      published: false,
      fields: [
        { field: 'closesOn', weekday: null },
        { field: 'petitionDue', weekday: null },
      ],
      direction: 'next_business_day',
      searchedYears: [2022, 2024, 2026],
      rollCase: { year: 2038, field: 'closesOn', unrolled: '2038-03-20', expected: '2038-03-22' },
      reason:
        'The later of the third Tuesday in March and the 75th day after the first business day in January moves off a weekend under 1-1-106(4); the 2022, 2024 and 2026 published dates (15 March, 19 March, 18 March) fell on business days.',
    },
  },
  {
    id: 'co.co_major_party.independent',
    trackSet: 'co_major_party',
    track: 'independent',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        'The 117th day before the general election (2 to 8 November) is a Thursday from 8 to 14 July, and no Colorado legal holiday (24-11-101) falls in that range.',
    },
  },
  {
    id: 'co.co_major_party.write_in',
    trackSet: 'co_major_party',
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The 67th day before the primary is a Friday from 18 to 24 April and the 110th before the general election a Thursday from 15 to 21 July; no Colorado legal holiday (24-11-101) falls in either range.',
    },
  },
];

runStateRulesSuite({
  state: 'CO',
  rules,
  fixtures: CO_STATEWIDE_FIXTURES,
  declaredRules,
  officialHosts: ['coloradosos.gov', 'fremontcountyco.gov', 'elbertcounty-co.gov', 'olls.info'],
  // The Lieutenant Governor (statewide-executive-other) is named by the governor candidate, not at
  // a primary (1-4-502(3)(a)); its case is below.
  partisanOfficeTypes: [
    'governor',
    'secretary-of-state',
    'attorney-general',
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
    state: 'CO',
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
const treasurer = office(STATE_TREASURER);
const lieutenant = office(LIEUTENANT_GOVERNOR);
const trustee = office({
  templateKey: 'pera-trustee-school-division',
  officeTypeId: 'pension-board',
  schedule: 'co_pension_board',
  trackSet: 'co_pension_trustee',
  partisan: null,
});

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

describe('CO statewide part', () => {
  // The fragment names each id: pipeline/stages/pilots/co.statewide.test.ts checks it.
  it('ids carry the family prefix', () => {
    const own = [...coStatewidePart.schedules, ...coStatewidePart.trackSets];
    for (const id of own) {
      expect(id.startsWith('co_'), id).toBe(true);
      // Another family's prefix would collide at registration.
      expect(id, id).not.toMatch(/^co_(county|muni|school|district|court|party)_/);
    }
    expect(new Set(own).size).toBe(own.length);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const fixture of CO_STATEWIDE_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const kinds = tracksOf(office(fixtureCase.office), fixtureCase.contest).map(
            (t) => t.track,
          );
          expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
        }
      }
    });
  });

  it('the major-party petition route', async () => {
    await eachZone(() => {
      // 1-4-801(5)(a) from 7 August 2024: 2 January 2026 the first business day (1 January is New
      // Year's day); its 75th day after, 18 March, is later than the third Tuesday, 17 March.
      const contest = primary('2026-06-30', 'republican');
      const kinds = tracksOf(treasurer, contest).map((t) => t.track);
      expect(kinds.filter((k) => k === 'party_primary')).toHaveLength(1);
      const t = only(treasurer, contest, 'party_primary');
      expect([
        t.opensOn,
        t.petitionOpens?.value,
        t.petitionDue?.value,
        t.closesOn.value,
        t.closesTime,
      ]).toEqual([null, '2026-01-02', '2026-03-18', '2026-03-18', null]);
      expect(t.closesOn.citation.citation).toBe('C.R.S. 1-4-801(5)(a)');
      // 2028: 1 January a Saturday, 3 January the first business day, its 75th day after Saturday
      // 18 March; the third Tuesday, 21 March, is later.
      const t2028 = only(house, primary('2028-06-27', 'democratic'), 'party_primary');
      expect([t2028.petitionOpens?.value, t2028.closesOn.value]).toEqual([
        '2028-01-03',
        '2028-03-21',
      ]);
      // 2038: the 75th day after Monday 4 January is Saturday 20 March, moved to Monday 22 March.
      expect(only(house, primary('2038-06-29', 'democratic'), 'party_primary').closesOn.value).toBe(
        '2038-03-22',
      );
    });
  });

  it('the 2021 text governs to August 2024', async () => {
    await eachZone(() => {
      const t = only(house, primary('2024-06-25', 'republican'), 'party_primary');
      expect([t.petitionOpens?.value, t.closesOn.value]).toEqual(['2024-01-16', '2024-03-19']);
      expect(t.closesOn.citation.quote).toContain('third Tuesday in March.');
    });
  });

  it('the running mate has no primary track and a convention-style run plan', async () => {
    await eachZone(() => {
      expect(rules.contests({ office: lieutenant, year: 2026 })).toEqual([
        expect.objectContaining({ date: '2026-11-03', kind: 'general', party: null }),
      ]);
      expect(tracksOf(lieutenant, primary('2026-06-30', 'republican'))).toEqual([]);
      expect(rules.runPlan('statewide-executive-other', 'party_primary', '2026-12-01')).toBeNull();
      const plan = rules.runPlan('statewide-executive-other', null, '2026-12-01');
      expect(plan).not.toBeNull();
      if (plan !== null) {
        assertRunPlanTemplate(plan, 'CO');
        const ballot = plan.steps.find((s) => s.id === 'choose_ballot_line');
        expect(ballot?.note?.ruleCitation).toBe('C.R.S. 1-4-502(3)(a)');
        expect(ballot?.note?.quote).toContain("made by the party's candidate for governor");
      }
    });
  });

  it('unaffiliated candidates file their own way', async () => {
    await eachZone(() => {
      // 1-4-802(1)(f)(I): 5 p.m. on the 117th day before the general election from 1 June 2026.
      const t = only(governor, general('2026-11-03'), 'independent');
      expect([t.petitionOpens?.value, t.closesOn.value, t.closesTime?.value]).toEqual([
        '2026-05-14',
        '2026-07-09',
        '17:00',
      ]);
      // The 2024 calendar states no hour.
      expect(only(house, general('2024-11-05'), 'independent').closesTime).toBeNull();
      // The running mate is on the governor candidate's petition (1-4-802(1)(b)).
      expect(only(lieutenant, general('2026-11-03'), 'independent').closesOn.value).toBe(
        '2026-07-09',
      );
    });
  });

  it('write-in deadlines', async () => {
    await eachZone(() => {
      // 1-4-1102(1): 67 days before the 2028 primary (27 June) is Friday 21 April; 110 before the
      // 2028 general election (7 November) is Thursday 20 July.
      const primaryWriteIn = only(house, primary('2028-06-27', 'republican'), 'write_in');
      expect(primaryWriteIn.closesOn.value).toBe('2028-04-21');
      expect(primaryWriteIn.signatures?.value).toEqual({ kind: 'none' });
      const generalWriteIn = only(house, general('2028-11-07'), 'write_in');
      expect(generalWriteIn.closesOn.value).toBe('2028-07-20');
      expect(generalWriteIn.signatures?.value).toEqual({ kind: 'none' });
    });
  });

  it('elections follow the schedules', async () => {
    await eachZone(() => {
      expect(years(governor, 2022, 2031)).toEqual([2022, 2026, 2030]);
      expect(years(senatorA, 2024, 2031)).toEqual([2026, 2030]);
      expect(years(senatorB, 2024, 2031)).toEqual([2024, 2028]);
      expect(years(house, 2024, 2029)).toEqual([2024, 2026, 2028]);
      // The last Tuesday in June (1-4-101(1)) with the major parties before 2026.
      expect(
        rules.contests({ office: house, year: 2024 }).map((c) => [c.date, c.kind, c.party]),
      ).toEqual([
        ['2024-06-25', 'primary', 'democratic'],
        ['2024-06-25', 'primary', 'republican'],
        ['2024-11-05', 'general', null],
      ]);
    });
  });

  it('the pension trustees have no contest and no track', async () => {
    await eachZone(() => {
      // 24-51-203(2)(a): the board sets the time and manner of the trustees' elections.
      expect(years(trustee, 2022, 2030)).toEqual([]);
      expect(tracksOf(trustee, general('2026-11-03'))).toEqual([]);
    });
  });

  it('returns the verified 2026 general certification date and null for other elections', () => {
    const cert2026 = rules.certificationDate({ office: governor, contest: general('2026-11-03') });
    expect(cert2026?.value).toBe('2026-11-27');
    expect(cert2026?.citation.sourceUrl).toContain('PR20261127GeneralCertified.html');
    expect(
      rules.certificationDate({ office: governor, contest: general('2028-11-07') }),
    ).toBeNull();
  });

  it('run plans pass the shared check', async () => {
    await eachZone(() => {
      const tracks: readonly (TrackKind | null)[] = [
        'party_primary',
        'independent',
        'write_in',
        null,
      ];
      let checked = 0;
      for (const type of CO_STATEWIDE_RUN_PLAN_TYPES) {
        for (const track of tracks) {
          const plan = rules.runPlan(type, track, '2026-12-01');
          if (plan === null) {
            continue;
          }
          assertRunPlanTemplate(plan, 'CO');
          expect(plan.steps.map((s) => s.id)).toEqual([
            'check_eligibility',
            'choose_ballot_line',
            'collect_signatures',
            'prepare_declaration',
            'pay_filing_fee',
            'file_paperwork',
            'confirm_on_ballot',
          ]);
          checked += 1;
        }
      }
      expect(checked).toBe(CO_STATEWIDE_RUN_PLAN_TYPES.length * 4 - 1);
      // The major party filer's signatures step quotes the section offering both routes.
      const party = rules.runPlan('state-house', 'party_primary', '2026-12-01');
      const signatures = party?.steps.find((s) => s.id === 'collect_signatures');
      expect([signatures?.anchor, signatures?.note?.ruleCitation]).toEqual([
        'petition_due',
        'C.R.S. 1-4-102',
      ]);
      expect(signatures?.note?.quote).toContain(
        'by certificate of designation by assembly or by petition',
      );
      const unaffiliatedPlan = rules.runPlan('governor', 'independent', '2026-12-01');
      expect(
        unaffiliatedPlan?.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation,
      ).toBe('C.R.S. 1-4-802(1)(f)(I)');
      // Before the last quoted text came into force, and for a type of another family: none.
      expect(rules.runPlan('state-house', 'party_primary', '2026-05-31')).toBeNull();
      expect(rules.runPlan('county-commission', 'party_primary', '2026-12-01')).toBeNull();
    });
  });
});

describe('CO holidays', () => {
  it('lists the legal holidays of 24-11-101 with the Sunday rule', () => {
    const days = (year: number) => coHolidays(year).holidays.map((h) => h.date);
    // 2026: Juneteenth a Friday, Independence day a Saturday (not moved), Cabrini day 5 October.
    expect(days(2026)).toEqual([
      '2026-01-01',
      '2026-01-19',
      '2026-02-16',
      '2026-05-25',
      '2026-06-19',
      '2026-07-04',
      '2026-09-07',
      '2026-10-05',
      '2026-11-11',
      '2026-11-26',
      '2026-12-25',
    ]);
    // 2023: New Year's day a Sunday, kept on Monday 2 January too (24-11-101(2)).
    expect(days(2023).slice(0, 2)).toEqual(['2023-01-01', '2023-01-02']);
    // Juneteenth from 2 May 2022 (SB 22-139): 19 June 2022 a Sunday, so 20 June too.
    expect(days(2022)).toContain('2022-06-20');
    expect(days(2021)).not.toContain('2021-06-19');
    expect(() => coHolidays(2020)).toThrow(RangeError);
  });
});

it('assigns state petition and write-in filings without merging their windows or including running mates', () => {
  const date = general('2028-11-07');
  const independent = only(house, date, 'independent');
  const writeIn = only(house, date, 'write_in');
  expect(independent.whereToFile?.value).toBe('Colorado Secretary of State');
  expect(independent.whereToFile?.citation.citation).toBe('C.R.S. 1-4-907');
  expect(writeIn.whereToFile?.citation.citation).toBe('C.R.S. 1-4-1101(1)');
  expect(writeIn.opensOn).toBeNull();
  expect(only(lieutenant, general('2030-11-05'), 'independent').whereToFile).toBeNull();
});
