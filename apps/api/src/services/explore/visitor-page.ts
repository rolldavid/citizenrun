import { ApiError, VISITOR_LIST_MAX, VISITOR_PAGE_MAX } from '@citizenrun/shared';
import { signToken, verifyToken } from '@citizenrun/shared/crypto';
import type { KeyRing } from '@citizenrun/shared/crypto';

// How far a visitor with no account reads a list (D-1088): pages of at most VISITOR_PAGE_MAX rows
// and at most VISITOR_LIST_MAX rows in all. The rows read so far travel inside the cursor, which is
// signed, so a visitor can neither make a cursor nor reset its count.

export const VISITOR_CURSOR_TTL_SECONDS = 86_400;

/** The list a cursor belongs to; one list's cursor is no cursor of the other. */
export type VisitorList = 'offices' | 'explore';

export type VisitorPage = {
  /** The list's own cursor, or null for the first page. */
  cursor: string | null;
  limit: number;
  /** The rows of the pages before this one. */
  taken: number;
};

/** The page a visitor asks for, cut to what is left; any cursor this file did not sign is 400 `invalid_cursor`. */
export function openVisitorPage(
  ring: KeyRing,
  list: VisitorList,
  input: { cursor: string | null; limit: number; now: Date },
): VisitorPage {
  if (input.cursor === null) {
    return { cursor: null, limit: Math.min(input.limit, VISITOR_PAGE_MAX), taken: 0 };
  }
  const data = verifyToken(ring, 'visitor_cursor', input.cursor, input.now);
  const cursor = data?.['c'];
  const taken = data?.['n'];
  if (data?.['l'] !== list || typeof cursor !== 'string' || typeof taken !== 'number') {
    throw new ApiError('invalid_cursor');
  }
  const limit = Math.min(input.limit, VISITOR_PAGE_MAX, VISITOR_LIST_MAX - taken);
  if (limit < 1) {
    throw new ApiError('invalid_cursor');
  }
  return { cursor, limit, taken };
}

/** The next page's cursor for a visitor, or null at the end of the list or of what a visitor reads. */
export function nextVisitorCursor(
  ring: KeyRing,
  list: VisitorList,
  page: VisitorPage,
  nextCursor: string | null,
  now: Date,
): string | null {
  const taken = page.taken + page.limit;
  if (nextCursor === null || taken >= VISITOR_LIST_MAX) {
    return null;
  }
  return signToken(
    ring,
    'visitor_cursor',
    { l: list, c: nextCursor, n: taken },
    VISITOR_CURSOR_TTL_SECONDS,
    now,
  );
}
