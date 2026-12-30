import { countInvitationsSent } from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import {
  ApiError,
  FIRST_CONTACTS_PER_DAY,
  decideExisting,
  decideStart,
  isNewAccount,
  newId,
} from '@citizenrun/shared';
import type {
  DmPolicy,
  StartConversationBody,
  StartConversationResponse,
} from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';
import { countInTurn } from '../limits/daily-limits.ts';
import { firstContactWait } from '../limits/first-contacts.ts';
import { canStartConversation } from './lookup.ts';
import { requestCounts, startCounts } from './queries.ts';
import type { StartCounts } from './queries.ts';
import { buildConversationViews, loadConversationForViewer } from './read.ts';
import { refuseReadable } from './readable.ts';
import {
  ConcurrentRepeatError,
  assertNotWrittenMeanwhile,
  checkMessageId,
  existingHelpGate,
  findRepeat,
  messageViewFor,
  normaliseMessageInput,
  planFromExisting,
  requireDmsOpen,
  requireShareable,
  directKinds,
  runSendCore,
  startLimitRetryAfter,
} from './send.ts';
import type { SendPlan } from './send.ts';

// E-MSG-02: the first message to a user, into a new conversation or the pair's existing one. Nothing
// here logs: never the body, the upload key, the keyword result or the shared item's id.

const DAY_MS = 24 * 60 * 60 * 1000;

export type PairRow = {
  id: string;
  status: 'active' | 'request' | 'declined';
  requestedBy: string;
  declinedAt: Date | null;
};

/** The pair's conversation id, or null; the pair is ordered in SQL. */
async function pairConversationId(deps: Deps, viewerId: string, userId: string) {
  // index: conversations_pair_key
  const [row] = await deps.db.execute<{ id: string }>(
    sql`select id from conversations
        where user_a = least(${viewerId}::uuid, ${userId}::uuid)
          and user_b = greatest(${viewerId}::uuid, ${userId}::uuid)`,
    'objects',
  );
  return row?.id ?? null;
}

/** The pair row, locked for this transaction, or null. */
export async function lockPair(tx: Tx, viewerId: string, userId: string): Promise<PairRow | null> {
  // index: conversations_pair_key
  const [row] = await tx.execute<{
    id: string;
    status: PairRow['status'];
    requestedBy: string;
    declinedAt: string | Date | null;
  }>(
    sql`select id, status, requested_by as "requestedBy", declined_at as "declinedAt"
        from conversations
        where user_a = least(${viewerId}::uuid, ${userId}::uuid)
          and user_b = greatest(${viewerId}::uuid, ${userId}::uuid)
        for update`,
    'objects',
  );
  if (row === undefined) {
    return null;
  }
  return {
    id: row.id,
    status: row.status,
    requestedBy: row.requestedBy,
    declinedAt: row.declinedAt === null ? null : new Date(row.declinedAt),
  };
}

/** A new pair row with both member rows, requested by `viewerId`; null when the other user's start won the pair. */
export async function insertPair(
  tx: Tx,
  args: { viewerId: string; userId: string; status: 'active' | 'request' },
): Promise<string | null> {
  const { viewerId, userId, status } = args;
  // index: conversations_pair_key
  const [row] = await tx.execute<{ id: string }>(
    sql`insert into conversations (id, user_a, user_b, status, requested_by)
        values (${newId()}::uuid, least(${viewerId}::uuid, ${userId}::uuid),
                greatest(${viewerId}::uuid, ${userId}::uuid), ${status}, ${viewerId}::uuid)
        on conflict (user_a, user_b) do nothing
        returning id`,
    'objects',
  );
  if (row === undefined) {
    return null;
  }
  // The send core sets the viewer's read marker.
  await tx.execute(
    sql`insert into conversation_members (conversation_id, user_id)
        values (${row.id}::uuid, ${viewerId}::uuid), (${row.id}::uuid, ${userId}::uuid)`,
  );
  return row.id;
}

/** The answer after commit: the conversation and the message as the viewer sees them. */
async function responseFor(
  deps: Deps,
  viewerId: string,
  conversationId: string,
  messageId: string,
): Promise<StartConversationResponse> {
  const row = await loadConversationForViewer(deps.db, {
    viewerId,
    conversationId,
    forUpdate: false,
  });
  const [conversation] =
    row === null ? [] : await buildConversationViews(deps, { viewerId, rows: [row] });
  if (conversation === undefined) {
    // Hidden between the commit and this read (a block, a suspension).
    throw new ApiError('not_found');
  }
  return { conversation, message: await messageViewFor(deps, viewerId, messageId) };
}

/** Conversations started and invitations sent share one number of people a day. */
async function requireFirstContact(
  tx: Tx,
  input: { viewerId: string; senderIsNew: boolean; counts: StartCounts; now: Date },
): Promise<void> {
  const { viewerId, senderIsNew, counts, now } = input;
  const limit = senderIsNew
    ? FIRST_CONTACTS_PER_DAY.newAccount
    : FIRST_CONTACTS_PER_DAY.established;
  const invited = await countInvitationsSent(tx, {
    userId: viewerId,
    since: new Date(now.getTime() - DAY_MS),
  });
  if (counts.conversationsStartedLast24h + invited.count >= limit) {
    throw new ApiError('daily_limit_reached', {
      retryAfterSeconds: firstContactWait([counts.oldestStartedAt, invited.oldest], now),
    });
  }
}

/**
 * L-01 to L-06, when the two have no conversation yet: whether the viewer may start one, and whether it
 * begins as a request. Everybody's starts go one after another (`countInTurn`) before this.
 */
export async function decideNewPair(
  tx: Tx,
  input: {
    viewer: Viewer;
    facts: { policy: DmPolicy; recipientFollowsSender: boolean };
    now: Date;
  },
): Promise<'active' | 'request'> {
  const { viewer, facts, now } = input;
  const viewerId = viewer.userId;
  const senderIsNew = isNewAccount(viewer.createdAt, now);
  const counts = await startCounts(tx, { viewerId, now });
  const decided = decideStart({
    dmsOpen: true,
    recipient: 'visible',
    policy: facts.policy,
    recipientFollowsSender: facts.recipientFollowsSender,
    senderIsNew,
    conversationsStartedLast24h: counts.conversationsStartedLast24h,
    hiddenOrBlockedLast24h: counts.hiddenOrBlockedLast24h,
  });
  if (!decided.ok) {
    if (decided.code === 'daily_limit_reached') {
      throw new ApiError('daily_limit_reached', {
        retryAfterSeconds: startLimitRetryAfter(counts, senderIsNew, now),
      });
    }
    throw new ApiError(decided.code);
  }
  await requireFirstContact(tx, { viewerId, senderIsNew, counts, now });
  return decided.status;
}

/** E-MSG-02: 201 when a pair row was created, 200 for a send into the pair's conversation or a repeat. */
export async function startConversation(
  deps: Deps,
  viewer: Viewer,
  body: StartConversationBody,
): Promise<{ httpStatus: 200 | 201; response: StartConversationResponse }> {
  const viewerId = viewer.userId;
  const recipientId = body.userId;
  const message = normaliseMessageInput(body.message);
  const now = deps.clock.now();
  checkMessageId(message.id, now);
  for (let attempt = 0; ; attempt += 1) {
    // D-239: a repeat is answered before every other check.
    const addressed = await pairConversationId(deps, viewerId, recipientId);
    const repeat = await findRepeat(deps, viewer, message.id, addressed);
    if (repeat !== null) {
      return {
        httpStatus: 200,
        response: await responseFor(deps, viewerId, repeat.id, message.id),
      };
    }
    await refuseReadable(deps.db);
    // S-14, S-01.
    await requireDmsOpen(deps);
    if (recipientId === viewerId) {
      throw new ApiError('cannot_message_self');
    }
    requireShareable(message.shared);
    const kinds = await directKinds(deps, message);
    let outcome: { conversationId: string; created: boolean };
    try {
      outcome = await deps.db.transaction(async (tx) => {
        // S-02 to S-07.
        const facts = await canStartConversation(tx, { viewerId, recipientId });
        const { policy } = facts;
        if (facts.recipient !== 'visible' || policy === null || facts.mode === null) {
          throw new ApiError('not_found');
        }
        let pair = await lockPair(tx, viewerId, recipientId);
        if (pair === null) {
          await countInTurn(tx, viewerId);
          // The same start, sent twice, has made it by now.
          pair = await lockPair(tx, viewerId, recipientId);
        }
        let created = false;
        let plan: SendPlan;
        if (pair === null) {
          const status = await decideNewPair(tx, { viewer, facts: { ...facts, policy }, now });
          const insertedId = await insertPair(tx, {
            viewerId,
            userId: recipientId,
            status,
          });
          if (insertedId !== null) {
            created = true;
            pair = {
              id: insertedId,
              status,
              requestedBy: viewerId,
              declinedAt: null,
            };
          } else {
            // Both users started at once: continue with the row that won.
            pair = await lockPair(tx, viewerId, recipientId);
            if (pair === null) {
              throw new Error('A pair row that conflicted on insert is gone.');
            }
          }
        }
        if (created) {
          plan = {
            resulting: pair.status === 'active' ? 'active' : 'request',
            created: true,
            stateChange: null,
          };
        } else {
          // A request that waited on the lock behind its own twin answers as the repeat.
          await assertNotWrittenMeanwhile(tx, message.id);
          const counted =
            pair.status === 'active' ? 0 : ((await requestCounts(tx, [pair.id])).get(pair.id) ?? 0);
          const helpGate = await existingHelpGate(tx, viewerId, {
            conversationId: pair.id,
            otherId: recipientId,
            status: pair.status,
          });
          const decided = decideExisting({
            dmsOpen: true,
            visible: true,
            status: pair.status,
            viewerIsRequester: pair.requestedBy === viewerId,
            declinedAt: pair.declinedAt,
            now,
            requesterMessagesSinceStart: counted,
            startModeForViewer: facts.mode,
            helpGate,
            viaStart: true,
          });
          if (!decided.ok) {
            throw new ApiError(decided.code);
          }
          plan = planFromExisting(decided.effect, viewerId, recipientId);
        }
        await runSendCore(tx, deps, {
          viewer,
          conversationId: pair.id,
          otherId: recipientId,
          plan,
          message,
          kinds,
          now,
        });
        return { conversationId: pair.id, created };
      });
    } catch (error) {
      if (error instanceof ConcurrentRepeatError && attempt === 0) {
        continue;
      }
      if (error instanceof ConcurrentRepeatError) {
        throw new Error('A concurrent repeat was not found on the second look.');
      }
      throw error;
    }
    return {
      httpStatus: outcome.created ? 201 : 200,
      response: await responseFor(deps, viewerId, outcome.conversationId, message.id),
    };
  }
}
