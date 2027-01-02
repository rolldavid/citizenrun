import { randomUUID } from 'node:crypto';
import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  TREE_PIECE_INLINE_BYTES,
  holdPieces,
  storePieces,
} from '@citizenrun/messaging/server/protected';
import { ApiError, SEALED_FILE_LINK_SECONDS } from '@citizenrun/shared';
import { treePieceKey } from '@citizenrun/shared/storage';
import type { Deps } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';
import { bytesOf } from './bytes.ts';
import { requireDevice } from './devices.ts';
import { groupsOpen, protectedOf } from './host.ts';
import { refused, writeProtected } from './refusals.ts';
import type { ProtectedTreesBody } from './wire.ts';

// The pieces of a group's tree. Small ones stand in the table; larger ones, which only a group has, lie in
// the store of objects. They are public to the group: whoever joins holds the whole against what the
// welcome names. Neither a link nor a key is ever logged.

const PIECE_TYPE = 'application/octet-stream';
/** Pieces that go to the store at the same time. */
const AT_ONCE = 8;

/**
 * Puts the large pieces of a request into the store of objects, before anything of the chat is held. One
 * that is there already is not sent again. What no chat names goes after a day, and an object without a
 * row with the weekly sweep.
 */
export async function keepLargePieces(
  deps: Deps,
  sent: { pieces: readonly string[]; tree?: readonly string[] } | null,
): Promise<void> {
  if (sent === null) {
    return;
  }
  const now = deps.clock.now();
  const pieces = protectedOf(deps).namePieces(sent.pieces.map(bytesOf));
  if (pieces === null) {
    throw refused('too_large', now);
  }
  // Nobody would ever ask for a piece that the tree does not name.
  const named = sent.tree === undefined ? null : new Set(sent.tree);
  const large = pieces.filter(
    ({ hash, bytes }) => bytes.length > TREE_PIECE_INLINE_BYTES && named?.has(hash) !== false,
  );
  if (large.length === 0) {
    return;
  }
  if (!(await groupsOpen(deps))) {
    throw refused('too_large', now);
  }
  const { missing } = await deps.db.transaction((tx) =>
    holdPieces(
      tx,
      large.map(({ hash }) => hash),
      now,
    ),
  );
  const wanted = new Set(missing);
  const { client, bucket } = deps.storage.media;
  const kept: ((typeof large)[number] & { objectKey: string })[] = [];
  const left = large.filter(({ hash }) => wanted.delete(hash));
  for (let from = 0; from < left.length; from += AT_ONCE) {
    kept.push(
      ...(await Promise.all(
        left.slice(from, from + AT_ONCE).map(async (piece) => {
          const objectKey = treePieceKey(randomUUID());
          await client.send(
            new PutObjectCommand({
              Bucket: bucket,
              Key: objectKey,
              Body: piece.bytes,
              ContentType: PIECE_TYPE,
            }),
          );
          return { ...piece, objectKey };
        }),
      )),
    );
  }
  await deps.db.transaction((tx) => storePieces(tx, { pieces: kept, now }));
}

/** Pieces of a tree that go ahead of the start or the change that names them. Only groups are that large. */
export async function givePieces(
  deps: Deps,
  viewer: Viewer,
  body: ProtectedTreesBody,
): Promise<void> {
  if (!(await groupsOpen(deps))) {
    throw new ApiError('protected_paused');
  }
  await writeProtected(
    deps,
    async (tx, now) => {
      await requireDevice(tx, viewer);
      const pieces = protectedOf(deps).namePieces(body.pieces.map(bytesOf)) ?? [];
      const small = pieces.filter(({ bytes }) => bytes.length <= TREE_PIECE_INLINE_BYTES);
      await storePieces(tx, { pieces: small.map((piece) => ({ ...piece, objectKey: null })), now });
    },
    { viewer, body, before: () => keepLargePieces(deps, body) },
  );
}

/** Where a device that joins fetches a large piece, for a while. */
export async function linkOfPiece(deps: Deps, objectKey: string): Promise<string> {
  const { client, bucket } = deps.storage.media;
  const object = new GetObjectCommand({
    Bucket: bucket,
    Key: objectKey,
    ResponseContentType: PIECE_TYPE,
    ResponseContentDisposition: 'attachment',
    ResponseCacheControl: 'private, no-store',
  });
  const valid = { expiresIn: SEALED_FILE_LINK_SECONDS, signingDate: deps.clock.now() };
  return getSignedUrl(client, object, valid);
}
