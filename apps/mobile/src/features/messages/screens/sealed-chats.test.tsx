import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { ComponentProps, ReactElement } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { loadSealedParts, loadUnlockParts } from '@/features/sealed';
import { keepCardFixtures, lockedChatsFixtures, sealedFixtures } from '@/features/sealed/fixtures';
import { NowOverrideContext } from '@/lib/now';
import { renderWithProviders, setViewport } from '@/test/render';

import { GroupSheet } from '../components/group-sheet';
import { loadChatParts, loadInboxParts } from '../components/ready-parts';
import { RemoveMessageDialog } from '../components/thread-dialogs';
import type * as threadList from '../components/thread-list';
import * as groups from '../view-models/group.fixtures';
import * as inboxes from '../view-models/inbox.fixtures';
import * as rooms from '../view-models/room.fixtures';
import type { RoomMember, RoomViewModel } from '../view-models/room.types';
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
  await Promise.all([loadChatParts(), loadInboxParts(), loadSealedParts(), loadUnlockParts()]);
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
