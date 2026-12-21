import { filingWindowState } from '@citizenrun/shared';
import type { FilingWindowInput } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { nextFilingChange, nextWindowChange } from './filing-clock';

const CHICAGO: FilingWindowInput = {
  opensOn: null,
  closesOn: '2026-11-20',
  closesTime: '17:00',
  zone: 'America/Chicago',
};

function iso(date: Date | null): string | null {
  return date === null ? null : date.toISOString();
}

describe('nextWindowChange', () => {
  it('is the sourced closing minute on the last day', () => {
    expect(iso(nextWindowChange(CHICAGO, new Date('2026-11-20T22:59:59.500Z')))).toBe(
      '2026-11-20T23:00:00.000Z',
    );
    expect(iso(nextWindowChange(CHICAGO, new Date('2026-11-20T15:12:30Z')))).toBe(
      '2026-11-20T23:00:00.000Z',
    );
    // At that instant the window is closed and stays closed.
    expect(filingWindowState(CHICAGO, new Date('2026-11-20T23:00:00Z')).state).toBe('closed');
    expect(nextWindowChange(CHICAGO, new Date('2026-11-20T23:00:00Z'))).toBeNull();
  });

  it('is the next midnight in the zone before the last day and on an untimed last day', () => {
    expect(iso(nextWindowChange(CHICAGO, new Date('2026-11-19T20:00:00Z')))).toBe(
      '2026-11-20T06:00:00.000Z',
    );
    const untimed = { ...CHICAGO, closesTime: null };
    expect(iso(nextWindowChange(untimed, new Date('2026-11-20T23:30:00Z')))).toBe(
      '2026-11-21T06:00:00.000Z',
    );
    expect(filingWindowState(untimed, new Date('2026-11-21T06:00:00Z')).state).toBe('closed');
    const notOpen = { ...CHICAGO, opensOn: '2026-11-10' };
    expect(iso(nextWindowChange(notOpen, new Date('2026-11-09T12:00:00Z')))).toBe(
      '2026-11-10T06:00:00.000Z',
    );
  });

  it('follows a daylight-saving change between now and the boundary', () => {
    const spring = {
      opensOn: null,
      closesOn: '2027-03-20',
      closesTime: null,
      zone: 'America/New_York',
    };
    // 00:30 EST on the day clocks go forward: the next midnight is 23.5 hours away.
    expect(iso(nextWindowChange(spring, new Date('2027-03-14T05:30:00Z')))).toBe(
      '2027-03-15T04:00:00.000Z',
    );
    const autumn = { ...spring, closesOn: '2027-11-20', closesTime: '17:00' };
    expect(iso(nextWindowChange(autumn, new Date('2027-11-07T04:30:00Z')))).toBe(
      '2027-11-08T05:00:00.000Z',
    );
  });

  it('is null for an unknown window and for a malformed closing time', () => {
    expect(nextWindowChange({ ...CHICAGO, closesOn: null }, new Date())).toBeNull();
    expect(
      nextWindowChange({ ...CHICAGO, closesTime: '5pm' }, new Date('2026-11-20T12:00:00Z')),
    ).toBeNull();
  });
});

describe('nextFilingChange', () => {
  it('is the earliest change among the windows', () => {
    const now = new Date('2026-11-20T21:00:00Z');
    const eastern = { ...CHICAGO, zone: 'America/New_York' };
    const later = { ...CHICAGO, closesOn: '2026-12-01' };
    expect(iso(nextFilingChange([later, CHICAGO, eastern], now))).toBe('2026-11-20T22:00:00.000Z');
    expect(nextFilingChange([], now)).toBeNull();
  });
});
