import { describe, expect, it } from 'vitest';
import { laParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { laLabelDate, resolveLaElection } from './elections.ts';

const HOUSE_1 = 'la-louisiana-u-s-representative-congressional-district-1';
const SHERIFF = 'la-acadia-parish-sheriff';

describe('Louisiana elections', () => {
  it('reads the date of an Election Date choice', () => {
    expect(laLabelDate('10/09/2027')).toBe('2027-10-09');
    expect(laLabelDate('03/25/2028 #2')).toBe('2028-03-25');
    expect(laLabelDate('02/30/2027')).toBeNull();
    expect(laLabelDate('Fall 2027')).toBeNull();
  });

  it('a closed party primary carries the party', () => {
    expect(resolveLaElection('03/25/2028', HOUSE_1, 'republican', laParseContext)).toEqual({
      date: '2028-03-25',
      kind: 'primary',
      party: 'republican',
    });
    expect(resolveLaElection('03/25/2028', HOUSE_1, 'democratic', laParseContext)).toEqual({
      date: '2028-03-25',
      kind: 'primary',
      party: 'democratic',
    });
  });

  it('an open primary has a null party', () => {
    // October's primary is open to every party: the candidate's party does not pick the election.
    expect(resolveLaElection('10/09/2027', SHERIFF, 'republican', laParseContext)).toEqual({
      date: '2027-10-09',
      kind: 'primary',
      party: null,
    });
    expect(resolveLaElection('11/03/2026', HOUSE_1, null, laParseContext)).toEqual({
      date: '2026-11-03',
      kind: 'primary',
      party: null,
    });
  });

  it('no office takes the shared kind', () => {
    expect(resolveLaElection('11/20/2027', null, null, laParseContext)).toEqual({
      date: '2027-11-20',
      kind: 'general',
      party: null,
    });
    // An office with no election on the date takes the date's shared kind too.
    expect(resolveLaElection('03/25/2028', SHERIFF, 'republican', laParseContext)).toEqual({
      date: '2028-03-25',
      kind: 'primary',
      party: null,
    });
  });

  it('two kinds give null', () => {
    // 10/09/2027 holds the open primary of the parish offices and the general of the education board.
    expect(resolveLaElection('10/09/2027', null, null, laParseContext)).toBeNull();
    expect(resolveLaElection('not a date', SHERIFF, null, laParseContext)).toBeNull();
  });
});
