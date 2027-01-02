import { randomUUID } from 'node:crypto';
import { fakeProof, getTestDb, insertBlock } from '@citizenrun/db/testing';
import { databaseProblems } from '@citizenrun/messaging/server/store';
import { PROTECTED_STORE_TABLES } from '@citizenrun/messaging/server/protected';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { signIn } from '../../testing/auth.ts';
import { duringChange } from '../../testing/held-writes.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import { asking, openProtected, refused, two } from '../../testing/protected-chats.ts';
import { TestPhone, hashOfText, some, wire } from '../../testing/protected-phone.ts';
import type { TestResponse } from '../../testing/request.ts';

// The devices of a person: their signed list, their codes and their sign-ins.

let testApp: TestApp;

beforeEach(async () => {
  await openProtected(true);
  testApp = await createTestApp();
});

describe('the tables of protected chats', () => {
  it('are what the package needs', async () => {
    expect(await databaseProblems(testApp.deps.db, PROTECTED_STORE_TABLES)).toEqual([]);
  });
});

describe('devices', () => {
  it('leave each entry of their list, and each reset, to the log a restore reads', async () => {
    const kept = async () => {
      const jobs = await queuedJobs(testApp.deps.db, 'replay.log');
      return jobs.map(({ data }) => data as { kind: string; accountId?: string; number?: number });
    };
    const ann = await TestPhone.ready(testApp);
    const { path, answer } = await asking(ann);
    const entry = (number: number) =>
      expect.objectContaining({ kind: 'device_list', accountId: ann.account, number }) as unknown;
    expect(await kept()).toEqual([entry(1)]);
    // An answer that is refused leaves none.
    const late = { ...answer, ownChange: { ...answer.ownChange, lists: 0 } };
    await refused(await ann.post(path, late), 'list_changed');
    expect(await kept()).toHaveLength(1);
    await ann.took(await ann.post(path, answer));
    expect(await kept()).toEqual([entry(1), entry(2)]);
    const fresh = await ann.another();
    const first = fresh.entry({ identity: hashOfText(some()) });
    await fresh.took(await fresh.post('/chat-devices/reset', { entry: first }));
    const all = await kept();
    // What a reset leaves out goes with its sessions, which a restore does not tell of it either (D-1265).
    const lists = all.filter(({ kind }) => kind === 'device_list');
    expect(lists).toEqual([entry(1), entry(2), entry(1)]);
    expect(all.filter(({ kind }) => kind === 'session_ended')).toEqual([
      { kind: 'session_ended', tokenHash: expect.any(String) as unknown, isClosed: false },
      { kind: 'session_ended', tokenHash: expect.any(String) as unknown, isClosed: false },
    ]);
  });

  it('begin with a list of one, and nobody has any before', async () => {
    const ann = await TestPhone.signedIn(testApp);
    await refused(await ann.get('/chat-devices'), 'not_found');
    await refused(await ann.get('/chat-queues'), 'device_not_active');
    const first = ann.firstEntry();
    expect(await ann.took(await ann.post('/chat-devices/entries', first))).toEqual({ number: 1 });
    expect(await ann.took(await ann.post('/chat-devices/packages', ann.packages(2)))).toEqual({
      left: 2,
    });
    expect(await ann.took(await ann.get('/chat-devices'))).toMatchObject({
      account: ann.account,
      entries: [first.entry],
      packagesLeft: 2,
      devices: [{ device: ann.device, deviceClass: 'ios', isThis: true }],
    });
  });

  it('refuse an entry that does not follow, or is not theirs', async () => {
    const [ann, ben] = [await TestPhone.ready(testApp), await TestPhone.signedIn(testApp)];
    await refused(
      await ann.post('/chat-devices/entries', { ...ann.firstEntry(), expected: 0 }),
      'list_changed',
    );
    await refused(
      await ben.post('/chat-devices/entries', {
        ...ben.firstEntry(),
        entry: ann.firstEntry().entry,
      }),
      'signature_invalid',
    );
  });

  it('hear that the clock is wrong for a package whose time is over', async () => {
    const ann = await TestPhone.ready(testApp);
    await refused(await ann.post('/chat-devices/packages', ann.packages(1, -1)), 'clock_wrong');
  });

  it('keep a package as long as it says itself, and take none that is over', async () => {
    const ann = await TestPhone.ready(testApp);
    const said = ann.packages(1, 40);
    const longer = said.packages.map((one) => ({ ...one, expiresAt: one.expiresAt + 30 * 86_400 }));
    await ann.took(await ann.post('/chat-devices/packages', { packages: longer }));
    const kept = await getTestDb().execute<{ days: number }>(
      sql`select extract(epoch from expires_at)::float8 as days from chat_key_packages
          where device_id = ${ann.device}::uuid and last_resort`,
      'objects',
    );
    expect(kept).toEqual([{ days: said.packages[0]?.expiresAt }]);
    await refused(await ann.post('/chat-devices/packages', ann.packages(1, -1)), 'clock_wrong');
  });

  it('come onto the list by a code, together with their place in the own chat', async () => {
    const ann = await TestPhone.ready(testApp);
    const { tablet, path, offer, own, answer } = await asking(ann);
    expect(await ann.took(await ann.get(path))).toMatchObject({ offer, answer: null, place: null });
    const late = { ...answer, ownChange: { ...answer.ownChange, lists: 0 } };
    await refused(await ann.post(path, late), 'list_changed');
    expect(await ann.took(await ann.post(path, answer))).toEqual({ place: 2 });
    const found = await tablet.took<{ entries: string[] }>(await tablet.get(path));
    expect(found).toMatchObject({ answer: answer.answer, place: 2 });
    expect(found.entries).toHaveLength(2);
    const { devices } = await tablet.took<{ devices: { device: string; isThis: boolean }[] }>(
      await tablet.get('/chat-devices'),
    );
    expect(devices.find(({ isThis }) => isThis)?.device).toBe(tablet.device);
    expect(devices).toHaveLength(2);
    expect(await tablet.took(await tablet.get('/chat-queues'))).toMatchObject({
      queues: [{ chat: own?.chat, kind: 'own', epoch: 1, invitedAt: 2 }],
    });
    await refused(await ann.post(path, answer), 'not_found');
  });

  it('are signed out when they are taken off the list, and learn it', async () => {
    const ann = await TestPhone.ready(testApp);
    const { tablet, path, answer } = await asking(ann);
    await ann.took(await ann.post(path, answer));
    await tablet.took(await tablet.get('/chat-devices'));
    const removed = ann.entry({
      number: 3,
      previous: hashOfText(answer.entry),
      action: 'remove',
      device: tablet.device,
    });
    const body = { entry: removed, expected: 2, device: null };
    await ann.took(await ann.post('/chat-devices/entries', body));
    await refused(await tablet.get('/chat-devices'), 'session_closed');
    await ann.took(await ann.get('/chat-devices'));
  });

  it('are tied to a new session by a signature, once for each value', async () => {
    const ann = await TestPhone.ready(testApp);
    const auth = await signIn(testApp.deps.db, { id: ann.account }, 'bearer');
    const post = (path: string, body?: unknown) =>
      testApp.request.post(`/v1${path}`, { auth, body });
    await refused(await post('/chat-devices/packages', ann.packages(1)), 'device_not_active');
    const given = await ann.took<{ value: string; session: string }>(
      await post('/chat-devices/proofs'),
    );
    const { value, session } = given;
    const answer = (signature: Buffer) =>
      post('/chat-devices/proofs/answer', {
        device: ann.device,
        value,
        signature: wire(signature),
      });
    // One of another device uses the value up.
    await refused(await answer(fakeProof(randomUUID(), session, value)), 'proof_invalid');
    await refused(await answer(fakeProof(ann.device, session, value)), 'proof_invalid');
    const next = await ann.took<typeof given>(await post('/chat-devices/proofs'));
    const done = await post('/chat-devices/proofs/answer', {
      device: ann.device,
      value: next.value,
      signature: wire(fakeProof(ann.device, next.session, next.value)),
    });
    expect(done.status).toBe(204);
    expect((await post('/chat-devices/packages', ann.packages(1))).status).toBe(200);
  });

  it('that a request names must be the one of its session; without a name it is served as before', async () => {
    const { ann, ben } = await two(testApp);
    for (const phone of [ann, ann.naming()]) {
      await phone.took(await phone.get('/chat-queues'));
      await phone.took(await phone.post('/chat-devices/packages', phone.packages(1)));
    }
    // Another tab of the browser has signed Ann in where the chats of Ben are still open.
    ann.naming(ben.device);
    await refused(await ann.get('/chat-queues'), 'device_not_active');
    await refused(await ann.post('/chat-devices/packages', ann.packages(1)), 'device_not_active');
    await refused(await ann.post('/protected-chats', ann.chatWith(ben).chat), 'device_not_active');
  });

  it('named by a session of another own device is told so, and can sign in', async () => {
    const ann = await TestPhone.ready(testApp);
    const { tablet, path, answer } = await asking(ann);
    await ann.took(await ann.post(path, answer));
    type Own = { devices: { device: string; isThis: boolean }[] };
    const isThis = async (): Promise<string[]> => {
      const { devices } = await tablet.took<Own>(await tablet.get('/chat-devices'));
      return devices.filter((one) => one.isThis).map(({ device }) => device);
    };
    expect(await isThis()).toEqual([tablet.device]);
    tablet.naming(ann.device);
    expect(await isThis()).toEqual([]);
    const { value, session } = await tablet.took<{ value: string; session: string }>(
      await tablet.post('/chat-devices/proofs'),
    );
    const signature = wire(fakeProof(ann.device, session, value));
    const proof = { device: ann.device, value, signature };
    await tablet.took(await tablet.post('/chat-devices/proofs/answer', proof));
    expect(await isThis()).toEqual([ann.device]);
    await tablet.took(await tablet.get('/chat-queues'));
  });

  it('are shown to who may see the person, and to nobody who is blocked', async () => {
    const { ann, ben } = await two(testApp);
    const ask = (phone: TestPhone, account: string) =>
      phone.post('/chat-identities', {
        people: [{ account, known: 0, identity: null }],
        handles: false,
      });
    expect(await ann.took(await ask(ann, ben.account))).toMatchObject({
      lists: [{ account: ben.account }],
    });
    await insertBlock(testApp.deps.db, { blockerId: ben.account, blockedId: ann.account });
    expect(await ann.took(await ask(ann, ben.account))).toEqual({ lists: [] });
    const devices = [{ account: ben.account, device: ben.device }];
    await refused(await ann.post('/chat-packages', { chat: null, devices }), 'not_found');
  });
});

describe('a fresh start', () => {
  /** What is told by email, by whose account. */
  const told = async () =>
    (await queuedJobs(testApp.deps.db, 'notify.email')).map(({ data }) => data);
  const mailTo = ({ account }: TestPhone) => ({ template: 'chats_fresh_start', userId: account });
  const anew = (phone: TestPhone) => phone.entry({ identity: hashOfText(some()) });
  const startsFresh = (phone: TestPhone, entry = anew(phone)) =>
    phone.post('/chat-devices/reset', { entry });

  it('is told to a person who had a device, and says nothing of any device', async () => {
    const ann = await TestPhone.ready(testApp);
    const phone = await ann.another();
    await phone.took(await startsFresh(phone));
    // Logged out, and not told to delete what it holds (D-1265).
    await refused(await ann.get('/chat-devices'), 'unauthenticated');
    expect(await told()).toEqual([mailTo(ann)]);
  });

  it('is told each time, however many devices went', async () => {
    const ann = await TestPhone.ready(testApp);
    const { path, answer } = await asking(ann);
    await ann.took(await ann.post(path, answer));
    const [phone, next] = [await ann.another(), await ann.another()];
    await phone.took(await startsFresh(phone));
    expect(await told()).toEqual([mailTo(ann)]);
    testApp.deps.clock.advance(60_000);
    await next.took(await startsFresh(next));
    expect(await told()).toEqual([mailTo(ann), mailTo(ann)]);
  });

  it('is told of no first device, and of none that joins, changes or goes', async () => {
    const ann = await TestPhone.ready(testApp);
    const { tablet, path, answer } = await asking(ann);
    await ann.took(await ann.post(path, answer));
    const off = { number: 3, previous: hashOfText(answer.entry), action: 'remove' } as const;
    const entry = ann.entry({ ...off, device: tablet.device });
    await ann.took(await ann.post('/chat-devices/entries', { entry, expected: 2, device: null }));
    // Nobody had a device here, so nothing was taken from them.
    const ben = await TestPhone.signedIn(testApp);
    await ben.took(await startsFresh(ben));
    expect(await told()).toEqual([]);
  });

  it('that is refused is told to nobody', async () => {
    const ann = await TestPhone.ready(testApp);
    const [phone, ben] = [await ann.another(), await TestPhone.signedIn(testApp)];
    await refused(await startsFresh(phone, some()), 'signature_invalid');
    await refused(await startsFresh(phone, anew(ben)), 'signature_invalid');
    await refused(await startsFresh(phone, ann.firstEntry().entry), 'list_changed');
    testApp.deps.clock.advance(60 * 60_000);
    await refused(await startsFresh(phone), 'recent_sign_in_required');
    await ann.took(await ann.get('/chat-devices'));
    expect(await told()).toEqual([]);
  });

  /** Both are sent while the list of the account is held, and go on one after the other. */
  const atOnce = (ann: TestPhone, sends: () => Promise<TestResponse>[]) =>
    duringChange(
      (tx) =>
        tx.execute(
          sql`select 1 from chat_identities where account_id = ${ann.account}::uuid for update`,
        ),
      () => Promise.all(sends()),
    );

  it('is told once when the same one comes twice at the same time', async () => {
    const ann = await TestPhone.ready(testApp);
    const phone = await ann.another();
    const entry = anew(phone);
    const answers = await atOnce(ann, () => [startsFresh(phone, entry), startsFresh(phone, entry)]);
    expect(answers.map(({ status }) => status).sort()).toEqual([204, 409]);
    expect(await told()).toEqual([mailTo(ann)]);
  });

  it('is told for each of two at the same time, for the second ends the first', async () => {
    const ann = await TestPhone.ready(testApp);
    const phones = [await ann.another(), await ann.another()];
    const answers = await atOnce(ann, () => phones.map((phone) => startsFresh(phone)));
    expect(answers.map(({ status }) => status)).toEqual([204, 204]);
    expect(await told()).toEqual([mailTo(ann), mailTo(ann)]);
    const open = await Promise.all(phones.map((phone) => phone.get('/chat-devices')));
    expect(open.map(({ status }) => status).sort()).toEqual([200, 401]);
  });
});
