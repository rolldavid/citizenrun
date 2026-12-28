import { FieldMetaRowSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { office } from '../../bundle/testing/rows.ts';
import type { Fact } from '../../lib/facts.ts';
import { vacancies, vacancyQuote } from './vacancies.ts';
import type { StatedVacancy } from './vacancies.ts';
import {
  CITY_PROCESSED,
  CITY_RECORDS,
  COUNCIL_4,
  TODAY,
  cityState,
  vacancyRow,
} from './zz-derive.fixtures.ts';

const QUOTE = 'Vacant, Council Member District 4, 2027-02-01 to ';
const AT_LARGE = 'zz-a-city-council-at-large';

function stated(
  extra: Partial<StatedVacancy['row']> = {},
  quote: string | null = QUOTE,
): StatedVacancy {
  return { row: { ...vacancyRow, ...extra }, quote };
}

const NOTICE: Fact = {
  table: 'offices',
  key: COUNCIL_4,
  field: 'vacant_seats_up_next',
  value: 1,
  evidence: {
    kind: 'page',
    value: 1,
    source_url: 'https://example.test/zz/council-notice',
    quote: 'The District 4 seat is vacant.',
    rule_citation: null,
    checked_at: '2027-03-10T00:00:00.000Z',
  },
  origin: 's06-extract',
};

describe('stated vacancies', () => {
  it('a Legistar vacant record on a single-seat office gives 1', () => {
    const out = vacancies({
      offices: [office(COUNCIL_4, { seats_up_next: 1 })],
      legistar: [stated()],
      stage6: [],
    });
    expect(out.facts).toHaveLength(1);
    const [fact] = out.facts;
    expect(fact).toMatchObject({
      table: 'offices',
      key: COUNCIL_4,
      field: 'vacant_seats_up_next',
      value: 1,
      origin: 's10-derive',
      evidence: { kind: 'dataset', source_url: CITY_RECORDS, quote: QUOTE },
    });
    // A stated vacancy is not derived: medium, with no derived mark.
    expect(FieldMetaRowSchema.parse(fact?.meta)).toEqual({
      source_url: CITY_RECORDS,
      quote: QUOTE,
      confidence: 'medium',
      checked_at: CITY_PROCESSED,
    });
    expect(out.counts).toEqual({ vacancies: 1 });
  });

  it('the quote is the line of the stored vacant record or the explicit directory quote', () => {
    const states = new Map([['zz-city', cityState()]]);
    expect(vacancyQuote(vacancyRow, states, TODAY)).toBe(QUOTE);
    expect(vacancyQuote({ ...vacancyRow, start: '2027-02-02' }, states, TODAY)).toBeNull();
    expect(vacancyQuote(vacancyRow, new Map(), TODAY)).toBeNull();
    expect(
      vacancyQuote(
        {
          ...vacancyRow,
          source_url: 'https://example.test/municipal-directory',
          quote: 'Town Council Seat 2 — Vacant',
        },
        new Map(),
        TODAY,
      ),
    ).toBe('Town Council Seat 2 — Vacant');
  });

  it('an at-large office with every seat up counts each stated vacancy', () => {
    const out = vacancies({
      offices: [office(AT_LARGE, { seats: 5, body_size: 5, seats_up_next: 5 })],
      legistar: [
        stated({ office_key: AT_LARGE, seat_label: 'Position 1' }),
        stated({ office_key: AT_LARGE, seat_label: 'Position 4' }),
      ],
      stage6: [],
    });
    expect(out.facts.map((fact) => fact.value)).toEqual([2]);
    // Capped by the seats up next.
    const capped = vacancies({
      offices: [office(AT_LARGE, { seats: 1, seats_up_next: 0 })],
      legistar: [stated({ office_key: AT_LARGE })],
      stage6: [],
    });
    expect(capped.facts.map((fact) => fact.value)).toEqual([0]);
  });

  it('an at-large office with a stagger is vacancy_seat_unknown', () => {
    const out = vacancies({
      offices: [office(AT_LARGE, { seats: 5, body_size: 5, seats_up_next: 3 })],
      legistar: [stated({ office_key: AT_LARGE })],
      stage6: [],
    });
    expect(out.facts).toEqual([]);
    expect(out.counts).toEqual({ vacancy_seat_unknown: 1 });
    // So is any office whose seats up next are not known.
    expect(
      vacancies({ offices: [office(COUNCIL_4)], legistar: [stated()], stage6: [] }).counts,
    ).toEqual({ vacancy_seat_unknown: 1 });
  });

  it('a stage 6 fact passes through', () => {
    const out = vacancies({
      offices: [office(COUNCIL_4, { seats_up_next: 1 })],
      legistar: [],
      stage6: [NOTICE],
    });
    expect(out.facts).toEqual([
      {
        ...NOTICE,
        origin: 's10-derive',
        meta: {
          source_url: NOTICE.evidence.source_url,
          quote: NOTICE.evidence.quote,
          confidence: 'medium',
          checked_at: NOTICE.evidence.checked_at,
        },
      },
    ]);
  });

  it('a record line that is not kept gives no Legistar proof, and is counted', () => {
    const out = vacancies({
      offices: [office(COUNCIL_4, { seats_up_next: 1 })],
      legistar: [stated({}, null)],
      stage6: [],
    });
    expect(out.facts).toEqual([]);
    expect(out.counts).toEqual({ vacancy_unquoted: 1 });
  });

  it('no statement, no value', () => {
    const out = vacancies({
      offices: [office(COUNCIL_4, { seats_up_next: 1 })],
      legistar: [],
      stage6: [],
    });
    expect(out).toEqual({ facts: [], counts: {} });
  });
});
