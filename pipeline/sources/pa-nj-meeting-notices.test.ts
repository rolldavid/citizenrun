import { describe, expect, it } from 'vitest';
import {
  COLUMN_UNCOVERED_MEETING_STATES,
  PA_NJ_MEETING_NOTICES_KEY,
  SOURCE_IDS,
  buildPaNjRegularMeetingsColumnQueries,
  extractRegularMeetingScheduleNotice,
} from './pa-nj-meeting-notices.ts';

describe('PA/NJ yearly regular-meetings notices (DN-86)', () => {
  it('builds December-January Column queries for Pennsylvania and New Jersey and notes MI/IN lack coverage', () => {
    expect(SOURCE_IDS).toEqual(['pa-nj-meeting-notices']);
    expect(PA_NJ_MEETING_NOTICES_KEY).toBe('pa-nj-meeting-notices');
    expect(COLUMN_UNCOVERED_MEETING_STATES).toEqual(['MI', 'IN']);

    const queries = buildPaNjRegularMeetingsColumnQueries(2027);
    expect(queries).toHaveLength(2);
    expect(queries.map((q) => q.stateCode)).toEqual(['PA', 'NJ']);
    expect(queries.every((q) => q.words === 'regular meetings')).toBe(true);
    expect(queries.every((q) => q.targetYear === 2027)).toBe(true);
    expect(queries.every((q) => q.windowMonths.join(',') === '12,01')).toBe(true);
    expect(
      queries.some((q) => q.stateCode === ('MI' as never) || q.stateCode === ('IN' as never)),
    ).toBe(false);
  });

  it('extracts multi-week, single-week, and weekly regular meeting schedules with weekday, hour, body name, and year', () => {
    const paNotice = extractRegularMeetingScheduleNotice({
      state: 'PA',
      publishedDate: '2026-12-18',
      sourceUrl: 'https://column.example.test/pa/donegal-2027',
      text: 'PUBLIC NOTICE: The Board of Supervisors of Donegal Township will hold its 2027 regular meetings on the first and third Tuesday of each month at 7:00 p.m. at the Township Building. Contact office@example.test or 000-555-0199.',
    });
    expect(paNotice).toMatchObject({
      kind: 'ok',
      state: 'PA',
      bodyName: 'Board of Supervisors of Donegal Township',
      year: 2027,
      weekday: 'Tuesday',
      weeks: '1+3',
      hour: '19:00',
    });
    if (paNotice.kind === 'ok') {
      expect(paNotice.excerpt).not.toContain('office@example.test');
      expect(paNotice.excerpt).not.toContain('000-555-0199');
    }

    const njNotice = extractRegularMeetingScheduleNotice({
      state: 'NJ',
      publishedDate: '2026-12-22',
      text: 'ANNUAL NOTICE: Maplewood Borough Council hereby announces regular meetings on the 2nd & 4th Thursday of every month at 6:30 PM.',
    });
    expect(njNotice).toMatchObject({
      kind: 'ok',
      state: 'NJ',
      bodyName: 'Maplewood Borough Council',
      year: 2027,
      weekday: 'Thursday',
      weeks: '2+4',
      hour: '18:30',
    });

    const singleWeek = extractRegularMeetingScheduleNotice({
      state: 'PA',
      publishedDate: '2027-01-18',
      text: 'Pine Valley School District Board of School Directors will meet for calendar year 2027 on the 3rd Wednesday at 18:00.',
    });
    expect(singleWeek).toMatchObject({
      kind: 'ok',
      weekday: 'Wednesday',
      weeks: '3',
      hour: '18:00',
      year: 2027,
    });

    const weekly = extractRegularMeetingScheduleNotice({
      state: 'NJ',
      publishedDate: '2027-01-19',
      text: 'The Township Committee shall hold regular meetings every Monday at 7 oclock p.m. during 2027.',
    });
    expect(weekly).toMatchObject({
      kind: 'ok',
      weekday: 'Monday',
      weeks: 'every',
      hour: '19:00',
      year: 2027,
    });
  });

  it('rejects TBD, as-needed, on-call, and no-regular-meetings notices', () => {
    const cases = [
      'The Board of Supervisors will hold regular meetings as needed in 2027.',
      '2027 regular meeting dates are TBD and will be posted later.',
      'The Authority will not hold regular meetings during calendar year 2027; meetings are at the call of the chair.',
      'Notice: No regular meetings are scheduled for 2027.',
    ];

    for (const text of cases) {
      expect(
        extractRegularMeetingScheduleNotice({
          state: 'PA',
          publishedDate: '2026-12-20',
          text,
        }),
      ).toMatchObject({
        kind: 'rejected',
        reason: 'no_fixed_schedule',
      });
    }

    expect(
      extractRegularMeetingScheduleNotice({
        state: 'NJ',
        publishedDate: '2026-12-20',
        text: 'Public notice of upcoming annual reorganization agenda packet.',
      }),
    ).toMatchObject({
      kind: 'rejected',
      reason: 'unparseable_schedule',
    });
  });
});
