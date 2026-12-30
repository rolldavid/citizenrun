import { ApiError, OfficeSortSchema } from '@citizenrun/shared';
import type { OfficeSort } from '@citizenrun/shared';
import { z } from 'zod';
import { isCalendarDate } from '../../lib/calendar-date.ts';
import { decodeCursor, encodeCursor } from '../../lib/cursor.ts';

/**
 * The cursor of the office list (L-office-list step 5, L-cursor): the sort, the last row's key (a
 * number, a `YYYY-MM-DD` date or null), its id, and its placeholder flag (false on the ranked path).
 * `w`, only on a list that began with the opening order: the last row's place there, or `past` after it.
 * `b`, only on Explore with no issue filter: how many of its first offices were read, or `past` after
 * them, and the keyed digest they were made with. It holds no like.
 */
export const OfficeListCursorSchema = z.object({
  v: z.literal(1),
  s: OfficeSortSchema,
  k: z.union([z.number(), z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.null()]),
  id: z.uuid(),
  p: z.boolean(),
  w: z.union([z.int().positive(), z.literal('past')]).optional(),
  b: z
    .object({
      n: z.union([z.int().positive().max(1_000), z.literal('past')]),
      r: z.string().regex(/^[0-9a-f]{16}$/),
    })
    .optional(),
});

export type OfficeListCursor = z.infer<typeof OfficeListCursorSchema>;

/** Whether a key can be compared with the sort's column: a date, a whole number of cents or a number. */
function keyFitsSort(k: OfficeListCursor['k'], sort: OfficeSort): boolean {
  if (k === null) {
    return true;
  }
  switch (sort) {
    case 'deadline':
      return typeof k === 'string' && isCalendarDate(k);
    case 'pay':
    case 'pay_term':
    case 'pay_hourly':
      return typeof k === 'number' && Number.isSafeInteger(k);
    case 'opportunity':
    case 'overall':
    case 'impact':
    case 'ease':
      return typeof k === 'number' && Number.isFinite(k);
  }
}

/**
 * Reads a cursor of `sort`; one that fails to parse, names another sort or holds a key the sort
 * cannot compare is 400 `invalid_cursor`.
 */
export function readOfficeListCursor(raw: string, sort: OfficeSort): OfficeListCursor {
  return checkOfficeListCursor(decodeCursor(OfficeListCursorSchema, raw), sort);
}

/**
 * Checks a parsed cursor against `sort`, as `readOfficeListCursor` does: one that names another sort
 * or holds a key the sort cannot compare is 400 `invalid_cursor`.
 */
export function checkOfficeListCursor(
  cursor: OfficeListCursor,
  sort: OfficeSort,
): OfficeListCursor {
  const opened = (cursor.w === undefined && cursor.b === undefined) || sort === 'opportunity';
  if (cursor.s !== sort || !keyFitsSort(cursor.k, sort) || !opened) {
    throw new ApiError('invalid_cursor');
  }
  return cursor;
}

/** The cursor after the given row of a page of `sort`. */
export function officeListCursorOf(
  sort: OfficeSort,
  row: Pick<OfficeListCursor, 'k' | 'id' | 'p' | 'w'>,
): string {
  return encodeCursor(OfficeListCursorSchema, {
    v: 1,
    s: sort,
    k: row.k,
    id: row.id,
    p: row.p,
    ...(row.w === undefined ? {} : { w: row.w }),
  });
}
