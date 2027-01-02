import { acrossSessionsInit, configureApiClient, isClosedCode, WS_PATH } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import Constants from 'expo-constants';

import { wsOrigin } from '@/lib/env';
import { forgetOwnList, keepOwnListOf } from '@/lib/own-list-note';
import {
  hasOnlyLooked,
  hasRunOut,
  isClosedElsewhere,
  isEndAsked,
  isRemoving,
  noteLeaving,
  noteRunOut,
  noteSignedIn,
  notedHere,
  noteFound,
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
  sessionPerson,
} from '@/lib/session-generation';
import type { SessionPerson } from '@/lib/session-generation';
import { auth } from '@/platform/auth';
import { links } from '@/platform/links';
import {
  dropTabKey,
  forgetPrivateChats,
  keptAccounts,
  needsServerToOpen,
} from '@/platform/private-core/kept-here';
import { queryClient } from '@/platform/query-client';
import { storage } from '@/platform/storage';

import { webClientInfo } from './origin';
import type { Session, SessionCallbacks, SessionEndReason, UnconfirmedEnd } from './types';
import { toWsOrigin } from './ws-origin';

let callbacks: SessionCallbacks | null = null;
let configured = false;

const ENDING_KEY = 'session.ending';
const AUTH_PATHS = '/v1/auth/';

/** The person of the ending session, in this tab's memory alone. */
let leaving: SessionPerson | null = null;

/** Whether the browser may still hold the cookie of a session this browser was logged out of. */
function isEnding(): boolean {
  return storage.get(ENDING_KEY) !== null;
}

/**
 * Whether the server read no session as it wrote this page, in a browser that knows of no sign-in. The
 * page alone does not say it: the browser may show an older one again, from before a sign-in.
 */
function isNobodyHere(): boolean {
  return links.pageViewer() === 'visitor' && storage.lastSignIn() === null && notedHere() === null;
}

/**
 * When the session of the browser's cookie was signed in. A tab may know an older sign-in of the same
 * person than the browser does, and the other way round where the store takes nothing.
 */
function signedInAt(): string | null {
  const known = sessionPerson()?.signedInAt ?? null;
  const last = storage.lastSignIn();
  if (known === null || last === null) return known ?? last;
  return Date.parse(last) > Date.parse(known) ? last : known;
}

/** Takes the private chats of a person away for good. What is cut short is done at the next start. */
function takeAway(person: string, isAlone = true): void {
  const settle = noteLeaving(person);
  void forgetPrivateChats(person, isAlone).then((isGone) => {
    if (isGone) settle();
  });
}

/**
 * Whose session this is: who signed in, or else whose private chats this browser has noted. Who the
 * server names counts only where neither is known.
 */
function whoIsHere(): string | null {
  return namedPerson() ?? (storage.isSessionElsewhere() ? null : notedHere()) ?? sessionOwner();
}

/**
 * Somebody closed the session from another device. What can be opened here with this browser alone goes; the
 * rest stays closed, until the person opens it with a passkey or says yes on another device.
 */
function takeAwayOpen(person: string, isAlone = true): void {
  const settle = noteLeaving(person, true);
  void needsServerToOpen(person).then((isLocked) => {
    if (isLocked) settle(true);
    else takeAway(person, isAlone);
  });
}

/** The session of that person is over. Their private chats stay, closed, or go. */
function letGo(person: string | null, how: 'stays' | 'closed' | 'forGood'): void {
  if (person === null) return;
  // Whoever has removed them here was not told that they are still there.
  if (how === 'forGood' || isRemoving(person)) takeAway(person);
  else if (how === 'closed') takeAwayOpen(person);
  else noteRunOut(person);
}

/**
 * Chats this browser holds without a note, after its small store was emptied or took nothing, get one
 * that has run out. Those of the person who is here get theirs as they open. Whom the server names is
 * not enough to say who that is.
 */
async function noteWhatIsHere(): Promise<void> {
  const accounts = await keptAccounts();
  const here = storage.signedInPerson() ?? notedHere();
  if (storage.isSessionElsewhere() || (here === null && !isNobodyHere())) return;
  for (const account of accounts) if (account !== here) noteFound(account);
}

// CTL-11: the HttpOnly cookie is cleared by the server; the page clears drafts, the query cache and provider
// state, each step in its own try.
async function endLocal(reason: SessionEndReason): Promise<void> {
  const signedIn = signedInAt();
  const person = sessionPerson();
  const here = whoIsHere();
  leaving = person === null || signedIn === null ? null : { id: person.id, signedInAt: signedIn };
  endSession();
  // A tab whose session another tab has replaced says nothing about the one that is here now.
  const isOurs = !storage.isSessionElsewhere();
  try {
    if (isOurs && reason === 'logout') {
      storage.set(ENDING_KEY, { signedInAt: signedIn });
    }
  } catch {
    // dropped
  }
  try {
    storage.clearUserData();
  } catch {
    // dropped
  }
  try {
    if (isOurs) storage.announceSession(null);
  } catch {
    // dropped
  }
  const isGone = reason === 'account_deleted' || reason === 'account_minor';
  try {
    // A session that somebody else has closed leaves it: it is what tells of that at the next sign-in.
    if (isOurs && (isGone || reason === 'logout' || reason === 'logout_all')) forgetOwnList();
  } catch {
    // dropped
  }
  // The private chats stay sealed for the same person, and go with their account. After the other tabs
  // have been told: one that takes the chats over sees that the session is not its own any more.
  letGo(here, isGone ? 'forGood' : 'stays');
  try {
    queryClient.clear();
  } catch {
    // dropped
  }
  try {
    await auth.clearProviderState();
  } catch {
    // dropped
  }
}

function adopt({ person }: { person?: SessionPerson }): Promise<void> {
  const isSamePerson =
    person !== undefined && person.id === sessionOwner() && !storage.isSessionElsewhere();
  advanceSession(person?.id);
  try {
    // The sign-in took the place of whatever session the cookie named before.
    if (isEnding()) storage.remove(ENDING_KEY);
    storage.announceSession(person ?? null, isSamePerson);
    // Those of anybody else have only run out: who is here now is known by the sign-in, not by a later Me.
    noteSignedIn(person?.id ?? null);
    if (person !== undefined) keepOwnListOf(person.id).catch(() => undefined);
  } catch {
    // dropped: the cookie is set
  }
  return Promise.resolve();
}

function unconfirmedEnds(): Promise<UnconfirmedEnd[]> {
  const ending = storage.isSessionElsewhere() ? null : storage.get(ENDING_KEY);
  if (ending === null) {
    return Promise.resolve([]);
  }
  return Promise.resolve([
    {
      signedInAt: ending.signedInAt,
      personId: leaving?.signedInAt === ending.signedInAt ? leaving.id : null,
      init: acrossSessionsInit({}),
      settle: () => {
        // A later logout may have taken its place.
        if (storage.get(ENDING_KEY)?.signedInAt === ending.signedInAt) storage.remove(ENDING_KEY);
        return Promise.resolve();
      },
    },
  ]);
}

/**
 * The server refuses a session and says why. One that somebody closed from another device takes the
 * private chats of its person out of this browser, but for those that do not open without the server: that
 * is what is done for a computer that was lost.
 * Any other leaves them, closed, for the same person, as one that went with a way to sign in does: that
 * says nothing of a lost computer (D-1264). So does the end that this browser itself asked for: it notes
 * that before it asks, for the answer to another request may be here first, and its own may never come.
 */
function refused(code: ErrorCode): void {
  const isSame = holdSession();
  afterSignIn(() => {
    if (isSame()) endRefused(code);
  });
}

function endRefused(code: ErrorCode): void {
  if (storage.isSessionElsewhere()) {
    callbacks?.onUnauthorized();
    return;
  }
  // Of a page that has just started nobody knows yet who was here, but the browser.
  const person = whoIsHere();
  const isOwn = person !== null && (hasRunOut(person) || isEndAsked(person) || isEndedHere(person));
  const isClosed = isClosedCode(code) && !isOwn;
  callbacks?.onUnauthorized(isOwn ? undefined : code);
  try {
    // A page that had not seen the session does not end it: the others here hear of it all the same.
    if (isClosed && person !== null) storage.announceSession(null);
  } catch {
    // dropped
  }
  letGo(person, isClosed && code !== 'session_closed_way_removed' ? 'closed' : 'stays');
}

/** The other tabs of this browser start again, so that none of them holds on to what is gone. */
function removePrivateChats(): void {
  const person = whoIsHere();
  if (person === null || storage.isSessionElsewhere()) return;
  closePrivateChats();
  forgetOwnList();
  storage.announceSession(
    sessionPerson() ?? { id: person, signedInAt: signedInAt() ?? new Date().toISOString() },
  );
  takeAway(person);
}

/** Another tab changed the session: what this one shows and holds is somebody else's, so it starts again. */
function startOver(): void {
  const before = sessionOwner();
  advanceSession();
  // A press or a share that waits for an account is a visitor's and goes on.
  if (before !== null) {
    storage.clearUserData();
    dropTabKey(before);
  }
  window.location.reload();
}

// PM-session-realtime: the browser sends the session cookie and Origin itself, and a page cannot set headers on a
// socket, so the client value goes in the query (D-233).
function openRealtimeSocket(clientHeader: string): WebSocket {
  const origin = wsOrigin ?? toWsOrigin(window.location.origin);
  return new WebSocket(origin + WS_PATH + '?client=' + encodeURIComponent(clientHeader));
}

export const session: Session = {
  credential: 'cookie',
  get client() {
    return webClientInfo(Constants.expoConfig?.version);
  },
  apiOrigin: '', // same origin (D-032)
  configure: (next) => {
    callbacks = next;
    if (configured) {
      return;
    }
    configureApiClient({
      origin: '',
      clientHeader: webClientInfo(Constants.expoConfig?.version).header,
      getAuthorization: () => null,
      credentials: 'same-origin',
      // Until the server has ended a session this browser logged out of, its cookie speaks for nobody.
      isCookieless: (path) => isEnding() && !path.startsWith(AUTH_PATHS),
      sessionGeneration,
      onUnauthorized: refused,
      onUpgradeRequired: () => {
        callbacks?.onUpgradeRequired();
      },
    });
    configured = true;
    storage.onSessionChangedElsewhere(startOver);
  },
  // the cookie is invisible to JavaScript, so GET /v1/me decides, except while it is one logged out of
  // and where nobody can be here
  hydrate: () => {
    const here = notedHere();
    for (const person of notedToGo()) {
      if (isClosedElsewhere(person)) takeAwayOpen(person, here === null);
      else takeAway(person, here === null);
    }
    void noteWhatIsHere();
    if (isEnding() || isNobodyHere()) return Promise.resolve('absent');
    resumeSession(storage.signedInPerson());
    return Promise.resolve('unknown');
  },
  adopt,
  endLocal,
  ownStore: async (person) => (await import('@/platform/private-core/own-store')).ownStore(person),
  hasPrivateChats: async (person) =>
    !hasOnlyLooked(person) && (await keptAccounts()).includes(person),
  removePrivateChats,
  unconfirmedEnds,
  openRealtimeSocket,
};

export type * from './types';
