import { v4, v5 } from 'uuid';

// Only the server makes the ids of rooms, so the pages of the app do not carry what they are made with.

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
