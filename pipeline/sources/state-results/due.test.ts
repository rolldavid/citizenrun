import { describe, expect, it } from 'vitest';
import {
  DUE_DAYS,
  UNCERTIFIED_DUE_DAYS,
  dueElectionDates,
  historyElectionDates,
  initialBackfillDates,
  isElectionNight,
  localDateTime,
} from './due.ts';

const LOS_ANGELES = 'America/Los_Angeles';
const NEW_YORK = 'America/New_York';
const ELECTION = '2027-08-03';

function due(now: string, zone = LOS_ANGELES, dates = [ELECTION]): readonly string[] {
  return dueElectionDates({ electionDates: dates, now: new Date(now), zone });
}

function night(now: string): boolean {
  return isElectionNight({ electionDates: [ELECTION], now: new Date(now), zone: LOS_ANGELES });
}

describe('localDateTime', () => {
  it('gives the local date and minutes since local midnight', () => {
    expect(localDateTime(new Date('2027-08-04T12:59:00.000Z'), LOS_ANGELES)).toEqual({
      date: '2027-08-04',
      minutes: 5 * 60 + 59,
    });
  });
});

describe('dueElectionDates', () => {
  it('not before six on the day after', () => {
    expect(due('2027-08-04T12:59:00.000Z')).toEqual([]);
  });

  it('six on the day after is due', () => {
    expect(due('2027-08-04T13:00:00.000Z')).toEqual(['2027-08-03']);
  });

  it('sixty days past is due', () => {
    // 12:00 in Los Angeles on 2027-10-02 (60 days after 2027-08-03).
    expect(due('2027-10-02T19:00:00.000Z')).toEqual(['2027-08-03']);
  });

  it('sixty-one days past is not', () => {
    expect(due('2027-10-03T19:00:00.000Z')).toEqual([]);
  });

  it('extends past 60 days for uncertified elections so November 3 is kept after January 2', () => {
    const nov2026 = ['2026-11-03'];
    // Without uncertifiedDates, 2027-01-03 (61 days past) drops 2026-11-03.
    expect(
      dueElectionDates({
        electionDates: nov2026,
        now: new Date('2027-01-03T19:00:00.000Z'),
        zone: LOS_ANGELES,
      }),
    ).toEqual([]);
    // With uncertifiedDates, 2026-11-03 stays due on 2027-01-03 and through day 120 (2027-03-03).
    expect(DUE_DAYS).toBe(60);
    expect(UNCERTIFIED_DUE_DAYS).toBe(120);
    expect(
      dueElectionDates({
        electionDates: nov2026,
        now: new Date('2027-01-03T19:00:00.000Z'),
        zone: LOS_ANGELES,
        uncertifiedDates: new Set(nov2026),
      }),
    ).toEqual(nov2026);
    expect(
      dueElectionDates({
        electionDates: nov2026,
        now: new Date('2027-03-03T19:00:00.000Z'),
        zone: LOS_ANGELES,
        uncertifiedDates: new Set(nov2026),
      }),
    ).toEqual(nov2026);
    // Day 121 (2027-03-04) closes the extended window.
    expect(
      dueElectionDates({
        electionDates: nov2026,
        now: new Date('2027-03-04T19:00:00.000Z'),
        zone: LOS_ANGELES,
        uncertifiedDates: new Set(nov2026),
      }),
    ).toEqual([]);
  });

  it('election day itself is not due', () => {
    // 10:00 in Los Angeles on the election date.
    expect(due('2027-08-03T17:00:00.000Z')).toEqual([]);
  });

  it('a future election is not due', () => {
    expect(due('2027-07-30T19:00:00.000Z')).toEqual([]);
  });

  it('daylight saving change', () => {
    const dates = ['2027-11-06'];
    // Standard time starts at 06:00Z on 2027-11-07: 10:59Z is 05:59 EST, 11:00Z is 06:00 EST.
    expect(due('2027-11-07T10:59:00.000Z', NEW_YORK, dates)).toEqual([]);
    expect(due('2027-11-07T11:00:00.000Z', NEW_YORK, dates)).toEqual(['2027-11-06']);
    // A fixed UTC-4 offset would read 06:30 here and call the date due.
    expect(due('2027-11-07T10:30:00.000Z', NEW_YORK, dates)).toEqual([]);
  });
});

describe('dueElectionDates for an election-night source (D-945)', () => {
  const nightDue = (now: string, pollsCloseLocal: string | null = '20:00') =>
    dueElectionDates({
      electionDates: [ELECTION],
      now: new Date(now),
      zone: LOS_ANGELES,
      electionNight: true,
      pollsCloseLocal,
    });

  it('election day is due after polls close for an election-night source', () => {
    // 19:59 and 20:00 on the election date, Los Angeles (UTC-7 in August).
    expect(nightDue('2027-08-04T02:59:00.000Z')).toEqual([]);
    expect(nightDue('2027-08-04T03:00:00.000Z')).toEqual([ELECTION]);
    // Through the night: 05:59 the next day, then 06:00 as for every source.
    expect(nightDue('2027-08-04T12:59:00.000Z')).toEqual([ELECTION]);
    expect(nightDue('2027-08-04T13:00:00.000Z')).toEqual([ELECTION]);
    // The same instants for a source without election-night reads.
    expect(due('2027-08-04T03:00:00.000Z')).toEqual([]);
    expect(due('2027-08-04T12:59:00.000Z')).toEqual([]);
  });

  it('a source without a readable poll-closing hour keeps the morning rule', () => {
    expect(nightDue('2027-08-04T03:00:00.000Z', null)).toEqual([]);
    expect(nightDue('2027-08-04T12:59:00.000Z', null)).toEqual([]);
    expect(nightDue('2027-08-04T13:00:00.000Z', null)).toEqual([ELECTION]);
  });
});

describe('isElectionNight', () => {
  it('election night', () => {
    // 17:00 on the election date and 05:59 the next day, Los Angeles (UTC-7 in August).
    expect(night('2027-08-04T00:00:00.000Z')).toBe(true);
    expect(night('2027-08-04T12:59:00.000Z')).toBe(true);
    // 16:59 on the election date and 06:00 the next day.
    expect(night('2027-08-03T23:59:00.000Z')).toBe(false);
    expect(night('2027-08-04T13:00:00.000Z')).toBe(false);
  });
});

describe('historyElectionDates', () => {
  const ARCHIVE = ['2014-11-04', '2018-03-06', '2018-11-06', '2023-05-06', ELECTION, '2027-11-02'];

  function history(now: string, fromYear: number): readonly string[] {
    return historyElectionDates({
      electionDates: [...ARCHIVE, '2018-03-06'],
      now: new Date(now),
      zone: LOS_ANGELES,
      fromYear,
    });
  }

  it('every past election from 1 January of the year on, each once', () => {
    // 12:00 in Los Angeles on 2027-09-17: far outside the due window for the archive.
    expect(history('2027-09-17T19:00:00.000Z', 2018)).toEqual([
      '2018-03-06',
      '2018-11-06',
      '2023-05-06',
      ELECTION,
    ]);
    expect(history('2027-09-17T19:00:00.000Z', 2019)).toEqual(['2023-05-06', ELECTION]);
  });

  it('keeps the night and morning rules for the newest election', () => {
    // Election night, then 05:59 and 06:00 the day after, Los Angeles.
    expect(history('2027-08-04T03:00:00.000Z', 2027)).toEqual([]);
    expect(history('2027-08-04T12:59:00.000Z', 2027)).toEqual([]);
    expect(history('2027-08-04T13:00:00.000Z', 2027)).toEqual([ELECTION]);
  });
});

describe('initialBackfillDates', () => {
  it('returns up to the per-run cap of unstored listed past dates newest first, respecting morning rules', () => {
    const listed = [
      '2023-04-04',
      '2024-11-05',
      '2025-04-01',
      '2025-11-04',
      '2026-11-03',
      '2027-04-06',
    ];
    expect(
      initialBackfillDates({
        listedDates: listed,
        now: new Date('2027-01-05T19:00:00.000Z'),
        zone: LOS_ANGELES,
        storedDates: new Set(['2025-11-04']),
        limit: 3,
      }),
    ).toEqual(['2024-11-05', '2025-04-01', '2026-11-03']);
    // Respects the 06:00 morning rule for an election held yesterday.
    expect(
      initialBackfillDates({
        listedDates: ['2026-11-03'],
        now: new Date('2026-11-04T13:59:00.000Z'), // 05:59 PST
        zone: LOS_ANGELES,
        storedDates: new Set(),
      }),
    ).toEqual([]);
  });
});
