// Wyoming's statewide family part, run alone on the state's holidays (D-950). Every expected date is
// worked by hand from the cited sections and the published calendars, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { WY_STATEWIDE_FIXTURES } from '../../__fixtures__/wy/statewide/index.ts';
import {
  GOVERNOR,
  STATE_REPRESENTATIVE,
  STATE_TREASURER,
  senator,
} from '../../__fixtures__/wy/statewide/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/wy/statewide/offices.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { wyHolidays } from './holidays.ts';
import {
  WY_STATEWIDE_RUN_PLAN_TYPES,
  wyGeneralDay,
  wyPrimaryDay,
  wyStatewidePart,
} from './statewide.ts';

const rules = partRulesForTest('WY', wyStatewidePart, wyHolidays);

/**
 * One declaration per (track set, track) the fixtures exercise. The primary is the first Tuesday
 * after the third Monday in August (August 16 to 22), so the application opens 96 days before it on
 * a Thursday, May 12 to 18, and closes 81 days before it on a Friday, May 27 to June 2. The general
 * is the Tuesday after the first Monday in November (November 2 to 8), so the independent petition
 * is due seventy-one days before it on a Monday, August 23 to 29. W.S. 8-4-101 names no holiday on
 * any of those days (Memorial Day is the last Monday in May, Labor Day the first Monday in
 * September), so W.S. 22-2-110 never moves them.
 */
const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'wy.wy_partisan.party_primary',
    trackSet: 'wy_partisan',
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'The application opens on a Thursday, May 12 to 18, and closes on a Friday, May 27 to June 2 (96 and 81 days before the primary of August 16 to 22); W.S. 8-4-101 names no holiday on those days.',
    },
  },
  {
    id: 'wy.wy_partisan.independent',
    trackSet: 'wy_partisan',
    track: 'independent',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The petition is due seventy-one days before the general of November 2 to 8: a Monday, August 23 to 29. W.S. 8-4-101 names no holiday then; Labor Day is the first Monday in September.',
    },
  },
];

runStateRulesSuite({
  state: 'WY',
  rules,
  fixtures: WY_STATEWIDE_FIXTURES,
  declaredRules,
  officialHosts: ['sos.wyo.gov', 'wyoleg.gov'],
  // Every office of this family is nominated at a party primary (22-5-204) and may be nominated by
  // an independent petition (22-5-301).
  partisanOfficeTypes: [
    'governor',
    'secretary-of-state',
    'statewide-executive-other',
    'state-treasurer',
    'state-senate',
    'state-house',
  ],
  partyPrimaryExempt: false,
});

function office(partial: FixtureOffice): OfficeRef {
  return {
    state: 'WY',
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

const representative = office(STATE_REPRESENTATIVE);
const governor = office(GOVERNOR);
const treasurer = office(STATE_TREASURER);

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

describe('WY statewide part', () => {
  it('election days follow W.S. 22-2-104', () => {
    // The third Monday in August 2026 is the 17th; the first Monday in November the 2nd.
    expect([wyPrimaryDay(2026), wyGeneralDay(2026)]).toEqual(['2026-08-18', '2026-11-03']);
    expect([wyPrimaryDay(2024), wyGeneralDay(2024)]).toEqual(['2024-08-20', '2024-11-05']);
    expect([wyPrimaryDay(2028), wyGeneralDay(2028)]).toEqual(['2028-08-22', '2028-11-07']);
  });

  it('statewide officers in gubernatorial years', async () => {
    await eachZone(() => {
      // 22-2-105(a)(ii): 1974 and every fourth year: 2026, not 2024 or 2028.
      expect(years(treasurer, 2024, 2028)).toEqual([2026]);
      expect(dates(treasurer, 2026)).toEqual([
        '2026-08-18 primary democratic',
        '2026-08-18 primary republican',
        '2026-11-03 general null',
      ]);
      expect(years(governor, 2020, 2034)).toEqual([2022, 2026, 2030, 2034]);
    });
  });

  it('senate districts follow their groups', async () => {
    await eachZone(() => {
      // 28-2-117(b): the odd-numbered districts in 2022, the even-numbered in 2024; four years each.
      expect(years(office(senator('A')), 2020, 2030)).toEqual([2022, 2026, 2030]);
      expect(years(office(senator('B')), 2020, 2030)).toEqual([2020, 2024, 2028]);
      expect(dates(office(senator('B')), 2026)).toEqual([]);
      expect(years(office({ ...senator('A'), staggerGroup: null }), 2020, 2030)).toEqual([]);
      expect(years(representative, 2020, 2026)).toEqual([2020, 2022, 2024, 2026]);
    });
  });

  it('the major parties after the 2026 primary', () => {
    // The Secretary of State's list of political parties names the Constitution Party a major
    // party; every major party holds a primary (22-5-202).
    expect(dates(representative, 2028)).toEqual([
      '2028-08-22 primary constitution',
      '2028-08-22 primary democratic',
      '2028-08-22 primary republican',
      '2028-11-07 general null',
    ]);
  });

  it('the partisan filing period', async () => {
    await eachZone(() => {
      // 2026: 96 days before 18 August is Thursday 14 May, 81 days before it Friday 29 May.
      const [track] = rules.filingTracks({
        office: representative,
        contest: primary('2026-08-18', 'republican'),
      });
      expect(track?.track).toBe('party_primary');
      expect([track?.opensOn?.value, track?.closesOn.value]).toEqual(['2026-05-14', '2026-05-29']);
      expect(track?.closesOn.citation.citation).toBe('W.S. 22-5-209');
      expect(track?.fee?.value).toEqual({ kind: 'fixed', cents: 10_000 });
      expect(track?.whereToFile?.value).toBe('the Secretary of State');
      const [officer] = rules.filingTracks({
        office: governor,
        contest: primary('2030-08-20', 'democratic'),
      });
      // 2030: 96 days before 20 August is Thursday 16 May, 81 days Friday 31 May; $300 (22-5-208(a)(ii)).
      expect([officer?.opensOn?.value, officer?.closesOn.value]).toEqual([
        '2030-05-16',
        '2030-05-31',
      ]);
      expect(officer?.fee?.value).toEqual({ kind: 'fixed', cents: 30_000 });
    });
  });

  it('the independent petition', async () => {
    await eachZone(() => {
      // 2028: seventy-one days before 7 November is Monday 28 August; circulated from 1 January.
      const tracks = rules.filingTracks({ office: representative, contest: general('2028-11-07') });
      expect(tracks.map((t) => t.track)).toEqual(['independent']);
      const [petition] = tracks;
      expect(petition?.closesOn.value).toBe('2028-08-28');
      expect(petition?.petitionOpens?.value).toBe('2028-01-01');
      expect(petition?.signatures?.value).toEqual({
        kind: 'percent_of_votes',
        percent: 2,
        base: 'last_same_office',
      });
      // For U.S. House, 2% of the votes cast for representative in Congress is last_same_office.
      const [usHouse] = rules.filingTracks({
        office: office({
          templateKey: 'us-house',
          officeTypeId: 'us-house',
          jurisdictionKind: 'state',
          partisan: true,
          schedule: 'wy_state_even',
          trackSet: 'wy_partisan',
        }),
        contest: general('2026-11-03'),
      });
      expect(usHouse?.signatures?.value).toEqual({
        kind: 'percent_of_votes',
        percent: 2,
        base: 'last_same_office',
      });
      // Other statewide offices use 2% of the U.S. House vote, which has no rule kind.
      const [officer] = rules.filingTracks({ office: treasurer, contest: general('2026-11-03') });
      expect(officer?.closesOn.value).toBe('2026-08-24');
      expect(officer?.signatures).toBeNull();
      expect(officer?.fee?.value).toEqual({ kind: 'fixed', cents: 30_000 });
    });
  });

  it('no closing hour without a source', () => {
    // Primary filing closes at 5:00 PM per the Secretary of State's election calendar; independent
    // petitions carry no closing hour where no source states one.
    for (const fixtureCase of WY_STATEWIDE_FIXTURES.flatMap((f) => f.cases)) {
      for (const track of rules.filingTracks({
        office: office(fixtureCase.office),
        contest: fixtureCase.contest,
      })) {
        if (track.track === 'party_primary') {
          expect(track.closesTime?.value, fixtureCase.id).toBe('17:00');
          expect(track.closesTime?.citation.quote, fixtureCase.id).toContain('5:00 PM');
        } else {
          expect(track.closesTime, fixtureCase.id).toBeNull();
        }
      }
    }
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const fixtureCase of WY_STATEWIDE_FIXTURES.flatMap((f) => f.cases)) {
        const kinds = rules
          .filingTracks({ office: office(fixtureCase.office), contest: fixtureCase.contest })
          .map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
      // No write-in files before the election (22-16-106) and no runoff exists.
      for (const kind of ['primary_runoff', 'general_runoff', 'special', 'retention'] as const) {
        expect(
          rules.filingTracks({
            office: representative,
            contest: { date: '2026-11-03', kind, party: null },
          }),
        ).toEqual([]);
      }
    });
  });

  it('results have no fixed certification day', () => {
    // 22-16-118: "no later than the second Wednesday following the election", at the time the
    // Secretary of State sets.
    expect(
      rules.certificationDate({ office: governor, contest: general('2026-11-03') }),
    ).not.toBeNull();
  });

  it('holidays carry citations', async () => {
    await eachZone(() => {
      const calendar = wyHolidays(2026);
      for (const holiday of calendar.holidays) {
        expect(holiday.citation.citation).toMatch(/^W\.S\. 8-4-101/);
        expect(holiday.citation.quote.length).toBeGreaterThan(0);
      }
      expect(calendar.holidays.map((h) => h.date)).toEqual([
        '2026-01-01',
        '2026-01-19',
        '2026-02-16',
        '2026-05-25',
        '2026-07-04',
        '2026-09-07',
        '2026-11-11',
        '2026-11-26',
        '2026-12-25',
      ]);
      // 2027: Independence Day is a Sunday, so Monday 5 July is a legal holiday (8-4-101(b)); a
      // Saturday holiday moves nowhere (Christmas 2027).
      const days = wyHolidays(2027).holidays.map((h) => h.date);
      expect(days).toContain('2027-07-05');
      expect(days).not.toContain('2027-12-24');
      expect(days).not.toContain('2027-12-27');
      expect(() => wyHolidays(2018)).toThrow(RangeError);
    });
  });

  it('run plan for a party-primary filer and an independent filer', () => {
    const expected = [
      ['check_eligibility', 'always', null, []],
      ['choose_ballot_line', 'partisan', null, []],
      ['collect_signatures', 'signatures', 'closes_on', ['petition']],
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
        assertRunPlanTemplate(plan, 'WY');
        expect(plan.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual(expected);
        expect(plan.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
          'W.S. 22-5-307',
        );
        expect(plan.steps.find((s) => s.id === 'register_committee')?.note?.ruleCitation).toBe(
          'W.S. 22-25-101(b)',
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
    for (const officeTypeId of WY_STATEWIDE_RUN_PLAN_TYPES) {
      for (const track of tracks) {
        const plan = rules.runPlan(officeTypeId, track, '2026-02-01');
        if (plan !== null) {
          checked += 1;
          expect(() => {
            assertRunPlanTemplate(plan, 'WY');
          }).not.toThrow();
        }
      }
    }
    // Six office types, each with party_primary, independent and no track.
    expect(checked).toBe(6 * 3);
    expect(rules.runPlan('county-clerk', 'party_primary', '2026-02-01')).toBeNull();
    expect(rules.runPlan('governor', 'nonpartisan', '2026-02-01')).toBeNull();
    expect(rules.runPlan('governor', 'party_primary', '2019-12-31')).toBeNull();
  });

  it('ids carry the family prefix', () => {
    for (const id of [...wyStatewidePart.schedules, ...wyStatewidePart.trackSets]) {
      expect(id).toMatch(/^wy_[a-z0-9_]+$/);
      expect(id).not.toMatch(/^wy_(county|muni|school|district|court|party)_/);
    }
  });

  it('no computed date in a fixture', () => {
    // The state's first 2028 window in the wave dates is computed from statute (2028-01-01).
    const text = JSON.stringify(WY_STATEWIDE_FIXTURES);
    expect(text).not.toContain('2028-01-01');
    expect(text).not.toMatch(/2027-|2028-/);
  });
});
