import type { Tx } from '@citizenrun/db';
import { endPasskey } from '@citizenrun/messaging/server/protected';
import { bytesOf } from './bytes.ts';

/**
 * A passkey is off the account. It opens what the sealed copy of the chats holds now for thirty days, and
 * nothing that is written after that, whether or not the list of the chats was told.
 */
export const onPasskeyRemoved = (
  tx: Tx,
  { userId, credentialId, now }: { userId: string; credentialId: string; now: Date },
): Promise<void> => endPasskey(tx, { accountId: userId, credential: bytesOf(credentialId), now });
