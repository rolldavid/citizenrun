// California's statewide family part: the Board of Equalization's schedule, run alone on the
// registered module's holidays and composed with the registered module. Every expected date is
// worked by hand from Elections Code § 1000(d) and (e) and Cal. Const. art. XIII, § 17.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { CA_STATEWIDE_FIXTURES } from '../../__fixtures__/ca/statewide/index.ts';
import { BOARD_OF_EQUALIZATION } from '../../__fixtures__/ca/statewide/offices.ts';
import { composeStateRules } from '../../compose.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { OfficeRef } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { caBaseRules } from './base.ts';
import { CA_EQUALIZATION, caStatewidePart } from './statewide.ts';

const caHolidays = (year: number) => caBaseRules.holidays(year);
const alone = partRulesForTest('CA', caStatewidePart, caHolidays);
const composed = composeStateRules({
  state: 'CA',
  holidays: caHolidays,
  parts: [caStatewidePart],
  base: caBaseRules,
});

// The part has no track set, so no fixture case and no rule declaration: its fixtures state the
// years the Board's members are elected in.
runStateRulesSuite({
  state: 'CA',
  rules: alone,
  fixtures: CA_STATEWIDE_FIXTURES,
  declaredRules: [],
  officialHosts: ['sos.ca.gov', 'leginfo.legislature.ca.gov'],
  partisanOfficeTypes: [],
  partyPrimaryExempt: true,
});

const BOE: OfficeRef = {
  state: 'CA',
  countyGeoid: null,
  partisan: true,
  staggerGroup: null,
  payAnnualCents: 18444700,
  population: null,
  derivedCycle: null,
  termYears: 4,
  jurisdictionKind: 'state',
  ...BOARD_OF_EQUALIZATION,
};

const dates = (rules: typeof alone, year: number) =>
  rules.contests({ office: BOE, year }).map((c) => `${c.date} ${c.kind} ${String(c.party)}`);

describe('CA statewide part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      expect(dates(alone, 2024)).toEqual([]);
      expect(dates(alone, 2026)).toEqual(['2026-06-02 primary null', '2026-11-03 general null']);
    });
  });

  it('the members are elected in gubernatorial years only', async () => {
    await eachZone(() => {
      // Unfixtured years, worked by hand: the first Tuesday after the first Monday of June and of
      // November 2030 and 2034.
      expect(dates(alone, 2030)).toEqual(['2030-06-04 primary null', '2030-11-05 general null']);
      expect(dates(alone, 2034)).toEqual(['2034-06-06 primary null', '2034-11-07 general null']);
      for (const year of [2027, 2028, 2029, 2031, 2032]) {
        expect(dates(alone, year), String(year)).toEqual([]);
      }
      // The top-two primary never elects (D-329).
      expect(alone.contests({ office: BOE, year: 2030 }).map((c) => c.electsOutright)).toEqual([
        false,
        false,
      ]);
      expect(() => alone.contests({ office: BOE, year: 2018 })).toThrow(RangeError);
    });
  });

  it('results are final with the statement of the vote', async () => {
    await eachZone(() => {
      const general = { date: '2026-11-03', kind: 'general', party: null } as const;
      const certified = alone.certificationDate({ office: BOE, contest: general });
      expect(certified?.value).toBe('2026-12-11');
      expect(certified?.citation.citation).toBe('Cal. Elections Code § 15501(b)');
    });
  });

  it('ids carry the family prefix', () => {
    for (const id of [...caStatewidePart.schedules, ...caStatewidePart.trackSets]) {
      expect(id).toMatch(/^ca_/);
      expect(caBaseRules.schedules).not.toContain(id);
      expect(caBaseRules.trackSets).not.toContain(id);
    }
    expect(caStatewidePart.schedules).toEqual([CA_EQUALIZATION]);
    // Composed with the registered module, the schedule is the part's and every other id the base's.
    expect(composed.schedules).toEqual([...caBaseRules.schedules, CA_EQUALIZATION]);
    expect(composed.trackSets).toEqual(caBaseRules.trackSets);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      // The part writes no track set: the Board's members file on the base's voter-nominated
      // tracks, one nonpartisan and one write-in, at the 2026 primary (113th to 88th day, and the
      // 57th to the 14th day).
      expect(caStatewidePart.trackSets).toEqual([]);
      const primary = { date: '2026-06-02', kind: 'primary', party: null } as const;
      expect(alone.filingTracks({ office: BOE, contest: primary })).toEqual([]);
      expect(
        composed
          .filingTracks({ office: BOE, contest: primary })
          .map((t) => [t.track, t.opensOn?.value, t.closesOn.value]),
      ).toEqual([
        ['nonpartisan', '2026-02-09', '2026-03-06'],
        ['write_in', '2026-04-06', '2026-05-19'],
      ]);
      expect(dates(composed, 2026)).toEqual(['2026-06-02 primary null', '2026-11-03 general null']);
      expect(dates(composed, 2028)).toEqual([]);
    });
  });

  it('run plans pass the shared check', () => {
    // The part answers no run plan; the composed module gives the base's for the Board's type.
    expect(caStatewidePart.runPlanOfficeTypes).toEqual([]);
    expect(alone.runPlan('statewide-executive-other', 'nonpartisan', '2026-03-01')).toBeNull();
    const plan = composed.runPlan('statewide-executive-other', 'nonpartisan', '2026-03-01');
    expect(plan).not.toBeNull();
    if (plan !== null) {
      expect(() => {
        assertRunPlanTemplate(plan, 'CA');
      }).not.toThrow();
    }
    expect(plan).toEqual(
      caBaseRules.runPlan('statewide-executive-other', 'nonpartisan', '2026-03-01'),
    );
  });
});
