import { randomBytes } from 'node:crypto';
import { ApiError, OfficeSortSchema, VISITOR_LIST_MAX, VISITOR_PAGE_MAX } from '@citizenrun/shared';
import { loadKeyRing, signToken } from '@citizenrun/shared/crypto';
import { describe, expect, it } from 'vitest';
import { COUNTED_CURSOR_TTL_SECONDS } from '../../lib/counted-cursor.ts';
import { encodeCursor } from '../../lib/cursor.ts';
import { ExploreCursorSchema } from './explore-grid.ts';
import { officeListCursorOf } from './office-list-cursor.ts';
import { nextVisitorCursor, openVisitorPage } from './visitor-page.ts';

const NOW = new Date('2027-03-05T12:00:00.000Z');
const ID = '0f0f0f0f-0f0f-4f0f-8f0f-0f0f0f0f0f0f';
const ring = loadKeyRing(randomBytes(32).toString('hex'), null);
// The most characters a cursor of the office list and of the grid may have on the wire.
const OFFICES_MAX_CHARS = 512;
const EXPLORE_MAX_CHARS = 1024;

function first(limit: number) {
  return openVisitorPage(ring, 'offices', { cursor: null, limit, now: NOW });
}

function refused(run: () => unknown): void {
  expect(run).toThrow(ApiError);
}

describe("a visitor's page of a list", () => {
  it('is cut to the page size, and the count travels in the cursor', () => {
    const page = first(50);
    expect(page).toEqual({ cursor: null, limit: VISITOR_PAGE_MAX, taken: 0 });
    const next = nextVisitorCursor(ring, 'offices', page, 'abc', NOW) ?? '';
    expect(openVisitorPage(ring, 'offices', { cursor: next, limit: 5, now: NOW })).toEqual({
      cursor: 'abc',
      limit: 5,
      taken: VISITOR_PAGE_MAX,
    });
  });

  it('ends at the most rows a visitor reads, whatever the page sizes', () => {
    let page = first(7);
    let rows = page.limit;
    for (;;) {
      const next = nextVisitorCursor(ring, 'offices', page, 'abc', NOW);
      if (next === null) {
        break;
      }
      page = openVisitorPage(ring, 'offices', { cursor: next, limit: 23, now: NOW });
      rows += page.limit;
    }
    expect(rows).toBe(VISITOR_LIST_MAX);
    expect(nextVisitorCursor(ring, 'offices', first(7), null, NOW)).toBeNull();
  });

  it('refuses a cursor of the other list, another purpose, another key or an old one', () => {
    const next = nextVisitorCursor(ring, 'offices', first(7), 'abc', NOW) ?? '';
    const other = loadKeyRing(randomBytes(32).toString('hex'), null);
    const later = new Date(NOW.getTime() + (COUNTED_CURSOR_TTL_SECONDS + 1) * 1000);
    const wrong = signToken(ring, 'search', { l: 'offices', c: 'abc', n: 7 }, 60, NOW);
    const input = { cursor: next, limit: 5, now: NOW };
    refused(() => openVisitorPage(ring, 'explore', input));
    refused(() => openVisitorPage(other, 'offices', input));
    refused(() => openVisitorPage(ring, 'offices', { ...input, now: later }));
    refused(() => openVisitorPage(ring, 'offices', { ...input, cursor: wrong }));
    refused(() => openVisitorPage(ring, 'offices', { ...input, cursor: 'abc' }));
  });

  it('the longest cursors fit the bound of their list', () => {
    const page = { cursor: null, limit: VISITOR_PAGE_MAX, taken: VISITOR_LIST_MAX - 100 };
    const longest = -1.2345678901234567e-100;
    for (const sort of OfficeSortSchema.options) {
      const own = officeListCursorOf(sort, { k: longest, id: ID, p: false });
      const text = nextVisitorCursor(ring, 'offices', page, own, NOW) ?? '';
      expect(text.length, sort).toBeGreaterThan(own.length);
      expect(text.length, sort).toBeLessThanOrEqual(OFFICES_MAX_CHARS);
      const grid = encodeCursor(ExploreCursorSchema, {
        v: 1,
        ph: 'nation',
        slot: 0,
        o: { v: 1, s: sort, k: longest, id: ID, p: false },
        oEnd: false,
        c: { k: '2027-03-05T12:00:00.123456Z', id: ID },
        cEnd: false,
        p: { k: longest, id: ID },
        pEnd: false,
      });
      const gridText = nextVisitorCursor(ring, 'explore', page, grid, NOW) ?? '';
      expect(gridText.length, sort).toBeGreaterThan(OFFICES_MAX_CHARS);
      expect(gridText.length, sort).toBeLessThanOrEqual(EXPLORE_MAX_CHARS);
    }
  });
});
