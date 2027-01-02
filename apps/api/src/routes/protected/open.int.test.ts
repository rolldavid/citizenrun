import {
  forgetRestoreMarkCompared,
  isPartOpen,
  isPartSaidOpen,
  writeRestoreMark,
} from '@citizenrun/db';
import type { PrivatePart } from '@citizenrun/db';
import { getTestDb, idAt } from '@citizenrun/db/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import {
  asking,
  chatting,
  closeEverySwitch,
  openProtected,
  refused,
} from '../../testing/protected-chats.ts';
import { TestPhone, hashOfText } from '../../testing/protected-phone.ts';
import type { TestResponse } from '../../testing/request.ts';

// What is open of private chats: a switch opens a part once, and a database that came back from a backup
// closes all of it until its marks were compared.

const PARTS: readonly PrivatePart[] = [
  'protected_chats',
  'protected_files',
  'protected_groups',
  'protected_linking',
  'protected_recovery',
];
let testApp: TestApp;

beforeEach(async () => {
  await openProtected(true);
  testApp = await createTestApp();
});

/** The database as after a start that the worker has not seen yet, or after a restore. */
const notCompared = () => forgetRestoreMarkCompared(getTestDb());
const compared = () => writeRestoreMark(getTestDb(), 1);
const openParts = async (isOpen: (part: PrivatePart) => Promise<boolean>) => {
  const open: PrivatePart[] = [];
  for (const part of PARTS) {
    if (await isOpen(part)) open.push(part);
  }
  return open;
};

/** Everything two people with a chat do, and somebody who comes back. Each is asked once. */
async function doings() {
  const { ann, ben, chat } = await chatting(testApp);
  const [cat, dan] = [await TestPhone.ready(testApp), await TestPhone.ready(testApp)];
  const pairing = await asking(dan);
  return {
    starting: () => cat.post('/protected-chats', cat.chatWith(ben).chat),
    sending: () => ann.post(`/chat-queues/${chat}/texts`, ann.text().body),
    reading: () => ben.post('/chat-queues/envelopes', { queues: [{ chat, after: 0 }] }),
    'letting a device in': () => dan.post(pairing.path, pairing.answer),
    'changing the list': () =>
      dan.post('/chat-devices/entries', {
        entry: dan.entry({
          number: 3,
          previous: hashOfText(pairing.answer.entry),
          action: 'remove',
          device: pairing.tablet.device,
        }),
        expected: 2,
        device: null,
      }),
    'coming back': () => cat.get('/chat-copy'),
  } satisfies Record<string, () => Promise<TestResponse>>;
}

describe('private chats in a database whose mark was not compared', () => {
  it('refuse everything although there are some, and take all of it once it was', async () => {
    const all = Object.entries(await doings());
    await notCompared();
    for (const [, ask] of all) {
      await refused(await ask(), 'protected_paused');
    }
    expect(await openParts((part) => isPartOpen(getTestDb(), part))).toEqual([]);

    await compared();
    for (const [name, ask] of all) {
      const answer = await ask();
      expect([name, answer.status < 300 ? '' : await answer.text()]).toEqual([name, '']);
    }
  });

  it('are closed as well where nobody has one yet and the switch is on', async () => {
    const eve = await TestPhone.ready(testApp);
    await notCompared();
    await refused(await eve.get('/chat-queues'), 'protected_paused');
  });

  it('bring no readable message back', async () => {
    const { ann, conversationId } = await chatting(testApp);
    await notCompared();
    const message = { id: idAt(testApp.deps.clock.now()), body: 'Hello there' };
    await refused(
      await ann.post(`/conversations/${conversationId}/messages`, message),
      'chat_protected',
    );
  });

  it('are said to be paused only when it takes longer than a start', async () => {
    const { ann } = await chatting(testApp);
    await notCompared();
    const db = getTestDb();
    const YEARS = 1_000_000_000;
    // As in the first minute after a start: refused, and nobody is told of a pause.
    expect(await isPartOpen(db, 'protected_chats')).toBe(false);
    expect(await isPartSaidOpen(db, 'protected_chats', YEARS)).toBe(true);
    expect(await isPartSaidOpen(db, 'protected_groups', YEARS)).toBe(false);
    expect(await isPartSaidOpen(db, 'protected_chats', 0)).toBe(false);
    const flagsOf = async () =>
      (await ann.took<{ flags: Record<string, unknown> }>(await ann.get('/me'))).flags;
    // However long it takes, they have begun: no page goes back to plain words.
    expect((await flagsOf())['protectedOnly']).toEqual({ enabled: true, message: null });
    await compared();
    expect(await flagsOf()).toMatchObject({
      protectedChats: { enabled: true, message: null },
      protectedOnly: { enabled: true, message: null },
    });
  });
});

describe('the switches', () => {
  it('open nothing by what is there of another part', async () => {
    await chatting(testApp);
    await closeEverySwitch();
    expect(await openParts((part) => isPartOpen(getTestDb(), part))).toEqual(['protected_chats']);
  });
});
