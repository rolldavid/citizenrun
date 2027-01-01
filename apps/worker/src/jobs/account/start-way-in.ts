import {
  authIdentities,
  bannedIdentities,
  lockIdentityHashes,
  passkeys,
  users,
  waitingWaysIn,
} from '@citizenrun/db';
import type { Tx, WaitingWayInRow } from '@citizenrun/db';
import { newId } from '@citizenrun/shared';
import { keyedHashCandidates, wayRef } from '@citizenrun/shared/crypto';
import { and, eq, inArray, lte } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';

// Adds the address unless another account has it by now, or it was banned meanwhile.
async function addAddress(
  tx: Tx,
  input: { userId: string; email: string; hashes: string[]; now: Date },
): Promise<boolean> {
  const { userId, email, hashes, now } = input;
  // index: banned_identities primary key
  const banned = await tx.$count(bannedIdentities, inArray(bannedIdentities.identityHash, hashes));
  // index: users_email_key
  const held = await tx.$count(users, eq(users.email, email));
  if (banned > 0 || held > 0) {
    return false;
  }
  // index: auth_identities_pkey
  const added = await tx
    .insert(authIdentities)
    .values({
      userId,
      provider: 'email',
      subject: email,
      email,
      emailVerified: true,
      createdAt: now,
      agesFrom: now,
    })
    .onConflictDoNothing({ target: [authIdentities.provider, authIdentities.subject] })
    .returning({ userId: authIdentities.userId });
  if (added.length === 0) {
    return false;
  }
  await tx.update(users).set({ email, emailStatus: 'ok' }).where(eq(users.id, userId));
  return true;
}

async function addPasskey(
  tx: Tx,
  way: WaitingWayInRow,
  { now, agesFrom }: { now: Date; agesFrom: Date | null },
): Promise<boolean> {
  const { userId, credentialId, userHandle, publicKey, algorithm, counter, transports } = way;
  const { backupEligible, backedUp, aaguid, givesSecret } = way;
  if (
    credentialId === null ||
    userHandle === null ||
    publicKey === null ||
    algorithm === null ||
    counter === null ||
    transports === null ||
    backupEligible === null ||
    backedUp === null
  ) {
    throw new Error('A waiting passkey is stored whole.');
  }
  // index: passkeys_pkey
  const added = await tx
    .insert(passkeys)
    .values({
      credentialId,
      userId,
      userHandle,
      publicKey,
      algorithm,
      counter,
      transports,
      backupEligible,
      backedUp,
      aaguid,
      givesSecret,
      createdAt: now,
      agesFrom,
    })
    .onConflictDoNothing({ target: passkeys.credentialId })
    .returning({ id: passkeys.credentialId });
  return added.length > 0;
}

// Every keyed hash a ban of the address can have.
function banHashes(ctx: JobContext, email: string): string[] {
  return [
    ...keyedHashCandidates(ctx.keys, { kind: 'subject', provider: 'email', subject: email }),
    ...keyedHashCandidates(ctx.keys, { kind: 'email', email }),
  ];
}

/**
 * Moves a new way in that has waited long enough to its account, whose devices and address are told as
 * of any other. Where another account has it by now, the devices are told that. Its age counts from now
 * (D-1241), or from its email (D-1251). True when the row is gone; false where a sign-in or a person ended it before.
 */
export function startWayIn(ctx: JobContext, userId: string, now: Date): Promise<boolean> {
  return ctx.db.transaction(async (tx) => {
    const isDue = and(eq(waitingWaysIn.userId, userId), lte(waitingWaysIn.startsAt, now));
    // index: waiting_ways_in_pkey
    const [asked] = await tx
      .select({ email: waitingWaysIn.email })
      .from(waitingWaysIn)
      .where(isDue);
    if (asked === undefined) {
      return false;
    }
    const hashes = asked.email === null ? [] : banHashes(ctx, asked.email);
    // Before the account's row (T-banned_identities).
    await lockIdentityHashes(tx, hashes);
    // index: users_pkey
    const [user] = await tx
      .select({ status: users.status, email: users.email, emailStatus: users.emailStatus })
      .from(users)
      .where(eq(users.id, userId))
      .for('update');
    // index: waiting_ways_in_pkey
    const [way] = await tx.delete(waitingWaysIn).where(isDue).returning();
    if (way === undefined || user === undefined) {
      return false;
    }
    const { email } = way;
    if (user.status === 'deleting') {
      return true;
    }
    // Its seven days begin once the email about it was taken, where the account has an address (D-1251).
    const isReachable = user.email !== null && user.emailStatus === 'ok';
    const isAdded =
      email === null
        ? await addPasskey(tx, way, { now, agesFrom: isReachable ? null : now })
        : await addAddress(tx, { userId, email, hashes, now });
    if (isAdded) {
      await ctx.enqueue(
        'notify.email',
        {
          template: 'signin_method_added',
          userId,
          ...(way.credentialId === null
            ? { provider: 'email' }
            : { provider: 'passkey', passkeyRef: wayRef(way.credentialId) }),
        },
        { tx },
      );
    }
    await ctx.enqueue(
      'notify.event',
      {
        event: 'account_notice',
        userId,
        kind: isAdded ? 'way_in_added' : 'way_in_not_added',
        subjectType: 'user',
        subjectId: newId(),
      },
      { tx },
    );
    return true;
  });
}
