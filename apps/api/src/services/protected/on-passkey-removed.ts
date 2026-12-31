import type { Tx } from '@citizenrun/db';

type OnPasskeyRemoved = (
  tx: Tx,
  input: { userId: string; credentialId: string; now: Date },
) => Promise<void>;

/**
 * Called in the transaction that takes a passkey off its account, once `removed_at` is set. What is
 * sealed to the passkey is dealt with here; there is nothing yet.
 */
export const onPasskeyRemoved: OnPasskeyRemoved = () => Promise.resolve();
