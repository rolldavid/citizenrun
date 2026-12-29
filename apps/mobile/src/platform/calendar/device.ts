import { parseLocalDay } from './dates';
import type { LocalDay } from './dates';
import type { CalendarAddOutcome, CalendarErrorCode, CalendarEventInput } from './types';

// What the iOS and Android halves of PM-calendar share: the members of expo-calendar's objects they use,
// the check of the input, and the count of one add.

/** How long one change of the calendar may take, all its questions to the phone together. */
export const CHANGE_LIMIT_MS = 15_000;

/** The phone gave no answer in time. What was asked may still happen. */
export class CalendarSilence extends Error {
  override name = 'CalendarSilence';
  readonly code = 'calendar.no_answer';
}

/** One change at a time, so one limit. */
let endsAt = 0;

/** A change begins now. */
export function startLimit(): void {
  endsAt = Date.now() + CHANGE_LIMIT_MS;
}

/** The phone's answer; CalendarSilence once the change has taken too long, and then nothing more is asked. */
export async function answerOf<T>(ask: () => Promise<T>): Promise<T> {
  const left = endsAt - Date.now();
  if (left <= 0) {
    throw new CalendarSilence();
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const silence = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new CalendarSilence());
    }, left);
  });
  try {
    return await Promise.race([ask(), silence]);
  } finally {
    clearTimeout(timer);
  }
}

export type ValidInput = { input: CalendarEventInput; day: LocalDay };

export type EventDetails = {
  title: string;
  startDate: Date;
  endDate: Date;
  allDay: boolean;
  notes: string;
  url?: string;
  timeZone?: string;
};

/** The members of expo-calendar's event object this module uses. */
export type DeviceEvent = {
  readonly id: string;
  readonly calendarId?: string | null;
  readonly title?: string | null;
  readonly notes?: string | null;
  readonly startDate?: string | Date | null;
  readonly endDate?: string | Date | null;
  readonly allDay?: boolean | null;
  update(details: EventDetails): Promise<void>;
  delete(): Promise<void>;
};

/** The members of expo-calendar's calendar object this module uses. */
export type DeviceCalendar = {
  readonly id: string;
  readonly isVisible?: boolean | null;
  readonly source?: { name?: string | null; isLocalAccount?: boolean | null } | null;
  createEvent(details: EventDetails): Promise<DeviceEvent>;
  listEvents(startDate: Date, endDate: Date): Promise<DeviceEvent[]>;
};

// The web type-check reads the library's web typing, whose objects declare no `id`; these casts name the
// members the native objects have.
export function asCalendar(value: unknown): DeviceCalendar {
  return value as DeviceCalendar;
}

export function asEvent(value: unknown): DeviceEvent | null {
  return value === null || value === undefined ? null : (value as DeviceEvent);
}

const DECLARATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const KIND = /^(opens|deadline|petition|election|report-[a-z0-9_-]{1,120})$/;

/** Every input checked before anything is written; null when one is invalid. */
export function validate(events: readonly CalendarEventInput[]): ValidInput[] | null {
  const valid: ValidInput[] = [];
  for (const input of events) {
    const day = parseLocalDay(input.date);
    if (
      day === null ||
      !DECLARATION_ID.test(input.declarationId) ||
      !KIND.test(input.kind) ||
      input.title.length === 0
    ) {
      return null;
    }
    valid.push({ input, day });
  }
  return valid;
}

export function failed(code: CalendarErrorCode): CalendarAddOutcome {
  return { kind: 'failed', code };
}

/** What one add has done so far. */
export type Tally = {
  added: number;
  updated: number;
  unchanged: number;
  remaining: CalendarEventInput['kind'][];
  code: CalendarErrorCode;
};

export function newTally(): Tally {
  return { added: 0, updated: 0, unchanged: 0, remaining: [], code: 'calendar.create_failed' };
}

export function outcomeOf(tally: Tally): CalendarAddOutcome {
  const { added, updated, unchanged, remaining, code } = tally;
  if (remaining.length === 0) {
    return { kind: 'done', added, updated, unchanged };
  }
  return added + updated + unchanged === 0
    ? failed(code)
    : { kind: 'partial', added, updated, unchanged, remaining, code };
}
