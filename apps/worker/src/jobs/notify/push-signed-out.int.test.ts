import { closedSessions } from '@citizenrun/db';
import { getTestDb, insertPushToken, insertUser } from '@citizenrun/db/testing';
import { sha256Hex } from '@citizenrun/shared/crypto';
import { FakeClock } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { FakePush } from '../../testing/fakes/push.ts';
import { peekQueue, runJob } from '../../testing/job.ts';
import { cleanupRetention } from '../cleanup/retention.ts';
import { notifyPush } from './push.ts';

const NOW = '2027-03-06T18:00:00.000Z';
const DAY_MS = 24 * 3_600_000;
const push = (client: FakePush) =>
  runJob(notifyPush, { kind: 'signed_out' }, { clock: new FakeClock(NOW), push: client });

describe('the push to a device that was logged out', () => {
  it('tells a device that another one logged out, once, and not one that is in again', async () => {
    const db = getTestDb();
    const user = await insertUser(db);
    const again = await insertPushToken(db, { userId: user.id, timezone: null });
    const expiresAt = new Date(Date.parse(NOW) + DAY_MS);
    await db.insert(closedSessions).values([
      { tokenHash: sha256Hex('a'), expiresAt, pushTokens: ['ExponentPushToken[a]', again.token] },
      {
        tokenHash: sha256Hex('b'),
        expiresAt,
        reason: 'way_in_removed',
        pushTokens: ['ExponentPushToken[b]'],
      },
      { tokenHash: sha256Hex('c'), expiresAt },
    ]);
    const client = new FakePush();
    client.failNext();
    await push(client);
    await push(client);
    await push(client);
    const said = client.messages.map(({ to, body }) => [to, body]);
    expect(said.sort()).toEqual([
      ['ExponentPushToken[a]', 'Another device logged you out.'],
      ['ExponentPushToken[b]', 'You were logged out because a way to sign in was removed.'],
    ]);
    const left = await db.select({ tokens: closedSessions.pushTokens }).from(closedSessions);
    expect(left.map(({ tokens }) => tokens)).toEqual([null, null, null]);
  });

  it('is sent by the hourly rule where its job was lost', async () => {
    await getTestDb()
      .insert(closedSessions)
      .values({
        tokenHash: sha256Hex('d'),
        expiresAt: new Date(Date.parse(NOW) + DAY_MS),
        pushTokens: ['ExponentPushToken[d]'],
      });
    await runJob(cleanupRetention, { scope: 'hourly' }, { clock: new FakeClock(NOW) });
    expect((await peekQueue('notify.push')).map(({ data }) => data)).toEqual([
      { kind: 'signed_out' },
    ]);
  });
});
