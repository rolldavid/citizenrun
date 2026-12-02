import { localDateTimeIn } from '@citizenrun/shared';
import { describe, expect, expectTypeOf, it } from 'vitest';

import { isShownInActivity } from './activity.build';
import * as activityFixtures from './activity.fixtures';
import type { ActivityViewModel } from './activity.types';

function dataOf(vm: ActivityViewModel) {
  if (vm.status !== 'ready') throw new Error(`expected ready, got ${vm.status}`);
  return vm.data;
}

const READY = [
  activityFixtures.activityMixed,
  activityFixtures.activityStale,
  activityFixtures.activityPinned,
  activityFixtures.activityReminders,
  activityFixtures.activityEmpty,
  activityFixtures.activityPushOff,
  activityFixtures.activityPushBlocked,
  activityFixtures.activityLoadingMore,
  activityFixtures.activityMoreFailed,
  activityFixtures.activityLongText,
];

describe('the activity fixtures', () => {
  it('exports exactly the named fixtures', () => {
    expect(Object.keys(activityFixtures).sort()).toEqual(
      [
        'activityLoading',
        'activityError',
        'activityOffline',
        'activityStale',
        'activityMixed',
        'activityPinned',
        'activityReminders',
        'activityEmpty',
        'activityPushOff',
        'activityPushBlocked',
        'activityLoadingMore',
        'activityMoreFailed',
        'activityLongText',
      ].sort(),
    );
  });

  it('every fixture is an ActivityViewModel', () => {
    expectTypeOf(activityFixtures.activityLoading).toExtend<ActivityViewModel>();
    expectTypeOf(activityFixtures.activityError).toExtend<ActivityViewModel>();
    expectTypeOf(activityFixtures.activityOffline).toExtend<ActivityViewModel>();
    for (const fixture of READY) {
      expectTypeOf(fixture).toExtend<ActivityViewModel>();
      expect(fixture.status).toBe('ready');
    }
    expect(activityFixtures.activityError).toMatchObject({ status: 'error', code: 'unavailable' });
    expect(activityFixtures.activityStale.stale).toBe(true);
  });

  it('holds only the kinds Activity draws', () => {
    for (const fixture of READY) {
      const data = dataOf(fixture);
      const rows = [...data.pinned, ...data.days.flatMap((day) => day.rows)];
      for (const row of rows) {
        expect(isShownInActivity(row.notification), row.notification.type).toBe(true);
        expect(row.action).toBeNull();
      }
    }
  });

  it('today and yesterday are relative', () => {
    const today = localDateTimeIn('America/New_York', new Date()).date;
    const mixed = dataOf(activityFixtures.activityMixed);
    expect(mixed.zone).toBe('America/New_York');
    expect(mixed.days[0]?.date).toBe(today);
    expect(mixed.days).toHaveLength(2);
    expect((mixed.days[1]?.date ?? today) < today).toBe(true);
  });

  it('draws each state the screen needs', () => {
    const mixed = dataOf(activityFixtures.activityMixed);
    const mixedRows = mixed.days.flatMap((day) => day.rows);
    expect(mixedRows.filter((row) => !row.notification.read)).toHaveLength(1);
    expect(mixed.days[0]?.rows.map((row) => row.notification.type)).toEqual([
      'public_declaration',
      'public_declaration',
      'account_notice',
    ]);
    expect(mixed.days[1]?.rows.map((row) => row.notification.type)).toEqual([
      'deadline_reminder',
      'public_declaration',
    ]);
    expect(mixed.pinned).toEqual([]);

    const pinned = dataOf(activityFixtures.activityPinned);
    expect(pinned.pinned.map((row) => row.notification.type)).toEqual([
      'deadline_changed',
      'deadline_changed',
    ]);
    expect(pinned.pinned.every((row) => row.notification.pinned && !row.notification.read)).toBe(
      true,
    );

    const reminders = dataOf(activityFixtures.activityReminders);
    expect(reminders.days).toHaveLength(1);
    expect(reminders.days[0]?.rows).toHaveLength(3);

    expect(dataOf(activityFixtures.activityEmpty).days).toEqual([]);
    expect(dataOf(activityFixtures.activityPushOff).push.permission).toBe('denied');
    expect(dataOf(activityFixtures.activityPushBlocked).push.permission).toBe('blocked');
    expect(dataOf(activityFixtures.activityLoadingMore).list.status).toBe('loadingMore');
    expect(dataOf(activityFixtures.activityMoreFailed).list.status).toBe('moreFailed');
  });

  it('carries the long text', () => {
    const rows = dataOf(activityFixtures.activityLongText).days.flatMap((day) => day.rows);
    const titles = rows.map((row) =>
      'office' in row.notification ? row.notification.office.title.length : 0,
    );
    expect(titles).toEqual([120, 120]);
    expect(rows[0]?.notification.actors[0]?.handle).toHaveLength(30);
  });
});
