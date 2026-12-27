import { describe, expect, it } from 'vitest';
import { holdsPersonName } from './quoted-name.ts';

// Every person is invented.

describe('holdsPersonName', () => {
  it.each([
    'Jane Okafor resigned on March 3.',
    'The seat of Dale Whitcomb is vacant.',
    'Smith, John resigned.',
    'Mr. Hargrove has moved away.',
    'MARY ELLEN JOHNSON, WRITE-IN 9',
    'Councilman Robert Brown moved to Mayor',
    'Seat 3: WHITCOMB DALE',
    'MRS HARGROVE RESIGNED',
    'the late Dr. J. Hargrove',
    'Dale J. Whitcomb declined the seat.',
    'José de la Fuente did not take the oath.',
    "Dale Whitcomb's seat is vacant.",
    'John Hill Township Trustee',
    'WHITCOMB, JOHN COUNTY CLERK',
    'WILL WHITCOMB RESIGNED',
    'Mary-Ann Whitcomb resigned.',
  ])('finds the name in "%s"', (quote) => {
    expect(holdsPersonName(quote)).toBe(true);
  });

  it.each(['Nguyen Thi Lan stepped down.', 'Xochitl Quetzal resigned'])(
    'does not know the rare given name in "%s"',
    (quote) => {
      expect(holdsPersonName(quote)).toBe(false);
    },
  );

  it.each([
    'The seat remains vacant.',
    'The Clerk reports that the seat remains vacant since September 30, 2026.',
    'Town Clerk (Adrian Township): WRITE-IN 9',
    'District 7: no candidate filed.',
    'Term Expires May 2027',
    'Vacant Since June 30, 2026',
    'THE BOARD MAY APPOINT. THE SEAT WILL REMAIN VACANT',
    'Tyrone Boro, Blair County, Tax Collector: vacant',
    'Scranton, Wayne County: no filing',
    'North Carolina General Statutes; West Virginia Code',
    'Mr. Mayor, the seat is open.',
    'No candidate filed. Mark one oval.',
  ])('finds no name in "%s"', (quote) => {
    expect(holdsPersonName(quote)).toBe(false);
  });

  it('two words of one of the places are no name, and a person of that place is one', () => {
    const said: [string, string][] = [
      ['Town Supervisor (Rose Dell): WRITE-IN 4', 'Rose Dell Township'],
      ['County Recorder (Jo Daviess): none', 'Jo Daviess County'],
      ['BRADFORD WOODS BORO, Tax Collector: none', 'Bradford Woods Borough'],
    ];
    for (const [quote, place] of said) {
      expect(holdsPersonName(quote), quote).toBe(true);
      expect(holdsPersonName(quote, ['Fixture City', place]), quote).toBe(false);
    }
    expect(holdsPersonName('Rose Whitcomb resigned.', ['Rose Dell Township'])).toBe(true);
    expect(holdsPersonName('Rose Dell resigned.', ['Rose City', 'Dell County'])).toBe(true);
  });
});
