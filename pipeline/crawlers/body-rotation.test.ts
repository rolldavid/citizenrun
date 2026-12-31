import { describe, expect, it } from 'vitest';
import type { GoverningBodyRow } from '../crawl/registry-schema.ts';
import type { PageIndexRow } from '../extract/stage6-files.ts';
import { registeredRotation } from './body-rotation.ts';

function makeBody(
  unitKey: string,
  officeTypeIds: readonly string[],
  url: string,
): GoverningBodyRow {
  return {
    unit_key: unitKey,
    office_type_ids: [...officeTypeIds],
    name: `Sample Body ${unitKey}`,
    site: 'https://sample-town.example.gov/',
    platform: 'other',
    pages: [{ url, role: 'members', page_kind: 'roster' }],
    found_via: 'unit_website',
    read_on: '2026-12-01',
    terms: { url: null, read_on: '2026-12-01', decision: 'no_terms_found' },
  };
}

function makeIndexRow(url: string, checkedAt: string): PageIndexRow {
  return {
    url,
    host: new URL(url).hostname,
    jurisdiction_key: 'census:270001',
    kind: 'html',
    status: 200,
    reason: 'ok',
    etag: null,
    last_modified: null,
    raw_sha256: 'a'.repeat(64),
    text_sha256: 'b'.repeat(64),
    fetched_at: checkedAt,
    checked_at: checkedAt,
    selected: true,
  };
}

describe('registeredRotation with per-body freshness schedule', () => {
  it('forces an immediate re-read for MN bodies checked before 2027-01-05 even within 7 days', () => {
    const url = 'https://sample-mn.example.gov/council';
    const body = makeBody('census:270001', ['city-council'], url);
    const now = Date.parse('2027-01-06T12:00:00.000Z');
    // Checked 3 days ago on 2027-01-03 (< 2027-01-05): flat 7-day check would call it fresh,
    // but the freshness clock forces a re-read on/after 2027-01-05.
    const index = new Map<string, PageIndexRow>([
      [url, makeIndexRow(url, '2027-01-03T12:00:00.000Z')],
    ]);

    const withoutSchedule = registeredRotation({
      scheduled: [body],
      owners: new Map([[url, { body }]]),
      listed: new Set(),
      eligible: new Set([body]),
      index,
      failures: new Map(),
      now,
    });
    expect(withoutSchedule.fresh).toBe(1);
    expect(withoutSchedule.due).toHaveLength(0);

    const withSchedule = registeredRotation({
      scheduled: [body],
      owners: new Map([[url, { body }]]),
      listed: new Set(),
      eligible: new Set([body]),
      index,
      failures: new Map(),
      now,
      schedule: { state: 'MN', today: '2027-01-06' },
    });
    expect(withSchedule.fresh).toBe(0);
    expect(withSchedule.due.map((p) => p.url)).toEqual([url]);
  });

  it('respects semiannual freshness outside seat-change windows and triggers at +7d/+21d/+45d after turnover', () => {
    const routineUrl = 'https://sample-oh.example.gov/council';
    const turnoverUrl = 'https://sample-oh-two.example.gov/council';
    const routineBody = makeBody('census:390001', ['city-council'], routineUrl);
    const turnoverBody = makeBody('census:390002', ['city-council'], turnoverUrl);
    const now = Date.parse('2027-05-12T12:00:00.000Z');

    // Both last checked 15 days ago (2027-04-27):
    // - routineBody has no seatChangeDay -> next read is 2027-10-26 (fresh!)
    // - turnoverBody had seatChangeDay 2027-04-20 -> +21d milestone is 2027-05-11 <= today (due!)
    const index = new Map<string, PageIndexRow>([
      [routineUrl, makeIndexRow(routineUrl, '2027-04-27T12:00:00.000Z')],
      [turnoverUrl, makeIndexRow(turnoverUrl, '2027-04-27T12:00:00.000Z')],
    ]);

    const result = registeredRotation({
      scheduled: [routineBody, turnoverBody],
      owners: new Map([
        [routineUrl, { body: routineBody }],
        [turnoverUrl, { body: turnoverBody }],
      ]),
      listed: new Set(),
      eligible: new Set([routineBody, turnoverBody]),
      index,
      failures: new Map(),
      now,
      schedule: {
        state: 'OH',
        today: '2027-05-12',
        seatChangeDayByUnit: new Map([['census:390002', '2027-04-20']]),
      },
    });

    expect(result.fresh).toBe(1);
    expect(result.due.map((p) => p.url)).toEqual([turnoverUrl]);
  });
});
