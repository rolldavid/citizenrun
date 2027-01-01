import type { Db, Tx } from '@citizenrun/db';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { flagsOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';

// Whether a part of private chats is open (D-1260). Its switch opens it once, when it is finished. From
// the first one on it is open whatever the switch says, and no other switch reaches it: nobody can pause
// private chats. Everything asks here, and the tables are read each time.

export type PrivatePart = 'protected_chats' | 'protected_files' | 'protected_groups';

const exists = (from: SQL): SQL => sql`exists (select 1 from ${from})`;

/** That there is one. A group needs the devices of its people, so with one the chats have begun too. */
const BEGUN: { readonly [P in PrivatePart]: SQL } = {
  // index: chat_queues_conversation, chat_queues_room
  protected_chats: sql`(${exists(sql`chat_queues where conversation_id is not null`)}
    or ${exists(sql`chat_queues where room_id is not null`)})`,
  // index: chat_sealed_files_pkey
  protected_files: exists(sql`chat_sealed_files`),
  // index: chat_queues_room
  protected_groups: exists(sql`chat_queues where room_id is not null`),
};

const isOnOrBegun = (part: PrivatePart): SQL =>
  // index: app_flags_pkey
  sql`(${exists(sql`app_flags where key = ${part} and enabled`)} or ${BEGUN[part]})`;

/** The rule inside a statement. Files and groups are open in open chats alone. */
export function partOpen(part: PrivatePart): SQL {
  return part === 'protected_chats'
    ? isOnOrBegun(part)
    : sql`(${isOnOrBegun('protected_chats')} and ${isOnOrBegun(part)})`;
}

/** The same rule, asked by itself. */
export async function isPartOpen(db: Db | Tx, part: PrivatePart): Promise<boolean> {
  const [row] = await db.execute<{ isOpen: boolean }>(
    sql`select ${partOpen(part)} as "isOpen"`,
    'objects',
  );
  return row?.isOpen === true;
}

/** Whether somebody can be written to at all: `dms_open` closes the readable messages alone. */
export async function messagesOpen(deps: Deps): Promise<boolean> {
  return (await flagsOf(deps).isOn('dms_open')) || isPartOpen(deps.db, 'protected_chats');
}
