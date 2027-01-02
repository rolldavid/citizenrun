import { createHash, randomUUID } from 'node:crypto';
import { chatCopyPieces, passkeys, sessions } from '@citizenrun/db';
import {
  fakeHash,
  fakeSealed,
  fetchPresignedGet,
  getTestDb,
  insertPasskey,
  uploadWithPolicy,
} from '@citizenrun/db/testing';
import type { FakeEntry } from '@citizenrun/db/testing';
import { PROTECTED_BYTES_MAX, PROTECTED_LIMITS } from '@citizenrun/messaging/protected';
import { COPY_WRITE_BYTES } from '@citizenrun/messaging/server/protected';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  COPY_KEYS_FOR_PASSKEY_PER_DAY,
  COPY_REPLACED_KB_PER_DAY,
  COPY_REPLACED_PER_DAY,
  COPY_VERSIONS_PER_DAY,
  COPY_WRITES_PER_DAY,
  COPY_WRITTEN_KB_PER_DAY,
  ENTRIES_KEPT_PER_DAY,
  ENTRIES_OF_ACCOUNT_PER_DAY,
  KEPT_PART,
  REMOVALS_PER_DAY,
  RETURNS_PER_DAY,
  WRITTEN_KB_PER_DAY,
} from '../../services/protected/limits.ts';
import { onPasskeyRemoved } from '../../services/protected/on-passkey-removed.ts';
import type { ProtectedCopies, ProtectedCopyPieces } from '../../services/protected/wire.ts';
import { sha256Hex } from '@citizenrun/shared/crypto';
import { flagsOf } from '../../deps.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import { closeEverySwitch, openProtected, refused } from '../../testing/protected-chats.ts';
import type { TestResponse } from '../../testing/request.ts';
import { TestPhone, hashOfText, some, wire } from '../../testing/protected-phone.ts';

// The sealed copy of a person's chats: who may read which keys and pieces, and what a day allows.

const DAY = 86_400_000;
let testApp: TestApp;

beforeEach(async () => {
  await openProtected(true);
  testApp = await createTestApp();
});

const turnRecovery = (enabled: boolean) =>
  getTestDb().execute(
    sql`update app_flags set enabled = ${enabled} where key = 'protected_recovery'`,
  );
/** A passkey of this person's account, not yet on the list of their chats. */
const ownPasskey = async ({ account: userId }: TestPhone): Promise<string> =>
  (await insertPasskey(getTestDb(), { userId })).credentialId;

/** Somebody touches this passkey of theirs in the session of the phone. `isRemoved`: it is off the account. */
async function touches(phone: TestPhone, credentialId: string, isRemoved = false): Promise<void> {
  const db = getTestDb();
  const now = testApp.deps.clock.now();
  await db
    .update(passkeys)
    .set({ removedAt: isRemoved ? now : null })
    .where(eq(passkeys.credentialId, credentialId));
  const touched = await db
    .update(sessions)
    .set({ passkeyCredentialId: credentialId, passkeyProvedAt: now })
    .where(eq(sessions.tokenHash, sha256Hex(phone.auth.token)))
    .returning({ id: sessions.id });
  expect(touched).toHaveLength(1);
}

/** The list of a person as a test goes on with it. */
class Signer {
  readonly phone: TestPhone;
  private number = 1;
  private last: string;

  constructor(phone: TestPhone) {
    this.phone = phone;
    this.last = phone.firstEntry().entry;
  }

  /** Hands in the next entry, and counts on only when it was taken. */
  async sign(change: Partial<FakeEntry>, beside: object = {}, by = this.phone) {
    const number = this.number + 1;
    const entry = this.phone.entry({ number, previous: hashOfText(this.last), ...change });
    const body = { entry, expected: this.number, device: null, ...beside };
    const response = await by.post('/chat-devices/entries', body);
    if (response.status === 200) {
      [this.number, this.last] = [number, entry];
    }
    return response;
  }
}

/** The copy of a list, whose id whoever begins one has chosen: here the same for each device of it. */
const copyIdOf = (list: string): string =>
  createHash('sha256')
    .update(list)
    .digest('hex')
    .replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/u, '$1-$2-4$3-8$4-$5');

type Sealing = { version: number; copy?: string; keyHash?: string };
/** What a phone seals for these. */
const keysFor = (phone: TestPhone, { version, ...of }: Sealing, ...to: string[]) => {
  const { copy = copyIdOf(phone.account), keyHash = fakeHash(`${copy} ${String(version)}`) } = of;
  const key = { is: 'key', copy, version, by: phone.device, keyHash, front: null } as const;
  return to.map((one) => ({ to: one, sealed: wire(fakeSealed({ ...key, to: one })) }));
};
const newKey = (phone: TestPhone, version: number, ...to: string[]) => ({
  version,
  from: version - 1,
  keys: keysFor(phone, { version }, ...to),
});
const sealedPiece = (
  phone: TestPhone,
  { key: version, bytes, ...of }: { number: number; revision: number; key: number; bytes?: number },
): Buffer => {
  const copy = copyIdOf(phone.account);
  return fakeSealed({ is: 'piece', copy, version, by: phone.device, ...of }, bytes);
};
const piece = (phone: TestPhone, number: number, revision: number, key = 1) => ({
  ...{ number, revision, key },
  data: wire(sealedPiece(phone, { number, revision, key })),
});
/** The front piece as it comes beside another change. */
const frontOf = (phone: TestPhone, revision: number, key = 1) => {
  const { data } = piece(phone, 0, revision, key);
  return { revision, key, data };
};
const answerOf = async (phone: TestPhone) =>
  phone.took<ProtectedCopies>(await phone.get('/chat-copy'));
const copiesOf = async (phone: TestPhone) => (await answerOf(phone)).copies;
const toldOf = async () =>
  (await queuedJobs(testApp.deps.db, 'notify.email')).map(({ data }) => data);

/** Somebody with a passkey on the list and a copy with one text in it. */
async function withCopy() {
  const ann = await TestPhone.ready(testApp);
  const list = new Signer(ann);
  const [passkey, credential, signingKey] = [randomUUID(), await ownPasskey(ann), some()];
  const copy = newKey(ann, 1, ann.device, passkey);
  const add = { action: 'recovery_add', device: passkey, deviceClass: 'recovery' } as const;
  const beside = { copy, passkey: { credential, sealed: signingKey } };
  await ann.took(await list.sign(add, beside));
  const pieces = [piece(ann, 1, 1), piece(ann, 0, 1)];
  await ann.took(await ann.post('/chat-copy/pieces', { pieces }));
  return { ann, list, passkey, credential, signingKey, copy, pieces };
}

/** Another device of the same person comes in with the passkey and gets the key of the copy, an hour ago. */
async function letsIn(ann: TestPhone, list: Signer, passkey: string): Promise<TestPhone> {
  const tablet = await ann.another();
  const add = { action: 'add', device: tablet.device, by: passkey } as const;
  const copy = { version: 1, from: 1, keys: keysFor(ann, { version: 1 }, tablet.device) };
  await tablet.took(await list.sign(add, { copy }, tablet));
  testApp.deps.clock.advance(3_600_000);
  return tablet;
}

describe('the sealed copy', () => {
  it('is given to the devices and to a proved passkey, each with the key for it', async () => {
    const { ann, passkey, credential, signingKey, copy, pieces } = await withCopy();
    const [own, forPasskey] = copy.keys;
    const [mine] = await copiesOf(ann);
    expect(mine).toMatchObject({
      ...{ version: 1, highest: 1, isDue: false, moreKeys: false, moreFronts: false },
      ...{ asideUntil: null, entries: null },
      keys: [{ version: 1, to: ann.device, sealed: own?.sealed, until: null }],
      fronts: [{ number: 0, revision: 1, key: 1, data: pieces[1]?.data }],
    });
    const path = `/chat-copy/pieces?copy=${mine?.copy ?? ''}&before=9`;
    expect(await ann.took<ProtectedCopyPieces>(await ann.get(path))).toMatchObject({
      pieces: [{ number: 1, data: pieces[0]?.data }],
      more: false,
    });

    // A new phone has no device yet. It gets the copy with the passkey, and without it nothing.
    const phone = await ann.another();
    await refused(await phone.get('/chat-copy'), 'device_not_active');
    await touches(phone, credential);
    expect(await answerOf(phone)).toMatchObject({
      signingKeys: [{ id: passkey, sealed: signingKey, until: null }],
      copies: [{ keys: [{ to: passkey, sealed: forPasskey?.sealed }] }],
    });
    // The touch gives the key once. The pieces come for an hour after it, and the older keys for minutes.
    await refused(await phone.get('/chat-copy'), 'device_not_active');
    const keys = `/chat-copy/keys?copy=${mine?.copy ?? ''}&before=9`;
    expect((await phone.get(keys)).status).toBe(200);
    testApp.deps.clock.advance(5 * 60_000);
    await refused(await phone.get(keys), 'device_not_active');
    expect((await phone.get(path)).status).toBe(200);
    const fronts = `/chat-copy/fronts?copy=${mine?.copy ?? ''}&before=9`;
    expect(await phone.took(await phone.get(fronts))).toEqual({ fronts: [], more: false });
    testApp.deps.clock.advance(55 * 60_000);
    await refused(await phone.get(path), 'device_not_active');
    await refused(await phone.get(fronts), 'device_not_active');
    await touches(phone, credential);
    expect(await copiesOf(phone)).toHaveLength(1);
    // Nobody else gets it, with a passkey of their own or by its id.
    const ben = await TestPhone.ready(testApp);
    expect(await copiesOf(ben)).toEqual([]);
    await refused(await ben.get(path), 'not_found');
    await refused(await ben.get(keys), 'not_found');
    await refused(await ben.get(fronts), 'not_found');
  });

  it('waits for its switch before the first one, and no switch closes it after that', async () => {
    await turnRecovery(false);
    const eve = await TestPhone.ready(testApp);
    await refused(await eve.get('/chat-copy'), 'protected_paused');
    await refused(
      await eve.post('/chat-copy/pieces', { pieces: [piece(eve, 1, 1), piece(eve, 0, 1)] }),
      'protected_paused',
    );
    const large = { revision: 1, key: 1, bytes: 300_000 };
    await refused(await eve.post('/chat-copy/pieces/1', large), 'protected_paused');
    await turnRecovery(true);

    const { ann, list, passkey } = await withCopy();
    const tablet = await letsIn(ann, list, passkey);
    await closeEverySwitch();
    flagsOf(testApp.deps).invalidate();
    expect(await copiesOf(ann)).toHaveLength(1);
    const pieces = [piece(ann, 2, 1), piece(ann, 0, 2)];
    expect((await ann.post('/chat-copy/pieces', { pieces })).status).toBe(204);
    const gone = { numbers: [1], front: frontOf(ann, 3) };
    expect((await ann.post('/chat-copy/pieces/removed', gone)).status).toBe(204);
    // The list goes on, and the key with it.
    const off = { action: 'remove', device: tablet.device } as const;
    const copy = newKey(ann, 2, ann.device, passkey);
    expect((await list.sign(off, { copy })).status).toBe(200);
  });

  it('says where the other devices are, when one of them was faster or the key is due', async () => {
    const { ann, list, passkey } = await withCopy();
    const again = await ann.post('/chat-copy/pieces', {
      pieces: [piece(ann, 1, 1), piece(ann, 0, 1)],
    });
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({
      error: { code: 'copy_moved', copy: { version: 1, highest: 1, isDue: false } },
    });

    const tablet = await letsIn(ann, list, passkey);
    await ann.took(await list.sign({ action: 'remove', device: tablet.device }));
    const next = { pieces: [piece(ann, 1, 2, 1), piece(ann, 0, 2, 1)] };
    const due = await ann.post('/chat-copy/pieces', next);
    expect([due.status, await due.json()]).toMatchObject([
      409,
      { error: { code: 'copy_missing', copy: { version: 1, isDue: true } } },
    ]);
    const turned = newKey(ann, 2, ann.device, passkey);
    expect((await ann.post('/chat-copy', turned)).status).toBe(204);
    const pieces = [piece(ann, 1, 2, 2), piece(ann, 0, 2, 2)];
    expect((await ann.post('/chat-copy/pieces', { pieces })).status).toBe(204);
  });

  it('takes a large piece only when it is there, and gives a link to it', async () => {
    const { ann } = await withCopy();
    const bytes = sealedPiece(ann, { number: 2, revision: 1, key: 1, bytes: 200_000 });
    const ask = { revision: 1, key: 1, bytes: bytes.length };
    const { upload } = await ann.took<{ upload: Parameters<typeof uploadWithPolicy>[0] }>(
      await ann.post('/chat-copy/pieces/2', ask),
    );
    const arrived = { revision: 1, front: frontOf(ann, 2) };
    await refused(await ann.post('/chat-copy/pieces/2/arrived', arrived), 'upload_invalid');
    const sent = await uploadWithPolicy(upload, bytes, 'application/octet-stream');
    expect(sent.status).toBeLessThan(300);
    expect((await ann.post('/chat-copy/pieces/2/arrived', arrived)).status).toBe(204);
    const [mine] = await copiesOf(ann);
    const path = `/chat-copy/pieces?copy=${mine?.copy ?? ''}&before=9&limit=1`;
    const { pieces, more } = await ann.took<ProtectedCopyPieces>(await ann.get(path));
    expect([pieces.length, pieces[0]?.number, pieces[0]?.data, more]).toEqual([1, 2, null, true]);
    const file = await fetchPresignedGet(pieces[0]?.url ?? '');
    expect(Buffer.from(file.body).equals(bytes)).toBe(true);
  });
});

describe('a piece', () => {
  const sized = (phone: TestPhone, number: number, revision: number, bytes: number) => ({
    ...{ number, revision, key: 1 },
    data: wire(sealedPiece(phone, { number, revision, key: 1, bytes })),
  });
  const storedOf = () =>
    getTestDb()
      .select({ number: chatCopyPieces.number, revision: chatCopyPieces.revision })
      .from(chatCopyPieces)
      .where(eq(chatCopyPieces.state, 'stored'))
      .orderBy(chatCopyPieces.number);
  const at = (...of: [number: number, revision: number][]) =>
    of.map(([number, revision]) => ({ number, revision }));

  it('goes only with the front that names it, which may come alone', async () => {
    const { ann } = await withCopy();
    const writes = (...pieces: object[]) => ann.post('/chat-copy/pieces', { pieces });
    const before = await copiesOf(ann);
    for (const alone of [
      [piece(ann, 2, 1)],
      [piece(ann, 1, 2)],
      [piece(ann, 1, 2), piece(ann, 2, 1)],
    ]) {
      await refused(await writes(...alone), 'invalid_request');
      expect(await storedOf()).toEqual(at([0, 1], [1, 1]));
    }
    expect(await copiesOf(ann)).toEqual(before);
    expect((await writes(piece(ann, 0, 2))).status).toBe(204);
    expect(await storedOf()).toEqual(at([0, 2], [1, 1]));
    expect((await writes(piece(ann, 1, 2), piece(ann, 0, 3))).status).toBe(204);
    expect(await storedOf()).toEqual(at([0, 3], [1, 2]));
  });

  it('fits with its front into one request, however large the two are', async () => {
    const { ann } = await withCopy();
    const writes = (...pieces: object[]) => ann.post('/chat-copy/pieces', { pieces });
    const { copyPiece: largest } = PROTECTED_BYTES_MAX;
    const { archiveFrontBytes: front } = PROTECTED_LIMITS;
    expect((await writes(sized(ann, 1, 2, largest), sized(ann, 0, 2, front))).status).toBe(204);
    expect((await writes(sized(ann, 1, 3, largest), sized(ann, 0, 3, largest))).status).toBe(204);
    // Two pieces of a client that counts 128 KB before it seals them.
    const two = [sized(ann, 1, 4, 46 * 1024), sized(ann, 2, 1, 46 * 1024)];
    expect((await writes(...two, sized(ann, 0, 4, front))).status).toBe(204);
    const rest = COPY_WRITE_BYTES - 2 * largest;
    const over = [sized(ann, 1, 5, largest), sized(ann, 2, 2, rest + 1)];
    await refused(await writes(...over, sized(ann, 0, 5, largest)), 'payload_too_large');
    const most = [sized(ann, 1, 5, largest), sized(ann, 2, 2, rest)];
    expect((await writes(...most, sized(ann, 0, 5, largest))).status).toBe(204);
  });
});

describe('what a device of the list hands in', () => {
  it('is nothing but what it has sealed itself, for this place', async () => {
    const { ann, list, passkey } = await withCopy();
    const [good, front] = [piece(ann, 1, 2), piece(ann, 0, 2)];
    for (const data of [some(200), piece(ann, 2, 2).data, piece(ann, 1, 3).data]) {
      const pieces = [{ ...good, data }, front];
      await refused(await ann.post('/chat-copy/pieces', { pieces }), 'copy_invalid');
    }
    const removed = { numbers: [1], front: { ...frontOf(ann, 2), data: some(200) } };
    await refused(await ann.post('/chat-copy/pieces/removed', removed), 'copy_invalid');
    const [mine, other] = [keysFor(ann, { version: 2 }, ann.device), some(200)];
    const others = keysFor(ann, { version: 2, keyHash: hashOfText(some()) }, passkey);
    for (const keys of [
      [...mine, { to: passkey, sealed: other }],
      [...mine, ...others],
    ]) {
      await refused(await ann.post('/chat-copy', { version: 2, from: 1, keys }), 'copy_invalid');
    }
    // A large one is looked at when it is there.
    const bytes = Buffer.from(some(150_000), 'base64url');
    const ask = { revision: 1, key: 1, bytes: bytes.length };
    const { upload } = await ann.took<{ upload: Parameters<typeof uploadWithPolicy>[0] }>(
      await ann.post('/chat-copy/pieces/2', ask),
    );
    await uploadWithPolicy(upload, bytes, 'application/octet-stream');
    const arrived = { revision: 1, front: frontOf(ann, 2) };
    await refused(await ann.post('/chat-copy/pieces/2/arrived', arrived), 'copy_invalid');
    // Nor does it take off a passkey that nobody touches.
    const off = { action: 'recovery_remove', device: passkey } as const;
    await refused(await list.sign(off), 'passkey_touch_required');
    // One that somebody added who came later goes without that.
    await ann.took(await list.sign({ ...off, addedLater: true }));
    expect(await copiesOf(ann)).toEqual([]);
  });

  it('keeps nobody from coming back with the passkey, or from taking the device off', async () => {
    const ann = await TestPhone.ready(testApp);
    const list = new Signer(ann);
    const [passkey, credential, sealed] = [randomUUID(), await ownPasskey(ann), some()];
    const add = { action: 'recovery_add', device: passkey, deviceClass: 'recovery' } as const;
    await ann.took(await list.sign(add, { passkey: { credential, sealed } }));
    // The devices of the account have done all that a day allows them.
    await getTestDb().execute(
      sql`update rate_limits set count = 1000 where key = ${`u:${ann.account}:entries:1d`}`,
    );
    const again = { credential: await ownPasskey(ann), sealed: some() };
    const second = { ...add, device: randomUUID() };
    await refused(await list.sign(second, { passkey: again }), 'daily_limit_reached');

    // There is no copy, and the passkey gives what signs for it all the same.
    const phone = await ann.another();
    await touches(phone, credential);
    expect(await answerOf(phone)).toEqual({
      signingKeys: [{ id: passkey, sealed, until: null }],
      copies: [],
    });
    const back = { action: 'add', device: phone.device, by: passkey } as const;
    expect((await list.sign(back, {}, phone)).status).toBe(200);
    const off = { action: 'remove', device: ann.device, by: phone.device } as const;
    expect((await list.sign(off, {}, phone)).status).toBe(200);
    await refused(await ann.get('/chat-copy'), 'session_closed');
  });
});

describe('the hour after somebody came back with a passkey', () => {
  /** What waits, with the seconds that are left. */
  const waits = async (response: TestResponse, seconds: number) => {
    expect(response.headers.get('Retry-After')).toBe(String(seconds));
    await refused(response, 'wait_after_return');
  };

  it('is that of the device that came back, and what waits uses up nothing', async () => {
    const { ann, list, passkey } = await withCopy();
    const phone = await ann.another();
    const add = { action: 'add', device: phone.device, by: passkey } as const;
    await phone.took(await list.sign(add, {}, phone));

    const off = { action: 'remove', device: phone.device } as const;
    const copy = newKey(ann, 2, ann.device, passkey, phone.device);
    await waits(await ann.post('/chat-copy', copy), 3_600);
    // More than a day allows, of which none was one.
    for (let n = 1; n <= REMOVALS_PER_DAY + 1; n += 1) {
      testApp.deps.clock.advance(10_000);
      await waits(await list.sign(off), 3_600 - 10 * n);
    }
    testApp.deps.clock.advance(3_600_000 - 10_000 * (REMOVALS_PER_DAY + 1));
    await ann.took(await ann.post('/chat-copy', copy));
    await ann.took(await list.sign(off));
    await refused(await phone.get('/chat-copy'), 'session_closed');
  });

  it('holds up a fresh start too, but for whoever came back, and is told once by email', async () => {
    const { ann, list, passkey } = await withCopy();
    const phone = await ann.another();
    const add = { action: 'add', device: phone.device, by: passkey } as const;
    await phone.took(await list.sign(add, {}, phone));
    expect(await toldOf()).toEqual([{ template: 'chats_returned', userId: ann.account }]);

    // Somebody who has just signed in with the mailbox, in a session without a device.
    const mailbox = await ann.another();
    const startsAnew = (by: TestPhone) =>
      by.post('/chat-devices/reset', {
        entry: by.entry({ identity: hashOfText(some()), device: randomUUID() }),
      });
    testApp.deps.clock.advance(40_000);
    await waits(await startsAnew(mailbox), 3_560);
    expect((await phone.get('/chat-copy')).status).toBe(200);
    // The device of before has to wait as well.
    await waits(await startsAnew(ann), 3_560);

    await phone.took(await startsAnew(phone));
    testApp.deps.clock.advance(20_000);
    await waits(await startsAnew(mailbox), 3_540);
    testApp.deps.clock.advance(3_540_000);
    await getTestDb()
      .update(sessions)
      .set({ authenticatedAt: testApp.deps.clock.now() })
      .where(eq(sessions.tokenHash, sha256Hex(mailbox.auth.token)));
    await mailbox.took(await startsAnew(mailbox));
    expect(await toldOf()).toEqual([
      { template: 'chats_returned', userId: ann.account },
      { template: 'chats_fresh_start', userId: ann.account },
      { template: 'chats_fresh_start', userId: ann.account },
    ]);
  });

  it('is told by email once an hour, the first time at once', async () => {
    const { ann, list, passkey } = await withCopy();
    const { clock } = testApp.deps;
    const told = { template: 'chats_returned', userId: ann.account };
    const comesAt = async (time: number) => {
      clock.set(new Date(time));
      const phone = await ann.another();
      const back = { action: 'add', device: phone.device, by: passkey } as const;
      await phone.took(await list.sign(back, {}, phone));
      return toldOf();
    };
    const hour = Math.ceil(clock.now().getTime() / 3_600_000) * 3_600_000;
    expect(await comesAt(hour + 60_000)).toEqual([told]);
    expect(await comesAt(hour + 120_000)).toEqual([told]);
    expect(await comesAt(hour + 3_600_000)).toEqual([told, told]);
  });

  it('comes as often as fifty times a day, whatever the devices have used up', async () => {
    const { ann, list, passkey } = await withCopy();
    const comes = async () => {
      testApp.deps.clock.advance(1_000);
      const phone = await ann.another();
      const back = { action: 'add', device: phone.device, by: passkey } as const;
      return { phone, answer: await list.sign(back, {}, phone) };
    };
    const count = (number: number, action: string) =>
      getTestDb().execute(
        sql`insert into rate_limits (key, window_start, count)
            select ${`u:${ann.account}:${action}:1d`}, window_start, ${number}
            from rate_limits where key = ${`u:${ann.account}:entries:1d`}
            on conflict (key, window_start) do update set count = excluded.count`,
      );
    await count(1_000, 'entries');
    const first = await comes();
    await first.phone.took(first.answer);
    // The device that is there takes the other one off, though the day of the account is over.
    const off = { action: 'remove', device: ann.device, by: first.phone.device } as const;
    await first.phone.took(await list.sign(off, {}, first.phone));
    expect(RETURNS_PER_DAY).toBe(50);
    await count(RETURNS_PER_DAY - 1, `return_${passkey}`);
    const last = await comes();
    await last.phone.took(last.answer);
    await refused((await comes()).answer, 'daily_limit_reached');
  });
});

describe('the entries of a day', () => {
  it('are not used up for the other devices by one that was stolen', async () => {
    const { ann: stolen, list, passkey } = await withCopy();
    // A tablet of the same person, on the list for a day.
    const tablet = await letsIn(stolen, list, passkey);
    testApp.deps.clock.advance(DAY);
    // The thief gives the stolen phone new keys again and again, each time as another device.
    let [by, last] = [stolen.device, null as TestResponse | null];
    for (let n = 0; n <= ENTRIES_OF_ACCOUNT_PER_DAY && last?.status !== 429; n += 1) {
      testApp.deps.clock.advance(7_000);
      const device = randomUUID();
      last = await list.sign({ action: 'replace', device, by });
      by = last.status === 200 ? device : by;
    }
    await refused(last as TestResponse, 'daily_limit_reached');

    // The tablet still changes the list, some times a day.
    const owns = { by: tablet.device, action: 'recovery_add', deviceClass: 'recovery' } as const;
    const adds = async (signer: TestPhone, of: object = owns) => {
      testApp.deps.clock.advance(7_000);
      const beside = { passkey: { credential: await ownPasskey(stolen), sealed: some() } };
      return list.sign({ ...of, device: randomUUID() }, beside, signer);
    };
    expect(ENTRIES_KEPT_PER_DAY).toBe(5);
    for (let n = 0; n < ENTRIES_KEPT_PER_DAY; n += 1) {
      await tablet.took(await adds(tablet));
    }
    await refused(await adds(tablet), 'daily_limit_reached');

    // So does whoever comes back with the passkey, from the first moment.
    const phone = await stolen.another();
    const back = { action: 'replace', device: phone.device } as const;
    await phone.took(await list.sign({ ...back, action: 'add', by: passkey }, {}, phone));
    const off = { action: 'remove', device: by, by: phone.device } as const;
    await phone.took(await list.sign(off, {}, phone));
    const anew = { action: 'replace', device: randomUUID(), by: phone.device } as const;
    await phone.took(await list.sign(anew, {}, phone));
  });
});

describe('a passkey that comes onto the list of the chats', () => {
  it('is one of the account, and not of somebody else or one that was taken off', async () => {
    const ann = await TestPhone.ready(testApp);
    const list = new Signer(ann);
    const device = randomUUID();
    const add = { action: 'recovery_add', device, deviceClass: 'recovery' } as const;
    const others = await ownPasskey(await TestPhone.ready(testApp));
    const removed = await ownPasskey(ann);
    await getTestDb()
      .update(passkeys)
      .set({ removedAt: testApp.deps.clock.now() })
      .where(eq(passkeys.credentialId, removed));
    for (const credential of [some(32), others, removed]) {
      const answer = await list.sign(add, { passkey: { credential, sealed: some() } });
      await refused(answer, 'invalid_request');
    }
    const passkey = { credential: await ownPasskey(ann), sealed: some() };
    expect((await list.sign(add, { passkey })).status).toBe(200);
  });
});

describe('the secret of a passkey', () => {
  it('is taken by no route, and stands in no log and no answer', async () => {
    const { ann, list, passkey, credential } = await withCopy();
    const secret = some(32);
    const clientExtensionResults = { prf: { results: { first: secret } } };
    const add = { action: 'recovery_add', device: randomUUID() } as const;
    const beside = { credential, sealed: some(), clientExtensionResults };
    const key = { to: passkey, sealed: some(), clientExtensionResults };
    const answers = [
      await list.sign(add, { passkey: beside }),
      await list.sign(add, { clientExtensionResults }),
      await ann.post('/chat-copy', { version: 2, from: 1, keys: [key] }),
      await ann.post('/chat-copy/pieces', { pieces: [piece(ann, 0, 2)], clientExtensionResults }),
      await ann.post('/chat-devices/reset', { entry: some(), clientExtensionResults }),
      await ann.get(`/chat-copy/keys?copy=${randomUUID()}&before=2&prf=${secret}`),
    ];
    for (const answer of answers) {
      expect(answer.status).toBe(400);
      expect(await answer.text()).not.toContain(secret);
    }
    expect(testApp.logs.length).toBeGreaterThan(0);
    expect(JSON.stringify(testApp.logs)).not.toContain(secret);
  });
});

describe('a passkey that goes', () => {
  it('opens what there was for thirty days, and nothing that comes after', async () => {
    const { ann, list, passkey, credential, signingKey } = await withCopy();
    const [second, other] = [randomUUID(), await ownPasskey(ann)];
    const add = { action: 'recovery_add', device: second, deviceClass: 'recovery' } as const;
    const same = { version: 1, from: 1, keys: keysFor(ann, { version: 1 }, second) };
    const beside = { copy: same, passkey: { credential: other, sealed: some() } };
    await ann.took(await list.sign(add, beside));
    const off = { action: 'recovery_remove', device: passkey, touchedBy: passkey } as const;
    await ann.took(await list.sign(off, { copy: newKey(ann, 2, ann.device, second) }));
    await ann.took(
      await ann.post('/chat-copy/pieces', { pieces: [piece(ann, 2, 1, 2), piece(ann, 0, 2, 2)] }),
    );
    // Another one is left, so nothing was set aside and nobody is told that it was.
    expect(await toldOf()).toEqual([]);
    // That one is given what was before too, for only a device can tell what opens.
    const third = await ann.another();
    await touches(third, other);
    const [found] = await copiesOf(third);
    expect(found?.keys.map(({ version }) => version)).toEqual([2, 1]);
    expect(found?.fronts.map(({ key, revision }) => [key, revision])).toEqual([
      [2, 2],
      [1, 1],
    ]);
    const older = `/chat-copy/fronts?copy=${found?.copy ?? ''}&before=2`;
    expect(await third.took(await third.get(older))).toEqual({
      fronts: [found?.fronts[1]],
      more: false,
    });

    const phone = await ann.another();
    await touches(phone, credential, true);
    const { signingKeys, copies } = await answerOf(phone);
    const [before] = copies;
    expect(signingKeys).toMatchObject([{ id: passkey, sealed: signingKey }]);
    expect([signingKeys[0]?.until, before?.keys[0]?.until]).not.toContain(null);
    expect(before).toMatchObject({
      keys: [{ version: 1, to: passkey }],
      fronts: [{ revision: 1, key: 1 }],
    });
    const path = `/chat-copy/pieces?copy=${before?.copy ?? ''}&before=9`;
    const { pieces } = await phone.took<ProtectedCopyPieces>(await phone.get(path));
    expect(pieces.map(({ number }) => number)).toEqual([1]);
    testApp.deps.clock.advance(30 * DAY);
    const later = await ann.another();
    await touches(later, credential, true);
    expect(await copiesOf(later)).toEqual([]);
  });

  it('off the account in any other way ends its key, and the copy waits for another one', async () => {
    const { ann, credential } = await withCopy();
    const now = testApp.deps.clock.now();
    await testApp.deps.db.transaction((tx) =>
      onPasskeyRemoved(tx, { userId: ann.account, credentialId: credential, now }),
    );
    expect(await copiesOf(ann)).toMatchObject([{ isDue: true, keys: [{ until: null }] }]);
    const phone = await ann.another();
    await touches(phone, credential, true);
    const [mine] = await copiesOf(phone);
    expect(mine?.keys[0]?.until).not.toBeNull();
    expect(await toldOf()).toEqual([]);
  });

  it('as the last one sets the copy aside, which is told by email', async () => {
    const { ann, list, passkey, credential } = await withCopy();
    await ann.took(
      await list.sign({ action: 'recovery_remove', device: passkey, touchedBy: passkey }),
    );
    expect(await toldOf()).toEqual([{ template: 'chats_copy_aside', userId: ann.account }]);
    expect(await copiesOf(ann)).toEqual([]);
    const phone = await ann.another();
    await touches(phone, credential, true);
    const [aside] = await copiesOf(phone);
    expect(aside?.asideUntil).not.toBeNull();
    // The list it was written under is given with it, for the server gives it nowhere else.
    expect(aside?.entries).toHaveLength(3);
  });

  it('is given the copy of before after a fresh start, told once as a fresh start', async () => {
    const { ann, credential } = await withCopy();
    const phone = await ann.another();
    const identity = hashOfText(some());
    const of = { version: 1, copy: copyIdOf(identity) };
    const copy = { version: 1, from: 0, keys: keysFor(phone, of, phone.device) };
    const reset = { entry: phone.entry({ identity }), copy };
    await phone.took(await phone.post('/chat-devices/reset', reset));
    expect(await toldOf()).toEqual([{ template: 'chats_fresh_start', userId: ann.account }]);
    await touches(phone, credential);
    // The new device has the new one, and the passkey the one of before.
    const copies = await copiesOf(phone);
    expect(copies.map(({ asideUntil }) => asideUntil === null)).toEqual([true, false]);
    expect(copies[0]?.keys).toMatchObject([{ to: phone.device }]);
  });
});

describe('what a day allows', () => {
  it('is ten new keys of one device, and an entry goes on without one', async () => {
    testApp.deps.clock.leaveOfDay(2 * 3_600_000);
    const { ann, list, passkey } = await withCopy();
    const tablet = await letsIn(ann, list, passkey);
    const turn = (version: number) =>
      ann.post('/chat-copy', newKey(ann, version, ann.device, passkey, tablet.device));
    // The first one came with the passkey, and one that is refused does not count.
    for (let version = 2; version <= COPY_VERSIONS_PER_DAY; version += 1) {
      testApp.deps.clock.advance(60_000);
      expect((await turn(version)).status).toBe(204);
      await refused(await turn(version), 'copy_moved');
    }
    const next = COPY_VERSIONS_PER_DAY + 1;
    await refused(await turn(next), 'daily_limit_reached');
    const off = { action: 'remove', device: tablet.device } as const;
    const copy = newKey(ann, next, ann.device, passkey);
    expect((await list.sign(off, { copy })).status).toBe(200);
    expect(await copiesOf(ann)).toMatchObject([{ version: COPY_VERSIONS_PER_DAY, isDue: true }]);
    await refused(await ann.post('/chat-copy', copy), 'daily_limit_reached');
    testApp.deps.clock.advance(DAY);
    expect((await ann.post('/chat-copy', copy)).status).toBe(204);
  });

  it('is twenty readings of the key with a passkey, and the devices have their own', async () => {
    const { ann, credential } = await withCopy();
    for (let n = 1; n <= COPY_KEYS_FOR_PASSKEY_PER_DAY; n += 1) {
      testApp.deps.clock.advance(1_000);
      await touches(ann, credential);
      expect((await ann.get('/chat-copy')).status).toBe(200);
    }
    testApp.deps.clock.advance(1_000);
    await touches(ann, credential);
    await refused(await ann.get('/chat-copy'), 'daily_limit_reached');
    // That touch is used up, so now it is the device that asks.
    expect((await ann.get('/chat-copy')).status).toBe(200);
  });

  it('leaves each device a part of its own, however much a stolen one has written', async () => {
    const { ann: stolen, list, passkey } = await withCopy();
    const tablet = await letsIn(stolen, list, passkey);
    testApp.deps.clock.advance(DAY);
    /** Sets the numbers of the day: those of the account, or those that each device has for itself. */
    const count = (whose: 'account' | 'device', part: number) =>
      getTestDb().execute(
        sql`update rate_limits set count = ${part}::float8 * case
              when key like '%:copy\\_replaced\\_kb%' then ${COPY_REPLACED_KB_PER_DAY}::int
              when key like '%:copy\\_written\\_kb%' then ${COPY_WRITTEN_KB_PER_DAY}::int
              when key like '%:copy\\_replaced%' then ${COPY_REPLACED_PER_DAY}::int
              else ${COPY_WRITES_PER_DAY}::int end
            where key like ${`u:${stolen.account}:copy\\_%`}
              and (key ~ ':copy_[a-z_]+:1d$') = ${whose === 'account'}`,
      );
    let revision = 1;
    const adds = async (by: TestPhone) => {
      const response = await by.post('/chat-copy/pieces', {
        pieces: [piece(by, revision + 1, 1), piece(by, 0, revision + 1)],
      });
      revision += response.status === 200 || response.status === 204 ? 1 : 0;
      return response;
    };
    await stolen.took(await adds(stolen));
    await count('account', 1);
    await tablet.took(await adds(tablet));
    await count('device', KEPT_PART);
    await refused(await adds(tablet), 'daily_limit_reached');

    // Of the new ones the last that came back with the passkey has the whole day, and no other any of it.
    const comesBack = async () => {
      const phone = await stolen.another();
      const back = { action: 'add', device: phone.device, by: passkey } as const;
      const keys = keysFor(stolen, { version: 1 }, phone.device);
      await phone.took(await list.sign(back, { copy: { version: 1, from: 1, keys } }, phone));
      return phone;
    };
    const before = await comesBack();
    await before.took(await adds(before));
    const phone = await comesBack();
    await refused(await adds(before), 'daily_limit_reached');
    await phone.took(await adds(phone));
    await count('device', KEPT_PART);
    await phone.took(await adds(phone));
    await count('device', 1);
    await refused(await adds(phone), 'daily_limit_reached');
  });

  it('leaves each device a part also of the large bodies of a day', async () => {
    const { ann: stolen, list, passkey } = await withCopy();
    const tablet = await letsIn(stolen, list, passkey);
    testApp.deps.clock.advance(DAY);
    const before = await letsIn(stolen, list, passkey);
    const last = await letsIn(stolen, list, passkey);
    await getTestDb().execute(
      sql`update app_flags set enabled = true where key = 'protected_groups'`,
    );
    flagsOf(testApp.deps).invalidate();
    /** A body as only a large group needs it. What is in it is looked at after it has counted. */
    const sends = (by: TestPhone) =>
      by.post('/protected-chats', { start: 'x'.repeat(3 * 1024 * 1024) });
    const counted = (part: number, whose: string) =>
      getTestDb().execute(
        sql`update rate_limits set count = ${Math.ceil(WRITTEN_KB_PER_DAY * part)}
            where key like ${`u:${stolen.account}:protected\\_body\\_kb${whose}`}`,
      );
    await refused(await sends(stolen), 'invalid_request');
    await counted(1, ':%');
    await refused(await sends(tablet), 'invalid_request');
    // Of the new ones the last that came back with the passkey has the whole day, and no other any of it.
    await refused(await sends(before), 'daily_limit_reached');
    await refused(await sends(last), 'invalid_request');
    await counted(KEPT_PART, '\\_%');
    await refused(await sends(tablet), 'daily_limit_reached');
  });

  it('keeps no text in the copy that a person deletes', async () => {
    const { ann } = await withCopy();
    const count = (what: string) =>
      getTestDb().execute(
        sql`update rate_limits set count = 1000000000
            where key like ${`u:${ann.account}:${what}%`}`,
      );
    const change = (n: number) => ({ pieces: [piece(ann, 1, n), piece(ann, 0, n)] });
    await ann.took(await ann.post('/chat-copy/pieces', change(2)));
    await count('copy_');
    await refused(await ann.post('/chat-copy/pieces', change(3)), 'daily_limit_reached');
    const gone = { numbers: [1], front: frontOf(ann, 3) };
    expect((await ann.post('/chat-copy/pieces/removed', gone)).status).toBe(204);
  });
});
