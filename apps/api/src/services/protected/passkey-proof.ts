import type { Db, Tx } from '@citizenrun/db';

/** A passkey that a session has proved within the last minutes. `isRemoved`: it is off the account. */
export type ProvenPasskey = { credentialId: string; isRemoved: boolean };

/** Nobody signs in with a passkey yet, so no session has proved one. */
export function passkeyProof(
  _db: Db | Tx,
  _of: { sessionId: string; now: Date },
): Promise<ProvenPasskey | null> {
  return Promise.resolve(null);
}
