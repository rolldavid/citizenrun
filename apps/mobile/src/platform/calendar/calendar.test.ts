import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import { eachZone } from '@citizenrun/shared/testing';

import { fixed } from '@/ui/tokens';

import type * as AndroidStore from './android-store';
import type * as NativeIndex from './index.native';
import type * as IosEvents from './ios-events';
import type { CalendarEventInput, CalendarEventKind, CalendarModule } from './types';

// The native file in unit:mobile: expo-calendar is an in-memory calendar database, expo-file-system an
// in-memory document directory, react-native a platform switch with Linking and Share recorded.

type Details = Record<string, unknown>;
type StoredEvent = { id: string; calendarId: string; details: Details };
type PermissionAnswer = {
  status: 'granted' | 'denied' | 'undetermined';
  canAskAgain: boolean;
  granted: boolean;
  expires: 'never';
};

const db = vi.hoisted(() => {
  const calls: { fn: string; args: unknown[] }[] = [];
  const counts = new Map<string, number>();
  const failing = new Map<string, number | 'always'>();
  const calendars = new Map<string, { id: string; details: Record<string, unknown> }>();
  const events = new Map<
    string,
    { id: string; calendarId: string; details: Record<string, unknown> }
  >();
  const permission = {
    current: { status: 'granted', canAskAgain: true, granted: true, expires: 'never' } as unknown,
    request: { status: 'granted', canAskAgain: true, granted: true, expires: 'never' } as unknown,
  };
  const options = {
    missingEventAs: 'reject' as 'reject' | 'null',
    /** The event is written, and the answer about it is an error. */
    createAnswersError: false,
  };
  let nextId = 1;

  /** Records the call and throws when the test scripted this call (the nth, or every one) to fail. */
  function record(fn: string, args: unknown[]): void {
    calls.push({ fn, args });
    const n = (counts.get(fn) ?? 0) + 1;
    counts.set(fn, n);
    const failure = failing.get(fn);
    if (failure === 'always' || failure === n) {
      // The library's own errors carry a code.
      throw Object.assign(new Error(`fixture ${fn} failure`), { code: 'ERR_FIXTURE' });
    }
  }

  function attempt<T>(fn: string, args: unknown[], body: () => T): Promise<T> {
    try {
      record(fn, args);
      return Promise.resolve(body());
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new Error('fixture failure'));
    }
  }

  class FakeEvent {
    readonly id: string;
    constructor(id: string) {
      this.id = id;
    }
    private get stored(): { calendarId: string; details: Record<string, unknown> } {
      const stored = events.get(this.id);
      if (stored === undefined) throw new Error('fixture missing event');
      return stored;
    }
    get calendarId(): string {
      return this.stored.calendarId;
    }
    get title(): unknown {
      return this.stored.details.title;
    }
    get notes(): unknown {
      return this.stored.details.notes;
    }
    get allDay(): unknown {
      return this.stored.details.allDay;
    }
    // Dates come back as ISO text.
    get startDate(): string {
      return (this.stored.details.startDate as Date).toISOString();
    }
    get endDate(): string {
      return (this.stored.details.endDate as Date).toISOString();
    }
    update(details: Record<string, unknown>): Promise<void> {
      return attempt('event.update', [this.id, details], () => {
        const stored = events.get(this.id);
        if (stored === undefined) throw new Error('fixture missing event');
        stored.details = { ...stored.details, ...details };
      });
    }
    delete(): Promise<void> {
      return attempt('event.delete', [this.id], () => {
        events.delete(this.id);
      });
    }
  }

  class FakeCalendar {
    readonly id: string;
    constructor(id: string) {
      this.id = id;
    }
    get name(): unknown {
      return calendars.get(this.id)?.details.name;
    }
    get source(): unknown {
      return calendars.get(this.id)?.details.source;
    }
    get isVisible(): unknown {
      return calendars.get(this.id)?.details.isVisible;
    }
    listEvents(start: Date, end: Date): Promise<FakeEvent[]> {
      return attempt('calendar.listEvents', [this.id, start, end], () =>
        [...events.values()]
          .filter(
            (e) =>
              calendars.get(this.id)?.details.isVisible !== false && // the library lists visible calendars only
              e.calendarId === this.id &&
              (e.details.startDate as Date) < end &&
              (e.details.endDate as Date) > start,
          )
          .map((e) => new FakeEvent(e.id)),
      );
    }
    createEvent(details: Record<string, unknown>): Promise<FakeEvent> {
      return attempt('calendar.createEvent', [this.id, details], () => {
        const id = `event-${String(nextId++)}`;
        events.set(id, { id, calendarId: this.id, details });
        if (options.createAnswersError) throw new Error('fixture answer lost');
        return new FakeEvent(id);
      });
    }
  }

  const module = {
    EntityTypes: { EVENT: 'event', REMINDER: 'reminder' },
    CalendarAccessLevel: { OWNER: 'owner' },
    SourceType: { LOCAL: 'local' },
    getCalendarPermissions: (writeOnly?: boolean) =>
      attempt('getCalendarPermissions', [writeOnly], () => permission.current),
    requestCalendarPermissions: (writeOnly?: boolean) =>
      attempt('requestCalendarPermissions', [writeOnly], () => permission.request),
    getDefaultCalendarSync: () => {
      record('getDefaultCalendarSync', []);
      return new FakeCalendar('default-calendar');
    },
    getCalendars: (entityType?: string) =>
      attempt('getCalendars', [entityType], () =>
        [...calendars.keys()].map((id) => new FakeCalendar(id)),
      ),
    createCalendar: (details: Record<string, unknown>) =>
      attempt('createCalendar', [details], () => {
        const id = `calendar-${String(nextId++)}`;
        calendars.set(id, { id, details });
        return new FakeCalendar(id);
      }),
    ExpoCalendarEvent: {
      get: (id: string) =>
        attempt('event.get', [id], () => {
          if (events.has(id)) return new FakeEvent(id);
          if (options.missingEventAs === 'null') return null;
          // SDK 58: the native side answers null, and the library sets the prototype of that answer.
          return Object.setPrototypeOf(null, FakeEvent.prototype) as never;
        }),
    },
  };

  function reset(): void {
    calls.length = 0;
    counts.clear();
    failing.clear();
    calendars.clear();
    events.clear();
    options.missingEventAs = 'reject';
    options.createAnswersError = false;
    nextId = 1;
    // A calendar of the user's own account, which the app never writes into.
    calendars.set('account-calendar', {
      id: 'account-calendar',
      details: {
        name: 'account',
        source: { name: 'account', type: 'com.google', isLocalAccount: false },
      },
    });
  }

  return { calls, failing, calendars, events, permission, options, module, reset };
});

const fs = vi.hoisted(() => ({
  files: new Map<string, string>(),
  writes: [] as { name: string; content: string }[],
  failWrite: false,
  failRead: false,
  failMove: false,
}));

const rn = vi.hoisted(() => {
  const platform: { OS: string; Version: string | number } = { OS: 'ios', Version: '17.2' };
  return {
    Platform: platform,
    Linking: { openURL: vi.fn<(url: string) => Promise<void>>() },
    Share: { share: vi.fn<(content: { message: string }) => Promise<{ action: string }>>() },
  };
});

vi.mock('expo-calendar', () => db.module);
vi.mock('react-native', () => rn);
vi.mock('expo-file-system', () => {
  class File {
    readonly name: string;
    constructor(_directory: unknown, name: string) {
      this.name = name;
    }
    get exists(): boolean {
      return fs.files.has(this.name);
    }
    text(): Promise<string> {
      if (fs.failRead) return Promise.reject(new Error('fixture read failure'));
      const content = fs.files.get(this.name);
      return content === undefined
        ? Promise.reject(new Error('fixture missing file'))
        : Promise.resolve(content);
    }
    write(content: string): Promise<void> {
      fs.writes.push({ name: this.name, content });
      if (fs.failWrite) {
        // The library opens the file for writing first, which empties it.
        fs.files.set(this.name, content.slice(0, 9));
        return Promise.reject(new Error('fixture write failure'));
      }
      fs.files.set(this.name, content);
      return Promise.resolve();
    }
    move(to: File, options?: { overwrite?: boolean }): Promise<void> {
      if (fs.files.has(to.name) && options?.overwrite !== true) {
        return Promise.reject(new Error('fixture destination exists'));
      }
      // The library takes the destination away before it renames.
      fs.files.delete(to.name);
      if (fs.failMove) return Promise.reject(new Error('fixture move failure'));
      const content = fs.files.get(this.name);
      if (content === undefined) return Promise.reject(new Error('fixture missing file'));
      fs.files.set(to.name, content);
      fs.files.delete(this.name);
      return Promise.resolve();
    }
  }
  return { File, Paths: { document: { uri: 'fixture-document-directory' } } };
});

/** What each loaded copy keeps in memory, gone as after a restart of the app. */
const restarts: (() => void)[] = [];

function restartApp(): void {
  for (const forget of restarts) forget();
}

/** `updatesSupported` is read at load, so each platform has its own copy of the file. */
async function load(os: 'ios' | 'android'): Promise<CalendarModule> {
  rn.Platform.OS = os;
  vi.resetModules();
  const module = (await vi.importActual<typeof NativeIndex>('./index.native')).calendar;
  const store = await vi.importActual<typeof AndroidStore>('./android-store');
  const ios = await vi.importActual<typeof IosEvents>('./ios-events');
  restarts.push(store.resetCalendarStore, ios.forgetAddedEvents);
  return module;
}

const modules = { ios: await load('ios'), android: await load('android') };

function on(os: 'ios' | 'android', version: string | number = os === 'ios' ? '17.2' : 34) {
  rn.Platform.OS = os;
  rn.Platform.Version = version;
  return modules[os];
}

const STORE = 'calendar-v1.json';
const OWN_CALENDAR = 'Fixture deadlines';
const DECLARATION_A = '0195d2c4-0000-7000-8000-000000000001';
const DECLARATION_B = '0195d2c4-0000-7000-8000-000000000002';
type DateKind = 'opens' | 'deadline' | 'petition' | 'election';
const KINDS: readonly DateKind[] = ['opens', 'deadline', 'petition', 'election'];
const DATES: Record<DateKind, string> = {
  opens: '2026-11-02',
  deadline: '2026-11-27',
  petition: '2026-11-20',
  election: '2027-03-02',
};
const CONSOLE_METHODS = ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const;

function plan(
  declarationId: string,
  dates: Partial<Record<DateKind, string>> = {},
): CalendarEventInput[] {
  return KINDS.map((kind) => ({
    declarationId,
    kind,
    date: dates[kind] ?? DATES[kind],
    title: `Fixture ${kind}`,
    notes: `Fixture notes for ${kind}`,
    url: kind === 'opens' ? null : `https://example.test/sources/${kind}`,
  }));
}

function at<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new Error(`no item at ${String(index)}`);
  return item;
}

function answer(status: PermissionAnswer['status'], canAskAgain = true): PermissionAnswer {
  return { status, canAskAgain, granted: status === 'granted', expires: 'never' };
}

function callsOf(fn: string): unknown[][] {
  return db.calls.filter((c) => c.fn === fn).map((c) => c.args);
}

type StoredFile = {
  calendarId: string | null;
  events: Record<string, { eventId: string; date: string; title: string }>;
};

function storedFile(): StoredFile {
  const content = fs.files.get(STORE);
  if (content === undefined) throw new Error('no calendar store written');
  return JSON.parse(content) as StoredFile;
}

function eventsByTitle(): Map<string, StoredEvent> {
  return new Map([...db.events.values()].map((e) => [String(e.details.title), e]));
}

/** The local parts of the day, read in the zone the test runs under. */
function localParts(value: unknown): number[] {
  const date = value as Date;
  return [
    date.getFullYear(),
    date.getMonth() + 1,
    date.getDate(),
    date.getHours(),
    date.getMinutes(),
  ];
}

function utcMidnight(day: string, plusDays = 0): number {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number];
  return Date.UTC(year, month - 1, date + plusDays);
}

function resetAll(): void {
  restartApp();
  db.reset();
  db.permission.current = answer('granted');
  db.permission.request = answer('granted');
  fs.files.clear();
  fs.writes.length = 0;
  fs.failWrite = false;
  fs.failRead = false;
  fs.failMove = false;
}

let consoleSpies: MockInstance[] = [];

beforeEach(() => {
  resetAll();
  rn.Linking.openURL.mockReset().mockResolvedValue(undefined);
  rn.Share.share.mockReset().mockResolvedValue({ action: 'sharedAction' });
  consoleSpies = CONSOLE_METHODS.map((method) =>
    vi.spyOn(console, method).mockImplementation(() => undefined),
  );
});

afterEach(() => {
  // The module logs nothing, whatever the outcome.
  for (const spy of consoleSpies) {
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  }
});

describe('calendar on phones', () => {
  it('capabilities per platform', () => {
    expect(on('ios').oneTapSupported).toBe(true);
    expect(on('ios').updatesSupported).toBe(false);
    expect(on('android').oneTapSupported).toBe(true);
    expect(on('android').updatesSupported).toBe(true);
  });

  it('iOS asks write-only on 17 and full on 16', async () => {
    await expect(on('ios', '17.2').requestPermission()).resolves.toBe('granted');
    await expect(on('ios', '16.4').requestPermission()).resolves.toBe('granted');
    expect(callsOf('requestCalendarPermissions')).toEqual([[true], [false]]);

    await on('ios', 18).getPermission();
    await on('ios', '16.4').getPermission();
    expect(callsOf('getCalendarPermissions')).toEqual([[true], [false]]);
  });

  it('Android asks read and write', async () => {
    db.permission.request = answer('denied', false);
    await expect(on('android').requestPermission()).resolves.toBe('blocked');
    expect(callsOf('requestCalendarPermissions')).toEqual([[undefined]]);
  });

  it('a permission error answers a state', async () => {
    db.failing.set('getCalendarPermissions', 'always');
    await expect(on('ios').getPermission()).resolves.toBe('undetermined');
    db.failing.set('requestCalendarPermissions', 'always');
    db.failing.delete('getCalendarPermissions');
    db.permission.current = answer('denied');
    await expect(on('android').requestPermission()).resolves.toBe('denied');
  });

  it('iOS adds four all-day events and stores nothing', async () => {
    await eachZone(async () => {
      resetAll();
      const outcome = await on('ios').addEvents(plan(DECLARATION_A), OWN_CALENDAR);
      expect(outcome).toEqual({ kind: 'done', added: 4, updated: 0, unchanged: 0 });

      const creates = callsOf('calendar.createEvent');
      expect(creates).toHaveLength(4);
      KINDS.forEach((kind, i) => {
        const [calendarId, details] = creates[i] as [string, Details];
        expect(calendarId).toBe('default-calendar');
        const [year, month, date] = DATES[kind].split('-').map(Number);
        expect(localParts(details.startDate)).toEqual([year, month, date, 0, 0]);
        expect((details.endDate as Date).getTime()).toBe((details.startDate as Date).getTime());
        expect(details.allDay).toBe(true);
        expect(details.title).toBe(`Fixture ${kind}`);
        expect(details.notes).toBe(`Fixture notes for ${kind}`);
        expect('timeZone' in details).toBe(false);
        expect('alarms' in details).toBe(false);
        if (kind === 'opens') expect('url' in details).toBe(false);
        else expect(details.url).toBe(`https://example.test/sources/${kind}`);
      });
      expect(fs.writes).toEqual([]);
      expect(callsOf('getCalendars')).toEqual([]);
      expect(callsOf('createCalendar')).toEqual([]);
      expect(callsOf('requestCalendarPermissions')).toEqual([]);
    });
  });

  it('an iOS failure keeps what was created', async () => {
    db.failing.set('calendar.createEvent', 3);
    const outcome = await on('ios').addEvents(plan(DECLARATION_A), OWN_CALENDAR);
    expect(outcome).toEqual({
      kind: 'partial',
      added: 2,
      updated: 0,
      unchanged: 0,
      remaining: ['petition', 'election'],
      code: 'calendar.create_failed',
    });
    expect(db.events.size).toBe(2);
    expect(fs.writes).toEqual([]);
  });

  it('iOS without a default calendar', async () => {
    db.failing.set('getDefaultCalendarSync', 'always');
    const outcome = await on('ios').addEvents(plan(DECLARATION_A), OWN_CALENDAR);
    expect(outcome).toEqual({ kind: 'failed', code: 'calendar.no_calendar' });
    expect(db.events.size).toBe(0);
  });

  it('not granted writes nothing', async () => {
    for (const os of ['ios', 'android'] as const) {
      for (const [res, state] of [
        [answer('denied'), 'denied'],
        [answer('denied', false), 'blocked'],
        [answer('undetermined'), 'undetermined'],
      ] as const) {
        resetAll();
        db.permission.current = res;
        const outcome = await on(os).addEvents(plan(DECLARATION_A), OWN_CALENDAR);
        expect(outcome).toEqual({ kind: 'denied', state });
        expect(callsOf('calendar.createEvent')).toEqual([]);
        expect(callsOf('createCalendar')).toEqual([]);
        expect(callsOf('requestCalendarPermissions')).toEqual([]);
        expect(fs.writes).toEqual([]);
      }
    }
  });

  it('android moves a report whose due date moved, and adds no second one', async () => {
    const report = (key: string, date: string): CalendarEventInput => ({
      declarationId: DECLARATION_A,
      kind: `report-${key}`,
      date,
      title: `Fixture report ${key}`,
      notes: 'Fixture notes',
      url: null,
    });
    const module = on('android');
    expect(
      await module.addEvents(
        [report('zz_q1-2027', '2027-04-15'), report('zz_q2-2027', '2027-07-15')],
        OWN_CALENDAR,
      ),
    ).toEqual({ kind: 'done', added: 2, updated: 0, unchanged: 0 });
    expect(
      await module.addEvents(
        [report('zz_q1-2027', '2027-04-20'), report('zz_q2-2027', '2027-07-15')],
        OWN_CALENDAR,
      ),
    ).toEqual({ kind: 'done', added: 0, updated: 1, unchanged: 1 });
    expect(db.events.size).toBe(2);
    expect(Object.keys(storedFile().events).sort()).toEqual([
      `${DECLARATION_A}:report-zz_q1-2027`,
      `${DECLARATION_A}:report-zz_q2-2027`,
    ]);
    await module.removeDeclarationEvents(DECLARATION_A);
    expect(db.events.size).toBe(0);
  });

  it('an invalid input writes nothing', async () => {
    const valid = plan(DECLARATION_A);
    const invalid: CalendarEventInput[][] = [
      plan(DECLARATION_A, { deadline: '2027-02-30' }),
      [...valid.slice(0, 3), { ...at(valid, 3), declarationId: 'not-a-declaration' }],
      [...valid.slice(0, 3), { ...at(valid, 3), title: '' }],
      [...valid.slice(0, 3), { ...at(valid, 3), kind: 'primary' as CalendarEventKind }],
      [...valid.slice(0, 3), { ...at(valid, 3), kind: 'report-' }],
      [...valid.slice(0, 3), { ...at(valid, 3), kind: 'report-Not a key' }],
      [...valid.slice(0, 3), { ...at(valid, 3), date: '2027-03-02T00:00:00Z' }],
    ];
    for (const os of ['ios', 'android'] as const) {
      for (const events of invalid) {
        resetAll();
        const outcome = await on(os).addEvents(events, OWN_CALENDAR);
        expect(outcome).toEqual({ kind: 'failed', code: 'calendar.create_failed' });
        expect(db.events.size).toBe(0);
        expect(callsOf('createCalendar')).toEqual([]);
        expect(fs.writes).toEqual([]);
      }
    }
  });

  it('no events is done with nothing written', async () => {
    for (const os of ['ios', 'android'] as const) {
      const outcome = await on(os).addEvents([], OWN_CALENDAR);
      expect(outcome).toEqual({ kind: 'done', added: 0, updated: 0, unchanged: 0 });
    }
    expect(db.calls).toEqual([]);
    expect(fs.writes).toEqual([]);
  });

  it('Android first use makes the app calendar', async () => {
    await eachZone(async () => {
      resetAll();
      const outcome = await on('android').addEvents(plan(DECLARATION_A), OWN_CALENDAR);
      expect(outcome).toEqual({ kind: 'done', added: 4, updated: 0, unchanged: 0 });

      const made = callsOf('createCalendar');
      expect(made).toHaveLength(1);
      const [details] = made[0] as [Details];
      expect(details).toMatchObject({
        title: OWN_CALENDAR,
        accessLevel: 'owner',
        color: fixed.deviceCalendar,
        source: { isLocalAccount: true },
      });
      const appCalendarId = 'calendar-1';

      const creates = callsOf('calendar.createEvent');
      expect(creates).toHaveLength(4);
      KINDS.forEach((kind, i) => {
        const [calendarId, event] = creates[i] as [string, Details];
        expect(calendarId).toBe(appCalendarId);
        expect(event.timeZone).toBe('UTC');
        expect(event.allDay).toBe(true);
        expect((event.startDate as Date).getTime()).toBe(utcMidnight(DATES[kind]));
        expect((event.endDate as Date).getTime()).toBe(utcMidnight(DATES[kind], 1));
        expect('alarms' in event).toBe(false);
        expect('url' in event).toBe(false);
      });

      expect(fs.writes).toHaveLength(1);
      const stored = storedFile();
      expect(stored.calendarId).toBe(appCalendarId);
      expect(Object.keys(stored.events).sort()).toEqual(
        KINDS.map((kind) => `${DECLARATION_A}:${kind}`).sort(),
      );
      const byTitle = eventsByTitle();
      for (const kind of KINDS) {
        expect(stored.events[`${DECLARATION_A}:${kind}`]).toStrictEqual({
          eventId: byTitle.get(`Fixture ${kind}`)?.id,
          date: DATES[kind],
          title: `Fixture ${kind}`,
        });
      }
      expect(Object.keys(stored).sort()).toEqual(['calendarId', 'events']);
    });
  });

  it('Android updates a changed date', async () => {
    await eachZone(async () => {
      resetAll();
      const android = on('android');
      await android.addEvents(plan(DECLARATION_A), OWN_CALENDAR);
      const deadlineId = storedFile().events[`${DECLARATION_A}:deadline`]?.eventId;
      db.calls.length = 0;

      const outcome = await android.addEvents(
        plan(DECLARATION_A, { deadline: '2026-11-30' }),
        OWN_CALENDAR,
      );
      expect(outcome).toEqual({ kind: 'done', added: 0, updated: 1, unchanged: 3 });

      const updates = callsOf('event.update');
      expect(updates).toHaveLength(1);
      const [eventId, details] = updates[0] as [string, Details];
      expect(eventId).toBe(deadlineId);
      expect((details.startDate as Date).getTime()).toBe(Date.UTC(2026, 10, 30));
      expect((details.endDate as Date).getTime()).toBe(Date.UTC(2026, 11, 1));
      expect(details).toMatchObject({ allDay: true, timeZone: 'UTC' });
      expect(callsOf('calendar.createEvent')).toEqual([]);
      expect(callsOf('createCalendar')).toEqual([]);
      expect(storedFile().events[`${DECLARATION_A}:deadline`]).toStrictEqual({
        eventId: deadlineId,
        date: '2026-11-30',
        title: 'Fixture deadline',
      });
    });
  });

  it('Android updates a changed title', async () => {
    const android = on('android');
    await android.addEvents(plan(DECLARATION_A), OWN_CALENDAR);
    db.calls.length = 0;
    const events = plan(DECLARATION_A).map((e) =>
      e.kind === 'opens' ? { ...e, title: 'Fixture opens, renamed' } : e,
    );
    const outcome = await android.addEvents(events, OWN_CALENDAR);
    expect(outcome).toEqual({ kind: 'done', added: 0, updated: 1, unchanged: 3 });
    expect(storedFile().events[`${DECLARATION_A}:opens`]?.title).toBe('Fixture opens, renamed');
  });

  it('Android re-creates an event the user deleted', async () => {
    for (const missingEventAs of ['reject', 'null'] as const) {
      resetAll();
      db.options.missingEventAs = missingEventAs;
      const android = on('android');
      await android.addEvents(plan(DECLARATION_A), OWN_CALENDAR);
      const electionId = storedFile().events[`${DECLARATION_A}:election`]?.eventId;
      db.events.delete(electionId ?? '');
      db.calls.length = 0;

      const outcome = await android.addEvents(plan(DECLARATION_A), OWN_CALENDAR);
      expect(outcome).toEqual({ kind: 'done', added: 1, updated: 0, unchanged: 3 });
      expect(callsOf('calendar.createEvent')).toHaveLength(1);
      const entry = storedFile().events[`${DECLARATION_A}:election`];
      expect(entry?.eventId).not.toBe(electionId);
      expect(db.events.has(String(entry?.eventId))).toBe(true);
    }
  });

  it('Android re-creates a deleted app calendar', async () => {
    const android = on('android');
    await android.addEvents(plan(DECLARATION_A), OWN_CALENDAR);
    const first = storedFile();
    // Deleting a calendar deletes its events too.
    db.calendars.delete(String(first.calendarId));
    db.events.clear();
    db.calls.length = 0;

    const outcome = await android.addEvents(plan(DECLARATION_A), OWN_CALENDAR);
    expect(outcome).toEqual({ kind: 'done', added: 4, updated: 0, unchanged: 0 });
    expect(callsOf('createCalendar')).toHaveLength(1);
    expect(callsOf('event.get')).toEqual([]); // the stored events were cleared, never looked up
    const second = storedFile();
    expect(second.calendarId).not.toBe(first.calendarId);
    expect(db.calendars.has(String(second.calendarId))).toBe(true);
    for (const kind of KINDS) {
      const key = `${DECLARATION_A}:${kind}`;
      expect(second.events[key]?.eventId).not.toBe(first.events[key]?.eventId);
    }
    expect([...db.events.values()].every((e) => e.calendarId === second.calendarId)).toBe(true);
  });

  it('Android notes carry the source link', async () => {
    const events = plan(DECLARATION_A).slice(0, 2);
    events[0] = { ...at(events, 0), url: null };
    events[1] = { ...at(events, 1), url: 'https://example.test/elections' };
    await on('android').addEvents(events, OWN_CALENDAR);
    const notes = callsOf('calendar.createEvent').map((args) => (args[1] as Details).notes);
    expect(notes).toEqual([
      'Fixture notes for opens',
      'Fixture notes for deadline\n\nhttps://example.test/elections',
    ]);
  });

  it('Android cannot make its calendar', async () => {
    db.failing.set('createCalendar', 'always');
    await expect(on('android').addEvents(plan(DECLARATION_A), OWN_CALENDAR)).resolves.toEqual({
      kind: 'failed',
      code: 'calendar.no_calendar',
    });
    expect(callsOf('calendar.createEvent')).toEqual([]);
    expect(fs.writes).toEqual([]);

    resetAll();
    db.failing.set('getCalendars', 'always');
    await expect(on('android').addEvents(plan(DECLARATION_A), OWN_CALENDAR)).resolves.toEqual({
      kind: 'failed',
      code: 'calendar.no_calendar',
    });
    expect(callsOf('createCalendar')).toEqual([]);
  });

  it('Android keeps what it made when a create fails', async () => {
    db.failing.set('calendar.createEvent', 3);
    await expect(on('android').addEvents(plan(DECLARATION_A), OWN_CALENDAR)).resolves.toEqual({
      kind: 'partial',
      added: 2,
      updated: 0,
      unchanged: 0,
      remaining: ['petition', 'election'],
      code: 'calendar.create_failed',
    });
    const stored = storedFile();
    expect(stored.calendarId).toBe('calendar-1');
    expect(Object.keys(stored.events).sort()).toEqual([
      `${DECLARATION_A}:deadline`,
      `${DECLARATION_A}:opens`,
    ]);
  });

  it('Android store write failure', async () => {
    const android = on('android');
    fs.failWrite = true;
    // The dates are in the calendar, so the answer says so; their ids wait to be written.
    await expect(android.addEvents(plan(DECLARATION_A), OWN_CALENDAR)).resolves.toEqual({
      kind: 'done',
      added: 4,
      updated: 0,
      unchanged: 0,
    });
    expect(db.events.size).toBe(4);

    fs.failWrite = false;
    await expect(android.addEvents(plan(DECLARATION_A), OWN_CALENDAR)).resolves.toEqual({
      kind: 'done',
      added: 0,
      updated: 0,
      unchanged: 4,
    });
    expect(db.events.size).toBe(4);
    expect(Object.keys(storedFile().events)).toHaveLength(4);
    await expect(android.removeDeclarationEvents(DECLARATION_A)).resolves.toBe('removed');
    expect(db.events.size).toBe(0);
  });

  it('a broken store with no calendar of the app starts anew', async () => {
    for (const content of ['not json', '{"calendarId":"x","events":{"bad-key":{}}}']) {
      resetAll();
      fs.files.set(STORE, content);
      await expect(on('android').addEvents(plan(DECLARATION_A), OWN_CALENDAR)).resolves.toEqual({
        kind: 'done',
        added: 4,
        updated: 0,
        unchanged: 0,
      });
      expect(callsOf('createCalendar')).toHaveLength(1);
    }
  });

  it('Android withdrawal removes one declaration’s events', async () => {
    const android = on('android');
    await android.addEvents([...plan(DECLARATION_A), ...plan(DECLARATION_B)], OWN_CALENDAR);
    const before = storedFile();
    fs.writes.length = 0;

    await expect(android.removeDeclarationEvents(DECLARATION_A)).resolves.toBe('removed');

    expect(fs.writes).toHaveLength(1);
    const after = storedFile();
    expect(after.calendarId).toBe(before.calendarId);
    expect(Object.keys(after.events).sort()).toEqual(
      KINDS.map((kind) => `${DECLARATION_B}:${kind}`).sort(),
    );
    for (const kind of KINDS) {
      expect(db.events.has(String(before.events[`${DECLARATION_A}:${kind}`]?.eventId))).toBe(false);
      expect(db.events.has(String(before.events[`${DECLARATION_B}:${kind}`]?.eventId))).toBe(true);
    }
  });

  it('withdrawal never rejects', async () => {
    const android = on('android');
    await android.addEvents(plan(DECLARATION_A), OWN_CALENDAR);
    const deadlineKey = `${DECLARATION_A}:deadline`;
    const deadlineId = storedFile().events[deadlineKey]?.eventId;
    // One event the user already removed counts as deleted; one whose deletion fails keeps its entry.
    db.events.delete(String(storedFile().events[`${DECLARATION_A}:opens`]?.eventId));
    db.failing.set('event.delete', 2);
    let deleteCalls = 0;
    const deletedIds: unknown[] = [];

    await expect(android.removeDeclarationEvents(DECLARATION_A)).resolves.toBe('left');

    for (const args of callsOf('event.delete')) {
      deleteCalls += 1;
      deletedIds.push(args[0]);
    }
    expect(deleteCalls).toBe(3);
    const failedId = deletedIds[1];
    const kept = storedFile().events;
    expect(Object.values(kept).map((e) => e.eventId)).toEqual([failedId]);
    expect(deletedIds).toContain(deadlineId);

    fs.failWrite = true;
    db.failing.set('event.delete', 'always');
    await expect(android.removeDeclarationEvents(DECLARATION_A)).resolves.toBe('left');
  });

  it('iOS withdrawal does nothing', async () => {
    await expect(on('ios').removeDeclarationEvents(DECLARATION_A)).resolves.toBe('unsupported');
    await expect(on('ios').finishRemovals()).resolves.toBeUndefined();
    expect(db.calls).toEqual([]);
    expect(fs.writes).toEqual([]);
  });

  it('phones cannot download the file', () => {
    expect(on('ios').downloadDeclarationFile(DECLARATION_A)).toBe('unsupported');
    expect(on('android').downloadDeclarationFile(DECLARATION_A)).toBe('unsupported');
  });

  it('subscribe links per platform', () => {
    const feed = {
      url: 'https://example.test/v1/calendar/tok.ics',
      webcalUrl: 'webcal://example.test/v1/calendar/tok.ics',
    };
    expect(on('ios').subscribeLink(feed)).toBe(feed.webcalUrl);
    expect(on('android').subscribeLink(feed)).toBe(feed.url);
  });

  it('handing the link over', async () => {
    const webcal = 'webcal://example.test/v1/calendar/tok.ics';
    const https = 'https://example.test/v1/calendar/tok.ics';

    await expect(on('ios').openSubscribeLink(webcal)).resolves.toBe('opened');
    expect(rn.Linking.openURL).toHaveBeenLastCalledWith(webcal);

    await expect(on('android').openSubscribeLink(https)).resolves.toBe('shared');
    expect(rn.Share.share).toHaveBeenCalledWith({ message: https });

    await expect(on('android').openSubscribeLink(webcal)).resolves.toBe('opened');
    expect(rn.Linking.openURL).toHaveBeenCalledTimes(2);

    rn.Linking.openURL.mockClear();
    rn.Share.share.mockClear();
    await expect(on('ios').openSubscribeLink(https)).resolves.toBe('failed');
    await expect(on('ios').openSubscribeLink('ftp://x')).resolves.toBe('failed');
    await expect(on('android').openSubscribeLink('ftp://x')).resolves.toBe('failed');
    expect(rn.Linking.openURL).not.toHaveBeenCalled();
    expect(rn.Share.share).not.toHaveBeenCalled();
  });

  it('a failing hand-over', async () => {
    rn.Linking.openURL.mockRejectedValue(new Error('fixture'));
    rn.Share.share.mockRejectedValue(new Error('fixture'));
    await expect(
      on('ios').openSubscribeLink('webcal://example.test/v1/calendar/tok.ics'),
    ).resolves.toBe('failed');
    await expect(
      on('android').openSubscribeLink('https://example.test/v1/calendar/tok.ics'),
    ).resolves.toBe('failed');
  });

  it('nothing is logged', async () => {
    // Every failure path in one run; the console spies are checked after each case as well.
    db.failing.set('calendar.createEvent', 'always');
    await on('ios').addEvents(plan(DECLARATION_A), OWN_CALENDAR);
    await on('android').addEvents(plan(DECLARATION_A), OWN_CALENDAR);
    db.failing.set('createCalendar', 'always');
    fs.files.clear();
    await on('android').addEvents(plan(DECLARATION_A), OWN_CALENDAR);
    db.failing.set('getCalendarPermissions', 'always');
    db.failing.set('requestCalendarPermissions', 'always');
    await on('ios').requestPermission();
    rn.Linking.openURL.mockRejectedValue(new Error('fixture'));
    await on('ios').openSubscribeLink('webcal://example.test/v1/calendar/tok.ics');
    await on('android').removeDeclarationEvents(DECLARATION_A);
    for (const spy of consoleSpies) {
      expect(spy).not.toHaveBeenCalled();
    }
  });
});

/** The deadline's own words, as the run plan writes them. */
function deadline(
  over: Partial<Pick<CalendarEventInput, 'date' | 'title' | 'url'>> & { closing?: string } = {},
): CalendarEventInput {
  const { closing = 'Closes at 5:00 pm Eastern.', ...rest } = over;
  return {
    declarationId: DECLARATION_A,
    kind: 'deadline',
    date: DATES.deadline,
    title: 'Fixture deadline',
    notes: `${closing}\nConfirm with your election office.`,
    url: 'https://example.test/sources/deadline',
    ...rest,
  };
}

function onlyEvent(): StoredEvent {
  expect(db.events.size).toBe(1);
  return at([...db.events.values()], 0);
}

const done = (added: number, updated: number, unchanged: number) => ({
  kind: 'done',
  added,
  updated,
  unchanged,
});

describe('a correction on Android', () => {
  it.each([
    ['another closing hour', deadline({ closing: 'Closes at 3:00 pm Eastern.' })],
    ['an hour no longer known', deadline({ closing: 'Closing time not known yet.' })],
    ['another zone', deadline({ closing: 'Closes at 5:00 pm Central.' })],
    ['another link', deadline({ url: 'https://example.test/sources/new' })],
    ['no link', deadline({ url: null })],
    ['another day', deadline({ date: '2026-11-30' })],
    ['another title', deadline({ title: 'Fixture deadline, renamed' })],
  ])('%s corrects the same event', async (_name, corrected) => {
    const android = on('android');
    await android.addEvents([deadline()], OWN_CALENDAR);
    const { id } = onlyEvent();
    await expect(android.addEvents([corrected], OWN_CALENDAR)).resolves.toEqual(done(0, 1, 0));
    const event = onlyEvent();
    expect(event.id).toBe(id);
    expect(event.details).toMatchObject({
      title: corrected.title,
      notes: corrected.url === null ? corrected.notes : `${corrected.notes}\n\n${corrected.url}`,
    });
    expect((event.details.startDate as Date).getTime()).toBe(utcMidnight(corrected.date));
    // The same dates again change nothing.
    db.calls.length = 0;
    await expect(android.addEvents([corrected], OWN_CALENDAR)).resolves.toEqual(done(0, 0, 1));
    expect(callsOf('event.update')).toEqual([]);
    expect(callsOf('calendar.createEvent')).toEqual([]);
  });

  it('a warning that is new reaches the report already there, and goes again', async () => {
    const report = (warning: string): CalendarEventInput => ({
      declarationId: DECLARATION_A,
      kind: 'report-zz_q1-2027',
      date: '2027-04-15',
      title: 'Fixture report due',
      notes: `${warning}Confirm with your election office.`,
      url: 'https://example.test/law',
    });
    const warning = "The agency's own calendar gives another day. Check with the agency.\n";
    const android = on('android');
    await android.addEvents([report('')], OWN_CALENDAR);
    const { id } = onlyEvent();
    await expect(android.addEvents([report(warning)], OWN_CALENDAR)).resolves.toEqual(
      done(0, 1, 0),
    );
    expect(onlyEvent().id).toBe(id);
    expect(String(onlyEvent().details.notes)).toContain(warning);
    await expect(android.addEvents([report('')], OWN_CALENDAR)).resolves.toEqual(done(0, 1, 0));
    expect(String(onlyEvent().details.notes)).not.toContain('another day');
  });

  it('puts back what the person changed of the app’s own lines, and keeps what they added', async () => {
    const android = on('android');
    await android.addEvents([deadline()], OWN_CALENDAR);
    const { details } = onlyEvent();
    details.startDate = new Date(utcMidnight('2026-12-05'));
    details.endDate = new Date(utcMidnight('2026-12-05', 1));
    details.location = 'Fixture room 4';
    details.notes = `${String(details.notes)}\nBring two copies.`;
    await expect(android.addEvents([deadline()], OWN_CALENDAR)).resolves.toEqual(done(0, 1, 0));
    expect(onlyEvent().details).toMatchObject({
      startDate: new Date(utcMidnight(DATES.deadline)),
      location: 'Fixture room 4',
    });
    // Their own line alone is no difference.
    await expect(android.addEvents([deadline()], OWN_CALENDAR)).resolves.toEqual(done(0, 0, 1));

    const corrected = deadline({
      closing: 'Closes at 3:00 pm Eastern.',
      url: 'https://example.test/sources/new',
    });
    await expect(android.addEvents([corrected], OWN_CALENDAR)).resolves.toEqual(done(0, 1, 0));
    expect(onlyEvent().details.notes).toBe(
      'Closes at 3:00 pm Eastern.\nConfirm with your election office.\n\n' +
        'https://example.test/sources/new\nBring two copies.',
    );
  });

  it('never touches an event of another calendar', async () => {
    const android = on('android');
    await android.addEvents([deadline()], OWN_CALENDAR);
    const own = onlyEvent();
    // The id now names an event of the person's own calendar.
    const theirs: StoredEvent = {
      id: own.id,
      calendarId: 'account-calendar',
      details: { ...own.details, title: 'Fixture dentist' },
    };
    db.events.set(own.id, theirs);
    await expect(android.addEvents([deadline()], OWN_CALENDAR)).resolves.toEqual(done(1, 0, 0));
    expect(db.events.get(own.id)?.details.title).toBe('Fixture dentist');
    expect(storedFile().events[`${DECLARATION_A}:deadline`]?.eventId).not.toBe(own.id);

    const own2 = storedFile().events[`${DECLARATION_A}:deadline`]?.eventId ?? '';
    db.events.set(own2, { ...theirs, id: own2 });
    await expect(android.removeDeclarationEvents(DECLARATION_A)).resolves.toBe('removed');
    expect(callsOf('event.delete')).toEqual([]);
  });

  it('a calendar of an account that took over the id is not the app’s', async () => {
    const android = on('android');
    await android.addEvents([deadline()], OWN_CALENDAR);
    const id = storedFile().calendarId ?? '';
    db.calendars.set(id, {
      id,
      details: {
        name: 'work',
        source: { name: 'work', type: 'com.google', isLocalAccount: false },
      },
    });
    await expect(android.addEvents([deadline()], OWN_CALENDAR)).resolves.toEqual(done(1, 0, 0));
    expect(storedFile().calendarId).not.toBe(id);
    expect(callsOf('event.update')).toEqual([]);
  });

  it('keeps notes, links and words out of the stored file', async () => {
    const android = on('android');
    await android.addEvents([deadline()], OWN_CALENDAR);
    await android.addEvents([deadline({ closing: 'Closes at 3:00 pm Eastern.' })], OWN_CALENDAR);
    for (const { content } of fs.writes) {
      expect(content).not.toMatch(/https|Closes|Confirm/);
    }
  });
});

describe('what Android cannot read', () => {
  const unread = {
    kind: 'failed',
    code: 'calendar.check_failed',
  };

  it('makes no second event and keeps the id', async () => {
    const android = on('android');
    await android.addEvents(plan(DECLARATION_A), OWN_CALENDAR);
    const before = storedFile();
    db.failing.set('event.get', 'always');
    await expect(android.addEvents(plan(DECLARATION_A), OWN_CALENDAR)).resolves.toEqual(unread);
    expect(db.events.size).toBe(4);
    expect(storedFile()).toEqual(before);

    db.failing.clear();
    await expect(android.addEvents(plan(DECLARATION_A), OWN_CALENDAR)).resolves.toEqual(
      done(0, 0, 4),
    );
  });

  it('one date that cannot be read leaves the others corrected', async () => {
    const android = on('android');
    await android.addEvents(plan(DECLARATION_A), OWN_CALENDAR);
    db.failing.set('event.get', 1 + callsOf('event.get').length);
    const outcome = await android.addEvents(
      plan(DECLARATION_A, { deadline: '2026-11-30' }),
      OWN_CALENDAR,
    );
    expect(outcome).toEqual({
      kind: 'partial',
      added: 0,
      updated: 1,
      unchanged: 2,
      remaining: ['opens'],
      code: 'calendar.check_failed',
    });
    expect(db.events.size).toBe(4);
  });

  it('a correction that fails says so and does not stop the next', async () => {
    const android = on('android');
    await android.addEvents(plan(DECLARATION_A), OWN_CALENDAR);
    db.failing.set('event.update', 1);
    const moved = plan(DECLARATION_A, { opens: '2026-11-03', deadline: '2026-11-30' });
    await expect(android.addEvents(moved, OWN_CALENDAR)).resolves.toMatchObject({
      kind: 'partial',
      updated: 1,
      remaining: ['opens'],
      code: 'calendar.check_failed',
    });
    await expect(android.addEvents(moved, OWN_CALENDAR)).resolves.toEqual(done(0, 1, 3));
  });

  it('a withdrawal keeps the ids and takes the events away later', async () => {
    const android = on('android');
    await android.addEvents([...plan(DECLARATION_A), ...plan(DECLARATION_B)], OWN_CALENDAR);
    const before = storedFile();
    db.failing.set('event.get', 'always');
    await expect(android.removeDeclarationEvents(DECLARATION_A)).resolves.toBe('left');
    expect(storedFile().events).toEqual(before.events);
    expect(db.events.size).toBe(8);

    await android.finishRemovals(); // still not readable
    expect(db.events.size).toBe(8);

    restartApp();
    db.failing.clear();
    await android.finishRemovals();
    expect(db.events.size).toBe(4);
    expect(Object.keys(storedFile()).sort()).toEqual(['calendarId', 'events']);
    expect(Object.keys(storedFile().events).every((key) => key.startsWith(DECLARATION_B))).toBe(
      true,
    );
  });

  it('a withdrawal without calendar access waits for it', async () => {
    const android = on('android');
    await android.addEvents(plan(DECLARATION_A), OWN_CALENDAR);
    for (const fn of ['getCalendars', 'event.get', 'event.delete']) db.failing.set(fn, 'always');
    await expect(android.removeDeclarationEvents(DECLARATION_A)).resolves.toBe('left');
    expect(Object.keys(storedFile().events)).toHaveLength(4);
    db.failing.clear();
    await android.finishRemovals();
    expect(db.events.size).toBe(0);
    expect(callsOf('requestCalendarPermissions')).toEqual([]);
  });

  it('nothing left over reads no calendar', async () => {
    const android = on('android');
    await android.addEvents(plan(DECLARATION_A), OWN_CALENDAR);
    db.calls.length = 0;
    fs.writes.length = 0;
    await android.finishRemovals();
    expect(db.calls).toEqual([]);
    expect(fs.writes).toEqual([]);
    expect(db.events.size).toBe(4);
  });

  it('a file that cannot be read stops the add and is not written over', async () => {
    const android = on('android');
    await android.addEvents(plan(DECLARATION_A), OWN_CALENDAR);
    const before = fs.files.get(STORE);
    restartApp();
    fs.failRead = true;
    await expect(android.addEvents(plan(DECLARATION_A), OWN_CALENDAR)).resolves.toEqual(unread);
    await expect(android.removeDeclarationEvents(DECLARATION_A)).resolves.toBe('left');
    expect(db.events.size).toBe(4);
    expect(fs.files.get(STORE)).toBe(before);

    fs.failRead = false;
    await android.finishRemovals();
    expect(db.events.size).toBe(0);
  });

  it.each(['failWrite', 'failMove'] as const)(
    'a write that fails (%s) loses nothing, even over a restart',
    async (failure) => {
      const android = on('android');
      await android.addEvents(plan(DECLARATION_A), OWN_CALENDAR);
      fs[failure] = true;
      await expect(android.addEvents(plan(DECLARATION_B), OWN_CALENDAR)).resolves.toEqual(
        done(4, 0, 0),
      );
      restartApp();
      fs[failure] = false;
      await expect(android.addEvents(plan(DECLARATION_A), OWN_CALENDAR)).resolves.toEqual(
        done(0, 0, 4),
      );
      expect(db.events.size).toBe(8);
      await expect(android.removeDeclarationEvents(DECLARATION_A)).resolves.toBe('removed');
      expect(db.events.size).toBe(4);
    },
  );

  it.each([
    ['a file of nonsense', 'not json'],
    ['no file, as after a new install', null],
  ])('finds its own calendar and events again after %s', async (_name, content) => {
    const android = on('android');
    await android.addEvents([deadline()], OWN_CALENDAR);
    const { id } = onlyEvent();
    restartApp();
    if (content === null) fs.files.delete(STORE);
    else fs.files.set(STORE, content);
    db.calls.length = 0;
    await expect(
      android.addEvents([deadline({ closing: 'Closes at 3:00 pm Eastern.' })], OWN_CALENDAR),
    ).resolves.toEqual(done(0, 1, 0));
    expect(onlyEvent().id).toBe(id);
    expect(callsOf('createCalendar')).toEqual([]);
    expect(storedFile().events[`${DECLARATION_A}:deadline`]?.eventId).toBe(id);
  });

  it('lost ids and a calendar that cannot be listed make no second event', async () => {
    const android = on('android');
    await android.addEvents([deadline()], OWN_CALENDAR);
    restartApp();
    fs.files.set(STORE, 'not json');
    db.failing.set('calendar.listEvents', 'always');
    await expect(android.addEvents([deadline()], OWN_CALENDAR)).resolves.toEqual(unread);
    db.failing.clear();
    // The library lists the events of visible calendars only.
    const own = at([...db.calendars.values()], 1);
    own.details.isVisible = false;
    restartApp();
    fs.files.set(STORE, 'not json');
    await expect(android.addEvents([deadline()], OWN_CALENDAR)).resolves.toEqual(unread);
    expect(db.events.size).toBe(1);
  });

  it('an event written although its answer was an error is found again', async () => {
    const android = on('android');
    await android.addEvents([deadline()], OWN_CALENDAR);
    db.options.createAnswersError = true;
    const election = at(plan(DECLARATION_A), 3);
    await expect(android.addEvents([deadline(), election], OWN_CALENDAR)).resolves.toMatchObject({
      kind: 'partial',
      remaining: ['election'],
    });
    db.options.createAnswersError = false;
    await expect(android.addEvents([deadline(), election], OWN_CALENDAR)).resolves.toEqual(
      done(0, 0, 2),
    );
    expect(db.events.size).toBe(2);
  });

  it('two presses and a withdrawal at once take their turns', async () => {
    const android = on('android');
    await Promise.all([
      android.addEvents(plan(DECLARATION_A), OWN_CALENDAR),
      android.addEvents(plan(DECLARATION_A), OWN_CALENDAR),
      android.addEvents(plan(DECLARATION_B), OWN_CALENDAR),
      android.removeDeclarationEvents(DECLARATION_A),
    ]);
    expect(callsOf('createCalendar')).toHaveLength(1);
    expect(db.events.size).toBe(4);
    expect(Object.keys(storedFile().events).every((key) => key.startsWith(DECLARATION_B))).toBe(
      true,
    );
  });
});

describe('Try again on iOS', () => {
  const three = (dates: Partial<Record<DateKind, string>> = {}) =>
    plan(DECLARATION_A, dates).slice(1); // deadline, petition, election

  it.each([1, 2, 3])('adds only the rest after create %i failed', async (nth) => {
    const ios = on('ios');
    db.failing.set('calendar.createEvent', nth);
    const first = await ios.addEvents(three(), OWN_CALENDAR);
    expect(first).toEqual(
      nth === 1
        ? { kind: 'failed', code: 'calendar.create_failed' }
        : {
            kind: 'partial',
            added: nth - 1,
            updated: 0,
            unchanged: 0,
            remaining: ['deadline', 'petition', 'election'].slice(nth - 1),
            code: 'calendar.create_failed',
          },
    );
    await expect(ios.addEvents(three(), OWN_CALENDAR)).resolves.toEqual(done(4 - nth, 0, nth - 1));
    expect([...eventsByTitle().keys()].sort()).toEqual(
      ['deadline', 'election', 'petition'].map((kind) => `Fixture ${kind}`),
    );
    expect(db.events.size).toBe(3);
  });

  it('pressing again adds nothing, and a copy is made only when asked for', async () => {
    const ios = on('ios');
    await Promise.all([ios.addEvents(three(), OWN_CALENDAR), ios.addEvents(three(), OWN_CALENDAR)]);
    expect(db.events.size).toBe(3);
    await expect(ios.addEvents(three(), OWN_CALENDAR)).resolves.toEqual(done(0, 0, 3));
    await expect(ios.addEvents(three(), OWN_CALENDAR, 'all')).resolves.toEqual(done(3, 0, 0));
    expect(db.events.size).toBe(6);
  });

  it('a date changed between two attempts is told of before it is added', async () => {
    const ios = on('ios');
    db.failing.set('calendar.createEvent', 2);
    await ios.addEvents(three(), OWN_CALENDAR);
    const moved = three({ deadline: '2026-11-25' });
    await expect(ios.addEvents(moved, OWN_CALENDAR)).resolves.toEqual({
      kind: 'changed',
      added: 2,
      unchanged: 0,
      changed: ['deadline'],
    });
    expect(db.events.size).toBe(3);
    await expect(ios.addEvents(moved, OWN_CALENDAR, 'changed')).resolves.toEqual(done(1, 0, 2));
    expect(db.events.size).toBe(4);
    await expect(ios.addEvents(moved, OWN_CALENDAR)).resolves.toEqual(done(0, 0, 3));
  });

  it('another closing hour is a change too, and another run is not', async () => {
    const ios = on('ios');
    await ios.addEvents([deadline()], OWN_CALENDAR);
    await expect(
      ios.addEvents([deadline({ closing: 'Closes at 3:00 pm Eastern.' })], OWN_CALENDAR),
    ).resolves.toMatchObject({ kind: 'changed', changed: ['deadline'] });
    await expect(
      ios.addEvents([{ ...deadline(), declarationId: DECLARATION_B }], OWN_CALENDAR),
    ).resolves.toEqual(done(1, 0, 0));
    expect(fs.writes).toEqual([]);
    expect(callsOf('requestCalendarPermissions')).toEqual([]);
    expect(callsOf('getCalendars')).toEqual([]);
  });
});
