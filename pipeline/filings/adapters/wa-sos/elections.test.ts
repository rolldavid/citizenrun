import { addDays } from '@citizenrun/rules';
import { describe, expect, it } from 'vitest';
import { waParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { electionsToExport, resolveWaElection } from './elections.ts';

describe('election labels resolve', () => {
  it('reads a date written M/D/YYYY, with and without a kind word', () => {
    expect(resolveWaElection('8/4/2026 Primary', waParseContext)).toEqual({
      date: '2026-08-04',
      kind: 'primary',
    });
    expect(resolveWaElection('General Election 11/03/2026', waParseContext)).toEqual({
      date: '2026-11-03',
      kind: 'general',
    });
    expect(resolveWaElection('Special Election 8/1/2028', waParseContext)).toEqual({
      date: '2028-08-01',
      kind: 'special',
    });
    // No word: the kind most of the context's elections on that date have.
    expect(resolveWaElection('11/7/2028', waParseContext)).toEqual({
      date: '2028-11-07',
      kind: 'general',
    });
    expect(resolveWaElection('8/1/2028', waParseContext)).toEqual({
      date: '2028-08-01',
      kind: 'primary',
    });
  });

  it('reads a date written Month D, YYYY, with and without a kind word', () => {
    expect(resolveWaElection('August 4, 2026 Primary', waParseContext)).toEqual({
      date: '2026-08-04',
      kind: 'primary',
    });
    expect(resolveWaElection('November 7, 2028 General', waParseContext)).toEqual({
      date: '2028-11-07',
      kind: 'general',
    });
    expect(resolveWaElection('Special Election - august 1, 2028', waParseContext)).toEqual({
      date: '2028-08-01',
      kind: 'special',
    });
    expect(resolveWaElection('November 3, 2026', waParseContext)).toEqual({
      date: '2026-11-03',
      kind: 'general',
    });
  });

  it('gives a kind word and a year alone the date most of that kind and year share', () => {
    expect(resolveWaElection('2026 Primary', waParseContext)).toEqual({
      date: '2026-08-04',
      kind: 'primary',
    });
    expect(resolveWaElection('General Election 2028', waParseContext)).toEqual({
      date: '2028-11-07',
      kind: 'general',
    });
  });

  it('ties between dates of one kind and year go to the earliest', () => {
    // Fixture elections of state ZZ: two specials of one year, once each.
    const tied = {
      ...waParseContext,
      state: 'ZZ',
      elections: [
        {
          key: 'zz-fixture-office|2027-04-27|special|',
          officeSlug: 'zz-fixture-office',
          date: '2027-04-27',
          kind: 'special' as const,
          party: null,
        },
        {
          key: 'zz-fixture-office|2027-02-09|special|',
          officeSlug: 'zz-fixture-office',
          date: '2027-02-09',
          kind: 'special' as const,
          party: null,
        },
      ],
    };
    expect(resolveWaElection('Special 2027', tied)).toEqual({
      date: '2027-02-09',
      kind: 'special',
    });
  });

  it('gives null when a label cannot be placed', () => {
    expect(resolveWaElection(null, waParseContext)).toBeNull();
    expect(resolveWaElection('Candidate List', waParseContext)).toBeNull();
    // A year with no kind word, and a kind word with no year.
    expect(resolveWaElection('Elections 2026', waParseContext)).toBeNull();
    expect(resolveWaElection('General Election', waParseContext)).toBeNull();
    // A kind with no election of that year in the context.
    expect(resolveWaElection('Special Election 2026', waParseContext)).toBeNull();
    // A date with no word and no election on it.
    expect(resolveWaElection('2/10/2026', waParseContext)).toBeNull();
    // Not a calendar date.
    expect(resolveWaElection('2/30/2026', waParseContext)).toBeNull();
  });
});

describe('electionsToExport', () => {
  const options = [
    { id: '894', label: 'August 4, 2026 Primary' },
    { id: '901', label: 'November 3, 2026 General' },
    { id: '990', label: 'Fixture list with no election' },
  ];

  it('keeps a primary 59 days after its date and drops it at 61', () => {
    const at59 = { ...waParseContext, today: addDays('2026-08-04', 59) };
    expect(electionsToExport(options, at59).map((option) => option.id)).toEqual(['894', '901']);
    const at60 = { ...waParseContext, today: addDays('2026-08-04', 60) };
    expect(electionsToExport(options, at60).map((option) => option.id)).toEqual(['894', '901']);
    const at61 = { ...waParseContext, today: addDays('2026-08-04', 61) };
    expect(electionsToExport(options, at61).map((option) => option.id)).toEqual(['901']);
  });

  it('drops a date after the latest election of the context, and keeps the latest', () => {
    const later = [
      { id: '1001', label: 'November 7, 2028 General' },
      { id: '1002', label: 'November 2, 2032 General' },
    ];
    expect(electionsToExport(later, waParseContext).map((option) => option.id)).toEqual(['1001']);
  });

  it('exports nothing when the context has no election', () => {
    expect(electionsToExport(options, { ...waParseContext, elections: [] })).toEqual([]);
  });
});
