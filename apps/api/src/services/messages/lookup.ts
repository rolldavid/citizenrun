import { users, visibleUser } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { ApiError, startMode } from '@citizenrun/shared';
import type { ConversationLookup, DmPolicy, StartMode } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Deps } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';
import { buildConversationViews, loadConversationForViewer } from './read.ts';

// E-MSG-13 and canStartConversation, the one reading of who may be messaged (INV-26).

/** What the viewer may start with a user: the recipient's visibility, policy and follow, and the start mode. */
export type StartFacts = {
  recipient: 'self' | 'not_visible' | 'visible';
  /** Null unless visible. */
  policy: DmPolicy | null;
  /** False unless visible. */
  recipientFollowsSender: boolean;
  /** startMode(policy, recipientFollowsSender) when visible, else null. */
  mode: StartMode | null;
};

const u = alias(users, 'u');

/** The one reading of whether the viewer may start a conversation with a user (INV-26); E-MSG-02, E-MSG-13 and the help thread call it. */
export async function canStartConversation(
  db: Db | Tx,
  args: { viewerId: string; recipientId: string },
): Promise<StartFacts> {
  if (args.recipientId === args.viewerId) {
    return { recipient: 'self', policy: null, recipientFollowsSender: false, mode: null };
  }
  const v = sql`${args.viewerId}::uuid`;
  // index: users_pkey; follows_pkey
  const [row] = await db.execute<{ dmPolicy: DmPolicy; followsViewer: boolean }>(
    sql`select u.dm_policy as "dmPolicy",
               exists (select 1 from follows f
                       where f.follower_id = u.id and f.target_type = 'user'
                         and f.target_id = ${v}) as "followsViewer"
        from ${users} ${u}
        where u.id = ${args.recipientId}::uuid
          and u.onboarding_step = 'done'
          and ${visibleUser(args.viewerId, u)}`,
    'objects',
  );
  if (row === undefined) {
    return { recipient: 'not_visible', policy: null, recipientFollowsSender: false, mode: null };
  }
  return {
    recipient: 'visible',
    policy: row.dmPolicy,
    recipientFollowsSender: row.followsViewer,
    mode: startMode(row.dmPolicy, row.followsViewer),
  };
}

/** E-MSG-13: the pair's conversation when the viewer may see it, else what starting one would create. */
export async function lookupConversation(
  deps: Deps,
  viewer: Viewer,
  userId: string,
): Promise<ConversationLookup> {
  const viewerId = viewer.userId;
  const facts = await canStartConversation(deps.db, { viewerId, recipientId: userId });
  if (facts.recipient === 'self') {
    throw new ApiError('cannot_message_self');
  }
  if (facts.recipient === 'not_visible') {
    throw new ApiError('not_found');
  }
  // index: conversations_pair_key
  const [pair] = await deps.db.execute<{ id: string }>(
    sql`select id from conversations
        where user_a = least(${viewerId}::uuid, ${userId}::uuid)
          and user_b = greatest(${viewerId}::uuid, ${userId}::uuid)`,
    'objects',
  );
  if (pair !== undefined) {
    const row = await loadConversationForViewer(deps.db, {
      viewerId,
      conversationId: pair.id,
      forUpdate: false,
    });
    if (row !== null) {
      const [conversation] = await buildConversationViews(deps, { viewerId, rows: [row] });
      if (conversation !== undefined) {
        return { conversation, startMode: null };
      }
    }
  }
  // No pair row, or a conversation the viewer declined (V-05): what E-MSG-02 would create.
  return { conversation: null, startMode: facts.mode };
}
