import type { ExtractionField } from '@citizenrun/ai';
import { describe, expect, it } from 'vitest';
import {
  groundFinding,
  isQuoteGrounded,
  skeletonKey,
  textKeys,
  tightKey,
  valueInQuote,
} from './grounding.ts';

describe('tightKey', () => {
  it('removes a soft hyphen and U+200B, maps quotes and dashes, collapses whitespace and lower-cases', () => {
    const input =
      '  The Board\u00ADs \u2019Clerk\u2019 \u201CMay\u201D\u200B 3 \u2013 7,\n\t2027 \u2212 Noon ';
    expect(tightKey(input)).toBe('the boards \'clerk\' "may" 3 - 7, 2027 - noon');
  });

  it('applies NFKC', () => {
    expect(tightKey('\uFB01ling \u2460')).toBe('filing 1');
  });
});

describe('skeletonKey', () => {
  it('keeps only letters and digits', () => {
    expect(skeletonKey('The first Monday \u2014 in May, 2027!')).toBe('thefirstmondayinmay2027');
  });
});

describe('isQuoteGrounded', () => {
  const text =
    'Filings for office shall be made beginning the first Monday in May and ending the following Friday.\nNoon is the deadline.';
  const keys = textKeys(text);

  it('grounds a quote with other quote characters and spacing by the tight key', () => {
    const page = textKeys('He said \u201Cfile by noon\u201D on the \u2018last\u2019   day.');
    expect(isQuoteGrounded('said "file by noon" on the \'last\' day', page)).toBe(true);
  });

  it('grounds a quote that differs only in punctuation by its skeleton', () => {
    const quote = 'beginning-the first; Monday';
    expect(skeletonKey(quote)).toHaveLength(23);
    expect(tightKey(text).includes(tightKey(quote))).toBe(false);
    expect(isQuoteGrounded(quote, keys)).toBe(true);
  });

  it('grounds a skeleton of 20 characters and not one of 19', () => {
    const page = textKeys('abcdefghij klmnopqrst uvw');
    expect(skeletonKey('abcde-fghij-klmno-pqrst')).toHaveLength(20);
    expect(isQuoteGrounded('abcde-fghij-klmno-pqrst', page)).toBe(true);
    expect(skeletonKey('bcde-fghij-klmno-pqrst')).toHaveLength(19);
    expect(isQuoteGrounded('bcde-fghij-klmno-pqrst', page)).toBe(false);
  });

  it('does not ground a quote absent from the text', () => {
    expect(isQuoteGrounded('ending the following Monday', keys)).toBe(false);
  });
});

const STORED =
  'Council members are paid an annual salary of $52,941. Filing closes Monday, May 3, 2027 at 5:00 p.m.\nFile with the county clerk’s office.';

/** The finding's kept value, or the reason it was dropped. */
function ground(
  field: ExtractionField,
  raw: string,
  quote: string,
  text: string | null = STORED,
): { kept: unknown; scanned: boolean } | string {
  const result = groundFinding(field, raw, quote, text === null ? null : textKeys(text));
  return result.kept ? { kept: result.value, scanned: result.scanned } : result.reason;
}

/** True when the value comes from the quote (grounding skipped, as for a native PDF). */
function holds(field: ExtractionField, raw: string, quote: string): boolean {
  const result = ground(field, raw, quote, null);
  expect(result).not.toBe('value_format');
  return result !== 'value_not_in_quote';
}

describe('vacancies and candidate names', () => {
  it('vacancy needs a vacancy word', () => {
    expect(holds('vacant_seats', '1', 'One seat is vacant')).toBe(true);
    expect(holds('vacant_seats', '1', 'One seat')).toBe(false);
    expect(holds('vacant_seats', '2', 'Two seats remain unfilled.')).toBe(true);
    expect(holds('vacant_seats', '1', 'There is 1 open  seat on the board.')).toBe(true);
    expect(holds('vacant_seats', '1', 'A vacancy exists in 1 seat.')).toBe(true);
    // The count must be stated too.
    expect(holds('vacant_seats', '2', 'One seat is vacant')).toBe(false);
  });

  it('candidate name inside the quote', () => {
    const text = 'Candidates for City Council:\nJane Q. Doe, 12 Fixture Lane\nFixture Person Two';
    expect(ground('candidate_name', 'Jane Q. Doe', 'Jane Q. Doe, 12 Fixture Lane', text)).toEqual({
      kept: 'Jane Q. Doe',
      scanned: false,
    });
    expect(ground('candidate_name', 'Jane Doe', 'Jane Q. Doe, 12 Fixture Lane', text)).toBe(
      'value_not_in_quote',
    );
    expect(ground('candidate_name', 'Jane Q. Doe', 'Jane Q. Doe, 14 Other Lane', text)).toBe(
      'not_grounded',
    );
  });
});

describe('groundFinding', () => {
  it('grounds on the text that was sent', () => {
    const quote = 'paid an annual salary of $52,941';
    expect(ground('pay_annual', '52941.00', quote)).toEqual({ kept: 5_294_100, scanned: false });
    // The page as fetched again later says something else: grounding never reads it (D-286 rule 1).
    const refetched = 'Council members are paid an annual stipend of $1,200.';
    expect(ground('pay_annual', '52941.00', quote, refetched)).toBe('not_grounded');
  });

  it('soft hyphens, zero-width characters, curly quotes and dashes do not break a match', () => {
    const text = 'The Board­s “regular” meeting – held the first Tues​day – pays $75 per meeting.';
    const quote = 'The Boards "regular" meeting - held the first Tuesday - pays $75 per meeting.';
    expect(ground('pay_amount', '75', quote, text)).toEqual({ kept: 7500, scanned: false });
    expect(ground('pay_period', 'meeting', quote, text)).toEqual({
      kept: 'meeting',
      scanned: false,
    });
  });

  it('no fuzzy matching', () => {
    expect(ground('pay_annual', '52941', 'paid an annual salary of $52,941')).toEqual({
      kept: 5_294_100,
      scanned: false,
    });
    expect(ground('pay_annual', '52941', 'paid an annual salery of $52,941')).toBe('not_grounded');
  });

  it('a native PDF value is kept as scanned without grounding', () => {
    expect(ground('seats', '5', 'The board has five members.', null)).toEqual({
      kept: 5,
      scanned: true,
    });
    // The value must still come from the quote (D-286 rule 3).
    expect(ground('seats', '6', 'The board has five members.', null)).toBe('value_not_in_quote');
  });

  it('a value not in its format is value_format', () => {
    expect(ground('pay_annual', 'about 50k', 'paid an annual salary of $52,941')).toBe(
      'value_format',
    );
  });
});

describe('the value must come from the quote', () => {
  it('dollars', () => {
    expect(holds('pay_annual', '52941.00', 'annual salary of $52,941')).toBe(true);
    expect(holds('pay_annual', '52941.00', 'annual salary of $52941')).toBe(true);
    expect(holds('pay_annual', '52941.00', 'annual salary of $529,410')).toBe(false);
    expect(holds('pay_annual', '52941.00', 'annual salary of $152,941')).toBe(false);
    expect(holds('pay_annual', '52941.00', 'annual salary of $52,941,000')).toBe(false);
    expect(holds('pay_annual', '52941.00', 'annual salary of $5,2941')).toBe(false);
    expect(holds('pay_amount', '37.50', 'paid $37.50 per meeting')).toBe(true);
    expect(holds('pay_amount', '37.50', 'paid $37 per meeting')).toBe(false);
    expect(holds('pay_amount', '37.50', 'paid $37.05 per meeting')).toBe(false);
  });

  it('dates', () => {
    const value = '2027-05-03';
    for (const quote of [
      'Monday, May 3, 2027',
      'May 3',
      '5/3/27',
      '05/03/2027',
      '5/3/2027',
      '3 May 2027',
      'by 2027-05-03',
      'Mon. may. 3, 2027',
    ]) {
      expect(holds('filing_closes', value, quote), quote).toBe(true);
    }
    for (const quote of ['May 30', 'Sept. 3', 'May 3, 2026', '15/3/27', '5/3/2026', 'May 13']) {
      expect(holds('filing_closes', value, quote), quote).toBe(false);
    }
    expect(holds('filing_opens', '2027-09-03', 'Sept. 3, 2027')).toBe(false);
    expect(holds('filing_opens', '2027-09-03', 'Sep. 3, 2027')).toBe(true);
    expect(holds('filing_opens', '2027-09-03', 'September 3')).toBe(true);
  });

  it('times', () => {
    for (const quote of ['5:00 p.m.', '5 PM', '17:00', 'by 5:00pm', '5:00 P.M.']) {
      expect(holds('filing_closes_time', '17:00', quote), quote).toBe(true);
    }
    expect(holds('filing_closes_time', '17:00', '05:00 p.m.')).toBe(false);
    expect(holds('filing_closes_time', '17:00', '5:00 a.m.')).toBe(false);
    expect(holds('filing_closes_time', '12:00', 'no later than noon')).toBe(true);
    expect(holds('filing_closes_time', '00:00', 'at midnight')).toBe(false);
    expect(holds('filing_closes_time', '00:00', '12:00 a.m.')).toBe(true);
  });

  it('counts', () => {
    expect(holds('seats', '3', 'three seats are up')).toBe(true);
    expect(holds('seats', '3', '13 seats are up')).toBe(false);
    expect(holds('seats', '3', '3 seats are up')).toBe(true);
    expect(holds('signatures', '25', 'twenty-five signatures')).toBe(false);
    expect(holds('signatures', '20', 'twenty signatures')).toBe(true);
    expect(holds('term_years', '2.5', 'a term of 2.5 years')).toBe(true);
    expect(holds('term_years', '4', 'a term of 14 years')).toBe(false);
  });

  it('pay period, full time, meeting times and benefits', () => {
    expect(holds('pay_period', 'year', 'paid $1,000 per annum')).toBe(true);
    expect(holds('pay_period', 'year', 'paid $1,000 annually')).toBe(true);
    expect(holds('pay_period', 'year', 'paid $1,000 each year')).toBe(true);
    expect(holds('pay_period', 'year', 'paid $1,000/year')).toBe(true);
    expect(holds('pay_period', 'year', 'paid $1,000/yr')).toBe(true);
    expect(holds('pay_period', 'year', 'paid $1,000')).toBe(false);
    expect(holds('pay_period', 'month', 'paid $100 monthly')).toBe(true);
    expect(holds('pay_period', 'month', 'paid $100/mo')).toBe(true);
    expect(holds('pay_period', 'meeting', 'paid $100 for each meeting')).toBe(true);
    expect(holds('full_time', 'no', 'a part time position')).toBe(true);
    expect(holds('full_time', 'no', 'a full-time position')).toBe(false);
    expect(holds('full_time', 'yes', 'a full-time position')).toBe(true);
    expect(holds('meeting_times', 'daytime,evenings', 'meets at 9:00 a.m. and 7 pm')).toBe(true);
    expect(holds('meeting_times', 'evenings', 'meets at 06:00 PM')).toBe(true);
    expect(holds('meeting_times', 'evenings', "meets at 7 o'clock p.m.")).toBe(true);
    expect(holds('meeting_times', 'evenings', 'meets at 7:00 p. m.')).toBe(true);
    expect(holds('meeting_times', 'daytime', 'meets at 09:00 a.m.')).toBe(true);
    expect(holds('meeting_times', 'daytime,evenings', 'meets at 9:00 a.m.')).toBe(false);
    expect(holds('meeting_times', 'weekends', 'meets on Saturday mornings')).toBe(true);
    expect(holds('meeting_times', 'evenings', 'meets in the evening')).toBe(true);
    expect(holds('benefits', 'health,retirement', 'medical coverage and a pension')).toBe(true);
    expect(holds('benefits', 'health,retirement', 'medical coverage')).toBe(false);
    expect(holds('benefits', 'none', 'members are not eligible for benefits')).toBe(true);
    expect(holds('benefits', 'none', 'members receive benefits')).toBe(false);
  });

  it('text', () => {
    expect(holds('where_to_file', 'County Clerk', "file with the county clerk's office")).toBe(
      true,
    );
    expect(holds('where_to_file', 'County Clerk', 'file with the town clerk')).toBe(false);
    expect(valueInQuote('holder_name', 'Fixture Person', 'Members: FIXTURE  person, chair')).toBe(
      true,
    );
  });

  it('a term end states its year: a whole date as a date mention, a month as a month mention', () => {
    for (const quote of [
      'Fixture Person, District 3, term ends December 31, 2027',
      'term expires Dec. 31, 2027',
      'term expires 31 December 2027',
      'term expires 12/31/2027',
      'term expires 2027-12-31',
    ]) {
      expect(holds('holder_term_end', '2027-12-31', quote)).toBe(true);
    }
    // A day with no year is not a term end: the year anchors the seat's cycle.
    expect(holds('holder_term_end', '2027-12-31', 'term ends December 31')).toBe(false);
    expect(holds('holder_term_end', '2027-12-31', 'term ends December 31, 2028')).toBe(false);
    expect(holds('holder_term_end', '2027-12-31', 'term ends December 2027')).toBe(false);
    for (const quote of [
      'Fixture Person, term ends December 2027',
      'term ends Dec. 2027',
      'term ends December, 2027',
      'term ends 12/2027',
      'term ends 2027-12',
    ]) {
      expect(holds('holder_term_end', '2027-12', quote)).toBe(true);
    }
    expect(holds('holder_term_end', '2027-12', 'term ends 2027')).toBe(false);
    expect(holds('holder_term_end', '2027-12', 'term ends December 2028')).toBe(false);
    expect(holds('holder_term_end', '2027-12', 'term ends 2027-12-31')).toBe(false);
    expect(holds('holder_term_end', '2027-01', 'term ends 11/2027')).toBe(false);
  });

  it('a seat label is text the quote holds', () => {
    expect(holds('holder_seat', 'District 3', 'Fixture Person, district 3')).toBe(true);
    expect(holds('holder_seat', 'District 3', 'Fixture Person, Ward 3')).toBe(false);
  });
});
