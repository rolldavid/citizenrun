import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { calendarEtag, matchesIfNoneMatch } from './etag.ts';

const BODY = 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n';

describe('the calendar ETag', () => {
  it('quoted sixteen hex characters', () => {
    const etag = calendarEtag(BODY);
    expect(etag).toMatch(/^"[0-9a-f]{16}"$/);
    const hex = createHash('sha256').update(BODY, 'utf8').digest('hex');
    expect(etag).toBe(`"${hex.slice(0, 16)}"`);
    expect(calendarEtag(BODY)).toBe(etag);
    expect(calendarEtag(`${BODY} `)).not.toBe(etag);
  });

  it('If-None-Match', () => {
    const etag = calendarEtag(BODY);
    const other = calendarEtag('another body');
    expect(matchesIfNoneMatch(etag, etag)).toBe(true);
    expect(matchesIfNoneMatch(`W/${etag}`, etag)).toBe(true);
    expect(matchesIfNoneMatch('*', etag)).toBe(true);
    expect(matchesIfNoneMatch(`${other}, ${etag}`, etag)).toBe(true);
    expect(matchesIfNoneMatch(`${other},W/${etag}`, etag)).toBe(true);
    expect(matchesIfNoneMatch(other, etag)).toBe(false);
    expect(matchesIfNoneMatch(etag.slice(1, -1), etag)).toBe(false);
    expect(matchesIfNoneMatch('', etag)).toBe(false);
    expect(matchesIfNoneMatch(undefined, etag)).toBe(false);
  });
});
