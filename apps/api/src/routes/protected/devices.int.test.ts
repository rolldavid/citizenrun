import { randomUUID } from 'node:crypto';
import { insertBlock } from '@citizenrun/db/testing';
import { databaseProblems } from '@citizenrun/messaging/server/store';
import { PROTECTED_STORE_TABLES } from '@citizenrun/messaging/server/protected';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { signIn } from '../../testing/auth.ts';
import { fakeProof } from '../../testing/fakes/signature-checks.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import { asking, openProtected, refused, two } from '../../testing/protected-chats.ts';
import { TestPhone, hashOfText, some, wire } from '../../testing/protected-phone.ts';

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
    // What a reset leaves out goes with its sessions, by the person's own act.
    const lists = all.filter(({ kind }) => kind === 'device_list');
    expect(lists).toEqual([entry(1), entry(2), entry(1)]);
    expect(all.filter(({ kind }) => kind === 'session_ended')).toEqual([
      { kind: 'session_ended', tokenHash: expect.any(String) as unknown, isClosed: true },
      { kind: 'session_ended', tokenHash: expect.any(String) as unknown, isClosed: true },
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
