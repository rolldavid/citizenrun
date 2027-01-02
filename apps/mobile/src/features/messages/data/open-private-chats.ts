import {
  AskedError,
  Engine,
  ServerRefusal,
  askedEngine,
  chatsThrough,
  httpPost,
  oneOfMany,
} from '@citizenrun/messaging/protected/client';
import type {
  DeviceStore,
  HttpPostHost,
  PostRequest,
} from '@citizenrun/messaging/protected/client';
import { ApiError, CHAT_DEVICE_HEADER, apiFetch, newId, readingBodyWith } from '@citizenrun/shared';
import type { ConversationView, Me } from '@citizenrun/shared';
import {
  acceptConversation,
  blockUser,
  listChatDevices,
  listMyBlocks,
  listStoresAside,
  openStore,
  reportFromProtectedChat,
  unblockUser,
} from '@citizenrun/shared/api';
import { focusManager, hashKey, onlineManager, replaceEqualDeep } from '@tanstack/react-query';

import { createChatsWindow } from '@/features/auth';
import { sayBlocked } from '@/lib/block-words';
import { mayKeepChats, passkeysKeepChats } from '@/lib/chats-passkey';
import { CHATS_PASSKEY_OPEN } from '@/lib/chats-passkey-open';
import { asksPasskeys, codeOf } from '@/lib/chats-questions';
import { takeForChats } from '@/lib/chats-secret';
import { askWithSignIn, dropOffer, openWithSignIn } from '@/lib/chats-unlock';
import { reportStaticCode } from '@/lib/client-errors';
import { isAnotherList, knowsAList, noteOwnList, noteOwnStart } from '@/lib/own-list-note';
import {
  heldPrivately,
  isPrivateOnly,
  isStranger,
  privateStandingOf,
  showFailed,
  showPrivateChats,
} from '@/lib/protected-chats';
import type {
  ClosedChats,
  OpenChats,
  ProtectedChats,
  StartedFresh,
  ThisDevice,
} from '@/lib/protected-chats';
import {
  hasOnlyLooked,
  noteOnlyLooked,
  noteOpen,
  noteRemoving,
  noteSettled,
} from '@/lib/private-chats-note';
import { isCount, isId } from '@/lib/realtime/frame';
import { chatsMark } from '@/lib/realtime/chats-mark';
import { liveRooms } from '@/lib/realtime/live-rooms';
import { liveThread } from '@/lib/realtime/live-thread';
import { liveKeys } from '@/lib/realtime/query-keys';
import { readAgain } from '@/lib/realtime/read-again';
import { refreshConversation, refreshConversationLists } from '@/lib/realtime/refresh';
import { onSessionEnd, sessionOwner } from '@/lib/session-generation';
import { privateCore } from '@/platform/private-core';
import { queryClient } from '@/platform/query-client';
import { session } from '@/platform/session';
import { storage } from '@/platform/storage';

import { createClosedPasskey } from './closed-chats';
import { deviceNameOf } from './device-name';
import { createPrivatePasskey } from './private-passkey';
import { readAtMost } from './read-at-most';
import { tryWaiting } from './try-waiting';

// Runs the private chats of the person who is signed in: the engine of the messaging package, with the
// app's own requests, clock and socket. One runs for an account in a browser, whatever the tabs.

const SECOND_MS = 1_000;
const BLOCKS_PER_PAGE = 50;
const nothing = (): null => null;
const seconds = (): number => Math.floor(Date.now() / SECOND_MS);

/** What runs now, and how it ends. */
let end: (() => void) | null = null;
/** The last time they were opened: an earlier one that is still looking shows nothing any more. */
let turn = 0;

/** The switch went off since Me was read: the screens are to say so, and not at Me's next turn. */
function heardPaused(): void {
  const client = queryClient.get();
  const me = client.getQueryData<Me>(liveKeys.me());
  if (me !== undefined && privateStandingOf(me) === 'open') readAgain(client, liveKeys.me());
}

const readMe = (): Me | null => queryClient.get().getQueryData<Me>(liveKeys.me()) ?? null;

/** `device`: from which it comes, null before any is open. The server refuses it in the session of another one. */
async function request(
  { method, path, query, body, mostBytes }: PostRequest,
  device: string | null,
): Promise<unknown> {
  const asked = new URLSearchParams(query).toString();
  const init: RequestInit = {
    method,
    headers: {
      ...(device === null ? {} : { [CHAT_DEVICE_HEADER]: device }),
      ...(method === 'GET' ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(method === 'GET' ? {} : { body: JSON.stringify(body) }),
  };
  try {
    return await apiFetch<unknown>(
      `/v1${path}${asked === '' ? '' : `?${asked}`}`,
      readingBodyWith(init, async (answer): Promise<unknown> =>
        JSON.parse(new TextDecoder().decode(await readAtMost(answer, mostBytes))),
      ),
    );
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    if (isPrivateOnly(error)) heardPaused();
    throw new ServerRefusal(error.status, error.code, error.retryAfterSeconds);
  }
}

function later(after: number, work: () => void): () => void {
  const timer = setTimeout(work, after * SECOND_MS);
  return () => {
    clearTimeout(timer);
  };
}

const connection: Omit<HttpPostHost, 'request'> = {
  now: seconds,
  later,
  download: async (url, mostBytes) => {
    const answer = await fetch(url, { credentials: 'omit' });
    if (!answer.ok) throw new Error('no_answer');
    return readAtMost(answer, mostBytes);
  },
  accept: async (conversation) => {
    // Without its conversation the server has not heard of it: it is not accepted.
    if (conversation === null) throw new Error('no_conversation');
    await acceptConversation(conversation);
  },
  block: async (person, isBlocked) => {
    await (isBlocked ? blockUser(person) : unblockUser(person));
  },
};

type OnlyHere = <Asked extends unknown[], Answer>(
  ask: (...asked: Asked) => Promise<Answer>,
) => (...asked: Asked) => Promise<Answer>;

/**
 * Asks the server only while the person of these chats is here. Another tab may have signed somebody
 * else in, and it is their cookie that would go with it.
 */
function onlyWhile(isStillHere: () => boolean): OnlyHere {
  const check = (): void => {
    if (!isStillHere()) throw new AskedError('closed');
  };
  return (ask) =>
    async (...asked) => {
      check();
      const answer = await ask(...asked);
      check();
      return answer;
    };
}

function connectionOf(onlyHere: OnlyHere, device: () => string): HttpPostHost {
  return {
    ...connection,
    request: onlyHere((asked: PostRequest) => request(asked, device())),
    download: onlyHere(connection.download),
    accept: onlyHere(connection.accept),
    block: onlyHere(connection.block),
  };
}

async function blockedPeople(onlyHere: OnlyHere): Promise<string[]> {
  const people: string[] = [];
  const read = onlyHere(listMyBlocks);
  let cursor: string | undefined;
  do {
    const page = await read({
      limit: BLOCKS_PER_PAGE,
      ...(cursor === undefined ? {} : { cursor }),
    });
    people.push(...page.items.map(({ user }) => user.id));
    cursor = page.nextCursor ?? undefined;
  } while (cursor !== undefined);
  return people;
}

const NO_LIST = 404;
const OWN_LIST = '/chat-devices';
const OWN_LIST_ENTRIES = `${OWN_LIST}/entries`;
const OWN_LIST_RESET = `${OWN_LIST}/reset`;

/** What the list of the account's devices starts with, null where there is none on any. */
async function ownListStarts(): Promise<string | null> {
  try {
    return (await listChatDevices()).entries[0] ?? null;
  } catch (error) {
    // The server knows no list before the first one.
    if (error instanceof ApiError && error.status === NO_LIST) return null;
    if (isPrivateOnly(error)) heardPaused();
    throw error;
  }
}

/** What an answer or a request of the client holds under a name, where that is a list's first entry. */
function startsIn(value: unknown, name: 'entries' | 'entry'): string | null {
  const held = (value as Record<string, unknown> | null)?.[name];
  const first: unknown = Array.isArray(held) ? held[0] : held;
  return typeof first === 'string' ? first : null;
}

/** Hears of the own list as the client asks for it or begins one: what it starts with says which one it is. */
function followOwnList(account: string): {
  through: (host: HttpPostHost) => HttpPostHost;
  starts: () => string | null;
} {
  let starts: string | null = null;
  const beginsWith = ({ method, path, body }: PostRequest): string | null => {
    const isFirst = path === OWN_LIST_ENTRIES && starts === null;
    return method === 'POST' && (isFirst || path === OWN_LIST_RESET)
      ? startsIn(body, 'entry')
      : null;
  };
  return {
    starts: () => starts,
    through: (host) => ({
      ...host,
      request: async (asked) => {
        const begun = beginsWith(asked);
        if (begun !== null) await noteOwnStart({ account, starts: begun }).catch(nothing);
        const answer = await host.request(asked);
        if (begun !== null) starts = begun;
        else if (asked.method === 'GET' && asked.path === OWN_LIST) {
          starts = startsIn(answer, 'entries');
        }
        return answer;
      },
    }),
  };
}

/** The server says with the same frame that a request was accepted: the one on screen is asked for again. */
function refreshRequestOnScreen(): void {
  const id = liveThread.get();
  if (id === null) return;
  const client = queryClient.get();
  const held = client.getQueryData<ConversationView>(liveKeys.conversation(id));
  if (held !== undefined && held.state !== 'active') refreshConversation(client, id);
}

/** On a page outside of Chats the mark in the menu asks first whether something waits. */
async function fetching(fetch: () => Promise<null>): Promise<null> {
  await chatsMark.beforeFetch(queryClient.get()).catch(nothing);
  return fetch();
}

/** A frame about private chats. It is a hint: what counts is what the engine then reads. */
function take(raw: unknown, { chats, readBlocked }: OpenChats): void {
  if (typeof raw !== 'object' || raw === null) return;
  const frame: Readonly<Record<string, unknown>> = { ...raw };
  const { type, chat, head, own, message, isOwn } = frame;
  const tell = (told: Promise<null>): void => {
    told.catch(nothing);
  };
  switch (type) {
    case 'chat_queue':
      if (!isId(chat) || !isCount(head, Number.MAX_SAFE_INTEGER)) return;
      // The own doing of the person counts nowhere: nothing is asked for it.
      tell(
        own === true ? chats.heard({ chat, head }) : fetching(() => chats.heard({ chat, head })),
      );
      refreshConversationLists(queryClient.get(), null, own !== true && chatsMark.isInChats());
      refreshRequestOnScreen();
      return;
    case 'chat_devices':
      tell(chats.heardDevices(null));
      refreshConversationLists(queryClient.get(), null);
      return;
    case 'chat_out':
      tell(chats.sync(null));
      refreshConversationLists(queryClient.get(), null);
      return;
    case 'chat_read':
      if (isId(chat) && isId(message) && typeof isOwn === 'boolean') {
        tell(chats.heardRead({ chat, message, isOwn }));
      }
      return;
    case 'rooms_reset':
      // Somebody was blocked or unblocked on another device. Not every connection is told of it.
      readBlocked().catch(nothing);
  }
}

function stop(): void {
  end?.();
  end = null;
}

/** It needs no device: the server is told who it is, and has them blocked as well. */
function reportWithoutChats(account: string): ProtectedChats['report'] {
  const onlyHere = onlyWhile(() => sessionOwner() === account && !storage.isSessionElsewhere());
  return async ({ id, person }) => {
    await onlyHere(reportFromProtectedChat)({ id, person });
    await onlyHere(blockUser)(person);
    return null;
  };
}

/** Chats this device has none of: every screen of them says why, and nothing is sent. */
function chatsElsewhere(
  account: string,
  state: ThisDevice['state'],
  startFresh: () => Promise<null>,
): ProtectedChats {
  const refuse = (): Promise<never> => Promise.reject(new AskedError('device_not_active'));
  return {
    device: () =>
      Promise.resolve({
        account,
        state,
        hasOthers: state === 'new',
        hasNoList: false,
        hasReader: false,
        hasPasskey: null,
        listEntries: 0,
        isClockWrong: false,
        isListForged: false,
        listChangedAt: null,
        changesFrom: null,
        freshFrom: null,
        wantsSignIn: false,
        hasCodeFailed: false,
        returned: null,
        ownInLog: null,
        hadListAt: null,
        round: 'ready' as const,
      }),
    list: () => Promise.resolve([]),
    thread: () => Promise.resolve(null),
    sync: () => Promise.resolve(null),
    inFront: () => Promise.resolve(null),
    startFresh,
    chatWith: refuse,
    send: refuse,
    sendAgain: refuse,
    discard: refuse,
    remove: refuse,
    markRead: refuse,
    deleteChat: refuse,
    accept: refuse,
    block: refuse,
    report: reportWithoutChats(account),
    heardBlock: refuse,
    beforeBlock: refuse,
    beforeBlocked: refuse,
    setBlocked: refuse,
    numbers: refuse,
    match: refuse,
    scan: refuse,
    heard: refuse,
    heardRead: refuse,
    sawNames: () => Promise.resolve(null),
    heardDevices: refuse,
    showCode: refuse,
    readCode: refuse,
    connect: refuse,
    devices: () => Promise.resolve([]),
    removeDevice: refuse,
    copy: refuse,
    comeBack: refuse,
    addPasskey: refuse,
    checkPasskey: refuse,
    removePasskey: refuse,
    leave: refuse,
    beginGroup: refuse,
    act: refuse,
    acted: refuse,
    leaveGroup: refuse,
    answerGroup: refuse,
    peopleOfGroup: () => Promise.resolve(null),
    // The device itself stands before that: its page says why nothing is here.
    groupOf: () =>
      Promise.resolve({
        stand: { is: 'joining' as const },
        role: null,
        leads: null,
        count: null,
        name: null,
      }),
    sawGroup: () => Promise.resolve(null),
    stay: refuse,
    settleReturn: refuse,
    seeCopy: refuse,
  };
}

/** The client says it once nothing of the chats is left on this device. */
const isLeft = (news: { type: string }): boolean => news.type === 'left';

/** What such chats have beside their answers: no news, and nobody to hide. */
const NOTHING_HERE = {
  onNews: (): (() => void) => () => undefined,
  readBlocked: () => Promise.resolve(),
} as const;

/**
 * Opens them on this device. `begins`: 'kept' where it has them, 'new' as a new device of the account, and
 * 'looks' where the account may have them elsewhere: then it holds none until the person opens them.
 * `touched`: what this device keeps, where a passkey has just opened it in place of the server.
 */
function run(
  account: string,
  begins: 'kept' | 'fresh' | 'new' | 'looks',
  touched: DeviceStore | null = null,
): void {
  // A press from an earlier session: nothing begins, and nothing is noted.
  if (sessionOwner() !== account) {
    void touched?.close();
    return;
  }
  stop();
  showPrivateChats({ status: 'opening' });
  noteOpen(account);
  // Before anything is stored for it: what a mere look stores is no chats.
  noteOnlyLooked(account, begins === 'looks');
  const isFresh = begins === 'fresh';
  const listeners = new Set<() => void>();
  let isOver = false;
  let isShown = false;
  let keptList: string | null = null;
  // This page may be the next to run them just as another one signs out: nothing is begun again then.
  const hasStopped = (): boolean => isOver;
  const isStillHere = (): boolean => !isOver && !storage.isSessionElsewhere();
  const onlyHere = onlyWhile(isStillHere);
  let last: PostRequest | null = null;
  let closedHere = NOT_CLOSED;
  const parts = privateCore.parts(
    account,
    onlyHere(async (asked: PostRequest) => {
      last = asked;
      const said = await request(asked, null);
      closedHere = closedOf(said);
      return said;
    }),
  );
  let given = touched;

  const ownList = followOwnList(account);
  const pages = oneOfMany({
    host: { locks: parts.locks, openChannel: parts.openChannel, newId, ...{ later } },
    name: parts.name,
    ...(parts.shared === undefined ? {} : { shared: parts.shared }),
    open: async (tell) => {
      try {
        if (!isStillHere()) throw new AskedError('closed');
        const store = given ?? (await parts.openStore());
        given = null;
        if (!isStillHere()) {
          await store.close();
          throw new AskedError('closed');
        }
        const engine = await Engine.open(
          {
            openCore: parts.openCore,
            store,
            openPost: (thisDevice) =>
              httpPost(
                ownList.through(connectionOf(onlyHere, () => thisDevice().device)),
                thisDevice,
              ),
            now: seconds,
            later,
            newId,
            newMessageId: newId,
            deviceName: deviceNameOf(parts.runsIn),
            // Its words may hold what a person wrote: the static code alone is told.
            onUnforeseen: () => {
              reportStaticCode(null, 'private_core.unforeseen');
            },
          },
          {
            account,
            deviceClass: parts.deviceClass,
            onNews: (news) => {
              tell(news);
              // This place is off the list, and the client has emptied its store. Whoever pressed hears
              // the answer first. The page that runs them ends them for the others here as well.
              if (isLeft(news)) {
                later(0, () => {
                  if (isStillHere()) session.removePrivateChats();
                });
              }
            },
            // They begin by themselves where the account never had any. Where this browser knew of some, the
            // server's word that there are none is not enough: the person begins them. While passkeys are
            // closed no page lets them.
            mayBegin: !CHATS_PASSKEY_OPEN || !(await knowsAList(account)),
          },
        );
        return askedEngine(engine);
      } catch (error) {
        if (!isOver) {
          stop();
          const code = codeOf(error);
          const isClosed = code === 'part_aside' || code === 'part_over';
          if (isClosed) void showClosed(account, closedHere, last);
          else {
            showFailed(() => {
              openPrivateChats(account);
            });
          }
        }
        throw error;
      }
    },
    onNews: () => {
      void heardNews();
      waiting.look();
      for (const listener of [...listeners]) listener();
    },
  });
  const asked = chatsThrough(pages);
  const chats: ProtectedChats = {
    ...asked,
    // Both are words about somebody: an older one from outside of the chats takes neither back.
    block: (word) => {
      sayBlocked(word.person);
      return asked.block(word);
    },
    report: (word) => {
      sayBlocked(word.person);
      return open.place === 'here' ? asked.report(word) : reportWithoutChats(account)(word);
    },
  };
  const passkey =
    CHATS_PASSKEY_OPEN && asksPasskeys(chats)
      ? createPrivatePasskey({
          chats,
          window: createChatsWindow(),
          readMe,
          mayKeep: () => mayKeepChats(readMe()),
          isStillHere,
        })
      : null;
  passkey?.onChange(() => {
    const { keys } = passkey.now();
    if (isOver) return;
    offerPasskey();
    if (keys === null) return;
    noteRemoving(account, keys.own !== null && keys.leaving?.includes(keys.own) === true);
  });
  const waiting = tryWaiting(account, chats, () => {
    refreshConversationLists(queryClient.get(), null);
  });
  // The chats are told before the server is asked: whom the person blocks meanwhile stays blocked.
  const readBlocked = async (): Promise<void> => {
    const asked = await chats.beforeBlocked(null);
    await chats.setBlocked({ asked, people: await blockedPeople(onlyHere) });
  };
  let open: OpenChats = {
    chats,
    place: begins === 'looks' ? 'elsewhere' : 'here',
    readBlocked,
    onNews: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  const show = (): void => {
    if (isShown || isOver) return;
    isShown = true;
    showPrivateChats({ status: 'open', open });
  };
  /** As the Me of this account says it. While another signs in, theirs may stand there already. */
  const areKept = (): boolean => {
    const me = readMe();
    return me?.id === account && passkeysKeepChats(me);
  };
  /**
   * The pages hear of the passkey once passkeys keep chats, and where the account has one: then the chats
   * can come back with it, whatever the server lets anybody make now.
   */
  const offerPasskey = (): void => {
    if (passkey === null || isOver || open.passkey !== undefined) return;
    if (!areKept() && passkey.now().hasPasskey !== true) return;
    open = { ...open, passkey };
    if (isShown) showPrivateChats({ status: 'open', open });
  };
  offerPasskey();
  // An open page takes the switch up with the next Me.
  let wereKept = areKept();
  const asksMe = hashKey(liveKeys.me());
  const stopMe = queryClient
    .get()
    .getQueryCache()
    .subscribe(({ type, query }) => {
      if (type !== 'updated' || query.queryHash !== asksMe) return;
      if (readMe()?.id !== account || areKept() === wereKept) return;
      wereKept = areKept();
      offerPasskey();
      passkey?.read().catch(nothing);
    });
  /** They are here now, or are not any more. */
  const placeIs = ({ state }: ThisDevice): void => {
    const place = state === 'new' ? 'elsewhere' : 'here';
    if (place === 'here' && passkey !== null) dropOffer(passkey);
    if (isOver || begins !== 'looks' || open.place === place) return;
    open = { ...open, place };
    noteOnlyLooked(account, place === 'elsewhere');
    if (isShown) showPrivateChats({ status: 'open', open });
  };
  const heardNews = async (): Promise<void> => {
    passkey?.read().catch(nothing);
    if (begins !== 'looks' && (isShown || isFresh)) return;
    const device = await chats.device(null).catch(nothing);
    if (device === null) return;
    placeIs(device);
    // What is stored here is drawn before the server has answered.
    if (device.state !== 'new') show();
  };
  // After a whole round, and only where this device is on it: one that was begun anew elsewhere is another.
  const keepOwnList = ({ state, round }: ThisDevice): void => {
    const starts = ownList.starts();
    if (starts === null || starts === keptList || state !== 'active' || round !== 'ready') return;
    keptList = starts;
    noteOwnList({ account, starts }).catch(nothing);
  };
  const sync = (): void => {
    fetching(() => chats.sync(null))
      .then(async () => {
        keepOwnList(await chats.device(null));
      })
      .catch(nothing);
    readBlocked().catch(nothing);
  };
  const stopFocus = focusManager.subscribe((isFocused) => {
    if (isFocused) sync();
  });
  const stopOnline = onlineManager.subscribe((isOnline) => {
    if (isOnline) sync();
  });
  liveRooms.readBeside({
    opened: sync,
    closed: () => undefined,
    frame: (raw) => {
      take(raw, open);
    },
  });
  const stopSession = onSessionEnd(stop);
  end = () => {
    isOver = true;
    void given?.close();
    if (passkey !== null) dropOffer(passkey);
    waiting.stop();
    stopFocus();
    stopOnline();
    stopSession();
    stopMe();
    liveRooms.readBeside(null);
    void pages.close();
  };
  heldPrivately().stop = stop;

  void (async () => {
    await chats.sync(null).catch(nothing);
    if (isFresh) await chats.startFresh(null).catch(nothing);
    const device = await chats.device(null).catch(nothing);
    // They did not open, or others run them now: what the sign-in gave is for whoever is next.
    if (hasStopped()) return;
    const secret = takeForChats(account);
    if (!isStillHere()) {
      secret?.drop();
      return;
    }
    const isNew = device === null || device.state === 'new';
    if (begins === 'looks' && isNew && device?.round !== 'ready') {
      // It is not known whether the account has any, so nothing is said of them.
      secret?.drop();
      stop();
      showFailed(() => {
        openPrivateChats(account);
      });
      return;
    }
    if (device !== null) {
      placeIs(device);
      keepOwnList(device);
    }
    const starts = ownList.starts();
    // A browser that was logged out by a fresh start elsewhere still holds the chats from before it.
    const isReplaced = device?.state === 'replaced';
    if (((begins === 'looks' && isNew) || isReplaced) && starts !== null) {
      const startedFreshIs = (startedFresh: StartedFresh | null): void => {
        open = { ...open, startedFresh };
        if (isShown && !isOver) showPrivateChats({ status: 'open', open });
      };
      startedFreshIs(
        await startedFreshOf(account, starts, () => {
          startedFreshIs(null);
        }),
      );
    }
    // The server knows this browser as a device of the account in this session, or they are elsewhere.
    if (device?.round === 'ready' && (!isNew || begins === 'looks')) noteSettled(account);
    // The passkey is the proof: this browser gets the server's part again, and its other tabs with it.
    if (touched !== null && device?.state === 'active') letOwnOpen(onlyHere).catch(nothing);
    await passkey?.read().catch(nothing);
    waiting.look();
    show();
    if (secret !== null && passkey !== null && isNew && device?.hasOthers === true) {
      const openWith = (): ReturnType<typeof passkey.openWith> => passkey.openWith(secret);
      if (secret.isFromElsewhere) askWithSignIn(passkey, secret, openWith);
      else openWithSignIn(passkey, account, openWith);
    } else secret?.drop();
    sync();
  })();
}

/** Says once that another list stands in the place of the one this browser knew. */
async function startedFreshOf(
  account: string,
  starts: string,
  onTold: () => void,
): Promise<StartedFresh | null> {
  const list = { account, starts };
  if (!(await isAnotherList(list).catch(() => false))) return null;
  return {
    onTold: () => {
      noteOwnList(list).catch(nothing);
      onTold();
    },
  };
}

const NOT_CLOSED: ClosedChats = { canBeLetIn: false, until: null, isOver: false };

/** What the server says beside chats that stay closed. */
function closedOf(said: unknown): ClosedChats {
  const { state, until, canBeLetIn } = (said ?? {}) as Partial<Record<string, unknown>>;
  return {
    canBeLetIn: state === 'aside' && canBeLetIn === true,
    until: typeof until === 'string' ? until : null,
    isOver: state === 'over',
  };
}

/** Says for this very session that its chats may open. Only a device of the person's list is heard. */
async function letOwnOpen(onlyHere: OnlyHere): Promise<void> {
  const { stores } = await onlyHere(listStoresAside)();
  for (const { store, session: asking, isMine } of stores) {
    if (isMine) await onlyHere(openStore)(store, { session: asking });
  }
}

/** How often chats that are closed here look whether a device of the person has said yes. */
const ASK_AGAIN_MS = 30_000;

/**
 * This browser has them, and they stay closed: with a passkey they open at once, and by themselves as soon as
 * another device of the person lets them. Nothing of them goes, unless the person starts over.
 */
async function showClosed(
  account: string,
  closed: ClosedChats,
  asked: PostRequest | null,
): Promise<void> {
  turn += 1;
  const own = turn;
  let isOver = false;
  const isHere = (): boolean =>
    !isOver && sessionOwner() === account && turn === own && !storage.isSessionElsewhere();
  const held = await privateCore.storeOf(account).catch(nothing);
  if (!isHere()) return;
  const ask = onlyWhile(isHere)((asked: PostRequest) => request(asked, null));
  const passkey =
    CHATS_PASSKEY_OPEN && held !== null && held.passkeys.length > 0
      ? createClosedPasskey({
          hasPasskey: true,
          window: createChatsWindow(),
          openBy: async (secret) => {
            const store = await privateCore.parts(account, ask).openStore(secret);
            if (!isHere()) {
              await store.close();
              throw new AskedError('closed');
            }
            run(account, 'kept', store);
          },
        })
      : null;
  const startFresh = async (): Promise<null> => {
    await privateCore.forget(account);
    if (isHere()) run(account, 'fresh');
    return null;
  };
  noteSettled(account);
  let open: OpenChats = {
    chats: chatsElsewhere(account, 'new', startFresh),
    ...NOTHING_HERE,
    place: 'elsewhere',
    closedHere: closed,
    ...(passkey === null ? {} : { passkey }),
  };
  showPrivateChats({ status: 'open', open });
  const secret = takeForChats(account);
  if (secret !== null && passkey !== null) {
    const openWith = (): ReturnType<typeof passkey.openWith> => passkey.openWith(secret);
    if (secret.isFromElsewhere) askWithSignIn(passkey, secret, openWith);
    else openWithSignIn(passkey, account, openWith);
  } else secret?.drop();
  if (asked === null) return;
  /** A yes has come, or another page here has begun them anew: they open. Otherwise it says how they stand. */
  const lookAgain = async (): Promise<void> => {
    const isAnother = (await privateCore.storeOf(account))?.store !== held?.store;
    const said = isAnother ? null : await ask(asked);
    if (!isHere()) return;
    if (isAnother || (said as { state?: unknown } | null)?.state === 'open') {
      openPrivateChats(account);
      return;
    }
    const closedHere = replaceEqualDeep(open.closedHere, closedOf(said));
    if (closedHere === open.closedHere) return;
    open = { ...open, closedHere };
    showPrivateChats({ status: 'open', open });
  };
  const look = (): void => {
    if (focusManager.isFocused() && onlineManager.isOnline()) lookAgain().catch(nothing);
  };
  const timer = setInterval(look, ASK_AGAIN_MS);
  const stopFocus = focusManager.subscribe(look);
  const stopSession = onSessionEnd(stop);
  end = () => {
    isOver = true;
    clearInterval(timer);
    stopFocus();
    stopSession();
    if (passkey !== null) dropOffer(passkey);
  };
  heldPrivately().stop = stop;
}

/** The account has them on other devices: from here one can only start fresh. */
function showElsewhere(account: string, startedFresh: StartedFresh | null): void {
  const startFresh = (): Promise<null> => {
    run(account, 'fresh');
    return Promise.resolve(null);
  };
  showPrivateChats({
    status: 'open',
    open: {
      chats: chatsElsewhere(account, 'new', startFresh),
      ...NOTHING_HERE,
      place: 'elsewhere',
      startedFresh,
    },
  });
}

function showNowhere(account: string): void {
  const chats = chatsElsewhere(account, 'active', () =>
    Promise.reject(new AskedError('device_not_active')),
  );
  showPrivateChats({ status: 'open', open: { chats, ...NOTHING_HERE, place: 'nowhere' } });
}

/** Whether this browser keeps chats of that person, and not only what it takes to look for them. */
async function hasThem(account: string): Promise<boolean> {
  return !hasOnlyLooked(account) && (await privateCore.kept(account));
}

/** Opens the private chats of who is signed in, or shows what stands in the way. */
export function openPrivateChats(account: string, isPaused = false): void {
  stop();
  turn += 1;
  const own = turn;
  const isHere = (): boolean => sessionOwner() === account && turn === own;
  if (!isHere()) return;
  if (!privateCore.supported) {
    const chats = chatsElsewhere(account, 'active', () =>
      Promise.reject(new AskedError('device_not_active')),
    );
    showPrivateChats({ status: 'open', open: { chats, ...NOTHING_HERE, place: 'nextVersion' } });
    return;
  }
  showPrivateChats({ status: 'opening' });
  const look = async (): Promise<void> => {
    // What this browser keeps for somebody opens for nobody else, whoever the server names.
    const isKept = !isStranger(account) && (await hasThem(account));
    if (isKept) {
      if (isHere()) run(account, 'kept');
      return;
    }
    if (isPaused || isStranger(account)) {
      // Nothing can be asked now, and nothing begun: the chats stand without their words.
      if (isHere()) showNowhere(account);
      return;
    }
    if (CHATS_PASSKEY_OPEN) {
      // A passkey opens them here, and for that the encryption has to run.
      if (isHere()) run(account, 'looks');
      return;
    }
    const onlyHere = onlyWhile(() => isHere() && !storage.isSessionElsewhere());
    // Another tab may have made this browser a device in between.
    const starts = await onlyHere(ownListStarts)();
    const isElsewhere = starts !== null && !(await hasThem(account));
    if (!isHere()) return;
    if (!isElsewhere) {
      run(account, 'new');
      return;
    }
    const startedFresh = await startedFreshOf(account, starts, () => {
      if (isHere()) showElsewhere(account, null);
    });
    if (!isHere()) return;
    noteSettled(account);
    showElsewhere(account, startedFresh);
  };
  look().catch(() => {
    if (!isHere()) return;
    showFailed(() => {
      openPrivateChats(account, isPaused);
    });
  });
}
