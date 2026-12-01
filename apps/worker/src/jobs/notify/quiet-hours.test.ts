import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { splitByQuietHours } from './quiet-hours.ts';
import type { QuietTokenRow } from './quiet-hours.ts';

// TEST-quiet-hours per device: each case runs under both test zones of the process.

const SESSIONS = Array.from(
  { length: 11 },
  (_, index) => `0195d2c4-0000-7000-8000-${String(index + 1).padStart(12, '0')}`,
);

function session(index: number): string {
  const id = SESSIONS[index];
  if (id === undefined) {
    throw new RangeError('No such fixture session.');
  }
  return id;
}

function token(index: number, timezone: string | null): QuietTokenRow {
  return {
    token: `ExponentPushToken[fixture-${String(index)}]`,
    sessionId: session(index),
    timezone,
  };
}

function split(tokens: readonly QuietTokenRow[], now: string) {
  return splitByQuietHours(tokens, new Date(now));
}

function deferredTo(tokens: readonly QuietTokenRow[], now: string): string[] {
  return split(tokens, now).deferred.map((group) => group.at.toISOString());
}

describe('splitByQuietHours', () => {
  it('evening is quiet', async () => {
    await eachZone(() => {
      const result = split([token(0, 'America/Chicago')], '2027-03-02T03:30:00Z');
      expect(result.awake).toEqual([]);
      expect(result.deferred).toEqual([
        { at: new Date('2027-03-02T14:00:00Z'), sessionIds: [session(0)] },
      ]);
    });
  });

  it('last quiet minute', async () => {
    await eachZone(() => {
      expect(deferredTo([token(0, 'America/Chicago')], '2027-03-02T13:59:00Z')).toEqual([
        '2027-03-02T14:00:00.000Z',
      ]);
    });
  });

  it('quiet ends at 8', async () => {
    await eachZone(() => {
      const tokens = [token(0, 'America/Chicago')];
      expect(split(tokens, '2027-03-02T14:00:00Z')).toEqual({ awake: tokens, deferred: [] });
    });
  });

  it('quiet starts at 9 pm', async () => {
    await eachZone(() => {
      const tokens = [token(0, 'America/Chicago')];
      expect(split(tokens, '2027-03-03T02:59:00Z')).toEqual({ awake: tokens, deferred: [] });
      const late = split(tokens, '2027-03-03T03:00:00Z');
      expect(late.awake).toEqual([]);
      expect(late.deferred.map((group) => group.at.toISOString())).toEqual([
        '2027-03-03T14:00:00.000Z',
      ]);
    });
  });

  it('across the change to summer time', async () => {
    await eachZone(() => {
      expect(deferredTo([token(0, 'America/New_York')], '2027-03-14T05:00:00Z')).toEqual([
        '2027-03-14T12:00:00.000Z',
      ]);
    });
  });

  it('per device', async () => {
    await eachZone(() => {
      const newYork = token(0, 'America/New_York');
      const losAngeles = token(1, 'America/Los_Angeles');
      const result = split([newYork, losAngeles], '2027-03-02T03:30:00Z');
      expect(result.awake).toEqual([losAngeles]);
      expect(result.deferred).toEqual([
        { at: new Date('2027-03-02T13:00:00Z'), sessionIds: [session(0)] },
      ]);
    });
  });

  it('a missing or unknown zone uses Eastern time', async () => {
    await eachZone(() => {
      const result = split([token(0, null), token(1, 'Mars/Base')], '2027-03-02T03:30:00Z');
      expect(result.awake).toEqual([]);
      expect(result.deferred).toEqual([
        { at: new Date('2027-03-02T13:00:00Z'), sessionIds: [session(0), session(1)] },
      ]);
    });
  });

  it('devices of one zone share a group', async () => {
    await eachZone(() => {
      // Given out of order: the group's session ids are sorted.
      const result = split(
        [token(1, 'America/Chicago'), token(0, 'America/Chicago')],
        '2027-03-02T03:30:00Z',
      );
      expect(result.deferred).toEqual([
        { at: new Date('2027-03-02T14:00:00Z'), sessionIds: [session(0), session(1)] },
      ]);
    });
  });

  it('a group holds at most ten sessions', async () => {
    await eachZone(() => {
      const tokens = SESSIONS.map((_, index) => token(index, 'America/Chicago'));
      const result = split(tokens, '2027-03-02T03:30:00Z');
      expect(result.deferred.map((group) => group.sessionIds.length)).toEqual([10, 1]);
      expect(result.deferred.map((group) => group.at.toISOString())).toEqual([
        '2027-03-02T14:00:00.000Z',
        '2027-03-02T14:00:00.000Z',
      ]);
      expect(result.deferred.flatMap((group) => group.sessionIds)).toEqual(SESSIONS);
    });
  });

  it('groups are earliest first and a session appears once', async () => {
    await eachZone(() => {
      const result = split(
        [
          token(0, 'America/Los_Angeles'),
          token(1, 'America/New_York'),
          // A second token of one session counts the session once.
          { ...token(1, 'America/New_York'), token: 'ExponentPushToken[fixture-other]' },
        ],
        '2027-03-02T06:30:00Z',
      );
      expect(result.deferred).toEqual([
        { at: new Date('2027-03-02T13:00:00Z'), sessionIds: [session(1)] },
        { at: new Date('2027-03-02T16:00:00Z'), sessionIds: [session(0)] },
      ]);
    });
  });
});
