import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import { eachZone } from '@citizenrun/shared/testing';

import { fixed } from '@/ui/tokens';

import type * as NativeIndex from './index.native';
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
  const options = { missingEventAs: 'reject' as 'reject' | 'null' };
  let nextId = 1;

  /** Records the call and throws when the test scripted this call (the nth, or every one) to fail. */
  function record(fn: string, args: unknown[]): void {
    calls.push({ fn, args });
    const n = (counts.get(fn) ?? 0) + 1;
    counts.set(fn, n);
    const failure = failing.get(fn);
    if (failure === 'always' || failure === n) {
      throw new Error(`fixture ${fn} failure`);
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
    createEvent(details: Record<string, unknown>): Promise<FakeEvent> {
      return attempt('calendar.createEvent', [this.id, details], () => {
        const id = `event-${String(nextId++)}`;
        events.set(id, { id, calendarId: this.id, details });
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
          throw new Error('fixture missing event');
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
    nextId = 1;
    // A calendar of the user's own account, which the app never writes into.
    calendars.set('account-calendar', { id: 'account-calendar', details: {} });
  }

  return { calls, failing, calendars, events, permission, options, module, reset };
});

const fs = vi.hoisted(() => ({
  files: new Map<string, string>(),
  writes: [] as { name: string; content: string }[],
  failWrite: false,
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
    private readonly name: string;
    constructor(_directory: unknown, name: string) {
      this.name = name;
    }
    get exists(): boolean {
      return fs.files.has(this.name);
    }
    text(): Promise<string> {
      const content = fs.files.get(this.name);
      return content === undefined
        ? Promise.reject(new Error('fixture missing file'))
        : Promise.resolve(content);
    }
    write(content: string): Promise<void> {
      fs.writes.push({ name: this.name, content });
      if (fs.failWrite) return Promise.reject(new Error('fixture write failure'));
      fs.files.set(this.name, content);
      return Promise.resolve();
    }
  }
  return { File, Paths: { document: { uri: 'fixture-document-directory' } } };
});

/** `updatesSupported` is read at load, so each platform has its own copy of the file. */
async function load(os: 'ios' | 'android'): Promise<CalendarModule> {
  rn.Platform.OS = os;
  vi.resetModules();
  return (await vi.importActual<typeof NativeIndex>('./index.native')).calendar;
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
  db.reset();
  db.permission.current = answer('granted');
  db.permission.request = answer('granted');
  fs.files.clear();
  fs.writes.length = 0;
  fs.failWrite = false;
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
    expect(outcome).toEqual({ kind: 'failed', code: 'calendar.create_failed' });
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
      kind: 'failed',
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
    fs.failWrite = true;
    await expect(on('android').addEvents(plan(DECLARATION_A), OWN_CALENDAR)).resolves.toEqual({
      kind: 'failed',
      code: 'calendar.write_failed',
    });
    expect(db.events.size).toBe(4);
  });

  it('an unreadable store reads as empty', async () => {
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

    await expect(android.removeDeclarationEvents(DECLARATION_A)).resolves.toBeUndefined();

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

    await expect(android.removeDeclarationEvents(DECLARATION_A)).resolves.toBeUndefined();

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
    await expect(android.removeDeclarationEvents(DECLARATION_A)).resolves.toBeUndefined();
  });

  it('iOS withdrawal does nothing', async () => {
    await expect(on('ios').removeDeclarationEvents(DECLARATION_A)).resolves.toBeUndefined();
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
