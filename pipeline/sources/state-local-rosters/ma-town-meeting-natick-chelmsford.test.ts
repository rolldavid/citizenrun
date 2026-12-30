import { describe, expect, it } from 'vitest';
import {
  CHELMSFORD_TERM_END_BY_YEAR,
  MA_CHELMSFORD_ELECTIONS_URL,
  MA_CHELMSFORD_PRECINCT_SPECS,
  MA_NATICK_CHARTER_URL,
  MA_NATICK_PRECINCT_SPECS,
  parseChelmsfordRotatedPdfItems,
  parseNatickTownMeetingText,
  toMaTwoTownsDirectoryRows,
} from './ma-town-meeting-natick-chelmsford.ts';
import type { PdfItem } from './va.ts';

describe('Massachusetts Natick and Chelmsford Representative Town Meeting readers', () => {
  it('models exact precinct seat counts (Natick 10x18=180, Chelmsford 11x15=165)', () => {
    expect(MA_NATICK_PRECINCT_SPECS).toHaveLength(10);
    expect(MA_NATICK_PRECINCT_SPECS.reduce((s, p) => s + p.seatsPerPrecinct, 0)).toBe(180);

    expect(MA_CHELMSFORD_PRECINCT_SPECS).toHaveLength(11);
    expect(MA_CHELMSFORD_PRECINCT_SPECS.reduce((s, p) => s + p.seatsPerPrecinct, 0)).toBe(165);

    expect(CHELMSFORD_TERM_END_BY_YEAR).toEqual({
      2027: '2027-04-06',
      2028: '2028-04-04',
      2029: '2029-04-03',
    });
  });

  it('parses Natick roster, tracks vacancies and past-year rows, and strips all private contacts', () => {
    const text = [
      'Precinct 1',
      'Name Address Phone Email Term',
      'Alice Carter 123 Main St 555-0101 alice@example.invalid 2027',
      'Brian Diaz 123 Main St 555-0102 brian@example.invalid 2028',
      'Vacant',
      'Precinct 7',
      'Clara Evans 123 Main St 555-0103 clara@example.invalid 2026',
      'David Frost 123 Main St 555-0104 david@example.invalid 2029',
      'At Large',
      'Ex Officio Member 123 Main St 555-0199 ignore@example.invalid 2028',
    ].join('\n');

    const parsed = parseNatickTownMeetingText(text, { referenceYear: 2027 });
    expect(parsed.totalSeats).toBe(180);
    expect(parsed.namedCount).toBe(3);
    expect(parsed.vacancyCount).toBe(1);
    expect(parsed.pastYearCount).toBe(1);

    const pastEntry = parsed.entries.find((e) => e.holder?.full === 'Clara Evans');
    expect(pastEntry?.pastTermYear).toBe(true);

    // Ex-officio / At Large rows must stop parsing cleanly
    expect(parsed.entries.some((e) => e.holder?.full === 'Ex Officio Member')).toBe(false);

    const dirRows = toMaTwoTownsDirectoryRows(parsed, {
      sourceUrl: MA_NATICK_CHARTER_URL,
      readOn: '2026-12-29',
    });
    // Excludes past-year entry (Clara Evans), keeps 3 active members + 1 explicit vacancy row
    expect(dirRows).toHaveLength(4);
    expect(dirRows[0]?.termEnd).toBe('2027');
    expect(dirRows[2]?.holder).toBeNull();
    const serialized = JSON.stringify(dirRows);
    expect(serialized).not.toContain('123 Main St');
    expect(serialized).not.toContain('555-01');
    expect(serialized).not.toContain('example.invalid');
  });

  it('parses Chelmsford rotated PDF table by (x, y) coordinates with exact April end dates', () => {
    // Rotated 90 deg: each visual row has a distinct x coordinate; columns progress along y
    const page: PdfItem[] = [
      // Row 1 (x=100): Precinct 5 header
      { str: 'Precinct 5', x: 100, y: 50, width: 0 },
      // Row 2 (x=120): named member with address, phone, email, and April 6, 2027 end date
      { str: 'Elena Foster', x: 120, y: 50, width: 0 },
      { str: '123 Main St', x: 120, y: 180, width: 0 },
      { str: '555-0110', x: 120, y: 260, width: 0 },
      { str: 'elena@example.invalid', x: 120, y: 340, width: 0 },
      { str: 'April 6, 2027', x: 120, y: 450, width: 0 },
      // Row 3 (x=140): named member with 2028 year mapped to 2028-04-04
      { str: 'Frank Gordon', x: 140, y: 50, width: 0 },
      { str: '123 Main St', x: 140, y: 180, width: 0 },
      { str: '2028', x: 140, y: 450, width: 0 },
      // Row 4 (x=160): named member with 04/03/2029
      { str: 'Grace Hall', x: 160, y: 50, width: 0 },
      { str: '123 Main St', x: 160, y: 180, width: 0 },
      { str: '04/03/2029', x: 160, y: 450, width: 0 },
      // Row 5 (x=180): Vacancy in Precinct 5
      { str: 'Vacant', x: 180, y: 50, width: 0 },
      { str: '2027', x: 180, y: 450, width: 0 },
    ];

    const parsed = parseChelmsfordRotatedPdfItems([page], { rotated: true });
    expect(parsed.totalSeats).toBe(165);
    expect(parsed.namedCount).toBe(3);
    expect(parsed.vacancyCount).toBe(1);
    expect(parsed.entries.map((e) => [e.precinct, e.holder?.full ?? null, e.termEnd])).toEqual([
      [5, 'Elena Foster', '2027-04-06'],
      [5, 'Frank Gordon', '2028-04-04'],
      [5, 'Grace Hall', '2029-04-03'],
      [5, null, '2027-04-06'],
    ]);

    const dirRows = toMaTwoTownsDirectoryRows(parsed, {
      sourceUrl: MA_CHELMSFORD_ELECTIONS_URL,
      readOn: '2026-12-29',
    });
    expect(dirRows).toHaveLength(4);
    expect(dirRows[0]?.bodySize).toBe(15);
    const serialized = JSON.stringify(dirRows);
    expect(serialized).not.toContain('123 Main St');
    expect(serialized).not.toContain('555-0110');
    expect(serialized).not.toContain('example.invalid');
  });
});
