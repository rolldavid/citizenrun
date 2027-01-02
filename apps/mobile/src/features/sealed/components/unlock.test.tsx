import { act, fireEvent, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';

import * as asks from '../view-models/encrypted-ask.fixtures';
import * as cards from '../view-models/keep-card.fixtures';
import * as locks from '../view-models/locked-chats.fixtures';

import { EncryptedSheet } from './encrypted-sheet';
import { KeepCardRow } from './keep-card';
import { LockedChatsPart } from './locked-chats';
import { loadUnlockParts } from './unlock-layers';

vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

const WINDOWS = [
  [360, 740],
  [430, 932],
  [820, 1180],
  [1440, 900],
] as const;

/** Words that stand nowhere in the way into private chats (D-1223). */
const NEVER = /\b(keys?|devices?|browsers?|cop(?:y|ies)|servers?|recovery|%)\b/i;

/** What stands on the page, without where a line may not break. */
const text = (): string => document.body.textContent.replaceAll('\u00a0', ' ');
const press = (id: string): void => {
  fireEvent.click(screen.getByTestId(id));
};

async function draw(element: ReactElement): Promise<ReturnType<typeof renderWithProviders>> {
  const drawn = renderWithProviders(element);
  await act(async () => Promise.resolve());
  return drawn;
}

/** The button waits: a press does nothing, and it says so. */
function isBusy(id: string): boolean {
  return screen.getByTestId(id).getAttribute('aria-busy') === 'true';
}

beforeAll(loadUnlockParts);
beforeEach(() => {
  setViewport(...WINDOWS[0]);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const EVERY: readonly (readonly [string, ReactElement])[] = [
  ...Object.entries(asks).map(
    ([name, vm]) => [name, <EncryptedSheet key={name} vm={vm} />] as const,
  ),
  ...Object.entries(locks).map(
    ([name, vm]) => [name, <LockedChatsPart key={name} vm={vm} />] as const,
  ),
  ...Object.entries(cards).map(
    ([name, card]) => [name, <KeepCardRow key={name} card={card} />] as const,
  ),
];

describe('every state', () => {
  it.each(EVERY)('%s is drawn at every size, without a word of how it is made', async (_n, el) => {
    for (const [place, [width, height]] of WINDOWS.entries()) {
      setViewport(width, height);
      const { unmount } = renderWithProviders(el, {
        theme: place % 2 === 0 ? 'light' : 'dark',
        textScale: place === 0 ? 1.3 : 1,
        reducedMotion: place === 1,
      });
      await act(async () => Promise.resolve());
      // One line names the other device, for that is where the person has to go (D-1274).
      const line = screen.queryByTestId('unlock.say-yes')?.textContent ?? '';
      if (line !== '') expect(line).toMatch(/^Open Chats on your other device[ .]/u);
      expect(text().replace(line.replaceAll('\u00a0', ' '), '')).not.toMatch(NEVER);
      expect(text()).not.toMatch(/unlock[:.]|\{\{/);
      unmount();
    }
  });
});

describe('EncryptedSheet', () => {
  it('names the other person, and in a group the group', async () => {
    const { unmount } = await draw(<EncryptedSheet vm={asks.askPerson} />);
    expect(screen.getByRole('heading', { name: 'End-to-end encrypted' })).toBeTruthy();
    expect(text()).toContain('Nobody but you and Dana Okafor can ever see this chat.');
    unmount();
    await draw(<EncryptedSheet vm={asks.askGroup} />);
    expect(text()).toContain('Nobody but you and your group can ever see this chat.');
  });

  it('goes on, or closes', async () => {
    const onContinue = vi.fn();
    const onClose = vi.fn();
    await draw(<EncryptedSheet vm={{ ...asks.askPerson, onContinue, onClose }} />);
    press('unlock.continue');
    expect(onContinue).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    press('unlock.not-now');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('waits without a change of its words, and hears no press', async () => {
    const onContinue = vi.fn();
    const onClose = vi.fn();
    const { rerender } = await draw(<EncryptedSheet vm={asks.askPerson} />);
    const before = text();
    rerender(<EncryptedSheet vm={{ ...asks.askBusy, onContinue, onClose }} />);
    expect(text()).toBe(before);
    expect(isBusy('unlock.continue')).toBe(true);
    press('unlock.continue');
    press('unlock.not-now');
    expect(onContinue).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('is as before once the window of the system is closed, with the focus on the button', async () => {
    const { rerender } = await draw(<EncryptedSheet vm={asks.askPerson} />);
    rerender(<EncryptedSheet vm={asks.askBusy} />);
    rerender(<EncryptedSheet vm={asks.askPerson} />);
    expect(screen.queryByRole('alert')).toBeNull();
    await vi.waitFor(() => {
      expect(document.activeElement).toBe(screen.getByTestId('unlock.continue'));
    });
  });

  it('says in one line that it failed', async () => {
    await draw(<EncryptedSheet vm={asks.askFailed} />);
    expect(screen.getByRole('alert').textContent).toBe('Something went wrong. Try again.');
    expect(isBusy('unlock.continue')).toBe(false);
  });
});

describe('a passkey that gives nothing for the chats', () => {
  const THIS = "This passkey doesn't work for private chats. Try another one.";
  const HERE = "Passkeys don't work for private chats here. Try somewhere else.";
  it.each([
    ['this one', THIS, asks.askCannotThis, locks.lockedCannotThis],
    ['none here', HERE, asks.askCannotHere, locks.lockedCannotHere],
  ])('%s: says so in one line, with what helps, and the button stays', async (...row) => {
    const [, words, ask, locked] = row;
    const { unmount } = await draw(<EncryptedSheet vm={ask} />);
    expect(screen.getByRole('alert').textContent).toBe(words);
    expect(isBusy('unlock.continue')).toBe(false);
    unmount();
    await draw(<LockedChatsPart vm={locked} />);
    expect(screen.getByRole('alert').textContent).toBe(words);
    expect(screen.getByTestId('unlock.start-over')).toBeTruthy();
  });
});

describe('LockedChatsPart', () => {
  it('is whole without a code and without a way to start over', async () => {
    const onOpen = vi.fn();
    await draw(<LockedChatsPart vm={{ ...locks.lockedPlain, onOpen }} />);
    expect(text()).toBe('Your chats are lockedOpen my chats');
    press('unlock.open');
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['nothing more where nobody can say yes', locks.lockedHere, 'Your chats are lockedStart over'],
    [
      'until which day',
      locks.lockedHereAsks,
      'Your chats are lockedOpen Chats on your other device before Dec 16.Start over',
    ],
    [
      'until when on the last day',
      locks.lockedHereLast,
      'Your chats are lockedOpen Chats on your other device before 0:42 PM.Start over',
    ],
    [
      'no day where there is none',
      locks.lockedHereOpened,
      'Your chats are lockedOpen Chats on your other device.Start over',
    ],
    ['that it is over', locks.lockedHereOver, "Your old chats can't be opened anymoreStart over"],
  ])('says of chats that no passkey opens: %s', async (_name, vm, words) => {
    vi.setSystemTime(new Date('2026-11-16T18:00:00.000Z'));
    await draw(<LockedChatsPart vm={vm} />);
    // The hour is the one where this runs.
    expect(
      text()
        .replace(/\d+(?=:42 [AP]M)/u, '0')
        .replace('AM', 'PM'),
    ).toBe(words);
    // There is nothing to press but the way on without them.
    expect(screen.queryByTestId('unlock.open')).toBeNull();
  });

  it("says that it can't be done right now, tries again, and offers nothing that loses them", async () => {
    const onOpen = vi.fn();
    await draw(<LockedChatsPart vm={{ ...locks.lockedPaused, onOpen }} />);
    expect(screen.getByTestId('unlock.paused').textContent).toBe(
      "Your chats can't be opened right now.",
    );
    expect(screen.queryByTestId('unlock.start-over')).toBeNull();
    expect(screen.getByTestId('unlock.open').textContent).toBe('Try again');
    press('unlock.open');
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('shows the code under the button, and its place while it is made', async () => {
    const { unmount } = await draw(<LockedChatsPart vm={locks.lockedCode} />);
    expect(screen.getByRole('img', { name: 'or scan with your phone' })).toBeTruthy();
    unmount();
    await draw(<LockedChatsPart vm={locks.lockedCodeMaking} />);
    expect(text()).toContain('or scan with your phone');
    expect(screen.queryByRole('img', { name: 'or scan with your phone' })).toBeNull();
  });

  it('gives its place to the rows of the list while the chats come, without a word', async () => {
    await draw(<LockedChatsPart vm={locks.lockedOpening} />);
    expect(screen.getByTestId('unlock.opening').children).toHaveLength(6);
    expect(screen.queryByTestId('unlock.locked')).toBeNull();
  });

  it('asks one question before it starts over', async () => {
    const onAsk = vi.fn();
    const onCancel = vi.fn();
    const onConfirm = vi.fn();
    const startOver = { onAsk, onCancel, onConfirm, isAsking: false, isBusy: false };
    const { rerender } = await draw(<LockedChatsPart vm={{ ...locks.lockedChats, startOver }} />);
    press('unlock.start-over');
    expect(onAsk).toHaveBeenCalledTimes(1);
    rerender(
      <LockedChatsPart
        vm={{ ...locks.lockedChats, startOver: { ...startOver, isAsking: true } }}
      />,
    );
    const dialog = within(screen.getByTestId('unlock.start-over-dialog'));
    expect(dialog.getByRole('heading').textContent).toBe('Start over without your old chats?');
    press('unlock.start-over-cancel');
    expect(onCancel).toHaveBeenCalledTimes(1);
    press('unlock.start-over-confirm');
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('has one button and no word of a lock where the chats were never begun', async () => {
    const onOpen = vi.fn();
    await draw(<LockedChatsPart vm={{ ...locks.lockedFirst, onOpen }} />);
    expect(text()).toBe('Start private chats');
    press('unlock.open');
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('asks one question where the passkey of another device has signed them in', async () => {
    const [onOpen, onNotNow] = [vi.fn(), vi.fn()];
    await draw(<LockedChatsPart vm={{ ...locks.lockedAsked, onOpen, onNotNow }} />);
    expect(text()).toMatch(/^Open your chats.here\?OpenNot now$/);
    press('unlock.open');
    press('unlock.not-now');
    expect([onOpen, onNotNow].map(({ mock }) => mock.calls.length)).toEqual([1, 1]);
  });

  it('says when they start over in place of the press', async () => {
    await draw(<LockedChatsPart vm={locks.lockedStartsOver} />);
    expect(text()).toMatch(/Open my chatsYour chats start over at \d{1,2}:\d{2}.[AP]M\.$/);
    expect(screen.queryByTestId('unlock.start-over')).toBeNull();
  });

  it('hears nothing else while the window of the system is open', async () => {
    const onAsk = vi.fn();
    const onOpen = vi.fn();
    const startOver = {
      onAsk,
      onCancel: vi.fn(),
      onConfirm: vi.fn(),
      isAsking: false,
      isBusy: false,
    };
    await draw(
      <LockedChatsPart
        vm={{
          ...locks.lockedBusy,
          onOpen,
          startOver,
        }}
      />,
    );
    press('unlock.open');
    press('unlock.start-over');
    expect(onOpen).not.toHaveBeenCalled();
    expect(onAsk).not.toHaveBeenCalled();
  });
});

describe('KeepCardRow', () => {
  it.each([
    [cards.keepChats, "Don't lose your chats", 'Keep them'],
    [cards.keepEmail, 'Add an email in case you lose your passkey', 'Add email'],
  ])('says one sentence, with one button and a way to close it', async (card, words, button) => {
    const onGo = vi.fn();
    const onClose = vi.fn();
    await draw(<KeepCardRow card={{ ...card, onGo, onClose }} />);
    expect(text()).toBe(`${words}${button}`);
    press('unlock.card-button');
    expect(onGo).toHaveBeenCalledTimes(1);
    press('unlock.card-close');
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
