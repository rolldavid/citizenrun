import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as StorageFakeModule from '@/test/platform/storage';

import type * as NativeIndex from './index.native';
import type * as WebIndex from './index.web';
import type { AppStorage } from './types';

type Deferred = { promise: Promise<void>; resolve: () => void; reject: (error: Error) => void };

function deferred(): Deferred {
  let resolve: () => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const fs = vi.hoisted(() => ({
  files: new Map<string, string>(),
  /** Each write, in call order; `done` is set when its promise settles. */
  writes: [] as { text: string; done: boolean }[],
  /** Scripted answers for the next writes; a missing entry writes at once. */
  nextWrites: [] as (() => Promise<void>)[],
  textFails: false,
}));

const rn = vi.hoisted(() => ({ Platform: { OS: 'ios' } }));
vi.mock('react-native', () => rn);

// A file is held under its name, and one of the cache folder under `cache/<name>`.
vi.mock('expo-file-system', () => {
  class File {
    private readonly name: string;
    constructor(directory: { uri: string }, name: string) {
      this.name = directory.uri === 'fixture-cache-directory' ? `cache/${name}` : name;
    }
    get exists(): boolean {
      return fs.files.has(this.name);
    }
    text(): Promise<string> {
      if (fs.textFails) {
        return Promise.reject(new Error('fixture read failure'));
      }
      return Promise.resolve(fs.files.get(this.name) ?? '');
    }
    async write(text: string): Promise<void> {
      const entry = { text, done: false };
      fs.writes.push(entry);
      const scripted = fs.nextWrites.shift();
      try {
        if (scripted !== undefined) {
          await scripted();
        }
        fs.files.set(this.name, text);
      } finally {
        entry.done = true;
      }
    }
  }
  const Paths = {
    document: { uri: 'fixture-document-directory' },
    cache: { uri: 'fixture-cache-directory' },
  };
  return { File, Paths };
});

const FILE_NAME = 'kv-v1.json';
const IOS_DRAFTS_FILE = 'cache/kv-drafts-v1.json';
const ANDROID_DRAFTS_FILE = 'kv-drafts-v1.json';
const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = new Date('2027-03-10T12:00:00.000Z');

/** A Map-backed stand-in for the browser's Storage, whose methods can be scripted to throw. */
class FixtureArea {
  readonly map = new Map<string, string>();
  throwOnSet = false;
  get length(): number {
    return this.map.size;
  }
  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null;
  }
  getItem(name: string): string | null {
    return this.map.get(name) ?? null;
  }
  setItem(name: string, value: string): void {
    if (this.throwOnSet) {
      throw new Error('QuotaExceededError');
    }
    this.map.set(name, value);
  }
  removeItem(name: string): void {
    this.map.delete(name);
  }
}

const OWNER = '01890000-0000-7000-8000-000000004001';
const OTHER = '01890000-0000-7000-8000-000000004002';

/** The person who is here, for the storage loaded last and for every one before it. */
let person: string | null = OWNER;

async function sayWhoIsHere(): Promise<void> {
  const generation = await import('@/lib/session-generation');
  generation.readSessionPersonWith(() =>
    person === null ? null : { id: person, signedInAt: NOW.toISOString() },
  );
}

/** What the device holds for a value a person wrote. */
function owned(value: unknown, owner = OWNER): { owner: string; value: unknown } {
  return { owner, value };
}

async function freshNative(): Promise<AppStorage> {
  vi.resetModules();
  await sayWhoIsHere();
  return (await vi.importActual<typeof NativeIndex>('./index.native')).storage;
}

async function freshWeb(): Promise<AppStorage> {
  vi.resetModules();
  await sayWhoIsHere();
  return (await vi.importActual<typeof WebIndex>('./index.web')).storage;
}

function thrown(call: () => unknown): unknown {
  try {
    call();
  } catch (error: unknown) {
    return error;
  }
  return null;
}

function rejection(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => null,
    (error: unknown) => error,
  );
}

function storedFile(name: string = FILE_NAME): unknown {
  const text = fs.files.get(name);
  return text === undefined ? undefined : JSON.parse(text);
}

let local: FixtureArea;
let session: FixtureArea;

beforeEach(() => {
  person = OWNER;
  fs.files.clear();
  fs.writes.length = 0;
  fs.nextWrites.length = 0;
  fs.textFails = false;
  rn.Platform.OS = 'ios';
  local = new FixtureArea();
  session = new FixtureArea();
  vi.stubGlobal('localStorage', local);
  vi.stubGlobal('sessionStorage', session);
});

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(globalThis, 'localStorage');
  vi.useRealTimers();
});

describe('storage', () => {
  it('get before hydrate throws storage.not_hydrated', async () => {
    for (const storage of [await freshNative(), await freshWeb()]) {
      expect(thrown(() => storage.get('theme'))).toMatchObject({
        name: 'PlatformError',
        module: 'storage',
        code: 'storage.not_hydrated',
      });
    }
  });

  it('the theme survives a restart', async () => {
    const first = await freshNative();
    await first.hydrate();
    first.set('theme', 'dark');
    await first.flush();
    const second = await freshNative();
    await second.hydrate();
    expect(second.get('theme')).toBe('dark');

    const web = await freshWeb();
    await web.hydrate();
    web.set('theme', 'dark');
    expect(local.getItem('s1:theme')).toBe('"dark"');
    const webAgain = await freshWeb();
    await webAgain.hydrate();
    expect(webAgain.get('theme')).toBe('dark');
  });

  it('invalid values are dropped', async () => {
    fs.files.set(FILE_NAME, JSON.stringify({ theme: 'sepia' }));
    const native = await freshNative();
    await native.hydrate();
    expect(native.get('theme')).toBeNull();
    await native.flush();
    expect(storedFile()).toEqual({});

    local.setItem('s1:theme', '"sepia"');
    const web = await freshWeb();
    await web.hydrate();
    expect(web.get('theme')).toBeNull();
    expect(local.getItem('s1:theme')).toBeNull();
  });

  it('a key an earlier version kept is dropped from the device', async () => {
    // The lock of the removed birth question (D-897), still in the future.
    const dayAhead = new Date(NOW.getTime() + DAY_MS).toISOString();

    fs.files.set(FILE_NAME, JSON.stringify({ theme: 'dark', 'ageGate.blockedUntil': dayAhead }));
    const native = await freshNative();
    await native.hydrate();
    expect(native.get('theme')).toBe('dark');
    await native.flush();
    expect(storedFile()).toEqual({ theme: 'dark' });

    local.setItem('s1:theme', '"dark"');
    local.setItem('s1:ageGate.blockedUntil', JSON.stringify(dayAhead));
    const web = await freshWeb();
    await web.hydrate();
    expect(web.get('theme')).toBe('dark');
    expect(local.getItem('s1:ageGate.blockedUntil')).toBeNull();
    expect(local.getItem('s1:theme')).toBe('"dark"');
  });

  it('unknown keys are dropped', async () => {
    local.setItem('s1:token', '"x"');
    local.setItem('other-app-key', 'kept');
    const web = await freshWeb();
    await web.hydrate();
    expect(local.getItem('s1:token')).toBeNull();
    expect(local.getItem('other-app-key')).toBe('kept');

    fs.files.set(FILE_NAME, JSON.stringify({ token: 'x' }));
    const native = await freshNative();
    await native.hydrate();
    expect(native.get('theme')).toBeNull();
    await native.flush();
    expect(fs.writes).toHaveLength(1);
    expect(storedFile()).toEqual({});
  });

  it('an unparsable web value is removed', async () => {
    local.setItem('s1:theme', 'not json');
    const web = await freshWeb();
    await web.hydrate();
    expect(web.get('theme')).toBeNull();
    expect(local.getItem('s1:theme')).toBeNull();
  });

  it("visit keys never reach the phone's file", async () => {
    const native = await freshNative();
    await native.hydrate();
    native.set('theme', 'light');
    native.set('reload.chunkReloaded', true);
    await native.flush();
    expect(fs.files.get(FILE_NAME)).not.toContain('reload.');
    expect(storedFile()).toEqual({ theme: 'light' });
    expect(native.get('reload.chunkReloaded')).toBe(true);

    const web = await freshWeb();
    await web.hydrate();
    web.set('reload.chunkReloaded', true);
    expect(session.getItem('s1:reload.chunkReloaded')).toBe('true');
    expect(local.getItem('s1:reload.chunkReloaded')).toBeNull();
  });

  it('a visit key in the phone file is dropped', async () => {
    fs.files.set(FILE_NAME, JSON.stringify({ 'reload.chunkReloaded': true, theme: 'dark' }));
    const native = await freshNative();
    await native.hydrate();
    expect(native.get('reload.chunkReloaded')).toBeNull();
    expect(native.get('theme')).toBe('dark');
    await native.flush();
    expect(storedFile()).toEqual({ theme: 'dark' });
  });

  it('a key in the wrong scope is dropped', async () => {
    local.setItem('s1:reload.chunkReloaded', 'true');
    session.setItem('s1:theme', '"dark"');
    const web = await freshWeb();
    await web.hydrate();
    expect(local.getItem('s1:reload.chunkReloaded')).toBeNull();
    expect(session.getItem('s1:theme')).toBeNull();
    expect(web.get('reload.chunkReloaded')).toBeNull();
    expect(web.get('theme')).toBeNull();
  });

  it('the theme never expires', async () => {
    fs.files.set(FILE_NAME, JSON.stringify({ theme: 'dark' }));
    local.setItem('s1:theme', '"light"');
    vi.setSystemTime(new Date(Date.now() + 10 * 366 * 24 * 60 * 60 * 1000));
    const native = await freshNative();
    await native.hydrate();
    expect(native.get('theme')).toBe('dark');
    const web = await freshWeb();
    await web.hydrate();
    expect(web.get('theme')).toBe('light');
  });

  it('clearUserData keeps the theme and the reload flags', async () => {
    for (const storage of [await freshNative(), await freshWeb()]) {
      await storage.hydrate();
      storage.set('theme', 'dark');
      storage.set('reload.chunkReloaded', true);
      storage.set('reload.upgradeReloaded', true);
      storage.clearUserData();
      expect(storage.get('theme')).toBe('dark');
      expect(storage.get('reload.chunkReloaded')).toBe(true);
      expect(storage.get('reload.upgradeReloaded')).toBe(true);
    }
    expect(local.getItem('s1:theme')).toBe('"dark"');
  });

  it('native writes are coalesced and ordered', async () => {
    const native = await freshNative();
    await native.hydrate();
    const firstWrite = deferred();
    fs.nextWrites.push(() => firstWrite.promise);

    native.set('theme', 'dark');
    native.set('theme', 'light');
    native.set('reload.chunkReloaded', true);
    const flushed = native.flush();
    await Promise.resolve();
    await Promise.resolve();
    expect(fs.writes).toHaveLength(1);

    native.set('theme', 'system');
    await Promise.resolve();
    await Promise.resolve();
    // the second batch waits for the first write to settle
    expect(fs.writes).toHaveLength(1);

    let flushDone = false;
    void flushed.then(() => {
      flushDone = true;
    });
    await Promise.resolve();
    expect(flushDone).toBe(false);

    firstWrite.resolve();
    await flushed;
    await native.flush();
    expect(fs.writes).toHaveLength(2);
    expect(fs.writes[0]).toEqual({ text: JSON.stringify({ theme: 'light' }), done: true });
    expect(fs.writes[1]).toEqual({ text: JSON.stringify({ theme: 'system' }), done: true });
    expect(storedFile()).toEqual({ theme: 'system' });
  });

  it('a failed native write is reported and retried', async () => {
    const native = await freshNative();
    await native.hydrate();
    fs.nextWrites.push(() => Promise.reject(new Error('disk full')));
    native.set('theme', 'dark');
    expect(await rejection(native.flush())).toMatchObject({
      name: 'PlatformError',
      code: 'storage.write_failed',
    });
    expect(native.get('theme')).toBe('dark');

    native.set('reload.upgradeReloaded', true);
    native.set('theme', 'light');
    await native.flush();
    expect(fs.writes).toHaveLength(2);
    expect(storedFile()).toEqual({ theme: 'light' });
  });

  it('an unreadable store starts empty', async () => {
    fs.files.set(FILE_NAME, JSON.stringify({ theme: 'dark' }));
    fs.textFails = true;
    const failing = await freshNative();
    await failing.hydrate();
    expect(failing.get('theme')).toBeNull();

    fs.textFails = false;
    for (const text of ['not json', '[]', 'null', '"dark"']) {
      fs.files.set(FILE_NAME, text);
      const native = await freshNative();
      await native.hydrate();
      expect(native.get('theme')).toBeNull();
    }
  });

  it('hydrate answers one promise', async () => {
    const native = await freshNative();
    expect(native.hydrate()).toBe(native.hydrate());
    const web = await freshWeb();
    expect(web.hydrate()).toBe(web.hydrate());
  });

  it('web falls back to memory', async () => {
    const web = await freshWeb();
    await web.hydrate();
    local.throwOnSet = true;
    web.set('theme', 'light');
    expect(web.get('theme')).toBe('light');
    expect(await rejection(web.flush())).toMatchObject({
      name: 'PlatformError',
      code: 'storage.write_failed',
    });
  });

  it('blocked browser storage still works', async () => {
    vi.unstubAllGlobals();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('SecurityError');
      },
    });
    const web = await freshWeb();
    await web.hydrate();
    web.set('theme', 'dark');
    expect(web.get('theme')).toBe('dark');
    await web.flush();
  });

  it('isPersisted follows the browser store', async () => {
    session.setItem('s1:reload.upgradeReloaded', 'true');
    const web = await freshWeb();
    await web.hydrate();
    expect(web.isPersisted('reload.upgradeReloaded')).toBe(true);
    expect(web.isPersisted('reload.chunkReloaded')).toBe(false);
    web.set('reload.chunkReloaded', true);
    expect(web.isPersisted('reload.chunkReloaded')).toBe(true);
    web.remove('reload.chunkReloaded');
    expect(web.isPersisted('reload.chunkReloaded')).toBe(false);
    local.throwOnSet = true;
    web.set('theme', 'dark');
    expect(web.get('theme')).toBe('dark');
    expect(web.isPersisted('theme')).toBe(false);
  });

  it('isPersisted is false while the browser store is blocked', async () => {
    vi.unstubAllGlobals();
    Object.defineProperty(globalThis, 'sessionStorage', {
      configurable: true,
      get() {
        throw new Error('SecurityError');
      },
    });
    const web = await freshWeb();
    await web.hydrate();
    web.set('reload.chunkReloaded', true);
    expect(web.get('reload.chunkReloaded')).toBe(true);
    expect(web.isPersisted('reload.chunkReloaded')).toBe(false);
    Reflect.deleteProperty(globalThis, 'sessionStorage');
  });

  it('isPersisted on phones: persistent keys only', async () => {
    const native = await freshNative();
    await native.hydrate();
    native.set('reload.chunkReloaded', true);
    expect(native.isPersisted('reload.chunkReloaded')).toBe(false);
    expect(native.isPersisted('theme')).toBe(false);
    native.set('theme', 'dark');
    expect(native.isPersisted('theme')).toBe(true);
  });

  it('web writes happen in the same call', async () => {
    const web = await freshWeb();
    await web.hydrate();
    web.set('reload.chunkReloaded', true);
    expect(session.getItem('s1:reload.chunkReloaded')).toBe('true');
    web.remove('reload.chunkReloaded');
    expect(session.getItem('s1:reload.chunkReloaded')).toBeNull();
    expect(web.get('reload.chunkReloaded')).toBeNull();
  });
});

describe('draft:post', () => {
  const CAPTION_MAX = 2_200;

  function draftAt(daysAgo: number, text = 'fixture caption'): { text: string; savedAt: string } {
    return { text, savedAt: new Date(NOW.getTime() - daysAgo * DAY_MS).toISOString() };
  }

  it('expiry rules', async () => {
    vi.setSystemTime(NOW);
    fs.files.set(FILE_NAME, JSON.stringify({ 'draft:post': owned(draftAt(31)) }));
    local.setItem('s1:draft:post', JSON.stringify(owned(draftAt(31))));
    const native = await freshNative();
    await native.hydrate();
    expect(native.get('draft:post')).toBeNull();
    await native.flush();
    expect(storedFile()).toEqual({});
    const web = await freshWeb();
    await web.hydrate();
    expect(web.get('draft:post')).toBeNull();
    expect(local.getItem('s1:draft:post')).toBeNull();

    fs.files.set(FILE_NAME, JSON.stringify({ 'draft:post': owned(draftAt(30)) }));
    local.setItem('s1:draft:post', JSON.stringify(owned(draftAt(30))));
    const nativeAgain = await freshNative();
    await nativeAgain.hydrate();
    expect(nativeAgain.get('draft:post')).toEqual(draftAt(30));
    const webAgain = await freshWeb();
    await webAgain.hydrate();
    expect(webAgain.get('draft:post')).toEqual(draftAt(30));

    // A draft kept at start reads as absent once it passes its age.
    vi.setSystemTime(new Date(NOW.getTime() + 2 * DAY_MS));
    expect(nativeAgain.get('draft:post')).toBeNull();
    expect(webAgain.get('draft:post')).toBeNull();
  });

  it('invalid values are dropped', async () => {
    vi.setSystemTime(NOW);
    const noInstant = { text: 'fixture caption' };
    const numberText = { text: 4, savedAt: NOW.toISOString() };
    for (const stored of [noInstant, numberText]) {
      fs.files.set(FILE_NAME, JSON.stringify({ 'draft:post': owned(stored) }));
      local.setItem('s1:draft:post', JSON.stringify(owned(stored)));
      const native = await freshNative();
      await native.hydrate();
      expect(native.get('draft:post')).toBeNull();
      const web = await freshWeb();
      await web.hydrate();
      expect(web.get('draft:post')).toBeNull();
      expect(local.getItem('s1:draft:post')).toBeNull();
    }
  });

  it('clearUserData removes drafts only', async () => {
    vi.setSystemTime(NOW);
    for (const storage of [await freshNative(), await freshWeb()]) {
      await storage.hydrate();
      storage.set('theme', 'dark');
      storage.set('draft:post', draftAt(0));
      storage.clearUserData();
      expect(storage.get('draft:post')).toBeNull();
      expect(storage.get('theme')).toBe('dark');
    }
    expect(local.getItem('s1:draft:post')).toBeNull();
    expect(local.getItem('s1:theme')).toBe('"dark"');
  });

  it('drafts are cut to their maximum', async () => {
    vi.setSystemTime(NOW);
    const long = 'a'.repeat(3_000);
    // The 2,200th unit is the first half of an emoji: the whole emoji goes.
    const split = `${'b'.repeat(CAPTION_MAX - 1)}\u{1F5F3}tail`;
    for (const storage of [await freshNative(), await freshWeb()]) {
      await storage.hydrate();
      storage.set('draft:post', { text: long, savedAt: NOW.toISOString() });
      expect(storage.get('draft:post')?.text).toBe('a'.repeat(CAPTION_MAX));
      storage.set('draft:post', { text: split, savedAt: NOW.toISOString() });
      const kept = storage.get('draft:post')?.text;
      expect(kept).toHaveLength(CAPTION_MAX - 1);
      expect(kept).toBe('b'.repeat(CAPTION_MAX - 1));
      // A short text is kept whole.
      storage.set('draft:post', { text: 'short \u{1F5F3}', savedAt: NOW.toISOString() });
      expect(storage.get('draft:post')?.text).toBe('short \u{1F5F3}');
    }
    const onWeb: unknown = JSON.parse(local.getItem('s1:draft:post') ?? 'null');
    expect(onWeb).toEqual(owned({ text: 'short \u{1F5F3}', savedAt: NOW.toISOString() }));
  });

  it('the fake keeps no draft text', async () => {
    const { storage: fake, storageFake } =
      await vi.importActual<typeof StorageFakeModule>('@/test/platform/storage');
    storageFake.reset();
    const text = 'fixture private caption words';
    fake.set('draft:post', { text, savedAt: NOW.toISOString() });
    expect(storageFake.calls).toEqual([{ op: 'set', key: 'draft:post' }]);
    expect(JSON.stringify(storageFake.calls)).not.toContain(text);
    // The fake applies the key's rules too.
    fake.set('draft:post', { text: 'c'.repeat(3_000), savedAt: NOW.toISOString() });
    expect(fake.get('draft:post')?.text).toHaveLength(CAPTION_MAX);
    fake.clearUserData();
    expect(fake.get('draft:post')).toBeNull();
    storageFake.reset();
  });
});

describe('the phone file of the drafts', () => {
  const KEY = 'draft:message:01890000-0000-7000-8000-000000004203';
  const old = { text: 'fixture old words', savedAt: NOW.toISOString() };
  const newer = { text: 'fixture new words', savedAt: NOW.toISOString() };

  beforeEach(() => {
    vi.setSystemTime(NOW);
  });

  it('keeps what a person writes out of the file with the settings', async () => {
    for (const [os, name] of [
      ['ios', IOS_DRAFTS_FILE],
      ['android', ANDROID_DRAFTS_FILE],
    ] as const) {
      rn.Platform.OS = os;
      fs.files.clear();
      const first = await freshNative();
      await first.hydrate();
      first.set('theme', 'dark');
      first.set(KEY, newer);
      first.set('draft:post', newer);
      await first.flush();
      expect(storedFile()).toEqual({ theme: 'dark' });
      expect(storedFile(name)).toEqual({ [KEY]: owned(newer), 'draft:post': owned(newer) });
      expect([...fs.files.keys()].sort()).toEqual([FILE_NAME, name].sort());

      const second = await freshNative();
      await second.hydrate();
      expect(second.get(KEY)).toEqual(newer);
      expect(second.get('theme')).toBe('dark');
      second.clearUserData();
      await second.flush();
      expect(storedFile(name)).toEqual({});
    }
  });

  it('moves the drafts an earlier version kept with the settings', async () => {
    fs.files.set(
      FILE_NAME,
      JSON.stringify({ theme: 'dark', [KEY]: owned(old), 'draft:post': owned(old) }),
    );
    fs.files.set(IOS_DRAFTS_FILE, JSON.stringify({ [KEY]: owned(newer) }));
    const native = await freshNative();
    await native.hydrate();
    expect(native.get(KEY)).toEqual(newer);
    expect(native.get('draft:post')).toEqual(old);
    await native.flush();
    expect(storedFile()).toEqual({ theme: 'dark' });
    expect(storedFile(IOS_DRAFTS_FILE)).toEqual({ [KEY]: owned(newer), 'draft:post': owned(old) });
  });

  it('an old draft stays where it is until its own file is written', async () => {
    fs.files.set(FILE_NAME, JSON.stringify({ theme: 'dark', [KEY]: owned(old) }));
    fs.nextWrites.push(() => Promise.reject(new Error('disk full')));
    const native = await freshNative();
    await native.hydrate();
    expect(await rejection(native.flush())).toMatchObject({ code: 'storage.write_failed' });
    expect(storedFile()).toEqual({ theme: 'dark', [KEY]: owned(old) });
    // The next change tries again and finishes the move.
    native.set('theme', 'light');
    await native.flush();
    expect(storedFile()).toEqual({ theme: 'light' });
    expect(storedFile(IOS_DRAFTS_FILE)).toEqual({ [KEY]: owned(old) });
  });

  it('clearUserData takes old drafts off the phone even when their own file fails', async () => {
    fs.files.set(FILE_NAME, JSON.stringify({ theme: 'dark', [KEY]: owned(old) }));
    const fails = () => Promise.reject(new Error('disk full'));
    fs.nextWrites.push(fails, fails);
    const native = await freshNative();
    await native.hydrate();
    await rejection(native.flush());
    native.clearUserData();
    await rejection(native.flush());
    expect(storedFile()).toEqual({ theme: 'dark' });
  });

  it('a drafts file that cannot be written does not hold back the settings', async () => {
    const native = await freshNative();
    await native.hydrate();
    fs.nextWrites.push(() => Promise.reject(new Error('disk full')));
    native.set(KEY, newer);
    native.set('theme', 'dark');
    expect(await rejection(native.flush())).toMatchObject({ code: 'storage.write_failed' });
    expect(storedFile()).toEqual({ theme: 'dark' });
    expect(native.get(KEY)).toEqual(newer);
  });
});

describe('draft:message', () => {
  const MESSAGE_MAX = 2_000;
  const FIRST = '01890000-0000-7000-8000-000000004201';
  const SECOND = '01890000-0000-7000-8000-000000004202';
  const FIRST_KEY = `draft:message:${FIRST}` as const;
  const SECOND_KEY = `draft:message:${SECOND}` as const;

  function draftAt(daysAgo: number, text = 'fixture draft'): { text: string; savedAt: string } {
    return { text, savedAt: new Date(NOW.getTime() - daysAgo * DAY_MS).toISOString() };
  }

  it('a message draft needs a conversation id', async () => {
    vi.setSystemTime(NOW);
    fs.files.set(
      FILE_NAME,
      JSON.stringify({ 'draft:message:abc': owned(draftAt(0)), [FIRST_KEY]: owned(draftAt(0)) }),
    );
    local.setItem('s1:draft:message:abc', JSON.stringify(owned(draftAt(0))));
    local.setItem(`s1:${FIRST_KEY}`, JSON.stringify(owned(draftAt(0))));
    const native = await freshNative();
    await native.hydrate();
    expect(native.get(FIRST_KEY)).toEqual(draftAt(0));
    await native.flush();
    expect(storedFile()).toEqual({});
    expect(storedFile(IOS_DRAFTS_FILE)).toEqual({ [FIRST_KEY]: owned(draftAt(0)) });
    const web = await freshWeb();
    await web.hydrate();
    expect(web.get(FIRST_KEY)).toEqual(draftAt(0));
    expect(local.getItem('s1:draft:message:abc')).toBeNull();
    expect(local.getItem(`s1:${FIRST_KEY}`)).not.toBeNull();
  });

  it('expiry rules', async () => {
    vi.setSystemTime(NOW);
    fs.files.set(
      FILE_NAME,
      JSON.stringify({ [FIRST_KEY]: owned(draftAt(31)), [SECOND_KEY]: owned(draftAt(29)) }),
    );
    local.setItem(`s1:${FIRST_KEY}`, JSON.stringify(owned(draftAt(31))));
    local.setItem(`s1:${SECOND_KEY}`, JSON.stringify(owned(draftAt(29))));
    const native = await freshNative();
    await native.hydrate();
    expect(native.get(FIRST_KEY)).toBeNull();
    expect(native.get(SECOND_KEY)).toEqual(draftAt(29));
    await native.flush();
    expect(storedFile()).toEqual({});
    expect(storedFile(IOS_DRAFTS_FILE)).toEqual({ [SECOND_KEY]: owned(draftAt(29)) });
    const web = await freshWeb();
    await web.hydrate();
    expect(web.get(FIRST_KEY)).toBeNull();
    expect(local.getItem(`s1:${FIRST_KEY}`)).toBeNull();
    expect(web.get(SECOND_KEY)).toEqual(draftAt(29));
  });

  it('clearUserData removes drafts only', async () => {
    vi.setSystemTime(NOW);
    for (const storage of [await freshNative(), await freshWeb()]) {
      await storage.hydrate();
      storage.set('theme', 'dark');
      storage.set('draft:post', draftAt(0));
      storage.set(FIRST_KEY, draftAt(0));
      storage.set(SECOND_KEY, draftAt(1));
      storage.clearUserData();
      expect(storage.get('draft:post')).toBeNull();
      expect(storage.get(FIRST_KEY)).toBeNull();
      expect(storage.get(SECOND_KEY)).toBeNull();
      expect(storage.get('theme')).toBe('dark');
    }
    expect(local.getItem(`s1:${FIRST_KEY}`)).toBeNull();
    expect(local.getItem(`s1:${SECOND_KEY}`)).toBeNull();
    expect(local.getItem('s1:draft:post')).toBeNull();
    expect(local.getItem('s1:theme')).toBe('"dark"');
  });

  it('drafts are cut to their maximum', async () => {
    vi.setSystemTime(NOW);
    // Each thumbs-up is one code point of two UTF-16 units.
    const long = '\u{1F44D}'.repeat(3_000);
    for (const storage of [await freshNative(), await freshWeb()]) {
      await storage.hydrate();
      storage.set(FIRST_KEY, { text: long, savedAt: NOW.toISOString() });
      const kept = storage.get(FIRST_KEY)?.text ?? '';
      expect(Array.from(kept)).toHaveLength(MESSAGE_MAX);
      expect(kept).toBe('\u{1F44D}'.repeat(MESSAGE_MAX));
      storage.set(FIRST_KEY, { text: 'short \u{1F44D}', savedAt: NOW.toISOString() });
      expect(storage.get(FIRST_KEY)?.text).toBe('short \u{1F44D}');
    }
  });

  it('the fake keeps no message text and applies the key rules', async () => {
    const { storage: fake, storageFake } =
      await vi.importActual<typeof StorageFakeModule>('@/test/platform/storage');
    storageFake.reset();
    const text = 'fixture private message words';
    fake.set(FIRST_KEY, { text, savedAt: NOW.toISOString() });
    expect(storageFake.calls).toEqual([{ op: 'set', key: FIRST_KEY }]);
    expect(JSON.stringify(storageFake.calls)).not.toContain(text);
    fake.set(FIRST_KEY, { text: 'd'.repeat(3_000), savedAt: NOW.toISOString() });
    expect(fake.get(FIRST_KEY)?.text).toHaveLength(MESSAGE_MAX);
    fake.clearUserData();
    expect(fake.get(FIRST_KEY)).toBeNull();
    storageFake.reset();
  });
});

describe('nudge dismissals and the announcement bar', () => {
  const DISMISSAL = 'nudge:dismissed:after_run' as const;

  function instantAgo(ms: number): string {
    return new Date(NOW.getTime() - ms).toISOString();
  }

  it('expiry rules', async () => {
    vi.setSystemTime(NOW);
    const stale = {
      [DISMISSAL]: instantAgo(31 * DAY_MS),
      'appBar.closedAt': instantAgo(15 * DAY_MS),
    };
    fs.files.set(FILE_NAME, JSON.stringify(stale));
    for (const [key, value] of Object.entries(stale)) {
      local.setItem(`s1:${key}`, JSON.stringify(value));
    }
    const native = await freshNative();
    await native.hydrate();
    expect(native.get(DISMISSAL)).toBeNull();
    expect(native.get('appBar.closedAt')).toBeNull();
    await native.flush();
    expect(storedFile()).toEqual({});
    const web = await freshWeb();
    await web.hydrate();
    expect(web.get(DISMISSAL)).toBeNull();
    expect(web.get('appBar.closedAt')).toBeNull();
    expect(local.getItem(`s1:${DISMISSAL}`)).toBeNull();
    expect(local.getItem('s1:appBar.closedAt')).toBeNull();

    // Exactly 30 and 14 days old: still in force.
    const fresh = {
      [DISMISSAL]: instantAgo(30 * DAY_MS),
      'appBar.closedAt': instantAgo(14 * DAY_MS),
    };
    fs.files.set(FILE_NAME, JSON.stringify(fresh));
    for (const [key, value] of Object.entries(fresh)) {
      local.setItem(`s1:${key}`, JSON.stringify(value));
    }
    const nativeAgain = await freshNative();
    await nativeAgain.hydrate();
    expect(nativeAgain.get(DISMISSAL)).toBe(fresh[DISMISSAL]);
    expect(nativeAgain.get('appBar.closedAt')).toBe(fresh['appBar.closedAt']);
    const webAgain = await freshWeb();
    await webAgain.hydrate();
    expect(webAgain.get(DISMISSAL)).toBe(fresh[DISMISSAL]);
    expect(webAgain.get('appBar.closedAt')).toBe(fresh['appBar.closedAt']);

    // One millisecond more and both are gone.
    vi.setSystemTime(new Date(NOW.getTime() + 1));
    expect(nativeAgain.get(DISMISSAL)).toBeNull();
    expect(nativeAgain.get('appBar.closedAt')).toBeNull();
    expect(webAgain.get(DISMISSAL)).toBeNull();
    expect(webAgain.get('appBar.closedAt')).toBeNull();
  });

  it('a dismissal for an id that is not a nudge is dropped', async () => {
    vi.setSystemTime(NOW);
    local.setItem('s1:nudge:dismissed:get_app_bar', JSON.stringify(NOW.toISOString()));
    fs.files.set(
      FILE_NAME,
      JSON.stringify({
        'nudge:dismissed:get_app_bar': NOW.toISOString(),
        [DISMISSAL]: 'yesterday',
      }),
    );
    const web = await freshWeb();
    await web.hydrate();
    expect(local.getItem('s1:nudge:dismissed:get_app_bar')).toBeNull();
    const native = await freshNative();
    await native.hydrate();
    expect(native.get(DISMISSAL)).toBeNull();
    await native.flush();
    expect(storedFile()).toEqual({});
  });

  it('the bar key expires while the session runs', async () => {
    vi.setSystemTime(NOW);
    for (const storage of [await freshNative(), await freshWeb()]) {
      vi.setSystemTime(NOW);
      await storage.hydrate();
      storage.set('appBar.closedAt', NOW.toISOString());
      storage.set(DISMISSAL, NOW.toISOString());
      vi.setSystemTime(new Date(NOW.getTime() + 14 * DAY_MS));
      expect(storage.get('appBar.closedAt')).toBe(NOW.toISOString());
      vi.setSystemTime(new Date(NOW.getTime() + 14 * DAY_MS + 1));
      expect(storage.get('appBar.closedAt')).toBeNull();
      expect(storage.get(DISMISSAL)).toBe(NOW.toISOString());
      vi.setSystemTime(new Date(NOW.getTime() + 30 * DAY_MS + 1));
      expect(storage.get(DISMISSAL)).toBeNull();
    }
  });

  it('clearUserData removes drafts only', async () => {
    vi.setSystemTime(NOW);
    const draft = { text: 'fixture caption', savedAt: NOW.toISOString() };
    for (const storage of [await freshNative(), await freshWeb()]) {
      await storage.hydrate();
      storage.set('draft:post', draft);
      storage.set(DISMISSAL, NOW.toISOString());
      storage.set('appBar.closedAt', NOW.toISOString());
      storage.clearUserData();
      expect(storage.get('draft:post')).toBeNull();
      expect(storage.get(DISMISSAL)).toBe(NOW.toISOString());
      expect(storage.get('appBar.closedAt')).toBe(NOW.toISOString());
    }
    expect(local.getItem(`s1:${DISMISSAL}`)).toBe(JSON.stringify(NOW.toISOString()));
    expect(local.getItem('s1:appBar.closedAt')).toBe(JSON.stringify(NOW.toISOString()));
  });

  it('the fake applies the expiry rules', async () => {
    vi.setSystemTime(NOW);
    const { storage: fake, storageFake } =
      await vi.importActual<typeof StorageFakeModule>('@/test/platform/storage');
    storageFake.reset();
    fake.set('appBar.closedAt', NOW.toISOString());
    fake.set(DISMISSAL, NOW.toISOString());
    vi.setSystemTime(new Date(NOW.getTime() + 14 * DAY_MS + 1));
    expect(fake.get('appBar.closedAt')).toBeNull();
    expect(fake.get(DISMISSAL)).toBe(NOW.toISOString());
    fake.clearUserData();
    expect(fake.get(DISMISSAL)).toBe(NOW.toISOString());
    storageFake.reset();
  });
});

describe('what a person wrote is theirs', () => {
  const MESSAGE_KEY = 'draft:message:01890000-0000-7000-8000-000000004204';
  const UNREAD_KEY = 'draft:message:01890000-0000-7000-8000-000000004205';
  const draft = { text: 'fixture private words', savedAt: NOW.toISOString() };

  beforeEach(() => {
    vi.setSystemTime(NOW);
  });

  /** Every value of the browser store in one text, to look for what must not be there. */
  function everythingStored(): string {
    return JSON.stringify([...local.map, ...session.map]);
  }

  it('is not given to the next person, and comes back to its own after a restart', async () => {
    for (const fresh of [freshNative, freshWeb]) {
      person = OWNER;
      const first = await fresh();
      await first.hydrate();
      first.set('draft:post', draft);
      first.set(MESSAGE_KEY, draft);
      first.set('emoji.recent', ['\u{1F389}']);
      await first.flush();

      const second = await fresh();
      await second.hydrate();
      person = null; // Me has not come yet
      expect(second.get('draft:post')).toBeNull();
      person = OTHER;
      expect(second.get('draft:post')).toBeNull();
      expect(second.get(MESSAGE_KEY)).toBeNull();
      expect(second.get('emoji.recent')).toBeNull();
      person = OWNER;
      expect(second.get('draft:post')).toEqual(draft);
      expect(second.get(MESSAGE_KEY)).toEqual(draft);
      expect(second.get('emoji.recent')).toEqual(['\u{1F389}']);
    }
  });

  it('a draft of an earlier version names nobody and goes at the start', async () => {
    fs.files.set(FILE_NAME, JSON.stringify({ theme: 'dark', 'draft:post': draft }));
    local.setItem('s1:draft:post', JSON.stringify(draft));
    local.setItem(`s1:${MESSAGE_KEY}`, JSON.stringify(draft));
    for (const storage of [await freshNative(), await freshWeb()]) {
      await storage.hydrate();
      expect(storage.get('draft:post')).toBeNull();
      await storage.flush();
    }
    expect(everythingStored()).not.toContain('fixture private words');
    expect(storedFile()).toEqual({ theme: 'dark' });
  });

  it('is refused while nobody is known to be here', async () => {
    person = null;
    for (const storage of [await freshNative(), await freshWeb()]) {
      await storage.hydrate();
      storage.set('draft:post', draft);
      person = OWNER;
      expect(storage.get('draft:post')).toBeNull();
      person = null;
      await storage.flush();
    }
    expect(everythingStored()).not.toContain('fixture private words');
  });

  it('dropOthersData removes what is not the property of who is here, and nothing else', async () => {
    for (const fresh of [freshNative, freshWeb]) {
      person = OTHER;
      const storage = await fresh();
      await storage.hydrate();
      storage.set('theme', 'dark');
      storage.set('draft:post', draft);
      person = OWNER;
      storage.set(MESSAGE_KEY, draft);
      storage.dropOthersData();
      expect(storage.get(MESSAGE_KEY)).toEqual(draft);
      expect(storage.get('theme')).toBe('dark');
      person = OTHER;
      expect(storage.get('draft:post')).toBeNull();
      person = null;
      storage.dropOthersData();
      person = OWNER;
      expect(storage.get(MESSAGE_KEY)).toBeNull();
    }
    expect(everythingStored()).not.toContain('fixture private words');
  });

  it('two tabs: logging out in one takes what the other wrote, and leaves the rest', async () => {
    local.setItem('elsewhere', 'kept');
    const first = await freshWeb();
    const second = await freshWeb();
    await first.hydrate();
    await second.hydrate();
    first.set('theme', 'dark');
    second.set('draft:post', draft);
    second.set(UNREAD_KEY, draft);

    first.clearUserData();
    first.announceSession(null);

    expect(everythingStored()).not.toContain('fixture private words');
    expect(local.getItem('elsewhere')).toBe('kept');
    expect(local.getItem('s1:theme')).toBe('"dark"');
    // The other tab may still hold a write that waited.
    expect(second.isSessionElsewhere()).toBe(true);
    second.set('draft:post', draft);
    expect(everythingStored()).not.toContain('fixture private words');
    const reloaded = await freshWeb();
    await reloaded.hydrate();
    expect(reloaded.get('draft:post')).toBeNull();
    expect(reloaded.isSessionElsewhere()).toBe(false);
  });

  it('a tab that slept through a change of person takes nothing of the new one', async () => {
    const asleep = await freshWeb();
    await asleep.hydrate();
    asleep.set('draft:post', draft);
    const awake = await freshWeb();
    await awake.hydrate();
    awake.clearUserData();
    awake.announceSession(null);
    person = OTHER;
    awake.announceSession(null);
    const theirs = { ...draft, text: 'fixture words of the next' };
    awake.set('draft:post', theirs);

    person = OWNER; // as the tab that slept still believes
    asleep.remove('draft:post');
    asleep.dropOthersData();
    asleep.clearUserData();

    person = OTHER;
    expect(local.getItem('s1:draft:post')).toBe(JSON.stringify(owned(theirs, OTHER)));
    const reloaded = await freshWeb();
    await reloaded.hydrate();
    expect(reloaded.get('draft:post')).toEqual(theirs);
  });

  it('a browser that refuses a write still lets go of what it holds', async () => {
    const storage = await freshWeb();
    await storage.hydrate();
    storage.set('draft:post', draft);
    local.throwOnSet = true;
    storage.set('theme', 'dark');
    storage.clearUserData();
    expect(everythingStored()).not.toContain('fixture private words');
  });

  it('a browser knows whose private chats go with its session, and forgets it with the session', async () => {
    const owner = '01890000-0000-7000-8000-0000000000f1';
    const at = '2026-11-16T12:00:00.000Z';
    const first = await freshWeb();
    await first.hydrate();
    first.announceSession(at);
    expect(first.privateChatsOf()).toBeNull();
    first.notePrivateChatsOf(owner);
    // A page that starts knows it before it knows who is here, and nobody takes it for a new session.
    const second = await freshWeb();
    await second.hydrate();
    expect(second.privateChatsOf()).toBe(owner);
    expect(second.lastSignIn()).toBe(at);
    expect(first.isSessionElsewhere()).toBe(false);
    first.announceSession(at, true);
    expect(first.privateChatsOf()).toBe(owner);
    first.announceSession(null);
    expect(first.privateChatsOf()).toBeNull();
    // A page left behind notes nothing in the session of the next.
    second.notePrivateChatsOf(owner);
    expect(first.privateChatsOf()).toBeNull();
  });

  it('a tab hears of the change once, at once or when it is shown again', async () => {
    const page = new EventTarget();
    vi.stubGlobal('window', page);
    vi.stubGlobal('document', new EventTarget());
    const first = await freshWeb();
    const second = await freshWeb();
    await first.hydrate();
    await second.hydrate();
    const heard = vi.fn();
    const own = vi.fn();
    second.onSessionChangedElsewhere(heard);
    first.onSessionChangedElsewhere(own);
    page.dispatchEvent(new Event('focus'));
    expect(heard).not.toHaveBeenCalled();
    first.announceSession(null);
    page.dispatchEvent(new Event('pageshow'));
    page.dispatchEvent(new Event('storage'));
    expect(heard).toHaveBeenCalledTimes(1);
    expect(own).not.toHaveBeenCalled();
  });

  it('a tab hears each time that another one has been in Chats, and nothing of it is kept', async () => {
    const page = new EventTarget();
    vi.stubGlobal('window', page);
    const first = await freshWeb();
    await first.hydrate();
    const before = globalThis.localStorage.length;
    const written = vi.spyOn(globalThis.localStorage, 'setItem');
    first.announceChatsSeen();
    const key = written.mock.calls[0]?.[0];
    expect(globalThis.localStorage.length).toBe(before);
    const heard = vi.fn();
    const stop = first.onChatsSeenElsewhere(heard);
    const say = (event: { key: string | undefined; newValue: string | null }): void => {
      page.dispatchEvent(Object.assign(new Event('storage'), event));
    };
    say({ key, newValue: 'x' });
    say({ key, newValue: null });
    say({ key: 's1:another', newValue: 'x' });
    say({ key, newValue: 'y' });
    expect(heard).toHaveBeenCalledTimes(2);
    stop();
    say({ key, newValue: 'z' });
    expect(heard).toHaveBeenCalledTimes(2);
  });
});
