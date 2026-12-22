import type { Db } from '@citizenrun/db';
import type { RecordAppEventsBody } from '@citizenrun/shared';
import type { Platform } from '../../middleware/session.ts';
import { writeAppEvent } from './app-events.ts';

/**
 * E-ME-17: writes one `app_events` row per nudge event, in order and in one transaction, with the
 * nudge id as the only prop (L-app-events).
 */
export async function recordAppEvents(
  db: Db,
  input: { userId: string; platform: Platform; events: RecordAppEventsBody['events'] },
): Promise<void> {
  await db.transaction(async (tx) => {
    for (const event of input.events) {
      await writeAppEvent(tx, {
        userId: input.userId,
        name: event.name,
        props: { nudge: event.nudge },
        platform: input.platform,
      });
    }
  });
}
