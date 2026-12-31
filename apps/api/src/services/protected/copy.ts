import { randomUUID } from 'node:crypto';
import type { Db, Tx } from '@citizenrun/db';
import {
  COPY_WRITE_BYTES,
  readCopies,
  readCopyFronts,
  readCopyPieces,
  readHeldCopyPiece,
  readKeysOfCopy,
  readListOfCopy,
  readSigningKeys,
  removeCopyPieces,
  holdCopyPiece,
  settleCopyPiece,
  writeCopyPieces,
} from '@citizenrun/messaging/server/protected';
import type {
  CopyReader,
  NotWritten,
  StoredCopy,
  StoredCopyKey,
  StoredCopyPiece,
} from '@citizenrun/messaging/server/protected';
import type {
  ProtectedCopyArrivedBodySchema,
  ProtectedCopyPiecesBodySchema,
  ProtectedCopyRemovedBodySchema,
  ProtectedCopyUploadBodySchema,
} from '@citizenrun/messaging/schemas/protected';
import { ApiError } from '@citizenrun/shared';
import type { ProtectedFileTicket } from '@citizenrun/shared';
import { copyPieceKey } from '@citizenrun/shared/storage';
import { sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { Deps } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';
import { passkeyProof } from '../auth/passkey-proof.ts';
import { bytesOf, keysIn, textOf } from './bytes.ts';
import { hasArrived, linkTo, readObject, uploadOf } from './files.ts';
import { protectedOf, requirePart } from './host.ts';
import { countCopy, countCopyKey, countCopyVersion } from './limits.ts';
import { deviceIdOf } from './own-device.ts';
import { refusedInCopy, refusedOnList, writeProtected } from './refusals.ts';
import type {
  CopyKeysQuery,
  CopyPiecesQuery,
  ProtectedCopies,
  ProtectedCopyBody,
  ProtectedCopyFronts,
  ProtectedCopyKeys,
  ProtectedCopyPieces,
} from './wire.ts';

// The sealed copy of a person's chats, with which a new device gets the old ones. It is for a device on the
// person's list and for a session that has just proved the passkey, and no other session of the account hears
// anything of it. Neither a piece nor a key is ever logged.

/** Small pieces that come with one answer. */
const ANSWER_BYTES = 512 * 1024;
/** And front pieces beside one copy, of which there can be six. */
const FRONT_BYTES = 128 * 1024;

type Piece = ProtectedCopyPieces['pieces'][number];
type Front = z.infer<typeof ProtectedCopyArrivedBodySchema>['front'];

const frontIn = (front: Front) => ({ ...front, data: bytesOf(front.data) });

/** How long after a touch its passkey still gets the pieces, of which there can be many. They open nothing. */
const PIECES_AFTER_TOUCH_MS = 60 * 60 * 1000;

/** Uses up the touch of a session, which gives the key once. False: it was used before. */
async function useTouch(db: Db, sessionId: string, now: Date): Promise<boolean> {
  // index: sessions_pkey
  const used = await db.execute<{ one: number }>(
    sql`update sessions set passkey_copy_read_at = ${now.toISOString()}::timestamptz
        where id = ${sessionId}::uuid
          and (passkey_copy_read_at is null or passkey_copy_read_at < passkey_proved_at)
        returning 1 as one`,
    'objects',
  );
  return used.length > 0;
}

/**
 * Who asks: a proved passkey, a device, or one that has done both. 403 for anybody else. `of`: for the key
 * a touch counts once, for the keys of before some minutes, and for the pieces an hour.
 */
async function readersOf(
  deps: Deps,
  viewer: Viewer,
  of: 'key' | 'older keys' | 'pieces',
  now: Date,
): Promise<CopyReader[]> {
  const { sessionId } = viewer;
  const proven = await passkeyProof(deps.db, {
    ...{ sessionId, now },
    ...(of === 'pieces' ? { withinMs: PIECES_AFTER_TOUCH_MS } : {}),
  });
  if (proven === null || (of === 'key' && !(await useTouch(deps.db, sessionId, now)))) {
    return [{ device: await deviceIdOf(deps.db, viewer) }];
  }
  const passkey = { credential: bytesOf(proven.credentialId), isRemoved: proven.isRemoved };
  // Somebody who has just begun anew has a device by now, and the passkey for the copy of before.
  const device = await deviceIdOf(deps.db, viewer).catch((error: unknown) => {
    if (error instanceof ApiError) {
      return null;
    }
    throw error;
  });
  return device === null ? [passkey] : [passkey, { device }];
}

/** A copy, and which of those who ask opens it. */
type Opened = StoredCopy & { reader: CopyReader };

/** The copies these may open, each once, as the passkey opens it where it can. */
async function copiesFor(
  deps: Deps,
  { userId: accountId }: Viewer,
  readers: readonly CopyReader[],
  now: Date,
): Promise<Opened[]> {
  const found = new Map<string, Opened>();
  for (const reader of readers) {
    for (const copy of await readCopies(deps.db, { accountId, reader, now })) {
      // A passkey that went has only keys of before, where the device has the one of now.
      const other = found.get(copy.id);
      if (other === undefined || newestKey(other) < newestKey(copy)) {
        found.set(copy.id, { ...copy, reader });
      }
    }
  }
  // The one that counts comes first, whoever gave it.
  return [...found.values()].sort(
    (one, two) => Number(one.asideUntil !== null) - Number(two.asideUntil !== null),
  );
}

/** One of them, by its id. */
async function copyFor(
  deps: Deps,
  viewer: Viewer,
  id: string,
  of: 'older keys' | 'pieces',
  now: Date,
): Promise<Opened> {
  const copies = await copiesFor(deps, viewer, await readersOf(deps, viewer, of, now), now);
  const copy = copies.find((one) => one.id === id.toLowerCase());
  if (copy === undefined) {
    throw new ApiError('not_found');
  }
  return copy;
}

/** What was sealed after the newest key somebody has is not for them. */
const newestKey = ({ keys }: StoredCopy): number => keys[0]?.version ?? 0;

const keyAnswer = ({ version, to, sealed, until }: StoredCopyKey) => ({
  ...{ version, to },
  sealed: textOf(sealed),
  until: until?.toISOString() ?? null,
});

async function pieceAnswer(deps: Deps, piece: StoredCopyPiece, now: Date): Promise<Piece> {
  const { number, revision, key, bytes, data, objectKey } = piece;
  return {
    ...{ number, revision, key, bytes },
    data: data === null ? null : textOf(data),
    url: objectKey === null ? null : await linkTo(deps, objectKey, now),
  };
}

/** What signs for the passkey that was proved, also when there is no copy: it brings a device back. */
async function signingKeysFor(
  deps: Deps,
  { userId: accountId }: Viewer,
  readers: readonly CopyReader[],
  now: Date,
): Promise<ProtectedCopies['signingKeys']> {
  const proved = readers.find((reader) => 'credential' in reader);
  if (proved === undefined) {
    return [];
  }
  const { credential } = proved;
  const keys = await readSigningKeys(deps.db, { accountId, credential, now });
  return keys.map(({ id, sealed, until }) => ({
    ...{ id, sealed: textOf(sealed) },
    until: until?.toISOString() ?? null,
  }));
}

/** The copies the person can open here, with their keys. */
export async function readCopy(deps: Deps, viewer: Viewer): Promise<ProtectedCopies> {
  await requirePart(deps, 'protected_recovery');
  const now = deps.clock.now();
  const readers = await readersOf(deps, viewer, 'key', now);
  await countCopyKey(deps.db, viewer.userId, readers, now);
  const copies = await copiesFor(deps, viewer, readers, now);
  return {
    signingKeys: await signingKeysFor(deps, viewer, readers, now),
    copies: await Promise.all(
      copies.map(async (copy) => {
        const { id, version, highest, isDue, revisions, keys, moreKeys } = copy;
        const { updatedAt, asideUntil } = copy;
        const { fronts, more: moreFronts } = await readCopyFronts(deps.db, {
          ...{ copyId: id, upTo: newestKey(copy), before: null, bytes: FRONT_BYTES, now },
        });
        return {
          ...{ copy: id, version, highest, isDue, revisions, moreKeys, moreFronts },
          keys: keys.map(keyAnswer),
          fronts: await Promise.all(fronts.map((one) => pieceAnswer(deps, one, now))),
          updatedAt: updatedAt.toISOString(),
          asideUntil: asideUntil?.toISOString() ?? null,
          // The list of before is given out nowhere else.
          entries: asideUntil === null ? null : (await readListOfCopy(deps.db, id)).map(textOf),
        };
      }),
    ),
  };
}

/** The older keys of one of them. */
export async function readOlderKeys(
  deps: Deps,
  viewer: Viewer,
  { copy, before }: CopyKeysQuery,
): Promise<ProtectedCopyKeys> {
  await requirePart(deps, 'protected_recovery');
  const now = deps.clock.now();
  const { id: copyId, reader } = await copyFor(deps, viewer, copy, 'older keys', now);
  const input = { accountId: viewer.userId, reader, copyId, before, now };
  const { keys, more } = await readKeysOfCopy(deps.db, input);
  return { keys: keys.map(keyAnswer), more };
}

/** The older front pieces of one of them. */
export async function readOlderFronts(
  deps: Deps,
  viewer: Viewer,
  { copy, before }: CopyKeysQuery,
): Promise<ProtectedCopyFronts> {
  await requirePart(deps, 'protected_recovery');
  const now = deps.clock.now();
  const found = await copyFor(deps, viewer, copy, 'pieces', now);
  const { fronts, more } = await readCopyFronts(deps.db, {
    ...{ copyId: found.id, upTo: newestKey(found), before, bytes: ANSWER_BYTES, now },
  });
  return { fronts: await Promise.all(fronts.map((one) => pieceAnswer(deps, one, now))), more };
}

/** Pieces of one of them, the newest first. */
export async function readPiecesOfCopy(
  deps: Deps,
  viewer: Viewer,
  { copy, before, limit }: CopyPiecesQuery,
): Promise<ProtectedCopyPieces> {
  await requirePart(deps, 'protected_recovery');
  const now = deps.clock.now();
  const found = await copyFor(deps, viewer, copy, 'pieces', now);
  const { pieces, more } = await readCopyPieces(deps.db, {
    ...{ copyId: found.id, upTo: newestKey(found), before, limit },
    bytes: ANSWER_BYTES,
  });
  return { pieces: await Promise.all(pieces.map((one) => pieceAnswer(deps, one, now))), more };
}

/** Keys for everybody on the list without an entry: of a first copy, or the next ones of one that is there. */
export async function beginCopyOf(
  deps: Deps,
  viewer: Viewer,
  { version, from, keys }: ProtectedCopyBody,
): Promise<void> {
  await writeProtected(deps, async (tx, now) => {
    const deviceId = await deviceIdOf(tx, viewer);
    const input = { accountId: viewer.userId, deviceId, version, from, keys: keysIn(keys), now };
    const begun = await protectedOf(deps).startCopy(tx, input);
    if (!begun.ok) {
      throw refusedOnList(begun, now);
    }
    await countCopyVersion(tx, viewer.userId, deviceId, now);
  });
}

type Writer = Omit<Parameters<typeof writeCopyPieces>[1], 'pieces'>;

/** One write of a device, all of it or nothing. Which device it is, is asked again while the copy is held. */
async function writeCopy<T extends { ok: true }>(
  deps: Deps,
  viewer: Viewer,
  run: (tx: Tx, of: Writer) => Promise<T | NotWritten>,
  count?: (tx: Tx, written: T, now: Date) => Promise<void>,
): Promise<void> {
  await writeProtected(deps, async (tx, now) => {
    const deviceId = await deviceIdOf(tx, viewer);
    const written = await run(tx, {
      ...{ checks: deps.signatureChecks, accountId: viewer.userId, deviceId, now },
    });
    if (!written.ok) {
      throw refusedInCopy(written);
    }
    await count?.(tx, written, now);
  });
}

export async function writePieces(
  deps: Deps,
  viewer: Viewer,
  body: z.infer<typeof ProtectedCopyPiecesBodySchema>,
): Promise<void> {
  await requirePart(deps, 'protected_recovery');
  const pieces = body.pieces.map((piece) => ({ ...piece, data: bytesOf(piece.data) }));
  if (pieces.reduce((sum, { data }) => sum + data.length, 0) > COPY_WRITE_BYTES) {
    throw new ApiError('payload_too_large');
  }
  await writeCopy(
    deps,
    viewer,
    (tx, of) => writeCopyPieces(tx, { ...of, pieces }),
    (tx, written, now) => countCopy(tx, viewer.userId, written, now),
  );
}

/** A place for a large piece, and the leave to upload it. The piece before it counts until it is there. */
export async function holdPiece(
  deps: Deps,
  viewer: Viewer,
  number: number,
  { revision, key, bytes }: z.infer<typeof ProtectedCopyUploadBodySchema>,
): Promise<{ upload: ProtectedFileTicket['upload'] }> {
  await requirePart(deps, 'protected_recovery');
  const objectKey = copyPieceKey(randomUUID());
  const piece = { number, revision, key, bytes, id: randomUUID(), objectKey };
  await writeCopy(
    deps,
    viewer,
    (tx, of) => holdCopyPiece(tx, { ...of, ...piece }),
    (tx, written, now) => countCopy(tx, viewer.userId, written, now),
  );
  return { upload: await uploadOf(deps, objectKey, bytes) };
}

/** The bytes of a large piece, looked at once: whether they are what a device of the list has sealed. */
async function arrivedBytes(
  deps: Deps,
  { objectKey: key, bytes }: { objectKey: string; bytes: number },
): Promise<Uint8Array> {
  const data = (await hasArrived(deps, { key, bytes })) ? await readObject(deps, key) : null;
  if (data === null) {
    throw new ApiError('upload_invalid');
  }
  return data;
}

/** It is there, and the front piece names it. It was counted when its place was held. */
export async function settlePiece(
  deps: Deps,
  viewer: Viewer,
  number: number,
  { revision, front }: z.infer<typeof ProtectedCopyArrivedBodySchema>,
): Promise<void> {
  await requirePart(deps, 'protected_recovery');
  const deviceId = await deviceIdOf(deps.db, viewer);
  const by = { accountId: viewer.userId, deviceId, number, revision };
  const held = await readHeldCopyPiece(deps.db, by);
  // Without one the same request came before, or another device was faster: that is answered below.
  const data = held === null ? new Uint8Array(0) : await arrivedBytes(deps, held);
  await writeCopy(deps, viewer, (tx, of) =>
    settleCopyPiece(tx, { ...of, number, revision, data, front: frontIn(front) }),
  );
}

/** Takes pieces away whole. Neither the switch of the copy nor a limit of the day keeps a text in it. */
export async function removePieces(
  deps: Deps,
  viewer: Viewer,
  { numbers, front }: z.infer<typeof ProtectedCopyRemovedBodySchema>,
): Promise<void> {
  await writeCopy(deps, viewer, (tx, of) =>
    removeCopyPieces(tx, { ...of, numbers, front: frontIn(front) }),
  );
}
