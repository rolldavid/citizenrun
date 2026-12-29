import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { resetSignUpRequest, signUpRequest } from '@/lib/sign-up-request';
import { createStorageCore } from '@/platform/storage/core';
import { PENDING_ACTION_MAX_AGE_MS, ruleFor } from '@/platform/storage/keys';
import { storage } from '@/platform/storage';
import { resetRouterMock, routerCalls } from '@/test/router-mock';

import {
  askForAccount,
  followVisitorPath,
  resetPendingAction,
  returnPathOf,
  takeCommentFocus,
  requestCommentFocus,
  takePendingAction,
} from './pending-action';
import type { AccountAction, PendingAction } from './pending-action';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));

const ID = '01890000-0000-7000-8000-000000000001';
const RUN: PendingAction = { kind: 'run', officeId: ID, slug: 'wren-county-clerk' };
const NOW = new Date('2027-03-10T12:00:00.000Z');

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  markNavigationReady();
});

afterEach(() => {
  vi.useRealTimers();
  storage.clearUserData();
  resetPendingAction();
  resetSessionPresence();
  resetNavigationState();
  resetRouterMock();
});

describe('askForAccount', () => {
  it('keeps the press and opens sign-in with the page to return to', () => {
    askForAccount(RUN);
    expect(routerCalls).toEqual([
      { op: 'push', path: '/sign-in?next=%2Foffice%2Fwren-county-clerk' },
    ]);
    expect(takePendingAction()).toEqual({
      action: RUN,
      from: 'page',
      savedAt: NOW.toISOString(),
    });
  });

  it('with a subject it asks in place, and keeps and opens nothing', () => {
    for (const subject of [
      { kind: 'person', title: 'Test Bell', detail: null, image: null } as const,
      null,
    ]) {
      askForAccount(RUN, { from: 'explore', subject });
      expect(signUpRequest()).toEqual({ action: RUN, back: { from: 'explore' }, subject });
    }
    expect(routerCalls).toEqual([]);
    expect(takePendingAction()).toBeNull();
    resetSignUpRequest();
  });

  it('from a district of Explore it returns to that district, and the device keeps no path', () => {
    const district = '/sign-in?next=%2Fexplore%3Fview%3Dmap%26office%3Dwren-county-board';
    askForAccount(RUN, { from: 'explore', office: 'wren-county-board' });
    expect(routerCalls).toEqual([{ op: 'push', path: district }]);
    expect(takePendingAction()).toEqual({
      action: RUN,
      from: 'explore',
      savedAt: NOW.toISOString(),
    });
    // A comment and a post open their own page from there too.
    askForAccount(
      { kind: 'comment', postId: ID },
      { from: 'explore', office: 'wren-county-board' },
    );
    expect(routerCalls.at(-1)).toEqual({ op: 'push', path: `/sign-in?next=%2Fp%2F${ID}` });
    askForAccount(RUN, { from: 'explore' });
    expect(routerCalls.at(-1)).toEqual({ op: 'push', path: '/sign-in?next=%2Fexplore' });
  });

  it('is taken once', () => {
    askForAccount(RUN);
    expect(takePendingAction()).not.toBeNull();
    expect(takePendingAction()).toBeNull();
  });

  it('a later press replaces an earlier one, and a post leaves nothing to finish', () => {
    askForAccount(RUN);
    askForAccount({ kind: 'like_post', postId: ID });
    expect(takePendingAction()?.action).toEqual({ kind: 'like_post', postId: ID });
    askForAccount(RUN);
    askForAccount({ kind: 'post' });
    expect(takePendingAction()).toBeNull();
    expect(routerCalls.at(-1)).toEqual({ op: 'push', path: '/sign-in?next=%2Fcreate' });
  });

  it('is forgotten after an hour', () => {
    askForAccount(RUN);
    vi.setSystemTime(NOW.getTime() + PENDING_ACTION_MAX_AGE_MS + 1);
    expect(takePendingAction()).toBeNull();
  });
});

describe('returnPathOf', () => {
  const cases: [AccountAction, string, string][] = [
    [RUN, '/office/wren-county-clerk', '/explore'],
    [{ kind: 'follow_person', personId: ID, slug: 'dana-example' }, '/c/dana-example', '/explore'],
    [{ kind: 'discuss_office', officeId: ID, slug: 'one' }, '/office/one', '/explore'],
    [{ kind: 'discuss_person', personId: ID, slug: 'one' }, '/c/one', '/explore'],
    [{ kind: 'follow_user', userId: ID, handle: 'test_bell' }, '/u/test_bell', '/explore'],
    [{ kind: 'message', userId: ID, handle: 'test_bell' }, '/u/test_bell', '/u/test_bell'],
    [{ kind: 'help', userId: ID, handle: 'test_bell' }, '/u/test_bell', '/explore'],
    [{ kind: 'like_post', postId: ID }, `/p/${ID}`, '/explore'],
    [{ kind: 'comment', postId: ID }, `/p/${ID}`, `/p/${ID}`],
    [{ kind: 'post' }, '/create', '/create'],
  ];
  it.each(cases)('%o', (action, page, explore) => {
    expect(returnPathOf(action, 'page')).toBe(page);
    expect(returnPathOf(action, 'explore')).toBe(explore);
  });
});

describe('what the device keeps', () => {
  const rule = ruleFor('action.pending');
  const record = { action: RUN, from: 'page', savedAt: NOW.toISOString() };

  it('is for this visit, and leaves with every other thing of the person', () => {
    expect(rule?.scope).toBe('visit');
    expect(rule?.userData).toBe(true);
  });

  it('is the kind and the public ids alone', () => {
    const core = createStorageCore();
    const extra = {
      ...record,
      note: 'a text',
      action: { ...RUN, body: 'a text', path: '//x.test' },
    };
    expect(rule?.normalize(extra)).toEqual(record);
    expect(core.load('visit', [['action.pending', record]], NOW)).toEqual([]);
    const help = { ...record, action: { kind: 'help', userId: ID, handle: 'test_bell' } };
    const next = createStorageCore();
    expect(next.load('visit', [['action.pending', help]], NOW)).toEqual([]);
    expect(next.get('action.pending', NOW)).toEqual(help);
  });

  it('keeps a press on Discuss by its public id and slug, and no name', () => {
    for (const action of [
      { kind: 'discuss_office', officeId: ID, slug: 'one' },
      { kind: 'discuss_person', personId: ID, slug: 'one' },
    ]) {
      const kept = { ...record, action };
      expect(rule?.isValid(kept)).toBe(true);
      expect(rule?.normalize({ ...kept, action: { ...action, name: 'A name' } })).toEqual(kept);
    }
  });

  it('may name by id who it is done for, and nothing else about them', () => {
    const noted = { ...record, person: ID };
    expect(rule?.isValid(noted)).toBe(true);
    expect(rule?.normalize(noted)).toEqual(noted);
    for (const person of ['dana@example.test', '', null, 7]) {
      expect(rule?.isValid({ ...record, person }), String(person)).toBe(false);
    }
  });

  it('refuses a value that is not one, so none can name another page', () => {
    const wrong: unknown[] = [
      null,
      'run',
      {},
      { ...record, from: '/office/x' },
      { ...record, savedAt: 'now' },
      { ...record, action: { kind: 'delete_account' } },
      { ...record, action: { ...RUN, officeId: '../me' } },
      { ...record, action: { ...RUN, slug: '/evil.test' } },
      { ...record, action: { ...RUN, slug: '..' } },
      { ...record, action: { kind: 'follow_user', userId: ID, handle: 'a/b/c' } },
      { ...record, action: { kind: 'discuss_office', personId: ID, slug: 'one' } },
      { ...record, action: { kind: 'discuss_person', personId: ID, slug: '../one' } },
      { ...record, action: { kind: 'like_post', postId: `${ID}?x=1` } },
    ];
    for (const value of wrong) {
      expect(rule?.isValid(value), JSON.stringify(value)).toBe(false);
    }
  });

  it('a press saved after now is expired', () => {
    expect(rule?.isExpired(record, new Date(NOW.getTime() - 1))).toBe(true);
    expect(rule?.isExpired(record, NOW)).toBe(false);
  });
});

describe('followVisitorPath', () => {
  it('leaving sign-in without an account forgets the press', () => {
    setSessionPresence('absent');
    askForAccount(RUN);
    followVisitorPath('/sign-in', 'auth');
    followVisitorPath('/welcome', 'auth');
    followVisitorPath('/office/wren-county-clerk', 'public');
    expect(takePendingAction()).toBeNull();
  });

  it('reading the terms from sign-in keeps it', () => {
    setSessionPresence('absent');
    askForAccount(RUN);
    followVisitorPath('/sign-in', 'auth');
    followVisitorPath('/terms', 'public');
    followVisitorPath('/sign-in', 'auth');
    expect(takePendingAction()).not.toBeNull();
  });

  it('leaving sign-in with an account keeps it for the runner', () => {
    askForAccount(RUN);
    followVisitorPath('/sign-in', 'auth');
    setSessionPresence('present');
    followVisitorPath('/onboarding/photo', 'onboarding');
    followVisitorPath('/office/wren-county-clerk', 'public');
    expect(takePendingAction()).not.toBeNull();
  });
});

it('the composer takes the focus once, on its own post', () => {
  requestCommentFocus(ID);
  expect(takeCommentFocus('another')).toBe(false);
  expect(takeCommentFocus(ID)).toBe(true);
  expect(takeCommentFocus(ID)).toBe(false);
});
