import { File, Paths } from 'expo-file-system';
import { z } from 'zod';

import type { CalendarEventKind } from './types';

// The Android id file of PM-calendar (D-172): the app calendar's id and, per event the app created, its id,
// date and title. No other data: no notes, no URL, no feed link.

const STORE_FILE_NAME = 'calendar-v1.json';

export type CalendarStore = {
  calendarId: string | null;
  events: Record<string, { eventId: string; date: string; title: string }>;
};

const EVENT_KEY = /^[0-9a-f-]{36}:(opens|deadline|petition|election|report-[a-z0-9_-]{1,120})$/;

export const CalendarStoreSchema: z.ZodType<CalendarStore> = z.strictObject({
  calendarId: z.string().min(1).nullable(),
  events: z.record(
    z.string().regex(EVENT_KEY),
    z.strictObject({ eventId: z.string().min(1), date: z.string(), title: z.string() }),
  ),
});

/** The members of expo-file-system's File this module uses (SDK 58: `exists`, `text()`, the asynchronous `write`). */
type StoreFile = {
  readonly exists: boolean;
  text(): Promise<string>;
  write(content: string): Promise<void>;
};

function storeFile(): StoreFile {
  const file: unknown = new File(Paths.document, STORE_FILE_NAME);
  return file as StoreFile; // the web type-check reads the library's web typing, whose File declares none of these members
}

function emptyStore(): CalendarStore {
  return { calendarId: null, events: {} };
}

/** A missing, unreadable or invalid file reads as an empty store. */
export async function readCalendarStore(): Promise<CalendarStore> {
  try {
    const file = storeFile();
    if (!file.exists) {
      return emptyStore();
    }
    const parsed = CalendarStoreSchema.safeParse(JSON.parse(await file.text()));
    return parsed.success ? parsed.data : emptyStore();
  } catch {
    return emptyStore();
  }
}

/** Writes exactly the store's keys; rejects when the write fails. */
export async function writeCalendarStore(store: CalendarStore): Promise<void> {
  const events: CalendarStore['events'] = {};
  for (const [key, { eventId, date, title }] of Object.entries(store.events)) {
    events[key] = { eventId, date, title };
  }
  const content: CalendarStore = { calendarId: store.calendarId, events };
  await storeFile().write(JSON.stringify(content));
}

export function eventKey(declarationId: string, kind: CalendarEventKind): string {
  return `${declarationId}:${kind}`;
}
