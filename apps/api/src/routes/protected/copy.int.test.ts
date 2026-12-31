import { randomBytes, randomUUID } from 'node:crypto';
import { passkeys, sessions } from '@citizenrun/db';
import {
  fetchPresignedGet,
  getTestDb,
  insertPasskey,
  uploadWithPolicy,
} from '@citizenrun/db/testing';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  COPY_KEYS_FOR_PASSKEY_PER_DAY,
  COPY_TURNS_PER_DAY,
} from '../../services/protected/limits.ts';
import { onPasskeyRemoved } from '../../services/protected/on-passkey-removed.ts';
import type { ProtectedCopies, ProtectedCopyPieces } from '../../services/protected/wire.ts';
import { sha256Hex } from '@citizenrun/shared/crypto';
import { flagsOf } from '../../deps.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { FakeEntry } from '../../testing/fakes/signature-checks.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import { openProtected, refused } from '../../testing/protected-chats.ts';
import { TestPhone, hashOfText, some } from '../../testing/protected-phone.ts';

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

const keysFor = (...to: string[]) => to.map((one) => ({ to: one, sealed: some() }));
const newKey = (version: number, ...to: string[]) => ({
  version,
  from: version - 1,
  keys: keysFor(...to),
});
const piece = (number: number, revision: number, key = 1, bytes = 40) => ({
  ...{ number, revision, key },
  data: some(bytes),
});
/** The front piece as it comes beside another change. */
const frontOf = (revision: number, key = 1) => ({ revision, key, data: some() });
const copiesOf = async (phone: TestPhone) =>
  (await phone.took<ProtectedCopies>(await phone.get('/chat-copy'))).copies;
const toldOf = async () =>
  (await queuedJobs(testApp.deps.db, 'notify.email')).map(({ data }) => data);

/** Somebody with a passkey on the list and a copy with one text in it. */
async function withCopy() {
  const ann = await TestPhone.ready(testApp);
  const list = new Signer(ann);
  const [passkey, credential, signingKey] = [randomUUID(), await ownPasskey(ann), some()];
  const copy = newKey(1, ann.device, passkey);
  const add = { action: 'recovery_add', device: passkey, deviceClass: 'recovery' } as const;
  const beside = { copy, passkey: { credential, sealed: signingKey } };
  await ann.took(await list.sign(add, beside));
  const pieces = [piece(1, 1), piece(0, 1)];
  await ann.took(await ann.post('/chat-copy/pieces', { pieces }));
  return { ann, list, passkey, credential, signingKey, copy, pieces };
}

/** Another device of the same person, let in by the passkey and with the key of the copy. */
async function letsIn(ann: TestPhone, list: Signer, passkey: string): Promise<TestPhone> {
  const tablet = await ann.another();
  const add = { action: 'add', device: tablet.device, by: passkey } as const;
  const copy = { version: 1, from: 1, keys: keysFor(tablet.device) };
  await tablet.took(await list.sign(add, { copy }, tablet));
  return tablet;
}

describe('the sealed copy', () => {
  it('is given to the devices and to a proved passkey, each with the key for it', async () => {
    const { ann, passkey, credential, signingKey, copy, pieces } = await withCopy();
    const [own, forPasskey] = copy.keys;
    const [mine] = await copiesOf(ann);
    expect(mine).toMatchObject({
      ...{ version: 1, highest: 1, isDue: false, moreKeys: false },
      ...{ signingKey: null, asideUntil: null, entries: null },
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
    expect(await copiesOf(phone)).toMatchObject([
      { signingKey, keys: [{ to: passkey, sealed: forPasskey?.sealed }] },
    ]);
    // The touch gives the key once. The pieces come for an hour after it, and the older keys for minutes.
    await refused(await phone.get('/chat-copy'), 'device_not_active');
    const keys = `/chat-copy/keys?copy=${mine?.copy ?? ''}&before=9`;
    expect((await phone.get(keys)).status).toBe(200);
    testApp.deps.clock.advance(5 * 60_000);
    await refused(await phone.get(keys), 'device_not_active');
    expect((await phone.get(path)).status).toBe(200);
    testApp.deps.clock.advance(55 * 60_000);
    await refused(await phone.get(path), 'device_not_active');
    await touches(phone, credential);
    expect(await copiesOf(phone)).toHaveLength(1);
    // Nobody else gets it, with a passkey of their own or by its id.
    const ben = await TestPhone.ready(testApp);
    expect(await copiesOf(ben)).toEqual([]);
    await refused(await ben.get(path), 'not_found');
    await refused(await ben.get(keys), 'not_found');
  });

  it('is closed with its switch, and what a person deletes goes all the same', async () => {
    const { ann, list, passkey } = await withCopy();
    const tablet = await letsIn(ann, list, passkey);
    await turnRecovery(false);
    flagsOf(testApp.deps).invalidate();
    const pieces = [piece(2, 1), piece(0, 2)];
    await refused(await ann.get('/chat-copy'), 'protected_paused');
    await refused(await ann.post('/chat-copy/pieces', { pieces }), 'protected_paused');
    const large = { revision: 2, key: 1, bytes: 300_000 };
    await refused(await ann.post('/chat-copy/pieces/1', large), 'protected_paused');
    const gone = { numbers: [1], front: frontOf(2) };
    expect((await ann.post('/chat-copy/pieces/removed', gone)).status).toBe(204);
    // The list goes on, and the key with it.
    const off = { action: 'remove', device: tablet.device } as const;
    const copy = newKey(2, ann.device, passkey);
    expect((await list.sign(off, { copy })).status).toBe(200);
  });

  it('says where the other devices are, when one of them was faster or the key is due', async () => {
    const { ann, list, passkey } = await withCopy();
    const again = await ann.post('/chat-copy/pieces', { pieces: [piece(1, 1), piece(0, 1)] });
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({
      error: { code: 'copy_moved', copy: { version: 1, highest: 1, isDue: false } },
    });

    const tablet = await letsIn(ann, list, passkey);
    await ann.took(await list.sign({ action: 'remove', device: tablet.device }));
    const next = { pieces: [piece(1, 2, 1), piece(0, 2, 1)] };
    const due = await ann.post('/chat-copy/pieces', next);
    expect([due.status, await due.json()]).toMatchObject([
      409,
      { error: { code: 'copy_missing', copy: { version: 1, isDue: true } } },
    ]);
    const turned = newKey(2, ann.device, passkey);
    expect((await ann.post('/chat-copy', turned)).status).toBe(204);
    const pieces = [piece(1, 2, 2), piece(0, 2, 2)];
    expect((await ann.post('/chat-copy/pieces', { pieces })).status).toBe(204);
  });

  it('takes a large piece only when it is there, and gives a link to it', async () => {
    const { ann } = await withCopy();
    const bytes = randomBytes(200_000);
    const ask = { revision: 1, key: 1, bytes: bytes.length };
    const { upload } = await ann.took<{ upload: Parameters<typeof uploadWithPolicy>[0] }>(
      await ann.post('/chat-copy/pieces/2', ask),
    );
    const arrived = { revision: 1, front: frontOf(2) };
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
      await ann.post('/chat-copy/pieces', { pieces: [piece(0, 2)], clientExtensionResults }),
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
    const same = { version: 1, from: 1, keys: keysFor(second) };
    const beside = { copy: same, passkey: { credential: other, sealed: some() } };
    await ann.took(await list.sign(add, beside));
    const off = { action: 'recovery_remove', device: passkey } as const;
    await ann.took(await list.sign(off, { copy: newKey(2, ann.device, second) }));
    await ann.took(
      await ann.post('/chat-copy/pieces', { pieces: [piece(2, 1, 2), piece(0, 2, 2)] }),
    );
    // Another one is left, so nothing was set aside and nobody is told that it was.
    expect(await toldOf()).toEqual([]);

    const phone = await ann.another();
    await touches(phone, credential, true);
    const [before] = await copiesOf(phone);
    expect(before).toMatchObject({
      ...{ signingKey, keys: [{ version: 1, to: passkey }] },
      fronts: [{ revision: 1, key: 1 }],
    });
    expect(before?.keys[0]?.until).not.toBeNull();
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
    await ann.took(await list.sign({ action: 'recovery_remove', device: passkey }));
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
    const reset = { entry: phone.entry({ identity }), copy: newKey(1, phone.device) };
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
  it('is ten new keys without an entry, and one that is refused does not count', async () => {
    const { ann, passkey } = await withCopy();
    const turn = (version: number) => ann.post('/chat-copy', newKey(version, ann.device, passkey));
    for (let version = 2; version <= COPY_TURNS_PER_DAY + 1; version += 1) {
      testApp.deps.clock.advance(60_000);
      expect((await turn(version)).status).toBe(204);
      await refused(await turn(version), 'copy_moved');
    }
    await refused(await turn(COPY_TURNS_PER_DAY + 2), 'daily_limit_reached');
    testApp.deps.clock.advance(DAY);
    expect((await turn(COPY_TURNS_PER_DAY + 2)).status).toBe(204);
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

  it('keeps no text in the copy that a person deletes', async () => {
    const { ann } = await withCopy();
    const count = (what: string) =>
      getTestDb().execute(
        sql`update rate_limits set count = 1000000000
            where key like ${`u:${ann.account}:${what}%`}`,
      );
    const change = (n: number) => ({ pieces: [piece(1, n), piece(0, n)] });
    await ann.took(await ann.post('/chat-copy/pieces', change(2)));
    await count('copy_');
    await refused(await ann.post('/chat-copy/pieces', change(3)), 'daily_limit_reached');
    const gone = { numbers: [1], front: frontOf(3) };
    expect((await ann.post('/chat-copy/pieces/removed', gone)).status).toBe(204);
  });
});
