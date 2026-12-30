/// <reference lib="dom" />
import {
  ConversationViewSchema,
  ErrorEnvelopeSchema,
  ListConversationsResponseSchema,
  newId,
} from '@citizenrun/shared';
import type { SendMessageBody } from '@citizenrun/shared';
import { expect, test } from '@playwright/test';
import type { Locator, Page, Request, WebSocket } from '@playwright/test';

import { SELECTORS } from '../selectors.ts';
import { expectNoA11yViolations } from './helpers/a11y.ts';
import { apiHeaders, operationPath, pathOf } from './helpers/api.ts';
import { t } from './helpers/catalog.ts';
import {
  SOCKET_PATH,
  lookup,
  markRead,
  memberFor,
  pickFreshRequester,
  sendByApi,
  timeMasks,
  unreadCounts,
  withLiveSocket,
} from './helpers/messages.ts';
import type { Member } from './helpers/messages.ts';
import { shot } from './helpers/shot.ts';

// TEST-e2e-message: what two people wrote before chats were private. It can be read and not written
// (private-chats.spec.ts writes); what the server still has to say of it arrives live, with the badge
// and "Seen"; a request ends after three messages; a declined request stays pending for its sender;
// with the socket closed, polling delivers.
// The four projects share one seeded database: A and B keep their conversation from project to
// project, and each project takes its requesters from two pools of accounts that have never
// written to B. The pages keep the real clock (see memberFor); every time on a capture is masked.

const { messages, profile } = SELECTORS;
/** The handles of the two members: B follows A, so A's first message is no request. */
const A_HANDLE = 'seed_user_12';
const B_HANDLE = 'seed_user_11';
/** A seed account with conversations of its own, whose last messages it sent. */
const INBOX_HANDLE = 'seed_user_01';
/** Two seed accounts whose seed conversation is longer than a phone's window. */
const LONG_HANDLES = ['seed_user_02', 'seed_user_03'] as const;
/** Accounts B does not follow and has no seed conversation with; each project uses one of each. */
const ACCEPTED_POOL = [
  'seed_user_33',
  'seed_user_34',
  'seed_user_36',
  'seed_user_37',
  'seed_user_38',
  'seed_user_39',
  'seed_user_31',
  'seed_user_32',
] as const;
const DECLINED_POOL = [
  'seed_user_25',
  'seed_user_26',
  'seed_user_27',
  'seed_user_28',
  'seed_user_40',
  'seed_user_41',
  'seed_user_42',
  'seed_user_43',
] as const;
/** The messages: fixed sentences, so each project's captures stay the same from run to run. */
const HELLO = 'Hello from the journey.';
const REPLY = 'Reply from the journey.';
const REQUESTS = ['Request one.', 'Request two.', 'Request three.'] as const;
const FOURTH = 'Request four.';
const DECLINED = 'A request to decline.';
const WHILE_CLOSED = 'Sent while the socket is closed.';
/** How soon a live change shows on the other member's page. */
const LIVE_MS = 2_000;
/** How soon a polled message shows: one poll of five seconds and its answer. */
const POLLED_MS = 7_000;
/** The width of the list pane beside a thread on a wide window. */
const LIST_PANE_WIDTH = 360;
/** The whole journey: four members, five steps and a polled thread. */
const JOURNEY_TIMEOUT_MS = 180_000;

/** The bubbles of a page that hold the text. */
function bubbles(page: Page, text: string) {
  return page.getByTestId(messages.bubble).filter({ hasText: text });
}

/** Where an element's lower edge is drawn, and what it says. */
type Drawn = { bottom: number; text: string };

/**
 * The lowest element a locator finds that is drawn, or null when none is: of a thread's bubbles,
 * the newest. A thread's list reuses its cells, so the order of the page is not the order of the
 * thread once it is long, and the page's last bubble need not be the newest message.
 */
function lowest(found: Locator): Promise<Drawn | null> {
  return found.evaluateAll((elements) => {
    let last: { bottom: number; text: string } | null = null;
    for (const element of elements) {
      const box = element.getBoundingClientRect();
      if (box.width > 0 && box.height > 0 && (last === null || box.bottom > last.bottom)) {
        last = {
          bottom: box.bottom,
          text: element.textContent,
        };
      }
    }
    return last;
  });
}

/** A chat of before: nothing can be written in it, and one line says why. */
async function expectOnlyRead(page: Page): Promise<void> {
  await expect(page.getByText(t('messages:thread.onlyRead'))).toBeVisible();
  await expect(page.getByTestId(messages.composer)).toHaveCount(0);
  await expect(page.getByTestId(messages.attach)).toHaveCount(0);
}

/** The id of the pair's conversation, which must exist. */
async function conversationId(member: Member, otherId: string): Promise<string> {
  const { conversation } = await lookup(member, otherId);
  if (conversation === null) {
    throw new Error(`${member.handle} has no conversation with the other member`);
  }
  return conversation.id;
}

/** Waits until the thread has drawn its messages, so a count of bubbles is the whole count. */
async function threadReady(page: Page): Promise<void> {
  await expect(page.getByTestId(messages.thread)).toBeVisible();
  await expect(page.getByTestId(messages.bubble).first()).toBeVisible();
}

test('messages arrive live, requests wait, and polling covers a closed socket', async ({
  browser,
}, testInfo) => {
  test.setTimeout(JOURNEY_TIMEOUT_MS);
  const phone = testInfo.project.name.startsWith('phone');
  const a = await memberFor(browser, A_HANDLE);
  const b = await memberFor(browser, B_HANDLE);
  const others: Member[] = [];
  try {
    // Set-up: a conversation an earlier project left unread no longer counts, and B's pages are
    // open with their sockets live. A phone's bar carries the badge on every destination, so
    // it is read on Explore; on a wide window the rail carries it beside the inbox.
    await markRead(b, a.id);
    const m0 = (await unreadCounts(b)).messages;
    const bInbox = phone ? await b.context.newPage() : b.page;
    const badgePage = phone ? b.page : bInbox;
    if (phone) {
      await withLiveSocket(b.page, () => b.page.goto('/'));
    }
    await withLiveSocket(bInbox, () => bInbox.goto('/chats'));
    await expect(bInbox.getByTestId(messages.inbox)).toBeVisible();
    await expectNoA11yViolations(bInbox);

    // Step 1: A wrote to B before chats were private. The chat can be read, and one line says why
    // nothing can be written.
    await sendByApi(a, b.id, HELLO);
    await withLiveSocket(a.page, () => a.page.goto(`/u/${B_HANDLE}`));
    await a.page.getByTestId(profile.messageButton).click();
    await expect(a.page).toHaveURL(/\/chats\/dm\/[0-9a-f-]+$/);
    await threadReady(a.page);
    const hello = bubbles(a.page, HELLO);
    await expect(hello.last()).toBeVisible();
    await expectOnlyRead(a.page);
    await expectNoA11yViolations(a.page);

    // Step 2: within two seconds, with no reload, B's badge counts it and B's inbox lists it.
    const helloRow = bInbox.getByTestId(messages.row).filter({ hasText: HELLO });
    await Promise.all([
      expect(badgePage.getByTestId(messages.unreadBadge)).toHaveText(String(m0 + 1), {
        timeout: LIVE_MS,
      }),
      expect(helloRow).toBeVisible({ timeout: LIVE_MS }),
    ]);
    await expectNoA11yViolations(bInbox);
    await shot(bInbox, 'messages-inbox', { mask: timeMasks(bInbox) });

    // Step 3: B opens it; A sees "Seen" under the message. B's reply then reaches A, and "Seen"
    // leaves, because a newer message from B stands after A's.
    await bInbox.bringToFront();
    await helloRow.first().click();
    await threadReady(bInbox);
    await expect(bubbles(bInbox, HELLO).last()).toBeVisible();
    const seen = a.page.getByTestId(messages.seen);
    // It may stand under an older message until B has read this one.
    await expect(async () => {
      const seenBox = await seen.boundingBox();
      const newestHello = await lowest(hello);
      if (seenBox === null || newestHello === null) {
        throw new Error('"Seen" or the message is not drawn');
      }
      expect(seenBox.y).toBeGreaterThanOrEqual(newestHello.bottom - 1);
    }).toPass({ timeout: LIVE_MS });
    await expectNoA11yViolations(a.page);
    await shot(a.page, 'messages-thread', { mask: timeMasks(a.page) });
    const replies = bubbles(a.page, REPLY);
    const repliesBefore = await replies.count();
    await sendByApi(b, a.id, REPLY);
    await expect(replies).toHaveCount(repliesBefore + 1, { timeout: LIVE_MS });
    await expect(seen).toBeHidden();
    await expectNoA11yViolations(a.page);
    await expectNoA11yViolations(bInbox);

    // Step 4: C, whom B does not follow, has written three messages; the API refuses a fourth. B reads
    // the request, and answers it nowhere but in a private chat.
    const c = await pickFreshRequester(browser, ACCEPTED_POOL, b.id);
    others.push(c);
    for (const text of REQUESTS) await sendByApi(c, b.id, text);
    const requestId = await conversationId(c, b.id);
    const fourthBody: SendMessageBody = { id: newId(), body: FOURTH };
    const fourth = await c.context.request.post(pathOf('sendMessage', requestId), {
      headers: await apiHeaders(c.page),
      data: fourthBody,
    });
    expect(fourth.status(), 'E-MSG-05 refuses a fourth request message').toBe(422);
    expect(ErrorEnvelopeSchema.parse(await fourth.json()).error.code).toBe('awaiting_reply');
    await withLiveSocket(bInbox, () => bInbox.goto('/chats'));
    const requestsRow = bInbox.getByTestId(messages.requestsRow);
    await expect(requestsRow).toContainText(/[1-9]/);
    await requestsRow.click();
    // The inbox stays in the document behind the requests of a phone, with older requests of these words.
    const rows = bInbox.getByTestId(messages.row).filter({ visible: true });
    const requestRow = rows
      .filter({ hasText: REQUESTS[2] })
      .or(rows.filter({ hasText: c.handle }))
      .first();
    await expect(requestRow).toBeVisible();
    await expectNoA11yViolations(bInbox);
    await shot(bInbox, 'messages-requests', { mask: timeMasks(bInbox) });
    await requestRow.click();
    await threadReady(bInbox);
    await expectOnlyRead(bInbox);
    await expect(bInbox.getByTestId(messages.requestAccept)).toHaveCount(0);
    await expectNoA11yViolations(bInbox);

    // Step 4b: a declined request stays pending for its sender.
    const d = await pickFreshRequester(browser, DECLINED_POOL, b.id);
    others.push(d);
    await withLiveSocket(bInbox, () => bInbox.goto('/chats/requests'));
    const declinedRequest = await sendByApi(d, b.id, DECLINED);
    const declinedRow = bInbox.getByTestId(messages.row).filter({ hasText: DECLINED });
    await expect(declinedRow).toBeVisible({ timeout: LIVE_MS });
    const declined = await b.context.request.post(
      pathOf('declineConversation', declinedRequest.conversationId),
      { headers: await apiHeaders(b.page) },
    );
    expect(declined.ok(), 'E-MSG-08 declines the request').toBe(true);
    await withLiveSocket(bInbox, () => bInbox.goto('/chats/requests'));
    await expect(bInbox.getByTestId(messages.row).first()).toBeVisible();
    await expect(declinedRow).toHaveCount(0);
    const dHeaders = await apiHeaders(d.page);
    const asSender = await d.context.request.get(
      pathOf('getConversation', declinedRequest.conversationId),
      { headers: dHeaders },
    );
    expect(asSender.status(), 'E-MSG-03 answers for the sender').toBe(200);
    expect(ConversationViewSchema.parse(await asSender.json()).state).toBe('request_outgoing');
    const senderInbox = await d.context.request.get(operationPath('listConversations'), {
      headers: dHeaders,
      params: { box: 'inbox' },
    });
    expect(senderInbox.status(), 'E-MSG-01 answers for the sender').toBe(200);
    expect(
      ListConversationsResponseSchema.parse(await senderInbox.json()).items.map(({ id }) => id),
    ).toContain(declinedRequest.conversationId);
    await expectNoA11yViolations(bInbox);

    const pairId = await conversationId(a, b.id);
    await withLiveSocket(bInbox, () => bInbox.goto(`/chats/dm/${pairId}`));
    await threadReady(bInbox);

    // Step 5: every socket B's page opens is closed as a failure; polling still delivers.
    const routed = { count: 0 };
    const sockets: WebSocket[] = [];
    const onSocket = (socket: WebSocket): void => {
      if (new URL(socket.url()).pathname === SOCKET_PATH) {
        sockets.push(socket);
      }
    };
    const listPath = pathOf('listMessages', pairId);
    const polls = { count: 0 };
    const onRequest = (request: Request): void => {
      if (request.method() === 'GET' && new URL(request.url()).pathname === listPath) {
        polls.count += 1;
      }
    };
    await bInbox.routeWebSocket(
      (url) => url.pathname === SOCKET_PATH,
      async (socket) => {
        routed.count += 1;
        await socket.close({ code: 1011, reason: 'journey' });
      },
    );
    bInbox.on('websocket', onSocket);
    await bInbox.bringToFront();
    await bInbox.reload();
    bInbox.on('request', onRequest);
    await threadReady(bInbox);
    // The first load, then the first poll five seconds later.
    await expect
      .poll(() => polls.count, { message: 'the thread is polled', timeout: 20_000 })
      .toBeGreaterThanOrEqual(2);
    const closedBubbles = bubbles(bInbox, WHILE_CLOSED);
    const closedBefore = await closedBubbles.count();
    await sendByApi(a, b.id, WHILE_CLOSED);
    await expect(closedBubbles).toHaveCount(closedBefore + 1, { timeout: POLLED_MS });
    expect(routed.count, 'the page tried its socket').toBeGreaterThan(0);
    expect(sockets.filter((socket) => !socket.isClosed())).toEqual([]);
    bInbox.off('request', onRequest);
    bInbox.off('websocket', onSocket);
    await expectNoA11yViolations(bInbox);

    // Step 6: a wide window shows the list and the thread side by side, the list 360 wide; a phone
    // shows the thread alone.
    await expect(bInbox).toHaveURL(new RegExp(`/chats/dm/${pairId}$`));
    await expect(bInbox.getByTestId(messages.thread)).toBeVisible();
    if (phone) {
      await expect(bInbox.getByTestId(messages.inbox)).toBeHidden();
    } else {
      await expect(bInbox.getByTestId(messages.inbox)).toBeVisible();
      const pane = await bInbox.getByTestId(messages.listPane).boundingBox();
      if (pane === null) {
        throw new Error('The list pane is not drawn');
      }
      expect(Math.abs(pane.width - LIST_PANE_WIDTH)).toBeLessThanOrEqual(1);
    }
    await expectNoA11yViolations(bInbox);
  } finally {
    for (const member of [a, b, ...others]) {
      await member.context.close();
    }
  }
});

test('the newest message stays in view in a small window and as messages arrive', async ({
  browser,
}, testInfo) => {
  const reader = await memberFor(browser, LONG_HANDLES[0]);
  const other = await memberFor(browser, LONG_HANDLES[1]);
  const { page } = reader;
  // The list moves to its end as it does on a phone, not at once.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const id = await conversationId(reader, other.id);
  await withLiveSocket(page, () => page.goto(`/chats/dm/${id}`));
  await threadReady(page);
  /** Waits until the thread's newest bubble stands whole over the list's lower edge. */
  const newestInView = (text: string): Promise<void> =>
    expect
      .poll(
        async () => {
          const newest = await lowest(page.getByTestId(messages.bubble));
          const list = await page.getByTestId(messages.thread).boundingBox();
          if (newest === null || list === null) return null;
          const under = Math.max(0, Math.round(newest.bottom - (list.y + list.height)));
          return `${newest.text.includes(text) ? 'newest' : 'older'}, ${String(under)} below`;
        },
        { message: `"${text}" is in view`, timeout: LIVE_MS },
      )
      .toBe('newest, 0 below');
  await newestInView('');
  // The room a keyboard takes from a small phone's window.
  await page.setViewportSize({ width: page.viewportSize()?.width ?? 0, height: 420 });
  await newestInView('');
  // Answers at several moments after one's own from another device, each a few lines high.
  for (const [at, wait] of [0, 40, 80, 160].entries()) {
    const mark = `${testInfo.project.name} ${String(testInfo.retry)} ${String(at)}.`;
    await sendByApi(reader, other.id, `Own ${mark}`);
    await page.waitForTimeout(wait);
    await sendByApi(other, reader.id, `Answer ${mark} ${'One more line of it. '.repeat(6)}`.trim());
    await newestInView(`Answer ${mark}`);
  }
  await reader.context.close();
  await other.context.close();
});

test('a thread is drawn with the code that came with the inbox', async ({ browser }) => {
  const member = await memberFor(browser, INBOX_HANDLE);
  const { page } = member;
  await page.goto('/chats');
  const row = page.getByTestId(messages.row).first();
  await expect(row).toBeVisible();
  await page.waitForLoadState('networkidle');
  // From here no code arrives: each request for it is left waiting, as on a slow connection.
  await page.route('**/*.js', () => undefined);
  await row.click();
  await expect(page.getByTestId(messages.thread)).toBeVisible();
  await expect(page.getByTestId(messages.bubble).first()).toBeVisible();
  await member.context.close();
});

/** The field of the chat in view; on a phone the page under it is kept, out of sight. */
function fieldInView(page: Page): Locator {
  return page.getByTestId(messages.composer).filter({ visible: true });
}

test('who sends with the arrow goes on writing, also after the first message of a chat', async ({
  browser,
}) => {
  // The two have no chat yet, so the first message makes it, and its page gets another address. The
  // other one follows the writer, who then sends no request.
  const other = await memberFor(browser, LONG_HANDLES[0]);
  const writer = await pickFreshRequester(browser, ACCEPTED_POOL, other.id);
  const followed = await other.context.request.post(pathOf('followUser', writer.id), {
    headers: await apiHeaders(other.page),
  });
  expect(followed.ok(), 'the writer is followed').toBe(true);
  const { page } = writer;
  await page.goto(`/u/${other.handle}`);
  await page.getByTestId(profile.messageButton).click();
  await expect(page).toHaveURL(/\/chats\/dm\/to-/);
  const field = page.getByTestId(messages.composer);
  await field.click();
  await page.keyboard.type('First');
  await page.getByTestId(messages.send).click();
  await expect(field).toBeFocused();
  await expect(page).toHaveURL(/\/chats\/dm\/[0-9a-f-]+$/);
  await expect(bubbles(page, 'First')).toHaveCount(1);
  await expect(field).toBeFocused();
  // The next words need no press.
  await page.keyboard.type('Second');
  await page.getByTestId(messages.send).click();
  await expect(bubbles(page, 'Second')).toHaveCount(1);
  await expect(field).toBeFocused();

  // Whoever put the keyboard away before the press does not get it back; a mouse has none.
  await page.keyboard.type('Third');
  await field.blur();
  await page.getByTestId(messages.send).click();
  await expect(bubbles(page, 'Third')).toHaveCount(1);
  const isMouse = await page.evaluate(() => matchMedia('(pointer: fine)').matches);
  await (isMouse ? expect(field) : expect(field).not).toBeFocused();

  // Sent in a chat that was there before, it brings no keyboard up in the next one that is opened.
  await other.page.goto('/chats');
  const rows = other.page.getByTestId(messages.row);
  await rows.filter({ hasText: 'Third' }).click();
  await fieldInView(other.page).click();
  await other.page.keyboard.type('Fourth');
  await other.page.getByTestId(messages.send).filter({ visible: true }).click();
  await expect(bubbles(other.page, 'Fourth')).toHaveCount(1);
  if (!isMouse) {
    await other.page.goBack();
    await rows.filter({ hasNotText: 'Fourth' }).first().click();
    await expect(fieldInView(other.page)).toBeVisible();
    await expect(fieldInView(other.page)).not.toBeFocused();
  }
  await writer.context.close();
  await other.context.close();
});
