import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { ComponentProps, ReactElement } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { loadSealedParts, loadUnlockParts } from '@/features/sealed';
import { keepCardFixtures, lockedChatsFixtures, sealedFixtures } from '@/features/sealed/fixtures';
import { NowOverrideContext } from '@/lib/now';
import { renderWithProviders, setViewport } from '@/test/render';

import { GROUP_PARTS } from '../components/group-parts';
import { GroupSheet } from '../components/group-sheet';
import { loadGroupSheet } from '../components/group-code';
import { loadChatParts, loadInboxParts } from '../components/ready-parts';
import { RemoveMessageDialog } from '../components/thread-dialogs';
import type * as threadList from '../components/thread-list';
import * as groups from '../view-models/group.fixtures';
import * as inboxes from '../view-models/inbox.fixtures';
import * as rooms from '../view-models/room.fixtures';
import type { RoomMember, RoomQuestion, RoomViewModel } from '../view-models/room.types';
import * as threads from '../view-models/thread.fixtures';
import type { ThreadReady, ThreadViewModel } from '../view-models/thread.types';

import { InboxScreenView } from './inbox-screen';
import { RoomScreenView } from './room-screen';
import { ThreadScreenView } from './thread-screen';
import { KeepCardPreview, LockedChatsPreview } from './unlock-preview';

vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));
/** How often the list of a thread was asked to show its newest message. */
const list = vi.hoisted(() => ({ toEnd: 0 }));
vi.mock('../components/thread-list', async (importActual) => {
  const actual = await importActual<typeof threadList>();
  return {
    ...actual,
    ThreadList: (props: ComponentProps<typeof actual.ThreadList>): ReactElement => {
      list.toEnd = props.scrollToEndRequest;
      return <actual.ThreadList {...props} />;
    },
  };
});
vi.mock('expo-image', () => ({ Image: (): ReactElement => <div /> }));

const NOW = new Date('2026-11-16T17:00:00.000Z');

const under = (view: ReactElement): ReactElement => (
  <NowOverrideContext.Provider value={NOW}>{view}</NowOverrideContext.Provider>
);
/** A private group as its own screen draws it. */
const PrivateRoom = ({ vm }: { vm: RoomViewModel }): ReactElement => (
  <RoomScreenView vm={vm} group={GROUP_PARTS} />
);
/** Answers what draws something else in the same place. */
async function draw(view: ReactElement): Promise<(next: ReactElement) => void> {
  cleanup();
  setViewport(390, 844);
  const { rerender } = renderWithProviders(under(view));
  await act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
  });
  return (next) => {
    rerender(under(next));
  };
}
const text = (): string => document.body.textContent;
const press = (id: string): void => {
  fireEvent.click(screen.getByTestId(id));
};
function threadData(vm: ThreadViewModel): ThreadReady {
  if (vm.status !== 'ready') throw new Error('not ready');
  return vm.data;
}
const thread = (vm: ThreadViewModel, more: Partial<ThreadReady> = {}): ReactElement => (
  <ThreadScreenView
    vm={{ status: 'ready', data: { ...threadData(vm), ...more }, refreshing: false, stale: false }}
  />
);

beforeAll(async () => {
  await Promise.all([
    loadChatParts(),
    loadGroupSheet(),
    loadInboxParts(),
    loadSealedParts(),
    loadUnlockParts(),
  ]);
});

describe('a private chat of two', () => {
  it('looks as any other, but for the lock at its top and first in the menu', async () => {
    const onDetails = vi.fn();
    await draw(thread(threads.threadActive, { seal: sealedFixtures.sealIn() }));
    await screen.findAllByTestId('messages.bubble');
    const plain = text();
    expect(screen.queryByTestId('messages.encrypted')).toBeNull();
    const notes = [{ key: 'encrypted', after: null, kind: 'encrypted' }] as const;
    await draw(thread(threads.threadSealed, { seal: sealedFixtures.sealIn({ notes, onDetails }) }));
    await screen.findAllByTestId('messages.bubble');
    expect(screen.getAllByTestId('messages.encrypted')).toHaveLength(1);
    expect(text().replace('End-to-end encrypted', '')).toBe(plain);
    press('messages.menu');
    const items = screen.getAllByRole('menuitem');
    expect(items[0]?.textContent).toBe('End-to-end encrypted');
    fireEvent.click(screen.getByRole('menuitem', { name: 'End-to-end encrypted' }));
    await act(async () => Promise.resolve());
    await vi.waitFor(() => {
      expect(onDetails).toHaveBeenCalledTimes(1);
    });
  });

  it('says nothing of it where the chat is none', async () => {
    await draw(thread(threads.threadOnlyRead));
    press('messages.menu');
    expect(text()).not.toContain('End-to-end encrypted');
  });

  it('can only be read where private chats are not open, and says so in one line', async () => {
    await draw(<ThreadScreenView vm={threads.threadOnlyRead} />);
    expect(text()).toContain(
      'New messages between two people are not available right now. You can read this chat.',
    );
    expect(screen.queryAllByRole('textbox')).toEqual([]);
    await draw(<ThreadScreenView vm={threads.threadNewUnavailable} />);
    expect(text()).toContain('Chats between two people are not available right now.');
    expect(text()).not.toContain('This starts a conversation.');
    expect(screen.queryAllByRole('textbox')).toEqual([]);
  });

  it('never has a field without a private chat, whatever its view-model says', async () => {
    const vms: readonly ThreadViewModel[] = Object.values(threads);
    for (const vm of vms) {
      if (vm.status !== 'ready') continue;
      await draw(<ThreadScreenView vm={{ ...vm, data: { ...vm.data, seal: undefined } }} />);
      expect(screen.queryAllByRole('textbox')).toEqual([]);
      expect(screen.queryByTestId('messages.request-accept')).toBeNull();
    }
  });

  it('says of what stands above it that it was written before', async () => {
    await draw(<ThreadScreenView vm={threads.threadSealedOld} />);
    expect(text()).toContain('The messages above are not end-to-end encrypted.');
    expect(await screen.findByTestId('messages.composer')).toBeTruthy();
  });

  it('draws a shared page by its name and its address, and by its kind where it has no name', async () => {
    await draw(<ThreadScreenView vm={threads.threadSealedShares} />);
    const card = (name: string) =>
      screen.getAllByTestId('messages.shared').find((one) => one.textContent.includes(name));
    const office = card('City Council, Ward 3');
    expect(office?.getAttribute('href')).toMatch(/^\/office\/[0-9a-f-]{36}$/);
    expect(office?.textContent).toMatch(/An\soffice/);
    expect(card('@carol.wynn')?.getAttribute('href')).toBe('/u/carol.wynn');
    const unnamed = card('Open the page');
    expect(unnamed?.getAttribute('href')).toMatch(/^\/c\/[0-9a-f-]{36}$/);
    expect(unnamed?.textContent).toContain('A person');
  });

  it('leads from the line of a new device to comparing', async () => {
    const onCompare = vi.fn();
    await draw(
      thread(threads.threadSealed, {
        seal: sealedFixtures.sealIn({
          notes: [{ key: 'a', after: null, kind: 'newDevice', name: 'Dana', onCompare }],
        }),
      }),
    );
    expect(text()).toContain("Dana's encryption has changed.");
    const button = screen.getByRole('button', { name: 'Compare with Dana' });
    fireEvent.click(button);
    expect(onCompare).toHaveBeenCalledTimes(1);
  });

  it('gives each message its word', async () => {
    await draw(thread(threads.threadSealedLines));
    for (const said of [
      'Waiting to send',
      "This message can't be shown.",
      'End-to-end encrypted',
    ]) {
      expect(text()).toContain(said);
    }
  });

  it('offers to send again what may not have been read, in place of a retry', async () => {
    const data = threadData(threads.threadSealed);
    const mine = data.messages.items.find(({ message }) => message.isOwn);
    if (mine === undefined) throw new Error('fixture: no own message');
    const onRetry = vi.fn();
    await draw(
      thread(threads.threadSealed, {
        messages: { ...data.messages, items: [{ ...mine, onRetry }] },
        seal: sealedFixtures.sealIn({ standing: { [mine.message.id]: 'maybeUnread' } }),
      }),
    );
    expect(text()).toContain('May not have been read');
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Send again' }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('says each quiet line in plain words', async () => {
    const note = { after: null, name: 'Dana', onCompare: null };
    await draw(
      thread(threads.threadSealed, {
        seal: sealedFixtures.sealIn({
          notes: [
            { ...note, key: 'a', kind: 'notOpenedNow' },
            { ...note, key: 'b', kind: 'ended' },
            { ...note, key: 'c', kind: 'setAside' },
            { ...note, key: 'd', kind: 'clock' },
            { ...note, key: 'e', kind: 'askInPerson' },
          ],
        }),
      }),
    );
    for (const said of [
      "New messages can't be opened right now.",
      'This request has ended.',
      'A message that may be from somebody else is not shown.',
      'Check the date and time.',
      "Something is wrong with Dana's account. Ask them in person.",
    ]) {
      expect(text()).toContain(said);
    }
  });

  it('asks before it deletes for both what could not be discarded', async () => {
    const removing = { onConfirm: vi.fn(), onClose: vi.fn() };
    await draw(thread(threads.threadSealed, { seal: sealedFixtures.sealIn({ removing }) }));
    press('messages.dialog-cancel');
    expect(removing.onClose).toHaveBeenCalledOnce();
    press('messages.remove-confirm');
    expect(removing.onConfirm).toHaveBeenCalledOnce();
  });

  it('has the menu of a request by what this device knows', async () => {
    const itemsOf = async (isRequest: boolean, more: Partial<ThreadReady> = {}) => {
      await draw(
        thread(threads.threadSealed, { seal: sealedFixtures.sealIn({ isRequest }), ...more }),
      );
      press('messages.menu');
      return screen.getAllByRole('menuitem').map(({ textContent }) => textContent);
    };
    expect(await itemsOf(false)).toContain('Mute');
    expect(await itemsOf(true)).not.toContain('Mute');
    // Also while the server names no conversation for it.
    const items = await itemsOf(true, { conversation: null });
    expect(items).toContain('Report');
    expect(items).toContain('Delete conversation');
  });

  it('opens the chats from an open one, says that it is at it, and what went wrong', async () => {
    const onOpen = vi.fn();
    const shutBar = async (
      state: 'resting' | 'opening' | 'failed',
      more: Partial<ThreadReady> = {},
    ) => {
      const seal = sealedFixtures.sealIn({ shut: { reason: 'locked', state, onOpen } });
      await draw(thread(threads.threadSealedLocked, { seal, ...more }));
      return screen.getByTestId('messages.composer-closed').textContent;
    };
    const { messages } = threadData(threads.threadSealedLocked);
    expect(await shutBar('resting', { messages: { ...messages, items: [] } })).toBe(
      'Your chats are locked',
    );
    // Over it stand texts from before, which anybody can see are not locked.
    expect(await shutBar('resting')).toBe('');
    expect(screen.getByTestId('messages.unlock').textContent).toBe('Open my chats');
    fireEvent.click(screen.getByTestId('messages.unlock'));
    expect(onOpen).toHaveBeenCalledOnce();
    await shutBar('opening');
    expect(screen.getByTestId('messages.unlock').getAttribute('aria-busy')).toBe('true');
    expect(await shutBar('failed')).toContain('Something went wrong. Try again.');
  });

  it('gives way to a line where this device cannot take part', async () => {
    await draw(<ThreadScreenView vm={threads.threadSealedNotLinked} />);
    expect(screen.queryByTestId('messages.composer')).toBeNull();
    expect(text()).toContain("Your earlier chats can't be opened here.");
    expect(screen.getByTestId('messages.sync').textContent).toBe('Start over');
    await draw(<ThreadScreenView vm={threads.threadSealedStopped} />);
    expect(text()).toContain("Something is wrong with Dana Okafor's account. Ask them in person.");
    await draw(<ThreadScreenView vm={threads.threadSealedNotInChat} />);
    expect(text()).toContain("This chat can't be opened here.");
    expect(screen.queryByTestId('messages.sync')).toBeNull();
  });

  it('answers a first message with Accept or Block', async () => {
    const onAccept = vi.fn();
    const onOpen = vi.fn();
    const data = threadData(threads.threadSealedRequest);
    await draw(
      thread(threads.threadSealedRequest, {
        composer: { ...data.composer, onAccept },
        block: { ...data.block, onOpen },
      }),
    );
    press('messages.request-accept');
    press('messages.request-block');
    expect(onAccept).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith({
      userId: data.other.user.id,
      handle: data.other.user.handle,
    });
  });

  it('deletes a request from its menu', async () => {
    const onDeleteConversation = vi.fn();
    await draw(thread(threads.threadSealedRequest, { onDeleteConversation }));
    press('messages.menu');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete conversation' }));
    fireEvent.click(await screen.findByTestId('messages.delete-confirm'));
    expect(onDeleteConversation).toHaveBeenCalledTimes(1);
  });

  it('reports the account from the menu, and never opens the sheet with reasons', async () => {
    const onReport = vi.fn();
    const onOpen = vi.fn();
    const data = threadData(threads.threadSealed);
    await draw(
      thread(threads.threadSealed, {
        seal: sealedFixtures.sealIn({ onReport }),
        report: { ...data.report, onOpen },
      }),
    );
    press('messages.menu');
    fireEvent.click(screen.getByRole('menuitem', { name: /Report/ }));
    await vi.waitFor(() => {
      expect(onReport).toHaveBeenCalledTimes(1);
    });
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('asks once, and says what is told and what is not', async () => {
    await draw(<ThreadScreenView vm={threads.threadSealedReport} />);
    expect(text()).toContain('Report Dana Okafor?');
    expect(text()).toContain("Dana Okafor is blocked as well. We can't read your chat.");
    expect(screen.getByTestId('sealed.report-confirm').textContent).toBe('Report and block');
    expect(screen.queryByRole('radio')).toBeNull();
  });
});

describe('a private group', () => {
  const member = (seal: RoomMember['seal']): RoomViewModel => {
    const vm = rooms.roomSealed;
    if (vm.status !== 'ready' || !('entries' in vm.data)) throw new Error('not a member');
    return { ...vm, data: { ...vm.data, ...(seal === undefined ? {} : { seal }) } };
  };

  it('has its lock and its lines', async () => {
    await draw(<PrivateRoom vm={rooms.roomSealed} />);
    expect(text()).toContain('Waiting to send');
    expect(screen.getByTestId('messages.note-compare')).toBeTruthy();
    press('messages.menu');
    expect(screen.getAllByRole('menuitem')[0]?.textContent).toBe('End-to-end encrypted');
  });

  it('is reported as a group, and left', async () => {
    const onReport = vi.fn();
    await draw(<PrivateRoom vm={member(sealedFixtures.sealIn({ onReport }))} />);
    press('messages.menu');
    fireEvent.click(screen.getByRole('menuitem', { name: /Report/ }));
    await vi.waitFor(() => {
      expect(onReport).toHaveBeenCalledTimes(1);
    });
    await draw(<PrivateRoom vm={rooms.roomSealedReport} />);
    expect(text()).toContain('Report Neighbors for Cedar Bend?');
    expect(screen.getByTestId('sealed.report-confirm').textContent).toBe('Report and leave');
  });

  const asking = (question: Partial<RoomQuestion>, vm = rooms.roomAskComesIn): RoomViewModel => {
    if (vm.status !== 'ready' || vm.data.access !== 'member' || !vm.data.question) {
      throw new Error('asks nothing');
    }
    return { ...vm, data: { ...vm.data, question: { ...vm.data.question, ...question } } };
  };
  const said = (): (string | null)[] =>
    ['asked', 'means', 'see', 'yes', 'no'].map(
      (part) => screen.queryByTestId(`messages.question-${part}`)?.textContent ?? null,
    );

  it.each([
    [
      rooms.roomAskComesIn,
      ['Let Sam Reed (@sam.reed) into this group?', 'They can read new messages.', null, 'Let in'],
    ],
    [
      rooms.roomAskComeIn,
      ['Let 3 people into this group?', 'They can read new messages.', 'See who', 'Let in'],
    ],
    [
      rooms.roomAskComeInAndRole,
      [
        'Let 3 people into this group?',
        'They can read new messages. Sam Reed (@sam.reed) becomes an admin as well.',
        'See who',
        'Let in',
      ],
    ],
    [
      rooms.roomAskAdmin,
      [
        'Make Sam Reed (@sam.reed) an admin?',
        'Admins can invite and remove people.',
        null,
        'Make admin',
      ],
    ],
    [
      rooms.roomAskNoAdmin,
      [
        'Remove Sam Reed (@sam.reed) as admin?',
        'They can no longer invite or remove people.',
        null,
        'Remove',
      ],
    ],
    [
      rooms.roomAskRoles,
      [
        'Change 2 roles in this group?',
        'Admins can invite and remove people.',
        'See who',
        'Change',
      ],
    ],
    [
      rooms.roomAskGoes,
      [
        'Remove Sam Reed (@sam.reed) from this group?',
        "They can't read new messages.",
        null,
        'Remove',
      ],
    ],
  ])('asks about people and roles in the place of the field, case %#', async (vm, words) => {
    await draw(<PrivateRoom vm={vm} />);
    expect(screen.queryByTestId('messages.composer')).toBeNull();
    expect(said()).toEqual([...words, "Don't"]);
  });

  it.each([
    [
      rooms.roomAskLeads,
      'Should Carol Wynn (@carol.wynn) lead this group?',
      'Dana Okafor (@dana.okafor) leads it now. If you say yes, Carol Wynn decides who is in it.',
      null,
    ],
    [
      rooms.roomAskLeadsAndIn,
      'Should Carol Wynn (@carol.wynn) lead this group?',
      'Dana Okafor (@dana.okafor) leads it now. If you say yes, Carol Wynn decides who is in it. Sam Reed (@sam.reed) comes in as well.',
      null,
    ],
    [
      rooms.roomAskLeadsAndMore,
      'Should Carol Wynn (@carol.wynn) lead this group?',
      'Dana Okafor (@dana.okafor) leads it now. If you say yes, Carol Wynn decides who is in it. 3 more people come in. 3 roles change. 1 person is no longer in it.',
      'See who',
    ],
    [
      rooms.roomAskLeadsYou,
      'Should you lead this group?',
      'Dana Okafor (@dana.okafor) leads it now. If you say yes, you decide who is in it.',
      null,
    ],
  ])('asks who leads, case %#', async (vm, question, means, see) => {
    await draw(<PrivateRoom vm={vm} />);
    expect(said()).toEqual([question, means, see, 'Yes', 'No']);
  });

  it.each([
    [
      rooms.roomAskBack,
      'Go on, even if a device Sam Reed (@sam.reed) removed could read along again?',
      null,
      null,
    ],
    [
      rooms.roomAskBackSeveral,
      'Go on, even if devices 3 people removed could read along again?',
      null,
      'See who',
    ],
    [
      rooms.roomAskBackYou,
      'Go on, even if a device you removed could read along again?',
      null,
      'See which',
    ],
    [
      rooms.roomAskMissing,
      'Go on, even if a device of Sam Reed (@sam.reed) may be missing?',
      null,
      null,
    ],
    [rooms.roomAskMissingYou, 'Go on, even if one of your devices may be missing?', null, null],
    [
      rooms.roomAskMissingSeveral,
      'Go on, even if devices of 3 people may be missing?',
      null,
      'See who',
    ],
    [
      rooms.roomAskBackAndMissing,
      'Go on, even if a device Sam Reed (@sam.reed) removed could read along again?',
      null,
      'See who',
    ],
    [
      rooms.roomAskLeadsAndBack,
      'Should Carol Wynn (@carol.wynn) lead this group?',
      'Dana Okafor (@dana.okafor) leads it now. If you say yes, Carol Wynn decides who is in it. A device Sam Reed (@sam.reed) removed could read along again.',
      null,
    ],
  ])(
    'says that the devices of somebody are not as the group knew them, case %#',
    async (vm, question, means, see) => {
      await draw(<PrivateRoom vm={vm} />);
      expect(said()).toEqual([question, means, see, 'Yes', 'No']);
    },
  );

  it.each([
    [rooms.roomAskMissingSeveral, [], ['@sam.reed', '@test_river', '@test_maximiliana_abc']],
    [
      rooms.roomAskBackAndMissing,
      ['Removed devices', 'Devices may be missing'],
      ['@sam.reed', '@test_river', '@test_viewer'],
    ],
  ])('lists the people whose devices are meant, case %#', async (vm, headings, handles) => {
    await draw(<PrivateRoom vm={vm} />);
    press('messages.question-see');
    await vi.waitFor(() => {
      expect(screen.getAllByTestId('messages.question-person')).toHaveLength(handles.length);
    });
    const textsOf = (id: string): (string | null)[] =>
      screen.queryAllByTestId(id).map((one) => one.textContent);
    expect(textsOf('messages.question-group')).toEqual(headings);
    expect(textsOf('messages.question-device')).toEqual([]);
    for (const [at, handle] of handles.entries()) {
      expect(textsOf('messages.question-person')[at]).toContain(handle);
    }
  });

  it('asks nothing where it cannot say what a yes would change', async () => {
    await draw(<PrivateRoom vm={rooms.roomAskNothing} />);
    expect(said()).toEqual([null, null, null, null, null]);
    expect(screen.queryByTestId('messages.composer')).toBeNull();
    expect(screen.getByTestId('messages.composer-closed').textContent).toBe(
      "This chat can't be opened right now.",
    );
  });

  it('names the devices that this device has names for', async () => {
    await draw(<PrivateRoom vm={rooms.roomAskBackYou} />);
    press('messages.question-see');
    await vi.waitFor(() => {
      expect(screen.getByTestId('messages.question-group').textContent).toBe('Removed devices');
    });
    expect(screen.getAllByTestId('messages.question-device').map((one) => one.textContent)).toEqual(
      ['Old iPhone', 'Library computer'],
    );
  });

  it('shows everybody a yes is about, group by group', async () => {
    await draw(<PrivateRoom vm={rooms.roomAskLeadsAndMore} />);
    press('messages.question-see');
    await vi.waitFor(() => {
      expect(
        screen.getAllByTestId('messages.question-group').map((one) => one.textContent),
      ).toEqual(['Come in', 'Admins', 'No longer admins', 'No longer in the group']);
    });
    const people = screen.getAllByTestId('messages.question-person').map((one) => one.textContent);
    expect(people).toHaveLength(7);
    expect(people[0]).toContain('@sam.reed');
    expect(people[4]).toContain('Morgan Fixture');
    expect(people[4]).toContain('@test_viewer · You');
    expect(people[6]).toContain('Hidden person');
  });

  it('takes no press meant for the field, and answers what was on the screen', async () => {
    const [onYes, onNo] = [vi.fn(), vi.fn()];
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    const later = (ms: number): void => {
      vi.setSystemTime(Date.now() + ms);
    };
    try {
      const drawNext = await draw(
        <PrivateRoom vm={asking({ key: 'one', onYes, onNo }, rooms.roomAskComeIn)} />,
      );
      press('messages.question-yes');
      expect(onYes).not.toHaveBeenCalled();
      later(700);
      press('messages.question-yes');
      expect(onYes.mock.calls).toEqual([['one']]);
      // Somebody more is to come in while the question is read: it begins again.
      drawNext(<PrivateRoom vm={asking({ key: 'two', onYes, onNo }, rooms.roomAskComeInMany)} />);
      press('messages.question-yes');
      press('messages.question-no');
      expect(onYes).toHaveBeenCalledTimes(1);
      expect(onNo).not.toHaveBeenCalled();
      later(700);
      press('messages.question-no');
      expect(onNo.mock.calls).toEqual([['two']]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('leads back to the question after a no to who leads', async () => {
    await draw(<PrivateRoom vm={rooms.roomUndecided} />);
    expect(text()).toContain('New messages wait for your answer.');
    expect(screen.getByTestId('messages.answer').textContent).toBe('Answer');
  });

  it.each([
    [rooms.roomSealedLeaving, 'You are leaving this group.'],
    [rooms.roomSealedLeft, 'You are leaving this group.'],
    [rooms.roomSealedWaiting, 'Waiting'],
    [
      rooms.roomSealedNoRoom,
      'This group has no room for this device right now. It opens here once there is.',
    ],
  ])('closes the field and says why, case %#', async (vm, words) => {
    await draw(<PrivateRoom vm={vm} />);
    expect(screen.queryByTestId('messages.composer')).toBeNull();
    expect(screen.getByTestId('messages.composer-closed').textContent).toBe(words);
  });

  it.each([
    [rooms.roomSealedGone, 'You left'],
    [rooms.roomSealedTakenOut, 'You were removed'],
  ])(
    'keeps the texts of a group somebody is out of, to read or to delete: %#',
    async (vm, words) => {
      if (vm.status !== 'ready' || vm.data.access !== 'member') throw new Error('no page');
      const onDelete = vi.fn();
      await draw(<PrivateRoom vm={{ ...vm, data: { ...vm.data, onDelete } }} />);
      expect(screen.getByTestId('messages.composer-closed').textContent).toBe(words);
      expect(screen.getAllByTestId('messages.bubble').length).toBeGreaterThan(0);
      press('messages.menu');
      expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
        'End-to-end encrypted',
        'Delete conversation',
      ]);
      fireEvent.click(screen.getByRole('menuitem', { name: 'Delete conversation' }));
      expect(screen.getByTestId('messages.delete-dialog').textContent).toContain(
        'It is deleted for you. The others keep theirs.',
      );
      expect(onDelete).not.toHaveBeenCalled();
      press('messages.delete-confirm');
      expect(onDelete).toHaveBeenCalledTimes(1);
    },
  );

  it('offers no second "Leave group" to somebody who has left', async () => {
    await draw(<PrivateRoom vm={rooms.roomSealedLeft} />);
    press('messages.menu');
    expect(screen.queryByRole('menuitem', { name: 'Leave' })).toBeNull();
    expect(screen.getAllByRole('menuitem').length).toBeGreaterThan(0);
  });

  it('names nobody for an answered message that is not here', async () => {
    await draw(<PrivateRoom vm={rooms.roomSealedReplyGone} />);
    expect(text()).toContain('This message is not available.');
  });

  it('shows nothing of itself before the yes but its name, who invites and how many', async () => {
    const onNotNow = vi.fn();
    const { roomInvited: vm } = rooms;
    if (vm.status !== 'ready' || vm.data.access !== 'invited') throw new Error('not invited');
    await draw(<PrivateRoom vm={{ ...vm, data: { ...vm.data, onNotNow } }} />);
    const words = screen.getByTestId('messages.invited-room').textContent;
    for (const part of [
      'Neighbors for Cedar Bend',
      'Private group · 12 people',
      'Invited by Dana Okafor (@dana.okafor)',
    ]) {
      expect(words).toContain(part);
    }
    expect(screen.queryByTestId('messages.invited-means')).toBeNull();
    expect(screen.getByTestId('messages.invited-join').textContent).toBe('Join');
    press('messages.invited-not-now');
    expect(onNotNow).toHaveBeenCalledTimes(1);
    await draw(<PrivateRoom vm={rooms.roomInvitedFull} />);
    expect(text()).toContain('This group is full right now.');
  });

  it('says who let somebody in where that was not the one who invited, and asks once more', async () => {
    await draw(<PrivateRoom vm={rooms.roomInvitedLetIn} />);
    const words = screen.getByTestId('messages.invited-room').textContent;
    expect(words).toMatch(/Invited by Dana Okafor \(@dana\.okafor\)Let in by .+ \(@.+\)/);
    expect(screen.getByTestId('messages.invited-join')).toBeTruthy();
    expect(screen.getByTestId('messages.invited-not-now')).toBeTruthy();
  });

  it('calls a group without a signed name a group, and offers no Join into it', async () => {
    const vm = rooms.roomInvitedLetIn;
    if (vm.status !== 'ready' || vm.data.access !== 'invited') throw new Error('not invited');
    await draw(<PrivateRoom vm={{ ...vm, data: { ...vm.data, name: null, onJoin: null } }} />);
    expect(screen.getByTestId('messages.room-title').textContent).toBe('Group');
    expect(screen.queryByTestId('messages.invited-join')).toBeNull();
    expect(screen.getByTestId('messages.invited-not-now')).toBeTruthy();
  });

  it('asks about such a group without a name when it is reported', async () => {
    const report = {
      ...sealedFixtures.sealIn({}).report,
      target: { kind: 'group', name: '' },
    } as const;
    await draw(<PrivateRoom vm={member(sealedFixtures.sealIn({ report }))} />);
    expect(text()).not.toContain('Report ?');
    expect(screen.getByRole('alertdialog', { name: 'Report' })).toBeTruthy();
  });

  it('says who is not in the group, and leads from there to the question', async () => {
    await draw(<GroupSheet vm={groups.groupSealedNotIn} />);
    expect(text()).toContain('Not let in');
    expect(text()).toContain('Joining…');
    const onAnswer = vi.fn();
    await draw(<GroupSheet vm={{ ...groups.groupSealedNotInPerson, onAnswer }} />);
    expect(screen.getByTestId('messages.member-answer').textContent).toBe('Let in');
    press('messages.member-answer');
    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('messages.member-remove')).toBeTruthy();
    const { person } = groups.groupSealedNotInPerson;
    if (person === null) throw new Error('nobody');
    await draw(
      <GroupSheet
        vm={{ ...groups.groupSealedNotInPerson, person: { ...person, isDeclined: false } }}
      />,
    );
    expect(screen.getByTestId('messages.member-answer').textContent).toBe('Answer');
  });

  it('says who wants to leave, and shows the invited to those who lead alone', async () => {
    await draw(<GroupSheet vm={groups.groupSealedLeaving} />);
    expect(text()).toContain('Wants to leave');
    expect(screen.queryAllByTestId('messages.sent-invitation').length).toBeGreaterThan(0);
  });

  it('shows a member nobody who is only invited', async () => {
    await draw(<GroupSheet vm={groups.groupSealedMember} />);
    expect(text()).toContain('Wants to leave');
    expect(screen.queryByTestId('messages.sent-invitation')).toBeNull();
  });

  it('says when nobody new can be invited before tomorrow', async () => {
    await draw(<GroupSheet vm={groups.groupSealedDayFull} />);
    expect(screen.getByTestId('messages.day-full').textContent).toBe(
      'You can invite 50 new people a day. Invite more tomorrow.',
    );
  });

  it('offers to report one member, and only where the group is private', async () => {
    await draw(<GroupSheet vm={groups.groupSealedPerson} />);
    expect(screen.getByTestId('messages.member-report')).toBeTruthy();
    await draw(<GroupSheet vm={groups.groupPerson} />);
    expect(screen.queryByTestId('messages.member-report')).toBeNull();
  });
});

describe('deleting in a private chat', () => {
  it('says what goes from here and what the other person keeps', async () => {
    const onDeleteConversation = vi.fn();
    await draw(thread(threads.threadSealed, { onDeleteConversation }));
    await screen.findAllByTestId('messages.bubble');
    press('messages.menu');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete conversation' }));
    const dialog = await screen.findByTestId('messages.delete-dialog');
    expect(dialog.textContent).toContain('It is deleted for you. Dana Okafor keeps theirs.');
    const before = list.toEnd;
    press('messages.delete-confirm');
    expect(onDeleteConversation).toHaveBeenCalledOnce();
    await waitFor(() => {
      expect(screen.queryByTestId('messages.delete-dialog')).toBeNull();
    });
    // Where a text came in at that moment the chat stays, and the text is in view.
    expect(list.toEnd).toBe(before + 1);
  });

  it('says of a removed message nothing of a report that would hold it', async () => {
    await draw(
      <RemoveMessageDialog open={true} sealedWith="Dana" onCancel={vi.fn()} onConfirm={vi.fn()} />,
    );
    expect(screen.getByTestId('messages.remove-dialog').textContent).toContain(
      'It is removed for both of you. Dana may have read it already.',
    );
    expect(text()).not.toMatch(/report/i);
  });
});

describe('the list of chats', () => {
  it.each([
    ['sync', inboxes.inboxSealSync],
    ['added', inboxes.inboxSealAdded],
    ['replaced', inboxes.inboxSealReplaced],
    ['twoLists', inboxes.inboxSealTwoLists],
    ['wasReplaced', inboxes.inboxSealWasReplaced],
  ])('has one line at a time for %s', async (_name, vm) => {
    await draw(<InboxScreenView vm={vm} />);
    expect(screen.getAllByTestId('sealed.card')).toHaveLength(1);
  });

  it('reminds of the passkey in the same place', async () => {
    await draw(<KeepCardPreview vm={keepCardFixtures.keepChats} list={inboxes.inboxReady} />);
    expect(screen.getAllByTestId('unlock.card')).toHaveLength(1);
    expect(screen.queryByTestId('sealed.card')).toBeNull();
    expect(text()).toContain("Don't lose your chats");
  });

  it('has the locked chats in the place of the rows, and nowhere that there are none', async () => {
    await draw(
      <LockedChatsPreview vm={lockedChatsFixtures.lockedChats} list={inboxes.inboxEmpty} />,
    );
    expect(screen.getByTestId('unlock.open')).toBeTruthy();
    expect(text()).not.toMatch(/No chats/i);
  });

  it('says once that messages are missing', async () => {
    await draw(<InboxScreenView vm={inboxes.inboxSealMissing} />);
    expect(screen.getByTestId('messages.missing').textContent).toContain(
      'Some of your messages may be missing.',
    );
  });

  it('says in one line, with nothing to press, that not everything is backed up', async () => {
    await draw(<InboxScreenView vm={inboxes.inboxSealNotBackedUp} />);
    const line = screen.getByTestId('messages.not-backed-up');
    expect(line.textContent).toBe('Not everything is backed up.');
    expect(line.parentElement?.querySelector('button')).toBeNull();
  });

  it('names no other device while none can be connected', async () => {
    await draw(<InboxScreenView vm={inboxes.inboxSealSync} />);
    const card = screen.getByTestId('sealed.card').textContent;
    expect(card).toContain("Your earlier chats can't be opened here.");
    expect(card).toContain('Start over');
    expect(text()).not.toMatch(/other device|Sync/);
  });

  it('says that the chats are on their way, and never that there are none', async () => {
    await draw(<InboxScreenView vm={inboxes.inboxSealArriving} />);
    expect(screen.getByTestId('messages.arriving').textContent).toBe('Getting your chats');
    await draw(<InboxScreenView vm={inboxes.inboxSealArrivingFirst} />);
    expect(text()).toContain('Getting your chats');
    expect(text()).not.toMatch(/No chats/i);
    expect(screen.queryByTestId('messages.empty-explore')).toBeNull();
    expect(screen.queryByTestId('messages.empty-new')).toBeNull();
    expect(screen.queryByRole('heading', { name: /Getting your chats/ })).toBeNull();
  });

  it('says nothing where private chats add nothing', async () => {
    await draw(<InboxScreenView vm={inboxes.inboxReady} />);
    expect(screen.queryByTestId('sealed.card')).toBeNull();
  });
});
