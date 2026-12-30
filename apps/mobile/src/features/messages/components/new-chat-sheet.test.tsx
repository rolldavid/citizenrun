import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { markNavigationReady } from '@/lib/navigation';
import { renderWithProviders, setViewport } from '@/test/render';
import { resetRouterMock, routerCalls } from '@/test/router-mock';
import type * as ToastModule from '@/ui/components/toast';
import { radius } from '@/ui/tokens';

import * as fixtures from '../view-models/new-chat.fixtures';
import type { NewChatViewModel } from '../view-models/new-chat.types';

import { NewChatSheet } from './new-chat-sheet';

vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));
vi.mock('expo-image', () => ({ Image: (): ReactElement => <div /> }));

const toasts = vi.hoisted(() => ({ show: vi.fn() }));
vi.mock('@/ui/components/toast', async (load) => ({
  ...(await load<typeof ToastModule>()),
  showToast: toasts.show,
}));

const COMPACT = [390, 844] as const;
const WINDOWS = [
  [360, 740],
  [430, 932],
  [820, 1180],
  [1440, 900],
] as const;

markNavigationReady();

function draw(
  vm: NewChatViewModel,
  viewport: readonly [number, number] = COMPACT,
): ReturnType<typeof renderWithProviders> {
  cleanup();
  setViewport(viewport[0], viewport[1]);
  return renderWithProviders(<NewChatSheet vm={vm} />);
}

const sheet = (): HTMLElement => screen.getByTestId('messages.new-chat');
const title = (): string | null => within(sheet()).getByRole('heading', { level: 2 }).textContent;
const named = (id: string): (string | null)[] =>
  within(sheet())
    .queryAllByTestId(id)
    .map((row) => row.getAttribute('aria-label'));

afterEach(() => {
  cleanup();
  resetRouterMock();
  toasts.show.mockClear();
});

describe('NewChatSheet', () => {
  it('every step has one title, a way out and named controls, in every window', () => {
    for (const viewport of WINDOWS) {
      for (const [name, vm] of Object.entries(fixtures)) {
        draw(vm, viewport);
        const said = `${name} ${String(viewport[0])}`;
        expect(title(), said).not.toBe('');
        expect(screen.getByRole('dialog', { name: title() ?? '' }), said).toBeTruthy();
        expect(screen.getByTestId('messages.new-chat-cancel'), said).toBeTruthy();
        expect(screen.queryAllByTestId('messages.new-chat-back'), said).toHaveLength(
          vm.onBack === null ? 0 : 1,
        );
        for (const role of ['button', 'checkbox', 'textbox'] as const) {
          expect(screen.queryAllByRole(role, { name: /\S/u }), `${said} ${role}`).toHaveLength(
            screen.queryAllByRole(role).length,
          );
        }
      }
    }
  });

  it('offers the three kinds of chats, each with how it begins', () => {
    const onDirect = vi.fn();
    const onGroup = vi.fn();
    const onExplore = vi.fn();
    draw({ ...fixtures.newChat, onDirect, onGroup, onExplore });
    expect(title()).toBe('New chat');
    for (const [id, words, pressed] of [
      ['messages.new-direct', 'Direct message', onDirect],
      ['messages.new-group', 'New group', onGroup],
      ['messages.new-discussion', 'Find a discussion', onExplore],
    ] as const) {
      const row = screen.getByTestId(id);
      expect(row.textContent).toContain(words);
      fireEvent.click(row);
      expect(pressed).toHaveBeenCalledTimes(1);
    }
  });

  it('closes direct messages while they are paused, and nothing else', () => {
    const onDirect = vi.fn();
    draw({ ...fixtures.newChatPaused, onDirect });
    const row = screen.getByTestId('messages.new-direct');
    expect(row.textContent).toContain('Messages are paused for now. Try again later.');
    fireEvent.click(row);
    expect(onDirect).not.toHaveBeenCalled();
    expect(row.getAttribute('role')).not.toBe('button');
    expect(screen.getByTestId('messages.new-group').getAttribute('role')).toBe('button');
    draw({ ...fixtures.newChatPaused, dmsOpen: { enabled: false, message: 'Back at noon.' } });
    expect(screen.getByTestId('messages.new-direct').textContent).toContain('Back at noon.');
  });

  it('offers neither a group nor a discussion while they let nobody in', () => {
    draw(fixtures.newChatNothing);
    expect(screen.getByTestId('messages.new-direct')).toBeTruthy();
    expect(screen.queryByTestId('messages.new-group')).toBeNull();
    expect(screen.queryByTestId('messages.new-discussion')).toBeNull();
  });

  it('picks a person for a direct message', () => {
    const onPick = vi.fn();
    const onQueryChange = vi.fn();
    const { people } = fixtures.newChatDirect;
    draw({ ...fixtures.newChatDirect, onPick, people: { ...people, onQueryChange } });
    const field = screen.getByTestId<HTMLInputElement>('messages.picker-search');
    expect(field.getAttribute('placeholder')).toBe('Search by name or handle');
    // Each account is named by its name and its handle, or by the handle alone.
    expect(named('messages.picker-row').slice(0, 4)).toEqual([
      'Dana Okafor. @dana.okafor',
      'Carol Wynn. @carol.wynn',
      'Jo Fixture. @test_jo',
      '@test_river',
    ]);
    const rows = screen.getAllByTestId('messages.picker-row');
    // A row is a button, never a link: a pick runs a lookup first.
    expect(rows.every((row) => row.getAttribute('role') === 'button')).toBe(true);
    // It stands on the sheet's own surface: no card, no shadow, no corner.
    for (const row of rows) {
      const drawn = [row, ...row.querySelectorAll<HTMLElement>('*')];
      expect(drawn.filter((part) => part.style.boxShadow !== '')).toHaveLength(0);
      expect(
        drawn.filter((part) => part.style.borderRadius === `${String(radius.row)}px`),
      ).toHaveLength(0);
    }
    fireEvent.click(rows[1] as HTMLElement);
    expect(onPick.mock.calls).toEqual([[people.recent[1]?.user.id]]);
    fireEvent.change(field, { target: { value: '@jo' } });
    expect(onQueryChange).toHaveBeenLastCalledWith('@jo');
    expect(routerCalls).toEqual([]);
  });

  it('shows what a search finds, that it looks, and that it found nobody', () => {
    draw(fixtures.newChatFound);
    expect(named('messages.picker-row')).toEqual(['Carol Wynn. @carol.wynn']);
    draw(fixtures.newChatSearching);
    expect(screen.queryAllByTestId('messages.picker-row')).toHaveLength(0);
    expect(within(sheet()).getAllByRole('progressbar')).toHaveLength(3);
    draw(fixtures.newChatNobody);
    expect(screen.getByTestId('messages.picker-none').textContent).toBe('No accounts found.');
  });

  it('says that something is being sent, with no way to the other kinds', () => {
    draw(fixtures.newChatSharing);
    expect(title()).toBe('Send to');
    expect(screen.queryByTestId('messages.new-chat-back')).toBeNull();
  });

  it('chooses several people for a group, and shows who is chosen', () => {
    const onToggle = vi.fn();
    const onNext = vi.fn();
    draw(fixtures.newChatPeople);
    expect(screen.getByTestId('messages.new-next').getAttribute('aria-disabled')).toBe('true');
    const { chosen } = fixtures.newChatChosen;
    draw({ ...fixtures.newChatChosen, onNext, chosen: { ...chosen, onToggle } });
    const boxes = within(sheet()).getAllByRole('checkbox');
    expect(boxes.map((box) => box.getAttribute('aria-checked')).slice(0, 3)).toEqual([
      'true',
      'false',
      'true',
    ]);
    fireEvent.click(boxes[1] as HTMLElement);
    expect(onToggle).toHaveBeenLastCalledWith(fixtures.newChat.people.recent[1]?.user.id);
    const [first] = screen.getAllByTestId('messages.chosen');
    expect(first?.textContent).toContain('Dana Okafor');
    fireEvent.click(screen.getByRole('button', { name: 'Leave out Dana Okafor' }));
    expect(onToggle).toHaveBeenLastCalledWith(chosen.entries[0]?.user.id);
    fireEvent.click(screen.getByTestId('messages.new-next'));
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it('lets nobody more be chosen when it is full, and says so', () => {
    draw(fixtures.newChatFull);
    expect(sheet().textContent).toContain('You can invite 50 people at a time.');
    expect(
      within(sheet())
        .getAllByRole('checkbox')
        .slice(0, 3)
        .map((box) => box.getAttribute('aria-disabled') === 'true'),
    ).toEqual([false, true, false]);
  });

  it('names who cannot be invited, and leaves them out with one press', () => {
    const onDropRefused = vi.fn();
    const { chosen } = fixtures.newChatRefused;
    draw({ ...fixtures.newChatRefused, chosen: { ...chosen, onDropRefused } });
    expect(screen.getByTestId('messages.refused').textContent).toContain(
      'Jo Fixture cannot be invited.',
    );
    expect(screen.getByTestId('messages.new-next').getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(screen.getByTestId('messages.leave-out'));
    expect(onDropRefused).toHaveBeenCalledTimes(1);
  });

  it('asks for the name last, and shows once more who will be asked', () => {
    const onCreate = vi.fn();
    const onName = vi.fn();
    draw({ ...fixtures.newChatName, onCreate, onName });
    const field = screen.getByTestId<HTMLInputElement>('messages.group-name');
    expect(field.value).toBe('Neighbors for Cedar Bend');
    fireEvent.change(field, { target: { value: 'Neighbors' } });
    expect(onName).toHaveBeenLastCalledWith('Neighbors');
    expect(screen.getAllByTestId('messages.invited')).toHaveLength(2);
    expect(sheet().textContent).toContain(
      'People can read new messages once they accept your invitation.',
    );
    fireEvent.click(screen.getByTestId('messages.new-create'));
    expect(onCreate).toHaveBeenCalledTimes(1);
    draw(fixtures.newChatNameRefused);
    expect(sheet().textContent).toContain('Give your group a name.');
  });

  it('cannot be closed or sent twice while the group is made', () => {
    const onCreate = vi.fn();
    draw({ ...fixtures.newChatCreating, onCreate });
    const button = screen.getByTestId('messages.new-create');
    expect(button.getAttribute('aria-busy')).toBe('true');
    fireEvent.click(button);
    expect(onCreate).not.toHaveBeenCalled();
  });

  it('is a dialog on a wider screen, and its steps keep one height', () => {
    const heights = Object.values(fixtures).map((vm) => {
      draw(vm, [820, 1180]);
      expect(screen.queryByTestId('messages.new-chat-grabber')).toBeNull();
      return screen.getByTestId('messages.new-body').style.height;
    });
    expect(new Set(heights).size).toBe(1);
    draw(fixtures.newChat);
    expect(screen.getByTestId('messages.new-chat-grabber')).toBeTruthy();
  });

  it('says a refusal once', () => {
    const refused = {
      ...fixtures.newChatDirect,
      toast: { seq: 1, code: 'messages_not_allowed' as const },
    };
    const view = draw(refused);
    view.rerender(<NewChatSheet vm={{ ...refused }} />);
    expect(toasts.show).toHaveBeenCalledTimes(1);
    view.rerender(<NewChatSheet vm={{ ...refused, toast: { ...refused.toast, seq: 2 } }} />);
    expect(toasts.show).toHaveBeenCalledTimes(2);
  });
});
