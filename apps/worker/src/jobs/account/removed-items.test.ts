import * as schema from '@citizenrun/db';
import { JOB_PAYLOADS } from '@citizenrun/shared';
import { getTableName, is } from 'drizzle-orm';
import { PgTable, getTableConfig } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

// The ids themselves are proved on the database in delete.int.test.ts. This reads the schema for
// the ways a user's row can take a legal hold's target with it, so a new one is not missed.

/** The table that holds each kind of item a legal hold names. */
const HOLD_TABLES = {
  post: 'posts',
  post_media: 'post_media',
  comment: 'comments',
  message: 'messages',
  room_message: 'room_messages',
  user: 'users',
} as const;

/** Every foreign key of the schema that deletes its row with the one it points at. */
function cascades(): { key: string; child: string; parent: string }[] {
  const tables = new Set(
    Object.values(schema as Record<string, unknown>).filter((value) => is(value, PgTable)),
  );
  return [...tables].flatMap((table) =>
    getTableConfig(table).foreignKeys.flatMap((key) => {
      if (key.onDelete !== 'cascade') {
        return [];
      }
      const { columns, foreignTable } = key.reference();
      const child = getTableName(table);
      const column = columns.map((each) => each.name).join('+');
      return [{ key: `${child}.${column}`, child, parent: getTableName(foreignTable) }];
    }),
  );
}

describe('removedItems', () => {
  it('knows the table of every kind of item a legal hold names', () => {
    expect([...JOB_PAYLOADS['legal.hold'].shape.targetType.options].sort()).toEqual(
      Object.keys(HOLD_TABLES).sort(),
    );
  });

  it('follows every cascade from a user to an item a legal hold names', () => {
    const all = cascades();
    // Walks up from the held tables to every table whose deleted row reaches one of them.
    const reaches = new Set<string>(Object.values(HOLD_TABLES));
    for (let size = 0; size !== reaches.size;) {
      size = reaches.size;
      for (const { child, parent } of all) {
        if (reaches.has(child)) {
          reaches.add(parent);
        }
      }
    }
    // Each of these is a line of removedItems. A key added here needs its own line there.
    // conversations.requested_by is always one of the two members (its check constraint).
    expect(
      all
        .filter(({ child }) => reaches.has(child))
        .map(({ key }) => key)
        .sort(),
    ).toEqual([
      'comments.author_id',
      'comments.parent_id',
      'comments.post_id',
      'conversations.requested_by',
      'conversations.user_a',
      'conversations.user_b',
      'messages.conversation_id',
      'messages.sender_id',
      'post_media.post_id',
      'posts.author_id',
      'posts.repost_of',
      // Deleting a user deletes no room, so these are no way from a user to an item.
      'room_messages.room_id',
    ]);
  });
});
