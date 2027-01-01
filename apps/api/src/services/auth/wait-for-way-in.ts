import { passkeys, users, waitingWaysIn } from '@citizenrun/db';
import type { NewWaitingWayInRow, Tx } from '@citizenrun/db';
import { ApiError, WAY_IN_WAIT_MS } from '@citizenrun/shared';
import type { ErrorCode, WaitForWayInBody } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import type { ApiEnv } from '../../env.ts';
import type { Viewer } from '../../middleware/session.ts';
import { hasOldOtherWay } from './confirmations.ts';
import { deleteChallenge, proveCode, requireFreeAddress } from './email-codes.ts';
import { consumePasskeyChallenge, requirePasskeyChallenge } from './passkey-challenges.ts';
import { checkRegistration } from './passkey-check.ts';
import { lockAccount, ofUser } from './passkeys.ts';
import { emailIdentityOf, isBanned, lockIdentity } from './resolve-identity.ts';
import { tellDevices } from './tell-devices.ts';
import { stillWaiting } from './waiting-way-in.ts';

type Way = Omit<NewWaitingWayInRow, 'userId' | 'sessionId' | 'startsAt' | 'createdAt'>;

/**
 * Writes the new way in down, to work in seven days, and tells every device. Whoever has another way that is
 * old enough signs in with it instead, and one new way waits at a time.
 */
async function store(
  deps: Deps,
  tx: Tx,
  input: { viewer: Viewer; way: Way; now: Date },
): Promise<void> {
  const { viewer, way, now } = input;
  const { userId, sessionId } = viewer;
  await lockAccount(tx, userId);
  const hasPasskey = (await tx.$count(passkeys, ofUser(userId))) > 0;
  if (!hasPasskey || (await hasOldOtherWay(tx, { userId, now }))) {
    throw new ApiError('recent_sign_in_required');
  }
  // index: waiting_ways_in_pkey
  const [waiting] = await tx
    .select({ startsAt: waitingWaysIn.startsAt })
    .from(waitingWaysIn)
    .where(eq(waitingWaysIn.userId, userId));
  if (waiting !== undefined) {
    throw stillWaiting(waiting.startsAt, now);
  }
  const startsAt = new Date(now.getTime() + WAY_IN_WAIT_MS);
  await tx.insert(waitingWaysIn).values({ ...way, userId, sessionId, startsAt, createdAt: now });
  await tellDevices(deps, tx, { userId, change: 'way_in_requested' });
}

/**
 * Asks for a new way in, for somebody who is signed in and has lost the only passkey. It needs no
 * sign-in, which they could not give, and so works only after seven days, in which any sign-in ends it
 * (D-1235, D-1241).
 */
export async function waitForWayIn(
  deps: Deps,
  env: ApiEnv,
  input: { body: WaitForWayInBody; viewer: Viewer; now: Date },
): Promise<void> {
  const { body, viewer, now } = input;
  if ('credential' in body) {
    const { challenge, credential, givesSecret } = body;
    const { sessionId } = viewer;
    // `add`: what a page from before `wait` asks for.
    const answered = { challenge, purpose: ['wait', 'add'], sessionId, now } as const;
    await requirePasskeyChallenge(deps.db, answered);
    const made = await checkRegistration(env, credential, challenge);
    await deps.db.transaction(async (tx) => {
      const userHandle = await consumePasskeyChallenge(tx, answered);
      await store(deps, tx, { viewer, way: { ...made, userHandle, givesSecret }, now });
    });
    return;
  }
  const refusal = await deps.db.transaction(async (tx): Promise<ErrorCode | null> => {
    const proved = await proveCode(deps, tx, { ...body, now });
    if ('refuse' in proved) {
      return proved.refuse;
    }
    const { email } = proved;
    const asked = emailIdentityOf(email);
    // Before the account's row (T-banned_identities).
    await lockIdentity(tx, asked, deps.keyRing);
    // index: users_pkey
    const [own] = await tx
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, viewer.userId))
      .for('update');
    if (own !== undefined && own.email !== null) {
      throw new ApiError('email_already_set');
    }
    await requireFreeAddress(tx, { userId: viewer.userId, email });
    await deleteChallenge(tx, proved.challengeId);
    if (await isBanned(tx, asked, deps.keyRing)) {
      return 'account_banned';
    }
    await store(deps, tx, { viewer, way: { email }, now });
    return null;
  });
  if (refusal !== null) {
    throw new ApiError(refusal);
  }
}
