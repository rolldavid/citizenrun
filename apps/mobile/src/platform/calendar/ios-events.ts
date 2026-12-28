import * as Calendar from 'expo-calendar';

import { iosEventDates } from './dates';
import { answerOf, asCalendar, CalendarSilence, failed, newTally, outcomeOf } from './device';
import type { DeviceCalendar, ValidInput } from './device';
import type {
  CalendarAddOutcome,
  CalendarEventInput,
  CalendarEventKind,
  CalendarRepeat,
} from './types';

// Write-only access cannot read an event back, so what was added is known only until the app is closed:
// it is kept in memory and never stored (D-172).

/** The events added since the app opened, by declaration and kind, each with what it said. */
const addedEvents = new Map<string, string>();

/** The events the phone was asked to add and has not answered about, by the same key. */
const unanswered = new Map<string, Promise<void>>();

/** Tests only: forgets what a restart of the app forgets. */
export function forgetAddedEvents(): void {
  addedEvents.clear();
  unanswered.clear();
}

function keyOf(input: CalendarEventInput): string {
  return `${input.declarationId}:${input.kind}`;
}

function wordsOf({ date, title, notes, url }: CalendarEventInput): string {
  return JSON.stringify([date, title, notes, url]);
}

/** Adds one event. An answer that comes too late is still taken in, so the event is known then. */
function create(target: DeviceCalendar, { input, day }: ValidInput): Promise<void> {
  const key = keyOf(input);
  const making = target
    .createEvent({
      title: input.title,
      ...iosEventDates(day),
      allDay: true,
      notes: input.notes,
      ...(input.url === null ? {} : { url: input.url }),
    })
    .then(() => {
      addedEvents.set(key, wordsOf(input));
    })
    .finally(() => {
      unanswered.delete(key);
    });
  unanswered.set(key, making);
  return making;
}

/** False while the phone still has not said what became of an event it was asked to add before. */
async function isAnswered(input: CalendarEventInput): Promise<boolean> {
  const making = unanswered.get(keyOf(input));
  if (making === undefined) {
    return true;
  }
  try {
    await answerOf(() => making);
    return true;
  } catch (error: unknown) {
    return !(error instanceof CalendarSilence);
  }
}

/**
 * Adds the events that were not added yet. One that was added with another day or other words is not
 * added beside it unasked: `repeat` says that the person was told and wants it, or wants every date anew.
 */
export async function addIos(
  events: readonly ValidInput[],
  repeat: CalendarRepeat | undefined,
): Promise<CalendarAddOutcome> {
  let target: DeviceCalendar;
  try {
    target = asCalendar(Calendar.getDefaultCalendarSync());
  } catch {
    return failed('calendar.no_calendar');
  }
  for (const { input } of events) {
    const isSame = addedEvents.get(keyOf(input)) === wordsOf(input);
    if (repeat === 'all' || (repeat === 'changed' && !isSame)) {
      addedEvents.delete(keyOf(input));
    }
  }
  const tally = newTally();
  const changed: CalendarEventKind[] = [];
  let isRefused = false;
  for (const valid of events) {
    const { input } = valid;
    if (!(await isAnswered(input))) {
      isRefused = true;
      tally.remaining.push(input.kind);
      continue;
    }
    const known = addedEvents.get(keyOf(input));
    if (known !== undefined) {
      if (known === wordsOf(input)) tally.unchanged += 1;
      else changed.push(input.kind);
      continue;
    }
    if (isRefused) {
      tally.remaining.push(input.kind);
      continue;
    }
    try {
      await answerOf(() => create(target, valid));
    } catch {
      // The library answers with an error only when nothing was saved. The events before it stay. One
      // without an answer is waited for at the next press.
      isRefused = true;
      tally.remaining.push(input.kind);
      continue;
    }
    tally.added += 1;
  }
  return changed.length > 0 && tally.remaining.length === 0
    ? { kind: 'changed', added: tally.added, unchanged: tally.unchanged, changed }
    : outcomeOf(tally);
}
