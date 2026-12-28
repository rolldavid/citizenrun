import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { openShare, setShareWindowHere, shareWindow, showSharesOpen } from '@/lib/shares-open';
import { storage } from '@/platform/storage';

import type { ShareTarget } from './share-sheet.types';
import {
  closeShare,
  followWaiting,
  keepWords,
  keptWords,
  resetShareStore,
  takeWaiting,
  waitForAccount,
} from './share-store';

const OFFICE: ShareTarget = { type: 'office', key: 'one' };
const OTHER: ShareTarget = { type: 'office', key: 'two' };

beforeEach(() => {
  showSharesOpen(true);
});
afterEach(() => {
  setShareWindowHere(false);
  resetShareStore();
  showSharesOpen(null);
});

describe('while sharing is closed', () => {
  it('nothing opens, and the page is told so', () => {
    showSharesOpen(null);
    expect(openShare(OFFICE)).toBe(false);
    expect(shareWindow()).toMatchObject({ open: false });
    showSharesOpen(true);
    expect(openShare(OFFICE)).toBe(true);
    expect(shareWindow()).toMatchObject({ open: true });
  });
});

describe('the open window', () => {
  it('a second press while it is open changes nothing', () => {
    setShareWindowHere(true);
    openShare(OFFICE);
    openShare(OTHER);
    expect(shareWindow().opening?.target).toBe(OFFICE);
  });

  it('while its code is on the way the last press counts', () => {
    openShare(OFFICE);
    openShare(OTHER);
    expect(shareWindow()).toMatchObject({ open: true, opening: { target: OTHER } });
    setShareWindowHere(true);
    openShare(OFFICE);
    expect(shareWindow().opening?.target).toBe(OTHER);
  });

  it('each opening has a number of its own', () => {
    openShare(OFFICE);
    const first = shareWindow().opening?.seq ?? 0;
    closeShare();
    expect(shareWindow()).toMatchObject({ open: false, opening: { target: OFFICE } });
    openShare(OFFICE);
    expect(shareWindow().opening?.seq).toBe(first + 1);
  });
});

describe('the words', () => {
  it('are kept for the thing they were written about, and for no other', () => {
    keepWords(OFFICE, 'Worth a look.');
    expect(keptWords({ ...OFFICE })).toBe('Worth a look.');
    expect(keptWords(OTHER)).toBe('');
    keepWords(OTHER, 'Another thing.');
    expect(keptWords(OFFICE)).toBe('Worth a look.');
    keepWords(OFFICE, '');
    expect(keptWords(OFFICE)).toBe('');
  });
});

describe('a visitor who goes to sign in', () => {
  it('finds the share again, once', () => {
    waitForAccount(OFFICE);
    followWaiting(true);
    expect(takeWaiting()).toBe(OFFICE);
    expect(takeWaiting()).toBeNull();
  });

  it('has given it up on leaving sign-in without an account', () => {
    waitForAccount(OFFICE);
    // The page it was made on is still in view as the way to sign-in opens.
    followWaiting(false);
    followWaiting(true);
    followWaiting(false);
    expect(takeWaiting()).toBeNull();
  });

  it('does not find one that waited too long', () => {
    vi.useFakeTimers({ now: 0 });
    waitForAccount(OFFICE);
    vi.setSystemTime(3_600_001);
    expect(takeWaiting()).toBeNull();
    vi.useRealTimers();
  });

  it('finds it with its words after a reload, once, and the store holds nothing afterwards', async () => {
    keepWords(OFFICE, 'Worth a look.');
    waitForAccount({ ...OFFICE, path: '/office/fixture' });
    vi.resetModules();
    // The page loaded anew: nothing in memory, and what the visit's store holds.
    const held = storage.get('share.waiting');
    const fresh = await import('./share-store');
    const { storage: freshStorage } = await import('@/platform/storage');
    if (held === null) throw new Error('nothing was kept');
    freshStorage.set('share.waiting', held);
    expect(fresh.keptWords(OFFICE)).toBe('');
    fresh.followWaiting(true);
    expect(fresh.takeWaiting()).toEqual({ ...OFFICE, path: '/office/fixture' });
    expect(fresh.keptWords(OFFICE)).toBe('Worth a look.');
    expect(freshStorage.get('share.waiting')).toBeNull();
    expect(fresh.takeWaiting()).toBeNull();
  });
});
