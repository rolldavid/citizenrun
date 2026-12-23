import type { BlockedUserView } from '@citizenrun/shared';

import { noop } from '@/lib/view-models/__fixtures__/common';
import { LONG_TEXT } from '@/lib/view-models/__fixtures__/long-text';
import {
  FIXTURE_AMES_ID,
  FIXTURE_BELL_ID,
  FIXTURE_DIAZ_ID,
  fixtureUser,
} from '@/lib/view-models/__fixtures__/social';

import type { SettingsBlockedViewModel } from './settings-blocked.types';

type Ready = Extract<SettingsBlockedViewModel, { status: 'ready' }>;
type Row = Ready['data']['blocked']['items'][number];

/** An instant `dayOffset` days from today (negative: before) at `hhmm` UTC, made when the module loads. */
function fixtureInstantAt(dayOffset: number, hhmm: string): string {
  const [hours = 0, minutes = 0] = hhmm.split(':').map(Number);
  const day = new Date();
  day.setUTCDate(day.getUTCDate() + dayOffset);
  day.setUTCHours(hours, minutes, 0, 0);
  return day.toISOString();
}

const BLOCKED: readonly BlockedUserView[] = [
  {
    user: fixtureUser({ id: FIXTURE_AMES_ID }),
    blockedAt: fixtureInstantAt(-12, '18:40'),
  },
  {
    user: fixtureUser({
      id: FIXTURE_BELL_ID,
      handle: 'test_bell',
      name: 'Bell Fixture',
      avatar: null,
    }),
    blockedAt: fixtureInstantAt(-5, '09:15'),
  },
  // A suspended account is listed like any other (E-USR-09)
  {
    user: fixtureUser({
      id: FIXTURE_DIAZ_ID,
      handle: 'test_diaz',
      name: 'Diaz Fixture',
      avatar: null,
    }),
    blockedAt: fixtureInstantAt(-1, '21:05'),
  },
];

function rows(unblockingIndex: number | null = null): Row[] {
  return BLOCKED.map((view, index) => ({
    view,
    unblocking: index === unblockingIndex,
    onUnblock: noop,
  }));
}

function readyWith(items: Row[]): Ready {
  return {
    status: 'ready',
    data: {
      blocked: { items, status: 'end', onEndReached: noop, onRetryMore: noop },
      errorCode: null,
    },
    refreshing: false,
    stale: false,
  };
}

export const blockedList = readyWith(rows()) satisfies SettingsBlockedViewModel;

export const blockedLongText = readyWith(
  rows().map((row) => ({
    ...row,
    view: {
      ...row.view,
      user: { ...row.view.user, name: LONG_TEXT.personName, handle: LONG_TEXT.handle },
    },
  })),
) satisfies SettingsBlockedViewModel;

export const blockedEmpty = readyWith([]) satisfies SettingsBlockedViewModel;

export const blockedUnblocking = readyWith(rows(1)) satisfies SettingsBlockedViewModel;

export const blockedLoading = { status: 'loading' } satisfies SettingsBlockedViewModel;

export const blockedError = {
  status: 'error',
  code: 'unavailable',
  onRetry: noop,
} satisfies SettingsBlockedViewModel;

export const blockedOffline = {
  status: 'offline',
  onRetry: noop,
} satisfies SettingsBlockedViewModel;

export const blockedStale = {
  ...readyWith(rows()),
  stale: true,
} satisfies SettingsBlockedViewModel;
