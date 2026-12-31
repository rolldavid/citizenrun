/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
import type { Page, Route, WebSocketRoute } from '@playwright/test';

import { SELECTORS } from '../selectors.ts';
import { storeOrigin } from '../store-origin.ts';

import { expectNoA11yViolations } from './helpers/a11y.ts';

// Chats as a person uses them, on a list and a history long enough to go wrong: what is scrolled,
// what stays in its place and what is asked for. A stand-in answers every request of the page, so
// the journeys need no server and send nothing.

const { messages } = SELECTORS;
const ROOM = '01890000-0000-7000-8000-0000000071a1';
const OFFICE = '01890000-0000-7000-8000-0000000071a2';
const CHATS = 2_000;
const PAGE = 25;
const HISTORY = 400;
const START = Date.parse('2026-12-28T12:00:00.000Z');
/** How far a line may be from where it stood, in CSS pixels. */
const STILL = 2;

type Json = Record<string, unknown>;

const LEE: Json = {
  id: '01890000-0000-7000-8000-0000000071a3',
  handle: 'test_lee',
  name: 'Lee Fixture',
  avatar: null,
  claimedPerson: null,
  viewer: { following: false },
};

const SUBJECT: Json = {
  kind: 'office',
  id: OFFICE,
  slug: 'zz-school-board-3',
  name: 'School Board, District 3',
  place: 'Cedar Bend',
  officeTypeId: 'school-board',
  photo: null,
  photoCredit: null,
  standing: 'current',
};

function idOf(series: number, n: number): string {
  return `01890000-0000-7000-${String(series)}-${String(n).padStart(12, '0')}`;
}

function message(position: number, fields: Json = {}): Json {
  return {
    id: idOf(8001, position),
    position,
    sendKey: null,
    author: LEE,
    own: false,
    sentAt: new Date(START + position * 20_000).toISOString(),
    status: 'sent',
    body:
      position % 7 === 0
        ? `Message ${String(position)} is a longer one, so that no two lines of the history are of one height, and the list has to measure each of them.`
        : `Message ${String(position)}`,
    replyTo: null,
    attachment: null,
    shared: null,
    canRemove: false,
    ...fields,
  };
}

function chat(n: number): Json {
  const kind = (['discussion', 'dm', 'group'] as const)[n % 3] ?? 'dm';
  return {
    kind,
    id: n === 0 ? ROOM : idOf(8002, n),
    title: n === 0 ? 'School Board, District 3' : `Chat ${String(n)}`,
    subtitle: kind === 'discussion' ? 'Cedar Bend' : null,
    photo: null,
    activityAt: new Date(START - n * 60_000).toISOString(),
    preview: {
      author: 'Lee',
      own: false,
      text: `Line ${String(n)}`,
      attachment: null,
      shared: false,
    },
    unread: n % 5 === 1,
    muted: false,
    subject: kind === 'discussion' ? SUBJECT : null,
    personId: kind === 'dm' ? idOf(8003, n) : null,
  };
}

const GROUP: Json = {
  kind: 'group',
  title: 'Neighbors for Cedar Bend',
  subject: null,
  audience: 'invited_members',
  role: 'owner',
  memberCount: 3,
};

const open = { enabled: true, message: null };
const ME: Json = {
  id: '01890000-0000-7000-8000-0000000000f1',
  handle: 'test_fixture',
  name: 'Fixture Person',
  bio: null,
  link: null,
  avatar: null,
  avatarPending: false,
  email: 'fixture@example.test',
  emailStatus: 'ok',
  signInMethods: ['email'],
  role: 'user',
  status: 'active',
  suspension: null,
  onboardingStep: 'done',
  onboardedAt: '2026-01-15T12:00:00.000Z',
  createdAt: '2026-01-15T11:59:00.000Z',
  newAccountUntil: '2026-01-22T11:59:00.000Z',
  handleChangeAvailableAt: null,
  issues: [],
  locale: 'en',
  age: { method: 'none', sourceTier: null, checkedAt: '2026-01-15T11:59:00.000Z' },
  consents: {
    terms: { agreedVersion: '1', currentVersion: '1' },
    contentPolicy: { agreedVersion: '1', currentVersion: '1' },
    privacyPolicy: { agreedVersion: '1', currentVersion: '1' },
    needed: [],
  },
  session: {
    platform: 'web',
    authenticatedAt: '2026-12-28T12:00:00.000Z',
    expiresAt: '2027-12-28T12:00:00.000Z',
    sensitiveActionsUntil: '2026-12-28T12:15:00.000Z',
  },
  location: {
    isSet: false,
    precision: null,
    districtCount: 0,
    bbox: null,
    placeName: null,
    officeCount: 0,
    needsConfirmation: false,
  },
  notificationSettings: {},
  unreadNotifications: 0,
  calendarFeedEnabled: false,
  tagPolicy: 'everyone',
  bioHeld: false,
  flags: {
    signupsOpen: open,
    postingOpen: open,
    uploadsOpen: open,
    webVideoOpen: open,
    dmsOpen: open,
    sharesOpen: open,
    protectedChats: { enabled: false, message: null },
    protectedFiles: { enabled: false, message: null },
    protectedGroups: { enabled: false, message: null },
    protectedLinking: { enabled: false, message: null },
    protectedRecovery: { enabled: false, message: null },
    protectedOnly: { enabled: false, message: null },
  },
  personalize: true,
  dmPolicy: 'everyone',
  acceptsHelp: false,
};

/** Who is in the group of these journeys: the viewer, who owns it, and two others. */
function members(): Json[] {
  return [
    {
      ref: idOf(8003, 1),
      user: { ...LEE, id: ME['id'], handle: ME['handle'], name: ME['name'] },
      role: 'owner',
    },
    { ref: idOf(8003, 2), user: LEE, role: 'admin' },
    {
      ref: idOf(8003, 3),
      user: { ...LEE, id: idOf(8004, 3), handle: 'test_jo', name: 'Jo Fixture' },
      role: 'member',
    },
  ];
}
const INVITATION = idOf(8005, 1);
const FILE_UPLOAD = idOf(8008, 1);
/** The stack's own object store: the page's policy lets a browser send a file to no other. */
const BUCKET = storeOrigin(process.env.TEST_S3_ENDPOINT);
/** Where a file is saved from: the app opens an address of a store only over https, or on this machine. */
const FILES = 'https://files.example.test';
const AGENDA: Json = {
  id: idOf(8008, 2),
  kind: 'file',
  state: 'ready',
  name: 'Agenda.pdf',
  contentType: 'application/pdf',
  sizeBytes: 2_048,
  width: null,
  height: null,
  durationMs: null,
  blurhash: null,
};

type Server = {
  /** What was asked, as "GET /v1/chats?filter=all". */
  asked: string[];
  room: Json & { revision: number; latestPosition: number; lastReadPosition: number };
  history: Json[];
  changed: Json[];
  member: boolean;
  /** Whether discussions and groups let anybody in. */
  joinsOpen: boolean;
  members: Json[];
  invited: boolean;
  /** Every socket the page opened, and the rooms it asked to hear of. */
  sockets: WebSocketRoute[];
  watched: (string | null)[];
  /** How far the page said that the room was read. */
  reads: number[];
  /** Tells the page's newest socket that the room has changed. */
  tell: () => void;
  /** Somebody else writes. */
  write: (position: number) => void;
};

function roomPage(server: Server, query: URLSearchParams): Json {
  const size = 40;
  const all = server.history;
  const before = query.get('before');
  const after = query.get('after');
  const around = query.get('around');
  let from = Math.max(0, all.length - size);
  let to = all.length;
  if (before !== null) {
    to = all.findIndex((one) => (one['position'] as number) >= Number(before));
    from = Math.max(0, to - size);
  } else if (after !== null) {
    from = all.findIndex((one) => (one['position'] as number) > Number(after));
    to = Math.min(all.length, from + size);
  } else if (around !== null) {
    const at = all.findIndex((one) => (one['position'] as number) >= Number(around));
    from = Math.max(0, at - size / 2);
    to = Math.min(all.length, from + size);
  }
  const part = all.slice(from, to);
  return {
    messages: part,
    pending: [],
    hasBefore: from > 0,
    hasAfter: to < all.length,
    before: from > 0 ? (part[0]?.['position'] ?? null) : null,
    after: to < all.length ? (part.at(-1)?.['position'] ?? null) : null,
    revision: server.room.revision,
  };
}

/**
 * What a sign-in leaves in the browser. Without it a page that the server wrote for a visitor asks for
 * nobody, and this person has no cookie the server could read.
 */
async function rememberSignIn(page: Page): Promise<void> {
  const { authenticatedAt } = ME['session'] as { authenticatedAt: string };
  await page.addInitScript(
    ([name, value]) => {
      if (localStorage.getItem(name) === null) localStorage.setItem(name, value);
    },
    ['s1:session.epoch', JSON.stringify({ id: '1-2-3-4', signedInAt: authenticatedAt })] as const,
  );
}

async function serve(page: Page, room: Json = {}, count = HISTORY): Promise<Server> {
  await rememberSignIn(page);
  const server: Server = {
    asked: [],
    room: {
      id: ROOM,
      kind: 'discussion',
      title: SUBJECT['name'],
      subject: SUBJECT,
      movedTo: null,
      audience: 'any_member_signed_in',
      state: 'open',
      epoch: 1,
      role: 'member',
      muted: false,
      send: { can: true, attachments: [], links: true, slowModeSeconds: 0, nextAt: null },
      memberCount: null,
      ...room,
      revision: count,
      latestPosition: count,
      lastReadPosition: (room['lastReadPosition'] as number | undefined) ?? count,
    },
    history: Array.from({ length: count }, (_, at) => message(at + 1)),
    changed: [],
    member: true,
    joinsOpen: true,
    members: members(),
    invited: true,
    sockets: [],
    watched: [],
    reads: [],
    tell: () => {
      server.sockets.at(-1)?.send(
        JSON.stringify({
          type: 'room',
          roomId: ROOM,
          revision: server.room.revision,
          spreadMs: 250,
        }),
      );
    },
    write: (position) => {
      const arrived = message(position);
      server.history.push(arrived);
      server.changed.push(arrived);
      server.room = { ...server.room, revision: position, latestPosition: position };
    },
  };
  const door = (): Json =>
    server.joinsOpen
      ? { state: server.member ? 'joined' : 'left', roomId: ROOM, epoch: 1, subject: SUBJECT }
      : { state: 'paused', roomId: null, epoch: null, subject: SUBJECT };
  const answer = async (route: Route): Promise<void> => {
    const request = route.request();
    const { pathname, searchParams, search } = new URL(request.url());
    const asked = `${request.method()} ${pathname}`;
    server.asked.push(asked + search);
    const reply = (body: unknown, status = 200): Promise<void> =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    const own = `/v1/rooms/${ROOM}`;
    switch (asked) {
      case 'GET /v1/me':
        return reply(ME);
      case 'GET /v1/chats': {
        const filter = searchParams.get('filter');
        const from = Number(searchParams.get('cursor') ?? '0');
        const kept = Array.from({ length: CHATS }, (_, n) => chat(n)).filter(
          ({ kind }) =>
            (filter === 'all' || kind === filter) && (server.joinsOpen || kind === 'dm'),
        );
        return reply({
          threads: kept.slice(from, from + PAGE),
          nextCursor: from + PAGE < kept.length ? String(from + PAGE) : null,
          asOf: new Date(START).toISOString(),
          headChanged: false,
          joinsOpen: server.joinsOpen,
          addedByFollowsAt: null,
          refreshSeconds: 60,
        });
      }
      case 'GET /v1/chats/unread':
        return reply({
          dms: 2,
          groups: 1,
          discussions: 0,
          requests: 1,
          invitations: 0,
          threads: 3,
          refreshSeconds: 60,
        });
      case `GET ${own}`:
        return reply(
          server.member
            ? { access: 'member', room: server.room }
            : { access: 'none', subject: SUBJECT },
        );
      case `GET /v1/discussions/office/${OFFICE}`:
        return reply(door());
      case `GET ${own}/messages`:
        return reply(roomPage(server, searchParams));
      case `GET ${own}/changes`: {
        const seen = Number(searchParams.get('after'));
        return reply({
          changed: server.changed.filter((one) => (one['position'] as number) > seen),
          removedIds: [],
          revision: server.room.revision,
          more: false,
          reset: false,
        });
      }
      case `POST ${own}/messages`: {
        const input = request.postDataJSON() as {
          sendKey: string;
          body?: string;
          uploadId?: string;
        };
        const position = server.room.latestPosition + 1;
        const stored = message(position, {
          sendKey: input.sendKey,
          body: input.body ?? null,
          attachment: input.uploadId === FILE_UPLOAD ? AGENDA : null,
          own: true,
          canRemove: true,
          author: { ...LEE, id: ME['id'], handle: ME['handle'], name: ME['name'] },
        });
        server.history.push(stored);
        server.room = { ...server.room, revision: position, latestPosition: position };
        return reply(stored, 201);
      }
      case `POST ${own}/read`: {
        const { position } = request.postDataJSON() as { position: number };
        server.reads.push(position);
        return reply({ position });
      }
      case `POST ${own}/leave`:
        server.member = false;
        return reply({ epoch: 1 });
      case `POST ${own}/rejoin`:
        server.member = true;
        return reply(door());
      case 'GET /v1/conversations':
        return reply({
          items:
            searchParams.get('box') === 'requests'
              ? []
              : [
                  {
                    id: idOf(8006, 1),
                    other: LEE,
                    state: 'active',
                    muted: false,
                    unread: false,
                    lastReadId: null,
                    otherLastReadId: null,
                    canSend: true,
                    requestMessagesLeft: null,
                    linksClickable: true,
                    unverifiedCandidate: false,
                    lastMessage: null,
                    createdAt: '2026-12-01T12:00:00.000Z',
                  },
                ],
          nextCursor: null,
        });
      case 'POST /v1/groups': {
        const input = request.postDataJSON() as { name: string };
        server.room = { ...server.room, ...GROUP, title: input.name };
        return reply({ room: server.room, invitations: [] }, 201);
      }
      case 'GET /v1/invitations':
        return reply({
          invitations: server.invited
            ? [
                {
                  id: INVITATION,
                  groupName: GROUP['title'],
                  inviter: LEE,
                  createdAt: '2026-12-28T10:00:00.000Z',
                  expiresAt: '2027-01-27T10:00:00.000Z',
                },
              ]
            : [],
          nextCursor: null,
        });
      case `POST /v1/invitations/${INVITATION}/accept`:
        server.invited = false;
        return reply({ room: server.room });
      case `GET ${own}/members`:
        return reply({ members: server.members, nextCursor: null });
      case `GET ${own}/invitations`:
        return reply({ invitations: [] });
      case `DELETE ${own}/members/${idOf(8003, 3)}`:
        server.members = server.members.filter(({ ref }) => ref !== idOf(8003, 3));
        return route.fulfill({ status: 204 });
      case `POST ${own}/transfer`:
        server.room = { ...server.room, role: 'admin' };
        return route.fulfill({ status: 204 });
      case 'POST /v1/uploads':
        return reply(
          {
            uploadId: FILE_UPLOAD,
            key: 'chat/fixture',
            method: 'PUT',
            url: `${BUCKET}/upload`,
            fields: {},
            headers: {},
            maxBytes: 25_000_000,
            expiresAt: '2099-01-01T00:00:00.000Z',
          },
          201,
        );
      case 'POST /v1/chat-attachments/links': {
        const { items } = request.postDataJSON() as { items: Json[] };
        return reply({
          links: items.map((item) => ({
            ...item,
            url: `${FILES}/agenda.pdf`,
            expiresAt: '2099-01-01T00:00:00.000Z',
          })),
        });
      }
      case `POST /v1/discussions/office/${OFFICE}/report`:
        return reply({ id: idOf(8007, 1) }, 201);
      default:
        return reply({ error: { code: 'not_found', message: 'stand-in', fields: {} } }, 404);
    }
  };
  await page.route('**/v1/**', answer);
  await page.routeWebSocket('**/v1/**', (socket) => {
    server.sockets.push(socket);
    socket.onMessage((text) => {
      const frame = JSON.parse(String(text)) as {
        type: string;
        id?: number;
        roomId?: string | null;
        seq?: number;
      };
      if (frame.type === 'ping') socket.send(JSON.stringify({ type: 'pong', id: frame.id }));
      if (frame.type !== 'watch') return;
      const roomId = frame.roomId ?? null;
      server.watched.push(roomId);
      if (roomId === null) return;
      socket.send(
        JSON.stringify({
          type: 'watching',
          roomId,
          seq: frame.seq,
          revision: server.room.revision,
          spreadMs: 250,
        }),
      );
    });
  });
  return server;
}

/** The element of a list that scrolls. */
async function scrollBy(page: Page, testId: string, distance: number): Promise<number> {
  return page.getByTestId(testId).evaluate((list, by) => {
    const all = [list, ...list.querySelectorAll('*')];
    const scroller = all.find(
      (one) =>
        one.scrollHeight > one.clientHeight + 1 &&
        ['auto', 'scroll'].includes(getComputedStyle(one).overflowY),
    );
    if (scroller === undefined) throw new Error('nothing scrolls');
    scroller.scrollTop += by;
    return scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
  }, distance);
}

async function topOf(page: Page, text: string): Promise<number> {
  const box = await page.getByText(text, { exact: true }).boundingBox();
  if (box === null) throw new Error(`${text} is not drawn`);
  return box.y;
}

/** Lets a page that was asked for arrive and be measured. */
async function rest(page: Page): Promise<void> {
  await page.waitForTimeout(500);
}

test('the list reads on as it is scrolled, draws few rows, and keeps its filter', async ({
  page,
}) => {
  const server = await serve(page);
  await page.goto('/chats');
  await expect(page.getByTestId(messages.row).first()).toBeVisible();
  await expect(page.getByTestId(messages.requestsRow)).toBeVisible();
  for (let turn = 0; turn < 12; turn += 1) {
    await scrollBy(page, messages.inbox, 1_600);
    await page.waitForTimeout(120);
  }
  const pages = server.asked.filter((one) => one.startsWith('GET /v1/chats?filter=all&cursor='));
  expect(
    pages.filter((one, at) => pages.indexOf(one) !== at),
    'no older page twice',
  ).toEqual([]);
  expect(pages.length).toBeGreaterThan(4);
  expect(await page.getByTestId(messages.row).count()).toBeLessThan(60);
  await expectNoA11yViolations(page);

  await page.getByTestId(messages.filterGroup).click();
  await expect(page.getByTestId(messages.row).first()).toContainText('Chat 2');
  expect(await page.getByTestId(messages.requestsRow).count()).toBe(1);
  expect(server.asked).toContain('GET /v1/chats?filter=group');
});

test('a discussion opens at its end, and older messages move nothing under the eyes', async ({
  page,
}) => {
  const server = await serve(page);
  await page.goto(`/chats/discussion/${ROOM}`);
  await expect(page.getByText(`Message ${String(HISTORY)}`, { exact: true })).toBeVisible();
  await rest(page);
  // The button to the newest message is there for nobody who is at it.
  await expect(page.getByTestId(messages.toNewest)).toHaveCount(0);
  await expectNoA11yViolations(page);

  // Up, a little at a time, until older pages have come; the line in view stays where it is.
  for (let turn = 0; turn < 8; turn += 1) {
    await scrollBy(page, messages.thread, -500);
    await page.waitForTimeout(60);
    const [shown, before] = await page.evaluate((testId) => {
      const middle = window.innerHeight / 2;
      const lines = [...document.querySelectorAll(`[data-testid="${testId}-text"]`)]
        .map((one) => [one.textContent, one.getBoundingClientRect().top] as const)
        .sort((a, b) => Math.abs(a[1] - middle) - Math.abs(b[1] - middle));
      return lines[0] ?? ['', 0];
    }, messages.bubble);
    await rest(page);
    expect(Math.abs((await topOf(page, shown)) - before), `after ${String(turn)}`).toBeLessThan(
      STILL,
    );
  }
  const pages = server.asked.filter((one) => one.includes('/messages?before='));
  expect(pages.length).toBeGreaterThan(0);
  expect(new Set(pages).size, 'no page twice').toBe(pages.length);

  // Somebody writes: the reader stays, and is told.
  server.write(HISTORY + 1);
  server.tell();
  await expect(page.getByTestId(messages.toNewest)).toContainText('New messages', {
    timeout: 15_000,
  });
  await page.getByTestId(messages.toNewest).click();
  await expect(page.getByText(`Message ${String(HISTORY + 1)}`, { exact: true })).toBeInViewport();
});

test('a discussion with something new opens at that line', async ({ page }) => {
  await serve(page, { lastReadPosition: 200 });
  await page.goto(`/chats/discussion/${ROOM}`);
  await expect(page.getByText('Message 201', { exact: true })).toBeInViewport();
  await expect(page.getByTestId(messages.newLine)).toBeInViewport();
  await rest(page);
  await expect(page.getByTestId(messages.newLine)).toBeInViewport();
});

test('what is written stands at the end at once, and once', async ({ page }) => {
  const server = await serve(page);
  await page.goto(`/chats/discussion/${ROOM}`);
  await expect(page.getByText(`Message ${String(HISTORY)}`, { exact: true })).toBeVisible();
  for (const words of ['First of mine', 'Second of mine']) {
    await page.getByTestId(messages.composer).fill(words);
    await page.getByTestId(messages.send).click();
    await expect(page.getByText(words, { exact: true })).toBeInViewport();
  }
  await rest(page);
  await expect(page.getByText('Second of mine', { exact: true })).toHaveCount(1);
  await expect(page.getByTestId(messages.composer)).toHaveValue('');
  expect(
    server.asked.filter((one) => one.startsWith('POST') && one.endsWith('/messages')),
  ).toHaveLength(2);
});

test('who sends with the arrow goes on writing', async ({ page }) => {
  await serve(page);
  await page.goto(`/chats/discussion/${ROOM}`);
  const field = page.getByTestId(messages.composer);
  await field.click();
  // The next words need no press.
  for (const words of ['First of mine', 'Second of mine']) {
    await page.keyboard.type(words);
    await page.getByTestId(messages.send).click();
    await expect(page.getByText(words, { exact: true })).toBeInViewport();
    await expect(field).toBeFocused();
  }
  // Whoever put the keyboard away before the press does not get it back; a mouse has none.
  await page.keyboard.type('Third of mine');
  await field.blur();
  await page.getByTestId(messages.send).click();
  await expect(page.getByText('Third of mine', { exact: true })).toBeInViewport();
  const isMouse = await page.evaluate(() => matchMedia('(pointer: fine)').matches);
  await (isMouse ? expect(field) : expect(field).not).toBeFocused();
});

test('the socket says that something is new, and what was missed without it is read afterwards', async ({
  page,
}) => {
  const server = await serve(page);
  await page.goto(`/chats/discussion/${ROOM}`);
  await expect(page.getByText(`Message ${String(HISTORY)}`, { exact: true })).toBeInViewport();
  await expect.poll(() => server.watched.at(-1)).toBe(ROOM);
  const changes = (): number => server.asked.filter((one) => one.includes('/changes?')).length;
  await rest(page);
  const before = changes();

  server.write(HISTORY + 1);
  server.tell();
  await expect(page.getByText(`Message ${String(HISTORY + 1)}`, { exact: true })).toBeInViewport({
    timeout: 2_000,
  });
  expect(changes()).toBe(before + 1);

  // The server goes and comes back: what was written meanwhile is asked for, and no page is read again.
  const pages = server.asked.filter((one) => one.includes('/messages')).length;
  await server.sockets.at(-1)?.close({ code: 1011 });
  server.write(HISTORY + 2);
  await expect(page.getByText(`Message ${String(HISTORY + 2)}`, { exact: true })).toBeInViewport({
    timeout: 8_000,
  });
  expect(server.sockets).toHaveLength(2);
  expect(server.watched.filter((id) => id === ROOM)).toHaveLength(2);
  expect(server.asked.filter((one) => one.includes('/messages'))).toHaveLength(pages);
});

test('a discussion is left after a question, and joined again by asking', async ({ page }) => {
  await serve(page);
  await page.goto(`/chats/discussion/${ROOM}`);
  await expect(page.getByTestId(messages.composer)).toBeVisible();
  await page.getByTestId(messages.menu).click();
  await page.getByRole('menuitem', { name: 'Leave chat' }).click();
  await expect(page.getByTestId(messages.leaveDialog)).toBeVisible();
  await expect(page.getByTestId(messages.leaveStay)).toBeFocused();
  await expectNoA11yViolations(page);
  await page.getByTestId(messages.leaveConfirm).click();
  await expect(page.getByText("You left this chat. Your Campaigns haven't changed.")).toBeVisible();
  await expect(page.getByTestId(messages.bubble)).toHaveCount(0);
  await expectNoA11yViolations(page);
  await page.getByTestId(messages.join).click();
  await expect(page.getByTestId(messages.composer)).toBeVisible();
});

test('an invitation shows no message and no number, and opens the group once it is accepted', async ({
  page,
}) => {
  const server = await serve(page, GROUP);
  await page.goto('/chats/requests');
  const invitation = page.getByTestId(messages.invitation);
  await expect(invitation).toContainText('Neighbors for Cedar Bend');
  await expect(invitation).toContainText('Invited by Lee Fixture');
  await expect(invitation).not.toContainText(/member/iu);
  await expect(page.getByText('No requests.')).toHaveCount(0);
  await expectNoA11yViolations(page);
  await page.getByTestId(messages.invitationAccept).click();
  await expect(page).toHaveURL(new RegExp(`/chats/group/${ROOM}$`, 'u'));
  await expect(page.getByTestId(messages.composer)).toBeVisible();
  expect(server.asked.filter((one) => one.endsWith('/accept'))).toHaveLength(1);
});

test('the sheet of a group opens at its first line, and takes somebody out after a question', async ({
  page,
}) => {
  const server = await serve(page, GROUP);
  await page.goto(`/chats/group/${ROOM}`);
  await expect(page.getByTestId(messages.composer)).toBeVisible();
  await page.getByTestId(messages.menu).click();
  await page.getByRole('menuitem', { name: 'Group members' }).click();
  await expect(page.getByTestId(messages.member)).toHaveCount(3);
  await rest(page);
  await expect(page.getByTestId(messages.groupRename)).toBeInViewport();
  // The focus is in the sheet, and not on something far down in it.
  const focused = await page
    .getByTestId(messages.group)
    .evaluate((sheet) => sheet.contains(document.activeElement));
  expect(focused).toBe(true);
  await expectNoA11yViolations(page);

  await page.getByRole('button', { name: /^Jo Fixture/u }).click();
  await expect(page.getByRole('heading', { name: 'Group member' })).toBeFocused();
  await page.getByTestId(messages.memberRemove).click();
  await expect(page.getByRole('heading', { name: 'Remove Jo Fixture?' })).toBeVisible();
  await expectNoA11yViolations(page);
  await page.getByTestId(messages.groupStay).click();
  expect(server.members).toHaveLength(3);
  await page.getByTestId(messages.memberRemove).click();
  await page.getByTestId(messages.groupConfirm).click();
  await expect(page.getByTestId(messages.member)).toHaveCount(2);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId(messages.group)).toHaveCount(0);
});

test('an owner leaves a group after somebody else takes it over', async ({ page }) => {
  const server = await serve(page, GROUP);
  await page.goto(`/chats/group/${ROOM}`);
  await page.getByTestId(messages.menu).click();
  await page.getByRole('menuitem', { name: 'Leave chat' }).click();
  await expect(page.getByRole('heading', { name: 'Choose a new owner' })).toBeVisible();
  await expect(page.getByTestId(messages.member)).toHaveCount(2);
  await page.getByRole('button', { name: /^Lee Fixture/u }).click();
  await expect(page.getByText(/Lee Fixture becomes the owner/u)).toBeVisible();
  expect(server.asked.filter((one) => one.startsWith('POST'))).not.toContain(
    `POST /v1/rooms/${ROOM}/transfer`,
  );
  await page.getByTestId(messages.groupConfirm).click();
  await expect(page).toHaveURL(/\/chats$/u);
  const changes = server.asked.filter((one) => /\/(?:transfer|leave)$/u.test(one));
  expect(changes).toEqual([`POST /v1/rooms/${ROOM}/transfer`, `POST /v1/rooms/${ROOM}/leave`]);
});

test('a group is made from New chat: people first, then its name', async ({ page }) => {
  const server = await serve(page);
  await page.goto('/chats');
  await page.getByTestId(messages.newMessage).first().click();
  await page.getByTestId(messages.newGroup).click();
  // A step that is come to is said: its title has the focus.
  await expect(page.getByRole('heading', { name: 'Invite people' })).toBeFocused();
  await page.getByRole('checkbox', { name: /^Lee Fixture/u }).click();
  await expect(page.getByTestId(messages.chosenPerson)).toHaveCount(1);
  await page.getByTestId(messages.newNext).click();
  await page.getByTestId(messages.groupName).fill('Library hours');
  await expectNoA11yViolations(page);
  await page.getByTestId(messages.newCreate).click();
  await expect(page).toHaveURL(new RegExp(`/chats/group/${ROOM}$`, 'u'));
  await expect(page.getByRole('heading', { level: 1, name: 'Library hours' })).toBeVisible();
  expect(server.asked.filter((one) => one === 'POST /v1/groups')).toHaveLength(1);
});

/** The messages whose words are in view, by their place, with where each stands. */
async function inView(page: Page): Promise<{ position: number; top: number }[]> {
  return page.evaluate(
    ({ bubble, thread }) => {
      const pane = document.querySelector(`[data-testid="${thread}"]`)?.getBoundingClientRect();
      if (pane === undefined) return [];
      return [...document.querySelectorAll(`[data-testid="${bubble}-text"]`)]
        .map((one) => ({
          position: Number(/^Message (\d+)/u.exec(one.textContent)?.[1]),
          top: one.getBoundingClientRect().top,
        }))
        .filter(({ top }) => top > pane.top && top < pane.bottom)
        .sort((a, b) => a.top - b.top);
    },
    { bubble: messages.bubble, thread: messages.thread },
  );
}

test('while discussions and groups are closed, direct messages work and a discussion says so', async ({
  page,
}) => {
  const server = await serve(page);
  server.joinsOpen = false;
  await page.goto('/chats');
  await expect(page.getByTestId(messages.row).first()).toBeVisible();
  await expectNoA11yViolations(page);
  await page.getByTestId(messages.filterGroup).click();
  await expect(page.getByRole('heading', { name: 'No groups yet.' })).toBeVisible();

  await page.goto(`/chats/discussion/office-${OFFICE}`);
  await expect(page.getByTestId(messages.outsideSentence)).toHaveText(
    'Discussions open soon. Following keeps your place.',
  );
  await expect(page.getByTestId(messages.join)).toHaveCount(0);
  await expectNoA11yViolations(page);

  // Once they are open the same address leads into the chat.
  server.joinsOpen = true;
  await page.reload();
  await expect(page.getByTestId(messages.composer)).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(`/chats/discussion/${ROOM}`);
});

test('a file is chosen, goes up, is sent once and can be saved', async ({ page, context }) => {
  const server = await serve(page, {
    ...GROUP,
    send: {
      can: true,
      attachments: ['photo', 'video', 'file'],
      links: true,
      slowModeSeconds: 0,
      nextAt: null,
    },
  });
  const inBucket: string[] = [];
  for (const store of [BUCKET, FILES]) {
    await context.route(`${store}/**`, (route) => {
      inBucket.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`);
      return route.fulfill({
        status: 200,
        headers: {
          'access-control-allow-origin': '*',
          'content-disposition': 'attachment; filename="Agenda.pdf"',
        },
        body: 'fixture',
      });
    });
  }
  await page.goto(`/chats/group/${ROOM}`);
  await expect(page.getByTestId(messages.composer)).toBeVisible();
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId(messages.attach).click();
  await expectNoA11yViolations(page);
  await page.getByRole('menuitem', { name: 'File' }).click();
  await (
    await chooser
  ).setFiles({
    name: 'Agenda.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.alloc(2_048, 1),
  });
  await expect(page.getByTestId(messages.attachment)).toContainText('Agenda.pdf');
  await expect.poll(() => inBucket).toContain('PUT /upload');
  await expect(page.getByTestId(messages.send)).toBeEnabled();
  await expectNoA11yViolations(page);
  await page.getByTestId(messages.send).click();
  await expect(page.getByTestId(messages.attachment)).toHaveCount(0);
  const file = page.getByTestId(messages.file);
  await expect(file).toHaveCount(1);
  await expect(file).toContainText('Agenda.pdf');
  expect(server.asked.filter((one) => one === `POST /v1/rooms/${ROOM}/messages`)).toHaveLength(1);
  const saved = page.waitForEvent('download');
  await file.click();
  expect((await saved).suggestedFilename()).toBe('Agenda.pdf');
  // The chat itself stays where it was.
  await expect(page.getByTestId(messages.composer)).toBeVisible();
});

test('a very long read keeps the reader in place, and tells only what was on screen', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const server = await serve(page, { ...GROUP, lastReadPosition: 21 }, 900);
  await page.goto(`/chats/group/${ROOM}`);
  await expect(page.getByText('Message 22', { exact: true })).toBeInViewport();
  await rest(page);
  let furthest = 0;
  const moves: string[] = [];
  /** One step, and whether what was in view is where the step alone has put it. */
  const step = async (by: number): Promise<number[]> => {
    await scrollBy(page, messages.thread, by);
    const first = await inView(page);
    await rest(page);
    const then = await inView(page);
    const held = first[Math.floor(first.length / 2)];
    const now = then.find(({ position }) => position === held?.position);
    if (held === undefined || now === undefined || Math.abs(now.top - held.top) >= STILL) {
      moves.push(`${String(held?.position)} from ${String(held?.top)} to ${String(now?.top)}`);
    }
    const seen = then.map(({ position }) => position);
    furthest = Math.max(furthest, ...seen, ...first.map(({ position }) => position));
    // Of the read marks none runs ahead of the reader; the row at the edge may show its first line alone.
    expect(Math.max(0, ...server.reads)).toBeLessThanOrEqual(furthest + 1);
    return seen;
  };
  let seen: number[] = [];
  for (let turn = 0; turn < 150 && Math.max(0, ...seen) < 700; turn += 1) seen = await step(560);
  expect(Math.max(...seen)).toBeGreaterThanOrEqual(700);
  // Up again, past where the oldest had been let go of.
  for (let turn = 0; turn < 150 && Math.min(...seen) > 180; turn += 1) seen = await step(-560);
  expect(Math.min(...seen)).toBeLessThanOrEqual(180);
  expect(moves).toEqual([]);
});
