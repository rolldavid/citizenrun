import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { IL_COUNTIES_FIXTURES } from '../../__fixtures__/il/counties/index.ts';
import {
  COOK_BOARD_OF_REVIEW_1,
  COOK_BOARD_OF_REVIEW_2,
  COOK_BOARD_OF_REVIEW_3,
  COOK_COUNTY_BOARD,
} from '../../__fixtures__/il/counties/offices.ts';
import { composeStateRules } from '../../compose.ts';
import {
  checkCitesStatute,
  checkMatchesCalendar,
  checkOfficialSource,
  checkValidFrom,
  checkZoneProof,
  fixtureOffice,
} from '../../testing/check-fixtures.ts';
import type { StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef } from '../../types.ts';
import { ilBaseRules } from './base.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { IL_COUNTY_COOK_GENERAL, ilCountiesPart } from './counties.ts';

const rules = partRulesForTest('IL', ilCountiesPart, (year) => ilBaseRules.holidays(year));
const composed = composeStateRules({
  state: 'IL',
  holidays: (year) => ilBaseRules.holidays(year),
  base: ilBaseRules,
  parts: [ilCountiesPart],
});

const suite: StateSuiteInput = {
  state: 'IL',
  rules,
  fixtures: IL_COUNTIES_FIXTURES,
  // The part declares no track set: its offices file on the base's il_established_party, whose
  // rules the state test declares and fixtures.
  declaredRules: [],
  officialHosts: [
    'cookcountyclerkil.gov',
    'dekalbcountyclerkil.gov',
    'menardcountyil.gov',
    'ilga.gov',
  ],
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(fixture: typeof COOK_COUNTY_BOARD, id: string): OfficeRef {
  return fixtureOffice('IL', fixture, id);
}

function refs(contests: readonly ContestRef[]): ContestRef[] {
  return contests.map(({ date, kind, party }) => ({ date, kind, party }));
}

const ELECTED_2024: readonly ContestRef[] = [
  { date: '2024-03-19', kind: 'primary', party: 'democratic' },
  { date: '2024-03-19', kind: 'primary', party: 'republican' },
  { date: '2024-11-05', kind: 'general', party: null },
];

describe('Illinois counties family rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      expect(checkMatchesCalendar(suite)).toEqual([]);
      expect(checkCitesStatute(suite)).toEqual([]);
      expect(checkValidFrom(suite)).toEqual([]);
      expect(checkOfficialSource(suite)).toEqual([]);
    });
    expect(await checkZoneProof(suite)).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    expect(ilCountiesPart.family).toBe('counties');
    for (const id of [...ilCountiesPart.schedules, ...ilCountiesPart.trackSets]) {
      expect(id.startsWith('il_county_'), id).toBe(true);
    }
    expect(ilCountiesPart.schedules).toEqual([IL_COUNTY_COOK_GENERAL]);
    // Composed with the base, no id is declared twice and the base's ids are kept.
    expect(composed.schedules).toEqual([...ilBaseRules.schedules, IL_COUNTY_COOK_GENERAL]);
    expect(composed.trackSets).toEqual(ilBaseRules.trackSets);
  });

  it('one track of each kind', () => {
    // The part adds no track set; on the composed module a Cook board contest takes the base's
    // il_established_party tracks, one of each kind.
    expect(ilCountiesPart.trackSets).toEqual([]);
    const board = office(COOK_COUNTY_BOARD, 'cook-board-tracks');
    const [democratic, , general] = composed.contests({ office: board, year: 2026 });
    for (const [contest, kinds] of [
      [democratic, ['party_primary', 'write_in']],
      [general, ['independent', 'write_in']],
    ] as const) {
      if (contest === undefined) {
        throw new Error('the Cook board has no 2026 contest');
      }
      const tracks = composed.filingTracks({ office: board, contest }).map((t) => t.track);
      expect([...tracks].sort()).toEqual([...kinds]);
    }
  });

  it('run plans pass the shared check', () => {
    // The part answers no run plan of its own; the composed module gives the base's.
    expect(ilCountiesPart.runPlanOfficeTypes).toEqual([]);
    expect(ilCountiesPart.runPlan('county-commission', 'party_primary', '2026-01-15')).toBeNull();
    for (const track of ['party_primary', 'independent'] as const) {
      const template = composed.runPlan('county-commission', track, '2026-01-15');
      expect(template).toEqual(ilBaseRules.runPlan('county-commission', track, '2026-01-15'));
      if (template === null) {
        throw new Error(`no ${track} run plan for a county board member`);
      }
      expect(() => {
        assertRunPlanTemplate(template, 'IL');
      }).not.toThrow();
    }
  });

  it("the board of review's districts follow the decade's terms", () => {
    // 35 ILCS 200/5-5(c), worked by hand: all three in 2022; the first district 2026 and 2030
    // (terms of 4, 4 and 2 years), the second 2026 and 2028 (4, 2, 4), the third 2024 and 2028
    // (2, 4, 4); then all three again in 2032.
    const elected = (fixture: typeof COOK_COUNTY_BOARD) =>
      [2022, 2024, 2026, 2028, 2030, 2032].filter(
        (year) => rules.contests({ office: office(fixture, 'years'), year }).length > 0,
      );
    expect(elected(COOK_BOARD_OF_REVIEW_1)).toEqual([2022, 2026, 2030, 2032]);
    expect(elected(COOK_BOARD_OF_REVIEW_2)).toEqual([2022, 2026, 2028, 2032]);
    expect(elected(COOK_BOARD_OF_REVIEW_3)).toEqual([2022, 2024, 2028, 2032]);
    expect(
      refs(rules.contests({ office: office(COOK_BOARD_OF_REVIEW_3, 'bor3'), year: 2024 })),
    ).toEqual(ELECTED_2024);
  });

  it('the Cook board is elected every fourth year from 1978', () => {
    // 10 ILCS 5/2A-22: 1978 and every 4 years, so 2022, 2026, 2030 and none between.
    const board = office(COOK_COUNTY_BOARD, 'board');
    const years = [2022, 2023, 2024, 2025, 2026, 2027, 2028, 2029, 2030].filter(
      (year) => rules.contests({ office: board, year }).length > 0,
    );
    expect(years).toEqual([2022, 2026, 2030]);
    const general = rules.contests({ office: board, year: 2030 }).at(-1);
    expect(general?.date).toBe('2030-11-05');
    expect(general?.dateCitation.citation).toBe('10 ILCS 5/2A-22');
  });

  it('an office with no years of its own has no contest', () => {
    const other = { ...office(COOK_COUNTY_BOARD, 'other'), templateKey: 'county-board' };
    expect(rules.contests({ office: other, year: 2026 })).toEqual([]);
    expect(() =>
      rules.contests({ office: office(COOK_COUNTY_BOARD, 'early'), year: 2021 }),
    ).toThrow(RangeError);
  });

  it('the county canvass certifies the general election', () => {
    const board = office(COOK_COUNTY_BOARD, 'canvass');
    const [primary, , general] = rules.contests({ office: board, year: 2026 });
    if (primary === undefined || general === undefined) {
      throw new Error('the Cook board has no 2026 contests');
    }
    expect(rules.certificationDate({ office: board, contest: primary })).toBeNull();
    const certified = rules.certificationDate({ office: board, contest: general });
    // 21 days after 3 November 2026.
    expect(certified?.value).toBe('2026-11-24');
    expect(certified?.citation.citation).toBe('10 ILCS 5/22-1');
  });
});
