import { passkeys, sessions } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { and, eq, gt } from 'drizzle-orm';

/** A passkey that a session has just proved. `isRemoved`: it is off the account. */
export type ProvenPasskey = { credentialId: string; isRemoved: boolean };

const PROOF_MS = 5 * 60 * 1000;

/** The passkey touched in this session within the last minutes, or null. */
export async function passkeyProof(
  db: Db | Tx,
  { sessionId, now, withinMs = PROOF_MS }: { sessionId: string; now: Date; withinMs?: number },
): Promise<ProvenPasskey | null> {
  // index: sessions_pkey
  const [row] = await db
    .select({ credentialId: passkeys.credentialId, removedAt: passkeys.removedAt })
    .from(sessions)
    .innerJoin(
      passkeys,
      and(
        eq(passkeys.credentialId, sessions.passkeyCredentialId),
        eq(passkeys.userId, sessions.userId),
      ),
    )
    .where(
      and(
        eq(sessions.id, sessionId),
        gt(sessions.passkeyProvedAt, new Date(now.getTime() - withinMs)),
      ),
    );
  return row === undefined
    ? null
    : { credentialId: row.credentialId, isRemoved: row.removedAt !== null };
}
