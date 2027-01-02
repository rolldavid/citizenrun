import { authChallenges, authIdentities, passkeys, settleStores, users } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { WAY_IN_WAIT_MS, newId } from '@citizenrun/shared';
import { addressRef, readNotMe, wayRef } from '@citizenrun/shared/crypto';
import type { KeyRing, NotMeLink } from '@citizenrun/shared/crypto';
import { and, eq, inArray, min, ne, or, sql } from 'drizzle-orm';
import { enqueueOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import { onPasskeyRemoved } from '../protected/on-passkey-removed.ts';
import { addressSince } from './confirmations.ts';
import { ofUser } from './passkeys.ts';
import { deleteAllSessions } from './sessions.ts';
import { endWaitingWayIn } from './waiting-way-in.ts';

// The link "This wasn't me" in the email about a new way in (D-1251): its button takes off every way
// that is new, and ends every session. Who reads the mailbox of the account may do that without a sign-in.

/** How long after the press the page may ask for codes of its own. */
export const NOT_ME_CODES_MS = 60 * 60 * 1000;

// Kept for longer than any link works, so that none works twice.
const USED_KEPT_MS = 10 * 24 * 60 * 60 * 1000;

export type Way = { kind: 'passkey' | 'google' | 'apple' | 'email'; createdAt: Date };
type HeldWay = Way & { id: string };

/**
 * What the page shows: what the button takes off, that it is done, or that the link is over. `stays`: every
 * way that signs in after the press (D-1257).
 */
export type NotMeView =
  { state: 'ask'; ways: Way[]; stays: Way[] } | { state: 'done'; stays: Way[] } | { state: 'gone' };

const GONE = { state: 'gone' } as const;

/**
 * What a link is about, or null. For an hour longer where it was used, so that the page keeps its word
 * after the press of somebody who came late.
 */
function readLink(
  ring: KeyRing,
  token: string,
  now: Date,
): { link: NotMeLink; isOver: boolean } | null {
  const link = readNotMe(ring, token, now);
  if (link !== null) {
    return { link, isOver: false };
  }
  const late = readNotMe(ring, token, new Date(now.getTime() - NOT_ME_CODES_MS));
  return late === null ? null : { link: late, isOver: true };
}

/** Whether `token` is a link of ours, used or not: only what is none counts against who sends it. */
export function isNotMeLink(ring: KeyRing, token: string, now: Date): boolean {
  return readLink(ring, token, now) !== null;
}

// When the link was used, or null.
async function usedAt(db: Db | Tx, link: NotMeLink): Promise<Date | null> {
  // index: auth_challenges_secret_hash_key
  const [row] = await db
    .select({ usedAt: authChallenges.usedAt })
    .from(authChallenges)
    .where(and(eq(authChallenges.secretHash, link.id), eq(authChallenges.kind, 'not_me')));
  return row?.usedAt ?? null;
}

const isFresh = (at: Date, now: Date): boolean => at.getTime() > now.getTime() - NOT_ME_CODES_MS;

// The account of the link while its address is still the one the email went to.
function isItsAccount(
  link: NotMeLink,
  own: { email: string | null; status: string } | undefined,
): own is { email: string; status: string } {
  return (
    own !== undefined &&
    own.status !== 'deleting' &&
    own.email !== null &&
    addressRef(own.email) === link.address
  );
}

const shown = (ways: readonly HeldWay[]): Way[] =>
  ways.map(({ kind, createdAt }) => ({ kind, createdAt }));

// The ways of the account, oldest first. `going`: every one that came after the address and whose seven days
// are not over, and the one of the link; `stays`: the others.
async function waysOf(
  db: Db | Tx,
  input: { link: NotMeLink; email: string; now: Date },
): Promise<{ going: HeldWay[]; stays: HeldWay[] }> {
  const { link, email, now } = input;
  const { userId } = link;
  // index: auth_identities_user
  const [address] = await db
    .select({ at: min(authIdentities.createdAt) })
    .from(authIdentities)
    .where(
      and(
        eq(authIdentities.userId, userId),
        eq(authIdentities.email, email),
        or(eq(authIdentities.provider, 'email'), eq(authIdentities.emailVerified, true)),
      ),
    );
  const since = address?.at ?? null;
  const isNew = (way: { createdAt: Date; agesFrom: Date | null; ref: string }): boolean =>
    way.createdAt.getTime() > (since?.getTime() ?? 0) &&
    (way.agesFrom === null ||
      way.agesFrom.getTime() > now.getTime() - WAY_IN_WAIT_MS ||
      way.ref === link.way);
  // index: passkeys_user
  const keys = await db
    .select({
      id: passkeys.credentialId,
      createdAt: passkeys.createdAt,
      agesFrom: passkeys.agesFrom,
    })
    .from(passkeys)
    .where(ofUser(userId));
  // index: auth_identities_user
  const providers = await db
    .select({
      kind: authIdentities.provider,
      id: authIdentities.subject,
      createdAt: authIdentities.createdAt,
      agesFrom: authIdentities.agesFrom,
    })
    .from(authIdentities)
    .where(and(eq(authIdentities.userId, userId), ne(authIdentities.provider, 'email')));
  const all = [
    ...keys.map((key) => ({ ...key, kind: 'passkey' as const, ref: wayRef(key.id) })),
    ...providers.map((row) => ({
      ...row,
      kind: row.kind === 'google' ? ('google' as const) : ('apple' as const),
      ref: wayRef(row.kind),
    })),
  ];
  const inOrder = (ways: readonly HeldWay[]): HeldWay[] =>
    ways
      .map(({ kind, id, createdAt }) => ({ kind, id, createdAt }))
      .sort((one, other) => one.createdAt.getTime() - other.createdAt.getTime());
  const own = since === null ? [] : [{ kind: 'email' as const, id: email, createdAt: since }];
  return {
    going: inOrder(all.filter(isNew)),
    stays: inOrder([...own, ...all.filter((way) => !isNew(way))]),
  };
}

// That the button was pressed, with what signs in since. Nothing is new any more, so all that is left stays.
async function doneWith(
  db: Db | Tx,
  link: NotMeLink,
  own: { email: string | null; status: string } | undefined,
  now: Date,
): Promise<Extract<NotMeView, { state: 'done' }>> {
  if (!isItsAccount(link, own)) {
    return { state: 'done', stays: [] };
  }
  const { going, stays } = await waysOf(db, { link, email: own.email, now });
  return { state: 'done', stays: shown([...stays, ...going]) };
}

/** What the page of a link shows. Changes nothing: mail programs open links by themselves. */
export async function viewNotMe(
  deps: Deps,
  input: { token: string; now: Date },
): Promise<NotMeView> {
  const { token, now } = input;
  const read = readLink(deps.keyRing, token, now);
  if (read === null) {
    return GONE;
  }
  const { link, isOver } = read;
  const used = await usedAt(deps.db, link);
  // index: users_pkey
  const [own] = await deps.db
    .select({ email: users.email, status: users.status })
    .from(users)
    .where(eq(users.id, link.userId));
  if (used !== null) {
    return isFresh(used, now) ? doneWith(deps.db, link, own, now) : GONE;
  }
  if (isOver || !isItsAccount(link, own)) {
    return GONE;
  }
  const { going, stays } = await waysOf(deps.db, { link, email: own.email, now });
  return { state: 'ask', ways: shown(going), stays: shown(stays) };
}

/**
 * The button of the page, all of it in one transaction that holds the account's row first: takes off the
 * new ways, ends every session, and a way that waits where the address was old when that was asked for
 * (D-1257), and lets codes reach an address that had bounced, which the press has just shown to be read.
 * Of the browsers with private chats, those known only since the new way are closed, and those that a fresh
 * start closed since open again (D-1265). From then on Google and Apple join the account only when its owner, signed in, connects them. The address
 * stays, so a way in is always left. Good once: a press that fails has used nothing up.
 */
export async function pressNotMe(
  deps: Deps,
  input: { token: string; now: Date },
): Promise<Exclude<NotMeView, { state: 'ask' }>> {
  const { token, now } = input;
  const read = readLink(deps.keyRing, token, now);
  if (read === null) {
    return GONE;
  }
  const { link, isOver } = read;
  const { userId } = link;
  const result = await deps.db.transaction(async (tx) => {
    // index: users_pkey
    const [own] = await tx
      .select({ email: users.email, status: users.status })
      .from(users)
      .where(eq(users.id, userId))
      .for('update');
    const used = await usedAt(tx, link);
    if (used !== null) {
      return isFresh(used, now) ? doneWith(tx, link, own, now) : GONE;
    }
    if (isOver || !isItsAccount(link, own)) {
      return GONE;
    }
    await tx.insert(authChallenges).values({
      id: newId(),
      kind: 'not_me',
      secretHash: link.id,
      userId,
      usedAt: now,
      expiresAt: new Date(now.getTime() + USED_KEPT_MS),
      createdAt: now,
    });
    const since = await addressSince(tx, { userId, address: own.email, now });
    await endWaitingWayIn(tx, { userId, since, now });
    const { going } = await waysOf(tx, { link, email: own.email, now });
    const keys = going.filter(({ kind }) => kind === 'passkey').map(({ id }) => id);
    if (keys.length > 0) {
      // index: passkeys_pkey
      await tx.update(passkeys).set({ removedAt: now }).where(inArray(passkeys.credentialId, keys));
      for (const credentialId of keys) {
        await onPasskeyRemoved(tx, { userId, credentialId, now });
      }
    }
    for (const { kind, id } of going) {
      if (kind !== 'passkey') {
        // index: auth_identities_pkey
        await tx
          .delete(authIdentities)
          .where(and(eq(authIdentities.provider, kind), eq(authIdentities.subject, id)));
      }
    }
    // index: users_pkey
    await tx
      .update(users)
      .set({
        emailStatus: sql`case ${users.emailStatus} when 'complained' then 'complained' else 'ok' end`,
        linksProviders: false,
      })
      .where(eq(users.id, userId));
    await deleteAllSessions(tx, userId, {
      isClosed: true,
      reason: 'way_in_removed',
      tells: true,
      enqueue: enqueueOf(deps),
    });
    const [first] = going;
    if (first !== undefined) {
      await settleStores(tx, { accountId: userId, since: first.createdAt }, enqueueOf(deps));
    }
    return { ...(await doneWith(tx, link, own, now)), removed: going.length };
  });
  if ('removed' in result) {
    const { removed, ...done } = result;
    deps.logger.info('auth.not_me', { userId, removed });
    return done;
  }
  return result;
}

/**
 * The link that was pressed within the hour by who asks for a code to `email`, or null. Its codes have a
 * count of their own, which nobody else can use up.
 */
export async function pressedLinkOf(
  deps: Deps,
  input: { token: string | null; userId: string; email: string; now: Date },
): Promise<string | null> {
  const { token, userId, email, now } = input;
  const read = token === null ? null : readLink(deps.keyRing, token, now);
  if (read === null || read.link.userId !== userId || read.link.address !== addressRef(email)) {
    return null;
  }
  const used = await usedAt(deps.db, read.link);
  return used !== null && isFresh(used, now) ? read.link.id : null;
}
