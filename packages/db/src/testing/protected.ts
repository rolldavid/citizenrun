import { randomBytes, randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { Db } from '../client.ts';
import {
  chatCursors,
  chatDeviceLists,
  chatDevices,
  chatEnvelopes,
  chatIdentities,
  chatKeyPackages,
  chatQueues,
} from '../schema/protected.ts';

// Rows of protected chats whose bytes mean nothing. No signature is checked here.

/** A device of the account, with an identity and one package; `sessionId`: the session it belongs to. */
export async function insertChatDevice(
  db: Db,
  input: { userId: string; sessionId?: string | null; now: Date },
): Promise<string> {
  const { userId, sessionId = null, now } = input;
  const id = randomUUID();
  const [known] = await db
    .select({ identity: chatIdentities.identity })
    .from(chatIdentities)
    .where(eq(chatIdentities.accountId, userId));
  if (known === undefined) {
    const [identity, hash] = [randomBytes(48), randomBytes(48)];
    await db
      .insert(chatIdentities)
      .values({ accountId: userId, identity, listNumber: 1, listHash: hash });
    await db
      .insert(chatDeviceLists)
      .values({ accountId: userId, identity, number: 1, hash, entry: randomBytes(64) });
  }
  await db.insert(chatDevices).values({
    id,
    accountId: userId,
    deviceClass: 'ios',
    signatureKey: randomBytes(32),
    sessionId,
    createdAt: now,
  });
  await db.insert(chatKeyPackages).values({
    id: randomUUID(),
    deviceId: id,
    package: randomBytes(64),
    expiresAt: new Date(now.getTime() + 84 * 24 * 60 * 60 * 1000),
  });
  return id;
}

/**
 * The queue of a chat with its start at the place 1 and one text at each place after it; the devices are
 * in the group and have fetched up to `fetched`.
 */
export async function insertChatQueue(
  db: Db,
  input: {
    of: { conversationId: string } | { roomId: string } | { accountId: string };
    devices: readonly { id: string; fetched: number }[];
    texts: number;
    now: Date;
  },
): Promise<{ id: string; messageIds: string[] }> {
  const { of, devices, texts, now } = input;
  const id = randomUUID();
  const kind = 'conversationId' in of ? 'dm' : 'roomId' in of ? 'group' : 'own';
  await db
    .insert(chatQueues)
    .values({ id, kind, ...of, headPlace: texts + 1, changeDue: 'no', createdAt: now });
  const messageIds = Array.from({ length: texts }, () => randomUUID());
  await db.insert(chatEnvelopes).values([
    { queueId: id, place: 1, period: 1, epoch: 0, kind: 'start', createdAt: now },
    ...messageIds.map((messageId, at) => ({
      queueId: id,
      place: at + 2,
      period: 1,
      epoch: 1,
      kind: 'text',
      messageId,
      removeHash: randomBytes(48),
      bytes: randomBytes(64),
      createdAt: now,
    })),
  ]);
  if (devices.length > 0) {
    await db
      .insert(chatCursors)
      .values(devices.map((one) => ({ queueId: id, deviceId: one.id, fetchedPlace: one.fetched })));
  }
  return { id, messageIds };
}
