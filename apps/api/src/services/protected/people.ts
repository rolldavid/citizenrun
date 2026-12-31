import { users, visibleTo, visibleUser } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import {
  claimPackages,
  peopleAmong,
  peopleShared,
  readDeviceList,
} from '@citizenrun/messaging/server/protected';
import type { StoredList } from '@citizenrun/messaging/server/protected';
import * as wire from '@citizenrun/messaging/schemas/protected';
import { ApiError, startMode } from '@citizenrun/shared';
import type { DmPolicy } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Deps } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';
import { textOf } from './bytes.ts';
import { listAnswer, requireDevice } from './devices.ts';
import { protectedOf } from './host.ts';
import { proofBytesOf, proofsOf } from './key-log.ts';
import { countClaim, requireClaim } from './limits.ts';
import { refusedInChat, writeProtected } from './refusals.ts';
import { onceFor } from './same-again.ts';
import { sayable } from './sayable.ts';
import type {
  ProtectedClaimBody,
  ProtectedClaimed,
  ProtectedIdentities,
  ProtectedIdentitiesBody,
} from './wire.ts';
import { DeviceListSchema } from './wire.ts';

// What one person's device may ask about the devices of others.

const u = alias(users, 'u');

/** The most bytes the lists of several people have together in one answer, as they stand on the wire. */
export const LISTS_BYTES_MAX = 8_000_000;

/** Of these people those the viewer may begin a chat with, or is talking to already. */
async function whoMayBeWrittenTo(
  db: Db | Tx,
  viewerId: string,
  people: readonly string[],
): Promise<Set<string>> {
  const v = sql`${viewerId}::uuid`;
  // index: users_pkey, blocks_pkey, follows_pkey, conversations_pair_key
  const rows = await db.execute<{
    id: string;
    policy: DmPolicy;
    followsViewer: boolean;
    isTalking: boolean;
  }>(
    sql`select u.id, u.dm_policy as policy,
               exists (select 1 from follows f
                       where f.follower_id = u.id and f.target_type = 'user'
                         and f.target_id = ${v}) as "followsViewer",
               exists (select 1 from conversations c
                       where c.user_a = least(u.id, ${v}) and c.user_b = greatest(u.id, ${v})
                         and c.status = 'active') as "isTalking"
        from ${users} ${u}
        where u.id = any(${sql.param([...people])}::uuid[]) and u.onboarding_step = 'done'
          and ${visibleUser(viewerId, u)}`,
    'objects',
  );
  const open = rows.filter(
    ({ policy, followsViewer, isTalking }) =>
      isTalking || startMode(policy, followsViewer) !== 'not_allowed',
  );
  return new Set([viewerId, ...open.map(({ id }) => id)]);
}

type Asked = ProtectedIdentitiesBody['people'][number];

/** How many bytes these people's entries have on the wire, from the ones that are known on. */
async function sizeOfLists(db: Db, asked: readonly Asked[]): Promise<number> {
  const known = asked.map(({ identity, known: number }) => (identity === null ? 0 : number));
  // index: chat_identities_current, chat_device_lists_pkey
  const [row] = await db.execute<{ bytes: string }>(
    sql`select coalesce(sum(octet_length(e.entry)), 0)::text as bytes
        from unnest(${sql.param(asked.map(({ account }) => account))}::uuid[],
                    ${sql.param(asked.map(({ identity }) => identity ?? ''))}::text[],
                    ${sql.param(known)}::int[]) a (account, identity, known)
        join chat_identities i on i.account_id = a.account and i.state = 'current'
        join chat_device_lists e on e.account_id = i.account_id and e.identity = i.identity
          and e.number > case when i.identity = decode(a.identity, 'hex') then a.known else 0 end`,
    'objects',
  );
  // Four letters stand for three bytes.
  return Math.ceil((Number(row?.bytes ?? 0) * 4) / 3);
}

/**
 * The signed lists of people the viewer may write to or is in a chat with. Everybody else is left out,
 * like somebody who has no device yet. Each person counts once. When the lists of several are too large
 * together it is 413, and fewer are asked for.
 */
export async function readIdentities(
  deps: Deps,
  viewer: Viewer,
  body: ProtectedIdentitiesBody,
): Promise<ProtectedIdentities> {
  const { userId: accountId } = viewer;
  const once = new Map<string, Asked>();
  for (const one of body.people) {
    if (!once.has(one.account)) {
      once.set(one.account, one);
    }
  }
  const people = [...once.keys()];
  const open = await whoMayBeWrittenTo(deps.db, accountId, people);
  const shared = await peopleShared(deps.db, { accountId, people, sees: visibleTo });
  const asked = [...once.values()].filter(
    ({ account }) => open.has(account) || shared.has(account),
  );
  const proofBytes = body.proofs === true ? await proofBytesOf(deps, asked.length) : 0;
  if (asked.length > 1 && (await sizeOfLists(deps.db, asked)) + proofBytes > LISTS_BYTES_MAX) {
    throw new ApiError('payload_too_large');
  }
  // Before the lists: one that changes in between is newer than its proof, as a list is before the log has
  // it, and a proof is never of a list that the answer does not have.
  const accounts = body.proofs === true ? asked.map(({ account }) => account) : [];
  const said = await proofsOf(deps, viewer, { accounts, handles: body.handles });
  const found: StoredList[] = [];
  for (const { account, known, identity } of asked) {
    const list = await readDeviceList(deps.db, {
      accountId: account,
      known: identity === null ? null : { number: known, identity },
    });
    if (list !== null) {
      found.push(list);
    }
  }
  const lists = found.map((list) => listAnswer(list, said.get(list.account)));
  return { lists: await sayable(deps, 'person', DeviceListSchema, lists) };
}

/** Of these people those who are in a group that the viewer owns and that has no chat yet. */
async function whoWaitsInGroup(
  tx: Tx,
  viewerId: string,
  people: readonly string[],
): Promise<Set<string>> {
  // index: room_members_user, rooms_pkey, chat_queues_room, room_members_pkey
  const rows = await tx.execute<{ id: string }>(
    sql`select distinct m.user_id as id
        from room_members own
        join rooms r on r.id = own.room_id and r.kind = 'group' and r.state = 'open'
        join room_members m on m.room_id = r.id and m.status = 'active'
        where own.user_id = ${viewerId}::uuid and own.status = 'active' and own.role = 'owner'
          and m.user_id = any(${sql.param([...people])}::uuid[])
          and not exists (select 1 from chat_queues q where q.room_id = r.id)`,
    'objects',
  );
  return new Set(rows.map(({ id }) => id));
}

/**
 * Of these people those whose devices the viewer may bring into the chat, or into a new one, and of them
 * those who are in a group with the viewer. Whoever is only invited there has said nothing yet, and
 * nobody takes their keys.
 */
async function whoMayBeAdded(
  tx: Tx,
  deps: Deps,
  asked: { viewerId: string; queueId: string | null; people: readonly string[]; now: Date },
): Promise<{ may: Set<string>; together: Set<string> }> {
  const { viewerId, queueId, people, now } = asked;
  if (queueId === null) {
    const together = await whoWaitsInGroup(tx, viewerId, people);
    const open = await whoMayBeWrittenTo(tx, viewerId, people);
    return { may: new Set([...open, ...together]), together };
  }
  // Keys are for who may write there: neither for somebody blocked nor for who was not answered.
  const may = await protectedOf(deps).mayWriteInto(tx, { queueId, accountId: viewerId, now });
  if (!may.ok) {
    throw refusedInChat(may.code, now);
  }
  const among = new Set(await peopleAmong(tx, { queueId, people }));
  // index: chat_queues_pkey
  const [chat] = await tx.execute<{ isGroup: boolean }>(
    sql`select room_id is not null as "isGroup" from chat_queues where id = ${queueId}::uuid`,
    'objects',
  );
  return { may: among, together: chat?.isGroup === true ? among : new Set() };
}

/** Of these people those the viewer is in an accepted chat with. */
async function whoTalksTo(
  tx: Tx,
  viewerId: string,
  people: readonly string[],
): Promise<Set<string>> {
  const v = sql`${viewerId}::uuid`;
  // index: conversations_pair_key
  const rows = await tx.execute<{ id: string }>(
    sql`select p.id from unnest(${sql.param([...people])}::uuid[]) p (id)
        where exists (select 1 from conversations c
                      where c.user_a = least(p.id, ${v}) and c.user_b = greatest(p.id, ${v})
                        and c.status = 'active')`,
    'objects',
  );
  return new Set(rows.map(({ id }) => id));
}

/**
 * One package of each device, of people the viewer may write to; 404 for anybody else. The same request
 * sent again gets the same ones for some minutes, but whether the viewer may ask is looked at each time.
 */
export async function claim(
  deps: Deps,
  viewer: Viewer,
  body: ProtectedClaimBody,
): Promise<ProtectedClaimed> {
  const people = [...new Set(body.devices.map(({ account }) => account))];
  const packages = await writeProtected(deps, async (tx, now) => {
    const { id: deviceId } = await requireDevice(tx, viewer);
    const { may, together } = await whoMayBeAdded(tx, deps, {
      viewerId: viewer.userId,
      queueId: body.chat,
      people,
      now,
    });
    if (!people.every((person) => may.has(person))) {
      throw new ApiError('not_found');
    }
    const from = viewer.userId;
    const others = people.filter((person) => person !== from).sort();
    const answer = async (): Promise<ProtectedClaimed['packages']> => {
      // In one order for all, so that two who ask for the same people never wait for each other.
      const talking = await whoTalksTo(tx, from, people);
      const claims = others.map((to) => ({
        from,
        to,
        isTalking: talking.has(to),
        isTogether: together.has(to),
      }));
      for (const one of claims) {
        await requireClaim(tx, deps.keyRing, one, now);
      }
      const claimed = await claimPackages(tx, { devices: body.devices, now });
      const given = new Set(claimed.map(({ account }) => account));
      for (const one of claims) {
        await countClaim(tx, deps.keyRing, { ...one, hasKeys: given.has(one.to) }, now);
      }
      return claimed.map((one) => ({ ...one, package: textOf(one.package) }));
    };
    // Kept is what was counted: neither the own keys alone nor the word that somebody has none.
    const isKept = (given: ProtectedClaimed['packages']) =>
      given.some(({ account }) => account !== from);
    return onceFor(tx, deps.keyRing, { deviceId, body, now }, { answer, isKept });
  });
  const { element } = wire.ProtectedClaimedSchema.shape.packages;
  return { packages: await sayable(deps, 'device', element, packages) };
}
