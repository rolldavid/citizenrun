import type { NudgeId } from '@citizenrun/shared';

import type { Unsubscribe } from '../shared';
export type { Unsubscribe } from '../shared';

export type ThemeChoice = 'system' | 'light' | 'dark';

/** An unsent text. */
export type DraftText = {
  text: string; // at most the caption or message limit; cut to that on write
  savedAt: string; // ISO 8601 UTC instant of the write
};

/**
 * What a visitor pressed before they had an account (D-1088): the kind and the public id of the item,
 * with the slug or the handle its page is reached by. It never holds a text or a path.
 */
export type PendingAction =
  | { kind: 'run' | 'follow_office' | 'bookmark_office'; officeId: string; slug: string }
  | { kind: 'follow_person'; personId: string; slug: string }
  | { kind: 'discuss_office'; officeId: string; slug: string }
  | { kind: 'discuss_person'; personId: string; slug: string }
  | { kind: 'follow_user' | 'message' | 'help'; userId: string; handle: string }
  | { kind: 'like_issue'; issueId: string };

export type PendingActionRecord = {
  action: PendingAction;
  from: 'page' | 'explore'; // where the press was made, which is where the person returns
  savedAt: string; // ISO 8601 UTC instant of the press
  person?: string; // the id of who signed in after it, from when it begins to be done
};

/** The session a browser is in, as its tabs tell each other. */
export type SessionEpoch = {
  id: string | null; // a new random one whenever somebody else, or nobody, is here
  signedInAt: string | null; // ISO 8601 UTC instant of the last sign-in in this browser; null after a logout
  person?: string | null; // the id of who signed in then; null after a logout, absent where an earlier version wrote it
};

/** A sign-in that went to Google's own page: what its answer is checked against, and where it leads on. */
export type GoogleRedirectRecord = {
  nonce: string;
  nonceHash: string;
  state: string;
  intent: 'sign_in' | 'reauth';
  back: string | null; // a path of the app
  confirms?: string; // what a sign-in again is made for (D-1235)
  startedAt: string; // ISO 8601 UTC instant of the press
};

/** Who signed in, and when. */
export type SignIn = { id: string; signedInAt: string };

/** How the private chats of a person stand on this device: null while their session lasts, else an instant
 *  that says whether they stay or go (lib/private-chats-note.ts). */
export type PrivateChatsNote = {
  until: string | null;
  /** In this session it is settled where they are: on this device, or on others alone. */
  isSettled?: true;
  /**
   * This device has only looked whether it can open their chats, and has none of them. What the encryption
   * stored for that is no chats.
   */
  hasLooked?: true;
  /** A text of theirs has not left this device yet. */
  hasWaiting?: true;
  /**
   * They were taken off this device by their person, and the server has not taken that yet. They go with
   * the session, whether it has or not.
   */
  isLeaving?: true;
  /**
   * With `until` of chats that go: the session was closed from elsewhere, so they stay where nobody can open
   * them without the server.
   */
  isClosed?: true;
  /** In this session the end of every session was asked for in this browser. */
  isEndAsked?: true;
  /**
   * An answer to somebody who asks waits here, and the server has not taken the yes that it is: which text
   * in which chat, by ids that say nothing of who or what.
   */
  saidYes?: readonly SaidYes[];
};
export type SaidYes = {
  chat: string;
  message: string;
  /** Since when the person had their keys at the press, in seconds; left out for the first ones known. */
  keysSince?: number;
};

/** Somebody's own list of devices, as hashes with a value of this browser in them (lib/own-list-note.ts):
 *  whose it is, and which one it was. */
export type OwnListNote = { salt: string; of: string; lists: readonly string[] };

/** The two things the app reminds of above the list of chats. */
export type ReminderKind = 'chats' | 'email';

/** How often a reminder was closed or followed, and when last. */
export type ReminderSeen = { count: number; lastAt: string };

/** The reminders of the person who was here last. A person who comes after them has their own. */
export type RemindersSeen = {
  person: string;
  /** The one that stood last, closed or not, and since when. */
  shown?: { kind: ReminderKind; at: string };
  /** When something happened that brings the one for the chats back before its time. */
  wokenAt?: string;
} & Partial<Record<ReminderKind, ReminderSeen>>;

/** The questions about the other places of the private chats of the person who was here last. */
export type PlacesNote = {
  person: string;
  /** They have said which places are theirs, of the return to their chats that counts up to then. */
  answeredFor?: string;
  /** They were told of every place that was added up to then. */
  toldUntil?: string;
  /** They know that some of the messages are missing. */
  knowsMissing?: true;
  /** The sessions whose browsers they did not let open the chats, the newest last. */
  refused?: readonly string[];
};

/** A session that ended on this device and that the server may still keep. */
export type EndingSession = {
  signedInAt: string | null; // ISO 8601 UTC instant of its sign-in, by which the server tells it from a later one
};

/** "Log out everywhere" that goes on once the page has loaded anew: whether this device stays, and when it was pressed. */
export type LogoutAllAgain = { others: boolean; at: string };

/** Every key the device may hold, with its value (INV-12). */
export type StorageEntries = {
  theme: ThemeChoice;
  'reload.chunkReloaded': true; // visit scope (D-163)
  'reload.upgradeReloaded': string; // visit scope; the version of the app that loaded the page anew
  'reload.personReloaded': true; // visit scope
  'draft:post': DraftText; // user data
  'emoji.recent': readonly string[]; // user data; the emojis chosen last, the newest first
  'action.pending': PendingActionRecord; // visit scope; user data (D-1088)
  [key: `draft:message:${string}`]: DraftText; // PM-storage; user data; the suffix is a conversation id
  'appBar.closedAt': string; // ISO instant
  'privateChats.listSeen': string; // user data; when other devices were named for the account, as last told here, an ISO instant
  [key: `privateChats:of:${string}`]: PrivateChatsNote; // the suffix is a person's id
  'privateChats.ownList': OwnListNote; // which list of devices this browser knew; goes as its person logs out
  'privateChats.places': PlacesNote; // what somebody has said and was told of their other places
  'reminders.seen': RemindersSeen; // whose reminders were closed, how often and when
  'passkey.used': true; // a passkey has signed somebody in here, so the button asks for one at once
  'logoutAll.again': LogoutAllAgain; // web; visit scope; user data; taken as the page comes back
  'wayIn.told': string; // user data; the new way in that this device has told of, by the instant it works from
  'google.redirect': GoogleRedirectRecord; // web; visit scope; taken as the page comes back
  'session.epoch': SessionEpoch; // who signed in here last; on the web, what the other tabs hear a change of the session by
  'session.ending': EndingSession; // web; until the server has said that the session is over
} & {
  // PM-storage: ISO instant of the dismissal; a mapped type, because an index signature cannot range over
  // the literal ids
  [K in NudgeId as `nudge:dismissed:${K}`]: string;
};

export type StorageKey = Extract<keyof StorageEntries, string>;

export type StorageErrorCode = 'storage.not_hydrated' | 'storage.write_failed';

export interface AppStorage {
  /** Loads persisted values into memory and drops expired or invalid ones. Called once before the first render.
   *  Never rejects: an unreadable store starts empty. */
  hydrate(): Promise<void>;
  /** The value, or null when absent, expired by its rule or invalid. What a person wrote is kept with
   *  their id and answered to them alone: null while nobody, or somebody else, is here. Synchronous; throws
   *  PlatformError('storage', 'storage.not_hydrated') before hydrate() has resolved. */
  get<K extends StorageKey>(key: K): StorageEntries[K] | null;
  /** Writes to memory at once and persists in the background. What a person writes is refused while it
   *  is not known who is here, and in a tab whose session another tab has ended or replaced. */
  set<K extends StorageKey>(key: K, value: StorageEntries[K]): void;
  /** Removes one key. Removing an absent key does nothing. */
  remove(key: StorageKey): void;
  /** Removes every key marked "user data", what other tabs wrote included: all drafts. In a tab whose
   *  session another tab has replaced, only what is the outgoing person's. Called by session.endLocal(). */
  clearUserData(): void;
  /** Removes what is not the property of the person who is here, or of anybody while nobody is. */
  dropOthersData(): void;
  /** Web: whether another tab has begun, ended or replaced the session since this one last knew it. Phones: false. */
  isSessionElsewhere(): boolean;
  /** Keeps who signed in, or that nobody is here any more (null). Web: the other tabs hear of it, and start
   *  again unless the same person has only signed in anew. */
  announceSession(signIn: SignIn | null, isSamePerson?: boolean): void;
  /** Who signed in here last, as the sign-in itself said it; null after a logout and when it is not known. */
  signedInPerson(): string | null;
  /** Web: the last sign-in in this browser, whichever tab it was in; null after a logout and when none is
   *  known. Phones: null. */
  lastSignIn(): string | null;
  /** The notes on private chats as the device holds them now, whichever tab wrote them. */
  privateChatsNotes(): readonly (PrivateChatsNote & { person: string })[];
  /** Web: `listener` runs once when another tab has changed the session, at once or, in a tab that slept,
   *  as it is shown again. Phones: never. */
  onSessionChangedElsewhere(listener: () => void): Unsubscribe;
  /** Web: tells the other tabs that the person has been in Chats. Nothing of it is kept. Phones: does nothing. */
  announceChatsSeen(): void;
  /** Web: `listener` runs each time another tab says so. Phones: never. */
  onChatsSeenElsewhere(listener: () => void): Unsubscribe;
  /** Resolves when every write so far is on the device; rejects with 'storage.write_failed' when the last write failed. */
  flush(): Promise<void>;
  /** True when the key's value is held by the device store and not in memory only, so it outlives a reload of
   *  the web page (D-821). Web: the key was read from, or last written to, its browser store with no error; false
   *  when that store is unavailable this visit or the write threw. Phones: a persistent key that holds a value
   *  while no file write has failed; a visit-scope key is memory only and answers false. */
  isPersisted(key: StorageKey): boolean;
}
