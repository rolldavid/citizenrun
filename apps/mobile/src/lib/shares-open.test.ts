import { afterEach, describe, expect, it } from 'vitest';

import { endSession } from './session-generation';
import {
  hideShareWindow,
  openShare,
  setSharesOpen,
  sharesOpen,
  sharesOpenSaid,
  shareWindow,
  showSharesOpen,
} from './shares-open';

afterEach(() => {
  setSharesOpen(false);
  showSharesOpen(null);
  hideShareWindow({ forget: true });
});

describe('whether sharing is open', () => {
  it('is closed until the account says otherwise', () => {
    expect(sharesOpen()).toBe(false);
    setSharesOpen(true);
    expect(sharesOpen()).toBe(true);
    setSharesOpen(false);
    expect(sharesOpen()).toBe(false);
  });

  it('is closed, and not said yet, while a person waits for the answer', () => {
    setSharesOpen(null);
    expect([sharesOpen(), sharesOpenSaid()]).toEqual([false, false]);
    setSharesOpen(false);
    expect([sharesOpen(), sharesOpenSaid()]).toEqual([false, true]);
    setSharesOpen(true);
    expect([sharesOpen(), sharesOpenSaid()]).toEqual([true, true]);
  });

  it('a development screen draws it either way, whatever the account says', () => {
    showSharesOpen(true);
    setSharesOpen(false);
    expect(sharesOpen()).toBe(true);
    showSharesOpen(false);
    setSharesOpen(true);
    expect(sharesOpen()).toBe(false);
    showSharesOpen(null);
    expect(sharesOpen()).toBe(true);
  });
});

describe('the window and the session', () => {
  it('as a session ends, the window goes and nothing of what it stood on is left', () => {
    setSharesOpen(true);
    openShare({ type: 'office', key: 'one' });
    expect(shareWindow().open).toBe(true);
    endSession();
    expect(shareWindow()).toEqual({ opening: null, open: false });
  });
});
