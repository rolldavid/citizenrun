import { describe, expect, it } from 'vitest';
import { compareEvents, expectedEvents, parseIcs, unfoldIcs } from './ics.ts';

const DECLARATION = '00000000-0000-7000-8000-0000000000d1';
const HOST = 'localhost';

function calendar(events: readonly string[][], extra: readonly string[] = []): string {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    ...extra,
    ...events.flatMap((lines) => ['BEGIN:VEVENT', ...lines, 'END:VEVENT']),
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}

function event(kind: string, date: string, host = HOST): string[] {
  return [`UID:${DECLARATION}-${kind}@${host}`, `DTSTART;VALUE=DATE:${date}`, `SUMMARY:${kind}`];
}

const TWO_DATES = expectedEvents({
  opensOn: null,
  closesOn: '2027-03-05',
  petitionDue: null,
  electionDate: '2027-11-02',
});

describe('ics', () => {
  it('folded lines are joined', () => {
    const text = 'BEGIN:VEVENT\r\nDESCRIPTION:one \r\n two \r\n\tthree\r\nEND:VEVENT\r\n';
    expect(unfoldIcs(text)).toEqual(['BEGIN:VEVENT', 'DESCRIPTION:one two three', 'END:VEVENT']);
  });

  it('reads all-day dates', () => {
    const parsed = parseIcs(
      calendar([event('deadline', '20270305'), event('election', '20271102')]),
    );
    expect(parsed.events.map((e) => e.dtstart)).toEqual(['2027-03-05', '2027-11-02']);
    expect(parsed.events.every((e) => !e.dtstartHasTzid)).toBe(true);
    expect(parsed.hasTzid).toBe(false);
    expect(parsed.hasVtimezone).toBe(false);
  });

  it('finds a zone', () => {
    const withZone = parseIcs(
      calendar(
        [event('deadline', '20270305'), event('election', '20271102')],
        ['BEGIN:VTIMEZONE', 'TZID:America/New_York', 'END:VTIMEZONE'],
      ),
    );
    expect(withZone.hasVtimezone).toBe(true);
    expect(compareEvents(withZone, DECLARATION, HOST, TWO_DATES)).toContain(
      'the calendar has a VTIMEZONE',
    );
    const withTzid = parseIcs(
      calendar([
        [`UID:${DECLARATION}-deadline@${HOST}`, 'DTSTART;TZID=America/New_York:20270305T000000'],
        event('election', '20271102'),
      ]),
    );
    expect(withTzid.hasTzid).toBe(true);
    const failures = compareEvents(withTzid, DECLARATION, HOST, TWO_DATES);
    expect(failures).toContain('the calendar has a TZID');
    expect(failures).toContain('dtstart is not an all-day date for deadline');
  });

  it('one event per known date', () => {
    expect(TWO_DATES).toEqual([
      { kind: 'deadline', date: '2027-03-05' },
      { kind: 'election', date: '2027-11-02' },
    ]);
    const good = calendar([event('deadline', '20270305'), event('election', '20271102')]);
    expect(compareEvents(parseIcs(good), DECLARATION, HOST, TWO_DATES)).toEqual([]);

    const missing = calendar([event('deadline', '20270305')]);
    expect(compareEvents(parseIcs(missing), DECLARATION, HOST, TWO_DATES)).toEqual([
      'missing event for election',
    ]);
    const duplicate = calendar([
      event('deadline', '20270305'),
      event('deadline', '20270305'),
      event('election', '20271102'),
    ]);
    expect(compareEvents(parseIcs(duplicate), DECLARATION, HOST, TWO_DATES)).toEqual([
      'more than one event for deadline',
    ]);
    const wrongDate = calendar([event('deadline', '20270306'), event('election', '20271102')]);
    expect(compareEvents(parseIcs(wrongDate), DECLARATION, HOST, TWO_DATES)).toEqual([
      'dtstart differs for deadline',
    ]);
    const otherHost = calendar([
      event('deadline', '20270305', 'example.test'),
      event('election', '20271102'),
    ]);
    const failures = compareEvents(parseIcs(otherHost), DECLARATION, HOST, TWO_DATES);
    expect(failures).toEqual(['uid host differs for deadline']);
    expect(failures.join(' ')).not.toContain('@');
    const extra = calendar([
      event('opens', '20270101'),
      event('deadline', '20270305'),
      event('election', '20271102'),
    ]);
    expect(compareEvents(parseIcs(extra), DECLARATION, HOST, TWO_DATES)).toEqual([
      'unexpected event for opens',
    ]);
  });

  it('leaves out the events of other declarations', () => {
    const other = '00000000-0000-7000-8000-0000000000d2';
    const text = calendar([
      event('deadline', '20270305'),
      event('election', '20271102'),
      [`UID:${other}-deadline@${HOST}`, 'DTSTART;VALUE=DATE:20270101'],
    ]);
    expect(compareEvents(parseIcs(text), DECLARATION, HOST, TWO_DATES)).toEqual([]);
  });
});
