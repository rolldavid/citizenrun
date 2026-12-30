import {
  AUTOMATIC_ADMIN_ID,
  adminActions,
  authIdentities,
  bannedIdentities,
  heldIdentity,
  users,
} from '@citizenrun/db';
import type { UserRow } from '@citizenrun/db';
import { getTestDb, insertLegalHold, insertUser } from '@citizenrun/db/testing';
import { SuspendedReasonSchema, newId } from '@citizenrun/shared';
import { keyedHash } from '@citizenrun/shared/crypto';
import type { KeyRing } from '@citizenrun/shared/crypto';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { peekQueue, runJob } from '../../testing/job.ts';
import type { RunJobResult } from '../../testing/job.ts';
import { PermanentJobError } from '../types.ts';
import type { JobDefinition } from '../types.ts';
import { banIdentities } from './ban-identities.ts';
import type { BanCounts } from './ban-identities.ts';

const HOUR_MS = 60 * 60 * 1000;
const NOTHING: BanCounts = { banned: 0, bannedAccounts: 0 };

type SignIn = { provider: 'apple' | 'google'; subject: string };

/** Runs the ban step alone, in a transaction of its own, with the context a job gets. */
async function ban(
  userId: string,
  clock: FakeClock,
): Promise<RunJobResult & { counts: BanCounts | null }> {
  let counts: BanCounts | null = null;
  const step: JobDefinition<'account.delete'> = {
    name: 'account.delete',
    queue: QUEUE_OPTIONS['account.delete'].queue,
    work: QUEUE_OPTIONS['account.delete'].work,
    async handle(payload, ctx) {
      counts = await ctx.db.transaction((tx) => banIdentities(ctx, tx, payload.userId));
    },
  };
  const result = await runJob(step, { userId, skipDeferral: false }, { clock });
  return { ...result, counts };
}

/** The counts of a step that ended well, and the key ring its hashes were made with. */
async function banned(
  userId: string,
  clock: FakeClock,
): Promise<{ counts: BanCounts | null; keys: KeyRing }> {
  const { outcome, counts, ctx } = await ban(userId, clock);
  expect(outcome).toBe('completed');
  return { counts, keys: ctx.keys };
}

function signIns(): SignIn[] {
  return [
    { provider: 'apple', subject: `fixture-apple-${newId()}` },
    { provider: 'google', subject: `fixture-google-${newId()}` },
  ];
}

/** An account with an address, whose email sign-in the factory adds, and the sign-ins given. */
async function account(
  values: Parameters<typeof insertUser>[1],
  methods: readonly SignIn[] = [],
): Promise<UserRow & { email: string }> {
  const user = await insertUser(getTestDb(), values);
  if (user.email === null) {
    throw new Error('The factory gives an address.');
  }
  if (methods.length > 0) {
    await getTestDb()
      .insert(authIdentities)
      .values(methods.map((method) => ({ userId: user.id, ...method })));
  }
  return { ...user, email: user.email };
}

function leaving(clock: FakeClock): { status: 'deleting'; deletionRequestedAt: Date } {
  return { status: 'deleting', deletionRequestedAt: clock.now() };
}

/** Frees the address and the sign-ins of an account, as a held one's are (D-1079). */
async function hold(user: { id: string; email: string }): Promise<void> {
  const db = getTestDb();
  await db
    .update(users)
    .set({ email: heldIdentity(user.id, user.email) })
    .where(eq(users.id, user.id));
  for (const { provider, subject } of await db
    .select()
    .from(authIdentities)
    .where(eq(authIdentities.userId, user.id))) {
    await db
      .update(authIdentities)
      .set({ subject: heldIdentity(user.id, subject) })
      .where(
        sql`${authIdentities.provider} = ${provider} and ${authIdentities.subject} = ${subject}`,
      );
  }
}

async function stateOf(userId: string) {
  const [row] = await getTestDb()
    .select({
      status: users.status,
      suspendedAt: users.suspendedAt,
      suspendedReason: users.suspendedReason,
      deletionRequestedAt: users.deletionRequestedAt,
      under13: users.under13,
    })
    .from(users)
    .where(eq(users.id, userId));
  return row;
}

async function bans(): Promise<{ identityHash: string; kind: string; reason: string }[]> {
  return getTestDb()
    .select({
      identityHash: bannedIdentities.identityHash,
      kind: bannedIdentities.kind,
      reason: bannedIdentities.reason,
    })
    .from(bannedIdentities)
    .orderBy(bannedIdentities.identityHash);
}

/** The rows a ban of the account writes: its address, and each of its sign-ins. */
function rowsOf(keys: KeyRing, email: string, methods: readonly SignIn[], reason: string) {
  const subjects = [{ provider: 'email' as const, subject: email.toLowerCase() }, ...methods];
  return [
    { identityHash: keyedHash(keys, { kind: 'email', email }), kind: 'email', reason },
    ...subjects.map(({ provider, subject }) => ({
      identityHash: keyedHash(keys, { kind: 'subject', provider, subject }),
      kind: 'subject',
      reason,
    })),
  ].sort((a, b) => (a.identityHash < b.identityHash ? -1 : 1));
}

describe('banIdentities', () => {
  it('bans nothing of an account that is neither suspended nor held', async () => {
    const clock = new FakeClock();
    const methods = signIns();
    const user = await account(leaving(clock), methods);
    // A hold that is over holds nothing.
    await insertLegalHold(getTestDb(), { userId: user.id, status: 'destroyed' });
    const newer = await insertUser(getTestDb(), {
      createdAt: new Date(clock.now().getTime() + HOUR_MS),
    });

    expect((await banned(user.id, clock)).counts).toEqual(NOTHING);
    // Nor of an account that is gone.
    expect((await banned(newId(), clock)).counts).toEqual(NOTHING);

    expect(await bans()).toEqual([]);
    expect((await stateOf(newer.id))?.status).toBe('active');
    expect(await getTestDb().select().from(adminActions)).toEqual([]);
  });

  it.each([...SuspendedReasonSchema.options])(
    'bans the address and every sign-in of an account suspended for %s',
    async (reason) => {
      const clock = new FakeClock();
      const methods = signIns();
      const user = await account(
        { ...leaving(clock), suspendedAt: clock.now(), suspendedReason: reason },
        methods,
      );

      const { counts, keys } = await banned(user.id, clock);

      expect(counts).toEqual({ banned: 4, bannedAccounts: 0 });
      const stored = await bans();
      expect(stored).toEqual(rowsOf(keys, user.email, methods, reason));
      const text = JSON.stringify(stored);
      for (const value of [user.id, user.email, ...methods.map(({ subject }) => subject)]) {
        expect(text.includes(value), 'a value in clear').toBe(false);
      }
    },
  );

  it('a suspension with no reason is recorded as other, and a hold alone as legal', async () => {
    const clock = new FakeClock();
    const unnamed = await account({
      ...leaving(clock),
      suspendedAt: clock.now(),
      suspendedReason: null,
    });
    const underHold = await account(leaving(clock));
    await insertLegalHold(getTestDb(), { userId: underHold.id });

    const { counts, keys } = await banned(unnamed.id, clock);
    expect(counts).toEqual({ banned: 2, bannedAccounts: 0 });
    expect(await bans()).toEqual(rowsOf(keys, unnamed.email, [], 'other'));

    expect((await banned(underHold.id, clock)).counts).toEqual({ banned: 2, bannedAccounts: 0 });
    expect(await bans()).toEqual(
      expect.arrayContaining(rowsOf(keys, underHold.email, [], 'legal')),
    );
  });

  it('a legal hold bans for good, whatever the account was suspended for', async () => {
    const clock = new FakeClock();
    const methods = signIns();
    const user = await account(
      { ...leaving(clock), suspendedAt: clock.now(), suspendedReason: 'under_18' },
      methods,
    );
    await insertLegalHold(getTestDb(), { userId: user.id });

    const { counts, keys } = await banned(user.id, clock);

    expect(counts).toEqual({ banned: 4, bannedAccounts: 0 });
    expect(await bans()).toEqual(rowsOf(keys, user.email, methods, 'legal'));
  });

  it('a ban for age that is there already becomes one for good, and never the other way', async () => {
    const clock = new FakeClock();
    const user = await account({
      ...leaving(clock),
      suspendedAt: clock.now(),
      suspendedReason: 'under_18',
    });
    const { keys } = await banned(user.id, clock);
    expect(await bans()).toEqual(rowsOf(keys, user.email, [], 'under_18'));

    await getTestDb().update(users).set({ suspendedReason: 'spam' }).where(eq(users.id, user.id));
    expect((await banned(user.id, clock)).counts).toEqual({ banned: 2, bannedAccounts: 0 });
    expect(await bans()).toEqual(rowsOf(keys, user.email, [], 'spam'));

    await getTestDb()
      .update(users)
      .set({ suspendedReason: 'under_18' })
      .where(eq(users.id, user.id));
    expect((await banned(user.id, clock)).counts).toEqual(NOTHING);
    expect(await bans()).toEqual(rowsOf(keys, user.email, [], 'spam'));
  });

  it('bans a held identity as it was before', async () => {
    const clock = new FakeClock();
    const methods = signIns();
    const user = await account(
      { ...leaving(clock), suspendedAt: clock.now(), suspendedReason: 'spam' },
      methods,
    );
    await hold(user);

    const { counts, keys } = await banned(user.id, clock);

    expect(counts).toEqual({ banned: 4, bannedAccounts: 0 });
    expect(await bans()).toEqual(rowsOf(keys, user.email, methods, 'spam'));
  });

  it.each(['address', 'apple', 'google'] as const)(
    'a late ban suspends the account made since with the same %s, and does nothing more to it',
    async (shared) => {
      const clock = new FakeClock();
      const methods = signIns();
      // The under-13 mark is the old account's alone: the newer one must not get it (D-1133).
      const user = await account(
        {
          ...leaving(clock),
          suspendedAt: clock.now(),
          suspendedReason: 'under_18',
          under13: true,
        },
        methods,
      );
      await hold(user);
      const createdAt = new Date(clock.now().getTime() + HOUR_MS);
      const own = { provider: 'google', subject: `fixture-own-${newId()}` } as const;
      const newer = await account(
        { createdAt, ...(shared === 'address' ? { email: user.email } : {}) },
        [...methods.filter(({ provider }) => provider === shared), own],
      );
      const unrelated = await account({ createdAt });
      clock.advance(2 * HOUR_MS);

      const { counts, keys } = await banned(user.id, clock);

      expect(counts).toEqual({ banned: 4, bannedAccounts: 1 });
      expect(await stateOf(newer.id)).toEqual({
        status: 'suspended',
        suspendedAt: clock.now(),
        suspendedReason: 'under_18',
        deletionRequestedAt: null,
        under13: false,
      });
      expect((await stateOf(unrelated.id))?.status).toBe('active');
      expect(await peekQueue('account.delete')).toEqual([]);
      expect(await peekQueue('notify.email')).toEqual([]);
      expect(await peekQueue('notify.event')).toEqual([]);
      // Its own sign-in stays free: the only bans are the old account's.
      expect(await bans()).toEqual(rowsOf(keys, user.email, methods, 'under_18'));

      const audit = await getTestDb().select().from(adminActions);
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({
        adminId: AUTOMATIC_ADMIN_ID,
        action: 'user.suspend',
        target: { type: 'user', id: newer.id, reason: 'under_18', late_ban: true },
      });
      expect(JSON.stringify(audit).includes(user.id), 'the other account').toBe(false);
      expect((await peekQueue('replay.log')).map((job) => job.data)).toEqual([
        {
          kind: 'user_suspended',
          targetId: newer.id,
          adminActionId: audit[0]?.id,
          reason: 'under_18',
        },
      ]);

      // Nor does the late ban become a ban of its own when that account goes.
      await getTestDb().update(users).set(leaving(clock)).where(eq(users.id, newer.id));
      expect((await banned(newer.id, clock)).counts).toEqual(NOTHING);
    },
  );

  it('a second run writes nothing twice and leaves a restored account alone', async () => {
    const clock = new FakeClock();
    const methods = signIns();
    const user = await account(
      { ...leaving(clock), suspendedAt: clock.now(), suspendedReason: 'spam' },
      methods,
    );
    await hold(user);
    const newer = await account({
      email: user.email,
      createdAt: new Date(clock.now().getTime() + HOUR_MS),
    });
    expect((await banned(user.id, clock)).counts).toEqual({ banned: 4, bannedAccounts: 1 });
    const stored = await bans();

    expect((await banned(user.id, clock)).counts).toEqual(NOTHING);
    await getTestDb()
      .update(users)
      .set({ status: 'active', suspendedAt: null, suspendedReason: null })
      .where(eq(users.id, newer.id));
    expect((await banned(user.id, clock)).counts).toEqual(NOTHING);

    expect(await bans()).toEqual(stored);
    expect((await stateOf(newer.id))?.status).toBe('active');
    expect(await getTestDb().select().from(adminActions)).toHaveLength(1);
    expect(await peekQueue('replay.log')).toHaveLength(1);
  });

  it('an identity of an unknown provider fails for good, and bans nothing', async () => {
    const clock = new FakeClock();
    const db = getTestDb();
    const user = await account({
      ...leaving(clock),
      suspendedAt: clock.now(),
      suspendedReason: 'spam',
    });
    // The table's own check refuses one, so it is off for this case.
    await db.execute(
      sql`alter table auth_identities drop constraint auth_identities_provider_check`,
    );
    try {
      await db
        .insert(authIdentities)
        .values({ userId: user.id, provider: 'unknown', subject: 'fixture-unknown' });
      const { outcome, error, counts } = await ban(user.id, clock);
      expect(outcome).toBe('permanent');
      expect(error).toBeInstanceOf(PermanentJobError);
      expect(counts).toBeNull();
      expect(await bans()).toEqual([]);
    } finally {
      await db.delete(authIdentities).where(eq(authIdentities.provider, 'unknown'));
      await db.execute(
        sql`alter table auth_identities add constraint auth_identities_provider_check
            check (provider in ('email', 'apple', 'google'))`,
      );
    }
  });
});
