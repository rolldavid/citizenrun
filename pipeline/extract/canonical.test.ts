import { EXTRACTION_FIELDS } from '@citizenrun/ai';
import { describe, expect, it } from 'vitest';
import { FIELD_FORMAT, OFFICE_COLUMN, canonicalValue } from './canonical.ts';

describe('canonicalValue', () => {
  it('turns dollars into integer cents by string arithmetic', () => {
    expect(canonicalValue('pay_amount', '$52,941.50')).toEqual({ ok: true, value: 5_294_150 });
    expect(canonicalValue('pay_amount', '52941')).toEqual({ ok: true, value: 5_294_100 });
    expect(canonicalValue('pay_annual', '52941.5')).toEqual({ ok: true, value: 5_294_150 });
    expect(canonicalValue('filing_fee', ' $ 0.07 ')).toEqual({ ok: true, value: 7 });
    expect(canonicalValue('pay_amount', '52.5.1')).toEqual({ ok: false });
    expect(canonicalValue('pay_amount', '1234567890')).toEqual({ ok: false });
    expect(canonicalValue('pay_amount', '12.345')).toEqual({ ok: false });
    expect(canonicalValue('pay_amount', '-5')).toEqual({ ok: false });
  });

  it('accepts only real calendar dates', () => {
    expect(canonicalValue('election_date', '2027-05-03')).toEqual({
      ok: true,
      value: '2027-05-03',
    });
    expect(canonicalValue('filing_closes', '2028-02-29')).toEqual({
      ok: true,
      value: '2028-02-29',
    });
    expect(canonicalValue('filing_opens', '2027-02-30')).toEqual({ ok: false });
    expect(canonicalValue('filing_opens', '2027-13-01')).toEqual({ ok: false });
    expect(canonicalValue('filing_opens', '5/3/2027')).toEqual({ ok: false });
  });

  it('accepts 24-hour times from 00:00 to 23:59', () => {
    expect(canonicalValue('filing_closes_time', '17:00')).toEqual({ ok: true, value: '17:00' });
    expect(canonicalValue('filing_closes_time', '24:00')).toEqual({ ok: false });
    expect(canonicalValue('filing_closes_time', '5:00')).toEqual({ ok: false });
  });

  it('reads integers and numbers', () => {
    expect(canonicalValue('seats', '7')).toEqual({ ok: true, value: 7 });
    expect(canonicalValue('signatures', '12345678')).toEqual({ ok: false });
    expect(canonicalValue('seats', 'seven')).toEqual({ ok: false });
    expect(canonicalValue('term_years', '2.5')).toEqual({ ok: true, value: 2.5 });
    expect(canonicalValue('signatures', '1234567')).toEqual({ ok: true, value: 1_234_567 });
    expect(canonicalValue('hours_per_week', '10.125')).toEqual({ ok: false });
  });

  it('reads the word lists sorted and unique', () => {
    expect(canonicalValue('benefits', 'None')).toEqual({ ok: true, value: [] });
    expect(canonicalValue('benefits', 'retirement, health, health')).toEqual({
      ok: true,
      value: ['health', 'retirement'],
    });
    expect(canonicalValue('benefits', 'health, none')).toEqual({ ok: false });
    expect(canonicalValue('meeting_times', 'Evenings,daytime')).toEqual({
      ok: true,
      value: ['daytime', 'evenings'],
    });
    expect(canonicalValue('meeting_times', 'none')).toEqual({ ok: false });
    expect(canonicalValue('pay_period', 'Meeting')).toEqual({ ok: true, value: 'meeting' });
    expect(canonicalValue('pay_period', 'week')).toEqual({ ok: false });
  });

  it('reads yes and no', () => {
    expect(canonicalValue('full_time', 'yes')).toEqual({ ok: true, value: true });
    expect(canonicalValue('full_time', 'No')).toEqual({ ok: true, value: false });
    expect(canonicalValue('full_time', 'sometimes')).toEqual({ ok: false });
  });

  it('collapses text and bounds its length', () => {
    expect(canonicalValue('where_to_file', '  County\n Clerk’s   office ')).toEqual({
      ok: true,
      value: 'County Clerk’s office',
    });
    expect(canonicalValue('holder_name', 'F'.repeat(200))).toEqual({
      ok: true,
      value: 'F'.repeat(200),
    });
    expect(canonicalValue('holder_name', 'F'.repeat(201))).toEqual({ ok: false });
    expect(canonicalValue('pay_change_note', 'x'.repeat(301))).toEqual({ ok: false });
    expect(canonicalValue('where_to_file', '   ')).toEqual({ ok: false });
  });

  it('vacant_seats is an integer from 0 to 50 that becomes vacant_seats_up_next', () => {
    expect(FIELD_FORMAT.vacant_seats).toBe('integer');
    expect(canonicalValue('vacant_seats', '0')).toEqual({ ok: true, value: 0 });
    expect(canonicalValue('vacant_seats', ' 2 ')).toEqual({ ok: true, value: 2 });
    expect(canonicalValue('vacant_seats', '50')).toEqual({ ok: true, value: 50 });
    expect(canonicalValue('vacant_seats', '51')).toEqual({ ok: false });
    expect(canonicalValue('vacant_seats', '-1')).toEqual({ ok: false });
    expect(canonicalValue('vacant_seats', 'one')).toEqual({ ok: false });
    expect(canonicalValue('vacant_seats', '1.5')).toEqual({ ok: false });
    // Other integer fields keep their format's bound.
    expect(canonicalValue('seats', '51')).toEqual({ ok: true, value: 51 });
    expect(OFFICE_COLUMN.vacant_seats).toBe('vacant_seats_up_next');
  });

  it('every field has a format and every non-date, non-holder field has an office column', () => {
    const dates = new Set(['election_date', 'filing_opens', 'filing_closes', 'filing_closes_time']);
    // Holder fields go to holder rows and a candidate's name to the candidates file.
    const holders = new Set(['holder_name', 'holder_seat', 'holder_term_end', 'candidate_name']);
    for (const field of EXTRACTION_FIELDS) {
      expect(FIELD_FORMAT[field]).toBeDefined();
      if (dates.has(field) || holders.has(field)) {
        expect(OFFICE_COLUMN[field]).toBeUndefined();
      } else {
        expect(OFFICE_COLUMN[field]).toMatch(/^[a-z][a-z0-9_]*$/);
      }
    }
  });

  it("a candidate's name is trimmed text with inner spaces collapsed", () => {
    expect(FIELD_FORMAT.candidate_name).toBe('text');
    expect(canonicalValue('candidate_name', '  Jane  Q.\tDoe ')).toEqual({
      ok: true,
      value: 'Jane Q. Doe',
    });
    expect(canonicalValue('candidate_name', ' ')).toEqual({ ok: false });
    expect(OFFICE_COLUMN.candidate_name).toBeUndefined();
  });

  it('a seat label is text of at most 60 characters', () => {
    expect(canonicalValue('holder_seat', '  District   3 ')).toEqual({
      ok: true,
      value: 'District 3',
    });
    expect(canonicalValue('holder_seat', 'x'.repeat(60))).toEqual({
      ok: true,
      value: 'x'.repeat(60),
    });
    expect(canonicalValue('holder_seat', 'x'.repeat(61))).toEqual({ ok: false });
    expect(canonicalValue('holder_seat', ' ')).toEqual({ ok: false });
  });

  it('a term end is a whole date or a year and month, as written', () => {
    expect(canonicalValue('holder_term_end', '2027-12-31')).toEqual({
      ok: true,
      value: '2027-12-31',
    });
    expect(canonicalValue('holder_term_end', '2027-12')).toEqual({ ok: true, value: '2027-12' });
    expect(canonicalValue('holder_term_end', '2027-02-30')).toEqual({ ok: false });
    expect(canonicalValue('holder_term_end', '2027-13')).toEqual({ ok: false });
    expect(canonicalValue('holder_term_end', '2027')).toEqual({ ok: false });
    expect(canonicalValue('holder_term_end', 'December 2027')).toEqual({ ok: false });
  });
});
