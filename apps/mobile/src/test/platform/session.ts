import { advanceSession, endSession } from '@/lib/session-generation';
import type {
  ClientInfo,
  Session,
  SessionCallbacks,
  SessionEndReason,
  SessionPresence,
  UnconfirmedEnd,
} from '@/platform/session/types';

import { FakeWebSocket } from './fake-web-socket';

/** adopt records whether a token came, never the token; openRealtimeSocket records the client header only. */
export type SessionFakeCall =
  | { op: 'configure' }
  | { op: 'adopt'; hasToken: boolean }
  | { op: 'endLocal'; reason: SessionEndReason }
  | { op: 'removePrivateChats' }
  | { op: 'openRealtimeSocket'; clientHeader: string };

const DEFAULT_CLIENT: ClientInfo = { platform: 'ios', appVersion: '1.0.0', header: 'ios/1.0.0' };
const DEFAULT_ORIGIN = 'http://api.test';
const SOCKET_URL = 'ws://api.test/v1/ws';

const calls: SessionFakeCall[] = [];
const sockets: FakeWebSocket[] = [];
const state: {
  credential: Session['credential'];
  client: ClientInfo;
  apiOrigin: string;
  callbacks: SessionCallbacks | null;
  presence: SessionPresence;
  /** When set, openRealtimeSocket throws it. */
  openThrows: Error | null;
  ends: readonly UnconfirmedEnd[];
  /** Whose private chats this device holds. */
  withChats: string | null;
  /** What ownStore answers; an error is thrown. */
  ownStore: string | Error | null;
} = {
  credential: 'bearer',
  client: DEFAULT_CLIENT,
  apiOrigin: DEFAULT_ORIGIN,
  callbacks: null,
  presence: 'absent',
  openThrows: null,
  ends: [],
  withChats: null,
  ownStore: null,
};

function endOf(
  signedInAt: string | null,
  init: RequestInit = {},
  personId: string | null = null,
): UnconfirmedEnd {
  const end: UnconfirmedEnd = {
    signedInAt,
    personId,
    init,
    settle: () => {
      state.ends = state.ends.filter((other) => other !== end);
      return Promise.resolve();
    },
  };
  return end;
}

// Accessor properties, so a test can vi.spyOn(session, 'client', 'get').
export const session: Session = {
  get credential() {
    return state.credential;
  },
  get client() {
    return state.client;
  },
  get apiOrigin() {
    return state.apiOrigin;
  },
  configure: (callbacks) => {
    calls.push({ op: 'configure' });
    state.callbacks = callbacks;
  },
  hydrate: () => Promise.resolve(state.presence),
  adopt: (info) => {
    if (info.token !== null || state.credential === 'cookie') advanceSession();
    if (state.credential === 'cookie') state.ends = [];
    calls.push({ op: 'adopt', hasToken: info.token !== null });
    return Promise.resolve();
  },
  endLocal: (reason) => {
    endSession();
    if (reason === 'logout') state.ends = [...state.ends, endOf(null)];
    calls.push({ op: 'endLocal', reason });
    return Promise.resolve();
  },
  hasPrivateChats: (person) => Promise.resolve(state.withChats === person),
  ownStore: () =>
    state.ownStore instanceof Error
      ? Promise.reject(state.ownStore)
      : Promise.resolve(state.ownStore),
  removePrivateChats: () => {
    state.withChats = null;
    calls.push({ op: 'removePrivateChats' });
  },
  unconfirmedEnds: () => Promise.resolve(state.ends),
  openRealtimeSocket: (clientHeader) => {
    calls.push({ op: 'openRealtimeSocket', clientHeader });
    if (state.openThrows !== null) {
      throw state.openThrows;
    }
    const socket = new FakeWebSocket(SOCKET_URL);
    sockets.push(socket);
    return socket;
  },
};

export const sessionFake = {
  calls: calls as readonly SessionFakeCall[],
  /** The number of the private chats that are kept here, or why it cannot be read. */
  setOwnStore: (store: string | Error | null): void => {
    state.ownStore = store;
  },
  setClient: (info: ClientInfo): void => {
    state.client = info;
  },
  setApiOrigin: (origin: string): void => {
    state.apiOrigin = origin;
  },
  setCredential: (credential: Session['credential']): void => {
    state.credential = credential;
  },
  /** The answer of hydrate(). */
  scriptPresence: (presence: SessionPresence): void => {
    state.presence = presence;
  },
  /** The callbacks of the last configure() call, so a test can play a 401 or a 426. */
  lastCallbacks: (): SessionCallbacks | null => state.callbacks,
  /** Every socket openRealtimeSocket returned, oldest first. */
  sockets: sockets as readonly FakeWebSocket[],
  /** The socket the last successful openRealtimeSocket call returned, or null. */
  lastSocket: (): FakeWebSocket | null => sockets.at(-1) ?? null,
  /** Makes the next openRealtimeSocket calls throw this error, until called with null or reset. */
  scriptOpenThrows: (error: Error | null): void => {
    state.openThrows = error;
  },
  /** A session logged out of earlier that the server has not confirmed. */
  scriptUnconfirmedEnd: (
    signedInAt: string | null,
    init?: RequestInit,
    personId?: string | null,
  ): void => {
    state.ends = [...state.ends, endOf(signedInAt, init, personId)];
  },
  holdChatsOf: (person: string): void => {
    state.withChats = person;
  },
  unconfirmedCount: (): number => state.ends.length,
  reset: (): void => {
    calls.length = 0;
    state.credential = 'bearer';
    state.client = DEFAULT_CLIENT;
    state.apiOrigin = DEFAULT_ORIGIN;
    state.callbacks = null;
    state.presence = 'absent';
    state.openThrows = null;
    state.ends = [];
    state.withChats = null;
    state.ownStore = null;
    sockets.length = 0;
  },
};
