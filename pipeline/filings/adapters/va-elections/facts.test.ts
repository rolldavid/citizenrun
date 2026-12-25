import { describe, expect, it } from 'vitest';
import { mergeFacts } from '../../cross-check.ts';
import type { ParseContext } from '../../types.ts';
import { vaParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { vaNotRunningFacts, vaQuote, vaRowFacts } from './facts.ts';

const PAGE =
  'https://www.elections.virginia.gov/casting-a-ballot/candidate-list/november-3-2026-gen-elect-local-offices/';
const OFFICE = 'va-arlington-county-treasurer';
const CHECKED = vaParseContext.checkedAt;

function quote(seats: string, term: string): string {
  return vaQuote({
    locality: 'ARLINGTON COUNTY',
    office: 'Treasurer',
    district: 'Arlington County',
    seats,
    term,
  });
}

function facts(seats: string, term: string) {
  return vaRowFacts({
    officeSlug: OFFICE,
    seatsText: seats,
    termText: term,
    quote: quote(seats, term),
    sourceUrl: PAGE,
    checkedAt: CHECKED,
  });
}

/** The House of Delegates seat whose holder the context lists, and that holder's key. */
const DELEGATE = 'va-virginia-state-house-district-1';
const HOLDER = vaParseContext.officeholders.find((holder) => holder.officeSlug === DELEGATE);

/** The context on a day after the seat's next primary has closed filing (1 April 2027) and before it is held. */
const AFTER_CLOSE: ParseContext = { ...vaParseContext, today: '2027-04-10' };

describe('Virginia office facts', () => {
  it('never emits a seats fact from Number of Seats', () => {
    const merged = mergeFacts([...facts('3', '4 year'), ...facts('3', '4 year')]).facts;
    expect(merged.some((fact) => fact.field === 'seats')).toBe(false);
    expect(merged.filter((fact) => fact.field === 'term_years')).toEqual([
      {
        table: 'offices',
        key: OFFICE,
        field: 'term_years',
        value: 4,
        origin: 's08-filings',
        evidence: {
          kind: 'dataset',
          value: 4,
          source_url: PAGE,
          quote: 'ARLINGTON COUNTY | Treasurer | Arlington County | Seats: 3 | Term: 4 year',
          rule_citation: null,
          checked_at: CHECKED,
        },
      },
    ]);
  });

  it('rows that disagree on term give no term_years fact', () => {
    const merged = mergeFacts([...facts('3', '4 year'), ...facts('2', '2 year')]);
    expect(merged.facts.some((fact) => fact.field === 'seats')).toBe(false);
    expect(merged.facts.some((fact) => fact.field === 'term_years')).toBe(false);
    expect(merged.conflicts).toBe(1);
  });

  it('term in years', () => {
    expect(facts('1', '4 Years').find((fact) => fact.field === 'term_years')?.value).toBe(4);
    expect(facts('1', '8 year').find((fact) => fact.field === 'term_years')?.value).toBe(8);
  });

  it('a term that is not whole years gives no fact', () => {
    expect(facts('1', 'Unexpired term ending 2029').map((fact) => fact.field)).toEqual([]);
    expect(facts('1', '12/31/2027').map((fact) => fact.field)).toEqual([]);
    expect(facts('two', '').map((fact) => fact.field)).toEqual([]);
  });

  it('no office gives no fact', () => {
    expect(
      vaRowFacts({
        officeSlug: null,
        seatsText: '3',
        termText: '4 year',
        quote: quote('3', '4 year'),
        sourceUrl: PAGE,
        checkedAt: CHECKED,
      }),
    ).toEqual([]);
  });

  it('not running after the deadline', () => {
    expect(HOLDER?.seatUpNext).toBe(true);
    const found = vaNotRunningFacts({
      parse: AFTER_CLOSE,
      rowsByOffice: new Map([[DELEGATE, [{ incumbentText: 'No' }, { incumbentText: 'No' }]]]),
      sourceUrl: PAGE,
      checkedAt: CHECKED,
    });
    expect(found).toEqual([
      {
        table: 'officeholders',
        key: HOLDER?.key,
        field: 'not_running',
        value: true,
        evidence: {
          kind: 'dataset',
          value: true,
          source_url: PAGE,
          quote: `${DELEGATE}; no candidate flagged incumbent`,
          rule_citation: null,
          checked_at: CHECKED,
        },
        origin: 's08-filings',
      },
    ]);
  });

  it('no not running before the deadline', () => {
    // On the list's own date the seat's next primary has not opened filing.
    expect(
      vaNotRunningFacts({
        parse: vaParseContext,
        rowsByOffice: new Map([[DELEGATE, [{ incumbentText: 'No' }]]]),
        sourceUrl: PAGE,
        checkedAt: CHECKED,
      }),
    ).toEqual([]);
    // One track closing after today.
    expect(
      vaNotRunningFacts({
        parse: { ...vaParseContext, today: '2027-03-20' },
        rowsByOffice: new Map([[DELEGATE, [{ incumbentText: 'No' }]]]),
        sourceUrl: PAGE,
        checkedAt: CHECKED,
      }),
    ).toEqual([]);
  });

  it('an incumbent row stops not running', () => {
    expect(
      vaNotRunningFacts({
        parse: AFTER_CLOSE,
        rowsByOffice: new Map([[DELEGATE, [{ incumbentText: 'No' }, { incumbentText: ' yes ' }]]]),
        sourceUrl: PAGE,
        checkedAt: CHECKED,
      }),
    ).toEqual([]);
  });
});
