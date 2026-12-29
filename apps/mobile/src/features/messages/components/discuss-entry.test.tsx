import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DiscussionSubject, DiscussOutcome } from '@/lib/discuss';
import { endSession } from '@/lib/session-generation';
import { renderWithProviders } from '@/test/render';
import { setScreenFocused } from '@/test/router';
import { ToastHost } from '@/ui/components/toast';

import { DiscussEntry, discussSlot } from './discuss-entry';

// Its effect of the page in front follows setScreenFocused, as the router's does.
vi.mock('expo-router', async () => {
  const { routerModule } = await import('@/test/router-mock');
  const { useTestIsFocused } = await import('@/test/router');
  const { useEffect } = await import('react');
  return {
    ...routerModule,
    useFocusEffect: (effect: () => (() => void) | undefined): void => {
      const inFront = useTestIsFocused();
      useEffect(() => (inFront ? effect() : undefined), [inFront, effect]);
    },
  };
});
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));

// Their main builds are no code Node reads; the module builds are.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('nothing drawn here loads an asset');
  },
}));

const discuss = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock('@/lib/discuss', () => ({ openDiscussion: discuss.open }));

const OFFICE: DiscussionSubject = {
  kind: 'office',
  id: '01890000-0000-7000-8000-00000000e001',
  slug: 'school-board-district-3',
  name: 'School Board, District 3',
  place: 'Cedar Bend',
};
const PERSON: DiscussionSubject = {
  kind: 'person',
  id: '01890000-0000-7000-8000-00000000e002',
  slug: 'lee-park',
  name: 'Lee Park',
  place: null,
};

/** What the entry asks with: whether to come back, and whether the page still waits for it. */
const asks = (rejoin: boolean): unknown => ({ rejoin, isWanted: expect.any(Function) as unknown });

let settle: ((outcome: DiscussOutcome) => void)[];

function draw(subject: DiscussionSubject = OFFICE, look: 'button' | 'icon' = 'button') {
  const tree = (now: DiscussionSubject) => (
    <ToastHost>
      <DiscussEntry subject={now} look={look} />
    </ToastHost>
  );
  const view = renderWithProviders(tree(subject));
  return {
    ...view,
    show: (now: DiscussionSubject) => {
      view.rerender(tree(now));
    },
  };
}

async function answer(outcome: DiscussOutcome): Promise<void> {
  await act(async () => {
    settle.shift()?.(outcome);
    await Promise.resolve();
  });
}

function press(name = 'Discuss School Board, District 3'): void {
  fireEvent.click(screen.getByRole('button', { name }));
}

beforeEach(() => {
  settle = [];
  discuss.open.mockReset();
  discuss.open.mockImplementation(
    () =>
      new Promise<DiscussOutcome>((resolve) => {
        settle.push(resolve);
      }),
  );
});

afterEach(() => {
  setScreenFocused(true);
  vi.restoreAllMocks();
});

describe('Discuss on a record page', () => {
  it('asks for nothing until it is pressed, and once for two quick presses', async () => {
    draw();
    expect(discuss.open).not.toHaveBeenCalled();
    press();
    press();
    expect(discuss.open.mock.calls).toEqual([[OFFICE, asks(false)]]);
    await answer({ status: 'joined', roomId: 'room' });
    expect(screen.queryByRole('status')?.textContent ?? '').toBe('');
    press();
    expect(discuss.open).toHaveBeenCalledTimes(2);
  });

  it('says the name of its subject, as a word and as an icon', () => {
    const { unmount } = draw();
    expect(screen.getByText('Discuss')).toBeTruthy();
    unmount();
    draw(PERSON, 'icon');
    press('Discuss Lee Park');
    expect(discuss.open.mock.calls[0]?.[0]).toEqual(PERSON);
  });

  it('stands in the slot of a page in the form the page asks for', () => {
    renderWithProviders(
      <ToastHost>
        {discussSlot({ subject: PERSON, look: 'icon', size: 'md', fullWidth: false })}
      </ToastHost>,
    );
    expect(screen.queryByText('Discuss')).toBeNull();
    press('Discuss Lee Park');
    expect(discuss.open.mock.calls[0]?.[0]).toEqual(PERSON);
  });

  it('joins somebody who left again only by a press of its own', async () => {
    draw();
    press();
    await answer({ status: 'left_before' });
    expect(await screen.findByText('You left this discussion.')).toBeTruthy();
    expect(discuss.open).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Rejoin chat' }));
    expect(discuss.open.mock.calls[1]).toEqual([OFFICE, asks(true)]);
  });

  it('offers a full discussion to be tried again', async () => {
    draw();
    press();
    await answer({ status: 'full' });
    expect(await screen.findByText('This discussion is full.')).toBeTruthy();
    fireEvent.click(screen.getByTestId('discuss.retry'));
    expect(discuss.open.mock.calls[1]).toEqual([OFFICE, asks(false)]);
  });

  it.each<[DiscussOutcome, string]>([
    [{ status: 'unavailable' }, "This discussion can't be opened right now."],
    [
      { status: 'failed', code: 'chat_limit' },
      'You are in as many chats as we allow. Leave one to join another.',
    ],
  ])('says what stands in the way: %o', async (outcome, words) => {
    draw();
    press();
    await answer(outcome);
    expect(await screen.findByText(words)).toBeTruthy();
    // The entry can be pressed again.
    press();
    expect(discuss.open).toHaveBeenCalledTimes(2);
  });

  it('leaves it to the page that opens to say that discussions are not open yet', async () => {
    draw();
    press();
    await answer({ status: 'paused' });
    expect(screen.queryByTestId('discuss.notice')).toBeNull();
  });

  it('a request that breaks says so', async () => {
    discuss.open.mockRejectedValueOnce(new Error('broken'));
    draw();
    press();
    expect(await screen.findByText('Something went wrong on our side. Try again.')).toBeTruthy();
  });

  it('says nothing of the page before, of a page that is gone or to another account', async () => {
    const page = draw();
    press();
    page.show(PERSON);
    await answer({ status: 'full' });
    expect(screen.queryByText('This discussion is full.')).toBeNull();

    press('Discuss Lee Park');
    act(() => {
      endSession();
    });
    await answer({ status: 'full' });
    expect(screen.queryByText('This discussion is full.')).toBeNull();
    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Discuss Lee Park' }).getAttribute('aria-busy'),
      ).not.toBe('true');
    });
  });

  it('opens and says nothing once another page is in front, and its notice goes with its page', async () => {
    const other = (inFront: boolean) => {
      act(() => {
        setScreenFocused(inFront);
      });
    };
    draw();
    press();
    const { isWanted } = discuss.open.mock.calls[0]?.[1] as { isWanted: () => boolean };
    expect(isWanted()).toBe(true);
    other(false);
    expect(isWanted()).toBe(false);
    await answer({ status: 'full' });
    expect(screen.queryByText('This discussion is full.')).toBeNull();

    other(true);
    press();
    await answer({ status: 'left_before' });
    expect(await screen.findByRole('button', { name: 'Rejoin chat' })).toBeTruthy();
    other(false);
    expect(screen.queryByRole('button', { name: 'Rejoin chat' })).toBeNull();
  });

  it('has the focus again as the chat it opened is left', async () => {
    draw();
    const button = screen.getByRole('button', { name: 'Discuss School Board, District 3' });
    button.focus();
    press();
    await answer({ status: 'joined', roomId: 'room' });
    act(() => {
      setScreenFocused(false);
    });
    button.blur();
    expect(document.activeElement).not.toBe(button);
    act(() => {
      setScreenFocused(true);
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(button);
    });
  });
});
