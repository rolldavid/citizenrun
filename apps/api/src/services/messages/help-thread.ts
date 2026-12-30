import { emitEvent, insertMessage, users } from '@citizenrun/db';
import type { FlagsAhead, Tx } from '@citizenrun/db';
import { LIMITS, createI18n, decideStart, isNewAccount, newId } from '@citizenrun/shared';
import { eq, sql } from 'drizzle-orm';
import { countInTurn } from '../limits/daily-limits.ts';
import { canStartConversation } from './lookup.ts';
import { startCounts } from './queries.ts';
import { readableState } from './readable.ts';
import { insertPair, lockPair } from './start.ts';
import type { PairRow } from './start.ts';

// L-help-thread: the conversation an "I'll help" offer opens (D-483). The offer itself is
// recorded by the caller; this decides only the thread. Nothing here logs, and no job is enqueued
// for the fixed message (P-01): the candidate's alert is the grouped help_offer notification.

const DAY_MS = 24 * 60 * 60 * 1000;

// The API's own catalog instance; the fixed message is rendered in the offerer's locale.
let serverI18n: ReturnType<typeof createI18n> | null = null;

function fixedMessage(locale: string): string {
  serverI18n ??= createI18n({ lng: 'en' });
  return serverI18n.t('messages:helpOffer.firstMessage', { lng: locale });
}

/** Whether the offer's last notice is missing or older than the one-per-pair window. */
function noticeDue(notifiedAt: Date | null, now: Date): boolean {
  return (
    notifiedAt === null ||
    notifiedAt.getTime() < now.getTime() - LIMITS.helpNoticePerPairDays * DAY_MS
  );
}

/** Posts the fixed message from the offerer as a delivered message, with events E-01. */
async function postFixedMessage(
  tx: Tx,
  args: { conversationId: string; offererId: string; candidateId: string; locale: string },
): Promise<void> {
  const { conversationId, offererId, candidateId } = args;
  const id = newId();
  // The message-body module moves the conversation's last_* columns.
  const inserted = await insertMessage(tx, {
    id,
    conversationId,
    senderId: offererId,
    body: fixedMessage(args.locale),
    uploadId: null,
    mediaKey: null,
    sharedType: null,
    sharedId: null,
    status: 'sent',
  });
  if (!inserted.inserted) {
    throw new Error('A new message id was already stored.');
  }
  // The offerer's own read marker, as the send core moves it.
  // index: conversation_members_pkey
  await tx.execute(
    sql`update conversation_members set last_read_id = greatest(last_read_id, ${id}::uuid)
        where conversation_id = ${conversationId}::uuid and user_id = ${offererId}::uuid`,
  );
  // E-01: a message sent into an active conversation.
  await emitEvent(tx, { u: offererId, t: 'message', c: conversationId, m: id });
  await emitEvent(tx, { u: offererId, t: 'unread' });
  await emitEvent(tx, { u: candidateId, t: 'message', c: conversationId, m: id });
  await emitEvent(tx, { u: candidateId, t: 'unread' });
}

/** The thread an existing pair row gets (the rows of L-help-thread with a pair row). */
async function onExistingPair(
  tx: Tx,
  pair: PairRow,
  args: {
    offererId: string;
    candidateId: string;
    notifiedAt: Date | null;
    now: Date;
    locale: string;
  },
): Promise<{ conversationId: string | null }> {
  const post = () =>
    postFixedMessage(tx, {
      conversationId: pair.id,
      offererId: args.offererId,
      candidateId: args.candidateId,
      locale: args.locale,
    });
  switch (pair.status) {
    case 'active':
      // A re-offer within the window (after a withdrawal) posts nothing.
      if (noticeDue(args.notifiedAt, args.now)) {
        await post();
      }
      return { conversationId: pair.id };
    case 'request':
      // Started by either side: the offer makes it active.
      // index: conversations_pkey
      await tx.execute(sql`update conversations set status = 'active' where id = ${pair.id}::uuid`);
      await post();
      return { conversationId: pair.id };
    case 'declined':
      // Either side's decline stands: the offer is recorded with no message.
      return { conversationId: null };
  }
}

/**
 * L-help-thread: opens or continues the pair's conversation for an offer the caller has recorded
 * (and whose target it has checked), before the offer's `notified_at` is updated. Returns the
 * conversation id, or null when no thread exists or was made. Reads no state rule.
 */
export async function openHelpThread(
  tx: Tx,
  input: { offererId: string; candidateId: string; now: Date },
  ctx: { flags: FlagsAhead },
): Promise<{ conversationId: string | null }> {
  const { offererId, candidateId, now } = input;
  // 1. The kill switch.
  if (!(await ctx.flags.isOn('dms_open'))) {
    return { conversationId: null };
  }
  // 2. The pair row, locked, and the offer's last notice, read before the caller changes it.
  let pair = await lockPair(tx, offererId, candidateId);
  // An offer writes a readable message, and there is none once private messages are encrypted ones.
  if ((await readableState(tx)) !== 'taken') {
    return { conversationId: null };
  }
  // index: help_offers_pkey
  const [offer] = await tx.execute<{ notifiedAt: string | null }>(
    sql`select to_char(notified_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
               as "notifiedAt"
        from help_offers
        where user_id = ${offererId}::uuid and candidate_user_id = ${candidateId}::uuid`,
    'objects',
  );
  const notifiedAt =
    offer?.notifiedAt === null || offer?.notifiedAt === undefined
      ? null
      : new Date(offer.notifiedAt);
  // index: users_pkey
  const [offerer] = await tx
    .select({ createdAt: users.createdAt, locale: users.locale })
    .from(users)
    .where(eq(users.id, offererId));
  if (offerer === undefined) {
    throw new Error('The offerer has no users row.');
  }
  const args = { offererId, candidateId, notifiedAt, now, locale: offerer.locale };
  if (pair === null) {
    await countInTurn(tx, offererId);
    pair = await lockPair(tx, offererId, candidateId);
  }
  if (pair !== null) {
    return onExistingPair(tx, pair, args);
  }
  // 3. No pair row: the one start rule (INV-26), with no request step.
  const facts = await canStartConversation(tx, { viewerId: offererId, recipientId: candidateId });
  if (facts.recipient !== 'visible' || facts.policy === null || facts.mode === 'not_allowed') {
    return { conversationId: null };
  }
  const counts = await startCounts(tx, { viewerId: offererId, now });
  const decided = decideStart({
    dmsOpen: true,
    recipient: 'visible',
    policy: facts.policy,
    recipientFollowsSender: facts.recipientFollowsSender,
    senderIsNew: isNewAccount(offerer.createdAt, now),
    conversationsStartedLast24h: counts.conversationsStartedLast24h,
    hiddenOrBlockedLast24h: counts.hiddenOrBlockedLast24h,
  });
  if (!decided.ok) {
    // L-01 to L-06 reached: the offer stands with no thread.
    return { conversationId: null };
  }
  const insertedId = await insertPair(tx, {
    viewerId: offererId,
    userId: candidateId,
    status: 'active',
  });
  if (insertedId === null) {
    // The candidate started a conversation at the same moment: continue with that row.
    pair = await lockPair(tx, offererId, candidateId);
    if (pair === null) {
      throw new Error('A pair row that conflicted on insert is gone.');
    }
    return onExistingPair(tx, pair, args);
  }
  await postFixedMessage(tx, {
    conversationId: insertedId,
    offererId,
    candidateId,
    locale: offerer.locale,
  });
  return { conversationId: insertedId };
}
