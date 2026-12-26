import { FieldMetaRowSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { holder, office, proof } from '../../bundle/testing/rows.ts';
import { OPENSTATES_PEOPLE_TARBALL } from '../../sources/openstates-executive.ts';
import { HOUSE_TERM, SENATE_TERM } from '../federal.ts';
import { termHistory } from './histories.ts';
import type { HistorySources, TermHistory } from './histories.ts';
import { termLimited } from './term-limited.ts';
import type { TermLimitedInput } from './term-limited.ts';
import { COUNCIL_2, HOUSE_1, TODAY } from './zz-derive.fixtures.ts';

const NOW = new Date('2027-03-20T12:00:00.000Z');
const HOLDER = holder(COUNCIL_2, 'legistar:zz-city:201', { since: '2025-01-01' });
const HISTORY_URL = 'https://webapi.legistar.com/v1/zz-city/Bodies/7/OfficeRecords';
const CHECKED = '2027-03-19T03:00:00.000Z';

function history(
  consecutive: number,
  lifetime: number,
  run: Partial<Pick<TermHistory, 'runStart' | 'shortRoles'>> = {},
): TermHistory {
  return {
    consecutive,
    lifetime,
    runStart: '2025-01-06',
    shortRoles: 0,
    sourceUrl: HISTORY_URL,
    checkedAt: CHECKED,
    ...run,
  };
}

function input(found: TermHistory | null, extra: Partial<TermLimitedInput> = {}): TermLimitedInput {
  return {
    today: TODAY,
    offices: [
      office(COUNCIL_2, {
        term_years: 2,
        term_limit_terms: 2,
        field_meta: { term_limit_terms: proof({ rule_citation: 'Fixture City Charter 2-1' }) },
      }),
    ],
    holders: [HOLDER],
    history: () => found,
    choiceDays: () => ['2026-11-03'],
    termStarts: new Map(),
    ...extra,
  };
}

function values(found: TermHistory | null, extra: Partial<TermLimitedInput> = {}) {
  return termLimited(input(found, extra), NOW).facts.map((fact) => fact.value);
}

describe('term-limited', () => {
  it('consecutive terms at the limit: true', () => {
    const out = termLimited(input(history(2, 2)), NOW);
    expect(out.facts.map((fact) => fact.value)).toEqual([true]);
    expect(out.counts).toEqual({ term_limited_true: 1 });
    expect(FieldMetaRowSchema.parse(out.facts[0]?.meta)).toEqual({
      source_url: HISTORY_URL,
      quote: null,
      confidence: 'low',
      checked_at: CHECKED,
      rule_citation: 'Fixture City Charter 2-1',
      derived: { rule: 'term_count', inputs: [COUNCIL_2] },
    });
  });

  it('lifetime plus one within the limit: false', () => {
    expect(values(history(1, 1))).toEqual([false]);
  });

  it('counts no part of a term as a whole one', () => {
    // Two-year terms after the elections of even years; today is in March 2027.
    expect(values(history(2, 2, { runStart: '2025-01-14' }))).toEqual([true]);
    expect(values(history(2, 2, { runStart: '2025-02-06' }))).toEqual([]);
    expect(values(history(2, 2, { runStart: '2025-10-10' }))).toEqual([]);
    expect(values(history(2, 2, { runStart: '2026-01-12' }))).toEqual([]);
    // The whole terms after the part of one reach the limit alone.
    expect(values(history(2, 2, { runStart: '2024-10-10' }))).toEqual([true]);
    expect(values(history(3, 3, { runStart: '2023-10-10' }))).toEqual([true]);
    // The next term counts from its first day.
    expect(values(history(2, 2, { runStart: '2025-01-14' }), { today: '2026-12-26' })).toEqual([]);
  });

  it('seats filled in different years: the fewest terms any of them can have had', () => {
    const four = (runStart: string) =>
      values(history(2, 2, { runStart }), {
        choiceDays: () => ['2024-11-05', '2026-11-03'],
        offices: [office(COUNCIL_2, { term_years: 4, term_limit_terms: 2 })],
      });
    expect(four('2023-01-10')).toEqual([]);
    expect(four('2019-01-08')).toEqual([true]);
  });

  it('when the run began, or when the terms of the seat begin, is not known: null', () => {
    const run = history(2, 2, { runStart: '2025-01-14' });
    expect(values({ ...run, runStart: null })).toEqual([]);
    expect(values(run, { choiceDays: () => [] })).toEqual([]);
    // One term more than the limit reaches it whenever the run began.
    expect(values(history(3, 3), { choiceDays: () => [] })).toEqual([true]);
    expect(values(history(3, 3, { shortRoles: 1 }), { choiceDays: () => [] })).toEqual([]);
    expect(values(history(4, 4, { shortRoles: 1 }), { choiceDays: () => [] })).toEqual([true]);
  });

  it('goes by the cited first day of a term where there is one, a few days either way', () => {
    const december = { month: 12, day: 1, nth_weekday: null, year_offset: 0 };
    const cited = { termStarts: new Map([[COUNCIL_2, december]]) };
    expect(values(history(2, 2, { runStart: '2024-12-01' }), cited)).toEqual([true]);
    expect(values(history(2, 2, { runStart: '2024-12-15' }), cited)).toEqual([true]);
    expect(values(history(2, 2, { runStart: '2024-12-16' }), cited)).toEqual([]);
    expect(
      values(history(2, 2, { runStart: '2024-12-01' }), { ...cited, today: '2026-11-30' }),
    ).toEqual([]);
  });

  it('lifetime at the limit but a break in between: null', () => {
    const out = termLimited(input(history(1, 2)), NOW);
    expect(out.facts).toEqual([]);
    expect(out.counts).toEqual({ term_limited_unknown: 1 });
  });

  it('Congress: false with medium confidence', () => {
    for (const [type, cited] of [
      ['us-house', HOUSE_TERM],
      ['us-senate', SENATE_TERM],
    ] as const) {
      const out = termLimited(
        {
          today: TODAY,
          offices: [office(HOUSE_1, { office_type_id: type, term_years: cited.value })],
          holders: [holder(HOUSE_1, 'bioguide:Z000001')],
          history: () => null,
          choiceDays: () => [],
          termStarts: new Map(),
        },
        NOW,
      );
      expect(out.facts.map((fact) => fact.value)).toEqual([false]);
      expect(FieldMetaRowSchema.parse(out.facts[0]?.meta)).toEqual({
        source_url: cited.source_url,
        quote: cited.quote,
        confidence: 'medium',
        checked_at: NOW.toISOString(),
        rule_citation: cited.citation,
        derived: { rule: 'term_count', inputs: [HOUSE_1] },
      });
    }
  });

  it('no cited limit: null', () => {
    expect(
      values(history(5, 5), {
        offices: [office(COUNCIL_2, { term_years: 2, term_limit_terms: null })],
      }),
    ).toEqual([]);
    // Nor with the term unknown, or with no history read.
    expect(
      values(history(5, 5), {
        offices: [office(COUNCIL_2, { term_years: null, term_limit_terms: 2 })],
      }),
    ).toEqual([]);
    expect(values(null)).toEqual([]);
  });

  it('a past holder gets no value', () => {
    expect(values(history(2, 2), { holders: [{ ...HOLDER, until: '2026-12-31' }] })).toEqual([]);
  });

  it('an Open States role spanning eight years with four-year terms counts two', () => {
    const id = 'ocd-person/00000000-0000-4000-8000-000000000001';
    const sources: HistorySources = {
      congress: null,
      openStates: {
        checkedAt: CHECKED,
        people: new Map([
          [
            id,
            {
              id,
              state: 'ZZ',
              roles: [
                { type: 'upper', district: '4', startDate: '2019-01-09', endDate: '2027-01-08' },
                { type: 'upper', district: '4', startDate: '2027-01-08', endDate: null },
              ],
            },
          ],
        ]),
      },
      legistar: new Map(),
    };
    expect(
      termHistory({ personKey: `openstates:${id}`, termYears: 4, today: TODAY }, sources),
    ).toEqual({
      consecutive: 3,
      lifetime: 3,
      runStart: '2019-01-09',
      shortRoles: 0,
      sourceUrl: OPENSTATES_PEOPLE_TARBALL,
      checkedAt: CHECKED,
    });
    // The eight-year role alone, ended before today: no current role, no history.
    const ended: HistorySources = {
      ...sources,
      openStates: {
        checkedAt: CHECKED,
        people: new Map([
          [
            id,
            {
              id,
              state: 'ZZ',
              roles: [
                { type: 'upper', district: '4', startDate: '2019-01-09', endDate: '2027-01-08' },
              ],
            },
          ],
        ]),
      },
    };
    expect(
      termHistory({ personKey: `openstates:${id}`, termYears: 4, today: TODAY }, ended),
    ).toBeNull();
    // The same role read on its last day counts two.
    expect(
      termHistory({ personKey: `openstates:${id}`, termYears: 4, today: '2027-01-08' }, ended),
    ).toMatchObject({ consecutive: 2, lifetime: 2 });
  });
});
