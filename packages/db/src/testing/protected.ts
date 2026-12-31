import { randomBytes, randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { Db } from '../client.ts';
import {
  chatCopies,
  chatCopyKeys,
  chatCopyPieces,
  chatCursors,
  chatDeviceLists,
  chatDevices,
  chatEnvelopes,
  chatIdentities,
  chatKeyPackages,
  chatPasskeyKeys,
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
 * A sealed copy with the key of one passkey, a front piece and a large one, which is an object with this
 * key. `asideAt`: when it was set aside, with its passkey gone.
 */
export async function insertChatCopy(
  db: Db,
  input: { userId: string; objectKey: string; asideAt?: Date; now: Date },
): Promise<string> {
  const { userId, objectKey, asideAt = null, now } = input;
  const [id, keyId, identity] = [randomUUID(), randomUUID(), randomBytes(48)];
  const createdAt = asideAt ?? now;
  await db.insert(chatCopies).values({
    ...{ id, accountId: userId, identity, version: 1, highest: 1, bytes: 40 + 200_000 },
    keyHash: randomBytes(48),
    ...{ state: asideAt === null ? 'current' : 'aside', asideAt, createdAt, updatedAt: createdAt },
  });
  await db.insert(chatPasskeyKeys).values({
    ...{ accountId: userId, identity, keyId, credential: randomBytes(32) },
    ...{ sealed: randomBytes(64), createdAt, goneAt: asideAt },
  });
  await db
    .insert(chatCopyKeys)
    .values({ copyId: id, toId: keyId, version: 1, sealed: randomBytes(64) });
  const piece = { copyId: id, revision: 1, keyVersion: 1, state: 'stored', createdAt };
  await db.insert(chatCopyPieces).values([
    {
      ...piece,
      id: randomUUID(),
      number: 0,
      bytes: 40,
      data: randomBytes(40),
      deviceId: randomUUID(),
    },
    { ...piece, id: randomUUID(), number: 1, bytes: 200_000, objectKey },
  ]);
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
