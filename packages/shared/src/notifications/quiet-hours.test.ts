import { describe, expect, it } from 'vitest';
import { eachZone } from '../testing/zones.ts';
import {
  QUIET_END_HOUR,
  QUIET_START_HOUR,
  ignoresQuietHours,
  isQuietHour,
  nextQuietEnd,
} from './quiet-hours.ts';

type QuietCase = {
  name: string;
  zone: string | null;
  now: string;
  quiet: boolean;
  end: string | null;
};

const CASES: readonly QuietCase[] = [
  {
    name: 'evening is quiet',
    zone: 'America/Chicago',
    now: '2027-03-02T03:30:00Z',
    quiet: true,
    end: '2027-03-02T14:00:00Z',
  },
  {
    name: 'last quiet minute',
    zone: 'America/Chicago',
    now: '2027-03-02T13:59:00Z',
    quiet: true,
    end: '2027-03-02T14:00:00Z',
  },
  {
    name: 'quiet ends at 8',
    zone: 'America/Chicago',
    now: '2027-03-02T14:00:00Z',
    quiet: false,
    end: '2027-03-03T14:00:00Z',
  },
  {
    name: 'quiet starts at 9 pm: 20:59 is not quiet',
    zone: 'America/Chicago',
    now: '2027-03-03T02:59:00Z',
    quiet: false,
    end: '2027-03-03T14:00:00Z',
  },
  {
    name: 'quiet starts at 9 pm: 21:00 is quiet',
    zone: 'America/Chicago',
    now: '2027-03-03T03:00:00Z',
    quiet: true,
    end: '2027-03-03T14:00:00Z',
  },
  {
    name: 'across the change to summer time',
    zone: 'America/New_York',
    now: '2027-03-14T05:00:00Z',
    quiet: true,
    end: '2027-03-14T12:00:00Z',
  },
  {
    name: 'across the change back to standard time',
    zone: 'America/New_York',
    now: '2027-11-07T05:30:00Z',
    quiet: true,
    end: '2027-11-07T13:00:00Z',
  },
  {
    name: 'summer time starts between the naive instant and the end',
    zone: 'America/Los_Angeles',
    now: '2027-03-14T08:00:00Z',
    quiet: true,
    end: '2027-03-14T15:00:00Z',
  },
  {
    name: 'standard time returns between the naive instant and the end',
    zone: 'America/Los_Angeles',
    now: '2027-11-07T07:30:00Z',
    quiet: true,
    end: '2027-11-07T16:00:00Z',
  },
  {
    name: 'per device: Eastern',
    zone: 'America/New_York',
    now: '2027-03-02T03:30:00Z',
    quiet: true,
    end: '2027-03-02T13:00:00Z',
  },
  {
    name: 'per device: Pacific',
    zone: 'America/Los_Angeles',
    now: '2027-03-02T03:30:00Z',
    quiet: false,
    end: null,
  },
  {
    name: 'unknown zones fall back to Eastern: null',
    zone: null,
    now: '2027-03-02T03:30:00Z',
    quiet: true,
    end: '2027-03-02T13:00:00Z',
  },
  {
    name: 'unknown zones fall back to Eastern: not a zone',
    zone: 'Not/AZone',
    now: '2027-03-02T03:30:00Z',
    quiet: true,
    end: '2027-03-02T13:00:00Z',
  },
  {
    name: 'far east: 22:00 is quiet',
    zone: 'Pacific/Kiritimati',
    now: '2027-03-02T08:00:00Z',
    quiet: true,
    end: '2027-03-02T18:00:00Z',
  },
  {
    name: 'far east: 17:30 is not quiet',
    zone: 'Pacific/Kiritimati',
    now: '2027-03-02T03:30:00Z',
    quiet: false,
    end: null,
  },
  {
    name: 'the end rolls over a month end',
    zone: 'America/Chicago',
    now: '2027-03-01T04:00:00Z',
    quiet: true,
    end: '2027-03-01T14:00:00Z',
  },
  {
    name: 'the end rolls over a year end',
    zone: 'America/Chicago',
    now: '2028-01-01T04:00:00Z',
    quiet: true,
    end: '2028-01-01T14:00:00Z',
  },
];

describe('quiet hours', () => {
  it('runs from 21:00 to 08:00', () => {
    expect(QUIET_START_HOUR).toBe(21);
    expect(QUIET_END_HOUR).toBe(8);
  });

  for (const row of CASES) {
    it(`${row.name}: ${String(row.zone)} at ${row.now}`, async () => {
      await eachZone(() => {
        const now = new Date(row.now);
        expect(isQuietHour(now, row.zone)).toBe(row.quiet);
        if (row.end !== null) {
          expect(nextQuietEnd(now, row.zone).toISOString()).toBe(new Date(row.end).toISOString());
        }
      });
    });
  }

  it('the end is always later', async () => {
    await eachZone(() => {
      for (const row of CASES) {
        const now = new Date(row.now);
        expect(nextQuietEnd(now, row.zone).getTime()).toBeGreaterThan(now.getTime());
      }
    });
  });

  it('every quiet minute of a night ends at the same morning', async () => {
    await eachZone(() => {
      // 21:00 to 07:59 local in Chicago on the night of 2027-03-01 (UTC-6).
      const start = Date.parse('2027-03-02T03:00:00Z');
      const end = Date.parse('2027-03-02T14:00:00Z');
      for (let at = start; at < end; at += 15 * 60_000) {
        expect(isQuietHour(new Date(at), 'America/Chicago')).toBe(true);
        expect(nextQuietEnd(new Date(at), 'America/Chicago').getTime()).toBe(end);
      }
      expect(isQuietHour(new Date(end), 'America/Chicago')).toBe(false);
    });
  });

  it('changed deadlines ignore quiet hours', () => {
    expect(ignoresQuietHours('deadline_changed')).toBe(true);
    expect(ignoresQuietHours('government_ends')).toBe(true);
    expect(ignoresQuietHours('admin_alert')).toBe(true);
    expect(ignoresQuietHours('public_declaration')).toBe(false);
    expect(ignoresQuietHours('deadline_reminder')).toBe(false);
    expect(ignoresQuietHours('message')).toBe(false);
  });
});
