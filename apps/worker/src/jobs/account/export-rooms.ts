import { readExportRoomNames, selectRoomMessagesWritten } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import type { ExportRoomMessages } from '@citizenrun/shared';

/** Messages read at once. */
const PAGE = 1000;

/**
 * Gives what the user wrote in rooms and has not taken back, by room and time, a page after another, also
 * where they are no longer. No word, name or id of anybody else, and no number of a room.
 */
export async function eachRoomMessageOf(
  db: Db,
  { userId, now, page = PAGE }: { userId: string; now: Date; page?: number },
  onPage: (messages: ExportRoomMessages) => Promise<void>,
): Promise<void> {
  let after: { roomId: string; id: string } | null = null;
  for (;;) {
    const rows = await selectRoomMessagesWritten(db, { userId, after, limit: page });
    const last = rows.at(-1);
    if (last === undefined) {
      return;
    }
    const names = await readExportRoomNames(
      db,
      userId,
      [...new Set(rows.map((row) => row.roomId))],
      now,
    );
    const written: ExportRoomMessages = [];
    for (const row of rows) {
      const room = names.get(row.roomId);
      // A closed group may go while the file is written, and its messages with it.
      if (room !== undefined) {
        written.push({
          id: row.id,
          room,
          body: row.body,
          attachment: row.attachment,
          sharedType: row.shared?.type ?? null,
          sharedId: row.shared?.id ?? null,
          isReply: row.reply,
          createdAt: row.at,
        });
      }
    }
    await onPage(written);
    after = { roomId: last.roomId, id: last.id };
  }
}
