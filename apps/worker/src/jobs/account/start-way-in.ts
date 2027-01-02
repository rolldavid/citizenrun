import {
  authIdentities,
  bannedIdentities,
  lockIdentityHashes,
  passkeys,
  takesAccountMail,
  users,
  waitingWaysIn,
} from '@citizenrun/db';
import type { Tx, WaitingWayInRow } from '@citizenrun/db';
import { WAY_IN_WAIT_MS, newId } from '@citizenrun/shared';
import { keyedHashCandidates, wayRef } from '@citizenrun/shared/crypto';
import { and, eq, inArray, lte, or } from 'drizzle-orm';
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

/**
 * Whether the address could be trusted already when the new way was asked for. One that was added shortly
 * before may be that of who wants to keep the owner out: it is told, but gets no button (D-1257).
 */
async function wasOldAddress(
  tx: Tx,
  input: { userId: string; address: string; askedAt: Date },
): Promise<boolean> {
  const { userId, address, askedAt } = input;
  // index: auth_identities_user
  const old = await tx.$count(
    authIdentities,
    and(
      eq(authIdentities.userId, userId),
      eq(authIdentities.email, address),
      or(eq(authIdentities.provider, 'email'), eq(authIdentities.emailVerified, true)),
      lte(authIdentities.agesFrom, new Date(askedAt.getTime() - WAY_IN_WAIT_MS)),
    ),
  );
  return old > 0;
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
 * (D-1241), or from its email where that has the button (D-1251). True when the row is gone; false where a
 * sign-in or a person ended it before.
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
    // Its seven days begin once the email about it was taken, where an old address reads that (D-1251).
    const address = takesAccountMail(user.emailStatus) ? user.email : null;
    const isOld =
      address !== null && (await wasOldAddress(tx, { userId, address, askedAt: way.createdAt }));
    let isAdded = false;
    if (email === null) {
      isAdded = await addPasskey(tx, way, { now, agesFrom: isOld ? null : now });
    } else if (user.email === null) {
      isAdded = await addAddress(tx, { userId, email, hashes, now });
    }
    if (isAdded) {
      await ctx.enqueue(
        'notify.email',
        {
          template: 'signin_method_added',
          userId,
          ...(way.credentialId === null
            ? { provider: 'email' }
            : { provider: 'passkey', passkeyRef: wayRef(way.credentialId) }),
          ...(address === null || isOld ? {} : { withoutLink: true as const }),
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
