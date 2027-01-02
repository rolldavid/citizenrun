import {
  authIdentities,
  bannedIdentities,
  heldIdentity,
  lockIdentityHashes,
  users,
} from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { insertBannedIdentity, insertUser } from '@citizenrun/db/testing';
import { LEGAL_VERSIONS, newId } from '@citizenrun/shared';
import type { SignupDetails } from '@citizenrun/shared';
import { keyedHash, keyedHashCandidates, loadKeyRing } from '@citizenrun/shared/crypto';
import type { KeyRing } from '@citizenrun/shared/crypto';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { enqueueOf, flagsOf } from '../../deps.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { insertIdentity } from '../../testing/factories.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import {
  applyExistingIdentity,
  resolveIdentity,
  resolveIdentityForWrite,
} from './resolve-identity.ts';
import type { IdentityInput, Resolution } from './resolve-identity.ts';
import {
  checkCreationPreconditions,
  createUserWithIdentity,
  creationFlagsOf,
  readStateRulesAhead,
} from './sign-up.ts';
import type { CreateResult, CreationFlags } from './sign-up.ts';

// TEST-account-linking, built as TEST-auth-providers' linking matrix (CTL-14): each case resolves
// and then writes as the sign-in routes do, in one transaction, and asserts on rows.

const SIGNUP: SignupDetails = {
  age: { method: 'none', sourceTier: null },
  agreements: {
    termsVersion: LEGAL_VERSIONS.terms,
    contentPolicyVersion: LEGAL_VERSIONS.content_policy,
    privacyPolicyVersion: LEGAL_VERSIONS.privacy_policy,
  },
};
const ADDRESS_HASH = 'fixture-address-hash';
// A second fixture secret, for a ring whose previous key is the test environment's.
const ROTATED_SECRET = 'fedcba9876543210'.repeat(4);

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

function emailIdentity(email: string): IdentityInput {
  return {
    provider: 'email',
    subject: email,
    email,
    emailVerified: true,
    emailVerifiedAuthoritative: true,
    isPrivateEmail: null,
  };
}

function appleIdentity(
  subject: string,
  email: string,
  options: { relay?: boolean; verified?: boolean } = {},
): IdentityInput {
  const verified = options.verified ?? true;
  return {
    provider: 'apple',
    subject,
    email,
    emailVerified: verified,
    emailVerifiedAuthoritative: verified,
    isPrivateEmail: options.relay ?? false,
  };
}

// V for Google is the provider route's: a verified email of a Gmail account or one with an hd
// claim. The addresses here are fixtures; the flags stand for what the token said.
function googleIdentity(
  subject: string,
  email: string,
  options: { gmail?: boolean; hd: boolean },
): IdentityInput {
  return {
    provider: 'google',
    subject,
    email,
    emailVerified: true,
    emailVerifiedAuthoritative: options.gmail === true || options.hd,
    isPrivateEmail: null,
  };
}

type Outcome = { resolution: Resolution; userId: string | null; created: boolean };

/** Resolves and writes in one transaction, as a sign-in does. */
async function signInWith(
  input: IdentityInput,
  db: Db = testApp.deps.db,
  ring: KeyRing = testApp.deps.keyRing,
): Promise<Outcome> {
  return db.transaction(async (tx): Promise<Outcome> => {
    const resolution = await resolveIdentityForWrite(tx, input, ring);
    if (resolution.kind === 'existing') {
      await applyExistingIdentity(tx, input, resolution, {
        clientId: null,
        refreshTokenEnc: null,
        enqueue: enqueueOf(testApp.deps),
        now: testApp.deps.clock.now(),
      });
      return { resolution, userId: resolution.userId, created: false };
    }
    if (resolution.kind === 'new') {
      const made = await createUserWithIdentity(tx, {
        identity: input,
        signup: SIGNUP,
        platform: 'ios',
        addrHash: ADDRESS_HASH,
        now: testApp.deps.clock.now(),
        name: null,
        clientId: null,
        refreshTokenEnc: null,
        method: input.provider,
      });
      if (made.kind === 'retry') {
        throw new Error('An unexpected race.');
      }
      return { resolution, userId: made.userId, created: true };
    }
    return { resolution, userId: null, created: false };
  });
}

/** Waits until a statement waits on a lock, for two seconds; true when one does. */
async function somethingWaits(): Promise<boolean> {
  for (let tries = 0; tries < 200; tries += 1) {
    const waiting = await testApp.deps.db.execute<{ count: number }>(
      sql`select count(*)::int as count from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'`,
      'objects',
    );
    if ((waiting[0]?.count ?? 0) > 0) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return false;
}

async function userRow(id: string) {
  const [row] = await testApp.deps.db.select().from(users).where(eq(users.id, id));
  return row;
}

async function identitiesOf(userId: string) {
  return testApp.deps.db.select().from(authIdentities).where(eq(authIdentities.userId, userId));
}

async function identity(provider: string, subject: string) {
  const [row] = await testApp.deps.db
    .select()
    .from(authIdentities)
    .where(
      sql`${authIdentities.provider} = ${provider} and ${authIdentities.subject} = ${subject}`,
    );
  return row;
}

describe('resolveIdentity and its writes', () => {
  it('row 1', async () => {
    const user = await insertUser(testApp.deps.db, {
      email: null,
      status: 'deleting',
      deletionRequestedAt: testApp.deps.clock.now(),
    });
    await insertIdentity(testApp.deps.db, {
      userId: user.id,
      provider: 'apple',
      subject: 'fixture-apple-row-1',
      email: 'row1@example.test',
    });
    const outcome = await signInWith(appleIdentity('fixture-apple-row-1', 'row1@example.test'));
    expect(outcome.resolution).toEqual({ kind: 'refused', code: 'account_deleting' });
  });

  it('row 2', async () => {
    const user = await insertUser(testApp.deps.db, { email: null });
    await insertIdentity(testApp.deps.db, {
      userId: user.id,
      provider: 'apple',
      subject: 'fixture-apple-row-2',
      email: 'old@example.test',
      emailVerified: false,
      isPrivateEmail: true,
    });
    const outcome = await signInWith(appleIdentity('fixture-apple-row-2', 'free@example.test'));
    expect(outcome.resolution).toEqual({ kind: 'existing', userId: user.id, attachedNow: false });
    expect(await identity('apple', 'fixture-apple-row-2')).toMatchObject({
      email: 'free@example.test',
      emailVerified: true,
      isPrivateEmail: false,
    });
    expect((await userRow(user.id))?.email).toBe('free@example.test');
    expect(await queuedJobs(testApp.deps.db, 'notify.email')).toEqual([]);

    // A null users.email stays null when another user holds the address.
    const holder = await insertUser(testApp.deps.db, { email: 'taken@example.test' });
    const second = await insertUser(testApp.deps.db, { email: null });
    await insertIdentity(testApp.deps.db, {
      userId: second.id,
      provider: 'google',
      subject: 'fixture-google-row-2',
      email: null,
      emailVerified: null,
    });
    const kept = await signInWith(
      googleIdentity('fixture-google-row-2', 'taken@example.test', { hd: true }),
    );
    expect(kept.resolution).toEqual({ kind: 'existing', userId: second.id, attachedNow: false });
    expect((await userRow(second.id))?.email).toBeNull();
    expect((await userRow(holder.id))?.email).toBe('taken@example.test');
    expect(await identity('google', 'fixture-google-row-2')).toMatchObject({
      email: 'taken@example.test',
      emailVerified: true,
    });
  });

  it('row 4', async () => {
    await insertUser(testApp.deps.db, {
      email: 'leaving@example.test',
      status: 'deleting',
      deletionRequestedAt: testApp.deps.clock.now(),
    });
    const outcome = await signInWith(
      googleIdentity('fixture-google-row-4', 'leaving@example.test', { hd: true }),
    );
    expect(outcome.resolution).toEqual({ kind: 'refused', code: 'account_deleting' });
    expect(await identity('google', 'fixture-google-row-4')).toBeUndefined();
  });

  it("row 5, email code for an Apple user's address", async () => {
    const email = 'apple-holder@example.test';
    const user = await insertUser(testApp.deps.db, { email });
    await testApp.deps.db.delete(authIdentities).where(eq(authIdentities.userId, user.id));
    await insertIdentity(testApp.deps.db, {
      userId: user.id,
      provider: 'apple',
      subject: 'fixture-apple-row-5',
      email,
    });
    const outcome = await signInWith(emailIdentity(email));
    expect(outcome.resolution).toEqual({ kind: 'existing', userId: user.id, attachedNow: true });
    const providers = (await identitiesOf(user.id)).map((row) => row.provider).sort();
    expect(providers).toEqual(['apple', 'email']);
    const jobs = await queuedJobs(testApp.deps.db, 'notify.email');
    expect(jobs.map((job) => job.data)).toEqual([
      { template: 'signin_method_added', userId: user.id, provider: 'email' },
    ]);
  });

  it('row 5, Google with gmail.com', async () => {
    const user = await insertUser(testApp.deps.db, { email: 'gmail-account@example.test' });
    const outcome = await signInWith(
      googleIdentity('fixture-google-gmail', 'gmail-account@example.test', {
        gmail: true,
        hd: false,
      }),
    );
    expect(outcome.resolution).toEqual({ kind: 'existing', userId: user.id, attachedNow: true });
    expect((await identity('google', 'fixture-google-gmail'))?.userId).toBe(user.id);
    expect(await queuedJobs(testApp.deps.db, 'notify.email')).toHaveLength(1);
  });

  it('row 5, Google with hd', async () => {
    const user = await insertUser(testApp.deps.db, { email: 'staff@example.test' });
    const outcome = await signInWith(
      googleIdentity('fixture-google-hd', 'staff@example.test', { hd: true }),
    );
    expect(outcome.resolution).toEqual({ kind: 'existing', userId: user.id, attachedNow: true });
    expect((await identity('google', 'fixture-google-hd'))?.userId).toBe(user.id);
  });

  it('row 7, Google on another domain without hd', async () => {
    const holder = await insertUser(testApp.deps.db, { email: 'someone@example.test' });
    const outcome = await signInWith(
      googleIdentity('fixture-google-row-7', 'someone@example.test', { hd: false }),
    );
    expect(outcome.resolution).toEqual({ kind: 'new' });
    expect(outcome.userId).not.toBe(holder.id);
    expect((await userRow(outcome.userId ?? ''))?.email).toBeNull();
    expect(await identity('google', 'fixture-google-row-7')).toMatchObject({
      userId: outcome.userId,
      email: 'someone@example.test',
      emailVerified: true,
    });
    expect((await identitiesOf(holder.id)).map((row) => row.provider)).toEqual(['email']);
    expect(await queuedJobs(testApp.deps.db, 'notify.email')).toEqual([]);
  });

  it('row 6, Apple relay with no matching user', async () => {
    const relay = 'relay-fixture-1@relay.example.test';
    const outcome = await signInWith(
      appleIdentity('fixture-apple-relay-6', relay, { relay: true }),
    );
    expect(outcome.resolution).toEqual({ kind: 'new' });
    expect((await userRow(outcome.userId ?? ''))?.email).toBe(relay);
    expect(await identity('apple', 'fixture-apple-relay-6')).toMatchObject({
      userId: outcome.userId,
      email: relay,
      isPrivateEmail: true,
    });
  });

  it('an Apple relay address never links', async () => {
    const relay = 'relay-fixture-2@relay.example.test';
    const holder = await insertUser(testApp.deps.db, { email: relay });
    const outcome = await signInWith(
      appleIdentity('fixture-apple-relay-link', relay, { relay: true }),
    );
    expect(outcome.resolution).toEqual({ kind: 'new' });
    expect(outcome.userId).not.toBe(holder.id);
    expect((await userRow(outcome.userId ?? ''))?.email).toBeNull();
    expect((await identitiesOf(holder.id)).map((row) => row.provider)).toEqual(['email']);
    expect(await queuedJobs(testApp.deps.db, 'notify.email')).toEqual([]);
  });

  it('a verified non-relay Apple address links', async () => {
    const user = await insertUser(testApp.deps.db, { email: 'linked@example.test' });
    const outcome = await signInWith(appleIdentity('fixture-apple-linked', 'linked@example.test'));
    expect(outcome.resolution).toEqual({ kind: 'existing', userId: user.id, attachedNow: true });
    expect((await identitiesOf(user.id)).map((row) => row.provider).sort()).toEqual([
      'apple',
      'email',
    ]);
  });

  it('two concurrent sign-ups for one email end with one user', async () => {
    const { db } = testApp.deps;
    const input = emailIdentity('race@example.test');
    let releaseFirst: () => void = () => undefined;
    const firstMayCommit = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let firstCreated: () => void = () => undefined;
    const firstHasCreated = new Promise<void>((resolve) => {
      firstCreated = resolve;
    });

    const create = (tx: Parameters<Parameters<Db['transaction']>[0]>[0], addrHash: string) =>
      createUserWithIdentity(tx, {
        identity: input,
        signup: SIGNUP,
        platform: 'ios',
        addrHash,
        now: testApp.deps.clock.now(),
        name: null,
        clientId: null,
        refreshTokenEnc: null,
        method: 'email',
      });

    const first = db.transaction(async (tx) => {
      expect(await resolveIdentity(tx, input, testApp.deps.keyRing)).toEqual({ kind: 'new' });
      const made = await create(tx, 'fixture-address-a');
      firstCreated();
      await firstMayCommit;
      return made;
    });
    await firstHasCreated;

    const second = db.transaction(async (tx) => {
      expect(await resolveIdentity(tx, input, testApp.deps.keyRing)).toEqual({ kind: 'new' });
      const made: CreateResult = await create(tx, 'fixture-address-b');
      const again = await resolveIdentity(tx, input, testApp.deps.keyRing);
      if (again.kind === 'existing') {
        await applyExistingIdentity(tx, input, again, {
          clientId: null,
          refreshTokenEnc: null,
          enqueue: enqueueOf(testApp.deps),
          now: testApp.deps.clock.now(),
        });
      }
      return { made, again };
    });

    // Let the first commit once the second waits on its row.
    await somethingWaits();
    releaseFirst();

    const firstMade = await first;
    const { made, again } = await second;
    expect(firstMade.kind).toBe('created');
    expect(made).toEqual({ kind: 'retry' });
    const winner = firstMade.kind === 'created' ? firstMade.userId : '';
    expect(again).toEqual({ kind: 'existing', userId: winner, attachedNow: false });
    const rows = await db.select().from(users).where(eq(users.email, 'race@example.test'));
    expect(rows.map((row) => row.id)).toEqual([winner]);
    expect((await identitiesOf(winner)).map((row) => row.provider)).toEqual(['email']);
  });
});

type BanInput =
  | { kind: 'subject'; provider: 'email' | 'apple' | 'google'; subject: string }
  | { kind: 'email'; email: string };

/** A banned_identities row for the identity, hashed under `ring`. */
async function ban(input: BanInput, ring: KeyRing = testApp.deps.keyRing): Promise<void> {
  await insertBannedIdentity(testApp.deps.db, {
    identityHash: keyedHash(ring, input),
    kind: input.kind,
    reason: 'content_policy',
  });
}

async function usersWithEmail(email: string) {
  return testApp.deps.db.select().from(users).where(eq(users.email, email));
}

const REFUSED_BANNED: Outcome = {
  resolution: { kind: 'refused', code: 'account_banned' },
  userId: null,
  created: false,
};

describe('banned identities (row 3)', () => {
  it('a banned subject is refused with account_banned', async () => {
    await ban({ kind: 'subject', provider: 'apple', subject: 'fixture-apple-banned' });
    expect(
      await signInWith(appleIdentity('fixture-apple-banned', 'banned-subject@example.test')),
    ).toEqual(REFUSED_BANNED);
    expect(await identity('apple', 'fixture-apple-banned')).toBeUndefined();
    expect(await usersWithEmail('banned-subject@example.test')).toEqual([]);
    // The hash covers the provider: the same subject from another provider is not banned.
    const other = await signInWith(
      googleIdentity('fixture-apple-banned', 'other-provider@example.test', { hd: false }),
    );
    expect(other.created).toBe(true);
  });

  it('a banned email is refused when verified and ignored when not', async () => {
    const address = 'banned-address@example.test';
    await ban({ kind: 'email', email: address });
    expect(await signInWith(emailIdentity(address))).toEqual(REFUSED_BANNED);
    expect(
      await signInWith(googleIdentity('fixture-google-banned-hd', address, { hd: true })),
    ).toEqual(REFUSED_BANNED);
    expect(await signInWith(appleIdentity('fixture-apple-banned-verified', address))).toEqual(
      REFUSED_BANNED,
    );
    expect(await usersWithEmail(address)).toEqual([]);

    // Not V: the asserted address is not authoritative, so it is not looked up.
    const google = await signInWith(
      googleIdentity('fixture-google-banned-other', address, { hd: false }),
    );
    expect(google.created).toBe(true);
    const apple = await signInWith(
      appleIdentity('fixture-apple-banned-unverified', address, { verified: false }),
    );
    expect(apple.created).toBe(true);
    for (const userId of [google.userId, apple.userId]) {
      expect((await userRow(userId ?? ''))?.email).toBeNull();
    }
  });

  it('an existing identity of a user whose email hash is banned still signs in', async () => {
    const address = 'suspended-holder@example.test';
    const user = await insertUser(testApp.deps.db, {
      email: address,
      status: 'suspended',
      suspendedAt: testApp.deps.clock.now(),
      suspendedReason: 'spam',
    });
    // insertUser gives the user its email identity.
    await ban({ kind: 'email', email: address });
    await ban({ kind: 'subject', provider: 'email', subject: address });
    // Row 2 is decided before row 3: a suspended user can still read why (L-suspension).
    expect(await signInWith(emailIdentity(address))).toEqual({
      resolution: { kind: 'existing', userId: user.id, attachedNow: false },
      userId: user.id,
      created: false,
    });
    // A new identity for the same address is refused, not attached by row 5.
    expect(
      await signInWith(googleIdentity('fixture-google-holder', address, { hd: true })),
    ).toEqual(REFUSED_BANNED);
    expect((await identitiesOf(user.id)).map((row) => row.provider)).toEqual(['email']);
  });

  it('signups_open off refuses creation but not sign-in', async () => {
    const { db } = testApp.deps;
    await db.execute(sql`update app_flags set enabled = false where key = 'signups_open'`);
    flagsOf(testApp.deps).invalidate();
    const now = testApp.deps.clock.now();

    // An existing identity signs in.
    const holder = await insertUser(db, { email: 'closed-holder@example.test' });
    expect((await signInWith(emailIdentity('closed-holder@example.test'))).userId).toBe(holder.id);

    // A new identity resolves as new, and check 5 refuses its creation.
    const fresh = emailIdentity('closed-fresh@example.test');
    expect(await resolveIdentity(db, fresh, testApp.deps.keyRing)).toEqual({ kind: 'new' });
    const full = (flags: CreationFlags, signup: SignupDetails = SIGNUP) =>
      checkCreationPreconditions(db, {
        mode: 'full',
        intent: 'sign_in',
        signup,
        platform: 'web',
        addrHash: ADDRESS_HASH,
        flags,
        now,
      });
    for (const flags of [
      creationFlagsOf(testApp.deps),
      await readStateRulesAhead(testApp.deps, SIGNUP),
    ]) {
      await expect(full(flags)).rejects.toMatchObject({ code: 'signups_closed', status: 403 });
      // Checks 1 to 4 come first: a store signal from the web is refused before the switch.
      await expect(
        full(flags, { ...SIGNUP, age: { method: 'store_signal', sourceTier: 'confirmed' } }),
      ).rejects.toMatchObject({ code: 'invalid_request' });
    }
    // Check 2 comes first, too.
    await expect(
      checkCreationPreconditions(db, {
        mode: 'full',
        intent: 'sign_in',
        signup: null,
        platform: 'ios',
        addrHash: ADDRESS_HASH,
        flags: await readStateRulesAhead(testApp.deps, null),
        now,
      }),
    ).rejects.toMatchObject({ code: 'signup_details_required' });
    // E-AUTH-05 asks check 5 as well; E-AUTH-06 completes a created user and does not.
    await expect(
      checkCreationPreconditions(db, {
        mode: 'callback',
        intent: 'sign_in',
        signup: null,
        platform: 'android',
        addrHash: ADDRESS_HASH,
        flags: creationFlagsOf(testApp.deps),
        now,
      }),
    ).rejects.toMatchObject({ code: 'signups_closed' });
    await expect(
      checkCreationPreconditions(db, {
        mode: 'handoff',
        intent: 'sign_in',
        signup: SIGNUP,
        platform: 'android',
        addrHash: ADDRESS_HASH,
        flags: creationFlagsOf(testApp.deps),
        now,
      }),
    ).resolves.toBeUndefined();
    expect(await usersWithEmail('closed-fresh@example.test')).toEqual([]);

    // Turned on again, the same checks pass.
    await db.execute(sql`update app_flags set enabled = true where key = 'signups_open'`);
    flagsOf(testApp.deps).invalidate();
    await expect(full(creationFlagsOf(testApp.deps))).resolves.toBeUndefined();
  });

  it('an identity held for a report signs nobody in and is free for a new account', async () => {
    const { db } = testApp.deps;
    const address = 'left-us@example.test';
    // The row J-account.delete leaves while a child-safety report is open.
    const gone = await insertUser(db, { status: 'deleting', email: null });
    await db
      .update(users)
      .set({ email: heldIdentity(gone.id, address), emailStatus: 'disabled' })
      .where(eq(users.id, gone.id));
    await db.insert(authIdentities).values([
      { userId: gone.id, provider: 'email', subject: heldIdentity(gone.id, address) },
      {
        userId: gone.id,
        provider: 'google',
        subject: heldIdentity(gone.id, 'fixture-google-gone'),
      },
    ]);

    // The same person comes back: a new account, as after any deletion, and not `account_deleting`.
    const back = await signInWith(emailIdentity(address));
    expect(back).toMatchObject({ resolution: { kind: 'new' }, created: true });
    expect(back.userId).not.toBe(gone.id);
    const google = await signInWith(googleIdentity('fixture-google-gone', address, { hd: true }));
    expect(google).toMatchObject({
      resolution: { kind: 'existing', userId: back.userId, attachedNow: true },
    });
    // Neither account touches the other's row.
    expect((await userRow(gone.id))?.email).toBe(heldIdentity(gone.id, address));
    expect((await userRow(back.userId ?? ''))?.email).toBe(address);
  });

  // Every hash a ban of the address can have, as the deletion that writes one locks them.
  const hashesOf = (email: string) =>
    [
      { kind: 'subject', provider: 'email', subject: email } as const,
      { kind: 'email', email } as const,
    ].flatMap((input) => keyedHashCandidates(testApp.deps.keyRing, input));

  it.each(['a new account', 'an account it would join'])(
    'a ban still being written is waited for and refuses %s',
    async (kind) => {
      const { db, keyRing } = testApp.deps;
      const email = 'late@example.test';
      if (kind !== 'a new account') {
        await insertUser(db, { email });
      }
      const signIn = await db.transaction(async (tx) => {
        await lockIdentityHashes(tx, hashesOf(email));
        await tx.insert(bannedIdentities).values({
          identityHash: keyedHash(keyRing, { kind: 'email', email }),
          kind: 'email',
          reason: 'content_policy',
        });
        const waiting = signInWith(
          googleIdentity('fixture-google-late', email, { gmail: true, hd: false }),
        );
        expect(await somethingWaits()).toBe(true);
        // In an object, so that the commit does not wait for it.
        return { waiting };
      });
      expect(await signIn.waiting).toEqual(REFUSED_BANNED);
      expect(await identity('google', 'fixture-google-late')).toBeUndefined();
    },
  );

  // An account made with a sign-in that gave no address, before the address was banned.
  async function accountWithoutAddress(provider: 'apple' | 'google', subject: string) {
    const user = await insertUser(testApp.deps.db, { email: null });
    await insertIdentity(testApp.deps.db, {
      userId: user.id,
      provider,
      subject,
      email: null,
      emailVerified: null,
    });
    return user;
  }

  it.each(['google', 'apple'] as const)(
    'a banned address is not filled in at a %s sign-in, which goes on as before',
    async (provider) => {
      const email = `banned-fill-${provider}@example.test`;
      const subject = `fixture-${provider}-fill`;
      const user = await accountWithoutAddress(provider, subject);
      await ban({ kind: 'email', email });
      const input =
        provider === 'google'
          ? googleIdentity(subject, email, { hd: true })
          : appleIdentity(subject, email);
      expect(await signInWith(input)).toMatchObject({
        resolution: { kind: 'existing', userId: user.id, attachedNow: false },
        userId: user.id,
        created: false,
      });
      expect(await userRow(user.id)).toMatchObject({
        email: null,
        status: 'active',
        suspendedAt: null,
      });
      // Nobody is told.
      expect(await queuedJobs(testApp.deps.db, 'notify.email')).toEqual([]);
    },
  );

  it('a ban on the sign-in alone does not keep the address out', async () => {
    const user = await accountWithoutAddress('google', 'fixture-google-own-ban');
    await ban({ kind: 'subject', provider: 'google', subject: 'fixture-google-own-ban' });
    await signInWith(googleIdentity('fixture-google-own-ban', 'own@example.test', { hd: true }));
    expect((await userRow(user.id))?.email).toBe('own@example.test');
  });

  it('a ban of the address still being written is waited for before it is filled in', async () => {
    const { db, keyRing } = testApp.deps;
    const email = 'late-fill@example.test';
    const user = await accountWithoutAddress('google', 'fixture-google-late-fill');
    const signIn = await db.transaction(async (tx) => {
      await lockIdentityHashes(tx, hashesOf(email));
      const waiting = signInWith(googleIdentity('fixture-google-late-fill', email, { hd: true }));
      expect(await somethingWaits()).toBe(true);
      // It holds nothing of the account while it waits.
      await tx.execute(sql`select id from users where id = ${user.id} for update nowait`);
      await tx.insert(bannedIdentities).values({
        identityHash: keyedHash(keyRing, { kind: 'email', email }),
        kind: 'email',
        reason: 'content_policy',
      });
      return { waiting };
    });
    expect((await signIn.waiting).userId).toBe(user.id);
    expect((await userRow(user.id))?.email).toBeNull();
  });

  it('a ban written while an account is being made waits for it and finds it', async () => {
    const { db } = testApp.deps;
    const email = 'early@example.test';
    const input = emailIdentity(email);
    const later = await db.transaction(async (tx) => {
      expect(await resolveIdentityForWrite(tx, input, testApp.deps.keyRing)).toEqual({
        kind: 'new',
      });
      const found = db.transaction(async (other) => {
        await lockIdentityHashes(other, hashesOf(email));
        return other.select({ id: users.id }).from(users).where(eq(users.email, email));
      });
      expect(await somethingWaits()).toBe(true);
      await tx.insert(users).values({ id: newId(), email });
      return { found };
    });
    expect(await later.found).toHaveLength(1);
  });

  it('a ban made under the previous key still matches', async () => {
    // The bans were written before a rotation, under the key that is now the ring's previous one.
    await ban({ kind: 'subject', provider: 'google', subject: 'fixture-google-rotated' });
    await ban({ kind: 'email', email: 'rotated-address@example.test' });
    const rotated = loadKeyRing(ROTATED_SECRET, testApp.deps.env.APP_SECRET);
    expect(
      await signInWith(
        googleIdentity('fixture-google-rotated', 'unrelated@example.test', { hd: false }),
        testApp.deps.db,
        rotated,
      ),
    ).toEqual(REFUSED_BANNED);
    expect(
      await signInWith(emailIdentity('rotated-address@example.test'), testApp.deps.db, rotated),
    ).toEqual(REFUSED_BANNED);
    // A ring that no longer holds that key does not match.
    const unrelated = loadKeyRing(ROTATED_SECRET, null);
    expect(
      await resolveIdentity(
        testApp.deps.db,
        emailIdentity('rotated-address@example.test'),
        unrelated,
      ),
    ).toEqual({ kind: 'new' });
  });
});
