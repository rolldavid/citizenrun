import { describe, expect, it } from 'vitest';
import { MN_TURNED_PAGES, tidyMnTownLines } from './mn-town-lines.ts';

describe('mn-town-lines', () => {
  it('rewrites Steele, Pennington, Winona, Traverse, and Le Sueur township layouts with synthetic names', () => {
    expect(
      tidyMnTownLines('mn-steele-local-directory', [
        'AURORA 106-19 23A TERM',
        'SUPV ADA EXAMPLE 507-555-0101 100 OAK RD 55060 2029',
        'CLERK BO SAMPLE 507-555-0102 200 PINE RD 55060 2028',
        'CITY OF OWATONNA',
        'SUPV IGNORE CITY 507-555-0103 2029',
      ]),
    ).toEqual(['Aurora Township', 'Supervisor: Ada Example 2029', 'Clerk: Bo Sample 2028']);

    expect(
      tidyMnTownLines('mn-pennington-local-directory', [
        'Chairman | Supervisor | Supervisor | Clerk | Treasurer',
        'Black River* | Casey North | Dana South | Eli East | Fran West | Gale Pine',
        'Home | 218-555-0101 | 218-555-0102 | 218-555-0103 | 218-555-0104 | 218-555-0105',
      ]),
    ).toEqual([
      'Black River Township',
      'Chairman: Casey North',
      'Supervisor: Dana South',
      'Supervisor: Eli East',
      'Clerk: Fran West',
      'Treasurer: Gale Pine',
    ]);

    expect(
      tidyMnTownLines('mn-winona-local-directory', [
        'TWP | Elba Twp | Clerk | Hannah Cedar | 507-555-0199',
        'CITY | Winona City | Clerk | Ignore Mayor | 507-555-0198',
      ]),
    ).toEqual(['Elba Township', 'Clerk: Hannah Cedar']);

    expect(
      tidyMnTownLines('mn-traverse-local-directory', [
        'ARTHUR',
        'Sup. 1 Iris Birch 2029',
        'Clerk Jude Maple 320-555-0101 2028',
      ]),
    ).toEqual(['Arthur Township', 'Supervisor: Iris Birch 2029', 'Clerk: Jude Maple 2028']);

    expect(
      tidyMnTownLines('mn-le-sueur-local-directory', [
        'Cleveland | Chair | Kira Oak, Chair',
        'First Monday 7pm Clerk | Liam Elm',
        '7:00 pm Treasurer | Mara Ash',
      ]),
    ).toEqual([
      'Cleveland Township',
      'Chairman: Kira Oak',
      'Clerk: Liam Elm',
      'Treasurer: Mara Ash',
    ]);
  });

  it('rewrites Watonwan, Mille Lacs, Red Lake (filtering pre-2027), Renville, and Wilkin layouts', () => {
    expect(
      tidyMnTownLines('mn-watonwan-townships-directory', [
        'Adrian',
        'Name | Address | Phone',
        'Noah Spruce-Chairman | 10 Main St | 507-555-0111',
        'Ora Willow-Clerk | 20 Main St | 507-555-0112',
      ]),
    ).toEqual(['Adrian Township', 'Chairman: Noah Spruce', 'Clerk: Ora Willow']);

    expect(
      tidyMnTownLines('mn-mille-lacs-townships-directory', [
        'Township | Supervisor | Supervisor | Supervisor | Clerk | Treasurer',
        'BorgholmTwp/Range: 38-26 | Pat Linden-Chair 101 Hwy 23 | Quinn Alder PO Box 4 | Riley Aspen 402 Rd | Sam Hazel 555-0100 | Taylor Rowan 600 Rd',
      ]),
    ).toEqual([
      'Borgholm Township',
      'Chairman: Pat Linden',
      'Supervisor: Quinn Alder',
      'Supervisor: Riley Aspen',
      'Clerk: Sam Hazel',
      'Treasurer: Taylor Rowan',
    ]);

    expect(
      tidyMnTownLines('mn-red-lake-local-directory', [
        'Equality A | Chairman | Uma Poplar | Mar | 2028',
        'Equality B | Supervisor | Old Term | Mar | 2026',
        'Equality C | Clerk | Vera Cypress | Mar | 2027',
      ]),
    ).toEqual(['Equality Township', 'Chairman: Uma Poplar 2028', 'Clerk: Vera Cypress 2027']);

    expect(MN_TURNED_PAGES.has('mn-renville-local-directory')).toBe(true);
    expect(
      tidyMnTownLines('mn-renville-local-directory', [
        'Bandon | Clerk | Walt Hemlock | 320-555-0144 | 2028',
      ]),
    ).toEqual(['Bandon Township', 'Clerk: Walt Hemlock 2028']);

    expect(
      tidyMnTownLines('mn-wilkin-local-directory', [
        'Campbell | Clerk | Xena Juniper',
        'City of Campbell | Clerk | Skip City',
      ]),
    ).toEqual(['Campbell Township', 'Clerk: Xena Juniper']);
  });
});
