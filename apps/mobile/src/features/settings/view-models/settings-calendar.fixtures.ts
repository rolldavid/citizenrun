import { noop } from '@/lib/view-models/__fixtures__/common';

import type { SettingsCalendarViewModel } from './settings-calendar.types';

type Ready = Extract<SettingsCalendarViewModel, { status: 'ready' }>;
type CalendarData = Ready['data'];

// An obviously fake token on a reserved test domain.
const FIXTURE_TOKEN = 'f'.repeat(43);
const FIXTURE_FEED: NonNullable<CalendarData['feed']> = {
  url: `https://example.test/v1/calendar/${FIXTURE_TOKEN}.ics`,
  webcalUrl: `webcal://example.test/v1/calendar/${FIXTURE_TOKEN}.ics`,
};

function readyWith(
  overrides: Partial<Pick<CalendarData, 'enabled' | 'feed' | 'working' | 'errorCode'>> = {},
): Ready {
  return {
    status: 'ready',
    data: {
      enabled: overrides.enabled ?? false,
      feed: overrides.feed ?? null,
      working: overrides.working ?? null,
      openStatus: 'idle',
      errorCode: overrides.errorCode ?? null,
      onCreate: noop,
      onRotate: noop,
      onDisable: noop,
      onSubscribe: noop,
    },
    refreshing: false,
    stale: false,
  };
}

export const calendarOff = readyWith() satisfies SettingsCalendarViewModel;

export const calendarCreating = readyWith({
  working: 'create',
}) satisfies SettingsCalendarViewModel;

export const calendarJustCreated = readyWith({
  enabled: true,
  feed: FIXTURE_FEED,
}) satisfies SettingsCalendarViewModel;

export const calendarOn = readyWith({ enabled: true }) satisfies SettingsCalendarViewModel;

export const calendarSaveFailed = readyWith({
  enabled: true,
  errorCode: 'rate_limited',
}) satisfies SettingsCalendarViewModel;

export const calendarLoading = { status: 'loading' } satisfies SettingsCalendarViewModel;

export const calendarError = {
  status: 'error',
  code: 'internal',
  onRetry: noop,
} satisfies SettingsCalendarViewModel;

export const calendarOffline = {
  status: 'offline',
  onRetry: noop,
} satisfies SettingsCalendarViewModel;

export const calendarStale = {
  ...readyWith({ enabled: true }),
  stale: true,
} satisfies SettingsCalendarViewModel;
