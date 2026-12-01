import { describe, expect, it } from 'vitest';
import { englishT } from '../i18n/format/english-t.fixtures.ts';
import { eachZone } from '../testing/zones.ts';
import { buildCalendar } from './ics.ts';
import type { BuildCalendarInput, CalendarDate, CalendarDeclaration } from './ics.ts';

const t = englishT();
const SOURCE = 'https://example.test/fixture-calendar';
const CHECKED = '2027-01-10T15:00:00.000Z';
const ID = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f60';

const on = (date: string): CalendarDate => ({ date, sourceUrl: SOURCE, checkedAt: CHECKED });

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
    ...change,
  };
}

function input(declarations: readonly CalendarDeclaration[]): BuildCalendarInput {
  return {
    t,
    appName: 'Fixture App',
    uidHost: 'example.test',
    officePageBase: 'http://localhost:8080',
    declarations,
  };
}

/** The body with folded lines joined back. */
function unfolded(declarations: readonly CalendarDeclaration[]): string {
  return buildCalendar(input(declarations)).replace(/\r\n[ \t]/g, '');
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

      const later = eventOf(
        unfolded([
          declaration({
            deadline: {
              date: '2027-03-05',
              sourceUrl: SOURCE,
              checkedAt: '2027-01-11T15:00:00.000Z',
              closesTime: '12:00',
            },
          }),
        ]),
        'deadline',
      );
      expect(later).toContain('SEQUENCE:540900');
      expect(later).toContain('LAST-MODIFIED:20270111T150000Z');

      const unchecked = eventOf(
        unfolded([
          declaration({
            deadline: {
              date: '2027-03-05',
              sourceUrl: SOURCE,
              checkedAt: null,
              closesTime: '12:00',
            },
          }),
        ]),
        'deadline',
      );
      expect(unchecked.some((line) => line.startsWith('LAST-MODIFIED'))).toBe(false);
      expect(unchecked).toContain('SEQUENCE:0');
      expect(unchecked).toContain('DTSTAMP:20260101T000000Z');
    });
  });

  it('a date checked before the epoch has sequence 0', () => {
    const early = eventOf(
      unfolded([
        declaration({
          deadline: {
            date: '2027-03-05',
            sourceUrl: SOURCE,
            checkedAt: '2025-12-31T23:00:00.000Z',
            closesTime: '12:00',
          },
        }),
      ]),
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
              checkedAt: CHECKED,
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
      expect(lines).toContain('X-WR-CALNAME:Fixture App filing dates');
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

  it('a bad date throws', () => {
    expect(() =>
      buildCalendar(
        input([declaration({ deadline: { ...on('2027-02-30'), closesTime: '12:00' } })]),
      ),
    ).toThrow(RangeError);
    expect(() => buildCalendar(input([declaration({ opens: on('2027-3-05') })]))).toThrow(
      RangeError,
    );
  });
});
