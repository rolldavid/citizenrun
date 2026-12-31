import { sessionOwner } from '@/lib/session-generation';
import { PlatformError } from '@/platform/shared';

import { createStorageCore } from './core';
import {
  hasOwner,
  isOwnedValue,
  isSessionEpoch,
  PRIVATE_CHATS_OF,
  privateChatsNotesIn,
  ruleFor,
  WEB_KEY_PREFIX,
} from './keys';
import type { StorageKeyRule, StorageScope } from './keys';
import type { AppStorage, SessionEpoch, StorageEntries, StorageKey, Unsubscribe } from './types';

/** The part of the browser's Storage this module uses. */
type WebArea = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>;

const core = createStorageCore();
const unavailable = new Set<StorageScope>();
let hydrated = false;
let hydrating: Promise<void> | null = null;
let lastWriteError: PlatformError | null = null;
/** The keys whose value is in browser storage: read from it at hydrate() or written to it without error. */
const onDevice = new Set<StorageKey>();

/** The scope's browser store as the page has it; null where the browser refuses it. */
function browserArea(scope: StorageScope): WebArea | null {
  try {
    const area: unknown =
      scope === 'persistent' ? globalThis.localStorage : globalThis.sessionStorage;
    // the global is the browser's Storage when it is an object
    return typeof area === 'object' && area !== null ? (area as WebArea) : null;
  } catch {
    // a private window can throw SecurityError on the property access itself
    return null;
  }
}

/** The scope's browser store, or null when it is missing or has failed this visit. */
function areaOf(scope: StorageScope): WebArea | null {
  if (unavailable.has(scope)) {
    return null;
  }
  const area = browserArea(scope);
  if (area === null) {
    unavailable.add(scope);
  }
  return area;
}

/** The names of this app's keys in a browser store, those another tab has written included. */
function namesIn(area: WebArea): string[] {
  const names: string[] = [];
  for (let i = 0; i < area.length; i += 1) {
    const name = area.key(i);
    if (name?.startsWith(WEB_KEY_PREFIX) === true) {
      names.push(name);
    }
  }
  return names;
}

const EPOCH_KEY = 'session.epoch';

const NO_EPOCH: SessionEpoch = { id: null, signedInAt: null };

/** The epoch as the browser store holds it now, whichever tab wrote it. */
function storedEpoch(): SessionEpoch {
  try {
    const text = browserArea('persistent')?.getItem(WEB_KEY_PREFIX + EPOCH_KEY);
    const stored: unknown = JSON.parse(text ?? 'null');
    return isSessionEpoch(stored) ? stored : NO_EPOCH;
  } catch {
    return NO_EPOCH;
  }
}

/** A mark no other session of this browser has. Not newId(): the first load of a page has no other use for it. */
function newMark(): string {
  return globalThis.crypto.getRandomValues(new Uint32Array(4)).join('-');
}

/** The id of the epoch this tab last knew. */
let knownEpoch: string | null = null;

/** Whether another tab has begun, ended or replaced the session since. */
function isSessionElsewhere(): boolean {
  return hydrated && storedEpoch().id !== knownEpoch;
}

/** Whose value the browser store holds under a name; null when it names nobody. */
function ownerIn(area: WebArea, name: string): string | null {
  try {
    const stored: unknown = JSON.parse(area.getItem(name) ?? 'null');
    return isOwnedValue(stored) ? stored.owner : null;
  } catch {
    return null;
  }
}

/**
 * Takes a person's keys out of a browser store as it stands now, whichever tab wrote them. A store
 * that refused a write earlier still lets go of what it holds.
 */
function removeUserData(
  scope: StorageScope,
  isRemoved: (rule: StorageKeyRule, owner: string | null) => boolean,
): void {
  const area = browserArea(scope);
  if (area === null) {
    return;
  }
  try {
    for (const name of namesIn(area)) {
      const rule = ruleFor(name.slice(WEB_KEY_PREFIX.length));
      if (rule?.userData === true && isRemoved(rule, ownerIn(area, name))) {
        area.removeItem(name);
      }
    }
  } catch {
    unavailable.add(scope);
  }
}

/** Forgets keys in memory; the browser store is not touched. */
function forget(keys: readonly StorageKey[]): void {
  for (const key of keys) {
    core.remove(key);
    onDevice.delete(key);
  }
}

/** The events that reach a tab when another one writes, and when it is shown again after a sleep. */
function onSessionChangedElsewhere(listener: () => void): Unsubscribe {
  const check = (): void => {
    if (!isSessionElsewhere()) return;
    stop();
    listener();
  };
  const windowEvents = ['storage', 'focus', 'pageshow'] as const;
  const stop = (): void => {
    for (const name of windowEvents) window.removeEventListener(name, check);
    document.removeEventListener('visibilitychange', check);
  };
  for (const name of windowEvents) window.addEventListener(name, check);
  document.addEventListener('visibilitychange', check);
  return stop;
}

function privateChatsNotes(): ReturnType<AppStorage['privateChatsNotes']> {
  try {
    const area = browserArea('persistent');
    if (area !== null) {
      return privateChatsNotesIn(
        namesIn(area)
          .filter((name) => name.startsWith(WEB_KEY_PREFIX + PRIVATE_CHATS_OF))
          .map((name) => [
            name.slice(WEB_KEY_PREFIX.length),
            JSON.parse(area.getItem(name) ?? 'null'),
          ]),
      );
    }
  } catch {
    // what this tab knows
  }
  return privateChatsNotesIn(core.entries('persistent'));
}

/** Written and removed at once: the write itself is the word to the other tabs. */
const CHATS_SEEN = WEB_KEY_PREFIX + 'chats.seen';

function announceChatsSeen(): void {
  try {
    const area = browserArea('persistent');
    area?.setItem(CHATS_SEEN, newMark());
    area?.removeItem(CHATS_SEEN);
  } catch {
    // dropped: the other tabs keep their mark until Chats is opened there
  }
}

function onChatsSeenElsewhere(listener: () => void): Unsubscribe {
  const hear = ({ key, newValue }: StorageEvent): void => {
    if (key === CHATS_SEEN && newValue !== null) listener();
  };
  window.addEventListener('storage', hear);
  return () => {
    window.removeEventListener('storage', hear);
  };
}

function hydrateScope(scope: StorageScope, now: Date): void {
  const area = areaOf(scope);
  if (area === null) {
    return;
  }
  try {
    const names = namesIn(area);
    const entries: [string, unknown][] = [];
    for (const name of names) {
      const key = name.slice(WEB_KEY_PREFIX.length);
      try {
        const text = area.getItem(name);
        if (text === null) {
          continue;
        }
        entries.push([key, JSON.parse(text)]);
      } catch {
        area.removeItem(name);
      }
    }
    const dropped = core.load(scope, entries, now);
    for (const key of dropped) {
      area.removeItem(WEB_KEY_PREFIX + key);
    }
    for (const [key] of entries) {
      if (!dropped.includes(key)) {
        onDevice.add(key as StorageKey); // core.load kept it, so the name is a key
      }
    }
  } catch {
    unavailable.add(scope);
  }
}

/**
 * Who was here is not left standing where the browser takes no other word for it: a store that is full,
 * or has refused a write earlier, still lets go of what it holds.
 */
function dropPersonIn(key: StorageKey): void {
  if (key !== EPOCH_KEY && !key.startsWith(PRIVATE_CHATS_OF)) return;
  try {
    browserArea('persistent')?.removeItem(WEB_KEY_PREFIX + key);
  } catch {
    // the browser gives nothing back
  }
}

function writeThrough(key: StorageKey, value: unknown): void {
  const rule = ruleFor(key);
  if (rule === null) {
    return;
  }
  onDevice.delete(key);
  const area = areaOf(rule.scope);
  if (area === null) {
    dropPersonIn(key);
    return;
  }
  try {
    if (value === undefined) {
      area.removeItem(WEB_KEY_PREFIX + key);
    } else {
      area.setItem(WEB_KEY_PREFIX + key, JSON.stringify(value));
      onDevice.add(key);
    }
    lastWriteError = null;
  } catch {
    unavailable.add(rule.scope);
    dropPersonIn(key);
    lastWriteError = new PlatformError('storage', 'storage.write_failed');
  }
}

function load(): Promise<void> {
  const now = new Date();
  hydrateScope('persistent', now);
  hydrateScope('visit', now);
  knownEpoch = storedEpoch().id;
  hydrated = true;
  return Promise.resolve();
}

/** The value as its key's rule writes it (a draft cut to its limit). */
function normalized<K extends StorageKey>(key: K, value: StorageEntries[K]): StorageEntries[K] {
  const rule = ruleFor(key);
  return (rule === null ? value : rule.normalize(value)) as StorageEntries[K]; // a rule's normalize keeps the key's shape
}

/** What a person wrote is no longer this tab's to change once another tab has changed the session. */
function isLeftToOthers(key: StorageKey): boolean {
  const rule = ruleFor(key);
  return rule !== null && hasOwner(rule) && isSessionElsewhere();
}

export const storage: AppStorage = {
  hydrate: () => {
    hydrating ??= load();
    return hydrating;
  },
  get: (key) => {
    if (!hydrated) {
      throw new PlatformError('storage', 'storage.not_hydrated');
    }
    return core.get(key, new Date());
  },
  // The write happens in the same call: links.reloadOnce reloads the page right after set().
  set: (key, value) => {
    if (isLeftToOthers(key)) {
      return;
    }
    if (core.set(key, normalized(key, value))) {
      writeThrough(key, core.stored(key));
    }
  },
  remove: (key) => {
    core.remove(key);
    if (!isLeftToOthers(key)) {
      writeThrough(key, undefined);
    }
  },
  clearUserData: () => {
    const outgoing = sessionOwner();
    const isReplaced = isSessionElsewhere();
    forget(core.userDataKeys());
    removeUserData('persistent', (_, owner) => !isReplaced || owner === null || owner === outgoing);
    removeUserData('visit', () => true);
  },
  dropOthersData: () => {
    const here = sessionOwner();
    forget(core.othersKeys());
    if (!isSessionElsewhere()) {
      removeUserData('persistent', (rule, owner) => hasOwner(rule) && owner !== here);
    }
  },
  isSessionElsewhere,
  announceSession: (signIn, isSamePerson = false) => {
    storage.set(EPOCH_KEY, {
      id: isSamePerson ? storedEpoch().id : newMark(),
      signedInAt: signIn?.signedInAt ?? null,
      person: signIn?.id ?? null,
    });
    knownEpoch = storedEpoch().id;
  },
  lastSignIn: () => storedEpoch().signedInAt,
  signedInPerson: () => storedEpoch().person ?? null,
  privateChatsNotes,
  announceChatsSeen,
  onChatsSeenElsewhere,
  onSessionChangedElsewhere,
  flush: () => (lastWriteError === null ? Promise.resolve() : Promise.reject(lastWriteError)),
  isPersisted: (key) => onDevice.has(key),
};

export type * from './types';
