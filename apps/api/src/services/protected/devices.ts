import { chatIdentities, passkeys } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import {
  countPackages,
  holdDeviceOfSession,
  issueProofValue,
  readDeviceList,
  hasRecoveryKey,
  readDevices,
  readPairing,
} from '@citizenrun/messaging/server/protected';
import type { ActiveDevice, CopyIn, StoredList } from '@citizenrun/messaging/server/protected';
import { ApiError } from '@citizenrun/shared';
import { and, eq, sql } from 'drizzle-orm';
import { enqueueOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';
import { bytesOf, changeIn, copyIn, idOf, textOf } from './bytes.ts';
import { protectedOf, requirePart } from './host.ts';
import { countCopyVersion, countEntry, isFirstReturn } from './limits.ts';
import type { Signed } from './limits.ts';
import { deviceIdOf, isNamed } from './own-device.ts';
import { refused, refusedInChat, refusedOnList, writeProtected } from './refusals.ts';
import type { CheckedList } from './sayable.ts';
import { closeStoresOfRemoved, moveStoreDevice, noteStoreDevices } from './store-devices.ts';
import type {
  ProtectedDeviceList,
  ProtectedDevices,
  ProtectedEntryBody,
  ProtectedPackagesBody,
  ProtectedPairing,
  ProtectedPairingAnswerBody,
  ProtectedProofBody,
  ProtectedProofValue,
  ProtectedResetBody,
} from './wire.ts';

// The devices of an account: their signed list, their sign-ins, their packages and how a new one is let
// in. Every signature is checked by the module; what is said here is only who asks.

const personOf = (viewer: Viewer) => ({ accountId: viewer.userId, sessionId: viewer.sessionId });

/** The device this session belongs to, held; 403 device_not_active when there is none. */
export async function requireDevice(tx: Tx, viewer: Viewer): Promise<ActiveDevice> {
  const device = await holdDeviceOfSession(tx, personOf(viewer));
  if (device === null || !isNamed(viewer, device.id)) {
    throw new ApiError('device_not_active');
  }
  return device;
}

/** `proofs`: what the key log says of a contact. Of the own list a device asks the log itself. */
export function listAnswer(
  list: StoredList,
  proofs: Omit<ProtectedDeviceList, 'account' | 'identity' | 'entries'> = {
    proof: null,
    handleProof: null,
  },
): ProtectedDeviceList {
  const { account, identity, entries } = list;
  return { account, identity, entries: entries.map(textOf), ...proofs };
}

/** The own devices; 404 for an account that never had one. */
export async function readOwnDevices(deps: Deps, viewer: Viewer): Promise<ProtectedDevices> {
  const { accountId } = personOf(viewer);
  const list = await readDeviceList(deps.db, { accountId });
  if (list === null) {
    throw new ApiError('not_found');
  }
  const devices = await readDevices(deps.db, personOf(viewer));
  const isOwn = (device: string, isThis: boolean): boolean => isThis && isNamed(viewer, device);
  const own = devices.find(({ device, isThis }) => isOwn(device, isThis));
  return {
    ...listAnswer(list),
    devices: devices.map(({ device, deviceClass, lastSeenOn, isThis }) => ({
      device,
      deviceClass,
      lastSeenOn,
      isThis: isOwn(device, isThis),
    })),
    packagesLeft:
      own === undefined ? 0 : await countPackages(deps.db, own.device, deps.clock.now()),
    hasRecoveryKey: await hasRecoveryKey(deps.db, accountId),
  };
}

export async function giveProofValue(deps: Deps, viewer: Viewer): Promise<ProtectedProofValue> {
  const now = deps.clock.now();
  const { value, expiresAt } = await deps.db.transaction((tx) =>
    issueProofValue(tx, { ...personOf(viewer), now }),
  );
  return { value: textOf(value), session: viewer.sessionId, expiresAt: expiresAt.toISOString() };
}

/** Ties the session to the device that signed the value. A wrong answer uses the value up as well. */
export async function signInDevice(
  deps: Deps,
  viewer: Viewer,
  body: ProtectedProofBody,
): Promise<void> {
  const now = deps.clock.now();
  const answered = await deps.db.transaction(async (tx) => {
    const done = await protectedOf(deps).signInDevice(tx, {
      ...personOf(viewer),
      device: body.device,
      signature: bytesOf(body.signature),
      now,
    });
    await noteStoreDevices(tx, viewer.userId);
    return done;
  });
  if (!answered.ok) {
    throw refused(answered.code, now);
  }
}

const isNewVersion = (copy: CopyIn): boolean => copy !== null && copy.version > copy.from;

/** Whoever signed an entry has made as many versions of the key as a day allows. */
class TooManyVersions extends Error {}

async function countVersionOf(tx: Tx, viewer: Viewer, { by }: Signed, now: Date): Promise<void> {
  try {
    await countCopyVersion(tx, viewer.userId, by, now);
  } catch (error) {
    throw error instanceof ApiError ? new TooManyVersions() : error;
  }
}

/**
 * The entry that was just stored is written beside the backups too, in the same transaction (D-1200): a
 * restore from before it would bring a device back that was taken off.
 */
async function keepForRestore(deps: Deps, tx: Tx, accountId: string): Promise<void> {
  // index: chat_identities_current
  const [current] = await tx
    .select({ identity: chatIdentities.identity, number: chatIdentities.listNumber })
    .from(chatIdentities)
    .where(and(eq(chatIdentities.accountId, accountId), eq(chatIdentities.state, 'current')));
  if (current === undefined) {
    throw new Error('A list of devices was changed and is not there.');
  }
  const { number } = current;
  const identity = Buffer.from(current.identity).toString('hex');
  const entry = { kind: 'device_list', accountId, identity, number } as const;
  await enqueueOf(deps)('replay.log', entry, { tx });
}

/** What an entry of the list does to the stores of the browsers it names (D-1271). */
async function followStores(
  deps: Deps,
  tx: Tx,
  { userId: accountId, sessionId }: Viewer,
  change: { newest: CheckedList['newest']; isReset: boolean; now: Date },
): Promise<void> {
  const { newest, isReset, now } = change;
  const { action, device, by } = newest;
  if (action === 'replace') {
    await moveStoreDevice(tx, { accountId, from: by, to: device });
  }
  // Who takes off the very browser they are in deletes its chats there.
  if (isReset || (action === 'remove' && device !== by)) {
    const input = { accountId, sessionId, isFreshStart: isReset, now };
    await closeStoresOfRemoved(tx, input, enqueueOf(deps));
  }
  await noteStoreDevices(tx, accountId);
}

/**
 * A write that hands in an entry of the own list. It counts for the device that signed it once the
 * signature held, also when it is refused for something else after that; `isReset`: for the session. It never
 * waits for a key of the copy: after too many of them it is taken without, and the copy is due for one.
 */
async function writeEntry<T>(
  deps: Deps,
  viewer: Viewer,
  { isReset = false, copy }: { isReset?: boolean; copy: CopyIn },
  run: (store: ReturnType<typeof protectedOf>, tx: Tx, now: Date, copy: CopyIn) => Promise<T>,
  written?: Parameters<typeof writeProtected>[2],
): Promise<T> {
  const heard: { entry: Signed | 'reset' | null; newest: CheckedList['newest'] | null } = {
    entry: null,
    newest: null,
  };
  const hear = ({ devices, newest }: CheckedList): void => {
    const { by, action } = newest;
    heard.newest = newest;
    const isRemoval = action === 'remove' || action === 'recovery_remove';
    const signer = devices.find(({ device }) => device === by);
    const isByPasskey = signer?.deviceClass === 'recovery';
    heard.entry = isReset ? 'reset' : { by, isRemoval, isByPasskey };
  };
  const store = protectedOf(deps, viewer.userId, hear, isReset);
  try {
    return await writeProtected(
      deps,
      async (tx, now) => {
        const done = await run(store, tx, now, copy);
        await keepForRestore(deps, tx, viewer.userId);
        if (heard.newest !== null) {
          await followStores(deps, tx, viewer, { newest: heard.newest, isReset, now });
        }
        if (heard.entry !== null) {
          await countEntry(tx, viewer, heard.entry, now);
        }
        if (heard.entry !== null && heard.entry !== 'reset' && isNewVersion(copy)) {
          await countVersionOf(tx, viewer, heard.entry, now);
        }
        return done;
      },
      written,
    );
  } catch (error) {
    if (error instanceof TooManyVersions) {
      return writeEntry(deps, viewer, { isReset, copy: null }, run, written);
    }
    // Whoever only waits for the hour after a return uses up nothing, of theirs or of the account's.
    const isWaiting = error instanceof ApiError && error.code === 'wait_after_return';
    if (heard.entry !== null && !isWaiting) {
      // The refusal took the count with it.
      await countEntry(deps.db, viewer, heard.entry, deps.clock.now()).catch((over: unknown) => {
        if (!(over instanceof ApiError)) {
          throw over;
        }
      });
    }
    throw error;
  }
}

/** Whether this is a passkey of the account, for another one could never be proved here. */
async function hasPasskey(db: Db, userId: string, credentialId: string): Promise<boolean> {
  // index: passkeys_pkey
  const [row] = await db
    .select({ removedAt: passkeys.removedAt })
    .from(passkeys)
    .where(and(eq(passkeys.credentialId, credentialId), eq(passkeys.userId, userId)));
  return row?.removedAt === null;
}

export async function addEntry(
  deps: Deps,
  viewer: Viewer,
  { entry, expected, copy, passkey }: ProtectedEntryBody,
): Promise<number> {
  if (passkey !== undefined && !(await hasPasskey(deps.db, viewer.userId, passkey.credential))) {
    throw new ApiError('invalid_request');
  }
  const input = {
    ...personOf(viewer),
    entry: bytesOf(entry),
    expected,
    passkey:
      passkey === undefined
        ? null
        : { credential: bytesOf(passkey.credential), sealed: bytesOf(passkey.sealed) },
  };
  return writeEntry(deps, viewer, { copy: copyIn(copy) }, async (store, tx, now, keys) => {
    const added = await store.addEntry(tx, { ...input, copy: keys, now });
    if (!added.ok) {
      throw refusedOnList(added, now);
    }
    if ((await hasReturnedAt(tx, viewer.userId, now)) && (await isFirstReturn(tx, viewer, now))) {
      await tellByEmail(deps, tx, 'chats_returned', viewer.userId);
    } else if (await hasSetAsideAt(tx, viewer.userId, now)) {
      await tellByEmail(deps, tx, 'chats_copy_aside', viewer.userId);
    }
    return added.number;
  });
}

/**
 * Whether devices went off the list at `now`, which is the time of the running transaction. It is asked
 * after the write, which holds the list: before it another start may still be under way.
 */
async function hasRemovedAt(tx: Tx, accountId: string, now: Date): Promise<boolean> {
  // index: chat_devices_account_all
  const gone = await tx.execute<{ one: number }>(
    sql`select 1 as one from chat_devices
        where account_id = ${accountId}::uuid and status = 'removed'
          and removed_at = ${now.toISOString()}::timestamptz
        limit 1`,
    'objects',
  );
  return gone.length > 0;
}

/** Whether a device came back with a passkey at `now`, the time of the running transaction. */
async function hasReturnedAt(tx: Tx, accountId: string, now: Date): Promise<boolean> {
  // index: chat_identities_current
  const returned = await tx.execute<{ one: number }>(
    sql`select 1 as one from chat_identities
        where account_id = ${accountId}::uuid and state = 'current'
          and returned_at = ${now.toISOString()}::timestamptz`,
    'objects',
  );
  return returned.length > 0;
}

/** Whether the sealed copy was set aside at `now`, the time of the running transaction. */
async function hasSetAsideAt(tx: Tx, accountId: string, now: Date): Promise<boolean> {
  // index: chat_copies_aside
  const aside = await tx.execute<{ one: number }>(
    sql`select 1 as one from chat_copies
        where account_id = ${accountId}::uuid and state = 'aside'
          and aside_at = ${now.toISOString()}::timestamptz
        limit 1`,
    'objects',
  );
  return aside.length > 0;
}

const tellByEmail = (
  deps: Deps,
  tx: Tx,
  template: 'chats_fresh_start' | 'chats_copy_aside' | 'chats_returned',
  userId: string,
): Promise<unknown> => enqueueOf(deps)('notify.email', { template, userId }, { tx });

/**
 * A new identity, for somebody who has no device left. It needs a recent sign-in. Whoever had a device is
 * told by email (D-1208): those devices are signed out by now, so no screen could say it.
 */
export async function resetIdentity(
  deps: Deps,
  viewer: Viewer,
  { entry, copy }: ProtectedResetBody,
): Promise<void> {
  const input = {
    ...personOf(viewer),
    entry: bytesOf(entry),
    signedInAt: viewer.authenticatedAt,
  };
  await writeEntry(
    deps,
    viewer,
    { isReset: true, copy: copyIn(copy) },
    async (store, tx, now, keys) => {
      const done = await store.resetIdentity(tx, { ...input, copy: keys, now });
      if (!done.ok) {
        throw refusedOnList(done, now);
      }
      const { userId } = viewer;
      if (await hasRemovedAt(tx, userId, now)) {
        await tellByEmail(deps, tx, 'chats_fresh_start', userId);
      } else if (await hasSetAsideAt(tx, userId, now)) {
        await tellByEmail(deps, tx, 'chats_copy_aside', userId);
      }
    },
  );
}

export async function givePackages(
  deps: Deps,
  viewer: Viewer,
  packages: ProtectedPackagesBody['packages'],
): Promise<number> {
  return writeProtected(
    deps,
    async (tx, now) => {
      const stored = await protectedOf(deps).storePackages(tx, {
        device: await requireDevice(tx, viewer),
        // How long one is good stands in the package itself, whatever is said beside it.
        packages: packages.map(({ package: bytes, lastResort }) => ({
          package: bytesOf(bytes),
          lastResort,
        })),
        now,
      });
      if (!stored.ok) {
        throw refused(stored.code, now);
      }
      return stored.left;
    },
    { viewer, body: packages },
  );
}

export async function openPairing(
  deps: Deps,
  viewer: Viewer,
  body: { request: string; offer: string },
): Promise<{ expiresAt: string }> {
  await requirePart(deps, 'protected_linking');
  const input = { ...personOf(viewer), request: body.request, offer: bytesOf(body.offer) };
  return writeProtected(
    deps,
    async (tx, now) => {
      const opened = await protectedOf(deps).openPairing(tx, { ...input, now });
      if (!opened.ok) {
        throw refused(opened.code, now);
      }
      return { expiresAt: opened.expiresAt.toISOString() };
    },
    { viewer, body, of: 'session' },
  );
}

export async function readOwnPairing(
  deps: Deps,
  viewer: Viewer,
  request: string,
): Promise<ProtectedPairing> {
  await requirePart(deps, 'protected_linking');
  const now = deps.clock.now();
  const found = await readPairing(deps.db, { ...personOf(viewer), request: idOf(request), now });
  if (found === null) {
    throw new ApiError('not_found');
  }
  return {
    offer: textOf(found.offer),
    entries: found.entries.map(textOf),
    answer: found.answer === null ? null : textOf(found.answer),
    place: found.place,
  };
}

/** Lets the new device in and brings it into the own group: both, or neither. */
export async function answerPairing(
  deps: Deps,
  viewer: Viewer,
  request: string,
  body: ProtectedPairingAnswerBody,
): Promise<{ place: number }> {
  await requirePart(deps, 'protected_linking');
  const id = idOf(request);
  return writeEntry(
    deps,
    viewer,
    { copy: copyIn(body.copy) },
    async (store, tx, now, copy) => {
      // Before anything is stored that it brings.
      await deviceIdOf(tx, viewer);
      const change = await changeIn(tx, deps, body.ownChange, now);
      const alongside = async (own: { id: string; lists: number } | null): Promise<number> => {
        const device = await requireDevice(tx, viewer);
        if (own === null) {
          throw new ApiError('not_found');
        }
        const { id: queueId, lists } = own;
        const input = { queueId, device, change: { ...change, lists }, now };
        const stored = await store.storeChange(tx, input);
        if (!stored.ok) {
          throw refusedInChat(stored, now);
        }
        return stored.place;
      };
      const done = await store.approvePairing(tx, {
        ...personOf(viewer),
        request: id,
        entry: bytesOf(body.entry),
        expected: body.expected,
        answer: bytesOf(body.answer),
        lists: change.lists,
        alongside,
        copy,
        now,
      });
      if (!done.ok) {
        throw refusedOnList(done, now);
      }
      return { place: done.place };
    },
    { viewer, body },
  );
}
