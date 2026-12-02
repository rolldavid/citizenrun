import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { OH_COUNTIES_FIXTURES } from '../../__fixtures__/oh/counties/index.ts';
import {
  CUYAHOGA_COUNCIL_DISTRICT_1,
  CUYAHOGA_COUNCIL_DISTRICT_2,
  SUMMIT_COUNCIL_DISTRICT,
} from '../../__fixtures__/oh/counties/offices.ts';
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
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { ohBaseRules } from './base.ts';
import { OH_COUNTY_CHARTER, ohCountiesPart } from './counties.ts';

const rules = partRulesForTest('OH', ohCountiesPart, (year) => ohBaseRules.holidays(year));
const composed = composeStateRules({
  state: 'OH',
  holidays: (year) => ohBaseRules.holidays(year),
  base: ohBaseRules,
  parts: [ohCountiesPart],
});

const suite: StateSuiteInput = {
  state: 'OH',
  rules,
  fixtures: OH_COUNTIES_FIXTURES,
  // The part declares no track set: its offices file on the base's oh_partisan, whose rules the
  // state test declares and fixtures.
  declaredRules: [],
  officialHosts: ['boe.cuyahogacounty.gov'],
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(fixture: typeof CUYAHOGA_COUNCIL_DISTRICT_1, id: string): OfficeRef {
  return fixtureOffice('OH', fixture, id);
}

function refs(contests: readonly ContestRef[]): ContestRef[] {
  return contests.map(({ date, kind, party }) => ({ date, kind, party }));
}

function electedYears(fixture: typeof CUYAHOGA_COUNCIL_DISTRICT_1): number[] {
  return [2024, 2025, 2026, 2027, 2028, 2029, 2030, 2031, 2032].filter(
    (year) => rules.contests({ office: office(fixture, 'years'), year }).length > 0,
  );
}

describe('Ohio counties family rules', () => {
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
    expect(ohCountiesPart.family).toBe('counties');
    for (const id of [...ohCountiesPart.schedules, ...ohCountiesPart.trackSets]) {
      expect(id.startsWith('oh_county_'), id).toBe(true);
    }
    expect(ohCountiesPart.schedules).toEqual([OH_COUNTY_CHARTER]);
    // Composed with the base, no id is declared twice and the base's ids are kept.
    expect(composed.schedules).toEqual([...ohBaseRules.schedules, OH_COUNTY_CHARTER]);
    expect(composed.trackSets).toEqual(ohBaseRules.trackSets);
  });

  it('one track of each kind', () => {
    // The part adds no track set; on the composed module a council contest takes the base's
    // oh_partisan tracks, one of each kind.
    expect(ohCountiesPart.trackSets).toEqual([]);
    const district = office(CUYAHOGA_COUNCIL_DISTRICT_1, 'tracks');
    const [democratic, , general] = composed.contests({ office: district, year: 2026 });
    for (const [contest, kinds] of [
      [democratic, ['party_primary', 'write_in']],
      [general, ['independent', 'write_in']],
    ] as const) {
      if (contest === undefined) {
        throw new Error('the first district has no 2026 contest');
      }
      const tracks = composed.filingTracks({ office: district, contest }).map((t) => t.track);
      expect([...tracks].sort()).toEqual([...kinds]);
    }
    if (democratic === undefined) {
      throw new Error('the first district has no 2026 primary');
    }
    // The base's 2026-primary.fixtures.ts: filing deadline 4:00 p.m., February 4, 2026.
    const primary = composed
      .filingTracks({ office: district, contest: democratic })
      .find((t) => t.track === 'party_primary');
    expect(primary?.closesOn.value).toBe('2026-02-04');
  });

  it('run plans pass the shared check', () => {
    // The part answers no run plan of its own; the composed module gives the base's.
    expect(ohCountiesPart.runPlanOfficeTypes).toEqual([]);
    expect(ohCountiesPart.runPlan('county-commission', 'party_primary', '2026-01-15')).toBeNull();
    for (const track of ['party_primary', 'independent'] as const) {
      const template = composed.runPlan('county-commission', track, '2026-01-15');
      expect(template).toEqual(ohBaseRules.runPlan('county-commission', track, '2026-01-15'));
      if (template === null) {
        throw new Error(`no ${track} run plan for a county council member`);
      }
      expect(() => {
        assertRunPlanTemplate(template, 'OH');
      }).not.toThrow();
    }
  });

  it("Cuyahoga's districts alternate as the charter's initial terms set them", () => {
    // Charter sec. 13.02: the odd districts first served four years from 2011 (elected 2010, then
    // 2014, 2018, 2022, 2026, 2030), the even districts two (elected 2010, then 2012, 2016, 2020,
    // 2024, 2028, 2032).
    expect(electedYears(CUYAHOGA_COUNCIL_DISTRICT_1)).toEqual([2026, 2030]);
    expect(electedYears(CUYAHOGA_COUNCIL_DISTRICT_2)).toEqual([2024, 2028, 2032]);
    const general = rules.contests({
      office: office(CUYAHOGA_COUNCIL_DISTRICT_1, 'g'),
      year: 2030,
    });
    expect(refs(general)).toEqual([
      { date: '2030-05-07', kind: 'primary', party: 'democratic' },
      { date: '2030-05-07', kind: 'primary', party: 'republican' },
      { date: '2030-11-05', kind: 'general', party: null },
    ]);
    expect(general.at(-1)?.dateCitation.citation).toContain('13.02');
    expect(general[0]?.dateCitation.citation).toBe('R.C. 3501.01(E)(1)');
  });

  it("Summit's districts are elected every fourth year from 1992", () => {
    // Charter sec. 3.01.1: 1992, so 2024, 2028 and 2032; a presidential year's primary in March.
    expect(electedYears(SUMMIT_COUNCIL_DISTRICT)).toEqual([2024, 2028, 2032]);
    const contests = rules.contests({ office: office(SUMMIT_COUNCIL_DISTRICT, 's'), year: 2028 });
    expect(refs(contests)).toEqual([
      { date: '2028-03-21', kind: 'primary', party: 'democratic' },
      { date: '2028-03-21', kind: 'primary', party: 'republican' },
      { date: '2028-11-07', kind: 'general', party: null },
    ]);
    expect(contests[0]?.dateCitation.citation).toBe('R.C. 3501.01(E)(2)');
    expect(contests.at(-1)?.dateCitation.citation).toBe('Summit County Charter sec. 3.01.1');
  });

  it('an office with no years of its own has no contest', () => {
    const other = {
      ...office(SUMMIT_COUNCIL_DISTRICT, 'other'),
      templateKey: 'summit-council-at-large',
    };
    expect(rules.contests({ office: other, year: 2026 })).toEqual([]);
    expect(() =>
      rules.contests({ office: office(SUMMIT_COUNCIL_DISTRICT, 'early'), year: 2023 }),
    ).toThrow(RangeError);
  });

  it('the canvass certifies by the twenty-first day', () => {
    const district = office(CUYAHOGA_COUNCIL_DISTRICT_2, 'canvass');
    const [primary, , general] = rules.contests({ office: district, year: 2028 });
    // R.C. 3505.32: 21 days after 21 March and 7 November 2028.
    expect(
      primary === undefined
        ? null
        : rules.certificationDate({ office: district, contest: primary }),
    ).toMatchObject({ value: '2028-04-11' });
    const certified =
      general === undefined
        ? null
        : rules.certificationDate({ office: district, contest: general });
    expect(certified?.value).toBe('2028-11-28');
    expect(certified?.citation.citation).toBe('R.C. 3505.32');
  });
});
