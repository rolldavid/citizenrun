import type { ErrorCode } from '@citizenrun/shared';

import type { SessionPerson } from '@/lib/session-generation';

export type ClientPlatform = 'ios' | 'android' | 'web';

/** What the app is, for X-OS-Client (L-client-version) and for the client error body (E-SAFE-02). */
export type ClientInfo = {
  platform: ClientPlatform;
  appVersion: string; // MAJOR.MINOR.PATCH, each part 0 to 9999
  header: string; // `${platform}/${appVersion}`; the bare 'web' when the web build carries no version
};

export type SessionCallbacks = {
  /** The mutator received 401; `code` says why, where the end was nobody's wish on this device. */
  onUnauthorized(code?: ErrorCode): void;
  /** The mutator received 426. */
  onUpgradeRequired(): void;
};

/** 'unknown' on the web: the cookie is invisible to JavaScript, so GET /v1/me decides. */
export type SessionPresence = 'present' | 'absent' | 'unknown';

/** Why the device forgets the session. */
export type SessionEndReason =
  'logout' | 'logout_all' | 'unauthorized' | 'account_deleted' | 'account_minor' | 'replaced'; // another person signs in where one still was

/** A session this device has logged out of and the server has not confirmed as over. */
export type UnconfirmedEnd = {
  /** Its sign-in, for LogoutBody: the server ends no session of another moment. Null on phones, whose
   *  request names the session itself, and on the web when the person was not known. */
  readonly signedInAt: string | null;
  /** Who logged out, in memory alone, for the answer that nothing ended. Null when it is not known. */
  readonly personId: string | null;
  /** What the request that ends it carries. On phones it holds the session's token: never logged. */
  readonly init: RequestInit;
  /** Forgets it for good: the server has said that it is over. Never rejects. */
  settle(): Promise<void>;
};

export type SessionErrorCode = 'session.no_origin' | 'session.no_version' | 'session.store_failed';

export interface Session {
  // PM-session
  /** 'bearer' on phones; 'cookie' on the web. */
  readonly credential: 'bearer' | 'cookie';
  /** Read on first access; throws PlatformError('session', 'session.no_version') on a phone build without a version. */
  readonly client: ClientInfo;
  /** The origin the generated client calls: absolute on phones, '' on the web (same origin, D-032).
   *  Read on first access; throws PlatformError('session', 'session.no_origin') when none can be found. */
  readonly apiOrigin: string;
  /** Calls configureApiClient. A second call replaces the callbacks and changes nothing else. */
  configure(callbacks: SessionCallbacks): void;

  // PM-session-tokens
  /** Phones: loads the token into memory from expo-secure-store. Web: resolves 'unknown'. Never rejects. */
  hydrate(): Promise<SessionPresence>;
  /** Phones: stores SessionInfo.token and uses it from the next request. A null token (E-AUTH-02 intent
   *  'add_email') changes nothing. Web: the response set the cookie; the other tabs hear of it unless `person`
   *  is who is here already. A new session moves the session generation on first, and ends the tries
   *  for an earlier one that this browser holds. Rejects with 'session.store_failed'. */
  adopt(info: {
    token: string | null;
    /** Kept for 180 days, after the session too (D-1242). */
    mark?: string | null;
    expiresAt: string;
    person?: SessionPerson;
  }): Promise<void>;
  /** Moves the session generation on, then forgets the session on this device and clears what CTL-11 lists,
   *  in order. After 'logout' the session stands in unconfirmedEnds() until it is settled, and is not taken
   *  up again meanwhile, after a restart or a reload either. Never rejects. */
  endLocal(reason: SessionEndReason): Promise<void>;
  /** Whether this device holds private chats of that person. Loads none of the code that reads them. */
  hasPrivateChats(person: string): Promise<boolean>;
  /**
   * The number by which the server knows the private chats of that person on this device; null where there are
   * none that it knows. Rejects where the device does not say: then nothing may be told of them either.
   */
  ownStore(person: string | null): Promise<string | null>;
  /** Takes the private chats of who is here off this device, for good, while they stay signed in. */
  removePrivateChats(): void;
  /** The sessions this device has logged out of and the server may still keep. Never rejects. */
  unconfirmedEnds(): Promise<readonly UnconfirmedEnd[]>;

  // ---- PM-session-realtime ----
  /** Opens the live-update socket with this platform's credentials (D-233). Called only while signed in. */
  openRealtimeSocket(clientHeader: string): WebSocket;
}
