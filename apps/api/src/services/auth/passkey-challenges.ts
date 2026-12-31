import { authChallenges } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { ApiError, PASSKEY_CHALLENGE_TTL_MS, newId } from '@citizenrun/shared';
import type { PasskeyPurpose } from '@citizenrun/shared';
import { randomToken, sha256Hex } from '@citizenrun/shared/crypto';
import { and, eq, gt, isNull } from 'drizzle-orm';
import type { Platform } from '../../middleware/session.ts';

const kindOf = (purpose: PasskeyPurpose): string => `passkey_${purpose}`;

// A challenge that can still be answered: of this purpose and, where it is bound to one, this session.
function usable(input: {
  challenge: string;
  purpose: PasskeyPurpose;
  sessionId: string | null;
  now: Date;
}) {
  return and(
    eq(authChallenges.secretHash, sha256Hex(input.challenge)),
    eq(authChallenges.kind, kindOf(input.purpose)),
    input.sessionId === null
      ? isNull(authChallenges.sessionId)
      : eq(authChallenges.sessionId, input.sessionId),
    isNull(authChallenges.usedAt),
    gt(authChallenges.expiresAt, input.now),
  );
}

/** Issues a challenge that is good once, for a few minutes, for one purpose; only its hash is stored. */
export async function issuePasskeyChallenge(
  db: Db | Tx,
  input: {
    purpose: PasskeyPurpose;
    platform: Platform;
    sessionId: string | null;
    userHandle: Uint8Array | null;
    now: Date;
  },
): Promise<{ challenge: string; expiresAt: Date }> {
  const challenge = randomToken();
  const expiresAt = new Date(input.now.getTime() + PASSKEY_CHALLENGE_TTL_MS);
  await db.insert(authChallenges).values({
    id: newId(),
    kind: kindOf(input.purpose),
    secretHash: sha256Hex(challenge),
    sessionId: input.sessionId,
    platform: input.platform,
    passkeyHandle: input.userHandle,
    expiresAt,
  });
  return { challenge, expiresAt };
}

/** Throws `nonce_invalid` unless the challenge can still be answered; reads only. */
export async function requirePasskeyChallenge(
  db: Db | Tx,
  input: { challenge: string; purpose: PasskeyPurpose; sessionId: string | null; now: Date },
): Promise<void> {
  // index: auth_challenges_secret_hash_key
  const [row] = await db
    .select({ id: authChallenges.id })
    .from(authChallenges)
    .where(usable(input));
  if (row === undefined) {
    throw new ApiError('nonce_invalid');
  }
}

/**
 * Consumes the challenge in one statement, so that two answers never pass a read-then-update race, and
 * returns the handle it holds. Throws `nonce_invalid` when it cannot be answered any more.
 */
export async function consumePasskeyChallenge(
  tx: Tx,
  input: { challenge: string; purpose: PasskeyPurpose; sessionId: string | null; now: Date },
): Promise<Uint8Array | null> {
  // index: auth_challenges_secret_hash_key
  const [row] = await tx
    .update(authChallenges)
    .set({ usedAt: input.now })
    .where(usable(input))
    .returning({ handle: authChallenges.passkeyHandle });
  if (row === undefined) {
    throw new ApiError('nonce_invalid');
  }
  return row.handle;
}
