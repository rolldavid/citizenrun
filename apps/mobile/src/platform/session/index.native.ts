import { asSession, configureApiClient, isClosedCode, WS_PATH } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import Constants from 'expo-constants';
import { File, Paths } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { forgetOwnList } from '@/lib/own-list-note';
import {
  hasOnlyLooked,
  hasRunOut,
  isEndAsked,
  isRemoving,
  noteFound,
  noteGone,
  noteLeaving,
  noteOnlyHere,
  noteSignedIn,
  notedHere,
  notedToGo,
} from '@/lib/private-chats-note';
import { closePrivateChats } from '@/lib/protected-chats';
import {
  advanceSession,
  afterSignIn,
  endSession,
  holdSession,
  isEndedHere,
  namedPerson,
  resumeSession,
  sessionGeneration,
  sessionOwner,
} from '@/lib/session-generation';
import type { SessionPerson } from '@/lib/session-generation';
import { auth } from '@/platform/auth';
import { pdf } from '@/platform/pdf';
import { onPhone } from '@/platform/private-core/on-phone';
import { push } from '@/platform/push';
import { queryClient } from '@/platform/query-client';
import { restoreKey } from '@/platform/restore-key';
import { PlatformError } from '@/platform/shared';
import { storage } from '@/platform/storage';

import { phoneClientInfo, resolvePhoneApiOrigin } from './origin';
import type {
  ClientInfo,
  Session,
  SessionCallbacks,
  SessionEndReason,
  SessionPresence,
  UnconfirmedEnd,
} from './types';
import { toWsOrigin } from './ws-origin';

// PM-session-tokens, D-170
const TOKEN_KEY = 'session.token';
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const STORE_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK,
};
// An empty file in the document directory: the iOS keychain can survive an uninstall, the documents cannot.
const INSTALL_MARKER = 'session-install-v1';
// An empty file that stands from the end of a session until its token is off the phone: a token that could
// not be deleted is not taken up again at the next start.
const ENDED_MARKER = 'session-ended-v1';
// The tokens of the sessions a person logged out of, kept only to end them on the server.
const ENDING_KEY = 'session.ending';
/** One value of the secure store holds this many with room to spare. */
const ENDING_MAX = 10;
// What shows that an email address was proved on this phone (D-1242): `<mark>@<ms>` each, the newest
// last. It opens nothing, and it stays when somebody logs out.
const MARKS_KEY = 'session.marks';
const MARK_PATTERN = /^([\w.-]{1,200})@(\d{1,16})$/;
const MARKS_MAX = 3;
const MARK_LASTS_MS = 180 * 24 * 60 * 60 * 1000;

/** The session token in memory; read only by getAuthorization. */
let token: string | null = null;
let cachedClient: ClientInfo | null = null;
let cachedOrigin: string | null = null;
let callbacks: SessionCallbacks | null = null;
let configured = false;

/** One value of the build's `extra`, unknown until the caller narrows it. */
function extraValue(name: 'apiOrigin' | 'variant' | 'apiVariant'): unknown {
  const extra: unknown = Constants.expoConfig?.extra;
  if (typeof extra !== 'object' || extra === null) {
    return undefined;
  }
  return Object.hasOwn(extra, name) ? Reflect.get(extra, name) : undefined;
}

function client(): ClientInfo {
  if (cachedClient === null) {
    const info = phoneClientInfo(
      Platform.OS === 'android' ? 'android' : 'ios',
      Constants.expoConfig?.version,
    );
    if (info === null) {
      throw new PlatformError('session', 'session.no_version');
    }
    cachedClient = info;
  }
  return cachedClient;
}

function apiOrigin(): string {
  if (cachedOrigin === null) {
    const origin = resolvePhoneApiOrigin({
      extraApiOrigin: extraValue('apiOrigin'),
      variant: extraValue('variant'),
      apiVariant: extraValue('apiVariant'),
      hostUri: Constants.expoConfig?.hostUri,
    });
    if (origin === null) {
      throw new PlatformError('session', 'session.no_origin');
    }
    cachedOrigin = origin;
  }
  return cachedOrigin;
}

/** The members of expo-file-system's File the reinstall check uses (SDK 58: `exists`, the synchronous `create`). */
type MarkerFile = {
  readonly exists: boolean;
  create(): void;
  delete(): void;
};

function markerFile(name: string): MarkerFile {
  const file: unknown = new File(Paths.document, name);
  return file as MarkerFile; // the web type-check reads the library's web typing, whose File declares none of these members
}

async function deleteStoredToken(): Promise<void> {
  await SecureStore.deleteItemAsync(TOKEN_KEY, STORE_OPTIONS);
}

/** Deletes the token, in two tries, and answers whether it is gone. */
async function removeStoredToken(): Promise<boolean> {
  try {
    await deleteStoredToken();
  } catch {
    try {
      await deleteStoredToken();
    } catch {
      return false;
    }
  }
  return true;
}

function isMarkedEnded(): boolean {
  try {
    return markerFile(ENDED_MARKER).exists;
  } catch {
    return false;
  }
}

function markEnded(isEnded: boolean): void {
  try {
    const marker = markerFile(ENDED_MARKER);
    if (isEnded && !marker.exists) marker.create();
    if (!isEnded && marker.exists) marker.delete();
  } catch {
    // dropped: the token is deleted all the same
  }
}

type Mark = { readonly value: string; readonly at: number };
let marks: readonly Mark[] = [];

const isMarkOfUse = ({ at }: Mark): boolean => Math.abs(Date.now() - at) < MARK_LASTS_MS;

async function readMarks(): Promise<void> {
  try {
    const stored = (await SecureStore.getItemAsync(MARKS_KEY, STORE_OPTIONS)) ?? '';
    const read = stored.split(' ').flatMap((part): Mark[] => {
      const [, value, at] = MARK_PATTERN.exec(part) ?? [];
      return value === undefined ? [] : [{ value, at: Number(at) }];
    });
    marks = read.filter(isMarkOfUse);
  } catch {
    // dropped: without them a code is asked for like on any other phone
  }
}

let markWork: Promise<void> = Promise.resolve();

/** What stays the same when a mark is made new: the number before its first dot. */
const numberOf = (value: string): string => value.split('.', 1)[0] ?? '';

/** Holds from now on; written behind the answer, one write at a time. */
function keepMark(value: string): void {
  const others = marks.filter(
    (other) => numberOf(other.value) !== numberOf(value) && isMarkOfUse(other),
  );
  marks = [...others, { value, at: Date.now() }].slice(-MARKS_MAX);
  const text = marks.map((mark) => `${mark.value}@${String(mark.at)}`).join(' ');
  // A failed write is dropped: the mark holds while the app runs.
  markWork = markWork
    .then(() => SecureStore.setItemAsync(MARKS_KEY, text, STORE_OPTIONS))
    .catch(() => undefined);
}

function marksHeader(): string | null {
  const held = marks.filter(isMarkOfUse);
  return held.length === 0 ? null : held.map((mark) => mark.value).join(',');
}

// The stored token has one writer at a time: a sign-in waits for the end of the session before it.
let tokenWork: Promise<void> = Promise.resolve();

function inTurn(work: () => Promise<void>): Promise<void> {
  const done = tokenWork.then(work);
  tokenWork = done.catch(() => undefined);
  return done;
}

/** The tokens logged out of, in memory too, so a store that fails holds back no try in this process. */
let ending: readonly string[] = [];
let endingRead = false;

async function readEnding(): Promise<void> {
  if (endingRead) {
    return;
  }
  try {
    const stored = await SecureStore.getItemAsync(ENDING_KEY, STORE_OPTIONS);
    const tokens = (stored ?? '').split(' ').filter((part) => TOKEN_PATTERN.test(part));
    ending = [...new Set([...tokens, ...ending])];
    endingRead = true;
  } catch {
    // the next call reads again
  }
}

async function writeEnding(): Promise<void> {
  if (ending.length === 0) {
    await SecureStore.deleteItemAsync(ENDING_KEY, STORE_OPTIONS);
  } else {
    await SecureStore.setItemAsync(ENDING_KEY, ending.join(' '), STORE_OPTIONS);
  }
}

/** Keeps them in two tries: a token that is not kept cannot end its session after a restart. */
async function keepEnding(next: readonly string[]): Promise<void> {
  ending = next.slice(-ENDING_MAX);
  try {
    await writeEnding().catch(writeEnding);
  } catch {
    // dropped: the tokens stay in memory, and one the server no longer knows is settled when it is tried again
  }
}

async function setAside(ended: string): Promise<void> {
  await readEnding();
  await keepEnding([...ending.filter((other) => other !== ended), ended]);
}

async function unconfirmedEnds(): Promise<UnconfirmedEnd[]> {
  await inTurn(readEnding);
  return ending.map((ended) => ({
    signedInAt: null,
    personId: null,
    init: asSession(ended),
    settle: () => inTurn(() => keepEnding(ending.filter((other) => other !== ended))),
  }));
}

/** Keeps a stored token nobody is taken up with to end its session on the server, and takes it off the phone. */
async function endStored(stored: string): Promise<void> {
  if (TOKEN_PATTERN.test(stored)) await setAside(stored);
  if (await removeStoredToken()) markEnded(false);
}

/**
 * Ends the session whose token survived a reinstall, and clears the remembered form details that did
 * (the marker is gone with the old documents). The server is told of it as of any logout.
 */
async function checkReinstall(): Promise<void> {
  let marker: MarkerFile;
  try {
    marker = markerFile(INSTALL_MARKER);
    if (marker.exists) {
      return;
    }
  } catch {
    return;
  }
  // Before the delete, which the keychain may refuse: the token is not taken up at any later start then.
  markEnded(true);
  try {
    const stored = await SecureStore.getItemAsync(TOKEN_KEY, STORE_OPTIONS);
    if (stored !== null) await endStored(stored);
  } catch {
    // It cannot be read now. Marked, it waits for a start that can; without the mark it goes unread.
    if (!isMarkedEnded()) await removeStoredToken();
  }
  try {
    await pdf.forgetRemembered();
  } catch {
    // dropped: never rejects
  }
  try {
    await SecureStore.deleteItemAsync(MARKS_KEY, STORE_OPTIONS);
  } catch {
    // dropped: they only count codes apart
  }
  try {
    marker.create();
  } catch {
    // dropped: the next start checks again
  }
}

/** Takes the private chats of that person off this phone. What is cut short goes on at the next start. */
function takeAway(person: string): void {
  const settle = noteLeaving(person);
  void onPhone?.forget(person).then((isGone) => {
    if (isGone) settle();
  });
}

/** Whose session this is, as the sign-in, the phone's own note or else the server says it. */
const whoIsHere = (): string | null => namedPerson() ?? notedHere() ?? sessionOwner();

/** Chats this phone holds without a note get one that has run out; those of who is here as they open. */
async function noteWhatIsHere(isSomebodyHere: boolean): Promise<void> {
  if (onPhone === null) return;
  const accounts = await onPhone.accounts().catch((): string[] => []);
  const here = storage.signedInPerson() ?? notedHere();
  if (here === null && isSomebodyHere) return;
  for (const account of accounts) if (account !== here) noteFound(account);
}

/**
 * The server refuses the session and says why. One that somebody closed from another device takes the
 * private chats off this phone, which opens them without the server: that is what is done for a phone that
 * was lost. Any other end leaves them, as one that this phone itself asked for.
 */
function refused(code: ErrorCode): void {
  const person = whoIsHere();
  const isOwn = person !== null && (hasRunOut(person) || isEndAsked(person) || isEndedHere(person));
  const isLost = isClosedCode(code) && code !== 'session_closed_way_removed' && !isOwn;
  callbacks?.onUnauthorized(code);
  if (isLost && person !== null && onPhone !== null) takeAway(person);
}

function removePrivateChats(): void {
  const person = whoIsHere();
  if (person === null || onPhone === null) return;
  closePrivateChats();
  forgetOwnList();
  takeAway(person);
}

async function hydrate(): Promise<SessionPresence> {
  await checkReinstall();
  void pdf.tidy();
  if (onPhone !== null) for (const person of notedToGo()) takeAway(person);
  const presence = await readSession();
  void noteWhatIsHere(presence === 'present');
  await readMarks();
  return presence;
}

async function readSession(): Promise<SessionPresence> {
  let stored: string | null;
  try {
    stored = await SecureStore.getItemAsync(TOKEN_KEY, STORE_OPTIONS);
  } catch {
    return 'absent';
  }
  const isEnded = isMarkedEnded();
  if (stored === null) {
    if (isEnded) markEnded(false);
    return 'absent';
  }
  if (isEnded) {
    // The person is logged out: the token only ends its session on the server.
    await endStored(stored);
    return 'absent';
  }
  if (!TOKEN_PATTERN.test(stored)) {
    try {
      await deleteStoredToken();
    } catch {
      // dropped
    }
    return 'absent';
  }
  token = stored;
  resumeSession(storage.signedInPerson());
  return 'present';
}

async function adopt(info: {
  token: string | null;
  mark?: string | null;
  expiresAt: string;
  person?: SessionPerson;
}): Promise<void> {
  if (typeof info.mark === 'string') keepMark(info.mark);
  const next = info.token;
  if (next === null) {
    return; // E-AUTH-02 intent 'add_email': the session is unchanged
  }
  if (!TOKEN_PATTERN.test(next)) {
    throw new PlatformError('session', 'session.store_failed');
  }
  advanceSession(info.person?.id);
  try {
    storage.announceSession(info.person ?? null);
    // Those of anybody else have only run out: who is here now is known by the sign-in.
    noteSignedIn(info.person?.id ?? null);
  } catch {
    // dropped: the session is taken over all the same
  }
  const generation = sessionGeneration();
  // Both marks are about the session before this one.
  restoreKey.setRegistered(false);
  restoreKey.setGivenUp(false);
  try {
    await inTurn(async () => {
      if (generation !== sessionGeneration()) throw new Error('The session is over.');
      await SecureStore.setItemAsync(TOKEN_KEY, next, STORE_OPTIONS);
      markEnded(false);
      token = next;
    });
  } catch {
    throw new PlatformError('session', 'session.store_failed');
  }
}

// CTL-11: every step in its own try, so a failed step never stops the next.
async function endLocal(reason: SessionEndReason): Promise<void> {
  const here = whoIsHere();
  const isGone = reason === 'account_deleted' || reason === 'account_minor';
  endSession();
  const ended = token;
  token = null;
  // D-1078: first, so the key is marked as forgotten before anything else waits. Not awaited: Play
  // services may take 8 seconds, and while the mark stands no restore runs and later calls retry it.
  void restoreKey.clear();
  markEnded(true);
  // All of this before the first wait: a person who signs in meanwhile finds nothing of this session, and
  // nothing of theirs is cleared by a late step.
  void push.clearDelivered();
  try {
    storage.clearUserData();
  } catch {
    // dropped
  }
  try {
    storage.announceSession(null);
    if (onPhone === null) {
      // The notes stay for the same person, and go with the account.
      if (isGone) noteGone();
    } else {
      if (isGone || reason === 'logout' || reason === 'logout_all') forgetOwnList();
      // The chats stay for the same person. Whoever has removed them here was not told that they are still
      // there.
      if (here !== null && (isGone || isRemoving(here))) takeAway(here);
    }
    noteOnlyHere(null);
  } catch {
    // dropped
  }
  try {
    pdf.discardAll();
  } catch {
    // dropped
  }
  try {
    queryClient.clear();
  } catch {
    // dropped
  }
  const isForgotten = pdf.forgetRemembered().catch(() => undefined);
  await inTurn(async () => {
    if (reason === 'logout' && ended !== null) await setAside(ended);
    if (await removeStoredToken()) markEnded(false);
  });
  await isForgotten;
  try {
    await auth.clearProviderState();
  } catch {
    // dropped
  }
}

/** React Native's WebSocket constructor: its third argument carries the upgrade request's headers. */
type NativeWebSocketConstructor = new (
  url: string,
  protocols: string[],
  options: { headers: Record<string, string> },
) => WebSocket;

// PM-session-realtime: the bearer header rides on the upgrade request (D-170, D-233); the token never goes into the URL.
function openRealtimeSocket(clientHeader: string): WebSocket {
  const url = toWsOrigin(apiOrigin()) + WS_PATH;
  const headers: Record<string, string> = { 'X-OS-Client': clientHeader };
  if (token !== null) {
    headers['Authorization'] = 'Bearer ' + token;
  }
  const NativeWebSocket = WebSocket as unknown as NativeWebSocketConstructor; // React Native's WebSocket constructor takes a headers option
  return new NativeWebSocket(url, [], { headers });
}

export const session: Session = {
  credential: 'bearer',
  get client() {
    return client();
  },
  get apiOrigin() {
    return apiOrigin();
  },
  configure: (next) => {
    callbacks = next;
    if (configured) {
      return;
    }
    configureApiClient({
      origin: apiOrigin(),
      clientHeader: client().header,
      getAuthorization: () => (token === null ? null : 'Bearer ' + token),
      credentials: 'omit',
      getMarks: marksHeader,
      sessionGeneration,
      onUnauthorized: (code) => {
        const isSame = holdSession();
        // A sign-in under way takes the place of the session that was refused.
        afterSignIn(() => {
          if (isSame()) refused(code);
        });
      },
      onUpgradeRequired: () => {
        callbacks?.onUpgradeRequired();
      },
    });
    configured = true;
  },
  hydrate,
  adopt,
  endLocal,
  // The server closes the stores of browsers alone: a phone's has no number there.
  ownStore: () => Promise.resolve(null),
  hasPrivateChats: async (person) =>
    onPhone !== null &&
    !hasOnlyLooked(person) &&
    (await onPhone.accounts().catch((): string[] => [])).includes(person),
  removePrivateChats,
  unconfirmedEnds,
  openRealtimeSocket,
};

export type * from './types';
