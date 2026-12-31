import { File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

import { PlatformError } from '@/platform/shared';

import { createStorageCore } from './core';
import { DRAFTS_FILE_NAME, privateChatsNotesIn, ruleFor, STORAGE_FILE_NAME } from './keys';
import type { AppStorage, StorageEntries, StorageKey } from './types';

const core = createStorageCore();
let hydrated = false;
let hydrating: Promise<void> | null = null;
/** The files whose entries changed since their last write. */
const dirty = new Set<StoreFileKind>();
/** Whether the settings file still holds drafts of an earlier version. */
let hasDraftsToMove = false;
let scheduled = false;
let chain: Promise<void> = Promise.resolve();
let lastWriteError: PlatformError | null = null;

/**
 * What a phone file holds: the settings, or what the person wrote (the user-data keys). The writing
 * stays out of the phone's own backup: Android makes none of this app (`allowBackup` in the app
 * config), and iOS leaves out the cache folder, which it may empty when the phone runs out of room.
 */
type StoreFileKind = 'settings' | 'drafts';

/** The members of expo-file-system's File this module uses (SDK 58: `exists`, `text()`, the asynchronous `write`). */
type StoreFile = {
  readonly exists: boolean;
  text(): Promise<string>;
  write(content: string): Promise<void>;
};

function storeFile(kind: StoreFileKind): StoreFile {
  const file: unknown =
    kind === 'settings'
      ? new File(Paths.document, STORAGE_FILE_NAME)
      : new File(Platform.OS === 'ios' ? Paths.cache : Paths.document, DRAFTS_FILE_NAME);
  return file as StoreFile; // the web type-check reads the library's web typing, whose File declares none of these members
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function kindOf(key: string): StoreFileKind {
  return ruleFor(key)?.userData === true ? 'drafts' : 'settings';
}

async function readStored(kind: StoreFileKind): Promise<Record<string, unknown>> {
  try {
    const file = storeFile(kind);
    if (!file.exists) {
      return {};
    }
    const parsed: unknown = JSON.parse(await file.text());
    return isPlainObject(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Writes the files that changed, the drafts first: a draft still in the settings file is taken out
 * of it only once it is written in its own.
 */
async function writeNow(): Promise<void> {
  if (dirty.size === 0) {
    return;
  }
  let failed = false;
  for (const kind of ['drafts', 'settings'] as const) {
    if (kind === 'settings' && hasDraftsToMove) {
      break;
    }
    if (!dirty.delete(kind)) {
      continue;
    }
    const entries = core.entries('persistent').filter(([key]) => kindOf(key) === kind);
    try {
      await storeFile(kind).write(JSON.stringify(Object.fromEntries(entries)));
      if (kind === 'drafts') {
        hasDraftsToMove = false;
      }
    } catch {
      failed = true;
      dirty.add(kind);
    }
  }
  lastWriteError = failed ? new PlatformError('storage', 'storage.write_failed') : null;
}

/** Several changes in one tick make one write; writes run one after another. */
function scheduleWrite(kind: StoreFileKind): void {
  dirty.add(kind);
  if (scheduled) {
    return;
  }
  scheduled = true;
  queueMicrotask(() => {
    scheduled = false;
    chain = chain.then(writeNow);
  });
}

function changed(key: StorageKey): void {
  if (ruleFor(key)?.scope === 'persistent') {
    scheduleWrite(kindOf(key));
  }
}

async function load(): Promise<void> {
  const [drafts, settings] = await Promise.all([readStored('drafts'), readStored('settings')]);
  const now = new Date();
  // The drafts file first: what it holds is newer than a draft an earlier version left in the other.
  if (core.load('persistent', Object.entries(drafts), now).length > 0) {
    scheduleWrite('drafts');
  }
  const dropped = core.load('persistent', Object.entries(settings), now);
  hasDraftsToMove = Object.keys(settings).some((key) => kindOf(key) === 'drafts');
  if (hasDraftsToMove) {
    scheduleWrite('drafts');
  }
  if (hasDraftsToMove || dropped.length > 0) {
    scheduleWrite('settings');
  }
  hydrated = true;
}

/** The value as its key's rule writes it (a draft cut to its limit). */
function normalized<K extends StorageKey>(key: K, value: StorageEntries[K]): StorageEntries[K] {
  const rule = ruleFor(key);
  return (rule === null ? value : rule.normalize(value)) as StorageEntries[K]; // a rule's normalize keeps the key's shape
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
  set: (key, value) => {
    if (core.set(key, normalized(key, value))) {
      changed(key);
    }
  },
  remove: (key) => {
    core.remove(key);
    changed(key);
  },
  clearUserData: () => {
    hasDraftsToMove = false; // nothing is left to keep, so the settings file is rewritten at once
    for (const key of core.userDataKeys()) {
      core.remove(key);
      changed(key);
    }
  },
  dropOthersData: () => {
    for (const key of core.othersKeys()) {
      core.remove(key);
      changed(key);
    }
  },
  // A phone has one window.
  isSessionElsewhere: () => false,
  announceSession: (signIn) => {
    const { id: person, signedInAt } = signIn ?? { id: null, signedInAt: null };
    storage.set('session.epoch', { id: null, signedInAt, person });
  },
  lastSignIn: () => null,
  signedInPerson: () => storage.get('session.epoch')?.person ?? null,
  privateChatsNotes: () => privateChatsNotesIn(core.entries('persistent')),
  announceChatsSeen: () => undefined,
  onChatsSeenElsewhere: () => () => undefined,
  onSessionChangedElsewhere: () => () => undefined,
  flush: async () => {
    await Promise.resolve(); // lets a write scheduled in this tick join the chain
    await chain;
    if (lastWriteError !== null) {
      throw lastWriteError;
    }
  },
  // A persistent value is written in the background; visit-scope keys live in memory only.
  isPersisted: (key) =>
    ruleFor(key)?.scope === 'persistent' &&
    hydrated &&
    core.get(key, new Date()) !== null &&
    lastWriteError === null,
};

export type * from './types';
