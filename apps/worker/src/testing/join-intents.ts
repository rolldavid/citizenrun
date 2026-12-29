import { noteJoinIntent } from '@citizenrun/db';
import { getTestDb, insertOffice, insertUser } from '@citizenrun/db/testing';

/** So many people who followed one office while nobody could be let into its discussion. */
export async function waitingToJoin(
  count: number,
  now: Date,
): Promise<{ officeId: string; userIds: string[] }> {
  const officeId = (await insertOffice(getTestDb())).id;
  const userIds: string[] = [];
  for (let n = 0; n < count; n += 1) {
    const userId = (await insertUser(getTestDb())).id;
    userIds.push(userId);
    await getTestDb().transaction((tx) =>
      noteJoinIntent(tx, {
        userId,
        subject: { kind: 'office', id: officeId },
        source: 'follow',
        now,
      }),
    );
  }
  return { officeId, userIds };
}
