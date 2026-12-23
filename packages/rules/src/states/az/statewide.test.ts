// Arizona's statewide family part, run alone on the state's holidays (D-951). Every expected date is
// worked by hand from the cited sections and the published calendars, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { AZ_STATEWIDE_FIXTURES } from '../../__fixtures__/az/statewide/index.ts';
import {
  CORPORATION_COMMISSIONER,
  GOVERNOR,
  LIEUTENANT_GOVERNOR,
  MINE_INSPECTOR,
  REPRESENTATIVE,
  SENATOR,
  STATE_TREASURER,
} from '../../__fixtures__/az/statewide/offices.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { azHolidays } from './holidays.ts';
import { AZ_STATEWIDE_RUN_PLAN_TYPES, azStatewidePart } from './statewide.ts';

const rules = partRulesForTest('AZ', azStatewidePart, azHolidays);

/**
 * One declaration per (track set, track) the fixtures exercise.
 *
 * The nomination paper and petition window, for party candidates (16-311(A), 16-314(A)) and for
 * the nomination other than by primary (16-341(C)), runs from the 150th to the 120th day before
 * the primary, a Tuesday, so its first day is always a Saturday and its last a Monday. The 2026
 * calendar, the newest, prints the first day as Monday 23 February for Saturday 21 February, as
 * the 2022 calendar printed Monday 7 March for Saturday 5 March; the 2024 calendar printed
 * Saturday 2 March unmoved, earlier practice under D-962.
 *
 * The write-in nomination paper is due on the 40th day before the election to 30 March 2025 and on
 * the 60th after (16-312(B)): the 40th before a Tuesday is a Thursday and the 60th a Friday. The
 * primaries fall on 2 August 2022, 30 July 2024 and from 2026 on 18 to 24 July, and the general
 * elections on 2 to 8 November, so the days are Thursdays from 20 to 28 June and 23 to 29
 * September, and from 2026 Fridays from 19 to 25 May and 3 to 9 September. No holiday of 1-301
 * falls on them: its Friday holidays are only New Year's, Independence, Veterans' and Christmas
 * Day kept on the Friday before a Saturday (31 December, 3 July, 10 November, 24 December).
 */
const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'az.az_partisan.party_primary',
    trackSet: 'az_partisan',
    track: 'party_primary',
    rolled: {
      caseId: 'az-2026-primary-governor-window',
      field: 'opensOn',
      unrolled: '2026-02-21',
      direction: 'next_business_day',
    },
  },
  {
    id: 'az.az_partisan.independent',
    trackSet: 'az_partisan',
    track: 'independent',
    rolled: {
      caseId: 'az-2026-general-governor-independent',
      field: 'opensOn',
      unrolled: '2026-02-21',
      direction: 'next_business_day',
    },
  },
  {
    id: 'az.az_partisan.write_in',
    trackSet: 'az_partisan',
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The 60th day before a Tuesday election is a Friday from 19 to 25 May or 3 to 9 September (the 40th, to March 2025, a Thursday in late June or late September), and no Arizona holiday (1-301) falls on those days.',
    },
  },
];

runStateRulesSuite({
  state: 'AZ',
  rules,
  fixtures: AZ_STATEWIDE_FIXTURES,
  declaredRules,
  officialHosts: ['greenlee.az.gov', 'azleg.gov'],
  partisanOfficeTypes: [
    'governor',
    'statewide-executive-other',
    'secretary-of-state',
    'attorney-general',
    'state-treasurer',
    'utility-commission',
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
    state: 'AZ',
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

const governor = office(GOVERNOR);
const lieutenant = office(LIEUTENANT_GOVERNOR);
const treasurer = office(STATE_TREASURER);
const mine = office(MINE_INSPECTOR);
const commission = office(CORPORATION_COMMISSIONER);
const house = office(REPRESENTATIVE);
const senator = office(SENATOR);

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

describe('AZ statewide part', () => {
  // The fragment names each id: pipeline/stages/pilots/az.statewide.test.ts checks it.
  it('ids carry the family prefix', () => {
    const own = [...azStatewidePart.schedules, ...azStatewidePart.trackSets];
    expect(own).toEqual([
      'az_state_executive',
      'az_corp_comm',
      'az_legislature',
      'az_federal',
      'az_partisan',
    ]);
    for (const id of own) {
      expect(id.startsWith('az_'), id).toBe(true);
      // Another family's prefix would collide at registration.
      expect(id, id).not.toMatch(/^az_(county|muni|school|district|court|party)_/);
    }
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const fixture of AZ_STATEWIDE_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const kinds = tracksOf(office(fixtureCase.office), fixtureCase.contest).map(
            (t) => t.track,
          );
          expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
        }
      }
    });
  });

  it('the 2026 window opens on the next business day', async () => {
    await eachZone(() => {
      // The 2026 calendar: "Candidate Nomination Petitions & Papers February 23, 2026 – March 23,
      // 2026". 150 days before Tuesday 21 July 2026 is Saturday 21 February; the first business day
      // after it is Monday 23 February. 120 days before is Monday 23 March, 5:00 p.m. (16-311(E)).
      const t = only(treasurer, primary('2026-07-21', 'republican'), 'party_primary');
      expect([
        t.opensOn?.value,
        t.closesOn.value,
        t.closesTime?.value,
        t.petitionDue?.value,
      ]).toEqual(['2026-02-23', '2026-03-23', '17:00', '2026-03-23']);
      expect(t.opensOn?.citation.citation).toBe('A.R.S. 16-311(A)');
      expect(t.petitionDue?.citation.citation).toBe('A.R.S. 16-314(A)');
    });
  });

  it('the window is 150 to 120 days before the primary', async () => {
    await eachZone(() => {
      // 30 July 2024 less 150 days: 29 days of July back to 1 July, then June (30), May (31),
      // April (30) and 30 of March's 31 days reach 2 March 2024, a Saturday, which the rule moves
      // to Monday 4 March (the 2024 calendar printed 2 March unmoved). Less 120 days: 1 April 2024,
      // a Monday, the 2024 calendar's last day.
      const t = only(house, primary('2024-07-30', 'democratic'), 'party_primary');
      expect([t.opensOn?.value, t.closesOn.value]).toEqual(['2024-03-04', '2024-04-01']);
      // 2 August 2022 less 150 days is Saturday 5 March 2022 and less 120 Monday 4 April: the 2022
      // calendar prints 7 March and 4 April.
      const t2022 = only(senator, primary('2022-08-02', 'republican'), 'party_primary');
      expect([t2022.opensOn?.value, t2022.closesOn.value]).toEqual(['2022-03-07', '2022-04-04']);
    });
  });

  it('one-time primary dates are versions', async () => {
    await eachZone(() => {
      const primaryOf = (year: number) =>
        rules.contests({ office: house, year }).find((c) => c.kind === 'primary');
      // 2022: the first Tuesday in August (16-201 as Laws 2019, ch. 246 set it).
      expect(primaryOf(2022)?.date).toBe('2022-08-02');
      expect(primaryOf(2022)?.dateCitation.citation).toBe(
        'A.R.S. 16-201 (Laws 2019, ch. 246, sec. 2)',
      );
      // 2024: 30 July, set for that year only (Laws 2024, ch. 1, sec. 20); 16-201 gave 6 August.
      expect(primaryOf(2024)?.date).toBe('2024-07-30');
      expect(primaryOf(2024)?.dateCitation.citation).toBe('Laws 2024, ch. 1, sec. 20');
      // 2026 on: the second to last Tuesday in July (16-201 as Laws 2026, ch. 1 amended it):
      // 21 July 2026 (Tuesdays 7, 14, 21, 28) and 18 July 2028 (4, 11, 18, 25).
      expect(primaryOf(2026)?.date).toBe('2026-07-21');
      expect(primaryOf(2028)?.date).toBe('2028-07-18');
      expect(primaryOf(2026)?.dateCitation.citation).toBe('A.R.S. 16-201');
      expect(primaryOf(2026)?.dateCitation.validFrom).toBe('2026-02-06');
    });
  });

  it('the Corporation Commission has staggered seats', async () => {
    await eachZone(() => {
      // Two seats in 2022 and 2026, three in 2024 and 2028 (art. 15, sec. 1(B)): a contest every
      // even year; the seats up come from the office's stagger groups.
      expect(years(commission, 2022, 2029)).toEqual([2022, 2024, 2026, 2028]);
      expect(
        rules.contests({ office: commission, year: 2024 }).map((c) => [c.date, c.kind, c.party]),
      ).toEqual([
        ['2024-07-30', 'primary', 'democratic'],
        ['2024-07-30', 'primary', 'green'],
        ['2024-07-30', 'primary', 'libertarian'],
        ['2024-07-30', 'primary', 'no_labels'],
        ['2024-07-30', 'primary', 'republican'],
        ['2024-11-05', 'general', null],
      ]);
    });
  });

  it('elections follow the schedules', async () => {
    await eachZone(() => {
      // The executive officers and the Mine Inspector every fourth year from 1970 (art. 5, sec. 1;
      // art. 19); the Lieutenant Governor from 2026, at the general election only.
      expect(years(governor, 2022, 2031)).toEqual([2022, 2026, 2030]);
      expect(years(mine, 2022, 2031)).toEqual([2022, 2026, 2030]);
      expect(years(lieutenant, 2022, 2031)).toEqual([2026, 2030]);
      expect(rules.contests({ office: lieutenant, year: 2026 }).map((c) => c.kind)).toEqual([
        'general',
      ]);
      expect(years(senator, 2022, 2029)).toEqual([2022, 2024, 2026, 2028]);
      expect(years(house, 2022, 2029)).toEqual([2022, 2024, 2026, 2028]);
      // 2022 carries the Democratic and Republican ballots only (no 2022 list was read).
      expect(rules.contests({ office: house, year: 2022 }).map((c) => c.party)).toEqual([
        'democratic',
        'republican',
        null,
      ]);
    });
  });

  it('the running mate files nothing of its own', async () => {
    await eachZone(() => {
      expect(tracksOf(lieutenant, general('2026-11-03'))).toEqual([]);
    });
  });

  it('the nomination other than by primary', async () => {
    await eachZone(() => {
      // 16-341(C): the primary's window, for the general election ballot; the section states no hour.
      const t = only(governor, general('2026-11-03'), 'independent');
      expect([t.opensOn?.value, t.closesOn.value, t.petitionDue?.value, t.closesTime]).toEqual([
        '2026-02-23',
        '2026-03-23',
        '2026-03-23',
        null,
      ]);
    });
  });

  it('the write-in nomination paper', async () => {
    await eachZone(() => {
      // 16-312(B) from 31 March 2025: 5:00 p.m. on the 60th day before the election. 3 November
      // 2026 less 60 days is Friday 4 September; 21 July 2026 less 60 is Friday 22 May.
      const g = only(mine, general('2026-11-03'), 'write_in');
      expect([g.closesOn.value, g.closesTime?.value, g.closesOn.citation.citation]).toEqual([
        '2026-09-04',
        '17:00',
        'A.R.S. 16-312(B)',
      ]);
      expect(g.signatures?.value).toEqual({ kind: 'none' });
      expect(only(mine, primary('2026-07-21', 'green'), 'write_in').closesOn.value).toBe(
        '2026-05-22',
      );
      // To 30 March 2025 the 40th day (Laws 2021, ch. 318): 5 November 2024 less 40 is Thursday
      // 26 September.
      const g2024 = only(house, general('2024-11-05'), 'write_in');
      expect([g2024.closesOn.value, g2024.closesOn.citation.citation]).toEqual([
        '2024-09-26',
        'A.R.S. 16-312(B) (Laws 2021, ch. 318, sec. 1)',
      ]);
    });
  });

  it('uses the Secretary’s online write-in start, separately from counter service and party deadlines', () => {
    for (const [contest, date] of [
      [primary('2026-07-21', 'democratic'), '2026-02-21'],
      [general('2026-11-03'), '2026-06-06'],
      [primary('2028-07-18', 'republican'), '2028-02-19'],
      [general('2028-11-07'), '2028-06-10'],
    ] as const) {
      const result = only(house, contest, 'write_in');
      expect(result.opensOn?.value).toBe(date);
      expect(result.opensOn?.citation.quote).toContain('not earlier than one hundred fifty days');
      expect(result.petitionOpens).toBeNull();
    }
    expect(only(house, general('2024-11-05'), 'write_in').opensOn).toBeNull();
    expect(only(house, primary('2026-07-21', 'democratic'), 'party_primary').opensOn?.value).toBe(
      '2026-02-23',
    );
  });

  it('identifies the state filing officer on ordinary state and congressional routes only', () => {
    const p = primary('2028-07-18', 'democratic');
    const g = general('2028-11-07');
    for (const candidate of [
      senator,
      house,
      commission,
      { ...house, schedule: 'az_federal', officeTypeId: 'us-house' },
    ]) {
      for (const track of [...tracksOf(candidate, p), ...tracksOf(candidate, g)]) {
        expect(track.whereToFile?.value).toBe('the secretary of state');
        expect(track.whereToFile?.citation.citation).toContain('A.R.S. 16-311(E)');
        expect(track.whereToFile?.citation.quote).toContain(
          'shall be filed with the secretary of state',
        );
      }
      expect(only(candidate, g, 'independent').closesTime).toBeNull();
    }
    expect(tracksOf(lieutenant, g)).toEqual([]);
    const other = { ...house, jurisdictionKind: 'county' as const };
    expect(only(other, p, 'write_in').whereToFile).toBeNull();
    expect(only(other, p, 'write_in').opensOn).toBeNull();
  });

  it('a runoff follows its contest, and a runoff takes no filing', async () => {
    await eachZone(() => {
      // No runoff is held: the most votes nominate (16-645(A)) and elect (art. 5, sec. 1(B)).
      for (const year of [2022, 2024, 2026, 2028]) {
        const kinds = rules.contests({ office: governor, year }).map((c) => c.kind);
        expect(kinds.filter((k) => k === 'primary_runoff' || k === 'general_runoff')).toEqual([]);
      }
      expect(
        tracksOf(governor, { date: '2026-09-01', kind: 'primary_runoff', party: 'republican' }),
      ).toEqual([]);
      expect(
        tracksOf(governor, { date: '2026-12-01', kind: 'general_runoff', party: null }),
      ).toEqual([]);
    });
  });

  it('no closing hour without a source', async () => {
    await eachZone(() => {
      for (const t of [
        ...tracksOf(house, primary('2026-07-21', 'republican')),
        ...tracksOf(house, general('2026-11-03')),
      ]) {
        if (t.closesTime !== null) {
          expect(t.closesTime.value, t.track).toBe('17:00');
          expect(t.closesTime.citation.quote, t.track).toContain('5:00 p.m.');
        }
      }
    });
  });

  it('the canvass is the third Monday after the general election', () => {
    // 16-648(A) from 9 February 2024: Mondays after 3 November 2026 are 9, 16 and 23 November.
    const c = rules.certificationDate({ office: governor, contest: general('2026-11-03') });
    expect([c?.value, c?.citation.citation]).toEqual(['2026-11-23', 'A.R.S. 16-648(A)']);
    // 5 November 2024: 11, 18 and 25 November.
    expect(rules.certificationDate({ office: house, contest: general('2024-11-05') })?.value).toBe(
      '2024-11-25',
    );
    // The primary's canvass is due on or before a day, and 2022's text was the fourth Monday.
    expect(
      rules.certificationDate({ office: house, contest: primary('2026-07-21', 'republican') }),
    ).toBeNull();
    expect(rules.certificationDate({ office: house, contest: general('2022-11-08') })).toBeNull();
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
      for (const type of AZ_STATEWIDE_RUN_PLAN_TYPES) {
        for (const track of tracks) {
          const plan = rules.runPlan(type, track, '2026-12-01');
          if (plan === null) {
            continue;
          }
          assertRunPlanTemplate(plan, 'AZ');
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
      expect(checked).toBe(AZ_STATEWIDE_RUN_PLAN_TYPES.length * 4);
      // Run plan for a party-primary filer: the petition is filed with the nomination paper.
      const party = rules.runPlan('state-house', 'party_primary', '2026-12-01');
      const signatures = party?.steps.find((s) => s.id === 'collect_signatures');
      expect([signatures?.anchor, signatures?.note?.ruleCitation]).toEqual([
        'petition_due',
        'A.R.S. 16-314(A)',
      ]);
      const independentPlan = rules.runPlan('governor', 'independent', '2026-12-01');
      expect(
        independentPlan?.steps.find((s) => s.id === 'choose_ballot_line')?.note?.ruleCitation,
      ).toBe('A.R.S. 16-341(A)');
      // Before the primary date the plans follow, and for a type of another family: none.
      expect(rules.runPlan('state-house', 'party_primary', '2026-02-05')).toBeNull();
      expect(rules.runPlan('county-commission', 'party_primary', '2026-12-01')).toBeNull();
    });
  });
});

describe('AZ holidays', () => {
  it('lists the holidays of 1-301 with their observed days', () => {
    const days = (year: number) => azHolidays(year).holidays.map((h) => h.date);
    // 2026: Native American Day (Tuesday 2 June) observed Sunday 7 June; Independence Day a
    // Saturday, kept on Friday 3 July too (1-301(C)); Code Talkers Day (Friday 14 August) observed
    // Sunday 16 August; Constitution Day (Thursday 17 September) observed Sunday 13 September.
    expect(days(2026)).toEqual([
      '2026-01-01',
      '2026-01-19',
      '2026-02-16',
      '2026-05-10',
      '2026-05-25',
      '2026-06-07',
      '2026-06-21',
      '2026-07-03',
      '2026-07-04',
      '2026-08-02',
      '2026-08-16',
      '2026-09-07',
      '2026-09-13',
      '2026-10-12',
      '2026-11-11',
      '2026-11-26',
      '2026-12-25',
    ]);
    // 2023: New Year's Day a Sunday, kept on Monday 2 January too (1-301(B)).
    expect(days(2023).slice(0, 2)).toEqual(['2023-01-01', '2023-01-02']);
    // 1 January 2022 a Saturday: kept on Friday 31 December 2021 (1-301(C)).
    expect(days(2021)).toContain('2021-12-31');
    expect(() => azHolidays(2020)).toThrow(RangeError);
  });

  it('holidays carry citations', () => {
    for (const h of azHolidays(2026).holidays) {
      expect(h.citation.citation, h.name).toMatch(/^A\.R\.S\. 1-301\([A-F]\)$/);
      expect(h.citation.quote.length, h.name).toBeGreaterThan(10);
      expect(h.citation.sourceUrl).toBe('https://www.azleg.gov/ars/1/00301.htm');
    }
  });
});
