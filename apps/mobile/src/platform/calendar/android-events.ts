import * as Calendar from 'expo-calendar';

import { fixed } from '@/ui/tokens';

import { emptyStore, eventKey, readCalendarStore, saveCalendarStore } from './android-store';
import type { CalendarStore } from './android-store';
import { androidEventDates } from './dates';
import { asCalendar, asEvent, failed, newTally, outcomeOf } from './device';
import type { DeviceCalendar, DeviceEvent, EventDetails, ValidInput } from './device';
import type { CalendarAddOutcome, CalendarRemoveOutcome } from './types';

// The app's own calendar on Android (D-172). An event is one of three things: found, surely gone, or not
// known. Only one that is surely gone is made again or forgotten. An event outside the app's calendar is
// never changed and never deleted.

const DAY_MS = 86_400_000;
/** How far from the dates of a plan an event of it is looked for when its id is lost. */
const SEARCH_DAYS = 120;
const LINK_LINE = /^https?:\/\/\S+$/;

/** Ended declarations that could not be written into the store: it was not readable. */
const endedUnwritten = new Set<string>();

type Lookup = { kind: 'found'; event: DeviceEvent } | { kind: 'gone' } | { kind: 'unknown' };

/**
 * The library's native side answers null for an event that does not exist, and the library then fails
 * with a TypeError of its own on that null. Every failure of the calendar itself carries a code.
 */
function saysNoSuchEvent(error: unknown): boolean {
  return error instanceof TypeError && !('code' in error);
}

async function lookUp(eventId: string, calendarId: string): Promise<Lookup> {
  let event: DeviceEvent | null;
  try {
    event = asEvent(await Calendar.ExpoCalendarEvent.get(eventId));
  } catch (error: unknown) {
    return saysNoSuchEvent(error) ? { kind: 'gone' } : { kind: 'unknown' };
  }
  if (event === null) {
    return { kind: 'gone' };
  }
  if (typeof event.calendarId !== 'string') {
    return { kind: 'unknown' };
  }
  // In another calendar it is not the app's: the id was given to another event, or the person moved it.
  return event.calendarId === calendarId ? { kind: 'found', event } : { kind: 'gone' };
}

type OwnCalendar = {
  calendar: DeviceCalendar;
  /** Not made just now, so it may hold events of the app whose ids are lost. */
  isOld: boolean;
  /** Found by its name: every id is lost. */
  isUnlisted: boolean;
};

/** The device's calendars of no account, the only ones that can be the app's. */
async function localCalendars(): Promise<DeviceCalendar[]> {
  const calendars = (await Calendar.getCalendars(Calendar.EntityTypes.EVENT)).map(asCalendar);
  return calendars.filter((calendar) => calendar.source?.isLocalAccount !== false);
}

/** The app's own calendar: the stored one while it exists, else the one of its name, else a new one. */
async function ownCalendar(store: CalendarStore, name: string): Promise<OwnCalendar> {
  const calendars = await localCalendars();
  const stored = calendars.find(({ id }) => store.calendarId !== null && id === store.calendarId);
  if (stored !== undefined) {
    return { calendar: stored, isOld: true, isUnlisted: false };
  }
  // The events went with their calendar.
  store.events = {};
  store.ended = [];
  // Android keeps a local calendar when the app that made it is removed.
  const named = calendars.find(
    ({ source }) => source?.isLocalAccount === true && source.name === name,
  );
  if (named !== undefined) {
    store.calendarId = named.id;
    return { calendar: named, isOld: true, isUnlisted: true };
  }
  const created = asCalendar(
    await Calendar.createCalendar({
      title: name,
      name,
      color: fixed.deviceCalendar,
      accessLevel: Calendar.CalendarAccessLevel.OWNER,
      ownerAccount: name,
      source: { isLocalAccount: true, name, type: Calendar.SourceType.LOCAL },
      isVisible: true,
      isSynced: true,
    }),
  );
  store.calendarId = created.id;
  return { calendar: created, isOld: false, isUnlisted: false };
}

/** The events of the app's calendar near these days that no stored id names; null when they cannot be listed. */
async function unlistedEvents(
  own: OwnCalendar,
  store: CalendarStore,
  events: readonly ValidInput[],
): Promise<DeviceEvent[] | null> {
  if (!own.isOld) {
    return [];
  }
  if (own.calendar.isVisible === false) {
    // The library lists the events of visible calendars only.
    return own.isUnlisted ? null : [];
  }
  const days = events.map(({ day }) => androidEventDates(day).startDate.getTime());
  const known = new Set(Object.values(store.events).map(({ eventId }) => eventId));
  try {
    const listed = await own.calendar.listEvents(
      new Date(Math.min(...days) - SEARCH_DAYS * DAY_MS),
      new Date(Math.max(...days) + SEARCH_DAYS * DAY_MS),
    );
    return listed.filter((event) => !known.has(event.id));
  } catch {
    return null;
  }
}

/** Takes the event of this title out of the list, the one on the same day first. */
function takeUnlisted(events: DeviceEvent[], details: EventDetails): DeviceEvent | null {
  const named = events.filter(({ title }) => title === details.title);
  const event = named.find((other) => isAt(other.startDate, details.startDate)) ?? named[0];
  if (event === undefined) {
    return null;
  }
  events.splice(events.indexOf(event), 1);
  return event;
}

function isAt(value: string | Date | null | undefined, wanted: Date): boolean {
  return value !== null && value !== undefined && new Date(value).getTime() === wanted.getTime();
}

/**
 * The lines the person wrote under the app's own. The app's notes end with the last line of `notes`,
 * the same in every version of an event, and the link after a blank line.
 */
function personalLines(event: DeviceEvent, notes: string): string {
  const lines = (event.notes ?? '').split('\n');
  const last = lines.indexOf(notes.slice(notes.lastIndexOf('\n') + 1));
  if (last === -1) {
    return '';
  }
  const hasLink = lines[last + 1] === '' && LINK_LINE.test(lines[last + 2] ?? '');
  return lines
    .slice(last + (hasLink ? 3 : 1))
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
    notes: input.url === null ? input.notes : `${input.notes}\n\n${input.url}`,
  };
}

/**
 * Makes the calendar say what the plan says. The day, the title and the app's own lines of the notes are
 * the app's, and pressing "Add to calendar" puts them right. What the person added stays: a reminder, a
 * place, a color, and lines under the app's.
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
  let own: OwnCalendar;
  try {
    own = await ownCalendar(store, ownCalendarName);
  } catch {
    return failed('calendar.no_calendar');
  }
  await deleteEnded(store, own.calendar.id);

  const tally = newTally();
  let unlisted: DeviceEvent[] | null | undefined;
  let isRefused = false;
  for (const valid of events) {
    const { input } = valid;
    const key = eventKey(input.declarationId, input.kind);
    const entry = store.events[key];
    const details = detailsOf(valid);
    let event: DeviceEvent | null = null;
    if (entry !== undefined) {
      const lookup = await lookUp(entry.eventId, own.calendar.id);
      if (lookup.kind === 'unknown') {
        tally.remaining.push(input.kind);
        tally.code = 'calendar.check_failed';
        continue;
      }
      event = lookup.kind === 'found' ? lookup.event : null;
    } else {
      if (unlisted === undefined) {
        unlisted = await unlistedEvents(own, store, events);
      }
      if (unlisted === null) {
        tally.remaining.push(input.kind);
        tally.code = 'calendar.check_failed';
        continue;
      }
      event = takeUnlisted(unlisted, details);
    }
    if (event === null) {
      if (isRefused) {
        tally.remaining.push(input.kind);
        continue;
      }
      try {
        event = await own.calendar.createEvent(details);
        tally.added += 1;
      } catch {
        isRefused = true;
        tally.remaining.push(input.kind);
        continue;
      }
    } else {
      details.notes += personalLines(event, input.notes);
      if (isSame(event, details)) {
        tally.unchanged += 1;
      } else {
        try {
          await event.update(details);
          tally.updated += 1;
        } catch {
          // It may still show the old day or hour.
          tally.remaining.push(input.kind);
          tally.code = 'calendar.check_failed';
          continue;
        }
      }
    }
    store.events[key] = { eventId: event.id, date: input.date, title: input.title };
  }
  await saveCalendarStore(store);
  return outcomeOf(tally);
}

function keysOf(store: CalendarStore, declarationId: string): string[] {
  return Object.keys(store.events).filter((key) => key.startsWith(`${declarationId}:`));
}

/** True when the event is surely gone. */
async function deleteEvent(eventId: string, calendarId: string): Promise<boolean> {
  const lookup = await lookUp(eventId, calendarId);
  if (lookup.kind !== 'found') {
    return lookup.kind === 'gone';
  }
  try {
    await lookup.event.delete();
    return true;
  } catch {
    return false;
  }
}

/** Deletes the events of the ended declarations. An id goes only when its event is surely gone. */
async function deleteEnded(store: CalendarStore, calendarId: string): Promise<void> {
  const kept: CalendarStore['events'] = {};
  for (const [key, entry] of Object.entries(store.events)) {
    const isEnded = store.ended.some((declarationId) => key.startsWith(`${declarationId}:`));
    if (!isEnded || !(await deleteEvent(entry.eventId, calendarId))) {
      kept[key] = entry;
    }
  }
  store.events = kept;
  store.ended = store.ended.filter((declarationId) => keysOf(store, declarationId).length > 0);
}

/** Deletes what is left of the ended declarations and writes what then still is. */
async function clearEnded(store: CalendarStore): Promise<void> {
  try {
    const calendars = await localCalendars();
    if (calendars.some(({ id }) => id === store.calendarId)) {
      await deleteEnded(store, store.calendarId ?? '');
    } else {
      // The events went with their calendar.
      store.calendarId = null;
      store.events = {};
      store.ended = [];
    }
  } catch {
    // The calendars cannot be read now: every id stays.
  }
  await saveCalendarStore(store);
}

export async function removeAndroid(declarationId: string): Promise<CalendarRemoveOutcome> {
  const read = await readCalendarStore();
  if (read.kind !== 'read') {
    endedUnwritten.add(declarationId);
    return 'left';
  }
  const { store } = read;
  if (keysOf(store, declarationId).length === 0) {
    return 'removed';
  }
  if (!store.ended.includes(declarationId)) {
    store.ended.push(declarationId);
  }
  await clearEnded(store);
  return store.ended.includes(declarationId) ? 'left' : 'removed';
}

/** Tries again to delete what earlier withdrawals left. Reads no calendar when nothing is left. */
export async function finishAndroidRemovals(): Promise<void> {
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
  if (store.ended.length > 0) {
    await clearEnded(store);
  }
}
