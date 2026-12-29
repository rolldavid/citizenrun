import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setSessionPresence } from '@/lib/session-state';
import { openShare, shareWindow, showSharesOpen } from '@/lib/shares-open';
import { storage } from '@/platform/storage';

import type { ShareTarget } from './share-sheet.types';
import {
  closeShare,
  keepWords,
  keptWords,
  resetShareStore,
  waitForAccount,
  waitForAnswer,
} from './share-store';
import { useWaitingShare } from './use-waiting-share';

const where = vi.hoisted(() => ({ path: '/', step: null as string | null, id: 'first' }));
vi.mock('expo-router', () => ({ usePathname: () => where.path }));
vi.mock('@/features/system', () => ({
  useMe: () => ({ me: where.step === null ? null : { id: where.id, onboardingStep: where.step } }),
}));

const OFFICE: ShareTarget = { type: 'office', key: 'one' };

beforeEach(() => {
  where.path = '/office/fixture';
  where.step = null;
  where.id = 'first';
  showSharesOpen(true);
  setSessionPresence('absent');
});
afterEach(() => {
  resetShareStore();
  showSharesOpen(null);
});

function mount() {
  const hook = renderHook(() => {
    useWaitingShare();
  });
  return {
    go: (path: string, step: string | null = where.step): void => {
      where.path = path;
      where.step = step;
      act(() => {
        if (step !== null) setSessionPresence('present');
      });
      hook.rerender();
    },
  };
}

describe('useWaitingShare', () => {
  it('opens the share again once the person has landed with an account', () => {
    const page = mount();
    keepWords(OFFICE, 'Worth a look.');
    waitForAccount(OFFICE);
    page.go('/sign-in');
    page.go('/onboarding', 'location');
    expect(shareWindow().open).toBe(false);
    page.go('/office/fixture', 'done');
    expect(shareWindow()).toMatchObject({ open: true, opening: { target: OFFICE } });
    expect(keptWords(OFFICE)).toBe('Worth a look.');
    act(closeShare);
    page.go('/', 'done');
    expect(shareWindow().open).toBe(false);
  });

  it('opens a share that got no answer again after a reload, for a person signed in', () => {
    keepWords(OFFICE, 'Worth a look.');
    waitForAnswer(OFFICE);
    setSessionPresence('unknown');
    const page = mount();
    expect(shareWindow().open).toBe(false);
    page.go('/office/fixture', 'done');
    expect(shareWindow()).toMatchObject({ open: true, opening: { target: OFFICE } });
    expect(keptWords(OFFICE)).toBe('Worth a look.');
  });

  it('waits while sharing is closed, and opens once it is open', () => {
    showSharesOpen(null);
    const page = mount();
    waitForAccount(OFFICE);
    page.go('/sign-in');
    page.go('/office/fixture', 'done');
    expect(shareWindow().open).toBe(false);
    expect(storage.get('share.waiting')).not.toBeNull();
    act(() => {
      showSharesOpen(true);
    });
    expect(shareWindow()).toMatchObject({ open: true, opening: { target: OFFICE } });
  });

  it('takes nothing from under an open window', () => {
    const page = mount();
    page.go('/office/fixture', 'done');
    act(() => {
      openShare(OFFICE);
      waitForAnswer(OFFICE);
    });
    page.go('/another', 'done');
    expect(storage.get('share.waiting')).not.toBeNull();
    act(closeShare);
    expect(storage.get('share.waiting')).toBeNull();
  });

  it('forgets it when sign-in is left without an account', () => {
    const page = mount();
    waitForAccount(OFFICE);
    page.go('/sign-in');
    page.go('/office/fixture');
    page.go('/office/fixture', 'done');
    expect(shareWindow().open).toBe(false);
  });

  it("the words that stayed in an open window are never the next person's", () => {
    const page = mount();
    page.go('/office/fixture', 'done');
    keepWords(OFFICE, 'Worth a look.');
    act(() => {
      openShare(OFFICE);
      setSessionPresence('absent');
    });
    where.step = null;
    page.go('/office/fixture', null);
    expect(keptWords(OFFICE)).toBe('Worth a look.');
    where.id = 'second';
    page.go('/office/fixture', 'done');
    expect(keptWords(OFFICE)).toBe('');
    expect(shareWindow().open).toBe(false);
  });

  it("a visitor's share waits for them, whoever was here before", () => {
    const page = mount();
    page.go('/office/fixture', 'done');
    act(() => {
      setSessionPresence('absent');
    });
    page.go('/office/fixture', null);
    keepWords(OFFICE, 'Worth a look.');
    waitForAccount(OFFICE);
    page.go('/sign-in', null);
    where.id = 'second';
    page.go('/office/fixture', 'done');
    expect(shareWindow()).toMatchObject({ open: true, opening: { target: OFFICE } });
    expect(keptWords(OFFICE)).toBe('Worth a look.');
  });

  it('signing out forgets the words, and a session that ends under the open window keeps them', () => {
    const page = mount();
    page.go('/office/fixture', 'done');
    keepWords(OFFICE, 'Worth a look.');
    act(() => {
      openShare(OFFICE);
      setSessionPresence('absent');
    });
    expect(keptWords(OFFICE)).toBe('Worth a look.');
    act(() => {
      setSessionPresence('present');
      closeShare();
    });
    act(() => {
      setSessionPresence('absent');
    });
    expect(keptWords(OFFICE)).toBe('');
  });
});
