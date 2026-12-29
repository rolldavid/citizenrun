import { useCallback, useMemo, useRef, useState } from 'react';

import { calendar } from '@/platform/calendar';
import type { CalendarAddOutcome, CalendarEventInput, CalendarRepeat } from '@/platform/calendar';
import { queryClient } from '@/platform/query-client';
import { session } from '@/platform/session';

import { calendarEventKey } from './calendar-events';
import type { RunCalendarEvent } from './calendar-events';
import type {
  RunCalendarAnswer,
  RunCalendarFlow,
  RunCalendarStatus,
  RunCalendarTally,
  RunCalendarTexts,
} from './run-flows.types';
import { holdPerson } from './same-person';

type Answer = { status: RunCalendarAnswer; tally: RunCalendarTally };
type Shown = { status: RunCalendarStatus; said: RunCalendarAnswer; tally: RunCalendarTally };

function only(status: RunCalendarAnswer): Answer {
  return { status, tally: { added: 0, done: 0, changed: 0, total: 0 } };
}

const IDLE = only('idle');

function answerOf(outcome: CalendarAddOutcome, total: number): Answer {
  switch (outcome.kind) {
    case 'done': {
      const { added, updated } = outcome;
      return {
        status: updated > 0 ? 'updated' : added > 0 ? 'added' : 'already',
        tally: { added, done: total, changed: 0, total },
      };
    }
    case 'partial': {
      const { added, updated, unchanged, code } = outcome;
      return {
        status: code === 'calendar.check_failed' ? 'unchecked' : 'partial',
        tally: { added, done: added + updated + unchanged, changed: 0, total },
      };
    }
    case 'changed': {
      const { added, unchanged, changed } = outcome;
      return {
        status: 'changed',
        tally: { added, done: added + unchanged, changed: changed.length, total },
      };
    }
    case 'failed':
      return only(outcome.code === 'calendar.check_failed' ? 'unchecked' : 'failed');
    case 'denied':
      return only(outcome.state === 'blocked' ? 'blocked' : 'denied');
    case 'unsupported':
      return IDLE;
  }
}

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
  const [{ status, said, tally }, setShown] = useState<Shown>({ ...IDLE, said: 'idle' });
  const busy = useRef(false);

  const onAdd = useCallback(
    (texts: RunCalendarTexts, repeat?: CalendarRepeat) => {
      if (busy.current || events.length === 0) {
        return;
      }
      busy.current = true;
      const isStillHere = holdPerson(queryClient.get());
      // The words of the last answer stay until the next one comes.
      const wait = (next: 'asking' | 'adding'): void => {
        setShown((shown) => ({ ...shown, status: next }));
      };
      const run = async (): Promise<Answer> => {
        let state = await calendar.getPermission();
        if (state === 'undetermined' || state === 'denied') {
          wait('asking');
          state = await calendar.requestPermission();
        }
        if (state === 'blocked') {
          return only('blocked'); // never asked again in this state
        }
        if (state !== 'granted' && state !== 'limited') {
          return only('denied');
        }
        if (!isStillHere()) {
          return IDLE; // the question outlived the session, and these are another person's dates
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
          return IDLE;
        }
        wait('adding');
        return answerOf(
          await calendar.addEvents(
            inputs,
            texts.ownCalendarName,
            ...(repeat === undefined ? [] : [repeat]),
          ),
          inputs.length,
        );
      };
      void run()
        .catch((): Answer => only('failed'))
        .then((next) => {
          busy.current = false;
          setShown({ ...next, said: next.status });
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
      said,
      tally,
      onAdd,
      onDownload,
    }),
    [status, said, tally, onAdd, onDownload],
  );
}
