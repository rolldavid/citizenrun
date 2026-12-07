import { describe, expect, it } from 'vitest';
import { meetingTimes, parseEventTime } from './meetings.ts';
import type { StoredEvent } from './state.ts';

const TODAY = '2026-12-06'; // a Sunday

let next = 1;
function event(date: string, time: string | null, comment: string | null = null): StoredEvent {
  next += 1;
  return { id: String(next), date, time, comment, bodyName: 'City Council' };
}

/** Tuesdays of November 2026, then of October. */
const TUESDAYS = [
  '2026-11-03',
  '2026-11-10',
  '2026-11-17',
  '2026-11-24',
  '2026-10-06',
  '2026-10-13',
  '2026-10-20',
  '2026-10-27',
];

describe('parseEventTime', () => {
  it('reads h:mm AM|PM and HH:MM and nothing else', () => {
    expect(parseEventTime('2:00 PM')).toBe(14 * 60);
    expect(parseEventTime('12:30 pm')).toBe(12 * 60 + 30);
    expect(parseEventTime('12:15 AM')).toBe(15);
    expect(parseEventTime('7:00 p.m.')).toBe(19 * 60);
    expect(parseEventTime('18:30')).toBe(18 * 60 + 30);
    for (const text of [null, '', 'TBD', '13:00 PM', '25:00', 'Noon', '6 PM']) {
      expect(parseEventTime(text)).toBeNull();
    }
  });
});

describe('meetingTimes', () => {
  it('evening meetings give evenings', () => {
    const events = TUESDAYS.map((date) => event(date, '6:00 PM'));
    expect(meetingTimes(events, TODAY)).toEqual(['evenings']);
  });

  it('a Saturday meeting gives weekends', () => {
    const saturdays = ['2026-11-07', '2026-11-14', '2026-11-21'].map((date) =>
      event(date, '9:00 AM'),
    );
    const events = [...TUESDAYS.slice(0, 5).map((date) => event(date, '10:00 AM')), ...saturdays];
    // 5 of 8 in the daytime, 3 of 8 (37.5%) on a Saturday.
    expect(meetingTimes(events, TODAY)).toEqual(['daytime', 'weekends']);
  });

  it('special meetings are not counted', () => {
    const regular = TUESDAYS.slice(0, 6).map((date) => event(date, '2:00 PM'));
    const special = ['2026-11-04', '2026-11-05', '2026-11-12'].map((date) =>
      event(date, '7:00 PM', 'Special Meeting'),
    );
    const workshop = { ...event('2026-11-19', '7:00 PM'), bodyName: 'City Council Study Session' };
    expect(meetingTimes([...regular, ...special, workshop], TODAY)).toEqual(['daytime']);
  });

  it('fewer than six regular meetings give null', () => {
    const events = [
      ...TUESDAYS.slice(0, 5).map((date) => event(date, '6:00 PM')),
      event('2026-11-25', 'TBD'),
      event('2025-11-01', '6:00 PM'), // outside the 365 days
      event('2026-12-08', '6:00 PM'), // after today
    ];
    expect(meetingTimes(events, TODAY)).toBeNull();
  });

  it('a class under 20% is left out', () => {
    const evenings = [
      ...TUESDAYS,
      '2026-09-01',
      '2026-09-08',
      '2026-09-15',
      '2026-09-22',
      '2026-09-29',
      '2026-08-04',
    ].map((date) => event(date, '7:00 PM'));
    const days = ['2026-11-04', '2026-11-11', '2026-11-18'].map((date) => event(date, '10:00 AM'));
    // 14 evenings and 3 daytime meetings: 3 of 17 is under 20%.
    expect(meetingTimes([...evenings, ...days], TODAY)).toEqual(['evenings']);
    // With two fewer evenings, 3 of 15 is 20% exactly and counts.
    expect(meetingTimes([...evenings.slice(2), ...days], TODAY)).toEqual(['daytime', 'evenings']);
  });
});
