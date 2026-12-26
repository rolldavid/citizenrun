import { describe, expect, it } from 'vitest';
import {
  CO_HOUSE_TERM_LIMITS_URL,
  CO_SENATE_TERM_LIMITS_URL,
  coloradoAssemblyOn,
  evaluateColoradoHalfTerm,
  isColoradoTermLimitsCurrent,
  parseColoradoAssemblyNumber,
  parseColoradoDate,
  parseColoradoTermLimitsTable,
} from './co-term-limits.ts';

describe('Colorado term-limits date and assembly guards', () => {
  it('parses verified Colorado sworn-in dates across slash, ISO, and month-name formats', () => {
    expect(parseColoradoDate('1/4/2019')).toBe('2019-01-04');
    expect(parseColoradoDate('01/13/2021')).toBe('2021-01-13');
    expect(parseColoradoDate('1/9/23')).toBe('2023-01-09');
    expect(parseColoradoDate('January 8, 2025')).toBe('2025-01-08');
    expect(parseColoradoDate('*2027-01-11*')).toBe('2027-01-11');
    expect(parseColoradoDate('2026-02-30')).toBeNull();
  });

  it('identifies active General Assembly across the January 11, 2027 handover', () => {
    expect(coloradoAssemblyOn('2019-01-04')).toBe(72);
    expect(coloradoAssemblyOn('2021-01-13')).toBe(73);
    expect(coloradoAssemblyOn('2023-01-09')).toBe(74);
    expect(coloradoAssemblyOn('2025-01-08')).toBe(75);
    expect(coloradoAssemblyOn('2027-01-10')).toBe(75);
    expect(coloradoAssemblyOn('2027-01-11')).toBe(76);

    expect(isColoradoTermLimitsCurrent({ assembly: 75 }, '2027-01-10')).toBe(true);
    // 75th General Assembly publication is stale once the 76th convenes on 2027-01-11.
    expect(isColoradoTermLimitsCurrent({ assembly: 75 }, '2027-01-11')).toBe(false);
    expect(isColoradoTermLimitsCurrent({ assembly: 76 }, '2027-01-11')).toBe(true);
    expect(isColoradoTermLimitsCurrent({ assembly: null }, '2026-12-25')).toBe(false);
  });

  it('extracts General Assembly numbers from headers', () => {
    expect(parseColoradoAssemblyNumber('75th General Assembly — Senate Term Limits')).toBe(75);
    expect(parseColoradoAssemblyNumber('Colorado House Term Limits (2027-2028)')).toBe(76);
  });

  it('applies the constitutional half-term rule for vacancy fills', () => {
    // Senate (4-year term): 2+ years counts as a full term; under 2 years does not.
    expect(evaluateColoradoHalfTerm('upper', '2025-01-08', '2027-01-11')).toBe(true);
    expect(evaluateColoradoHalfTerm('upper', '2025-06-01', '2027-01-11')).toBe(false);
    // House (2-year term): 1+ year counts as a full term; under 1 year does not.
    expect(evaluateColoradoHalfTerm('lower', '2026-01-05', '2027-01-11')).toBe(true);
    expect(evaluateColoradoHalfTerm('lower', '2026-06-01', '2027-01-11')).toBe(false);
    expect(evaluateColoradoHalfTerm('upper', null, '2027-01-11')).toBeNull();
  });
});

describe('parseColoradoTermLimitsTable', () => {
  it('parses Senate rows including sworn-in date, limit year, next election year, star vacancy fill, and star empty seat', () => {
    const sample = [
      'Colorado Senate Term Limits - 75th General Assembly',
      'District  Senator            Party  Sworn In    Term Limited  Next Election',
      '17        Fixture Alpha      D      1/4/2019    2026          2026',
      '21        Fixture Beta*      D      2/10/2024*  2032          2028',
      '29        Vacant*                                             2028',
      '31        *                                                   2026',
      '* Appointed or elected to fill a vacancy; counts if at least half a term.',
    ].join('\n');

    const parsed = parseColoradoTermLimitsTable(sample, 'upper');
    expect(parsed.assembly).toBe(75);
    expect(parsed.rows).toEqual([
      {
        chamber: 'upper',
        district: '17',
        memberName: 'Fixture Alpha',
        swornIn: '2019-01-04',
        termLimitYear: 2026,
        nextElectionYear: 2026,
        vacant: false,
        vacancyFill: false,
        sourceUrl: CO_SENATE_TERM_LIMITS_URL,
      },
      {
        chamber: 'upper',
        district: '21',
        memberName: 'Fixture Beta',
        swornIn: '2024-02-10',
        termLimitYear: 2032,
        nextElectionYear: 2028,
        vacant: false,
        vacancyFill: true,
        sourceUrl: CO_SENATE_TERM_LIMITS_URL,
      },
      {
        chamber: 'upper',
        district: '29',
        memberName: null,
        swornIn: null,
        termLimitYear: null,
        nextElectionYear: 2028,
        vacant: true,
        vacancyFill: false,
        sourceUrl: CO_SENATE_TERM_LIMITS_URL,
      },
      {
        chamber: 'upper',
        district: '31',
        memberName: null,
        swornIn: null,
        termLimitYear: null,
        nextElectionYear: 2026,
        vacant: true,
        vacancyFill: false,
        sourceUrl: CO_SENATE_TERM_LIMITS_URL,
      },
    ]);
  });

  it('parses House rows in <Member> <District> order and respects star-marked empty seats', () => {
    const sample = [
      'House of Representatives Term Limits (2027-2028)',
      'Representative    District  Sworn In    Term Limited',
      'Fixture Gamma     1         1/13/2021   2028',
      'Fixture Delta*    42        1/8/2025    2032',
      'Vacant*           65',
    ].join('\n');

    const parsed = parseColoradoTermLimitsTable(sample, 'lower');
    expect(parsed.assembly).toBe(76);
    expect(parsed.rows).toEqual([
      {
        chamber: 'lower',
        district: '1',
        memberName: 'Fixture Gamma',
        swornIn: '2021-01-13',
        termLimitYear: 2028,
        nextElectionYear: null,
        vacant: false,
        vacancyFill: false,
        sourceUrl: CO_HOUSE_TERM_LIMITS_URL,
      },
      {
        chamber: 'lower',
        district: '42',
        memberName: 'Fixture Delta',
        swornIn: '2025-01-08',
        termLimitYear: 2032,
        nextElectionYear: null,
        vacant: false,
        vacancyFill: true,
        sourceUrl: CO_HOUSE_TERM_LIMITS_URL,
      },
      {
        chamber: 'lower',
        district: '65',
        memberName: null,
        swornIn: null,
        termLimitYear: null,
        nextElectionYear: null,
        vacant: true,
        vacancyFill: false,
        sourceUrl: CO_HOUSE_TERM_LIMITS_URL,
      },
    ]);
  });
});
