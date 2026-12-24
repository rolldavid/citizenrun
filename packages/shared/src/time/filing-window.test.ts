import { describe, expect, it } from 'vitest';
import { eachZone } from '../testing/zones.ts';
import { filingWindowState } from './filing-window.ts';
import {
  NOT_SET_POLLING_LOOKBACK_DAYS,
  effectiveOpeningDate,
  openingKnown,
} from './opening-schedule.ts';
import type { FilingWindowInput, FilingWindowState } from './filing-window.ts';

const NEW_YORK_TRACK: FilingWindowInput = {
  opensOn: '2027-07-02',
  closesOn: '2027-07-17',
  closesTime: '12:00',
  zone: 'America/New_York',
};
const NEW_YORK_NO_TIME: FilingWindowInput = { ...NEW_YORK_TRACK, closesTime: null };
const CHICAGO_TRACK: FilingWindowInput = {
  opensOn: null,
  closesOn: '2027-08-05',
  closesTime: '17:00',
  zone: 'America/Chicago',
};

const ROWS: readonly {
  name: string;
  input: FilingWindowInput;
  now: string;
  expected: FilingWindowState;
}[] = [
  {
    name: 'row 1: no closing date is unknown',
    input: { opensOn: null, closesOn: null, closesTime: null, zone: 'America/New_York' },
    now: '2027-07-17T15:59:00Z',
    expected: { state: 'unknown' },
  },
  {
    name: 'row 2: open on the last day before the closing hour',
    input: NEW_YORK_TRACK,
    now: '2027-07-17T15:59:00Z',
    expected: { state: 'open', daysLeft: 0, closesTime: '12:00' },
  },
  {
    name: 'row 3: closed at the closing hour',
    input: NEW_YORK_TRACK,
    now: '2027-07-17T16:00:00Z',
    expected: { state: 'closed', closedDaysAgo: 0 },
  },
  {
    name: 'row 4: no closing time keeps the last day open',
    input: NEW_YORK_NO_TIME,
    now: '2027-07-17T23:00:00Z',
    expected: { state: 'open', daysLeft: 0, closesTime: null },
  },
  {
    name: 'row 5: closed the day after',
    input: NEW_YORK_NO_TIME,
    now: '2027-07-18T04:00:00Z',
    expected: { state: 'closed', closedDaysAgo: 1 },
  },
  {
    name: 'row 6: not open yet',
    input: NEW_YORK_TRACK,
    now: '2027-06-30T12:00:00Z',
    expected: { state: 'not_open', opensInDays: 2, closesInDays: 17 },
  },
  {
    name: 'row 7: open with days left',
    input: CHICAGO_TRACK,
    now: '2027-08-03T12:00:00Z',
    expected: { state: 'open', daysLeft: 2, closesTime: '17:00' },
  },
  {
    name: 'row 8: closed at 17:00 local',
    input: CHICAGO_TRACK,
    now: '2027-08-05T22:00:00Z',
    expected: { state: 'closed', closedDaysAgo: 0 },
  },
];

describe('filingWindowState', () => {
  for (const row of ROWS) {
    it(row.name, async () => {
      await eachZone(() => {
        expect(filingWindowState(row.input, new Date(row.now))).toEqual(row.expected);
      });
    });
  }

  it('a window that opens today is open', async () => {
    await eachZone(() => {
      const input: FilingWindowInput = {
        opensOn: '2027-07-07',
        closesOn: '2027-07-17',
        closesTime: null,
        zone: 'America/New_York',
      };
      expect(filingWindowState(input, new Date('2027-07-07T14:00:00Z'))).toEqual({
        state: 'open',
        daysLeft: 10,
        closesTime: null,
      });
    });
  });

  it('closed at the closing hour, not before', async () => {
    await eachZone(() => {
      expect(filingWindowState(NEW_YORK_TRACK, new Date('2027-07-17T15:59:00Z'))).toEqual({
        state: 'open',
        daysLeft: 0,
        closesTime: '12:00',
      });
      expect(filingWindowState(NEW_YORK_TRACK, new Date('2027-07-17T16:00:00Z'))).toEqual({
        state: 'closed',
        closedDaysAgo: 0,
      });
    });
  });

  it('a closing time that is not HH:MM is refused', () => {
    const now = new Date('2027-07-17T15:59:00Z');
    expect(() => filingWindowState({ ...NEW_YORK_TRACK, closesTime: '12:00:00' }, now)).toThrow(
      RangeError,
    );
    expect(() => filingWindowState({ ...NEW_YORK_TRACK, closesTime: '9:00' }, now)).toThrow(
      RangeError,
    );
    expect(() => filingWindowState({ ...NEW_YORK_TRACK, closesTime: '24:00' }, now)).toThrow(
      RangeError,
    );
  });

  it('a missing zone counts in Eastern time', async () => {
    await eachZone(() => {
      const input: FilingWindowInput = { ...NEW_YORK_TRACK, zone: null };
      expect(filingWindowState(input, new Date('2027-07-17T16:00:00Z'))).toEqual({
        state: 'closed',
        closedDaysAgo: 0,
      });
    });
  });
});

describe('openingKnown and effectiveOpeningDate', () => {
  it('treats opening_basis not_set_by_law as known without inventing an opening date', () => {
    expect(openingKnown({ opens_on: null, closes_on: '2027-01-22' })).toBe(false);
    expect(
      openingKnown({
        opens_on: null,
        closes_on: '2027-01-22',
        opening_basis: 'not_set_by_law',
      }),
    ).toBe(true);
    expect(openingKnown({ opens_on: '2027-01-01', closes_on: '2027-01-22' })).toBe(true);
    expect(openingKnown({ opens_on: '2027-01-25', closes_on: '2027-01-22' })).toBe(false);
  });

  it('computes internal polling opening date from opens_on, petition_opens, or lookback fallback', () => {
    expect(
      effectiveOpeningDate({
        opens_on: '2027-01-05',
        closes_on: '2027-01-22',
        opening_basis: 'date',
      }),
    ).toBe('2027-01-05');
    expect(
      effectiveOpeningDate({
        opens_on: null,
        closes_on: '2027-01-22',
        petition_opens: '2026-11-15',
        opening_basis: 'not_set_by_law',
      }),
    ).toBe('2026-11-15');
    expect(NOT_SET_POLLING_LOOKBACK_DAYS).toBe(120);
    expect(
      effectiveOpeningDate({
        opens_on: null,
        closes_on: '2027-01-22',
        petition_opens: null,
        opening_basis: 'not_set_by_law',
      }),
    ).toBe('2026-09-24');
    expect(
      effectiveOpeningDate({
        opens_on: null,
        closes_on: '2027-01-22',
      }),
    ).toBeNull();
  });
});
