import type { CalendarTokenStatus } from '@citizenrun/shared';
import {
  createCalendarToken,
  deleteCalendarToken,
  getGetCalendarTokenQueryKey,
  useGetCalendarToken,
} from '@citizenrun/shared/api';
import type { QueryClient, UseQueryResult } from '@tanstack/react-query';

import { readMeFromCache, writeMeToCache } from '@/features/system';
import { attempt } from '@/lib/view-models/query';
import type { Outcome } from '@/lib/view-models/query';

// E-CAL-03
export function useCalendarFeedStatus(): UseQueryResult<
  CalendarTokenStatus | undefined,
  Error | null
> {
  return useGetCalendarToken();
}

// E-CAL-04: create or rotate. The answer carries the feed token: never through a mutation (whose
// cache keeps the result), never cached, stored or logged (CTL-27).
export function createCalendarFeed(): Promise<Outcome<{ url: string; webcalUrl: string }>> {
  return attempt(() => createCalendarToken());
}

// E-CAL-05
export function disableCalendarFeed(): Promise<Outcome<void>> {
  return attempt(() => deleteCalendarToken());
}

/** E-CAL-03's cached answer and Me's calendarFeedEnabled, after a create, rotate or turn-off. */
export function writeCalendarFeedEnabled(client: QueryClient, enabled: boolean): void {
  client.setQueryData<CalendarTokenStatus>(getGetCalendarTokenQueryKey(), { enabled });
  const me = readMeFromCache(client);
  if (me !== null) {
    writeMeToCache(client, { ...me, calendarFeedEnabled: enabled });
  }
}
