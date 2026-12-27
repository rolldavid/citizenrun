import { describe, expect, it } from 'vitest';
import { namedWords, saysNoName } from './known-words.ts';

// A text of a source is shown only when no word of it can be a person's name. Every name is invented.

const own = namedWords(['Council Member, Ward 2', 'Rose Dell Township', 'St. Alder County', null]);

describe('saysNoName', () => {
  it.each([
    'Dale Whitcomb resigned from the seat.',
    'Councilman Hargrove tendered his resignation effective June 1.',
    'J. D. Hargrove moved out of the ward.',
    'Rev. Hargrove declined the appointment.',
    'Hargrove resigned; the position is open.',
    'VACANT (HARGROVE)',
    'the seat of jane hargrove is open',
    'Seat 3 vacant: the McHargroves moved away.',
    'The seat of José Quintábal is vacant.',
    'The seat of Ann-Marie Okafor is vacant.',
    'Hargrove’s seat is vacant.',
    'Seat of J. is vacant.',
    'Vacant. See https://www.dalewhitcomb.example',
    'Vacant, ask d.whitcomb@wren.example',
    'Место вакантно',
    'The seat held by whitcomb is vacant.',
    'The seat held by the late whitcomb is vacant.',
    'The seat of whitcomb is vacant.',
    'Vacated by dale whitcomb in March.',
    'Vacated by j whitcomb in March.',
    'The Clerk said that mr. whitcomb resigned.',
    'The Clerk said that councilman whitcomb resigned.',
    'The resignation of trustee whitcomb was accepted.',
    'Vacated by ward whitcomb in March.',
  ])('withholds %s', (text) => {
    expect(saysNoName(text, own)).toBe(false);
  });

  it.each([
    'The Clerk reports that the seat remains vacant since September 30, 2026.',
    'Town Supervisor (Rose Dell Township): WRITE-IN 9',
    'ST. ALDER COUNTY, TAX COLLECTOR: VACANT',
    'Saint Alder County Commissioner, District 3-B: no candidate filed.',
    'Ward II: Vacant',
    'Appointed under Section 5(a) of the Charter; not elected.',
    "The Mayor's seat is open.",
    'The seat held by the mayor is vacant.',
    'The vacancy will be filled by appointment of the board.',
    'The office of clerk is filled by the voters of the township.',
    'vacant',
  ])('keeps %s', (text) => {
    expect(saysNoName(text, own)).toBe(true);
  });

  it('knows the names of the places it is given, and no others', () => {
    expect(saysNoName('Alder Township: Vacant', namedWords(['Alder Township']))).toBe(true);
    expect(saysNoName('Alder Township: Vacant', namedWords(['Birch Township']))).toBe(false);
  });

  it('judges each word of a label, whatever its case', () => {
    expect(saysNoName('Ward 2', own, 'every')).toBe(true);
    expect(saysNoName('Seat B, at large', own, 'every')).toBe(true);
    expect(saysNoName("Dale Whitcomb's seat", own, 'every')).toBe(false);
    expect(saysNoName('Seat of whitcomb', own, 'every')).toBe(false);
  });
});
