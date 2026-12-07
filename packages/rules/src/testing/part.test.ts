import { describe, expect, it } from 'vitest';
import type { StateRulesPart } from '../compose.ts';
import { federalHolidays, roll } from '../dates.ts';
import type { Citation, OfficeRef } from '../types.ts';
import { federalHolidayCalendar, partRulesForTest } from './part.ts';

const CITE: Citation = {
  citation: 'ZZ Fixture Code 1',
  sourceUrl: 'https://example.test/zz/code',
  quote: 'Fixture text 1.',
  validFrom: '2000-01-01',
  validTo: null,
};

const PART: StateRulesPart = {
  family: 'counties',
  schedules: ['zz_county_general'],
  trackSets: ['zz_county_filing'],
  runPlanOfficeTypes: [],
  contests: ({ year }) =>
    year === 2026
      ? [
          {
            date: '2026-11-03',
            kind: 'general',
            party: null,
            dateCitation: CITE,
            electsOutright: false,
          },
        ]
      : [],
  filingTracks: () => [],
  // 2026-07-04 is a Saturday; the federal list observes Independence Day on Friday 2026-07-03.
  certificationDate: (_input, holidays) => ({
    value: roll('2026-07-03', 'next_business_day', holidays(2026)),
    citation: CITE,
  }),
  runPlan: () => null,
};

const OFFICE: OfficeRef = {
  state: 'ZZ',
  templateKey: 'sheriff',
  officeTypeId: 'sheriff',
  jurisdictionKind: 'county',
  countyGeoid: null,
  partisan: true,
  schedule: 'zz_county_general',
  trackSet: 'zz_county_filing',
  staggerGroup: null,
  termYears: 4,
  payAnnualCents: null,
  population: null,
  derivedCycle: null,
};

describe('partRulesForTest', () => {
  it('a part runs alone with federal holidays', () => {
    const rules = partRulesForTest('ZZ', PART);
    expect(rules.state).toBe('ZZ');
    expect(rules.holidays(2026)).toEqual({
      state: 'ZZ',
      year: 2026,
      holidays: federalHolidays(2026),
    });
    expect(rules.schedules).toEqual(['zz_county_general']);
    expect(rules.contests({ office: OFFICE, year: 2026 }).map((c) => c.date)).toEqual([
      '2026-11-03',
    ]);
    expect(rules.contests({ office: OFFICE, year: 2027 })).toEqual([]);
    const contest = { date: '2026-11-03', kind: 'general' as const, party: null };
    expect(rules.certificationDate({ office: OFFICE, contest })?.value).toBe('2026-07-06');
  });

  it('a part runs with the holidays it is given', () => {
    const none = (year: number) => ({ state: 'ZZ', year, holidays: [] });
    const rules = partRulesForTest('ZZ', PART, none);
    expect(rules.holidays(2026).holidays).toEqual([]);
    const contest = { date: '2026-11-03', kind: 'general' as const, party: null };
    expect(rules.certificationDate({ office: OFFICE, contest })?.value).toBe('2026-07-03');
  });

  it('federalHolidayCalendar is the federal list for the state', () => {
    expect(federalHolidayCalendar('IL')(2027)).toEqual({
      state: 'IL',
      year: 2027,
      holidays: federalHolidays(2027),
    });
  });
});
