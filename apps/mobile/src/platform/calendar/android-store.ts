import { File, Paths } from 'expo-file-system';
import { z } from 'zod';

import type { CalendarEventKind } from './types';

// The Android id file of PM-calendar (D-172): the app calendar's id, per event the app created its id,
// date and title, and the ended runs whose events are still to be deleted. No other data: no notes, no
// URL, no feed link.

const STORE_FILE_NAME = 'calendar-v1.json';
/** The next content is written here whole and then takes the store's place, so one good copy always stands. */
const NEXT_FILE_NAME = 'calendar-v1.next.json';

export type CalendarStore = {
  calendarId: string | null;
  events: Record<string, { eventId: string; date: string; title: string }>;
  /** Declarations that ended while some of their events could not be deleted. */
  ended: string[];
};

/**
 * `lost`: there were ids and no copy of them can be understood. `unreadable`: the file did not open
 * now and may later, so nothing is known and nothing may be written over it.
 */
export type CalendarStoreRead =
  { kind: 'read'; store: CalendarStore } | { kind: 'lost' } | { kind: 'unreadable' };

const EVENT_KEY = /^[0-9a-f-]{36}:(opens|deadline|petition|election|report-[a-z0-9_-]{1,120})$/;
const DECLARATION_ID = /^[0-9a-f-]{36}$/;

export const CalendarStoreSchema = z.strictObject({
  calendarId: z.string().min(1).nullable(),
  events: z.record(
    z.string().regex(EVENT_KEY),
    z.strictObject({ eventId: z.string().min(1), date: z.string(), title: z.string() }),
  ),
  ended: z.array(z.string().regex(DECLARATION_ID)).default([]),
});

/** The members of expo-file-system's File this module uses (SDK 58: `exists`, `text()`, the asynchronous `write` and `move`). */
type StoreFile = {
  readonly exists: boolean;
  text(): Promise<string>;
  write(content: string): Promise<void>;
  move(destination: StoreFile, options: { overwrite: boolean }): Promise<void>;
};

function storeFile(name: string): StoreFile {
  const file: unknown = new File(Paths.document, name);
  return file as StoreFile; // the web type-check reads the library's web typing, whose File declares none of these members
}

export function emptyStore(): CalendarStore {
  return { calendarId: null, events: {}, ended: [] };
}

/** The store whose last write failed: it is newer than the file, and the next save writes it. */
let unsaved: CalendarStore | null = null;

/** Tests only: forgets what a restart of the app forgets. */
export function resetCalendarStore(): void {
  unsaved = null;
}

type Copy =
  | { kind: 'valid'; store: CalendarStore }
  | { kind: 'none' | 'broken' | 'unreadable'; store?: never };

async function readCopy(name: string): Promise<Copy> {
  let content: string;
  try {
    const file = storeFile(name);
    if (!file.exists) {
      return { kind: 'none' };
    }
    content = await file.text();
  } catch {
    return { kind: 'unreadable' };
  }
  try {
    const parsed = CalendarStoreSchema.safeParse(JSON.parse(content));
    return parsed.success ? { kind: 'valid', store: parsed.data } : { kind: 'broken' };
  } catch {
    return { kind: 'broken' };
  }
}

export async function readCalendarStore(): Promise<CalendarStoreRead> {
  if (unsaved !== null) {
    return { kind: 'read', store: copyOf(unsaved) };
  }
  const current = await readCopy(STORE_FILE_NAME);
  if (current.kind === 'valid') {
    return { kind: 'read', store: current.store };
  }
  if (current.kind === 'unreadable') {
    return { kind: 'unreadable' };
  }
  // The app was stopped between the two steps of a save.
  const next = await readCopy(NEXT_FILE_NAME);
  if (next.kind === 'valid') {
    return { kind: 'read', store: next.store };
  }
  if (next.kind === 'unreadable') {
    return { kind: 'unreadable' };
  }
  return current.kind === 'none' && next.kind === 'none'
    ? { kind: 'read', store: emptyStore() }
    : { kind: 'lost' };
}

/** Writes exactly the store's keys. A failed write keeps the store in memory for the next one. */
export async function saveCalendarStore(store: CalendarStore): Promise<void> {
  const copy = copyOf(store);
  const { ended, ...rest } = copy;
  const content = JSON.stringify(ended.length === 0 ? rest : { ...rest, ended });
  try {
    const next = storeFile(NEXT_FILE_NAME);
    await next.write(content);
    await next.move(storeFile(STORE_FILE_NAME), { overwrite: true });
    unsaved = null;
  } catch {
    unsaved = copy;
  }
}

function copyOf(store: CalendarStore): CalendarStore {
  const events: CalendarStore['events'] = {};
  for (const [key, { eventId, date, title }] of Object.entries(store.events)) {
    events[key] = { eventId, date, title };
  }
  return { calendarId: store.calendarId, events, ended: [...store.ended] };
}

export function eventKey(declarationId: string, kind: CalendarEventKind): string {
  return `${declarationId}:${kind}`;
}
