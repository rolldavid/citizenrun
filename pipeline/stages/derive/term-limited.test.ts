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

function history(consecutive: number, lifetime: number): TermHistory {
  return { consecutive, lifetime, sourceUrl: HISTORY_URL, checkedAt: CHECKED };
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
