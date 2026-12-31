import { TREE_PIECE_INLINE_BYTES, storePieces } from '@citizenrun/messaging/server/protected';
import type {
  ChangeIn,
  CopyIn,
  CopyKey,
  InvitationIn,
  StartIn,
  TextIn,
} from '@citizenrun/messaging/server/protected';
import type { Tx } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { protectedOf } from './host.ts';
import { refused } from './refusals.ts';
import type {
  ProtectedChangeBody,
  ProtectedCopyBody,
  ProtectedStartBody,
  ProtectedTextBody,
} from './wire.ts';

// Between the words of the wire and the bytes of the store.

export const bytesOf = (text: string): Buffer => Buffer.from(text, 'base64url');
export const textOf = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64url');

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** An id from a path; what is none is 404 like an id that nobody has. */
export function idOf(text: string): string {
  if (!UUID_PATTERN.test(text)) {
    throw new ApiError('not_found');
  }
  return text.toLowerCase();
}

/** The keys of a sealed copy, one for each on the list. */
export const keysIn = (keys: ProtectedCopyBody['keys']): CopyKey[] =>
  keys.map(({ to, sealed }) => ({ to: to.toLowerCase(), sealed: bytesOf(sealed) }));

/** The keys of a sealed copy that came beside an entry of the list; null: none. */
export const copyIn = (copy: ProtectedCopyBody | undefined): CopyIn =>
  copy === undefined ? null : { ...copy, keys: keysIn(copy.keys) };

export function textIn(body: ProtectedTextBody): TextIn {
  return { ...body, envelope: bytesOf(body.envelope) };
}

/**
 * The invitation of a change or a start, with the pieces of its tree stored. It comes before anything of
 * the chat is held, as pieces are held first everywhere.
 */
async function invitationIn(
  tx: Tx,
  deps: Deps,
  body: ProtectedChangeBody['invitation'],
  now: Date,
): Promise<InvitationIn | null> {
  if (body === null) {
    return null;
  }
  const pieces = protectedOf(deps).namePieces(body.pieces.map(bytesOf));
  if (pieces === null) {
    throw refused('too_large', now);
  }
  // Nobody would ever ask for a piece that the tree does not name.
  const named = new Set(body.tree);
  // The large ones are in the store of objects already.
  const wanted = pieces.filter(
    ({ hash, bytes }) => named.has(hash) && bytes.length <= TREE_PIECE_INLINE_BYTES,
  );
  await storePieces(tx, { pieces: wanted.map((piece) => ({ ...piece, objectKey: null })), now });
  return {
    welcome: bytesOf(body.welcome),
    roster: bytesOf(body.roster),
    tree: body.tree,
    devices: body.devices.map((one) => ({ ...one, secrets: bytesOf(one.secrets) })),
  };
}

/** The roster of a group that comes without an invitation; an older app says nothing of it. */
const rosterIn = (roster: string | null | undefined): Buffer | null =>
  roster == null ? null : bytesOf(roster);

export async function changeIn(
  tx: Tx,
  deps: Deps,
  body: ProtectedChangeBody,
  now: Date,
): Promise<ChangeIn> {
  const invitation = await invitationIn(tx, deps, body.invitation, now);
  return { ...body, change: bytesOf(body.change), invitation, roster: rosterIn(body.roster) };
}

export async function startIn(
  tx: Tx,
  deps: Deps,
  body: ProtectedStartBody,
  now: Date,
): Promise<StartIn> {
  // A new group has the epoch 0, and 1 once it has brought others in. Any other number is made up, and
  // everybody in the chat would have to live with it.
  if (body.epoch !== (body.invitation === null ? 0 : 1)) {
    throw refused('epoch_over', now);
  }
  const invitation = await invitationIn(tx, deps, body.invitation, now);
  const text = body.text === null ? null : textIn(body.text);
  return { ...body, invitation, text, roster: rosterIn(body.roster) };
}
