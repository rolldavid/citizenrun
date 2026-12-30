import { users, visibleUser } from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import {
  claimPackages,
  peopleAmong,
  peopleShared,
  readDeviceList,
} from '@citizenrun/messaging/server/protected';
import { ApiError } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Deps } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';
import { canStartConversation } from '../messages/lookup.ts';
import { textOf } from './bytes.ts';
import { listAnswer, requireDevice } from './devices.ts';
import { writeProtected } from './refusals.ts';
import type {
  ProtectedClaimBody,
  ProtectedClaimed,
  ProtectedIdentities,
  ProtectedIdentitiesBody,
} from './wire.ts';

// What one person's device may ask about the devices of others.

const u = alias(users, 'u');

/** Of these people those the viewer may see. */
async function visibleAmong(
  deps: Deps,
  viewerId: string,
  people: readonly string[],
): Promise<string[]> {
  // index: users_pkey, blocks_pkey
  const rows = await deps.db.execute<{ id: string }>(
    sql`select u.id from ${users} ${u}
        where u.id = any(${sql.param([...people])}::uuid[]) and u.onboarding_step = 'done'
          and ${visibleUser(viewerId, u)}`,
    'objects',
  );
  return rows.map(({ id }) => id);
}

/**
 * The signed lists of people the viewer can see or is in a chat with. Everybody else is left out, like
 * somebody who has no device yet.
 */
export async function readIdentities(
  deps: Deps,
  viewer: Viewer,
  body: ProtectedIdentitiesBody,
): Promise<ProtectedIdentities> {
  const { userId: accountId } = viewer;
  const people = body.people.map(({ account }) => account);
  const allowed = new Set([
    accountId,
    ...(await visibleAmong(deps, accountId, people)),
    ...(await peopleShared(deps.db, { accountId, people })),
  ]);
  const lists: ProtectedIdentities['lists'] = [];
  for (const { account, known, identity } of body.people) {
    if (allowed.has(account)) {
      const list = await readDeviceList(deps.db, {
        accountId: account,
        known: identity === null ? null : { number: known, identity },
      });
      if (list !== null) {
        lists.push(listAnswer(list));
      }
    }
  }
  return { lists };
}

/** Whether the viewer may begin a chat with this person, or is in one already. */
async function mayBeginWith(tx: Tx, viewerId: string, recipientId: string): Promise<boolean> {
  if (recipientId === viewerId) {
    return true;
  }
  const { recipient, mode } = await canStartConversation(tx, { viewerId, recipientId });
  if (recipient !== 'visible') {
    return false;
  }
  if (mode !== 'not_allowed') {
    return true;
  }
  // index: conversations_pair_key
  const [pair] = await tx.execute<{ one: number }>(
    sql`select 1 as one from conversations
        where user_a = least(${viewerId}::uuid, ${recipientId}::uuid)
          and user_b = greatest(${viewerId}::uuid, ${recipientId}::uuid) and status = 'active'`,
    'objects',
  );
  return pair !== undefined;
}

/** Of these people those whose devices the viewer may bring into the chat, or into a new one. */
async function whoMayBeAdded(
  tx: Tx,
  viewerId: string,
  queueId: string | null,
  people: readonly string[],
): Promise<Set<string>> {
  if (queueId !== null) {
    const inside = new Set(await peopleAmong(tx, { queueId, people: [viewerId, ...people] }));
    return inside.has(viewerId) ? inside : new Set();
  }
  const allowed = new Set<string>();
  for (const person of people) {
    if (await mayBeginWith(tx, viewerId, person)) {
      allowed.add(person);
    }
  }
  return allowed;
}

/** One package of each device, of people the viewer may write to; 404 for anybody else. */
export async function claim(
  deps: Deps,
  viewer: Viewer,
  body: ProtectedClaimBody,
): Promise<ProtectedClaimed> {
  const people = [...new Set(body.devices.map(({ account }) => account))];
  return writeProtected(deps, async (tx, now) => {
    await requireDevice(tx, viewer);
    const allowed = await whoMayBeAdded(tx, viewer.userId, body.chat, people);
    if (!people.every((person) => allowed.has(person))) {
      throw new ApiError('not_found');
    }
    const packages = await claimPackages(tx, { devices: body.devices, now });
    return { packages: packages.map((one) => ({ ...one, package: textOf(one.package) })) };
  });
}
