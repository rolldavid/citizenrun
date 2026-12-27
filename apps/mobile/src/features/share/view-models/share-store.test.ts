import { afterEach, describe, expect, it } from 'vitest';

import type { ShareTarget } from './share-sheet.types';
import {
  closeShare,
  followWaiting,
  keepWords,
  keptWords,
  openShare,
  resetShareStore,
  shareWindow,
  takeWaiting,
  waitForAccount,
  WAITING_MS,
} from './share-store';

const OFFICE: ShareTarget = { type: 'office', key: 'one' };
const OTHER: ShareTarget = { type: 'office', key: 'two' };

afterEach(resetShareStore);

describe('the open window', () => {
  it('a second press while it is open changes nothing', () => {
    openShare(OFFICE);
    openShare(OTHER);
    expect(shareWindow().opening?.target).toBe(OFFICE);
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
    keepWords(OFFICE, '');
    expect(keptWords(OFFICE)).toBe('');
  });
});

describe('a visitor who goes to sign in', () => {
  it('finds the share again, once', () => {
    waitForAccount(OFFICE, 0);
    followWaiting(true);
    expect(takeWaiting(1000)).toBe(OFFICE);
    expect(takeWaiting(1000)).toBeNull();
  });

  it('has given it up on leaving sign-in without an account', () => {
    waitForAccount(OFFICE, 0);
    // The page it was made on is still in view as the way to sign-in opens.
    followWaiting(false);
    followWaiting(true);
    followWaiting(false);
    expect(takeWaiting(1000)).toBeNull();
  });

  it('does not find one that waited too long', () => {
    waitForAccount(OFFICE, 0);
    expect(takeWaiting(WAITING_MS + 1)).toBeNull();
  });
});
