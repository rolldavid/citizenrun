import { describe, expect, it } from 'vitest';
import { LegistarDiscoverySchema, loadLegistarDiscovery } from '../../lib/data-files-local.ts';
import { parseLegistarEvents } from '../../sources/legistar.ts';
import { meetingClasses, meetingTimes, parseEventTime } from './meetings.ts';
import { LegistarClientStateSchema, emptyClientState, storedEvent } from './state.ts';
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

/** An `Events` row as the Legistar Web API answers it; the body and comments are fixtures. */
function eventRow(
  id: number,
  date: string,
  time: string | null,
  comment: string | null = null,
): Record<string, unknown> {
  return {
    EventId: id,
    EventBodyId: 138,
    EventBodyName: 'Fixture City Council',
    EventDate: `${date}T00:00:00`,
    EventTime: time,
    EventComment: comment,
    EventLastModifiedUtc: `${date}T22:15:04.17`,
    EventInSiteURL: null,
  };
}

describe('the chain from a Legistar Events reply to meeting times', () => {
  it('reads the reply, keeps it as the stored state does and gives the classes', () => {
    const reply = [
      ...TUESDAYS.map((date, at) =>
        eventRow(
          100 + at,
          date,
          '6:00 PM',
          at === 0 ? 'Regular Meeting\r\nCouncil Chambers' : null,
        ),
      ),
      eventRow(200, '2026-11-05', '10:00 AM', 'SPECIAL MEETING\r\nJoin virtually by the link'),
      eventRow(201, '2026-11-12', '9:00 AM', '** SPECIAL** - CANCELLED'),
      eventRow(202, '2026-11-19', '1:00 PM', 'Budget Workshop I'),
      eventRow(203, '2026-11-20', '8:00 AM', 'CANCELED - Joint Meeting with the County Board'),
      eventRow(204, '2026-11-21', null),
    ];
    const state = LegistarClientStateSchema.parse({
      ...emptyClientState('fixtureville'),
      main_body_id: '138',
      events: parseLegistarEvents(reply).map(storedEvent),
      processed_on: TODAY,
      processed_at: `${TODAY}T03:20:00.000Z`,
    });
    expect(state.events).toHaveLength(13);
    // The four irregular meetings and the one with no time are not counted.
    expect(meetingClasses(state.events, TODAY)).toEqual(TUESDAYS.map(() => 'evenings'));
    expect(meetingTimes(state.events, TODAY)).toEqual(['evenings']);
  });

  it('a client the host refused has no stored events and so no meeting times', () => {
    // A refused read leaves the stored state as it was: empty for a client never read.
    expect(meetingTimes(emptyClientState('fixtureville').events, TODAY)).toBeNull();
    // Events read once and not read again for more than a year give none either.
    const stale = TUESDAYS.map((date) => event(date.replace('2026-', '2025-'), '6:00 PM'));
    expect(meetingTimes(stale, '2026-10-05')).toEqual(['evenings']);
    expect(meetingTimes(stale, TODAY)).toBeNull();
  });
});

describe('data/legistar-discovery.yaml', () => {
  it('parses, and every entry is a checked client of its own Census unit', async () => {
    const file = await loadLegistarDiscovery();
    expect(LegistarDiscoverySchema.safeParse(file).success).toBe(true);
    for (const entry of file.clients) {
      expect(entry.jurisdiction).toBe(`census:${entry.pid6}`);
      expect(entry.checked_on <= file.progress.checked_through).toBe(true);
      if (entry.answer !== 'ok') {
        expect([entry.events_365, entry.last_event_on]).toEqual([null, null]);
      }
      if (entry.events_365 === 0) {
        expect(entry.last_event_on).toBeNull();
      }
      if (entry.last_event_on !== null) {
        expect(entry.events_365).toBeGreaterThan(0);
        expect(entry.last_event_on <= entry.checked_on).toBe(true);
        const days = (Date.parse(entry.checked_on) - Date.parse(entry.last_event_on)) / 86_400_000;
        expect(days).toBeLessThanOrEqual(365);
      }
    }
    const names = file.clients.map((entry) => entry.client);
    expect(new Set(names).size).toBe(names.length);
  });
});
