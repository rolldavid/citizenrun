import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from './client.ts';
import { isMarkCompared } from './restore-mark.ts';

/** The parts of private chats that are opened once each (D-1260). */
export type PrivatePart = 'protected_chats' | 'protected_files' | 'protected_groups';

const isOn = (part: PrivatePart): SQL =>
  // index: app_flags_pkey
  sql`exists (select 1 from app_flags where key = ${part} and enabled)`;

/** A group needs the devices of its people, so one keeps the whole of it open. */
function hasBegun(part: PrivatePart): SQL {
  switch (part) {
    case 'protected_chats':
      return sql`exists (select 1 from chat_queues)`;
    case 'protected_files':
      return sql`exists (select 1 from chat_sealed_files)`;
    case 'protected_groups':
      // index: chat_queues_room
      return sql`exists (select 1 from chat_queues where room_id is not null)`;
  }
}

/**
 * Whether this part has been opened: by its switch, and from its first row on whatever the switch says. Files and
 * groups ask for the chats too. A database that was put back is another question, which `isMarkCompared` answers.
 */
export const isPartBegun = (part: PrivatePart): SQL =>
  part === 'protected_chats'
    ? sql`(${isOn(part)} or ${hasBegun(part)})`
    : sql`((${isOn(part)} or ${hasBegun(part)}) and ${isPartBegun('protected_chats')})`;

/** Whether it is open now: opened once, and not in a database that was put back and still waits for its lists. */
export const partOpen = (part: PrivatePart): SQL =>
  sql`(${isPartBegun(part)} and ${isMarkCompared})`;

/** The same, asked by itself. */
export async function isPartOpen(db: Db | Tx, part: PrivatePart): Promise<boolean> {
  const [row] = await db.execute<{ is: boolean }>(sql`select ${partOpen(part)} as "is"`, 'objects');
  return row?.is === true;
}

/** Whether every group is a private one. No switch of the discussions reaches them then. */
export async function areGroupsPrivate(db: Db | Tx): Promise<boolean> {
  const [row] = await db.execute<{ are: boolean }>(
    sql`select ${isPartBegun('protected_groups')} as "are"`,
    'objects',
  );
  return row?.are === true;
}
