import { users, visibleUser } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { ApiError, LIMITS } from '@citizenrun/shared';
import type { OfferHelpResponse } from '@citizenrun/shared';
import { and, eq, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { enqueueOf, flagsOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';
import { checkDailyLimit, countInTurn } from '../limits/daily-limits.ts';
import { openHelpThread } from '../messages/help-thread.ts';
import { canReceiveOffers } from './eligibility.ts';
import { pairConversationIds } from './list-help-offers.ts';

// E-HELP-01: "I'll help" (D-483). The offer is always recorded; the thread is
// L-help-thread's; one notice per pair per 30 days (`help_offers.notified_at`). The notice payload
// holds the two user ids only.

const DAY_MS = 24 * 60 * 60 * 1000;

const t = alias(users, 't');

type OfferState = { standing: boolean; exists: boolean };

/** Whether the viewer's offer to the candidate stands, and whether any row of the pair exists. */
async function offerState(db: Db | Tx, viewerId: string, candidateId: string): Promise<OfferState> {
  // index: help_offers_pkey
  const [row] = await db.execute<{ withdrawn: boolean }>(
    sql`select withdrawn_at is not null as withdrawn from help_offers
        where user_id = ${viewerId}::uuid and candidate_user_id = ${candidateId}::uuid`,
    'objects',
  );
  return { standing: row !== undefined && !row.withdrawn, exists: row !== undefined };
}

/** The answer to an offer that already stands: the current state, the thread untouched (PC3C-28). */
async function standingAnswer(
  db: Db | Tx,
  viewerId: string,
  candidateId: string,
): Promise<OfferHelpResponse> {
  const conversations = await pairConversationIds(db, viewerId, [candidateId]);
  return { offered: true, conversationId: conversations.get(candidateId) ?? null };
}

/** E-HELP-01: records the viewer's offer to the candidate and opens or continues the thread. */
export async function offerHelp(
  deps: Deps,
  viewer: Viewer,
  candidateId: string,
): Promise<OfferHelpResponse> {
  const viewerId = viewer.userId;
  const now = deps.clock.now();
  // 1. The target is visible (a blocked pair is 404), not the viewer, and can receive offers.
  // index: users_pkey
  const [target] = await deps.db
    .select({ id: t.id })
    .from(t)
    .where(and(eq(t.id, candidateId), visibleUser(viewerId, t)));
  if (target === undefined) {
    throw new ApiError('not_found');
  }
  if (
    candidateId === viewerId ||
    !(await canReceiveOffers(deps.db, flagsOf(deps), candidateId, now))
  ) {
    throw new ApiError('help_not_available');
  }
  // 2. A standing offer answers the current state.
  const state = await offerState(deps.db, viewerId, candidateId);
  if (state.standing) {
    return standingAnswer(deps.db, viewerId, candidateId);
  }
  // 3. The count, the offer, the thread and the notice, in one transaction.
  const flags = await flagsOf(deps).readAhead();
  return deps.db.transaction(async (tx): Promise<OfferHelpResponse> => {
    await countInTurn(tx, viewerId);
    // The daily limit counts offers made; a re-offer of a withdrawn row adds none (PC3C-27).
    if (!(await offerState(tx, viewerId, candidateId)).exists) {
      const allowed = await checkDailyLimit(tx, 'helpOffers', viewer, now);
      if (!allowed.ok) {
        throw new ApiError('daily_limit_reached', { retryAfterSeconds: allowed.retryAfterSeconds });
      }
    }
    // index: help_offers_pkey
    const recorded = await tx.execute<{ notifiedAt: string | null }>(
      sql`insert into help_offers (user_id, candidate_user_id, created_at)
          values (${viewerId}::uuid, ${candidateId}::uuid, ${now.toISOString()}::timestamptz)
          on conflict (user_id, candidate_user_id) do update set withdrawn_at = null
            where help_offers.withdrawn_at is not null
          returning to_char(notified_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
            as "notifiedAt"`,
      'objects',
    );
    const offer = recorded[0];
    if (offer === undefined) {
      // A concurrent request already made the offer stand.
      return standingAnswer(tx, viewerId, candidateId);
    }
    // L-help-thread reads notified_at before it is updated below (PC3C-26).
    const { conversationId } = await openHelpThread(
      tx,
      { offererId: viewerId, candidateId, now },
      { flags },
    );
    const notifiedAt = offer.notifiedAt === null ? null : new Date(offer.notifiedAt);
    if (
      notifiedAt === null ||
      notifiedAt.getTime() < now.getTime() - LIMITS.helpNoticePerPairDays * DAY_MS
    ) {
      // index: help_offers_pkey
      await tx.execute(
        sql`update help_offers set notified_at = ${now.toISOString()}::timestamptz
            where user_id = ${viewerId}::uuid and candidate_user_id = ${candidateId}::uuid`,
      );
      await enqueueOf(deps)(
        'notify.event',
        { event: 'help_offer', userId: viewerId, candidateUserId: candidateId },
        { tx },
      );
    }
    return { offered: true, conversationId };
  });
}
