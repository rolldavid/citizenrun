import { v4, v5, v7 } from 'uuid';

/** A new version 7 uuid: sorts by creation time to the millisecond (D-063, D-239). */
export function newId(): string {
  return v7();
}

/**
 * A new random id for a discussion. Not a version 7 one: the time inside it would tell the second
 * member when somebody first joined.
 */
export function newDiscussionId(): string {
  return v4();
}

/** Names the ids of groups among all ids made from a name. */
const GROUP_IDS = 'b6a3f0f2-6c1e-4d55-9c0a-7f1f3a5f2d10';

/** The id of the group one person makes with one key: a repeated request finds its group again. */
export function groupIdOf(userId: string, createKey: string): string {
  return v5(`${userId}:${createKey}`.toLowerCase(), GROUP_IDS);
}

/** The time a version 7 uuid was made at, in milliseconds: its first 48 bits. */
export function idTime(id: string): number {
  return parseInt(id.replaceAll('-', '').slice(0, 12), 16);
}

/**
 * The smallest version 7 uuid of the millisecond of `at` (the uuid floor), which turns "rows since
 * this time" into a primary-key range. Throws RangeError for an invalid date or a time before 1970.
 */
export function uuidFloor(at: Date): string {
  const ms = at.getTime();
  if (Number.isNaN(ms) || ms < 0) {
    throw new RangeError('uuidFloor needs a valid date from 1970 on');
  }
  const hex = ms.toString(16).padStart(12, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-7000-8000-000000000000`;
}
