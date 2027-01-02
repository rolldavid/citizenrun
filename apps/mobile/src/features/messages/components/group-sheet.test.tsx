import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { markNavigationReady } from '@/lib/navigation';
import { renderWithProviders, setViewport } from '@/test/render';
import { resetRouterMock } from '@/test/router-mock';

import * as fixtures from '../view-models/group.fixtures';
import type { GroupViewModel } from '../view-models/group.types';

import { GroupSheet } from './group-sheet';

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

const WINDOWS = [
  [360, 740],
  [430, 932],
  [820, 1180],
  [1440, 900],
] as const;

markNavigationReady();

function draw(vm: GroupViewModel, viewport: readonly [number, number] = [390, 844]): void {
  cleanup();
  setViewport(viewport[0], viewport[1]);
  renderWithProviders(<GroupSheet vm={vm} />);
}

const sheet = (): HTMLElement => screen.getByTestId('messages.group');
const title = (): string =>
  within(sheet()).getAllByRole('heading', { level: 2 })[0]?.textContent ?? '';
const said = (id: string): (string | null)[] =>
  screen.queryAllByTestId(id).map((row) => row.getAttribute('aria-label'));
const press = (id: string): void => {
  fireEvent.click(screen.getByTestId(id));
};

afterEach(() => {
  cleanup();
  resetRouterMock();
});

describe('GroupSheet', () => {
  it('every step has one title, a way out and named controls, in every window', () => {
    for (const viewport of WINDOWS) {
      for (const [name, vm] of Object.entries(fixtures)) {
        draw(vm, viewport);
        const where = `${name} ${String(viewport[0])}`;
        expect(title(), where).not.toBe('');
        // Code can put the focus on the title, so the step that is come to is said.
        const [head] = within(sheet()).getAllByRole('heading', { level: 2 });
        expect(head?.getAttribute('tabindex'), where).toBe(
          vm.onBack !== null && vm.step !== 'name' ? '-1' : null,
        );
        const out = vm.step === 'confirm' ? 'messages.group-stay' : 'messages.group-cancel';
        expect(screen.getByTestId(out), where).toBeTruthy();
        expect(screen.queryAllByTestId('messages.group-back'), where).toHaveLength(
          vm.onBack === null ? 0 : 1,
        );
        for (const role of ['button', 'checkbox', 'textbox'] as const) {
          expect(screen.queryAllByRole(role, { name: /\S/u }), `${where} ${role}`).toHaveLength(
            screen.queryAllByRole(role).length,
          );
        }
      }
    }
  });

  it('lists who is in the group with what they do there', () => {
    const onPerson = vi.fn();
    draw({ ...fixtures.group, onPerson });
    expect(title()).toBe('Group members');
    expect(said('messages.member').slice(0, 4)).toEqual([
      'Morgan Fixture. @test_viewer · You · Owner',
      'Dana Okafor. @dana.okafor · Admin',
      'Carol Wynn. @carol.wynn',
      '@test_river',
    ]);
    // Somebody hidden can still be removed by the owner.
    expect(said('messages.member').at(-1)).toBe('Hidden person');
    fireEvent.click(screen.getAllByTestId('messages.member')[2] as HTMLElement);
    expect(onPerson).toHaveBeenCalledWith(fixtures.group.people[2]?.ref);
  });

  it('gives a large group a list of its own, and finds a member by name', () => {
    const onPerson = vi.fn();
    draw({ ...fixtures.groupMany, onPerson });
    expect(screen.getByTestId('messages.group-invite')).toBeTruthy();
    // The list that draws only what is near its view; without a layout it draws all.
    expect(screen.getByTestId('messages.members-list')).toBeTruthy();
    fireEvent.change(screen.getByTestId('messages.members-search'), {
      target: { value: 'neighbor 37' },
    });
    expect(said('messages.member')).toEqual(['Neighbor 37. @test_37']);
    expect(screen.queryByTestId('messages.group-invite')).toBeNull();
    fireEvent.click(screen.getByTestId('messages.member'));
    expect(onPerson).toHaveBeenCalledWith(fixtures.groupMany.people[37]?.ref);
    fireEvent.change(screen.getByTestId('messages.members-search'), { target: { value: 'zz' } });
    expect(screen.getByTestId('messages.members-none')).toBeTruthy();
  });

  it('keeps initials out of the words of a row, which its name repeats', () => {
    draw(fixtures.group);
    const [first] = screen.getAllByTestId('messages.member');
    expect(first?.textContent).toMatch(/^Morgan Fixture/u);
  });

  it('shows invitations, the name and what is still open only to those who run it', () => {
    const onTakeBack = vi.fn();
    draw({ ...fixtures.group, onTakeBack });
    expect(screen.getByTestId('messages.group-invite')).toBeTruthy();
    expect(screen.getByTestId('messages.group-rename')).toBeTruthy();
    expect(screen.getAllByTestId('messages.sent-invitation')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Take back the invitation of Jo Fixture' }));
    expect(onTakeBack).toHaveBeenCalledWith(fixtures.group.invited[0]?.id);
    draw(fixtures.groupAsMember);
    for (const id of ['group-invite', 'group-rename', 'sent-invitation']) {
      expect(screen.queryAllByTestId(`messages.${id}`), id).toHaveLength(0);
    }
    // Somebody hidden leads nowhere for a member.
    expect(screen.getAllByTestId('messages.member')).toHaveLength(5);
  });

  it('offers for a person what may be done, and asks before what cannot be undone', () => {
    const onSetAdmin = vi.fn();
    const onAsk = vi.fn();
    const onProfile = vi.fn();
    draw({ ...fixtures.groupPerson, onSetAdmin, onAsk, onProfile });
    expect(title()).toBe('Group member');
    expect(sheet().textContent).toContain('Carol Wynn');
    press('messages.member-profile');
    expect(onProfile).toHaveBeenCalledTimes(1);
    press('messages.member-admin');
    expect(onSetAdmin).toHaveBeenCalledWith(true);
    press('messages.member-owner');
    press('messages.member-remove');
    expect(onAsk.mock.calls).toEqual([['owner'], ['remove']]);
    draw({ ...fixtures.groupAdmin, onSetAdmin });
    press('messages.member-admin');
    expect(onSetAdmin).toHaveBeenLastCalledWith(false);
  });

  it('says what follows, with the way back first', () => {
    const onConfirm = vi.fn();
    const onBack = vi.fn();
    for (const [vm, asked, follows, confirm] of [
      [
        fixtures.groupRemove,
        'Remove Carol Wynn?',
        'They lose access to this group and its messages.',
        'Remove from group',
      ],
      [
        fixtures.groupNewOwner,
        'Make Carol Wynn the owner?',
        'You become an admin. Only the new owner can change this.',
        'Make owner',
      ],
      [
        fixtures.groupHandOver,
        'Leave this group?',
        'Carol Wynn becomes the owner, and you can no longer read this group.',
        'Leave group',
      ],
    ] as const) {
      draw({ ...vm, onConfirm, onBack });
      expect(title()).toBe(asked);
      expect(sheet().textContent).toContain(follows);
      expect(screen.getByTestId('messages.group-confirm').textContent).toBe(confirm);
      const [stay, go] = ['messages.group-stay', 'messages.group-confirm'].map((id) =>
        screen.getByTestId(id),
      ) as [HTMLElement, HTMLElement];
      expect(stay.compareDocumentPosition(go) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
      fireEvent.click(stay);
      fireEvent.click(go);
    }
    expect(onBack).toHaveBeenCalledTimes(3);
    expect(onConfirm).toHaveBeenCalledTimes(3);
    draw({ ...fixtures.groupRemove, onConfirm, busy: true });
    press('messages.group-confirm');
    expect(onConfirm).toHaveBeenCalledTimes(3);
  });

  it('offers an owner who leaves only those who can take the group over', () => {
    draw(fixtures.groupSuccessor);
    expect(title()).toBe('Choose a new owner');
    expect(said('messages.member')).toHaveLength(4);
    expect(screen.queryByTestId('messages.group-invite')).toBeNull();
    draw({ ...fixtures.groupSuccessor, people: [] });
    expect(sheet().textContent).toContain('Nobody here can take the group over.');
  });

  it('invites and renames with the same fields as a new group', () => {
    const onSendInvitations = vi.fn();
    const onSaveName = vi.fn();
    draw({ ...fixtures.groupInvite, onSendInvitations });
    expect(screen.getAllByTestId('messages.chosen')).toHaveLength(2);
    press('messages.group-send');
    expect(onSendInvitations).toHaveBeenCalledTimes(1);
    draw({ ...fixtures.groupRename, onSaveName });
    expect(screen.getByTestId<HTMLInputElement>('messages.group-name').value).toBe(
      'Neighbors for Cedar Bend',
    );
    press('messages.group-save');
    expect(onSaveName).toHaveBeenCalledTimes(1);
  });

  it('waits, or says that the members did not come', () => {
    draw(fixtures.groupLoading);
    expect(within(sheet()).getAllByRole('progressbar')).toHaveLength(4);
    const onRetry = vi.fn();
    draw({ ...fixtures.groupFailed, onRetry });
    press('messages.members-retry');
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
