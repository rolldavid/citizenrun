import { outlastsAgeFinding, users } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import type { AccountDeletionView, Logger, RecordAgeSignalBody } from '@citizenrun/shared';
import { eq, sql } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import { enqueueOf } from '../../deps.ts';
import type { Platform } from '../../middleware/session.ts';
import { startAccountDeletion } from './delete-account.ts';

/** What a store age signal did: an adult record, or a minor's suspension and deletion. */
export type AgeSignalOutcome = { kind: 'adult' } | { kind: 'minor'; deletion: AccountDeletionView };

/**
 * E-ME-12 (CTL-71, D-492): records a store age signal. A web client answers 400 (a browser has no
 * store signal). `adult` replaces the age record with the store's. `under_18` and `under_13`
 * suspend the account with the reason `under_18`, unless a suspension of its own stands and keeps its
 * reason and its time (outlastsAgeFinding), mark it deleting and enqueue account.delete and
 * the replay-log entry `user_suspended` in one transaction (`skipDeferral` only for `under_13`),
 * then log `account.age_minor` with the band. For `under_13` the row and the entry also say so,
 * until the row is deleted. Nothing else of the signal is stored or logged (D-350).
 */
export async function recordAgeSignal(
  deps: Deps,
  input: {
    userId: string;
    body: RecordAgeSignalBody;
    platform: Platform;
    now: Date;
    logger: Logger;
  },
): Promise<AgeSignalOutcome> {
  const { userId, body, platform, now, logger } = input;
  if (platform === 'web') {
    throw new ApiError('invalid_request', { fields: { result: 'not_allowed' } });
  }

  if (body.result === 'adult') {
    // A record with no signal is replaced by the store's.
    await deps.db
      .update(users)
      .set({
        ageMethod: 'store_signal',
        ageResult: 'adult',
        ageSourceTier: body.sourceTier,
        ageCheckedAt: now,
      })
      .where(eq(users.id, userId));
    return { kind: 'adult' };
  }

  const band = body.result;
  const enqueue = enqueueOf(deps);
  const deletion = await deps.db.transaction(async (tx) => {
    // index: users_pkey
    const [user] = await tx
      .select({
        id: users.id,
        suspendedAt: users.suspendedAt,
        suspendedReason: users.suspendedReason,
      })
      .from(users)
      .where(eq(users.id, userId))
      .for('update');
    const stands = user !== undefined && (await outlastsAgeFinding(tx, user));
    // Set before the deletion mark: the deletion job reads suspended_at. A suspension the account has
    // already keeps its reason and its time.
    await tx
      .update(users)
      .set({
        ...(stands ? {} : { suspendedAt: now, suspendedReason: 'under_18' }),
        // The finding itself, for a deletion that is restarted or restored (D-492).
        under13: sql`${users.under13} or ${band === 'under_13'}::boolean`,
      })
      .where(eq(users.id, userId));
    const view = await startAccountDeletion(tx, enqueue, {
      userId,
      skipDeferral: band === 'under_13',
      isByOwner: false,
    });
    // D-469: the suspension enters the replay log in this transaction, so a rollback leaves no
    // entry. No admin acted, so no admin_actions row is written and the id is null. The reason is
    // `under_18` for both minor bands, whatever stands on the row: it starts the deletion again.
    await enqueue(
      'replay.log',
      {
        kind: 'user_suspended',
        targetId: userId,
        adminActionId: null,
        reason: 'under_18',
        ...(band === 'under_13' ? { under13: true } : {}),
      },
      { tx },
    );
    return view;
  });
  logger.warn('account.age_minor', { userId, band });
  return { kind: 'minor', deletion };
}
