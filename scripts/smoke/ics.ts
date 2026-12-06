// Reads a calendar file the way the checks need it (L-ics, D-252): all-day events, their UIDs and
// whether any zone appears. Failure strings name a kind and a rule, never a UID, a host or a line.

export type IcsEvent = {
  uid: string | null;
  dtstart: string | null;
  dtstartHasTzid: boolean;
  summary: string | null;
};
export type IcsCalendar = { events: IcsEvent[]; hasVtimezone: boolean; hasTzid: boolean };
export type EventKind = 'opens' | 'deadline' | 'petition' | 'election';
export type ExpectedEvent = { kind: EventKind; date: string };

const EVENT_KINDS: readonly EventKind[] = ['opens', 'deadline', 'petition', 'election'];
const ALL_DAY = /^(\d{4})(\d{2})(\d{2})$/;

/** RFC 5545 3.1: a line break followed by one space or tab continues the line before it. */
export function unfoldIcs(text: string): string[] {
  const lines: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const previous = lines.at(-1);
    if ((raw.startsWith(' ') || raw.startsWith('\t')) && previous !== undefined) {
      lines[lines.length - 1] = previous + raw.slice(1);
    } else {
      lines.push(raw);
    }
  }
  while (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines;
}

function splitProperty(line: string): { name: string; params: string[]; value: string } {
  const colon = line.indexOf(':');
  const head = colon < 0 ? line : line.slice(0, colon);
  const value = colon < 0 ? '' : line.slice(colon + 1);
  const [name = '', ...params] = head.split(';');
  return { name: name.toUpperCase(), params: params.map((param) => param.toUpperCase()), value };
}

/** The VEVENT blocks; `DTSTART;VALUE=DATE:<yyyymmdd>` reads as 'YYYY-MM-DD', any other form as null. */
export function parseIcs(text: string): IcsCalendar {
  const calendar: IcsCalendar = { events: [], hasVtimezone: false, hasTzid: false };
  let current: IcsEvent | null = null;
  for (const line of unfoldIcs(text)) {
    const { name, params, value } = splitProperty(line);
    if (params.some((param) => param.startsWith('TZID='))) {
      calendar.hasTzid = true;
    }
    if (name === 'BEGIN' && value.toUpperCase() === 'VTIMEZONE') {
      calendar.hasVtimezone = true;
    }
    if (name === 'BEGIN' && value.toUpperCase() === 'VEVENT') {
      current = { uid: null, dtstart: null, dtstartHasTzid: false, summary: null };
      continue;
    }
    if (name === 'END' && value.toUpperCase() === 'VEVENT') {
      if (current !== null) {
        calendar.events.push(current);
      }
      current = null;
      continue;
    }
    if (current === null) {
      continue;
    }
    if (name === 'UID') {
      current.uid = value;
    } else if (name === 'SUMMARY') {
      current.summary = value;
    } else if (name === 'DTSTART') {
      current.dtstartHasTzid = params.some((param) => param.startsWith('TZID='));
      const match = ALL_DAY.exec(value);
      current.dtstart =
        params.includes('VALUE=DATE') && match !== null
          ? `${match[1] ?? ''}-${match[2] ?? ''}-${match[3] ?? ''}`
          : null;
    }
  }
  return calendar;
}

/** One expected event per known date, in the order opens, deadline, petition, election (D-252). */
export function expectedEvents(dates: {
  opensOn: string | null;
  closesOn: string | null;
  petitionDue: string | null;
  electionDate: string | null;
}): ExpectedEvent[] {
  const byKind: Record<EventKind, string | null> = {
    opens: dates.opensOn,
    deadline: dates.closesOn,
    petition: dates.petitionDue,
    election: dates.electionDate,
  };
  const events: ExpectedEvent[] = [];
  for (const kind of EVENT_KINDS) {
    const date = byKind[kind];
    if (date !== null) {
      events.push({ kind, date });
    }
  }
  return events;
}

function isKind(value: string): value is EventKind {
  return (EVENT_KINDS as readonly string[]).includes(value);
}

/** The failures of the declaration's events against the expected ones; [] when every rule holds. */
export function compareEvents(
  calendar: IcsCalendar,
  declarationId: string,
  host: string,
  expected: readonly ExpectedEvent[],
): string[] {
  const failures: string[] = [];
  if (calendar.hasVtimezone) {
    failures.push('the calendar has a VTIMEZONE');
  }
  if (calendar.hasTzid) {
    failures.push('the calendar has a TZID');
  }
  const prefix = `${declarationId}-`;
  const found = new Map<EventKind, IcsEvent[]>();
  for (const event of calendar.events) {
    if (event.uid === null || !event.uid.startsWith(prefix)) {
      continue;
    }
    const rest = event.uid.slice(prefix.length);
    const at = rest.indexOf('@');
    const kind = at < 0 ? rest : rest.slice(0, at);
    if (!isKind(kind)) {
      failures.push('an event of an unknown kind');
      continue;
    }
    if (at < 0 || rest.slice(at + 1) !== host) {
      failures.push(`uid host differs for ${kind}`);
    }
    found.set(kind, [...(found.get(kind) ?? []), event]);
  }
  const wanted = new Map(expected.map((event) => [event.kind, event.date]));
  for (const kind of found.keys()) {
    if (!wanted.has(kind)) {
      failures.push(`unexpected event for ${kind}`);
    }
  }
  for (const [kind, date] of wanted) {
    const events = found.get(kind) ?? [];
    if (events.length === 0) {
      failures.push(`missing event for ${kind}`);
      continue;
    }
    if (events.length > 1) {
      failures.push(`more than one event for ${kind}`);
    }
    for (const event of events) {
      if (event.dtstart === null || event.dtstartHasTzid) {
        failures.push(`dtstart is not an all-day date for ${kind}`);
      } else if (event.dtstart !== date) {
        failures.push(`dtstart differs for ${kind}`);
      }
    }
  }
  return failures;
}
