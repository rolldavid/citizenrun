import { describe, expect, expectTypeOf, it } from 'vitest';

import type { ViewState } from '@/lib/view-state';

import * as calendarFixtures from './settings-calendar.fixtures';
import type { SettingsCalendarViewModel } from './settings-calendar.types';
import * as notificationsFixtures from './settings-notifications.fixtures';
import type { SettingsNotificationsViewModel } from './settings-notifications.types';

function namesOf(module: object): string[] {
  return Object.keys(module).sort();
}

function dataOf<D>(view: ViewState<D>): D {
  if (view.status !== 'ready') throw new Error(`expected ready, got ${view.status}`);
  return view.data;
}

describe('the notification and calendar settings fixtures', () => {
  it('exports exactly the named fixtures', () => {
    expect(namesOf(notificationsFixtures)).toEqual(
      [
        'notificationsDefault',
        'notificationsPushOff',
        'notificationsPushBlocked',
        'notificationsMoneyVotesOff',
        'notificationsNotRegistered',
        'notificationsWeb',
        'notificationsNoEmail',
        'notificationsEmailBouncing',
        'notificationsSaving',
        'notificationsSaveFailed',
        'notificationsLoading',
        'notificationsError',
        'notificationsOffline',
        'notificationsStale',
      ].sort(),
    );
    expect(namesOf(calendarFixtures)).toEqual(
      [
        'calendarOff',
        'calendarCreating',
        'calendarJustCreated',
        'calendarOn',
        'calendarSaveFailed',
        'calendarLoading',
        'calendarError',
        'calendarOffline',
        'calendarStale',
      ].sort(),
    );
  });

  it('every fixture satisfies its view-model', () => {
    expectTypeOf(
      notificationsFixtures.notificationsDefault,
    ).toExtend<SettingsNotificationsViewModel>();
    expectTypeOf(
      notificationsFixtures.notificationsPushOff,
    ).toExtend<SettingsNotificationsViewModel>();
    expectTypeOf(
      notificationsFixtures.notificationsPushBlocked,
    ).toExtend<SettingsNotificationsViewModel>();
    expectTypeOf(
      notificationsFixtures.notificationsMoneyVotesOff,
    ).toExtend<SettingsNotificationsViewModel>();
    expectTypeOf(
      notificationsFixtures.notificationsNotRegistered,
    ).toExtend<SettingsNotificationsViewModel>();
    expectTypeOf(notificationsFixtures.notificationsWeb).toExtend<SettingsNotificationsViewModel>();
    expectTypeOf(
      notificationsFixtures.notificationsNoEmail,
    ).toExtend<SettingsNotificationsViewModel>();
    expectTypeOf(
      notificationsFixtures.notificationsEmailBouncing,
    ).toExtend<SettingsNotificationsViewModel>();
    expectTypeOf(
      notificationsFixtures.notificationsSaving,
    ).toExtend<SettingsNotificationsViewModel>();
    expectTypeOf(
      notificationsFixtures.notificationsSaveFailed,
    ).toExtend<SettingsNotificationsViewModel>();
    expectTypeOf(
      notificationsFixtures.notificationsLoading,
    ).toExtend<SettingsNotificationsViewModel>();
    expectTypeOf(
      notificationsFixtures.notificationsError,
    ).toExtend<SettingsNotificationsViewModel>();
    expectTypeOf(
      notificationsFixtures.notificationsOffline,
    ).toExtend<SettingsNotificationsViewModel>();
    expectTypeOf(
      notificationsFixtures.notificationsStale,
    ).toExtend<SettingsNotificationsViewModel>();
    expectTypeOf(calendarFixtures.calendarOff).toExtend<SettingsCalendarViewModel>();
    expectTypeOf(calendarFixtures.calendarCreating).toExtend<SettingsCalendarViewModel>();
    expectTypeOf(calendarFixtures.calendarJustCreated).toExtend<SettingsCalendarViewModel>();
    expectTypeOf(calendarFixtures.calendarOn).toExtend<SettingsCalendarViewModel>();
    expectTypeOf(calendarFixtures.calendarSaveFailed).toExtend<SettingsCalendarViewModel>();
    expectTypeOf(calendarFixtures.calendarLoading).toExtend<SettingsCalendarViewModel>();
    expectTypeOf(calendarFixtures.calendarError).toExtend<SettingsCalendarViewModel>();
    expectTypeOf(calendarFixtures.calendarOffline).toExtend<SettingsCalendarViewModel>();
    expectTypeOf(calendarFixtures.calendarStale).toExtend<SettingsCalendarViewModel>();
  });

  it('the notification fixtures hold the states they are named for', () => {
    expect(dataOf(notificationsFixtures.notificationsDefault)).toMatchObject({
      push: { supported: true, permission: 'granted', registered: true },
      hasEmail: true,
      emailStatus: 'ok',
      saving: null,
      errorCode: null,
      accountHref: '/settings/account',
    });
    expect(dataOf(notificationsFixtures.notificationsDefault).settings.items).toHaveLength(21);
    expect(dataOf(notificationsFixtures.notificationsPushOff).push).toEqual({
      supported: true,
      permission: 'denied',
      registered: false,
    });
    expect(dataOf(notificationsFixtures.notificationsPushBlocked).push.permission).toBe('blocked');
    expect(
      dataOf(notificationsFixtures.notificationsMoneyVotesOff)
        .settings.items.filter((item) => !item.push)
        .map((item) => item.type),
    ).toEqual(['new_vote', 'new_money']);
    expect(dataOf(notificationsFixtures.notificationsNotRegistered).push).toEqual({
      supported: true,
      permission: 'granted',
      registered: false,
    });
    expect(dataOf(notificationsFixtures.notificationsWeb).push).toMatchObject({
      supported: false,
      permission: 'unsupported',
    });
    expect(dataOf(notificationsFixtures.notificationsNoEmail).hasEmail).toBe(false);
    expect(dataOf(notificationsFixtures.notificationsEmailBouncing).emailStatus).toBe('bounced');
    expect(dataOf(notificationsFixtures.notificationsSaving).saving).toBe('push:deadline_reminder');
    expect(dataOf(notificationsFixtures.notificationsSaveFailed).errorCode).toBe('unavailable');
    expect(notificationsFixtures.notificationsStale).toMatchObject({
      status: 'ready',
      stale: true,
    });
  });

  it('the calendar fixtures hold the states they are named for', () => {
    expect(dataOf(calendarFixtures.calendarOff)).toMatchObject({ enabled: false, feed: null });
    expect(dataOf(calendarFixtures.calendarCreating).working).toBe('create');
    expect(dataOf(calendarFixtures.calendarOn)).toMatchObject({ enabled: true, feed: null });
    expect(dataOf(calendarFixtures.calendarSaveFailed)).toMatchObject({
      enabled: true,
      errorCode: 'rate_limited',
    });
    expect(calendarFixtures.calendarStale).toMatchObject({ status: 'ready', stale: true });
  });

  it('the calendar fixture link is on a reserved test domain', () => {
    const feed = dataOf(calendarFixtures.calendarJustCreated).feed;
    expect(dataOf(calendarFixtures.calendarJustCreated).enabled).toBe(true);
    expect(feed).not.toBeNull();
    const https = new URL(feed?.url ?? '');
    const webcal = new URL(feed?.webcalUrl ?? '');
    expect(https.protocol).toBe('https:');
    expect(webcal.protocol).toBe('webcal:');
    for (const url of [https, webcal]) {
      expect(url.hostname).toBe('example.test');
      expect(url.pathname).toBe(`/v1/calendar/${'f'.repeat(43)}.ics`);
    }
  });
});
