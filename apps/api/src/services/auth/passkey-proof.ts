import { passkeys, sessions } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { PASSKEY_PROOF_MS } from '@citizenrun/shared';
import { and, eq, gt } from 'drizzle-orm';

/** Notes the touch of a passkey in its session, and nothing else: it is no new sign-in. */
export async function notePasskeyProof(
  tx: Tx,
  input: { sessionId: string; credentialId: string; now: Date },
): Promise<void> {
  // index: sessions_pkey
  await tx
    .update(sessions)
    .set({ passkeyCredentialId: input.credentialId, passkeyProvedAt: input.now })
    .where(eq(sessions.id, input.sessionId));
}

/**
 * The passkey touched in this session within `withinMs`, or null. `isRemoved` is read from the
 * passkey at this moment: a removed one opens what was set aside and sealed to it, and nothing else
 * (D-1231). Refreshing a session does not move the time of the touch, and using the proof does not end it.
 */
export async function passkeyProof(
  db: Db | Tx,
  input: { sessionId: string; now: Date; withinMs?: number },
): Promise<{ credentialId: string; isRemoved: boolean } | null> {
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
        eq(sessions.id, input.sessionId),
        gt(
          sessions.passkeyProvedAt,
          new Date(input.now.getTime() - (input.withinMs ?? PASSKEY_PROOF_MS)),
        ),
      ),
    );
  return row === undefined
    ? null
    : { credentialId: row.credentialId, isRemoved: row.removedAt !== null };
}
