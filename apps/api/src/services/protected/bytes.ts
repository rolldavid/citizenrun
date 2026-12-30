import { TREE_PIECE_INLINE_BYTES, storePieces } from '@citizenrun/messaging/server/protected';
import type {
  ChangeIn,
  InvitationIn,
  StartIn,
  TextIn,
} from '@citizenrun/messaging/server/protected';
import type { Tx } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { protectedOf } from './host.ts';
import { refused } from './refusals.ts';
import type { ProtectedChangeBody, ProtectedStartBody, ProtectedTextBody } from './wire.ts';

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
  // A tree of two people's devices is small: every piece stands in its row.
  if (pieces === null || pieces.some(({ bytes }) => bytes.length > TREE_PIECE_INLINE_BYTES)) {
    throw refused('too_large', now);
  }
  // Nobody would ever ask for a piece that the tree does not name.
  const named = new Set(body.tree);
  const wanted = pieces.filter(({ hash }) => named.has(hash));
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
