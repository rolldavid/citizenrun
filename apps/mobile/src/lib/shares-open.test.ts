import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { endSession } from './session-generation';
import {
  dropAskedShare,
  hideShareWindow,
  openShare,
  setSharesOpen,
  sharesOpen,
  sharesOpenSaid,
  untilSharesSaid,
  shareWindow,
  showSharesOpen,
} from './shares-open';

beforeEach(() => {
  setSharesOpen(false);
});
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

describe('a press before it is known who is here', () => {
  const target = { type: 'office', key: 'one' } as const;

  it('opens the window once an account says it is here', () => {
    setSharesOpen(null);
    const otherwise = vi.fn();
    expect(openShare(target, otherwise)).toBe(true);
    expect(shareWindow().open).toBe(false);
    setSharesOpen(true);
    expect(shareWindow()).toMatchObject({ open: true, opening: { target } });
    expect(otherwise).not.toHaveBeenCalled();
  });

  it("goes a visitor's way once nobody is here, and once only", () => {
    setSharesOpen(null);
    const otherwise = vi.fn();
    openShare(target, otherwise);
    setSharesOpen(false);
    setSharesOpen(null);
    setSharesOpen(true);
    expect(otherwise).toHaveBeenCalledTimes(1);
    expect(shareWindow().open).toBe(false);
  });

  it('is gone with its page and with the session', () => {
    for (const leave of [dropAskedShare, endSession]) {
      setSharesOpen(null);
      const otherwise = vi.fn();
      openShare(target, otherwise);
      leave();
      setSharesOpen(true);
      expect(shareWindow().open).toBe(false);
      expect(otherwise).not.toHaveBeenCalled();
    }
  });

  it("goes a visitor's way at once where it is known that nobody is here", () => {
    const otherwise = vi.fn();
    expect(openShare(target, otherwise)).toBe(false);
    expect(otherwise).toHaveBeenCalledTimes(1);
  });
});

describe('a press that opens something else', () => {
  it('waits to know who is here, and is then told', () => {
    for (const open of [true, false]) {
      setSharesOpen(null);
      const press = vi.fn();
      expect(untilSharesSaid(press)).toBe(true);
      expect(press).not.toHaveBeenCalled();
      setSharesOpen(open);
      expect(press.mock.calls).toEqual([[open]]);
    }
  });

  it('is not taken where that is known already', () => {
    const press = vi.fn();
    expect(untilSharesSaid(press)).toBe(false);
    setSharesOpen(true);
    expect(press).not.toHaveBeenCalled();
  });
});
