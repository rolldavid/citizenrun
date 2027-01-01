import { beforeEach, describe, expect, it } from 'vitest';

import { FIXTURE_USER_ID } from '@/lib/view-models/__fixtures__/common';
import { storageFake } from '@/test/platform/storage';

import {
  nextReminder,
  noteReminder,
  noteReminderShown,
  remindersOf,
  wakeReminder,
} from './reminder-rhythm';
import type { ReminderKind } from './reminder-rhythm';

const OTHER_ID = '01890000-0000-7000-8000-0000000064a2';
const START = Date.parse('2027-01-05T09:00:00.000Z');
const HOUR = 1 / 24;
const day = (days: number): Date => new Date(START + days * 86_400_000);
const BOTH = ['email', 'chats'] as const;

function next(at: Date, due: readonly ReminderKind[], since = {}): ReminderKind | null {
  return nextReminder({ now: at, due, since, ...remindersOf(FIXTURE_USER_ID) });
}
/** The days on which one card stands for somebody who closes it each time at once. */
function daysOf(due: readonly ReminderKind[], days: number): [number, ReminderKind][] {
  const out: [number, ReminderKind][] = [];
  for (let at = 0; at <= days; at += 1) {
    const kind = next(day(at), due);
    if (kind === null) continue;
    noteReminderShown(FIXTURE_USER_ID, kind, day(at));
    noteReminder(FIXTURE_USER_ID, kind, day(at));
    out.push([at, kind]);
  }
  return out;
}

beforeEach(() => {
  storageFake.reset();
});

describe('the rhythm of the reminders', () => {
  it('is at once, after a day, a week and a month, and every month from then on', () => {
    expect(daysOf(['chats'], 130).map(([at]) => at)).toEqual([0, 1, 8, 38, 68, 98, 128]);
  });

  it('shows no two within a day, and the one for the chats first', () => {
    const days = daysOf(BOTH, 45);
    expect(days.slice(0, 4)).toEqual([
      [0, 'chats'],
      [1, 'chats'],
      [2, 'email'],
      [3, 'email'],
    ]);
    expect(new Set(days.map(([at]) => at)).size).toBe(days.length);
  });

  it('keeps one that was not closed, and shows no other on that day', () => {
    noteReminderShown(FIXTURE_USER_ID, 'email', day(0));
    expect(next(day(5 * HOUR), BOTH)).toBe('email');
    // It is not needed any more, and the other one waits for its day.
    expect(next(day(5 * HOUR), ['chats'])).toBeNull();
    expect(next(day(1), BOTH)).toBe('chats');
  });

  it('is nothing where nothing is needed, or not from now on', () => {
    expect(next(day(0), [])).toBeNull();
    expect(next(day(0), ['chats'], { chats: day(1).toISOString() })).toBeNull();
    expect(next(day(1), ['chats'], { chats: day(1).toISOString() })).toBe('chats');
  });

  it('is not held back by a clock that was ahead', () => {
    noteReminder(FIXTURE_USER_ID, 'chats', day(400));
    expect(next(day(0), ['chats'])).toBe('chats');
  });

  it('is of one person: who comes after them begins anew', () => {
    noteReminder(FIXTURE_USER_ID, 'chats', day(0));
    expect(remindersOf(FIXTURE_USER_ID).seen).toEqual({
      chats: { count: 1, lastAt: day(0).toISOString() },
    });
    expect(remindersOf(OTHER_ID)).toEqual({ seen: {} });
    noteReminder(OTHER_ID, 'email', day(0));
    expect(remindersOf(FIXTURE_USER_ID)).toEqual({ seen: {} });
  });
});

describe('what brings the reminder back before its time', () => {
  it('ends the rest of the one for the chats, once, and never within its day', () => {
    noteReminder(FIXTURE_USER_ID, 'chats', day(0));
    noteReminder(FIXTURE_USER_ID, 'chats', day(1));
    noteReminder(FIXTURE_USER_ID, 'email', day(2));
    expect(next(day(4), BOTH)).toBe('email');
    wakeReminder(FIXTURE_USER_ID, day(1.5));
    expect(next(day(2.5), BOTH)).toBeNull();
    expect(next(day(3), BOTH)).toBe('chats');
    noteReminder(FIXTURE_USER_ID, 'chats', day(3));
    // What it is said of has not happened again.
    wakeReminder(FIXTURE_USER_ID, day(1.5));
    expect(next(day(4), ['chats'])).toBeNull();
  });
});
