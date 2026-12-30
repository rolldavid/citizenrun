import type { Db, Tx } from '@citizenrun/db';
import {
  countPackages,
  holdDeviceOfSession,
  issueProofValue,
  readDeviceList,
  readDevices,
  readPairing,
} from '@citizenrun/messaging/server/protected';
import type { ActiveDevice, StoredList } from '@citizenrun/messaging/server/protected';
import { ApiError } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';
import { bytesOf, changeIn, idOf, textOf } from './bytes.ts';
import { protectedOf } from './host.ts';
import { countInChat } from './limits.ts';
import { refused, refusedInChat, writeProtected } from './refusals.ts';
import type {
  ProtectedDeviceList,
  ProtectedDevices,
  ProtectedPackagesBody,
  ProtectedPairing,
  ProtectedPairingAnswerBody,
  ProtectedProofBody,
  ProtectedProofValue,
} from './wire.ts';

// The devices of an account: their signed list, their sign-ins, their packages and how a new one is let
// in. Every signature is checked by the module; what is said here is only who asks.

const personOf = (viewer: Viewer) => ({ accountId: viewer.userId, sessionId: viewer.sessionId });

/** The device this session belongs to, held; 403 device_not_active when there is none. */
export async function requireDevice(tx: Tx, viewer: Viewer): Promise<ActiveDevice> {
  const device = await holdDeviceOfSession(tx, personOf(viewer));
  if (device === null) {
    throw new ApiError('device_not_active');
  }
  return device;
}

/** The same for a read, which holds nothing. */
export async function deviceIdOf(db: Db, viewer: Viewer): Promise<string> {
  // index: chat_devices_session
  const [row] = await db.execute<{ id: string }>(
    sql`select id from chat_devices
        where session_id = ${viewer.sessionId}::uuid and account_id = ${viewer.userId}::uuid
          and status = 'active'`,
    'objects',
  );
  if (row === undefined) {
    throw new ApiError('device_not_active');
  }
  return row.id;
}

/** The proofs of the public log are null while there is none. */
export function listAnswer(list: StoredList): ProtectedDeviceList {
  const { account, identity, entries } = list;
  return { account, identity, entries: entries.map(textOf), proof: null, handleProof: null };
}

/** The own devices; 404 for an account that never had one. */
export async function readOwnDevices(deps: Deps, viewer: Viewer): Promise<ProtectedDevices> {
  const { accountId } = personOf(viewer);
  const list = await readDeviceList(deps.db, { accountId });
  if (list === null) {
    throw new ApiError('not_found');
  }
  const devices = await readDevices(deps.db, personOf(viewer));
  const own = devices.find(({ isThis }) => isThis);
  return {
    ...listAnswer(list),
    devices: devices.map(({ device, deviceClass, lastSeenOn, isThis }) => ({
      device,
      deviceClass,
      lastSeenOn,
      isThis,
    })),
    packagesLeft:
      own === undefined ? 0 : await countPackages(deps.db, own.device, deps.clock.now()),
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
  const answered = await deps.db.transaction((tx) =>
    protectedOf(deps).signInDevice(tx, {
      ...personOf(viewer),
      device: body.device,
      signature: bytesOf(body.signature),
      now,
    }),
  );
  if (!answered.ok) {
    throw refused(answered.code, now);
  }
}

export async function addEntry(
  deps: Deps,
  viewer: Viewer,
  body: { entry: string; expected: number },
): Promise<number> {
  const input = { ...personOf(viewer), entry: bytesOf(body.entry), expected: body.expected };
  return writeProtected(deps, async (tx, now) => {
    const added = await protectedOf(deps).addEntry(tx, { ...input, now });
    if (!added.ok) {
      throw refused(added.code, now);
    }
    return added.number;
  });
}

/** A new identity, for somebody who has no device left. It needs a recent sign-in. */
export async function resetIdentity(deps: Deps, viewer: Viewer, entry: string): Promise<void> {
  const input = { ...personOf(viewer), entry: bytesOf(entry), signedInAt: viewer.authenticatedAt };
  await writeProtected(deps, async (tx, now) => {
    const done = await protectedOf(deps).resetIdentity(tx, { ...input, now });
    if (!done.ok) {
      throw refused(done.code, now);
    }
  });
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
        packages: packages.map(({ package: bytes, lastResort, expiresAt }) => ({
          package: bytesOf(bytes),
          lastResort,
          expiresAt: new Date(expiresAt * 1000),
        })),
        now,
      });
      if (!stored.ok) {
        throw refused(stored.code, now);
      }
      return stored.left;
    },
    { userId: viewer.userId, body: packages },
  );
}

export async function openPairing(
  deps: Deps,
  viewer: Viewer,
  body: { request: string; offer: string },
): Promise<{ expiresAt: string }> {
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
    { userId: viewer.userId, body: body },
  );
}

export async function readOwnPairing(
  deps: Deps,
  viewer: Viewer,
  request: string,
): Promise<ProtectedPairing> {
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
  const store = protectedOf(deps, viewer.userId);
  const id = idOf(request);
  return writeProtected(
    deps,
    async (tx, now) => {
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
          throw refusedInChat(stored.code, now);
        }
        await countInChat(tx, queueId, 'change', now);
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
        now,
      });
      if (!done.ok) {
        throw refused(done.code, now);
      }
      return { place: done.place };
    },
    { userId: viewer.userId, body: body },
  );
}
