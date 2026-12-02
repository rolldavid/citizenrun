import type { ErrorCode } from '@citizenrun/shared';
import { useEffect, useRef, useState } from 'react';

import { useScreenFocused } from '@/lib/navigation';
import { failureCode, querySource, useIsOnline, viewStateOf } from '@/lib/view-models/query';
import { calendar } from '@/platform/calendar';
import { queryClient } from '@/platform/query-client';

import {
  createCalendarFeed,
  disableCalendarFeed,
  useCalendarFeedStatus,
  writeCalendarFeedEnabled,
} from '../data/calendar-feed';

import type { SettingsCalendarViewModel } from './settings-calendar.types';

type CalendarData = Extract<SettingsCalendarViewModel, { status: 'ready' }>['data'];
type Feed = CalendarData['feed'];
type Working = CalendarData['working'];
type OpenStatus = CalendarData['openStatus'];

/**
 * SCR-settings-calendar: E-CAL-03, E-CAL-04 and E-CAL-05; PM-calendar. The feed link carries the
 * calendar token, so it lives only in this hook's state from E-CAL-04's answer until the screen is left
 * (CTL-27, INV-40).
 */
export function useSettingsCalendarViewModel(): SettingsCalendarViewModel {
  const status = useCalendarFeedStatus();
  const focused = useScreenFocused();
  const online = useIsOnline();
  const [feed, setFeed] = useState<Feed>(null);
  const [working, setWorking] = useState<Working>(null);
  const [openStatus, setOpenStatus] = useState<OpenStatus>('idle');
  const [errorCode, setErrorCode] = useState<ErrorCode | null>(null);
  const busy = useRef(false);
  const inFront = useRef(focused);
  const [seenFocused, setSeenFocused] = useState(focused);

  // The link leaves with the screen: losing focus drops it, in the render that sees the change.
  if (seenFocused !== focused) {
    setSeenFocused(focused);
    if (!focused) {
      setFeed(null);
      setOpenStatus('idle');
    }
  }

  useEffect(() => {
    inFront.current = focused;
  }, [focused]);

  const run = (kind: 'create' | 'rotate' | 'disable'): void => {
    if (busy.current || !online) return;
    busy.current = true;
    setWorking(kind);
    setErrorCode(null);
    void (async () => {
      if (kind === 'disable') {
        const outcome = await disableCalendarFeed();
        if (outcome.ok) {
          setFeed(null);
          setOpenStatus('idle');
          writeCalendarFeedEnabled(queryClient.get(), false);
        } else {
          setErrorCode(failureCode(outcome.failure));
        }
      } else {
        const outcome = await createCalendarFeed();
        if (outcome.ok) {
          // An answer that comes after the screen was left is not shown on return.
          if (inFront.current) {
            setFeed({ url: outcome.value.url, webcalUrl: outcome.value.webcalUrl });
            setOpenStatus('idle');
          }
          writeCalendarFeedEnabled(queryClient.get(), true);
        } else {
          setErrorCode(failureCode(outcome.failure));
        }
      }
      busy.current = false;
      setWorking(null);
    })();
  };

  const onSubscribe = (): void => {
    if (feed === null) return;
    setOpenStatus('idle');
    void (async () => {
      let answer: OpenStatus;
      try {
        // PM-calendar chooses webcal: or https: by capability.
        answer = await calendar.openSubscribeLink(calendar.subscribeLink(feed));
      } catch {
        answer = 'failed';
      }
      setOpenStatus(answer);
    })();
  };

  return viewStateOf<CalendarData>(
    [querySource(status)],
    () => ({
      enabled: status.data?.enabled ?? false,
      feed,
      working,
      openStatus,
      errorCode,
      onCreate: () => {
        run('create');
      },
      onRotate: () => {
        run('rotate');
      },
      onDisable: () => {
        run('disable');
      },
      onSubscribe,
    }),
    online,
  );
}
