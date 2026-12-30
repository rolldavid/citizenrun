import {
  authIdentities,
  bannedIdentities,
  isLateBan,
  legalHolds,
  lockIdentityHashes,
  notifyCounterparts,
  plainIdentity,
  recordLateBan,
  users,
} from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import { SuspendedReasonSchema } from '@citizenrun/shared';
import type { SuspendedReason } from '@citizenrun/shared';
import { keyedHash, keyedHashCandidates } from '@citizenrun/shared/crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { PermanentJobError } from '../types.ts';

// Step 7 of J-account.delete (R-134): what keeps a suspended or legally held identity from signing
// up again. It runs in the transaction that deletes the account, so a suspension or a legal hold
// made while the deletion was running counts, and with the identities' locks, so an account made
// with a freed address or sign-in method either finds the ban or is found here.

type Identity =
  | { kind: 'subject'; provider: 'email' | 'apple' | 'google'; subject: string }
  | { kind: 'email'; email: string };

/** How many ban rows were written, and how many newer accounts of the same person they reached. */
export type BanCounts = { banned: number; bannedAccounts: number };

const NOTHING: BanCounts = { banned: 0, bannedAccounts: 0 };

function isIdentityProvider(provider: string): provider is 'email' | 'apple' | 'google' {
  return provider === 'email' || provider === 'apple' || provider === 'google';
}

// The account's sign-in identities and its address, as they were when one is held for a report.
async function identitiesOf(tx: Tx, userId: string): Promise<Identity[]> {
  // index: auth_identities_user
  const rows = await tx
    .select({ provider: authIdentities.provider, subject: authIdentities.subject })
    .from(authIdentities)
    .where(eq(authIdentities.userId, userId));
  const identities = rows.map(({ provider, subject }): Identity => {
    if (!isIdentityProvider(provider)) {
      throw new PermanentJobError('An identity names an unknown provider.');
    }
    return { kind: 'subject', provider, subject: plainIdentity(userId, subject) };
  });
  // index: users_pkey
  const [user] = await tx.select({ email: users.email }).from(users).where(eq(users.id, userId));
  if (user !== undefined && user.email !== null) {
    identities.push({ kind: 'email', email: plainIdentity(userId, user.email) });
  }
  return identities;
}

type Ban = { reason: SuspendedReason; requestedAt: Date | null };

// Why the account's identity is banned; null when it is not. A legal hold comes first and bans for
// good: it leaves the suspension of a `deleting` account to this job (D-407), and that can be one for
// age, whose ban ends. Without a hold a suspension carries its reason, one without is recorded as
// `other`; one that is itself a late ban bans nothing. The row is locked, so a suspension being written
// is waited for and one after this finds no account.
async function banOf(tx: Tx, userId: string): Promise<Ban | null> {
  // index: users_pkey
  const [user] = await tx.execute<{
    suspended_at: string | Date | null;
    suspended_reason: string | null;
    requested_at: string | Date | null;
  }>(
    sql`select u.suspended_at, u.suspended_reason, u.deletion_requested_at as requested_at
        from users u where u.id = ${userId}::uuid for update of u`,
    'objects',
  );
  if (user === undefined) {
    return null;
  }
  const requestedAt = user.requested_at === null ? null : new Date(user.requested_at);
  // index: legal_holds_user
  const [hold] = await tx
    .select({ id: legalHolds.id })
    .from(legalHolds)
    .where(and(eq(legalHolds.userId, userId), eq(legalHolds.status, 'active')))
    .limit(1);
  if (hold !== undefined) {
    return { reason: 'legal', requestedAt };
  }
  if (user.suspended_at === null) {
    return null;
  }
  const reason = SuspendedReasonSchema.parse(user.suspended_reason ?? 'other');
  const late = await isLateBan(tx, { userId, reason, at: new Date(user.suspended_at) });
  return late ? null : { reason, requestedAt };
}

// The identities a ban named before, under any key of the ring.
async function bannedBefore(
  ctx: JobContext,
  tx: Tx,
  identities: readonly Identity[],
): Promise<Set<Identity>> {
  const hashes = new Map(
    identities.flatMap((identity) =>
      keyedHashCandidates(ctx.keys, identity).map((hash) => [hash, identity] as const),
    ),
  );
  // index: banned_identities primary key
  const rows = await tx
    .select({ hash: bannedIdentities.identityHash })
    .from(bannedIdentities)
    .where(inArray(bannedIdentities.identityHash, [...hashes.keys()]));
  return new Set(rows.flatMap(({ hash }) => hashes.get(hash) ?? []));
}

// The accounts made with these identities since the deletion was asked for, which the ban would
// have refused. A held identity is free for a new account (D-1079), so there can be one. An older
// account is not theirs to lose, an admin's is an admin's to decide, and one that is being deleted
// goes as it is.
async function newerAccounts(
  tx: Tx,
  userId: string,
  identities: readonly Identity[],
  requestedAt: Date,
): Promise<{ id: string }[]> {
  const subjects = identities.filter((identity) => identity.kind === 'subject');
  const emails = identities.flatMap((identity) =>
    identity.kind === 'email' ? [identity.email] : [],
  );
  // index: users_email_key, auth_identities_pkey, users_pkey
  return tx.execute<{ id: string }>(
    sql`select u.id from users u
        where u.id in (
            select id from users where email = any(${sql.param(emails)}::text[])
            union
            select ai.user_id from auth_identities ai
            join unnest(${sql.param(subjects.map(({ provider }) => provider))}::text[],
                        ${sql.param(subjects.map(({ subject }) => subject))}::text[])
              as k (provider, subject) on k.provider = ai.provider and k.subject = ai.subject)
          and u.id <> ${userId}::uuid and u.role = 'user' and u.status = 'active'
          and u.created_at >= ${requestedAt.toISOString()}::timestamptz
        order by u.id for update of u`,
    'objects',
  );
}

// Suspends one of them for the ban's reason and does nothing else to it, whatever the reason: the
// address may be another person's by now. No notice is queued; it reads its state as any suspended
// account does, and an admin can restore it.
async function suspendNewer(
  ctx: JobContext,
  tx: Tx,
  userId: string,
  reason: SuspendedReason,
): Promise<void> {
  const at = ctx.now();
  // index: users_pkey
  await tx
    .update(users)
    .set({ status: 'suspended', suspendedAt: at, suspendedReason: reason })
    .where(eq(users.id, userId));
  const adminActionId = await recordLateBan(tx, { userId, reason, at });
  await notifyCounterparts(tx, userId, ctx.enqueue);
  await ctx.enqueue(
    'replay.log',
    { kind: 'user_suspended', targetId: userId, adminActionId, reason },
    { tx },
  );
}

/**
 * Bans the identities of a suspended or legally held account in the transaction that deletes it:
 * the keyed hash of each sign-in identity and of the address, nothing in clear. Then suspends every
 * account made with one of them since the deletion was asked for. Call it before the account's rows
 * go and before any other `users` row is locked. Counts only; nothing is logged here.
 */
export async function banIdentities(ctx: JobContext, tx: Tx, userId: string): Promise<BanCounts> {
  const identities = await identitiesOf(tx, userId);
  if (identities.length === 0) {
    return NOTHING;
  }
  await lockIdentityHashes(
    tx,
    identities.flatMap((identity) => keyedHashCandidates(ctx.keys, identity)),
  );
  const ban = await banOf(tx, userId);
  if (ban === null) {
    return NOTHING;
  }
  // One banned before this was refused since then, so no newer account was made with it but one
  // this step has already dealt with, which an admin may have restored.
  const known = await bannedBefore(ctx, tx, identities);
  // One for age, which ends, gives way to one for good, and never the other way.
  const inserted = await tx
    .insert(bannedIdentities)
    .values(
      identities.map((identity) => ({
        identityHash: keyedHash(ctx.keys, identity),
        kind: identity.kind,
        reason: ban.reason,
      })),
    )
    .onConflictDoUpdate({
      target: bannedIdentities.identityHash,
      set: { reason: ban.reason },
      setWhere: sql`${bannedIdentities.reason} = 'under_18' and excluded.reason <> 'under_18'`,
    })
    .returning({ identityHash: bannedIdentities.identityHash });
  const fresh = identities.filter((identity) => !known.has(identity));
  const newer =
    ban.requestedAt === null ? [] : await newerAccounts(tx, userId, fresh, ban.requestedAt);
  for (const account of newer) {
    await suspendNewer(ctx, tx, account.id, ban.reason);
  }
  return { banned: inserted.length, bannedAccounts: newer.length };
}
