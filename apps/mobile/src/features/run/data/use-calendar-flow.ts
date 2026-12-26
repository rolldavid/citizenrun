import { useCallback, useMemo, useRef, useState } from 'react';

import { calendar } from '@/platform/calendar';
import type { CalendarEventInput } from '@/platform/calendar';
import { session } from '@/platform/session';

import { calendarEventKey } from './calendar-events';
import type { RunCalendarEvent } from './calendar-events';
import type { RunCalendarFlow, RunCalendarStatus, RunCalendarTexts } from './run-flows.types';

/** The office page's address on phones, where the API origin is absolute; null on the web or without one. */
function officePageUrl(officeSlug: string): string | null {
  let origin: string;
  try {
    origin = session.apiOrigin;
  } catch {
    return null; // session.no_origin
  }
  return origin === '' ? null : `${origin}/office/${encodeURIComponent(officeSlug)}`;
}

/**
 * The plan's dates into the phone's calendar (PM-calendar, D-172), or the calendar file on the web.
 * The permission is asked only here, after the press on "Add to calendar".
 */
export function useCalendarFlow(input: {
  declarationId: string;
  officeSlug: string;
  events: readonly RunCalendarEvent[];
}): RunCalendarFlow {
  const { declarationId, officeSlug, events } = input;
  const [status, setStatus] = useState<RunCalendarStatus>('idle');
  const busy = useRef(false);

  const onAdd = useCallback(
    (texts: RunCalendarTexts) => {
      if (busy.current || events.length === 0) {
        return;
      }
      busy.current = true;
      const run = async (): Promise<RunCalendarStatus> => {
        let state = await calendar.getPermission();
        if (state === 'undetermined' || state === 'denied') {
          setStatus('asking');
          state = await calendar.requestPermission();
        }
        if (state === 'blocked') {
          return 'blocked'; // never asked again in this state
        }
        if (state !== 'granted' && state !== 'limited') {
          return 'denied';
        }
        const url = officePageUrl(officeSlug);
        const inputs: CalendarEventInput[] = [];
        for (const event of events) {
          const kind = calendarEventKey(event);
          const text = texts.byKey[kind];
          if (text !== undefined) {
            inputs.push({
              declarationId,
              kind,
              date: event.date,
              title: text.title,
              notes: text.notes,
              url: event.sourceUrl ?? url,
            });
          }
        }
        if (inputs.length === 0) {
          return 'idle';
        }
        setStatus('adding');
        const outcome = await calendar.addEvents(inputs, texts.ownCalendarName);
        switch (outcome.kind) {
          case 'done':
            return 'added';
          case 'denied':
            return outcome.state === 'blocked' ? 'blocked' : 'denied';
          case 'failed':
            return 'failed';
          case 'unsupported':
            return 'idle';
        }
      };
      void run()
        .catch((): RunCalendarStatus => 'failed')
        .then((next) => {
          busy.current = false;
          setStatus(next);
        });
    },
    [declarationId, officeSlug, events],
  );

  const onDownload = useCallback(() => {
    calendar.downloadDeclarationFile(declarationId);
  }, [declarationId]);

  return useMemo(
    () => ({
      oneTap: calendar.oneTapSupported,
      updates: calendar.updatesSupported,
      status,
      onAdd,
      onDownload,
    }),
    [status, onAdd, onDownload],
  );
}
