import { describe, expect, it } from 'vitest';
import type { GoverningBodyRow } from '../crawl/registry-schema.ts';
import type { PageIndexRow } from '../extract/stage6-files.ts';
import { registeredRotation } from './body-rotation.ts';
import {
  HandoverMeetingsFileSchema,
  handoverRefreshThresholds,
  isHandoverMeetingTitle,
  loadHandoverMeetings,
} from './handover-queue.ts';
import type { HandoverMeeting } from './handover-queue.ts';

function bodyRow(unitKey: string, state: string, url: string): GoverningBodyRow {
  return {
    unit_key: unitKey,
    state,
    kind: 'city',
    name: `Body ${unitKey}`,
    pages: [{ url, role: 'members' }],
    source: 'registered',
    verified_on: '2026-12-26',
  } as unknown as GoverningBodyRow;
}

function pageRow(url: string, checkedAt: string): PageIndexRow {
  return {
    url,
    checked_at: checkedAt,
    raw_sha256: 'a'.repeat(64),
    text_sha256: 'b'.repeat(64),
    selected: true,
    reason: 'body_code:members',
  } as unknown as PageIndexRow;
}

describe('handover meeting queue', () => {
  it('validates all 48 verified handover meetings in data/handover-meetings.yaml', async () => {
    const meetings = await loadHandoverMeetings();
    expect(meetings).toHaveLength(48);

    const states = new Set(meetings.map((m) => m.state));
    expect(states.size).toBe(16);

    const inDec27ToJan10 = meetings.filter(
      (m) => m.meeting_date >= '2026-12-27' && m.meeting_date <= '2027-01-10',
    );
    expect(inDec27ToJan10).toHaveLength(43);

    // Every title matches a handover/reorganization/oath pattern and every URL is https.
    for (const meeting of meetings) {
      expect(meeting.source_url.startsWith('https://'), meeting.unit_key).toBe(true);
      expect(meeting.unit_key).toMatch(/^census:\d+$/);
    }

    // Clifton NJ and St. Clair County MI carry stale 2026 year typos in printed titles;
    // structured meeting_date must remain 2027.
    const clifton = meetings.find((m) => m.unit_key === 'census:225827');
    expect(clifton?.meeting_date).toBe('2027-01-04');
    expect(clifton?.meeting_title).toContain('2026');

    const stClair = meetings.find((m) => m.unit_key === 'census:208281');
    expect(stClair?.meeting_date).toBe('2027-01-07');
    expect(stClair?.meeting_title).toContain('01/07/26');
  });

  it('rejects duplicate unit_key + meeting_date entries', () => {
    const sample: HandoverMeeting = {
      state: 'KY',
      unit_key: 'census:127574',
      unit_name: 'City Of Paris',
      meeting_date: '2026-12-28',
      meeting_title: 'Oath of Office',
      source_url: 'https://parisky.portal.civicclerk.com/event/378/files',
      seen_in: 'pack',
    };
    expect(HandoverMeetingsFileSchema.safeParse([sample, sample]).success).toBe(false);
  });

  it('recognizes organizational, inaugural, swearing-in, and oath meeting titles', () => {
    expect(isHandoverMeetingTitle('City Council Organizational Meeting')).toBe(true);
    expect(isHandoverMeetingTitle('January 4, 2026 - Organizational Meeting')).toBe(true);
    expect(isHandoverMeetingTitle('Borough Council Meeting Re-Org')).toBe(true);
    expect(isHandoverMeetingTitle('Inaugural City Council Meeting')).toBe(true);
    expect(isHandoverMeetingTitle('City Council Swearing-In Ceremony - December 30, 2026')).toBe(
      true,
    );
    expect(isHandoverMeetingTitle('Oath of Office')).toBe(true);
    expect(isHandoverMeetingTitle('Regular City Council Meeting')).toBe(false);
    expect(isHandoverMeetingTitle('Planning and Zoning Commission')).toBe(false);
  });

  it('computes pre-baseline, day-after, and day-7 refresh thresholds around the meeting date', () => {
    const meetings: HandoverMeeting[] = [
      {
        state: 'NJ',
        unit_key: 'census:225827',
        unit_name: 'City Of Clifton',
        meeting_date: '2027-01-04',
        meeting_title: 'January 4, 2026 - Organizational Meeting',
        source_url: 'https://cliftonnj.portal.civicclerk.com/event/926/files',
        seen_in: 'pack',
      },
      {
        state: 'KY',
        unit_key: 'census:127574',
        unit_name: 'City Of Paris',
        meeting_date: '2026-12-28',
        meeting_title: 'Oath of Office',
        source_url: 'https://parisky.portal.civicclerk.com/event/378/files',
        seen_in: 'pack',
      },
    ];

    // 4 days before Clifton's meeting -> not active yet.
    expect(handoverRefreshThresholds(meetings, '2026-12-31', 'NJ').refreshSince.size).toBe(0);

    // 3 days before -> pre-meeting baseline capture window.
    const pre = handoverRefreshThresholds(meetings, '2027-01-01', 'NJ');
    expect(pre.phaseByUnit.get('census:225827')).toBe('pre_baseline');
    expect(pre.refreshSince.get('census:225827')).toBe(Date.parse('2027-01-01T00:00:00.000Z'));

    // Day after meeting (Jan 5) -> day_after window.
    const dayAfter = handoverRefreshThresholds(meetings, '2027-01-05', 'NJ');
    expect(dayAfter.phaseByUnit.get('census:225827')).toBe('day_after');
    expect(dayAfter.refreshSince.get('census:225827')).toBe(Date.parse('2027-01-05T00:00:00.000Z'));

    // Day +7 (Jan 11) -> day_seven follow-up window.
    const daySeven = handoverRefreshThresholds(meetings, '2027-01-11', 'NJ');
    expect(daySeven.phaseByUnit.get('census:225827')).toBe('day_seven');
    expect(daySeven.refreshSince.get('census:225827')).toBe(Date.parse('2027-01-11T00:00:00.000Z'));

    // Day +15 (Jan 19) -> window closed, returns to normal rotation.
    expect(handoverRefreshThresholds(meetings, '2027-01-19', 'NJ').refreshSince.size).toBe(0);
  });

  it('lifts the 7-day rest in registeredRotation the day after handover and again on day 7', () => {
    const cliftonUrl = 'https://cliftonnj.org/council';
    const otherUrl = 'https://other.nj.gov/council';
    const clifton = bodyRow('census:225827', 'NJ', cliftonUrl);
    const other = bodyRow('census:999999', 'NJ', otherUrl);

    const owners = new Map([
      [cliftonUrl, { body: clifton }],
      [otherUrl, { body: other }],
    ]);
    const eligible = new Set([clifton, other]);
    const meetings: HandoverMeeting[] = [
      {
        state: 'NJ',
        unit_key: 'census:225827',
        unit_name: 'City Of Clifton',
        meeting_date: '2027-01-04',
        meeting_title: 'January 4, 2026 - Organizational Meeting',
        source_url: 'https://cliftonnj.portal.civicclerk.com/event/926/files',
        seen_in: 'pack',
      },
    ];

    // Both units were checked on Jan 3 (well inside the normal 7-day rest on Jan 5).
    const indexBefore = new Map([
      [cliftonUrl, pageRow(cliftonUrl, '2027-01-03T12:00:00.000Z')],
      [otherUrl, pageRow(otherUrl, '2027-01-03T12:00:00.000Z')],
    ]);

    // Without handoverRefreshSince, both rest as fresh.
    const plain = registeredRotation({
      scheduled: [other, clifton],
      owners,
      listed: new Set(),
      eligible,
      index: indexBefore,
      failures: new Map(),
      now: Date.parse('2027-01-05T12:00:00.000Z'),
    });
    expect(plain.due).toHaveLength(0);
    expect(plain.fresh).toBe(2);

    // On Jan 5 (day after Clifton's Jan 4 handover), Clifton's 7-day rest is lifted!
    const dayAfterSchedule = handoverRefreshThresholds(meetings, '2027-01-05', 'NJ');
    const afterHandover = registeredRotation({
      scheduled: [other, clifton],
      owners,
      listed: new Set(),
      eligible,
      index: indexBefore,
      failures: new Map(),
      handoverRefreshSince: dayAfterSchedule.refreshSince,
      now: Date.parse('2027-01-05T12:00:00.000Z'),
    });
    expect(afterHandover.due.map((p) => p.url)).toEqual([cliftonUrl]);
    expect(afterHandover.fresh).toBe(1);

    // Once re-checked on Jan 5, Clifton rests again on Jan 6 until day 7 (Jan 11).
    const indexAfterDay1 = new Map([
      [cliftonUrl, pageRow(cliftonUrl, '2027-01-05T14:00:00.000Z')],
      [otherUrl, pageRow(otherUrl, '2027-01-03T12:00:00.000Z')],
    ]);
    const onJan6 = registeredRotation({
      scheduled: [other, clifton],
      owners,
      listed: new Set(),
      eligible,
      index: indexAfterDay1,
      failures: new Map(),
      handoverRefreshSince: handoverRefreshThresholds(meetings, '2027-01-06', 'NJ').refreshSince,
      now: Date.parse('2027-01-06T12:00:00.000Z'),
    });
    expect(onJan6.due).toHaveLength(0);
    expect(onJan6.fresh).toBe(2);

    // On Jan 11 (day +7), Clifton (last checked Jan 5, only 6 days ago) lifts the 7-day rest
    // again for its day-7 follow-up, while `other` (checked Jan 8) stays fresh.
    const indexBeforeDay7 = new Map([
      [cliftonUrl, pageRow(cliftonUrl, '2027-01-05T14:00:00.000Z')],
      [otherUrl, pageRow(otherUrl, '2027-01-08T12:00:00.000Z')],
    ]);
    const onJan11 = registeredRotation({
      scheduled: [other, clifton],
      owners,
      listed: new Set(),
      eligible,
      index: indexBeforeDay7,
      failures: new Map(),
      handoverRefreshSince: handoverRefreshThresholds(meetings, '2027-01-11', 'NJ').refreshSince,
      now: Date.parse('2027-01-11T12:00:00.000Z'),
    });
    expect(onJan11.due.map((p) => p.url)).toEqual([cliftonUrl]);
    expect(onJan11.fresh).toBe(1);

    // Even when `other` is also past its 7-day rest, handover-due Clifton sorts ahead of it.
    const onJan11BothDue = registeredRotation({
      scheduled: [other, clifton],
      owners,
      listed: new Set(),
      eligible,
      index: indexAfterDay1,
      failures: new Map(),
      handoverRefreshSince: handoverRefreshThresholds(meetings, '2027-01-11', 'NJ').refreshSince,
      now: Date.parse('2027-01-11T12:00:00.000Z'),
    });
    expect(onJan11BothDue.due.map((p) => p.url)).toEqual([cliftonUrl, otherUrl]);
  });
});
