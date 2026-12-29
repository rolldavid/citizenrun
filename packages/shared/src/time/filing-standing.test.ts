import { describe, expect, it } from 'vitest';
import { eachZone } from '../testing/zones.ts';
import { filingStanding, officeFilingStanding } from './filing-standing.ts';
import type { FilingStanding, FilingStandingInput, OfficeFiling } from './filing-standing.ts';

// Noon on Sunday, January 3 in New York. Filing opens on the 5th and closes on the 7th at 5 p.m.
const NOON = '2027-01-03T17:00:00Z';
const WINDOW: FilingStandingInput = {
  status: 'not_open_yet',
  opensOn: '2027-01-05',
  closesOn: '2027-01-07',
  closesTime: '17:00',
  zone: 'America/New_York',
};

const ROWS: readonly {
  name: string;
  input: Partial<FilingStandingInput>;
  now?: string;
  expected: FilingStanding;
}[] = [
  { name: 'no election', input: { status: 'no_election' }, expected: { state: 'none' } },
  {
    name: 'no closing date',
    input: { status: 'dates_not_known', opensOn: null, closesOn: null, closesTime: null },
    expected: { state: 'unknown' },
  },
  {
    name: 'a closed window whose date is not on file',
    input: { status: 'closed', opensOn: null, closesOn: null, closesTime: null },
    expected: { state: 'unknown' },
  },
  { name: 'closed by the server', input: { status: 'closed' }, expected: { state: 'closed' } },
  {
    name: 'an opening two days away',
    input: {},
    expected: { state: 'opens', opensInDays: 2, closesInDays: 4 },
  },
  {
    name: 'not open yet, with no opening day sent',
    input: { opensOn: null },
    expected: { state: 'closes', closesInDays: 4 },
  },
  {
    name: 'an opening that is not known',
    input: { status: 'opens_not_known', opensOn: null },
    expected: { state: 'closes', closesInDays: 4 },
  },
  {
    name: 'open',
    input: { status: 'open', opensOn: '2027-01-02' },
    expected: { state: 'open', daysLeft: 4 },
  },
  {
    name: 'open by the server where no opening day is sent: the law sets none',
    input: { status: 'open', opensOn: null },
    expected: { state: 'open', daysLeft: 4 },
  },
  {
    name: 'an opening day that has come since the answer',
    input: {},
    now: '2027-01-05T05:00:00Z',
    expected: { state: 'open', daysLeft: 2 },
  },
  {
    name: 'the last minute before the opening day',
    input: {},
    now: '2027-01-05T04:59:59Z',
    expected: { state: 'opens', opensInDays: 1, closesInDays: 3 },
  },
  {
    name: 'an office the server has opened, on a device whose clock is behind',
    input: { status: 'open' },
    now: '2027-01-05T04:59:59Z',
    expected: { state: 'open', daysLeft: 3 },
  },
  {
    name: 'a closing hour that has passed since the answer',
    input: { status: 'open', opensOn: '2027-01-02' },
    now: '2027-01-07T22:00:00Z',
    expected: { state: 'closed' },
  },
  {
    name: 'a closing hour that has passed with the opening not known',
    input: { status: 'opens_not_known', opensOn: null },
    now: '2027-01-07T22:00:00Z',
    expected: { state: 'closed' },
  },
  {
    name: 'the second before the closing hour',
    input: { status: 'open', opensOn: '2027-01-02' },
    now: '2027-01-07T21:59:59Z',
    expected: { state: 'open', daysLeft: 0 },
  },
  {
    name: 'a last day with no closing hour, to its last minute',
    input: { status: 'open', opensOn: '2027-01-02', closesTime: null },
    now: '2027-01-08T04:59:59Z',
    expected: { state: 'open', daysLeft: 0 },
  },
  {
    name: 'the midnight after a last day with no closing hour',
    input: { status: 'open', opensOn: '2027-01-02', closesTime: null },
    now: '2027-01-08T05:00:00Z',
    expected: { state: 'closed' },
  },
  {
    name: 'a track, sent without a status, whose opening is not known',
    input: { status: null, opensOn: null },
    expected: { state: 'closes', closesInDays: 4 },
  },
  {
    name: 'a track for which the law sets no opening',
    input: { status: null, opensOn: null, openingBasis: 'not_set_by_law' },
    expected: { state: 'open', daysLeft: 4 },
  },
  {
    name: 'a track that has opened',
    input: { status: null, opensOn: '2027-01-03' },
    expected: { state: 'open', daysLeft: 4 },
  },
];

describe('filingStanding', () => {
  it.each(ROWS)('$name', async ({ input, now, expected }) => {
    // The office's clock decides, whatever zone the device is in.
    await eachZone((zone) => {
      expect(filingStanding({ ...WINDOW, ...input }, new Date(now ?? NOON)), zone).toEqual(
        expected,
      );
    });
  });
});

describe('officeFilingStanding', () => {
  const OFFICE: OfficeFiling = {
    filingStatus: 'not_open_yet',
    filingOpens: '2027-01-05',
    filingDeadline: { date: '2027-01-07', time: '17:00', timezone: null },
    jurisdiction: { timezone: 'America/New_York' },
  };

  it('counts in the zone of the place where the deadline names none', () => {
    expect(officeFilingStanding(OFFICE, new Date('2027-01-05T04:59:59Z')).state).toBe('opens');
    expect(officeFilingStanding(OFFICE, new Date('2027-01-05T05:00:00Z')).state).toBe('open');
  });

  it('says nothing of an opening an older answer does not hold', () => {
    const older: OfficeFiling = { ...OFFICE };
    delete older.filingOpens;
    expect(officeFilingStanding(older, new Date(NOON))).toEqual({
      state: 'closes',
      closesInDays: 4,
    });
  });
});
