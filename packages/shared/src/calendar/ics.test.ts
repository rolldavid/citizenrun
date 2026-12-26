import { describe, expect, it } from 'vitest';
import { englishT } from '../i18n/format/english-t.fixtures.ts';
import { eachZone } from '../testing/zones.ts';
import { buildCalendar } from './ics.ts';
import type {
  BuildCalendarInput,
  CalendarDate,
  CalendarDeclaration,
  CalendarOfficeElection,
  CalendarReport,
} from './ics.ts';

const t = englishT();
const SOURCE = 'https://example.test/fixture-calendar';
const CHANGED = '2027-01-10T15:00:00.000Z';
const ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f60';

const on = (date: string): CalendarDate => ({ date, sourceUrl: SOURCE });

function declaration(change: Partial<CalendarDeclaration> = {}): CalendarDeclaration {
  return {
    declarationId: ID,
    officeTitle: 'Fixture County Treasurer',
    officeSlug: 'fixture-county-treasurer',
    placeName: 'Fixture County',
    zone: 'America/New_York',
    opens: on('2027-02-15'),
    deadline: { ...on('2027-03-05'), closesTime: '12:00' },
    petition: on('2027-03-01'),
    election: on('2027-11-02'),
    electionExpected: false,
    reports: [],
    changedAt: CHANGED,
    ...change,
  };
}

const OFFICE_ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f70';

function followed(change: Partial<CalendarOfficeElection> = {}): CalendarOfficeElection {
  return {
    officeId: OFFICE_ID,
    officeTitle: 'Fixture School Board',
    officeSlug: 'fixture-school-board',
    placeName: 'Fixture City',
    election: on('2027-05-04'),
    changedAt: CHANGED,
    ...change,
  };
}

function report(change: Partial<CalendarReport> = {}): CalendarReport {
  return {
    ...on('2027-10-22'),
    key: 'zz_pre_general-general-2027',
    name: 'Pre-general report',
    disputed: false,
    changedAt: CHANGED,
    ...change,
  };
}

function input(
  declarations: readonly CalendarDeclaration[],
  offices: readonly CalendarOfficeElection[] = [],
): BuildCalendarInput {
  return {
    t,
    appName: 'Fixture App',
    uidHost: 'example.test',
    officePageBase: 'http://localhost:8080',
    declarations,
    offices,
  };
}

/** The body with folded lines joined back. */
function unfolded(
  declarations: readonly CalendarDeclaration[],
  offices: readonly CalendarOfficeElection[] = [],
): string {
  return buildCalendar(input(declarations, offices)).replace(/\r\n[ \t]/g, '');
}

/** The lines of the event whose UID ends with `-<kind>@example.test`. */
function eventOf(body: string, kind: string): string[] {
  const events = body.split('BEGIN:VEVENT').slice(1);
  const found = events.find((event) => event.includes(`-${kind}@example.test\r\n`));
  if (found === undefined) {
    throw new Error(`no ${kind} event`);
  }
  return found.split('\r\n');
}

const count = (body: string, text: string): number => body.split(text).length - 1;

describe('L-ics', () => {
  it('all-day dates in any zone', async () => {
    await eachZone(() => {
      const body = unfolded([declaration()]);
      expect(eventOf(body, 'deadline')).toContain('DTSTART;VALUE=DATE:20270305');
      expect(eventOf(body, 'opens')).toContain('DTSTART;VALUE=DATE:20270215');
      expect(eventOf(body, 'petition')).toContain('DTSTART;VALUE=DATE:20270301');
      expect(eventOf(body, 'election')).toContain('DTSTART;VALUE=DATE:20271102');
      expect(count(body, 'DTSTART')).toBe(4);
    });
  });

  it('no zone anywhere', async () => {
    await eachZone(() => {
      const body = unfolded([declaration()]);
      expect(body).not.toContain('VTIMEZONE');
      expect(body).not.toContain('TZID');
      expect(body).not.toMatch(/^DTEND/m);
    });
  });

  it('the four events', async () => {
    await eachZone(() => {
      expect(count(unfolded([declaration()]), 'BEGIN:VEVENT')).toBe(4);
      const noPetition = unfolded([declaration({ petition: null })]);
      expect(count(noPetition, 'BEGIN:VEVENT')).toBe(3);
      expect(noPetition).not.toContain('-petition@example.test');
      const none = unfolded([
        declaration({ opens: null, deadline: null, petition: null, election: null }),
      ]);
      expect(none).not.toContain('BEGIN:VEVENT');
      expect(none).toContain('BEGIN:VCALENDAR');
    });
  });

  it('stable ids and sequence', async () => {
    await eachZone(() => {
      const deadline = eventOf(unfolded([declaration()]), 'deadline');
      expect(deadline).toContain(`UID:${ID}-deadline@example.test`);
      // 2027-01-10T15:00:00Z is 1,799,593,200 s; minus 1,767,225,600 is 32,367,600; / 60 is 539,460.
      expect(deadline).toContain('SEQUENCE:539460');
      expect(deadline).toContain('LAST-MODIFIED:20270110T150000Z');
      expect(deadline).toContain('DTSTAMP:20270110T150000Z');

      // Every event of the declaration carries the one time, whichever date it shows.
      const later = unfolded([
        declaration({
          deadline: { ...on('2027-04-05'), closesTime: '12:00' },
          changedAt: '2027-01-11T15:00:00.000Z',
        }),
      ]);
      for (const kind of ['opens', 'deadline', 'petition', 'election']) {
        expect(eventOf(later, kind)).toContain('SEQUENCE:540900');
        expect(eventOf(later, kind)).toContain('LAST-MODIFIED:20270111T150000Z');
        expect(eventOf(later, kind)).toContain('DTSTAMP:20270111T150000Z');
      }
    });
  });

  it('a change before the epoch has sequence 0', () => {
    const early = eventOf(
      unfolded([declaration({ changedAt: '2025-12-31T23:00:00.000Z' })]),
      'deadline',
    );
    expect(early).toContain('SEQUENCE:0');
    expect(early).toContain('DTSTAMP:20251231T230000Z');
  });

  it('source and caution', async () => {
    await eachZone(() => {
      const body = unfolded([declaration()]);
      const description = eventOf(body, 'deadline').find((line) => line.startsWith('DESCRIPTION'));
      expect(description).toBe(
        `DESCRIPTION:Closes at 12:00 noon Eastern.\\n${SOURCE}\\nConfirm with your election office.`,
      );
      expect(eventOf(body, 'deadline').join('\n')).toMatch(
        /^URL[;:].*https:\/\/example\.test\/fixture-calendar$/m,
      );
      const opens = eventOf(body, 'opens').find((line) => line.startsWith('DESCRIPTION'));
      expect(opens).toBe(`DESCRIPTION:${SOURCE}\\nConfirm with your election office.`);

      const noTime = eventOf(
        unfolded([declaration({ deadline: { ...on('2027-03-05'), closesTime: null } })]),
        'deadline',
      );
      expect(noTime.find((line) => line.startsWith('DESCRIPTION'))).toBe(
        `DESCRIPTION:Closing time not known yet.\\n${SOURCE}\\nConfirm with your election office.`,
      );

      const noSource = eventOf(
        unfolded([
          declaration({
            deadline: {
              date: '2027-03-05',
              sourceUrl: null,
              closesTime: '12:00',
            },
          }),
        ]),
        'deadline',
      );
      expect(noSource.join('\n')).toMatch(
        /^URL[;:].*http:\/\/localhost:8080\/office\/fixture-county-treasurer$/m,
      );
      expect(noSource.find((line) => line.startsWith('DESCRIPTION'))).toContain(
        'http://localhost:8080/office/fixture-county-treasurer',
      );
    });
  });

  it('summaries', async () => {
    await eachZone(() => {
      const body = unfolded([declaration()]);
      expect(eventOf(body, 'deadline')).toContain(
        'SUMMARY:Filing deadline: Fixture County Treasurer\\, Fixture County',
      );
      expect(eventOf(body, 'opens')).toContain(
        'SUMMARY:Filing opens: Fixture County Treasurer\\, Fixture County',
      );
      expect(eventOf(body, 'petition')).toContain(
        'SUMMARY:Petitions due: Fixture County Treasurer\\, Fixture County',
      );
      expect(eventOf(body, 'election')).toContain(
        'SUMMARY:Election day: Fixture County Treasurer\\, Fixture County',
      );
    });
  });

  it('feed name and refresh', async () => {
    await eachZone(() => {
      const raw = buildCalendar(input([declaration()]));
      const lines = raw.replace(/\r\n[ \t]/g, '').split('\r\n');
      expect(lines).toContain('X-WR-CALNAME:Fixture App dates');
      expect(lines).toContain('REFRESH-INTERVAL;VALUE=DURATION:PT12H');
      expect(lines).toContain('X-PUBLISHED-TTL:PT12H');
      expect(raw.replace(/\r\n/g, '')).not.toContain('\n');
      expect(raw.endsWith('\r\n') || raw.endsWith('END:VCALENDAR')).toBe(true);
    });
  });

  it('the same input gives the same bytes', async () => {
    const bodies: string[] = [];
    await eachZone(() => {
      bodies.push(buildCalendar(input([declaration()])), buildCalendar(input([declaration()])));
    });
    expect(new Set(bodies).size).toBe(1);
  });

  it('nothing private in the feed', async () => {
    await eachZone(() => {
      const carrying = {
        ...declaration(),
        ballotLine: 'party:zzmarker',
        planState: {
          steps: { check_eligibility: { done: true, done_at: null } },
          note: 'zzmarker',
        },
      };
      const body = buildCalendar(input([carrying]));
      expect(body).not.toContain('zzmarker');
    });
  });

  it('special characters', () => {
    const body = unfolded([declaration({ officeTitle: 'Fixture Water & Sewer, District 2' })]);
    expect(body).toContain('Fixture Water & Sewer\\, District 2');
    expect(body).not.toContain('&amp;');
  });

  it('two declarations', async () => {
    await eachZone(() => {
      const second = declaration({
        declarationId: '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f61',
        officeTitle: 'Fixture School Board',
      });
      const body = unfolded([declaration(), second]);
      const uids = body.split('\r\n').filter((line) => line.startsWith('UID:'));
      expect(uids).toEqual([
        `UID:${ID}-opens@example.test`,
        `UID:${ID}-deadline@example.test`,
        `UID:${ID}-petition@example.test`,
        `UID:${ID}-election@example.test`,
        'UID:0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f61-opens@example.test',
        'UID:0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f61-deadline@example.test',
        'UID:0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f61-petition@example.test',
        'UID:0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f61-election@example.test',
      ]);
    });
  });

  it('a followed office gives its election day, and names neither the follow nor the reader', async () => {
    await eachZone(() => {
      const body = unfolded([], [followed()]);
      expect(count(body, 'BEGIN:VEVENT')).toBe(1);
      const event = eventOf(body, 'election');
      expect(event).toContain(`UID:${OFFICE_ID}-election@example.test`);
      expect(event).toContain('DTSTART;VALUE=DATE:20270504');
      expect(event).toContain('SUMMARY:Election day: Fixture School Board\\, Fixture City');
      expect(event).toContain(
        `DESCRIPTION:${SOURCE}\\nElection days can change. Check the source before you plan on it.`,
      );
      expect(event.some((line) => line.startsWith('URL') && line.endsWith(SOURCE))).toBe(true);
      expect(body.toLowerCase()).not.toContain('follow');
    });
    const noSource = unfolded(
      [],
      [followed({ election: { date: '2027-05-04', sourceUrl: null } })],
    );
    expect(noSource).toContain('http://localhost:8080/office/fixture-school-board');
  });

  it('a moved election day of a followed office keeps its id and raises its sequence', () => {
    const before = eventOf(unfolded([], [followed()]), 'election');
    const after = eventOf(
      unfolded(
        [],
        [followed({ election: on('2027-06-08'), changedAt: '2027-01-11T15:00:00.000Z' })],
      ),
      'election',
    );
    const line = (lines: string[], name: string) => lines.find((l) => l.startsWith(name));
    expect(line(after, 'UID:')).toBe(line(before, 'UID:'));
    expect(after).toContain('DTSTART;VALUE=DATE:20270608');
    expect(Number(line(after, 'SEQUENCE:')?.slice(9))).toBeGreaterThan(
      Number(line(before, 'SEQUENCE:')?.slice(9)),
    );
  });

  it('the reports of a declaration, each with an id that does not hold its due date', () => {
    const key = 'zz_pre_general-general-2027';
    const body = unfolded([declaration({ reports: [report(), report({ key: 'zz_q3-2027' })] })]);
    expect(count(body, 'BEGIN:VEVENT')).toBe(6);
    const event = eventOf(body, `report-${key}`);
    expect(event).toContain(`UID:${ID}-report-${key}@example.test`);
    expect(event).toContain('DTSTART;VALUE=DATE:20271022');
    expect(event).toContain(
      'SUMMARY:Pre-general report due: Fixture County Treasurer\\, Fixture County',
    );
    expect(event.find((line) => line.startsWith('DESCRIPTION'))).toBe(
      `DESCRIPTION:${SOURCE}\\n${t('common:confirmBeforeFiling')}`,
    );
    const moved = eventOf(
      unfolded([
        declaration({
          reports: [report({ ...on('2027-10-25'), changedAt: '2027-02-01T00:00:00.000Z' })],
        }),
      ]),
      `report-${key}`,
    );
    const sequence = (lines: string[]) =>
      Number(lines.find((line) => line.startsWith('SEQUENCE:'))?.slice(9));
    expect(moved).toContain('DTSTART;VALUE=DATE:20271025');
    expect(sequence(moved)).toBeGreaterThan(sequence(event));
    // A disputed due date says so.
    const disputed = unfolded([declaration({ reports: [report({ disputed: true })] })]);
    expect(eventOf(disputed, `report-${key}`).join('')).toContain(
      "The agency's own calendar gives another day. Check with the agency.",
    );
  });

  it('an expected election day of a declaration says it is not confirmed', () => {
    const said = 'This day is expected. It is not confirmed yet.';
    expect(unfolded([declaration()])).not.toContain(said);
    const body = unfolded([declaration({ electionExpected: true })]);
    expect(count(body, said)).toBe(1);
    expect(eventOf(body, 'election').join('')).toContain(said);
  });

  it('a bad date throws', () => {
    expect(() =>
      buildCalendar(
        input([declaration({ deadline: { ...on('2027-02-30'), closesTime: '12:00' } })]),
      ),
    ).toThrow(RangeError);
    expect(() => buildCalendar(input([declaration({ opens: on('2027-3-05') })]))).toThrow(
      RangeError,
    );
    expect(() => buildCalendar(input([declaration({ changedAt: 'soon' })]))).toThrow(RangeError);
  });
});
