import { ApiError, VISITOR_LIST_MAX, VISITOR_PAGE_MAX } from '@citizenrun/shared';
import type { KeyRing } from '@citizenrun/shared/crypto';
import { readCountedCursor, signCountedCursor } from '../../lib/counted-cursor.ts';

// How far a visitor with no account reads a list (D-1088): pages of at most VISITOR_PAGE_MAX rows
// and at most VISITOR_LIST_MAX rows in all, counted in the signed cursor.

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
  const { cursor, taken } = readCountedCursor(ring, { list }, input.cursor, input.now);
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
  return signCountedCursor(ring, { list }, { cursor: nextCursor, taken }, now);
}
