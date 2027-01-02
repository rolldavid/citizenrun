import { createHmac, timingSafeEqual } from 'node:crypto';
import { chatStoreKeys, chatStores, holdLiveSession, sessions, users } from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import { PROTECTED_LIMITS } from '@citizenrun/messaging/protected';
import {
  givePart,
  mayEndAsker,
  openStore,
  readStoresAside,
  sessionsForYes,
} from '@citizenrun/messaging/server/protected';
import type { GivenPart, PartKeys, StoreAside } from '@citizenrun/messaging/server/protected';
import { ApiError } from '@citizenrun/shared';
import { and, desc, eq, gt, inArray } from 'drizzle-orm';
import { enqueueOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import type { BrowserName } from '../../lib/browser-name.ts';
import type { Viewer } from '../../middleware/session.ts';
import { deleteSession } from '../auth/sessions.ts';
import { writeProtected } from './refusals.ts';
import { noteStoreDevices } from './store-devices.ts';
import type {
  ProtectedStoreEndBody,
  ProtectedStoreOpenBody,
  ProtectedStorePartBody,
} from './wire.ts';

// The server's part of the key with which a browser keeps private chats. It opens nothing by itself, it is
// stored nowhere, and it is in no log. Where no key of the server is set nobody gets a part, and a browser
// that needs one stays closed: it deletes nothing for that.

const partKeysOf = ({ env: { chatStoreKeys } }: Deps): PartKeys | null =>
  chatStoreKeys === null
    ? null
    : {
        newest: chatStoreKeys.length,
        keyOf: (version) => chatStoreKeys[version - 1] ?? null,
      };

/** The version of a key that browsers were sealed with, while the server has none under that number. */
async function missingKey(deps: Deps, asked: number | null): Promise<number | null> {
  // index: chat_store_keys_pkey
  const [row] = await deps.db
    .select({ version: chatStoreKeys.version })
    .from(chatStoreKeys)
    .where(asked === null ? undefined : eq(chatStoreKeys.version, asked))
    .orderBy(desc(chatStoreKeys.version))
    .limit(1);
  return row?.version ?? null;
}

const TELL_ONCE_SECONDS = 6 * 60 * 60;

/**
 * Whether the key under this number is the one it was when a browser first asked for it. With another one
 * every chat under it would stay closed, and new browsers would be sealed with the wrong one: so they wait,
 * and an email says so. Everything else of the server goes on.
 */
async function requireSameKey(deps: Deps, version: number, key: Uint8Array): Promise<void> {
  const proof = createHmac('sha256', key).update('private chats, which key this is\0').digest();
  const read = async () =>
    // index: chat_store_keys_pkey
    (await deps.db.select().from(chatStoreKeys).where(eq(chatStoreKeys.version, version)))[0];
  let known = await read();
  if (known === undefined) {
    await deps.db.insert(chatStoreKeys).values({ version, proof }).onConflictDoNothing();
    known = await read();
  }
  if (known !== undefined && timingSafeEqual(Buffer.from(known.proof), proof)) {
    return;
  }
  return refuseKey(deps, version);
}

/** The browsers under this key wait, and an email says so, once in a while. */
async function refuseKey(deps: Deps, version: number): Promise<never> {
  deps.logger.error('protected.store_key_changed', { version });
  await enqueueOf(deps)(
    'ops.alert',
    { kind: 'store_key_changed', values: { version } },
    { throttle: { seconds: TELL_ONCE_SECONDS, key: `store_key_changed:${String(version)}` } },
  ).catch(() => {
    deps.logger.warn('protected.alert_failed', {});
  });
  throw new ApiError('protected_paused');
}

type Aside = { state: 'aside'; until: string | null; canBeLetIn?: true };
type PartOfStore = Extract<GivenPart, { state: 'open' }> | Aside | { state: 'over' | 'none' };

/**
 * The part for a store of this account. The account and then the session are held meanwhile, in the order in
 * which signing out everywhere takes them, so a store that asks at the same moment is either set aside with
 * the others or refused. The part comes from the server's key, the account and the store alone (D-1240), so no
 * session of an account that is being deleted may ask for one.
 */
export async function partOfStore(
  deps: Deps,
  { userId, sessionId }: Viewer,
  { store, version, isFirst }: ProtectedStorePartBody,
  browser: BrowserName | null,
): Promise<PartOfStore> {
  const keys = partKeysOf(deps);
  const asked = version ?? keys?.newest ?? null;
  const key = asked === null ? null : (keys?.keyOf(asked) ?? null);
  if (keys === null || asked === null || key === null) {
    const missing = await missingKey(deps, asked);
    return missing === null ? { state: 'none' } : refuseKey(deps, missing);
  }
  await requireSameKey(deps, asked, key);
  const now = deps.clock.now();
  return deps.db.transaction(async (tx) => {
    // index: users_pkey
    await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('no key update');
    if (!(await holdLiveSession(tx, { sessionId, userId }))) {
      throw new ApiError('unauthenticated');
    }
    const of = { accountId: userId, sessionId, store };
    const given = await givePart(tx, keys, { ...of, version, isFirst, browser, now });
    await noteStoreDevices(tx, userId);
    if (given.state === 'open') return given;
    return given.state === 'aside' ? asideOf(tx, { ...of, now }) : { state: given.state };
  });
}

/**
 * What is said beside chats that stay closed: until when a yes opens them, null where there is no end because
 * one has opened them before, and whether another device of this person is signed in now that can say yes.
 */
async function asideOf(
  tx: Tx,
  input: { accountId: string; sessionId: string; store: string; now: Date },
): Promise<Aside> {
  const { accountId, store, now } = input;
  // index: chat_stores_pkey
  const [own] = await tx
    .select({
      device: chatStores.deviceId,
      asideAt: chatStores.asideAt,
      openedAt: chatStores.openedAt,
    })
    .from(chatStores)
    .where(and(eq(chatStores.accountId, accountId), eq(chatStores.id, store)));
  const asideAt = own?.openedAt === null ? own.asideAt : null;
  const until =
    asideAt === null
      ? null
      : new Date(asideAt.getTime() + PROTECTED_LIMITS.storeAsideSeconds * 1_000).toISOString();
  const all = await sessionsForYes(tx, { ...input, device: own?.device ?? null });
  if (all.length === 0) return { state: 'aside', until };
  // A session that has run out stays in the table for a while. index: sessions_pkey
  const [one] = await tx
    .select({ id: sessions.id })
    .from(sessions)
    .where(and(inArray(sessions.id, all), gt(sessions.expiresAt, now)))
    .limit(1);
  return { state: 'aside', until, ...(one === undefined ? {} : { canBeLetIn: true }) };
}

/** Who waits for a yes, for a device on the list: a row for each session that lives, and when it signed in. */
export const storesAside = (
  deps: Deps,
  { userId, sessionId }: Viewer,
): Promise<(StoreAside & { isMine: boolean; signedInAt: Date })[]> =>
  deps.db.transaction(async (tx) => {
    const waiting = await readStoresAside(tx, {
      ...{ accountId: userId, sessionId, now: deps.clock.now() },
    });
    // index: sessions_pkey
    const began = await tx
      .select({ id: sessions.id, at: sessions.createdAt })
      .from(sessions)
      .where(
        inArray(
          sessions.id,
          waiting.map(({ session }) => session),
        ),
      );
    const signedIn = new Map(began.map(({ id, at }) => [id, at]));
    return waiting.flatMap((one) => {
      const signedInAt = signedIn.get(one.session);
      return signedInAt === undefined
        ? []
        : [{ ...one, signedInAt, isMine: one.session === sessionId }];
    });
  });

/** A device of the list says that a browser of theirs asks in this session. No other session gets anything. */
export async function giveStoreBack(
  deps: Deps,
  { userId, sessionId }: Viewer,
  store: string,
  { session }: ProtectedStoreOpenBody,
): Promise<void> {
  const now = deps.clock.now();
  const done = await deps.db.transaction(async (tx) => {
    if (!(await holdLiveSession(tx, { sessionId: session, userId }))) {
      return { ok: false, code: 'not_found' } as const;
    }
    return openStore(tx, { accountId: userId, sessionId, store, forSession: session, now });
  });
  if (!done.ok) {
    throw new ApiError(done.code);
  }
}

/**
 * A device of the list says no to a browser that asks: the session it asks in is logged out, as one is from
 * another device, and its private chats stay closed. The row of that session is held first, as with a yes, so
 * of the two one alone counts.
 */
export const endStoreAsker = (
  deps: Deps,
  { userId, sessionId }: Viewer,
  store: string,
  { session }: ProtectedStoreEndBody,
): Promise<void> =>
  writeProtected(deps, async (tx, now) => {
    // index: sessions_pkey
    const [held] = await tx
      .select({ id: sessions.id })
      .from(sessions)
      .where(and(eq(sessions.id, session), eq(sessions.userId, userId)))
      .for('update');
    if (held === undefined) {
      throw new ApiError('not_found');
    }
    const may = await mayEndAsker(tx, {
      ...{ accountId: userId, sessionId, store, ofSession: session, now },
    });
    if (!may.ok) {
      throw new ApiError(may.code);
    }
    await deleteSession(tx, session, { isClosed: true, tells: true, enqueue: enqueueOf(deps) });
  });
