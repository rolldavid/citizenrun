import { ApiError } from '@citizenrun/shared';
import { signToken, verifyToken } from '@citizenrun/shared/crypto';
import type { KeyRing } from '@citizenrun/shared/crypto';

// The cursors of the lists that stop after a number of rows (D-1088, CTL-28). The rows read so far
// travel inside the cursor, so it is signed: nobody can make one or reset its count.

/** How long a counted cursor is good for. */
export const COUNTED_CURSOR_TTL_SECONDS = 86_400;

/** The list a cursor belongs to, and whose it is where each user has one: it is no cursor of another. */
export type CountedList =
  { list: 'offices' | 'explore' } | { list: 'followers' | 'following'; userId: string };

/** The cursor that goes on after `cursor`, the list's own, with `taken` rows read so far. */
export function signCountedCursor(
  ring: KeyRing,
  of: CountedList,
  value: { cursor: string; taken: number },
  now: Date,
): string {
  return signToken(
    ring,
    'visitor_cursor',
    {
      l: of.list,
      ...('userId' in of ? { u: of.userId } : {}),
      c: value.cursor,
      n: value.taken,
    },
    COUNTED_CURSOR_TTL_SECONDS,
    now,
  );
}

/** Reads a cursor of `of`; any other text, one not signed here included, is 400 `invalid_cursor`. */
export function readCountedCursor(
  ring: KeyRing,
  of: CountedList,
  raw: string,
  now: Date,
): { cursor: string; taken: number } {
  const data = verifyToken(ring, 'visitor_cursor', raw, now);
  const cursor = data?.['c'];
  const taken = data?.['n'];
  if (
    data?.['l'] !== of.list ||
    data['u'] !== ('userId' in of ? of.userId : undefined) ||
    typeof cursor !== 'string' ||
    typeof taken !== 'number'
  ) {
    throw new ApiError('invalid_cursor');
  }
  return { cursor, taken };
}
