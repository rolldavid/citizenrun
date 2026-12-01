import * as Calendar from 'expo-calendar';
import { Linking, Platform, Share } from 'react-native';

import { fixed } from '@/ui/tokens';

import { fromExpoPermission } from '../shared';
import type { PermissionState } from '../shared';

import { eventKey, readCalendarStore, writeCalendarStore } from './android-store';
import type { CalendarStore } from './android-store';
import { androidEventDates, iosEventDates, parseLocalDay } from './dates';
import type { LocalDay } from './dates';
import { subscribeLinkFor } from './subscribe-link';
import type {
  CalendarAddOutcome,
  CalendarErrorCode,
  CalendarEventInput,
  CalendarModule,
} from './types';

// PM-calendar on iOS and Android (D-172), object API only (D-161). Events are all-day and carry no alarm.
// iOS writes into the default calendar with write-only access and keeps nothing; Android keeps its own
// calendar and the ids of the events it made, so a changed date updates its event. Nothing is logged, and
// the feed link, which carries the calendar token, is never stored or kept.

const DECLARATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const KINDS: readonly string[] = ['opens', 'deadline', 'petition', 'election'];

type ValidInput = { input: CalendarEventInput; day: LocalDay };

type EventDetails = {
  title: string;
  startDate: Date;
  endDate: Date;
  allDay: boolean;
  notes: string;
  url?: string;
  timeZone?: string;
};

/** The members of expo-calendar's event object this module uses. */
type DeviceEvent = {
  readonly id: string;
  update(details: EventDetails): Promise<void>;
  delete(): Promise<void>;
};

/** The members of expo-calendar's calendar object this module uses. */
type DeviceCalendar = {
  readonly id: string;
  createEvent(details: EventDetails): Promise<DeviceEvent>;
};

// The web type-check reads the library's web typing, whose objects declare no `id`; these casts name the
// members the native objects have.
function asCalendar(value: unknown): DeviceCalendar {
  return value as DeviceCalendar;
}

function asEvent(value: unknown): DeviceEvent | null {
  return value === null || value === undefined ? null : (value as DeviceEvent);
}

function failed(code: CalendarErrorCode): CalendarAddOutcome {
  return { kind: 'failed', code };
}

function done(added: number, updated: number, unchanged: number): CalendarAddOutcome {
  return { kind: 'done', added, updated, unchanged };
}

/** Every input checked before anything is written; null when one is invalid. */
function validate(events: readonly CalendarEventInput[]): ValidInput[] | null {
  const valid: ValidInput[] = [];
  for (const input of events) {
    const day = parseLocalDay(input.date);
    if (
      day === null ||
      !DECLARATION_ID.test(input.declarationId) ||
      !KINDS.includes(input.kind) ||
      input.title.length === 0
    ) {
      return null;
    }
    valid.push({ input, day });
  }
  return valid;
}

/** iOS 17 and later have write-only access; iOS 16 has only full access. Android ignores the argument. */
function writeOnly(): boolean | undefined {
  if (Platform.OS !== 'ios') {
    return undefined;
  }
  return parseInt(Platform.Version, 10) >= 17; // a string such as '17.2' on iOS
}

async function getPermission(): Promise<PermissionState> {
  try {
    return fromExpoPermission(await Calendar.getCalendarPermissions(writeOnly()), false);
  } catch {
    return 'undetermined';
  }
}

async function requestPermission(): Promise<PermissionState> {
  try {
    // Android asks READ_CALENDAR and WRITE_CALENDAR in one request.
    return fromExpoPermission(await Calendar.requestCalendarPermissions(writeOnly()), false);
  } catch {
    return getPermission();
  }
}

async function addIos(events: readonly ValidInput[]): Promise<CalendarAddOutcome> {
  let target: DeviceCalendar;
  try {
    target = asCalendar(Calendar.getDefaultCalendarSync());
  } catch {
    return failed('calendar.no_calendar');
  }
  let added = 0;
  for (const { input, day } of events) {
    try {
      await target.createEvent({
        title: input.title,
        ...iosEventDates(day),
        allDay: true,
        notes: input.notes,
        ...(input.url === null ? {} : { url: input.url }),
      });
    } catch {
      return failed('calendar.create_failed'); // the events created before it stay
    }
    added += 1;
  }
  return done(added, 0, 0);
}

/** The app's own calendar: the stored one while it exists, else a new local one (the stored events cleared). */
async function appCalendar(store: CalendarStore, name: string): Promise<DeviceCalendar> {
  const calendars = (await Calendar.getCalendars(Calendar.EntityTypes.EVENT)).map(asCalendar);
  const stored = calendars.find((c) => store.calendarId !== null && c.id === store.calendarId);
  if (stored !== undefined) {
    return stored;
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
  store.events = {};
  return created;
}

/** The event while it still exists; a removed event reads as null. */
async function existingEvent(eventId: string): Promise<DeviceEvent | null> {
  try {
    return asEvent(await Calendar.ExpoCalendarEvent.get(eventId));
  } catch {
    return null;
  }
}

async function writeQuietly(store: CalendarStore): Promise<void> {
  try {
    await writeCalendarStore(store);
  } catch {
    // dropped: the create failure is the answer
  }
}

async function addAndroid(
  events: readonly ValidInput[],
  ownCalendarName: string,
): Promise<CalendarAddOutcome> {
  const store = await readCalendarStore();
  let target: DeviceCalendar;
  try {
    target = await appCalendar(store, ownCalendarName);
  } catch {
    return failed('calendar.no_calendar');
  }
  let added = 0;
  let updated = 0;
  let unchanged = 0;
  for (const { input, day } of events) {
    const key = eventKey(input.declarationId, input.kind);
    const entry = store.events[key];
    const event = entry === undefined ? null : await existingEvent(entry.eventId);
    if (event !== null && entry?.date === input.date && entry.title === input.title) {
      unchanged += 1;
      continue;
    }
    // Android events have no URL field: the link follows the notes after a blank line.
    const details: EventDetails = {
      title: input.title,
      ...androidEventDates(day),
      allDay: true,
      timeZone: 'UTC',
      notes: input.url === null ? input.notes : `${input.notes}\n\n${input.url}`,
    };
    try {
      if (event !== null) {
        await event.update(details);
        store.events[key] = { eventId: event.id, date: input.date, title: input.title };
        updated += 1;
      } else {
        const createdEvent = await target.createEvent(details);
        store.events[key] = { eventId: createdEvent.id, date: input.date, title: input.title };
        added += 1;
      }
    } catch {
      await writeQuietly(store);
      return failed('calendar.create_failed');
    }
  }
  try {
    await writeCalendarStore(store);
  } catch {
    return failed('calendar.write_failed'); // the events are already in the calendar
  }
  return done(added, updated, unchanged);
}

async function addEvents(
  events: readonly CalendarEventInput[],
  ownCalendarName: string,
): Promise<CalendarAddOutcome> {
  const valid = validate(events);
  if (valid === null) {
    return failed('calendar.create_failed');
  }
  if (valid.length === 0) {
    return done(0, 0, 0);
  }
  const state = await getPermission(); // never prompts
  if (state !== 'granted') {
    return { kind: 'denied', state };
  }
  return Platform.OS === 'ios' ? addIos(valid) : addAndroid(valid, ownCalendarName);
}

/** Android: deletes this declaration's events and entries. An entry whose deletion fails is kept. Never rejects. */
async function removeDeclarationEvents(declarationId: string): Promise<void> {
  if (Platform.OS !== 'android') {
    return;
  }
  try {
    const store = await readCalendarStore();
    const prefix = `${declarationId}:`;
    const kept: CalendarStore['events'] = {};
    for (const [key, entry] of Object.entries(store.events)) {
      if (!key.startsWith(prefix)) {
        kept[key] = entry;
        continue;
      }
      const event = await existingEvent(entry.eventId); // a removed event counts as deleted
      if (event === null) {
        continue;
      }
      try {
        await event.delete();
      } catch {
        kept[key] = entry;
      }
    }
    await writeCalendarStore({ calendarId: store.calendarId, events: kept });
  } catch {
    // dropped: the withdrawal finishes whatever the calendar does
  }
}

async function openSubscribeLink(link: string): Promise<'opened' | 'copied' | 'shared' | 'failed'> {
  // links.openExternal is not used: a webcal: link is not https, and the feed link must not open in a browser tab.
  try {
    if (link.startsWith('webcal://')) {
      await Linking.openURL(link);
      return 'opened';
    }
    if (link.startsWith('https://') && Platform.OS === 'android') {
      await Share.share({ message: link });
      return 'shared';
    }
    return 'failed';
  } catch {
    return 'failed';
  }
}

export const calendar: CalendarModule = {
  oneTapSupported: true,
  updatesSupported: Platform.OS === 'android',
  getPermission,
  requestPermission,
  addEvents,
  removeDeclarationEvents,
  downloadDeclarationFile: () => 'unsupported',
  subscribeLink: (feed) => subscribeLinkFor(Platform.OS === 'ios' ? 'ios' : 'android', feed, null),
  openSubscribeLink,
};

export type * from './types';
