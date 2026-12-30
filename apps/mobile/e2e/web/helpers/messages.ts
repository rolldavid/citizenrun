import {
  ConversationLookupSchema,
  MeSchema,
  MessageViewSchema,
  StartConversationResponseSchema,
  UnreadMessageCountsSchema,
  newId,
} from '@citizenrun/shared';
import type {
  ConversationLookup,
  MarkConversationReadBody,
  SendMessageBody,
  StartConversationBody,
  UnreadMessageCounts,
} from '@citizenrun/shared';
import { expect, test } from '@playwright/test';
import type {
  Browser,
  BrowserContext,
  Locator,
  Page,
  Request,
  Response,
  WebSocket,
} from '@playwright/test';

import { SELECTORS } from '../../selectors.ts';
import { apiHeaders, operationPath, pathOf } from './api.ts';
import { seedUser, signedInState } from './session.ts';

// The people of the message journeys, each in a browser context of their own, and the API calls a
// journey makes for them. Nothing they send or read is printed.

/** A signed-in seed account: its handle and id, and its own context and page. */
export type Member = { handle: string; id: string; context: BrowserContext; page: Page };

/** The realtime socket's path. */
export const SOCKET_PATH = '/v1/ws';
const LIVE_WAIT_MS = 30_000;
/** How often `withLiveSocket` looks at what the page has done. */
const LIVE_POLL_MS = 50;

/**
 * A signed-in context and page for a seed account, with that account's client address. The page
 * keeps the real clock: the app makes each message's id from the time (a version 7 uuid), and the
 * server refuses an id from the future, so a frozen clock would refuse every message.
 */
export async function memberFor(browser: Browser, handle: string): Promise<Member> {
  const user = seedUser(handle);
  const storageState = await signedInState(browser, test.info().project.use.baseURL, user);
  const context = await browser.newContext({
    storageState,
    extraHTTPHeaders: { 'x-real-ip': user.address },
  });
  const page = await context.newPage();
  const answer = await context.request.get(operationPath('getMe'), {
    headers: await apiHeaders(page),
  });
  expect(answer.status(), 'E-ME-01 answers for the seed account').toBe(200);
  const me = MeSchema.parse(await answer.json());
  expect(me.handle).toBe(handle);
  return { handle, id: me.id, context, page };
}

/** E-MSG-13 from `member` towards `otherId`. */
export async function lookup(member: Member, otherId: string): Promise<ConversationLookup> {
  const answer = await member.context.request.get(pathOf('lookupConversation', otherId), {
    headers: await apiHeaders(member.page),
  });
  expect(answer.status(), 'E-MSG-13 answers').toBe(200);
  return ConversationLookupSchema.parse(await answer.json());
}

/**
 * The first account of `pool` for whom E-MSG-13 towards `withUserId` answers no conversation and a
 * request as the way to start one. The others' contexts are closed. Throws, naming the pool, when
 * none is left: a freshly seeded stack has every one again.
 */
export async function pickFreshRequester(
  browser: Browser,
  pool: readonly string[],
  withUserId: string,
): Promise<Member> {
  for (const handle of pool) {
    const member = await memberFor(browser, handle);
    const found = await lookup(member, withUserId);
    if (found.conversation === null && found.startMode === 'request') {
      return member;
    }
    await member.context.close();
  }
  throw new Error(
    `No account of ${pool.join(', ')} can still send a first request; reseed the stack`,
  );
}

/** When the pair's conversation is unread for `member`, E-MSG-09 with its last message's id. */
export async function markRead(member: Member, otherId: string): Promise<void> {
  const { conversation } = await lookup(member, otherId);
  if (conversation === null || !conversation.unread || conversation.lastMessage === null) {
    return;
  }
  const body: MarkConversationReadBody = { messageId: conversation.lastMessage.id };
  const answer = await member.context.request.post(
    pathOf('markConversationRead', conversation.id),
    { headers: await apiHeaders(member.page), data: body },
  );
  expect(answer.ok(), 'E-MSG-09 marks the conversation read').toBe(true);
}

/** GET /v1/messages/unread-count as `member` (E-MSG-12). */
export async function unreadCounts(member: Member): Promise<UnreadMessageCounts> {
  const answer = await member.context.request.get(operationPath('getUnreadMessageCounts'), {
    headers: await apiHeaders(member.page),
  });
  expect(answer.status(), 'E-MSG-12 answers').toBe(200);
  return UnreadMessageCountsSchema.parse(await answer.json());
}

/**
 * Runs `navigate` and resolves once the page's realtime socket is open and its badge counts are
 * settled. The resync of every open asks for Me again, on every route, so a request for Me made
 * after the socket shows the open. It asks for the counts again too, after their first request when
 * that one is still out: the wait is for the counts to have answered and for no request for either
 * to be out. A count asked for once more after that takes nothing back that a frame has set.
 * The order is that of the page's own events, not of two clocks.
 */
export async function withLiveSocket(page: Page, navigate: () => Promise<unknown>): Promise<void> {
  const mePath = operationPath('getMe');
  // The menu's count of unread chats, and the inbox's own of messages.
  const countsPaths: readonly string[] = [
    operationPath('getChatsUnread'),
    operationPath('getUnreadMessageCounts'),
  ];
  const seen = { socket: false, resync: false, counts: false };
  const out = new Set<Request>();
  const onSocket = (socket: WebSocket): void => {
    if (new URL(socket.url()).pathname === SOCKET_PATH) {
      seen.socket = true;
    }
  };
  const onRequest = (request: Request): void => {
    const { pathname } = new URL(request.url());
    if (request.method() !== 'GET' || (pathname !== mePath && !countsPaths.includes(pathname))) {
      return;
    }
    out.add(request);
    if (pathname === mePath && seen.socket) {
      seen.resync = true;
    }
  };
  const onResponse = (response: Response): void => {
    const asked = out.has(response.request()) && response.ok();
    if (asked && countsPaths.includes(new URL(response.url()).pathname)) {
      seen.counts = true;
    }
  };
  const onEnd = (request: Request): void => {
    out.delete(request);
  };
  const waitsFor = (): string => {
    if (!seen.socket) {
      return 'its socket';
    }
    if (!seen.resync) {
      return 'the resync';
    }
    if (!seen.counts) {
      return 'its counts';
    }
    return out.size > 0 ? 'an answer' : 'nothing';
  };
  page.on('websocket', onSocket);
  page.on('request', onRequest);
  page.on('response', onResponse);
  page.on('requestfinished', onEnd);
  page.on('requestfailed', onEnd);
  try {
    await navigate();
    await expect
      .poll(waitsFor, {
        message: 'What the page still waits for before it is live',
        intervals: [LIVE_POLL_MS],
        timeout: LIVE_WAIT_MS,
      })
      .toBe('nothing');
  } finally {
    page.off('websocket', onSocket);
    page.off('request', onRequest);
    page.off('response', onResponse);
    page.off('requestfinished', onEnd);
    page.off('requestfailed', onEnd);
  }
}

/**
 * Sends a message through the API: E-MSG-02 when the pair has no conversation, else E-MSG-05, with
 * a new version 7 id.
 */
export async function sendByApi(
  member: Member,
  otherId: string,
  body: string,
): Promise<{ conversationId: string; messageId: string }> {
  const headers = await apiHeaders(member.page);
  const { conversation } = await lookup(member, otherId);
  if (conversation === null) {
    const start: StartConversationBody = { userId: otherId, message: { id: newId(), body } };
    const answer = await member.context.request.post(operationPath('startConversation'), {
      headers,
      data: start,
    });
    expect(answer.status(), 'E-MSG-02 starts the conversation').toBe(201);
    const started = StartConversationResponseSchema.parse(await answer.json());
    return { conversationId: started.conversation.id, messageId: started.message.id };
  }
  const send: SendMessageBody = { id: newId(), body };
  const answer = await member.context.request.post(pathOf('sendMessage', conversation.id), {
    headers,
    data: send,
  });
  expect(answer.status(), 'E-MSG-05 sends the message').toBe(201);
  const sent = MessageViewSchema.parse(await answer.json());
  return { conversationId: conversation.id, messageId: sent.id };
}

/**
 * What a message shot masks beside the `-live` elements: any clock time on the page, and any live
 * part of a conversation row. Their times come from the server's clock, which no journey fixes.
 */
export function timeMasks(page: Page): Locator[] {
  return [
    page.getByText(/\d{1,2}:\d{2}/),
    page.getByTestId(SELECTORS.messages.row).locator('[data-testid$="-live"]'),
  ];
}
