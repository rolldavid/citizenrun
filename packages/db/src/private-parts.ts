import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from './client.ts';
import { isDatabaseNew, isMarkCompared } from './restore-mark.ts';

// What of private chats is open (D-1260). A switch opens its part once, when it is finished. From the first
// one on it is open whatever the switch says, and no other switch reaches it: nobody can pause private
// chats. A database that came back from a backup closes all of it until its lists are in order (D-1200).
// Everything asks here and no switch by itself, and the tables are read each time.

/** The parts of private chats that are opened once each. */
export type PrivatePart =
  | 'protected_chats'
  | 'protected_files'
  | 'protected_groups'
  | 'protected_linking'
  | 'protected_recovery';

const isOn = (part: PrivatePart): SQL =>
  // index: app_flags_pkey
  sql`exists (select 1 from app_flags where key = ${part} and enabled)`;

/** That there is one. A group needs the devices of its people, so one keeps the whole of it open. */
function hasBegun(part: PrivatePart): SQL {
  switch (part) {
    case 'protected_chats':
      // index: chat_queues_pkey
      return sql`exists (select 1 from chat_queues)`;
    case 'protected_files':
      // index: chat_sealed_files_pkey
      return sql`exists (select 1 from chat_sealed_files)`;
    case 'protected_groups':
      // index: chat_queues_room
      return sql`exists (select 1 from chat_queues where room_id is not null)`;
    case 'protected_recovery':
      // index: chat_copies_pkey
      return sql`exists (select 1 from chat_copies)`;
    case 'protected_linking':
      // Nothing is kept that says of a device that another one let it in: here the switch is all there is.
      return sql`false`;
  }
}

/**
 * Whether this part has been opened: by its switch, and from its first row on whatever the switch says. The others
 * ask for the chats too. A database that was put back is another question, which `isMarkCompared` answers.
 */
export const isPartBegun = (part: PrivatePart): SQL =>
  part === 'protected_chats'
    ? sql`(${isOn(part)} or ${hasBegun(part)})`
    : sql`((${isOn(part)} or ${hasBegun(part)}) and ${isPartBegun('protected_chats')})`;

/** Whether it is open now: opened once, and not in a database that was put back and still waits for its lists. */
export const partOpen = (part: PrivatePart): SQL =>
  sql`(${isPartBegun(part)} and ${isMarkCompared})`;

async function isSo(db: Db | Tx, question: SQL): Promise<boolean> {
  const [row] = await db.execute<{ is: boolean }>(sql`select ${question} as "is"`, 'objects');
  return row?.is === true;
}

/** `partOpen`, asked by itself. */
export const isPartOpen = (db: Db | Tx, part: PrivatePart): Promise<boolean> =>
  isSo(db, partOpen(part));

/**
 * What people are told. After a mere start of the database the comparison takes seconds: a text waits on its
 * device meanwhile, and nobody is told of a pause. Only one that lasts for more than `seconds` is one.
 */
export const isPartSaidOpen = (db: Db | Tx, part: PrivatePart, seconds = 60): Promise<boolean> =>
  isSo(db, sql`(${isPartBegun(part)} and (${isMarkCompared} or ${isDatabaseNew(seconds)}))`);

/** Whether readable messages between two people are over, for good. */
export const areChatsPrivate = (db: Db | Tx): Promise<boolean> =>
  isSo(db, isPartBegun('protected_chats'));

/** Whether every group is a private one. */
export const areGroupsPrivate = (db: Db | Tx): Promise<boolean> =>
  isSo(db, isPartBegun('protected_groups'));
