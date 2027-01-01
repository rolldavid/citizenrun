import { authIdentities, bannedIdentities, passkeys, users, waitingWaysIn } from '@citizenrun/db';
import { getTestDb, insertPasskey, insertUser } from '@citizenrun/db/testing';
import { WAY_IN_WAIT_MS } from '@citizenrun/shared';
import { keyedHash, loadKeyRing, wayRef } from '@citizenrun/shared/crypto';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { testWorkerEnv } from '../../testing/env.ts';
import { peekQueue, runJob } from '../../testing/job.ts';
import { cleanupRetention } from '../cleanup/retention.ts';

const ADDRESS = 'found-again@example.test';

const KEY = {
  credentialId: 'bmV3LXBhc3NrZXk',
  userHandle: new Uint8Array([1, 2, 3]),
  publicKey: new Uint8Array([4, 5, 6]),
  algorithm: -7,
  counter: 0,
  transports: ['internal'],
  backupEligible: true,
  backedUp: true,
  givesSecret: true,
};

/** An account with a passkey alone that asked for `way` now, and the clock on the day it is due. */
async function asked(way: Partial<typeof waitingWaysIn.$inferInsert>) {
  const clock = new FakeClock(new Date('2026-12-01T12:00:00.000Z'));
  const user = await insertUser(getTestDb(), { email: null });
  const lost = await insertPasskey(getTestDb(), { userId: user.id, createdAt: clock.now() });
  const startsAt = new Date(clock.now().getTime() + WAY_IN_WAIT_MS);
  await getTestDb()
    .insert(waitingWaysIn)
    .values({ userId: user.id, startsAt, ...way });
  return { userId: user.id, lost, clock, startsAt };
}

async function run(clock: FakeClock): Promise<void> {
  const result = await runJob(cleanupRetention, { scope: 'hourly' }, { clock });
  expect(result.outcome).toBe('completed');
}

const waiting = () => getTestDb().select().from(waitingWaysIn);
const noticesFor = async (userId: string) =>
  (await peekQueue('notify.event'))
    .map((job) => job.data)
    .filter((data) => JSON.stringify(data).includes(userId));

describe('a new way in that has waited', () => {
  it('moves a passkey to its account on the day, as old as that day, and tells of it', async () => {
    const { userId, lost, clock, startsAt } = await asked(KEY);
    clock.advance(WAY_IN_WAIT_MS - 1);
    await run(clock);
    expect(await waiting()).toHaveLength(1);
    clock.advance(1);
    await run(clock);
    expect(await waiting()).toEqual([]);
    const own = await getTestDb().select().from(passkeys).where(eq(passkeys.userId, userId));
    expect(own.map((row) => row.credentialId).sort()).toEqual(
      [lost.credentialId, KEY.credentialId].sort(),
    );
    const added = own.find((row) => row.credentialId === KEY.credentialId);
    expect(added).toMatchObject({
      ...KEY,
      removedAt: null,
      createdAt: startsAt,
      agesFrom: startsAt,
    });
    expect(await noticesFor(userId)).toEqual([
      expect.objectContaining({ event: 'account_notice', kind: 'way_in_added' }),
    ]);
    expect((await peekQueue('notify.email')).map((job) => job.data)).toEqual([
      {
        template: 'signin_method_added',
        userId,
        provider: 'passkey',
        passkeyRef: wayRef(KEY.credentialId),
      },
    ]);
    // A second run finds nothing to do.
    await run(clock);
    expect(await noticesFor(userId)).toHaveLength(1);
  });

  it('gives the account the address', async () => {
    const { userId, clock, startsAt } = await asked({ email: ADDRESS });
    clock.advance(WAY_IN_WAIT_MS);
    await run(clock);
    const [user] = await getTestDb().select().from(users).where(eq(users.id, userId));
    expect(user).toMatchObject({ email: ADDRESS, emailStatus: 'ok' });
    expect(await getTestDb().select().from(authIdentities)).toEqual([
      expect.objectContaining({
        userId,
        provider: 'email',
        subject: ADDRESS,
        emailVerified: true,
        createdAt: startsAt,
      }),
    ]);
  });

  it('gives it no address that another account has by now, or that is banned, and says so', async () => {
    const first = await asked({ email: ADDRESS });
    const holder = await insertUser(getTestDb(), { email: ADDRESS });
    first.clock.advance(WAY_IN_WAIT_MS);
    await run(first.clock);
    const second = await asked({ email: 'banned@example.test' });
    const env = testWorkerEnv();
    const keys = loadKeyRing(env.APP_SECRET, env.APP_SECRET_PREVIOUS);
    await getTestDb()
      .insert(bannedIdentities)
      .values({
        identityHash: keyedHash(keys, { kind: 'email', email: 'banned@example.test' }),
        kind: 'email',
        reason: 'spam',
      });
    second.clock.advance(WAY_IN_WAIT_MS);
    await run(second.clock);
    expect(await waiting()).toEqual([]);
    const held = await getTestDb().select({ id: users.id, email: users.email }).from(users);
    expect(held.filter(({ email }) => email !== null)).toEqual([{ id: holder.id, email: ADDRESS }]);
    for (const { userId } of [first, second]) {
      expect(await noticesFor(userId)).toEqual([
        expect.objectContaining({ event: 'account_notice', kind: 'way_in_not_added' }),
      ]);
    }
    expect(await peekQueue('notify.email')).toEqual([]);
  });

  it('starts the others where one cannot be read', async () => {
    const broken = await asked(KEY);
    const other = await asked({ email: ADDRESS });
    // The database refuses the passkey for as long as this check stands.
    await getTestDb().execute(
      sql`alter table passkeys add constraint fixture_check check (algorithm <> -7) not valid`,
    );
    try {
      other.clock.advance(WAY_IN_WAIT_MS);
      await run(other.clock);
    } finally {
      await getTestDb().execute(sql`alter table passkeys drop constraint fixture_check`);
    }
    expect((await waiting()).map(({ userId }) => userId)).toEqual([broken.userId]);
    const [user] = await getTestDb().select().from(users).where(eq(users.id, other.userId));
    expect(user?.email).toBe(ADDRESS);
    await run(other.clock);
    expect(await waiting()).toEqual([]);
  });

  it('changes nothing in an account that is being deleted', async () => {
    const { userId, clock } = await asked(KEY);
    await getTestDb()
      .update(users)
      .set({ status: 'deleting', deletionRequestedAt: clock.now() })
      .where(eq(users.id, userId));
    clock.advance(WAY_IN_WAIT_MS);
    await run(clock);
    expect(await getTestDb().$count(passkeys, eq(passkeys.userId, userId))).toBe(1);
    expect(await waiting()).toEqual([]);
    expect(await noticesFor(userId)).toEqual([]);
  });
});
