import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  SESSION_CALENDAR_2027,
  calendarEntryForState,
  calendarSessionsMap,
} from './session-calendar.ts';
import {
  SESSION_OPENER_WATCH_KEY,
  SESSION_OPENER_WATCH_UNTIL,
  checkSessionOpeners,
  classifySessionOpenerBody,
  readSessionOpenerWatchState,
} from './session-opener-watch.ts';

describe('2027 legislature session calendar and opener watch', () => {
  it('covers all 51 jurisdictions with verified opening exceptions (IN, ND, AL, ME, CA, FL)', () => {
    expect(SESSION_CALENDAR_2027).toHaveLength(51);
    const states = new Set(SESSION_CALENDAR_2027.map((entry) => entry.state));
    expect(states.size).toBe(51);
    expect(calendarEntryForState('IN')?.firstDay).toBe('2026-11-17');
    expect(calendarEntryForState('ND')?.firstDay).toBe('2027-01-05');
    expect(calendarEntryForState('AL')?.firstDay).toBe('2027-01-12');
    expect(calendarEntryForState('AL')?.regularStart).toBe('2027-02-02');
    expect(calendarEntryForState('ME')?.firstDay).toBe('2026-12-02');
    expect(calendarEntryForState('CA')?.firstDay).toBe('2026-12-07');
    expect(calendarEntryForState('FL')?.firstDay).toBe('2026-11-17');
    expect(calendarEntryForState('FL')?.regularStart).toBe('2027-03-02');
    expect(calendarSessionsMap().size).toBe(51);
  });

  it('distinguishes 2027 session content from carried-over prior-year pages and empty feeds', () => {
    const il = calendarEntryForState('IL');
    const nd = calendarEntryForState('ND');
    const hi = calendarEntryForState('HI');
    if (il === undefined || nd === undefined || hi === undefined) {
      throw new Error('missing expected calendar entry');
    }

    // Carried-over 2026 page (no 2027 or 105th marker) must stay not_opened.
    expect(
      classifySessionOpenerBody(
        '<html><body><h1>104th General Assembly (2025-2026)</h1></body></html>',
        'text/html',
        il,
      ),
    ).toEqual({ status: 'not_opened', reason: 'stale_prior_year_only' });

    // 2027 / 105th page marks opened.
    expect(
      classifySessionOpenerBody(
        '<html><body><h1>105th General Assembly — 2027 Bills</h1></body></html>',
        'text/html',
        il,
      ),
    ).toEqual({ status: 'opened', reason: 'year_marker_found' });

    // Empty JSON array is not_opened even with 200 OK.
    expect(classifySessionOpenerBody('[]', 'application/json', nd)).toEqual({
      status: 'not_opened',
      reason: 'empty_body',
    });

    // Empty RSS feed with no items is not_opened.
    expect(
      classifySessionOpenerBody(
        '<?xml version="1.0"?><rss version="2.0"><channel><title>2027</title></channel></rss>',
        'application/rss+xml',
        hi,
      ),
    ).toEqual({ status: 'not_opened', reason: 'empty_body' });
  });

  it('reports opened vs not_opened, alarms after first day passes without answer, and persists opened state', async () => {
    const bucket = createMemoryBucket();
    const nd = calendarEntryForState('ND');
    const il = calendarEntryForState('IL');
    const tn = calendarEntryForState('TN');
    if (nd === undefined || il === undefined || tn === undefined) {
      throw new Error('missing expected calendar entry');
    }
    const subset = [nd, il, tn];

    // Night 1: 2027-01-06 — ND firstDay (2027-01-05) passed and returns 404 -> alarm!
    // IL (2027-01-13) serves 2026 content -> not_opened, no alarm yet.
    // TN (2027-01-12) already serves 2027 schedule -> opened!
    const fetcher1 = fakeFetcher(bucket, {
      [nd.watchUrl]: { kind: 'error', status: 404, reason: 'http_status' },
      [il.watchUrl]: {
        body: '<html><body>104th General Assembly 2026 Bills</body></html>',
        contentType: 'text/html',
      },
      [tn.watchUrl]: {
        body: '<html><body>115th General Assembly House Schedule 2027-01-12</body></html>',
        contentType: 'text/html',
      },
    });
    const ctx1 = fixtureContext({
      bucket,
      fetcher: fetcher1,
      now: new Date('2027-01-06T06:00:00Z'),
    });
    const night1 = await checkSessionOpeners(ctx1, { calendar: subset });

    expect(night1.active).toBe(true);
    expect(night1.watchUntil).toBe(SESSION_OPENER_WATCH_UNTIL);
    expect(night1.openedCount).toBe(1);
    expect(night1.notOpenedCount).toBe(2);
    expect(night1.alarm).toBe(true);
    expect(night1.alarms.map((a) => a.state)).toEqual(['ND']);
    expect(night1.entries.find((e) => e.state === 'ND')).toMatchObject({
      status: 'not_opened',
      reason: 'http_error',
      alarm: true,
    });
    expect(night1.entries.find((e) => e.state === 'IL')).toMatchObject({
      status: 'not_opened',
      reason: 'stale_prior_year_only',
      alarm: false,
    });
    expect(night1.entries.find((e) => e.state === 'TN')).toMatchObject({
      status: 'opened',
      reason: 'year_marker_found',
      openedAt: '2027-01-06',
      alarm: false,
    });

    const saved = await readSessionOpenerWatchState(ctx1);
    expect(saved?.states['TN']?.status).toBe('opened');
    expect(await bucket.getBytes(SESSION_OPENER_WATCH_KEY)).not.toBeNull();

    // Night 2: 2027-01-14 — ND now answers with 70-2027 JSON; IL STILL serves 2026 only -> IL alarms!
    // TN was already opened on Night 1 and is NOT re-fetched.
    const fetcher2 = fakeFetcher(bucket, {
      [nd.watchUrl]: {
        body: JSON.stringify([{ assembly: '70-2027', rollCallNumber: 1 }]),
        contentType: 'application/json',
      },
      [il.watchUrl]: {
        body: '<html><body>104th General Assembly 2026 Bills</body></html>',
        contentType: 'text/html',
      },
    });
    const ctx2 = fixtureContext({
      bucket,
      fetcher: fetcher2,
      now: new Date('2027-01-14T06:00:00Z'),
    });
    const night2 = await checkSessionOpeners(ctx2, { calendar: subset });

    expect(fetcher2.requests.map((r) => r.url)).toEqual([nd.watchUrl, il.watchUrl]);
    expect(night2.openedCount).toBe(2);
    expect(night2.alarms.map((a) => a.state)).toEqual(['IL']);
    expect(night2.entries.find((e) => e.state === 'TN')).toMatchObject({
      status: 'opened',
      reason: 'already_opened',
      openedAt: '2027-01-06',
      alarm: false,
    });

    // After 2027-02-02: watch stops fetching unless `force: true`.
    const fetcher3 = fakeFetcher(bucket, {});
    const ctx3 = fixtureContext({
      bucket,
      fetcher: fetcher3,
      now: new Date('2027-02-03T06:00:00Z'),
    });
    const afterCutoff = await checkSessionOpeners(ctx3, { calendar: subset });
    expect(afterCutoff.active).toBe(false);
    expect(fetcher3.requests).toEqual([]);
    expect(afterCutoff.alarms.map((a) => a.state)).toEqual(['IL']);
  });
});
