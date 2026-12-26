import { describe, expect, it } from 'vitest';
import { vaParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { parseVaLabel, resolveVaElection } from './elections.ts';

const HOUSE_1 = 'va-virginia-u-s-representative-congressional-district-1';
const DELEGATE_1 = 'va-virginia-state-house-district-1';

describe('Virginia page labels', () => {
  it('a dated label', () => {
    // The heading of a saved page.
    expect(parseVaLabel('November 3, 2026 - All Offices')).toEqual({
      year: 2026,
      month: 11,
      date: '2026-11-03',
      kind: null,
      party: null,
    });
    expect(resolveVaElection('November 3, 2026 - All Offices', null, vaParseContext)).toEqual({
      date: '2026-11-03',
      kind: 'general',
      party: null,
    });
    expect(resolveVaElection('11/3/2026 Gen Elect', HOUSE_1, vaParseContext)).toEqual({
      date: '2026-11-03',
      kind: 'general',
      party: null,
    });
  });

  it('a primary label with a party', () => {
    expect(parseVaLabel('2027 June Democratic Primary Candidate List')).toEqual({
      year: 2027,
      month: 6,
      date: null,
      kind: 'primary',
      party: 'democratic',
    });
    expect(
      resolveVaElection('2027 June Democratic Primary Candidate List', DELEGATE_1, vaParseContext),
    ).toEqual({ date: '2027-06-15', kind: 'primary', party: 'democratic' });
    // Without an office: the date every matching Virginia election shares.
    expect(
      resolveVaElection('2027 June Republican Primary Candidate List', null, vaParseContext),
    ).toEqual({ date: '2027-06-15', kind: 'primary', party: 'republican' });
  });

  it('a general label', () => {
    // A link text of the saved index: a year and a month, no kind word.
    expect(
      resolveVaElection('2026 November All Offices Candidate List', null, vaParseContext),
    ).toEqual({ date: '2026-11-03', kind: 'general', party: null });
    expect(
      resolveVaElection('2026 November Federal Offices Candidate List', HOUSE_1, vaParseContext),
    ).toEqual({ date: '2026-11-03', kind: 'general', party: null });
    expect(resolveVaElection('2027 General Election', DELEGATE_1, vaParseContext)).toEqual({
      date: '2027-11-02',
      kind: 'general',
      party: null,
    });
  });

  it('an office with no election on the label takes the state elections the label names', () => {
    // The Galax sheriff has no 2026 election in the context; the page's date and kind still hold.
    expect(
      resolveVaElection(
        '2026 November Local Offices Candidate List',
        'va-galax-city-sheriff',
        vaParseContext,
      ),
    ).toEqual({ date: '2026-11-03', kind: 'general', party: null });
  });

  it('a primary label without a party leaves the party to the row', () => {
    expect(resolveVaElection('2027 June Primary', DELEGATE_1, vaParseContext)).toEqual({
      date: '2027-06-15',
      kind: 'primary',
      party: null,
    });
  });

  it('a concurrent special election label takes the shared election date of its month', () => {
    expect(
      resolveVaElection(
        '2026 November Virginia House of Delegates, District 20 Special Election',
        null,
        vaParseContext,
      ),
    ).toEqual({
      date: '2026-11-03',
      kind: 'special',
      party: null,
    });
  });

  it('a year-first dated special election label', () => {
    expect(parseVaLabel('2026 January 6 Special Election')).toEqual({
      year: 2026,
      month: 1,
      date: '2026-01-06',
      kind: 'special',
      party: null,
    });
    expect(resolveVaElection('2026 January 6 Special Election', null, vaParseContext)).toEqual({
      date: '2026-01-06',
      kind: 'special',
      party: null,
    });
    expect(parseVaLabel('2026_February_10_Special_Candidate_List')).toEqual({
      year: 2026,
      month: 2,
      date: '2026-02-10',
      kind: 'special',
      party: null,
    });
    // Month-only year-first labels without a day keep date: null.
    expect(parseVaLabel('2026 November Special Election')).toEqual({
      year: 2026,
      month: 11,
      date: null,
      kind: 'special',
      party: null,
    });
  });

  it('an unreadable label gives null', () => {
    expect(parseVaLabel('Candidate List')).toBeNull();
    expect(resolveVaElection('Candidate List', null, vaParseContext)).toBeNull();
    expect(resolveVaElection('', HOUSE_1, vaParseContext)).toBeNull();
    // A year and a month no Virginia election of the context falls in.
    expect(resolveVaElection('2031 March Candidate List', null, vaParseContext)).toBeNull();
    // A date with no kind and no election in the context on it.
    expect(resolveVaElection('March 4, 2031', null, vaParseContext)).toBeNull();
  });
});
