import { randomUUID } from 'node:crypto';
import { getTestDb } from '@citizenrun/db/testing';
import { ERROR_CODES } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { expect } from 'vitest';
import type { ProtectedQueue } from '../services/protected/wire.ts';
import type { TestApp } from './app.ts';
import { TestPhone, hashOfText, some } from './protected-phone.ts';
import type { TestResponse } from './request.ts';

// Two people in a protected chat, for the tests of its routes.

/** Turns the switch of protected chats, and with it those of the ways to another device. */
export const openProtected = (enabled: boolean) =>
  getTestDb().execute(
    sql`update app_flags set enabled = ${enabled}
        where key in ('protected_chats', 'protected_linking', 'protected_recovery')`,
  );

/** Turns every switch there is off. */
export const closeEverySwitch = () =>
  getTestDb().execute(sql`update app_flags set enabled = false`);

/** That a request was refused with this code and its status. */
export async function refused(response: TestResponse, code: ErrorCode): Promise<void> {
  const body = await response.json<{ error?: { code: string } }>();
  expect(body.error?.code).toBe(code);
  expect(response.status).toBe(ERROR_CODES[code].status);
}

/** Two people who follow each other in nothing; `policy`: from whom the second takes messages. */
export async function two(testApp: TestApp, policy: 'everyone' | 'following' = 'everyone') {
  const ann = await TestPhone.ready(testApp);
  const ben = await TestPhone.ready(testApp, { dmPolicy: policy });
  return { ann, ben };
}

/** The two in a chat with one text, which the second has entered. */
export async function chatting(testApp: TestApp) {
  const { ann, ben } = await two(testApp);
  const { chat: body, text, token } = ann.chatWith(ben);
  const chat = await ann.took<{ chat: string; conversationId: string }>(
    await ann.post('/protected-chats', body),
  );
  // Nobody follows anybody here, so it may begin as a request.
  await ben.took(await ben.post(`/conversations/${chat.conversationId}/accept`));
  return { ann, ben, chat: chat.chat, conversationId: chat.conversationId, text, token };
}

/** Another phone of a person that asks to be let in, and what the first one says to it. */
export async function asking(ann: TestPhone) {
  const tablet = await ann.another();
  const [request, offer] = [randomUUID(), some()];
  await tablet.took(await tablet.post('/chat-devices/pairings', { request, offer }));
  const path = `/chat-devices/pairings/${request}`;
  const { queues } = await ann.took<{ queues: ProtectedQueue[] }>(await ann.get('/chat-queues'));
  const [own] = queues;
  const answer = {
    entry: ann.entry({
      number: 2,
      previous: hashOfText(ann.firstEntry().entry),
      action: 'add',
      device: tablet.device,
      request,
    }),
    expected: 1,
    answer: some(),
    ownChange: {
      period: 1,
      epoch: 0,
      change: some(),
      removed: [],
      invitation: ann.startOf([tablet]).invitation,
      isRenewal: false,
      sendNumber: 1,
      // The number of before: the entry above moves it.
      lists: own?.lists ?? 0,
    },
  };
  return { tablet, path, offer, own, answer };
}

type Envelopes = {
  queues: { chat: string; head: number; envelopes: { place: number; bytes: string | null }[] }[];
};
/** What waits for a device in a chat, after this place. */
export const waiting = async (phone: TestPhone, chat: string, after: number) => {
  const body = { queues: [{ chat, after }] };
  const { queues } = await phone.took<Envelopes>(await phone.post('/chat-queues/envelopes', body));
  return queues[0]?.envelopes ?? null;
};
