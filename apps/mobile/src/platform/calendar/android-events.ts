import { fnv1a32 } from '@citizenrun/shared';
import * as Calendar from 'expo-calendar';

import { fixed } from '@/ui/tokens';

import {
  emptyStore,
  eventKey,
  readCalendarStore,
  saveCalendarStore,
  saveWaitingStore,
} from './android-store';
import type { CalendarStore, StoredEvent } from './android-store';
import { androidEventDates } from './dates';
import { answerOf, asCalendar, asEvent, failed, newTally, outcomeOf } from './device';
import type { DeviceCalendar, DeviceEvent, EventDetails, ValidInput } from './device';
import type {
  CalendarAddOutcome,
  CalendarEventInput,
  CalendarRemoveOutcome,
  CalendarRunSigns,
} from './types';

// The app's own calendar on Android (D-172). An event is found, surely gone, or not known, and only one
// that is surely gone is made again or forgotten. A number alone says nothing, since a phone whose
// calendar storage was cleared counts from the start again: a calendar is the app's by its name on this
// phone, an event by its title and the app's own words or link. Nothing else is changed or deleted.

const DAY_MS = 86_400_000;
/** How far from the dates of a plan an event of it is looked for when its id is lost. */
const SEARCH_DAYS = 120;
/** The days before and after today in which the dates of any run are. */
const RUN_DAYS = { before: 400, after: 5 * 366 };
const LINK_LINE = /^https?:\/\/\S+$/;

/** Ended declarations that could not be written into the store: it was not readable. */
const endedUnwritten = new Set<string>();

/** `theirs`: it stands, and it is not or no longer an event of the app. */
type Lookup =
  | { kind: 'found'; event: DeviceEvent }
  | { kind: 'gone' }
  | { kind: 'theirs' }
  | { kind: 'unknown' };

/** What an event of the app says: one of these titles, and a line that has one of these marks. */
type Signs = { titles: readonly string[]; marks: readonly number[] };

function lastLineOf(notes: string): string {
  return notes.slice(notes.lastIndexOf('\n') + 1);
}

/**
 * The marks of an event as the app writes it: of the last line of its text, where it has any, and of
 * its link.
 */
function marksOf({ notes, url }: CalendarEventInput): number[] {
  if (notes === '' && url !== null) {
    return [fnv1a32(url)];
  }
  const text = fnv1a32(lastLineOf(notes));
  return url === null ? [text] : [text, fnv1a32(url)];
}

function hasSigns(event: DeviceEvent, { titles, marks }: Signs): boolean {
  return (
    typeof event.title === 'string' &&
    titles.includes(event.title) &&
    (event.notes ?? '').split('\n').some((line) => marks.includes(fnv1a32(line)))
  );
}

/** Whether the notes begin with the link alone, or have a line of the app's own words. */
function hasRunText(event: DeviceEvent, { ownLines, closingStart }: CalendarRunSigns): boolean {
  const lines = (event.notes ?? '').split('\n');
  return (
    LINK_LINE.test(lines[0] ?? '') ||
    lines.some((line) => ownLines.includes(line) || line.startsWith(closingStart))
  );
}

/**
 * The library's native side answers null for an event that does not exist, and the library then fails
 * with a TypeError of its own on that null. Every failure of the calendar itself carries a code.
 */
function saysNoSuchEvent(error: unknown): boolean {
  return error instanceof TypeError && !('code' in error);
}

async function lookUp(eventId: string, calendarId: string, signs: Signs): Promise<Lookup> {
  let event: DeviceEvent | null;
  try {
    event = asEvent(await answerOf(() => Calendar.ExpoCalendarEvent.get(eventId)));
  } catch (error: unknown) {
    return { kind: saysNoSuchEvent(error) ? 'gone' : 'unknown' };
  }
  if (event === null) {
    return { kind: 'gone' };
  }
  if (typeof event.calendarId !== 'string') {
    return { kind: 'unknown' };
  }
  if (event.calendarId !== calendarId) {
    // The person moved it there, or the number was given to another event.
    return { kind: hasSigns(event, signs) ? 'theirs' : 'gone' };
  }
  return hasSigns(event, signs) ? { kind: 'found', event } : { kind: 'theirs' };
}

/** The calendars of this phone alone, the only ones that can be the app's. */
async function localCalendars(): Promise<DeviceCalendar[]> {
  const calendars = await answerOf(() => Calendar.getCalendars(Calendar.EntityTypes.EVENT));
  return calendars.map(asCalendar).filter(({ source }) => source?.isLocalAccount === true);
}

/** The calendar the store names, if it still stands and still is the app's. */
function storedCalendar(
  calendars: readonly DeviceCalendar[],
  { calendarId, calendarName }: CalendarStore,
): DeviceCalendar | undefined {
  return calendarId === null || calendarName === null
    ? undefined
    : calendars.find(({ id, source }) => id === calendarId && source?.name === calendarName);
}

/** The events went with their calendar. */
function forgetCalendar(store: CalendarStore): void {
  Object.assign(store, emptyStore());
}

/** The app's own calendar: the stored one while it stands, else the one of its name, else a new one. */
async function ownCalendar(store: CalendarStore, name: string): Promise<DeviceCalendar> {
  const calendars = await localCalendars();
  const stored = storedCalendar(calendars, store);
  if (stored !== undefined) {
    return stored;
  }
  forgetCalendar(store);
  // Android keeps a local calendar when the app that made it is removed.
  const named = calendars.find(({ source }) => source?.name === name);
  const own =
    named ??
    asCalendar(
      await answerOf(() =>
        Calendar.createCalendar({
          title: name,
          name,
          color: fixed.deviceCalendar,
          accessLevel: Calendar.CalendarAccessLevel.OWNER,
          ownerAccount: name,
          source: { isLocalAccount: true, name, type: Calendar.SourceType.LOCAL },
          isVisible: true,
          isSynced: true,
        }),
      ),
    );
  store.calendarId = own.id;
  store.calendarName = name;
  store.lostIds = named !== undefined;
  return own;
}

function isAt(value: string | Date | null | undefined, wanted: Date): boolean {
  return value !== null && value !== undefined && new Date(value).getTime() === wanted.getTime();
}

/** The phone counts up, so of two events the one made first has the lower number. */
function byAge(a: DeviceEvent, b: DeviceEvent): number {
  return a.id.length - b.id.length || (a.id < b.id ? -1 : 1);
}

/**
 * The events of the app for the dates that have no id: an answer was lost, or all ids were. Every date
 * takes the event of its own day first; one of another day is taken only when the ids are lost. Of
 * several the first one made is the app's, and beside an event whose id is known the others are copies
 * the person made. Null when the calendar cannot be listed.
 */
async function eventsWithoutId(
  calendar: DeviceCalendar,
  store: CalendarStore,
  events: readonly ValidInput[],
): Promise<Map<string, DeviceEvent> | null> {
  const found = new Map<string, DeviceEvent>();
  const known = Object.values(store.events);
  const wanted = events.filter(
    ({ input }) =>
      store.events[eventKey(input.declarationId, input.kind)] === undefined &&
      !known.some(({ title }) => title === input.title),
  );
  if (wanted.length === 0) {
    return found;
  }
  if (calendar.isVisible === false) {
    // The library lists the events of visible calendars only.
    return store.lostIds ? null : found;
  }
  const days = wanted.map(({ day }) => androidEventDates(day).startDate.getTime());
  let listed: DeviceEvent[];
  try {
    listed = await answerOf(() =>
      calendar.listEvents(
        new Date(Math.min(...days) - SEARCH_DAYS * DAY_MS),
        new Date(Math.max(...days) + SEARCH_DAYS * DAY_MS),
      ),
    );
  } catch {
    return null;
  }
  let free = listed.filter(({ id }) => !known.some(({ eventId }) => eventId === id)).sort(byAge);
  for (const isAnyDay of store.lostIds ? [false, true] : [false]) {
    for (const { input, day } of wanted) {
      const key = eventKey(input.declarationId, input.kind);
      const signs = { titles: [input.title], marks: marksOf(input) };
      const event = free.find(
        (other) =>
          hasSigns(other, signs) &&
          (isAnyDay || isAt(other.startDate, androidEventDates(day).startDate)),
      );
      if (event !== undefined && !found.has(key)) {
        found.set(key, event);
        free = free.filter((other) => other !== event);
      }
    }
  }
  return found;
}

/**
 * The lines the person wrote under the app's own. The app's lines end with the last one that has a mark
 * of its text, and the link after a blank line.
 */
function personalLines(event: DeviceEvent, textMarks: readonly (number | undefined)[]): string {
  const lines = (event.notes ?? '').split('\n');
  // An event written by an earlier build has lines of the app's that this one writes no more.
  const last = Math.max(
    ...textMarks.map((mark) => lines.findIndex((line) => fnv1a32(line) === mark)),
  );
  if (last === -1) {
    return '';
  }
  const linkFollows = lines[last + 1] === '' && LINK_LINE.test(lines[last + 2] ?? '');
  return lines
    .slice(last + (linkFollows ? 3 : 1))
    .map((line) => `\n${line}`)
    .join('');
}

// The zone is not compared: an all-day event has none that shows.
function isSame(event: DeviceEvent, details: EventDetails): boolean {
  return (
    event.title === details.title &&
    event.notes === details.notes &&
    event.allDay === true &&
    isAt(event.startDate, details.startDate) &&
    isAt(event.endDate, details.endDate)
  );
}

function detailsOf({ input, day }: ValidInput): EventDetails {
  return {
    title: input.title,
    ...androidEventDates(day),
    allDay: true,
    timeZone: 'UTC',
    // Android events have no URL field: the link follows the notes after a blank line.
    notes: [input.notes, input.url ?? ''].filter((part) => part !== '').join('\n\n'),
  };
}

/**
 * Makes the calendar say what the plan says. The day and the app's own lines of the notes are the app's,
 * and pressing "Add to calendar" puts them right. What the person added stays: a reminder, a place, a
 * color, and lines under the app's. An event they gave another title is theirs from then on.
 */
export async function addAndroid(
  events: readonly ValidInput[],
  ownCalendarName: string,
): Promise<CalendarAddOutcome> {
  const read = await readCalendarStore();
  if (read.kind === 'unreadable') {
    return failed('calendar.check_failed');
  }
  const store = read.kind === 'read' ? read.store : emptyStore();
  let calendar: DeviceCalendar;
  try {
    calendar = await ownCalendar(store, ownCalendarName);
  } catch {
    return failed('calendar.no_calendar');
  }
  // A run whose dates are added is not over.
  const added = new Set(events.map(({ input }) => input.declarationId));
  for (const declarationId of added) endedUnwritten.delete(declarationId);
  store.ended = store.ended.filter((declarationId) => !added.has(declarationId));
  await deleteEnded(store, calendar.id);

  const withoutId = await eventsWithoutId(calendar, store, events);
  const tally = newTally();
  let isRefused = false;
  for (const valid of events) {
    const { input } = valid;
    const key = eventKey(input.declarationId, input.kind);
    const entry = store.events[key];
    const details = detailsOf(valid);
    const marks = marksOf(input);
    let event: DeviceEvent | null = null;
    if (entry !== undefined) {
      // A correction may have been written although its answer was an error.
      const lookup = await lookUp(entry.eventId, calendar.id, {
        titles: [entry.title, input.title],
        marks: [...entry.marks, ...marks],
      });
      if (lookup.kind === 'unknown') {
        tally.remaining.push(input.kind);
        tally.code = 'calendar.check_failed';
        continue;
      }
      event = lookup.kind === 'found' ? lookup.event : null;
    } else if (withoutId === null) {
      tally.remaining.push(input.kind);
      tally.code = 'calendar.check_failed';
      continue;
    } else {
      event = withoutId.get(key) ?? null;
    }
    if (event === null) {
      if (isRefused) {
        tally.remaining.push(input.kind);
        continue;
      }
      try {
        event = await answerOf(() => calendar.createEvent(details));
        tally.added += 1;
      } catch {
        isRefused = true;
        tally.remaining.push(input.kind);
        continue;
      }
    } else {
      const own = event;
      details.notes += personalLines(own, [entry?.marks[0], marks[0]]);
      if (isSame(own, details)) {
        tally.unchanged += 1;
      } else {
        try {
          await answerOf(() => own.update(details));
          tally.updated += 1;
        } catch {
          // It may still show the old day or hour.
          tally.remaining.push(input.kind);
          tally.code = 'calendar.check_failed';
          continue;
        }
      }
    }
    store.events[key] = { eventId: event.id, date: input.date, title: input.title, marks };
    // At once: an app that is stopped now knows every event it made.
    await saveCalendarStore(store);
  }
  await saveCalendarStore(store);
  return outcomeOf(tally);
}

function keysOf(store: CalendarStore, declarationId: string): string[] {
  return Object.keys(store.events).filter((key) => key.startsWith(`${declarationId}:`));
}

async function deleteEvent(
  { eventId, title, marks }: StoredEvent,
  calendarId: string,
): Promise<'gone' | 'theirs' | 'unknown'> {
  const lookup = await lookUp(eventId, calendarId, { titles: [title], marks });
  if (lookup.kind !== 'found') {
    return lookup.kind;
  }
  try {
    await answerOf(() => lookup.event.delete());
    return 'gone';
  } catch {
    return 'unknown';
  }
}

/**
 * Deletes the events of the ended declarations. An id goes when its event is surely gone or is the
 * person's now; the answer names the declarations of the latter.
 */
async function deleteEnded(store: CalendarStore, calendarId: string): Promise<Set<string>> {
  const theirs = new Set<string>();
  const kept: CalendarStore['events'] = {};
  for (const [key, entry] of Object.entries(store.events)) {
    const ended = store.ended.find((declarationId) => key.startsWith(`${declarationId}:`));
    const became = ended === undefined ? 'unknown' : await deleteEvent(entry, calendarId);
    if (became === 'unknown') {
      kept[key] = entry;
    } else if (became === 'theirs' && ended !== undefined) {
      theirs.add(ended);
    }
  }
  store.events = kept;
  store.ended = store.ended.filter((declarationId) => keysOf(store, declarationId).length > 0);
  return theirs;
}

/** Deletes what is left of the ended declarations and writes what then still is. */
async function clearEnded(store: CalendarStore): Promise<Set<string>> {
  // First of all, so that a withdrawal cut short is finished when the app opens again.
  await saveCalendarStore(store);
  let theirs = new Set<string>();
  try {
    const calendar = storedCalendar(await localCalendars(), store);
    if (calendar === undefined) {
      forgetCalendar(store);
    } else {
      theirs = await deleteEnded(store, calendar.id);
    }
  } catch {
    // The calendars cannot be read now: every id stays.
  }
  await saveCalendarStore(store);
  return theirs;
}

async function hasAccess(): Promise<boolean> {
  try {
    return (await answerOf(() => Calendar.getCalendarPermissions())).granted;
  } catch {
    return false;
  }
}

/**
 * Looks for events of a run that no id names, by what they say. Where the ids are lost it deletes what is
 * certain: an event whose title no other has. `kept` when something stands that may be of the run.
 */
async function removeBySigns(
  signs: CalendarRunSigns,
  store: CalendarStore,
  areIdsLost: boolean,
): Promise<'removed' | 'kept'> {
  try {
    const calendars = await localCalendars();
    const calendar =
      storedCalendar(calendars, store) ??
      calendars.find(({ source }) => source?.name === signs.ownCalendarName);
    if (calendar === undefined) {
      return 'removed';
    }
    if (calendar.isVisible === false) {
      return 'kept'; // the library lists the events of visible calendars only
    }
    const now = Date.now();
    const listed = await answerOf(() =>
      calendar.listEvents(
        new Date(now - RUN_DAYS.before * DAY_MS),
        new Date(now + RUN_DAYS.after * DAY_MS),
      ),
    );
    const known = Object.values(store.events);
    const unknown = listed.filter(({ id }) => !known.some(({ eventId }) => eventId === id));
    const ofRun = unknown.filter((event) => {
      const title = event.title ?? '';
      return (
        (signs.titles.includes(title) || title.endsWith(signs.reportTitleEnd)) &&
        hasRunText(event, signs)
      );
    });
    if (!areIdsLost) {
      // The person can have copied an event whose id was known, so nothing is deleted here.
      return ofRun.length === 0 ? 'removed' : 'kept';
    }
    // Read before anything is deleted: a deleted event says nothing any more.
    const titles = [...ofRun, ...known].map(({ title }) => title);
    const certain = ofRun.filter(
      ({ title }) => titles.filter((other) => other === title).length === 1,
    );
    for (const event of certain) {
      await answerOf(() => event.delete());
    }
    const isAll = certain.length === ofRun.length && (ofRun.length > 0 || unknown.length === 0);
    return isAll ? 'removed' : 'kept';
  } catch {
    return 'kept';
  }
}

export async function removeAndroid(
  declarationId: string,
  signs: CalendarRunSigns,
): Promise<CalendarRemoveOutcome> {
  const read = await readCalendarStore();
  const store = read.kind === 'read' ? read.store : emptyStore();
  if (keysOf(store, declarationId).length === 0) {
    if (read.kind !== 'read') {
      endedUnwritten.add(declarationId);
    }
    if (await hasAccess()) {
      return removeBySigns(signs, store, store.calendarId === null || store.lostIds);
    }
    // Without an id file and without access nothing was ever added here.
    const isNew = read.kind === 'read' && store.calendarId === null && !store.lostIds;
    return isNew ? 'removed' : 'kept';
  }
  if (!store.ended.includes(declarationId)) {
    store.ended.push(declarationId);
  }
  const theirs = await clearEnded(store);
  if (store.ended.includes(declarationId)) {
    return 'left';
  }
  // An event whose making was answered with an error has no id.
  return theirs.has(declarationId) ? 'kept' : removeBySigns(signs, store, false);
}

/** Tries again what earlier changes left: a file not written, events not deleted. */
export async function finishAndroidRemovals(): Promise<void> {
  await saveWaitingStore();
  const read = await readCalendarStore();
  if (read.kind !== 'read') {
    return;
  }
  const { store } = read;
  for (const declarationId of endedUnwritten) {
    if (keysOf(store, declarationId).length > 0 && !store.ended.includes(declarationId)) {
      store.ended.push(declarationId);
    }
  }
  endedUnwritten.clear();
  // Reads no calendar when nothing is left.
  if (store.ended.length > 0) {
    await clearEnded(store);
  }
}

export async function runsWithAndroidDates(): Promise<readonly string[]> {
  const read = await readCalendarStore();
  if (read.kind !== 'read') {
    return [];
  }
  const { store } = read;
  const runs = new Set(Object.keys(store.events).map((key) => key.slice(0, key.indexOf(':'))));
  return [...runs].filter((declarationId) => !store.ended.includes(declarationId));
}
