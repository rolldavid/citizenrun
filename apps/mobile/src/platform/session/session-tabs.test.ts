import * as shared from '@citizenrun/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as StorageWebIndex from '@/platform/storage/index.web';
import type { AppStorage } from '@/platform/storage';
import type * as LinksFake from '@/test/platform/links';

import type * as WebIndex from './index.web';
import type { Session } from './types';

// The real web files of session and storage together: each call of openTab() is one tab, with fresh
// modules over the same browser store and a visit store of its own.

vi.mock('expo-constants', () => ({ default: { expoConfig: { version: '1.4.0', extra: {} } } }));
vi.mock('@citizenrun/shared', async (importOriginal) => {
  const actual = await importOriginal<typeof shared>();
  return { ...actual, configureApiClient: vi.fn(actual.configureApiClient) };
});

class FixtureArea {
  readonly map = new Map<string, string>();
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
    this.map.set(name, value);
  }
  removeItem(name: string): void {
    this.map.delete(name);
  }
}

const A = '01890000-0000-7000-8000-000000004001';
const B = '01890000-0000-7000-8000-000000004002';
const A_SIGNED_IN = '2027-03-10T12:00:00.000Z';
const B_SIGNED_IN = '2027-03-10T13:00:00.000Z';
const EXPIRES_AT = '2027-12-25T00:00:00.000Z';
const DRAFT = { text: 'fixture private words', savedAt: new Date().toISOString() };
const callbacks = { onUnauthorized: vi.fn(), onUpgradeRequired: vi.fn() };

type Tab = {
  session: Session;
  storage: AppStorage;
  api: shared.ApiClientConfig;
  /** Who the tab's Me names. */
  person: { id: string; signedInAt: string } | null;
  generation: () => number;
};

let local: FixtureArea;
let page: EventTarget & { location: { reload: () => void } };
const reload = vi.fn();

async function openTab(
  person: Tab['person'] = null,
  pageViewer: 'account' | 'visitor' | null = null,
): Promise<Tab> {
  vi.resetModules();
  // The copy of the fake that the session module reads.
  const { linksFake } = await vi.importMock<typeof LinksFake>('@/platform/links');
  linksFake.scriptPageViewer(pageViewer);
  vi.stubGlobal('sessionStorage', new FixtureArea());
  vi.doMock('@/platform/storage', () =>
    vi.importActual<typeof StorageWebIndex>('@/platform/storage/index.web'),
  );
  const generation = await import('@/lib/session-generation');
  const { storage } = await import('@/platform/storage');
  const { session } = await vi.importActual<typeof WebIndex>('./index.web');
  await storage.hydrate();
  vi.mocked(shared.configureApiClient).mockClear();
  session.configure(callbacks);
  const api = vi.mocked(shared.configureApiClient).mock.calls[0]?.[0];
  if (api === undefined) throw new Error('fixture: the client was not configured');
  const tab: Tab = { session, storage, api, person, generation: generation.sessionGeneration };
  generation.readSessionPersonWith(() => tab.person);
  return tab;
}

async function signIn(tab: Tab, person: { id: string; signedInAt: string }): Promise<void> {
  await tab.session.adopt({ token: null, expiresAt: EXPIRES_AT, person });
  tab.person = person;
}

beforeEach(() => {
  local = new FixtureArea();
  page = Object.assign(new EventTarget(), { location: { reload } });
  reload.mockClear();
  vi.stubGlobal('localStorage', local);
  vi.stubGlobal('window', page);
  vi.stubGlobal('document', new EventTarget());
});

afterEach(() => {
  vi.useRealTimers();
  vi.doUnmock('@/platform/storage');
  vi.unstubAllGlobals();
});

describe('the session of a browser over its tabs', () => {
  it('a logout the server has not confirmed restores nobody after a reload', async () => {
    const tab = await openTab({ id: A, signedInAt: A_SIGNED_IN });
    expect(await tab.session.hydrate()).toBe('unknown');
    await tab.session.endLocal('logout');

    const reloaded = await openTab();
    expect(await reloaded.session.hydrate()).toBe('absent');
    // Its cookie may still be there and speaks for nobody, except where the logout or a sign-in needs it.
    expect(reloaded.api.isCookieless?.('/v1/me')).toBe(true);
    expect(reloaded.api.isCookieless?.('/v1/auth/logout')).toBe(false);
    const [end, ...rest] = await reloaded.session.unconfirmedEnds();
    expect(rest).toEqual([]);
    expect(end?.signedInAt).toBe(A_SIGNED_IN);
    // Who it was stays in no store.
    expect(end?.personId).toBeNull();

    await end?.settle();
    expect(reloaded.api.isCookieless?.('/v1/me')).toBe(false);
    expect(await (await openTab()).session.hydrate()).toBe('unknown');
  });

  it('the server is asked who was here where private chats are left, whatever the page was written for', async () => {
    const tab = await openTab();
    tab.storage.set(`privateChats:of:${A}`, { until: null });
    expect(await (await openTab(null, 'visitor')).session.hydrate()).toBe('unknown');
    tab.storage.set(`privateChats:of:${A}`, { until: '2099-01-01T00:00:00.000Z' });
    expect(await (await openTab(null, 'visitor')).session.hydrate()).toBe('absent');
  });

  it('chats without a note and without their person run out, and only once it is known who is here', async () => {
    const names = [`private-chats/${A}`, `private-chats/${B}`];
    vi.stubGlobal('indexedDB', {
      databases: () => Promise.resolve(names.map((name) => ({ name }))),
      deleteDatabase: vi.fn(),
      open: vi.fn(() => ({})),
    });
    const started = async (viewer: 'account' | 'visitor') => {
      const tab = await openTab(null, viewer);
      await tab.session.hydrate();
      await new Promise((resolve) => setTimeout(resolve, 0));
      return tab.storage.privateChatsNotes();
    };
    // The page names an account, and the emptied store does not say which.
    expect(await started('account')).toEqual([]);
    const tab = await openTab();
    await signIn(tab, { id: A, signedInAt: A_SIGNED_IN });
    const ranOut = (person: string) => ({ person, until: expect.any(String) as string });
    expect(await started('account')).toEqual([ranOut(B)]);
    local.map.clear();
    expect(await started('visitor')).toEqual([ranOut(A), ranOut(B)]);
  });

  it('nobody is asked for where the page was written for a visitor and no sign-in is known', async () => {
    const tab = await openTab(null, 'visitor');
    expect(await tab.session.hydrate()).toBe('absent');

    // The browser may show that page again after a sign-in: then the server is asked.
    await signIn(tab, { id: A, signedInAt: A_SIGNED_IN });
    expect(await (await openTab(null, 'visitor')).session.hydrate()).toBe('unknown');
  });

  it('the server is asked where the page names an account or says nothing', async () => {
    for (const viewer of ['account', null] as const) {
      expect(await (await openTab(null, viewer)).session.hydrate()).toBe('unknown');
    }
  });

  it('a sign-in ends the tries for the session before it', async () => {
    const tab = await openTab({ id: A, signedInAt: A_SIGNED_IN });
    await tab.session.endLocal('logout');
    const [old] = await tab.session.unconfirmedEnds();
    expect(old?.personId).toBe(A);
    tab.person = null;
    await signIn(tab, { id: B, signedInAt: B_SIGNED_IN });
    expect(await tab.session.unconfirmedEnds()).toEqual([]);
    expect(tab.api.isCookieless?.('/v1/me')).toBe(false);

    // The answer to the old try comes last, after another logout: it settles only its own.
    await tab.session.endLocal('logout');
    await old?.settle();
    expect((await tab.session.unconfirmedEnds()).map((end) => end.signedInAt)).toEqual([
      B_SIGNED_IN,
    ]);
  });

  it('the other tab starts again when it hears of a logout, with nothing of the person', async () => {
    const first = await openTab({ id: A, signedInAt: A_SIGNED_IN });
    const second = await openTab({ id: A, signedInAt: A_SIGNED_IN });
    second.storage.set('draft:post', DRAFT);
    const before = second.generation();
    await first.session.endLocal('logout');
    page.dispatchEvent(new Event('storage'));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(second.generation()).toBe(before + 1);
    second.storage.set('draft:post', DRAFT);
    expect(JSON.stringify([...local.map])).not.toContain(DRAFT.text);
  });

  it('a tab that slept logs nobody else out', async () => {
    const asleep = await openTab({ id: A, signedInAt: A_SIGNED_IN });
    const awake = await openTab({ id: A, signedInAt: A_SIGNED_IN });
    await awake.session.endLocal('logout');
    awake.person = null;
    await signIn(awake, { id: B, signedInAt: B_SIGNED_IN });
    awake.storage.set('draft:post', DRAFT);
    const before = new Map(local.map);

    await asleep.session.endLocal('logout');
    expect(await asleep.session.unconfirmedEnds()).toEqual([]);
    expect(local.map).toEqual(before);
    expect(awake.storage.isSessionElsewhere()).toBe(false);
  });

  it('the same person signing in again disturbs no other tab', async () => {
    const tab = await openTab({ id: A, signedInAt: A_SIGNED_IN });
    await openTab({ id: A, signedInAt: A_SIGNED_IN });
    const before = tab.generation();
    await signIn(tab, { id: A, signedInAt: B_SIGNED_IN });
    expect(tab.generation()).toBe(before + 1);
    page.dispatchEvent(new Event('storage'));
    expect(reload).not.toHaveBeenCalled();
  });

  it('a logout in a tab that knows an older sign-in names the session the browser is in now', async () => {
    const first = await openTab({ id: A, signedInAt: A_SIGNED_IN });
    const second = await openTab({ id: A, signedInAt: A_SIGNED_IN });
    // The first tab proved again who is here: a new session of the same person, and a new cookie.
    await signIn(first, { id: A, signedInAt: B_SIGNED_IN });
    await second.session.endLocal('logout');
    const ends = await second.session.unconfirmedEnds();
    expect(ends.map((end) => end.signedInAt)).toEqual([B_SIGNED_IN]);
  });

  it('a press that waits for an account goes on in a tab where nobody was', async () => {
    const visitor = await openTab();
    const waiting = {
      action: { kind: 'discuss_office', officeId: A, slug: 'fixture' },
      from: 'page',
      savedAt: new Date().toISOString(),
    } as const;
    visitor.storage.set('action.pending', waiting);
    const other = await openTab();
    await signIn(other, { id: A, signedInAt: A_SIGNED_IN });
    page.dispatchEvent(new Event('focus'));
    expect(visitor.storage.get('action.pending')).toEqual(waiting);
  });

  describe('with private chats', () => {
    const nameOf = (person: string): string => `private-chats/${person}`;
    let databases: Set<string>;
    /** False: the tab ends before the browser has done what it was asked. */
    let isDone: boolean;
    const until = (tab: Tab, person: string): string | null | undefined =>
      tab.storage.privateChatsNotes().find((note) => note.person === person)?.until;
    const settled = () => new Promise((resolve) => setTimeout(resolve, 5));
    async function begin(person: { id: string; signedInAt: string }): Promise<Tab> {
      const tab = await openTab(person);
      const { noteOpen } = await import('@/lib/private-chats-note');
      noteOpen(person.id);
      databases.add(nameOf(person.id));
      return tab;
    }

    beforeEach(() => {
      databases = new Set();
      isDone = true;
      const ask = (work: () => void) => {
        const request = { onsuccess: null as (() => void) | null, onerror: null };
        if (isDone) {
          work();
          setTimeout(() => request.onsuccess?.(), 0);
        }
        return request;
      };
      // A tab that has ended holds no lock.
      vi.stubGlobal('navigator', {});
      vi.stubGlobal('indexedDB', {
        deleteDatabase: (name: string) => ask(() => databases.delete(name)),
        open: () =>
          Object.assign(
            ask(() => undefined),
            {
              result: { objectStoreNames: { contains: () => false }, close: vi.fn() },
            },
          ),
      });
    });

    it('a deletion that was cut short is finished at the next start', async () => {
      const tab = await begin({ id: A, signedInAt: A_SIGNED_IN });
      isDone = false;
      await tab.session.endLocal('account_deleted');
      expect(databases).toEqual(new Set([nameOf(A)]));

      isDone = true;
      const reloaded = await openTab();
      expect(until(reloaded, A)).toBeTypeOf('string');
      await reloaded.session.hydrate();
      await settled();
      expect(databases.size).toBe(0);
      expect(until(reloaded, A)).toBeUndefined();
    });

    it('one that an earlier version had begun is finished too: its note names that moment', async () => {
      const tab = await begin({ id: A, signedInAt: A_SIGNED_IN });
      databases.add(nameOf(B));
      tab.storage.set(`privateChats:of:${A}`, { until: '2026-12-30T18:00:00.000Z' });
      const reloaded = await openTab();
      await reloaded.session.hydrate();
      await settled();
      expect(databases).toEqual(new Set([nameOf(B)]));
      expect(until(reloaded, A)).toBeUndefined();
    });

    it('they go with the account also before it is known who is here', async () => {
      await begin({ id: A, signedInAt: A_SIGNED_IN });
      const starting = await openTab();
      await starting.session.endLocal('account_deleted');
      expect(databases.size).toBe(0);
    });

    it.each([
      ['a sign-out', 'logout'],
      ['a sign-out everywhere', 'logout_all'],
      ['a session that ran out', 'unauthorized'],
    ] as const)('%s leaves them for the same person, however long', async (_name, reason) => {
      const tab = await begin({ id: A, signedInAt: A_SIGNED_IN });
      await tab.session.endLocal(reason);
      const last = until(tab, A);
      expect(last).toBeTypeOf('string');

      const again = await openTab();
      await again.session.hydrate();
      again.api.onUnauthorized('unauthenticated');
      expect(until(again, A)).toBe(last);
      expect(databases).toEqual(new Set([nameOf(A)]));

      // The same person comes back: they stay again.
      await signIn(again, { id: A, signedInAt: B_SIGNED_IN });
      expect(until(again, A)).toBeNull();
    });

    it('one that went with a way to sign in leaves them, closed, and tells the other tabs', async () => {
      const other = await begin({ id: A, signedInAt: A_SIGNED_IN });
      await signIn(other, { id: A, signedInAt: A_SIGNED_IN });
      const tab = await openTab({ id: A, signedInAt: A_SIGNED_IN });
      tab.api.onUnauthorized('session_closed_way_removed');
      await settled();
      expect(databases).toEqual(new Set([nameOf(A)]));
      expect(until(tab, A)).toBeTypeOf('string');
      expect(tab.storage.signedInPerson()).toBeNull();
      // What is refused after that changes nothing, and the same person has them again.
      tab.api.onUnauthorized('unauthenticated');
      await signIn(tab, { id: A, signedInAt: B_SIGNED_IN });
      await settled();
      expect(databases).toEqual(new Set([nameOf(A)]));
      expect(until(tab, A)).toBeNull();
    });

    it.each(['another tab', 'this page after a reload'])(
      'a sign-out everywhere whose answer never came leaves them, whoever hears of it first: %s',
      async (who) => {
        const other = await begin({ id: A, signedInAt: A_SIGNED_IN });
        await signIn(other, { id: A, signedInAt: A_SIGNED_IN });
        const asking = await openTab({ id: A, signedInAt: A_SIGNED_IN });
        const { noteEndAsked, noteOpen, noteSettled } = await import('@/lib/private-chats-note');
        noteEndAsked(A);
        // No answer came: they go on here, and what the tabs write meanwhile forgets nothing of it.
        noteOpen(A);
        noteSettled(A);
        const hears = who === 'another tab' ? other : await openTab();
        await hears.session.hydrate();
        hears.api.onUnauthorized('session_closed');
        await settled();
        expect(databases).toEqual(new Set([nameOf(A)]));
        expect(until(asking, A)).toBeTypeOf('string');
      },
    );

    it('one that the server refused, or that was before the last sign-in, protects nothing', async () => {
      for (const then of ['refused', 'signed in'] as const) {
        const tab = await begin({ id: A, signedInAt: A_SIGNED_IN });
        await signIn(tab, { id: A, signedInAt: A_SIGNED_IN });
        const { noteEndAsked, noteEndRefused } = await import('@/lib/private-chats-note');
        noteEndAsked(A);
        if (then === 'refused') noteEndRefused(A);
        else await signIn(tab, { id: A, signedInAt: B_SIGNED_IN });
        tab.api.onUnauthorized('session_closed');
        await settled();
        expect(databases.size, then).toBe(0);
      }
    });

    describe('that do not open without the server', () => {
      let answers: boolean;
      beforeEach(() => {
        answers = true;
        Object.assign(indexedDB, {
          databases: () =>
            answers
              ? Promise.resolve([
                  { name: nameOf(A), version: 3 },
                  { name: nameOf(B), version: 2 },
                ])
              : new Promise(() => undefined),
        });
      });

      it.each(['session_closed', 'session_closed_way_removed'] as const)(
        'stay closed after a session that was closed elsewhere (%s), and open for the same person',
        async (code) => {
          const tab = await begin({ id: A, signedInAt: A_SIGNED_IN });
          await signIn(tab, { id: A, signedInAt: A_SIGNED_IN });
          tab.api.onUnauthorized(code);
          await settled();
          expect(databases).toEqual(new Set([nameOf(A)]));
          expect(until(tab, A)).toBe('9999-12-31T00:00:00.000Z');
          await signIn(tab, { id: A, signedInAt: B_SIGNED_IN });
          expect(until(tab, A)).toBeNull();
        },
      );

      it('stay as well where the page went before the browser had said how they are kept', async () => {
        const tab = await begin({ id: A, signedInAt: A_SIGNED_IN });
        await signIn(tab, { id: A, signedInAt: A_SIGNED_IN });
        answers = false;
        tab.api.onUnauthorized('session_closed');
        await settled();
        answers = true;
        const reloaded = await openTab();
        await reloaded.session.hydrate();
        await settled();
        expect(databases).toEqual(new Set([nameOf(A)]));
        expect(until(reloaded, A)).toBe('9999-12-31T00:00:00.000Z');
      });

      it('go all the same with the account, and where their person has taken them off', async () => {
        for (const how of ['account', 'person'] as const) {
          const tab = await begin({ id: A, signedInAt: A_SIGNED_IN });
          await signIn(tab, { id: A, signedInAt: A_SIGNED_IN });
          const { noteRemoving } = await import('@/lib/private-chats-note');
          if (how === 'account') await tab.session.endLocal('account_deleted');
          else {
            noteRemoving(A, true);
            tab.api.onUnauthorized('session_closed');
          }
          await settled();
          expect(databases.size, how).toBe(0);
        }
      });

      it('and those of the layout before go', async () => {
        const tab = await begin({ id: B, signedInAt: B_SIGNED_IN });
        await signIn(tab, { id: B, signedInAt: B_SIGNED_IN });
        tab.api.onUnauthorized('session_closed');
        await settled();
        expect(databases.size).toBe(0);
        expect(until(tab, B)).toBeUndefined();
      });
    });

    it('which list of devices it was outlasts a session closed elsewhere alone, and for its person alone', async () => {
      const ends = {
        closed: (tab: Tab) => {
          tab.api.onUnauthorized('session_closed');
          return Promise.resolve();
        },
        'logged out': (tab: Tab) => tab.session.endLocal('logout'),
        'logged out everywhere': (tab: Tab) => tab.session.endLocal('logout_all'),
        'account gone': (tab: Tab) => tab.session.endLocal('account_deleted'),
        'chats removed': (tab: Tab) => {
          tab.session.removePrivateChats();
          return Promise.resolve();
        },
      };
      for (const [how, end] of Object.entries(ends)) {
        const tab = await begin({ id: A, signedInAt: A_SIGNED_IN });
        await signIn(tab, { id: A, signedInAt: A_SIGNED_IN });
        const { noteOwnList } = await import('@/lib/own-list-note');
        await noteOwnList({ account: A, starts: 'a-list' });
        await end(tab);
        await settled();
        const held = () => tab.storage.get('privateChats.ownList');
        expect(held() !== null, how).toBe(how === 'closed');
        if (how !== 'closed') continue;
        await signIn(tab, { id: A, signedInAt: B_SIGNED_IN });
        await settled();
        expect(held()).not.toBeNull();
        await signIn(tab, { id: B, signedInAt: B_SIGNED_IN });
        await settled();
        expect(held()).toBeNull();
      }
    });

    it('a day that an earlier version wrote takes nothing away once it has come', async () => {
      const tab = await begin({ id: A, signedInAt: A_SIGNED_IN });
      tab.storage.set(`privateChats:of:${A}`, { until: '2027-01-29T03:51:00.000Z' });
      vi.setSystemTime('2027-06-01T00:00:00.000Z');
      const later = await openTab();
      await later.session.hydrate();
      await settled();
      expect(databases).toEqual(new Set([nameOf(A)]));
      await signIn(later, { id: A, signedInAt: B_SIGNED_IN });
      expect(until(later, A)).toBeNull();
    });

    it('two people take turns in one browser, and each keeps their own', async () => {
      const tab = await begin({ id: A, signedInAt: A_SIGNED_IN });
      await tab.session.endLocal('logout');
      await signIn(tab, { id: B, signedInAt: B_SIGNED_IN });
      const { hasRunOut, noteOpen } = await import('@/lib/private-chats-note');
      noteOpen(B);
      databases.add(nameOf(B));
      expect(hasRunOut(A)).toBe(true);
      await tab.session.endLocal('logout');
      await signIn(tab, { id: A, signedInAt: '2027-03-10T14:00:00.000Z' });
      expect(until(tab, A)).toBeNull();
      expect(hasRunOut(B)).toBe(true);
      expect(databases).toEqual(new Set([nameOf(A), nameOf(B)]));
    });

    it('whoever takes them away here loses them in every tab, and stays signed in', async () => {
      const tab = await begin({ id: A, signedInAt: A_SIGNED_IN });
      await openTab({ id: A, signedInAt: A_SIGNED_IN });
      await signIn(tab, { id: A, signedInAt: A_SIGNED_IN });
      databases.add(nameOf(A)).add(nameOf(B));
      Object.assign(indexedDB, {
        databases: () => Promise.resolve([...databases].map((name) => ({ name }))),
      });
      reload.mockClear();
      expect(await tab.session.hasPrivateChats(A)).toBe(true);
      tab.session.removePrivateChats();
      await settled();
      expect(await tab.session.hasPrivateChats(A)).toBe(false);
      expect(await tab.session.hasPrivateChats(B)).toBe(true);
      expect(databases).toEqual(new Set([nameOf(B)]));
      expect(until(tab, A)).toBeUndefined();
      expect(tab.storage.signedInPerson()).toBe(A);
      page.dispatchEvent(new Event('storage'));
      expect(reload).toHaveBeenCalled();
    });

    it('a removal the server has not taken is carried out here as its person logs out', async () => {
      const tab = await begin({ id: A, signedInAt: A_SIGNED_IN });
      databases.add(nameOf(A)).add(nameOf(B));
      const { isRemoving, noteOpen, noteRemoving, noteSettled } =
        await import('@/lib/private-chats-note');
      noteOpen(A);
      noteRemoving(A, true);
      noteSettled(A);
      expect(isRemoving(A)).toBe(true);
      await tab.session.endLocal('logout');
      await settled();
      expect(databases).toEqual(new Set([nameOf(B)]));
      expect(until(tab, A)).toBeUndefined();
    });

    it('somebody else who signs in lets those of the person before run out', async () => {
      const tab = await begin({ id: A, signedInAt: A_SIGNED_IN });
      await signIn(tab, { id: B, signedInAt: B_SIGNED_IN });
      expect(until(tab, A)).toBeTypeOf('string');
      expect(databases).toEqual(new Set([nameOf(A)]));
    });

    /** What the app does with each Me, in the tab that was opened last. */
    async function hears(id: string, isOpen = false): Promise<string> {
      const { followPrivateStanding, privateStandingOf } = await import('@/lib/protected-chats');
      const { fixtureMe } = await import('@/lib/view-models/__fixtures__/common');
      const said = fixtureMe();
      const protectedChats = { enabled: isOpen, message: null };
      const me = { ...said, id, flags: { ...said.flags, protectedChats } };
      const standing = privateStandingOf(me);
      followPrivateStanding(me);
      return standing;
    }

    it('a wrong name at a page start opens, erases and notes nothing, and the right one goes on', async () => {
      await signIn(await openTab(), { id: A, signedInAt: A_SIGNED_IN });
      const reloaded = await openTab();
      await reloaded.session.hydrate();
      expect(await hears(B, true)).toBe('paused');
      expect(reloaded.storage.privateChatsNotes()).toEqual([]);
      const next = await openTab();
      await next.session.hydrate();
      expect(await hears(A, true)).toBe('open');
      expect(until(next, A)).toBeNull();
    });

    it('those of a session that ran out open for a sign-in alone, whoever the server names', async () => {
      const tab = await begin({ id: B, signedInAt: A_SIGNED_IN });
      await tab.session.endLocal('unauthorized');
      const last = until(tab, B);
      expect(last).toBeTypeOf('string');

      // Somebody else is here, without private chats of their own.
      await signIn(await openTab(), { id: A, signedInAt: B_SIGNED_IN });
      const reloaded = await openTab();
      await reloaded.session.hydrate();
      expect(await hears(B, true)).toBe('paused');
      expect(until(reloaded, B)).toBe(last);

      // Nobody is known to be here: an earlier version of the app kept no name.
      local.map.delete('s1:session.epoch');
      const unknown = await openTab();
      await unknown.session.hydrate();
      expect(await hears(B, true)).toBe('paused');
      expect(until(unknown, B)).toBe(last);

      await signIn(unknown, { id: B, signedInAt: B_SIGNED_IN });
      expect(await hears(B, true)).toBe('open');
      expect(until(unknown, B)).toBeNull();
    });

    it.each(['an account that is deleted', 'a session closed elsewhere'])(
      '%s takes away those of who signed in, and nobody else is touched by a wrong name',
      async (how) => {
        const before = await begin({ id: B, signedInAt: A_SIGNED_IN });
        await before.session.endLocal('unauthorized');
        const last = until(before, B);
        const tab = await openTab();
        await signIn(tab, { id: A, signedInAt: B_SIGNED_IN });
        databases.add(nameOf(A));
        tab.person = { id: B, signedInAt: B_SIGNED_IN };
        if (how !== 'a session closed elsewhere') await tab.session.endLocal('account_deleted');
        else tab.api.onUnauthorized('session_closed');
        await settled();
        expect(databases).toEqual(new Set([nameOf(B)]));
        expect(until(tab, B)).toBe(last);
        expect(tab.storage.signedInPerson()).toBeNull();
      },
    );

    it('a full browser store shuts nobody out: what it cannot change it lets go', async () => {
      const tab = await begin({ id: A, signedInAt: A_SIGNED_IN });
      await signIn(tab, { id: A, signedInAt: A_SIGNED_IN });
      const isFull = vi.spyOn(local, 'setItem').mockImplementation(() => {
        throw new Error('fixture: full');
      });
      await signIn(tab, { id: B, signedInAt: B_SIGNED_IN });
      expect(tab.storage.privateChatsNotes()).toEqual([]);
      expect(await hears(B, true)).toBe('open');
      isFull.mockRestore();
      const reloaded = await openTab();
      await reloaded.session.hydrate();
      expect(await hears(B, true)).toBe('open');
    });

    it('they go with the account also where the server names somebody else', async () => {
      const tab = await begin({ id: A, signedInAt: A_SIGNED_IN });
      tab.person = { id: B, signedInAt: B_SIGNED_IN };
      await tab.session.endLocal('account_deleted');
      await settled();
      expect(databases.size).toBe(0);
      expect(tab.storage.privateChatsNotes()).toEqual([]);
    });
  });
});
