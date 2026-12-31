import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { loadSealedParts } from '@/features/sealed';
import { sealedFixtures } from '@/features/sealed/fixtures';
import { NowOverrideContext } from '@/lib/now';
import { renderWithProviders, setViewport } from '@/test/render';

import { GroupSheet } from '../components/group-sheet';
import { loadChatParts, loadInboxParts } from '../components/ready-parts';
import { RemoveMessageDialog } from '../components/thread-dialogs';
import * as groups from '../view-models/group.fixtures';
import * as inboxes from '../view-models/inbox.fixtures';
import * as rooms from '../view-models/room.fixtures';
import type { RoomMember, RoomQuestion, RoomViewModel } from '../view-models/room.types';
import * as threads from '../view-models/thread.fixtures';
import type { ThreadReady, ThreadViewModel } from '../view-models/thread.types';

import { InboxScreenView } from './inbox-screen';
import { RoomScreenView } from './room-screen';
import { ThreadScreenView } from './thread-screen';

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

const NOW = new Date('2026-11-16T17:00:00.000Z');

async function draw(view: ReactElement): Promise<void> {
  cleanup();
  setViewport(390, 844);
  renderWithProviders(
    <NowOverrideContext.Provider value={NOW}>{view}</NowOverrideContext.Provider>,
  );
  await act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
  });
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
  await Promise.all([loadChatParts(), loadInboxParts(), loadSealedParts()]);
});

describe('a private chat of two', () => {
  it('looks as any other, with its lock first in the menu', async () => {
    const onDetails = vi.fn();
    await draw(thread(threads.threadActive));
    await screen.findAllByTestId('messages.bubble');
    const plain = text();
    await draw(thread(threads.threadSealed, { seal: sealedFixtures.sealIn({ onDetails }) }));
    await screen.findAllByTestId('messages.bubble');
    expect(text()).toBe(plain);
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
    expect(text()).toContain(
      'The messages above are from before chats were private. They can only be read.',
    );
    expect(await screen.findByTestId('messages.composer')).toBeTruthy();
  });

  it('draws a shared page by its kind and its address, with the name in the words', async () => {
    await draw(<ThreadScreenView vm={threads.threadSealedShares} />);
    const card = (name: string) =>
      screen.getAllByTestId('messages.shared').find((one) => one.textContent.includes(name));
    expect(card('An office')?.getAttribute('href')).toMatch(/^\/office\/[0-9a-f-]{36}$/);
    expect(card('A person')?.getAttribute('href')).toMatch(/^\/c\/[0-9a-f-]{36}$/);
    expect(text()).toContain('City Council, Ward 3');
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
    expect(text()).toContain('Dana set up private chats on a new device.');
    const button = screen.getByRole('button', { name: 'Compare with Dana' });
    fireEvent.click(button);
    expect(onCompare).toHaveBeenCalledTimes(1);
  });

  it('gives each message its word', async () => {
    await draw(thread(threads.threadSealedLines));
    for (const said of [
      'Waiting to send',
      "This message can't be shown on this device.",
      'Encryption restarted',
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
      "A message from a device that can't be confirmed is not shown.",
      'The time on this device may be wrong.',
      "Dana's devices can't be confirmed. Ask them in person.",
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

  it('gives way to a line where this device cannot take part', async () => {
    await draw(<ThreadScreenView vm={threads.threadSealedNotLinked} />);
    expect(screen.queryByTestId('messages.composer')).toBeNull();
    expect(screen.getByTestId('messages.sync').textContent).toBe('Sync');
    await draw(<ThreadScreenView vm={threads.threadSealedStopped} />);
    expect(text()).toContain('This chat has stopped.');
    await draw(<ThreadScreenView vm={threads.threadSealedNotInChat} />);
    expect(text()).toContain('Open the chat on your other device once.');
    expect(screen.queryByTestId('messages.sync')).toBeNull();
  });

  it('answers a first message with Accept, Block or Report', async () => {
    const onReport = vi.fn();
    const onOpen = vi.fn();
    const data = threadData(threads.threadSealedRequest);
    await draw(
      thread(threads.threadSealedRequest, {
        seal: sealedFixtures.sealIn({ onReport }),
        block: { ...data.block, onOpen },
      }),
    );
    expect(screen.queryByTestId('messages.request-decline')).toBeNull();
    press('messages.request-report');
    press('messages.request-block');
    expect(onReport).toHaveBeenCalledTimes(1);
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
    expect(text()).toContain(
      'We are told which account you reported, never what was written. Dana Okafor is blocked as well.',
    );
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
    await draw(<RoomScreenView vm={rooms.roomSealed} />);
    expect(text()).toContain('Waiting to send');
    expect(screen.getByTestId('messages.note-compare')).toBeTruthy();
    press('messages.menu');
    expect(screen.getAllByRole('menuitem')[0]?.textContent).toBe('End-to-end encrypted');
  });

  it('is reported as a group, and left', async () => {
    const onReport = vi.fn();
    await draw(<RoomScreenView vm={member(sealedFixtures.sealIn({ onReport }))} />);
    press('messages.menu');
    fireEvent.click(screen.getByRole('menuitem', { name: /Report/ }));
    await vi.waitFor(() => {
      expect(onReport).toHaveBeenCalledTimes(1);
    });
    await draw(<RoomScreenView vm={rooms.roomSealedReport} />);
    expect(text()).toContain('Report Neighbors for Cedar Bend?');
    expect(screen.getByTestId('sealed.report-confirm').textContent).toBe('Report and leave');
  });

  const asking = (question: Partial<RoomQuestion>, vm = rooms.roomAskComesIn): RoomViewModel => {
    if (vm.status !== 'ready' || vm.data.access !== 'member' || !vm.data.question) {
      throw new Error('asks nothing');
    }
    return { ...vm, data: { ...vm.data, question: { ...vm.data.question, ...question } } };
  };

  it.each([
    [
      rooms.roomAskComesIn,
      'Let Sam Reed (@sam.reed) into this group?',
      'They can read new messages.',
      'Let in',
      "Don't",
    ],
    [
      rooms.roomAskAdmin,
      'Make Sam Reed (@sam.reed) an admin?',
      'Admins can invite and remove people.',
      'Make admin',
      "Don't",
    ],
    [
      rooms.roomAskLeads,
      'Should Carol Wynn (@carol.wynn) lead this group?',
      'Dana Okafor (@dana.okafor) leads it now. If you say yes, Carol Wynn decides who is in it.',
      'Yes',
      'No',
    ],
    [
      rooms.roomAskLeadsAndIn,
      'Should Carol Wynn (@carol.wynn) lead this group?',
      'Dana Okafor (@dana.okafor) leads it now. If you say yes, Carol Wynn decides who is in it. Sam Reed (@sam.reed) comes in as well.',
      'Yes',
      'No',
    ],
    [
      rooms.roomAskLeadsYou,
      'Should you lead this group?',
      'Dana Okafor (@dana.okafor) leads it now. If you say yes, you decide who is in it.',
      'Yes',
      'No',
    ],
  ])(
    'asks one question in the place of the field, case %#',
    async (vm, question, means, yes, no) => {
      await draw(<RoomScreenView vm={vm} />);
      expect(screen.queryByTestId('messages.composer')).toBeNull();
      expect(screen.getByTestId('messages.question-asked').textContent).toBe(question);
      expect(screen.getByTestId('messages.question-means').textContent).toBe(means);
      expect(screen.getByTestId('messages.question-yes').textContent).toBe(yes);
      expect(screen.getByTestId('messages.question-no').textContent).toBe(no);
    },
  );

  it('takes no press that was meant for the field, and then one for each answer', async () => {
    const [onYes, onNo] = [vi.fn(), vi.fn()];
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    try {
      await draw(<RoomScreenView vm={asking({ onYes, onNo })} />);
      press('messages.question-yes');
      expect(onYes).not.toHaveBeenCalled();
      vi.setSystemTime(NOW.getTime() + 1_000);
      press('messages.question-yes');
      press('messages.question-no');
      expect([onYes.mock.calls.length, onNo.mock.calls.length]).toEqual([1, 1]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('leads back to the question after a no to who leads', async () => {
    await draw(<RoomScreenView vm={rooms.roomUndecided} />);
    expect(text()).toContain('New messages wait for your answer.');
    expect(screen.getByTestId('messages.answer').textContent).toBe('Answer');
  });

  it('offers to report one member, and only where the group is private', async () => {
    await draw(<GroupSheet vm={groups.groupSealedPerson} />);
    expect(screen.getByTestId('messages.member-report')).toBeTruthy();
    await draw(<GroupSheet vm={groups.groupPerson} />);
    expect(screen.queryByTestId('messages.member-report')).toBeNull();
  });
});

describe('deleting in a private chat', () => {
  it('says what goes from the own devices and what the other person keeps', async () => {
    const onDeleteConversation = vi.fn();
    await draw(thread(threads.threadSealed, { onDeleteConversation }));
    await screen.findAllByTestId('messages.bubble');
    press('messages.menu');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete conversation' }));
    const dialog = await screen.findByTestId('messages.delete-dialog');
    expect(dialog.textContent).toContain(
      'Its messages and files are deleted from all your devices and your recovery copy. Dana Okafor keeps theirs.',
    );
    press('messages.delete-confirm');
    expect(onDeleteConversation).toHaveBeenCalledOnce();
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
    ['recovery', inboxes.inboxSealRecovery],
  ])('has one line at a time for %s', async (_name, vm) => {
    await draw(<InboxScreenView vm={vm} />);
    expect(screen.getAllByTestId('sealed.card')).toHaveLength(1);
  });

  it('says that the chats are on their way, and never that there are none', async () => {
    await draw(<InboxScreenView vm={inboxes.inboxSealArriving} />);
    expect(screen.getByTestId('messages.arriving').textContent).toBe(
      'Getting your chats from your other device',
    );
    await draw(<InboxScreenView vm={inboxes.inboxSealArrivingFirst} />);
    expect(text()).toContain('Getting your chats from your other device');
    expect(text()).not.toMatch(/No chats/i);
    // A line on the way, and no other way on beside writing to somebody.
    expect(screen.queryByTestId('messages.empty-explore')).toBeNull();
    expect(screen.getByTestId('messages.empty-new')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: /Getting your chats/ })).toBeNull();
  });

  it('says nothing where private chats add nothing', async () => {
    await draw(<InboxScreenView vm={inboxes.inboxReady} />);
    expect(screen.queryByTestId('sealed.card')).toBeNull();
  });
});
