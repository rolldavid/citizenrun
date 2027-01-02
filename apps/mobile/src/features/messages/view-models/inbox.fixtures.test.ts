import { describe, expect, it } from 'vitest';

import { chatOf } from './chat-paths';
import * as inboxFixtures from './inbox.fixtures';
import type { InboxViewModel } from './inbox.types';

function dataOf(vm: InboxViewModel) {
  if (vm.status !== 'ready') throw new Error(`expected ready, got ${vm.status}`);
  return vm.data;
}

const READY = [
  inboxFixtures.inboxReady,
  inboxFixtures.inboxHelpThread,
  inboxFixtures.inboxEmpty,
  inboxFixtures.inboxDms,
  inboxFixtures.inboxGroupsEmpty,
  inboxFixtures.inboxDiscussionsEmpty,
  inboxFixtures.inboxFilterLoading,
  inboxFixtures.inboxFilterFailed,
  inboxFixtures.inboxSoon,
  inboxFixtures.inboxSoonEmpty,
  inboxFixtures.inboxSoonGroups,
  inboxFixtures.inboxSoonDiscussions,
  inboxFixtures.inboxJoinsPaused,
  inboxFixtures.inboxExpanded,
  inboxFixtures.inboxLongNames,
  inboxFixtures.inboxLongText,
  inboxFixtures.inboxStale,
  inboxFixtures.inboxAsked,
  inboxFixtures.inboxInvited,
  inboxFixtures.inboxInvitedLongText,
];

describe('the inbox fixtures', () => {
  it('exports exactly the named fixtures', () => {
    expect(Object.keys(inboxFixtures).sort()).toEqual(
      [
        'inboxLoading',
        'inboxReady',
        'inboxHelpThread',
        'inboxEmpty',
        'inboxDms',
        'inboxGroupsEmpty',
        'inboxDiscussionsEmpty',
        'inboxFilterLoading',
        'inboxFilterFailed',
        'inboxSoon',
        'inboxSoonEmpty',
        'inboxSoonGroups',
        'inboxSoonDiscussions',
        'inboxJoinsPaused',
        'inboxSealSync',
        'inboxSealAsks',
        'inboxSealAsksBusy',
        'inboxSealAsksFailed',
        'inboxSealAsksRefused',
        'inboxSealAsksRefusedFailed',
        'inboxSealAsksTwice',
        'inboxSealAdded',
        'inboxSealAddedPhone',
        'inboxSealAddedRemoving',
        'inboxSealAddedRemoved',
        'inboxSealAddedLeaving',
        'inboxSealAddedLeavingHour',
        'inboxSealAddedLeavingNow',
        'inboxSealReplaced',
        'inboxSealStartsOver',
        'inboxSealTwoLists',
        'inboxSealWasReplaced',
        'inboxSealArriving',
        'inboxSealArrivingFirst',
        'inboxSealMissing',
        'inboxSealNotBackedUp',
        'inboxFresh',
        'inboxFreshBusy',
        'inboxFreshBroken',
        'inboxExpanded',
        'inboxLongNames',
        'inboxLongText',
        'inboxError',
        'inboxOffline',
        'inboxStale',
        'inboxAsked',
        'inboxInvited',
        'inboxInvitedAnswering',
        'inboxInvitedLoading',
        'inboxInvitedFailed',
        'inboxInvitedLongText',
      ].sort(),
    );
  });

  it('links each row to its thread', () => {
    for (const vm of READY) {
      const data = dataOf(vm);
      for (const { thread, href } of data.chats.list.items) {
        expect(chatOf(href)).toEqual({ kind: thread.kind, id: thread.id });
      }
    }
  });

  it('dates no message after 2026-11-16', () => {
    for (const vm of READY) {
      const moved = dataOf(vm).chats.list.items.map(({ thread }) => thread.activityAt);
      expect(moved.every((at) => at < '2026-11-17')).toBe(true);
      // The newest activity stands first.
      expect(moved).toEqual([...moved].sort().reverse());
    }
  });

  it('draws the states the screens name', () => {
    const ready = dataOf(inboxFixtures.inboxReady);
    const chats = ready.chats.list.items.map(({ thread }) => thread);
    expect(chats.map(({ kind }) => kind)).toEqual([
      'discussion',
      'dm',
      'group',
      'dm',
      'discussion',
      'group',
      'discussion',
    ]);
    expect(chats.filter(({ unread }) => unread)).toHaveLength(2);
    expect(chats.filter(({ muted }) => muted)).toHaveLength(1);
    expect(dataOf(inboxFixtures.inboxDms).chats.list.items).toHaveLength(2);
    expect(dataOf(inboxFixtures.inboxExpanded).selectedId).toBe(chats[1]?.id);
    const asked = dataOf(inboxFixtures.inboxAsked).chats.list.items;
    expect(asked).toHaveLength(9);
    expect(asked.filter(({ isHidden }) => isHidden === true)).toHaveLength(1);
    const help = dataOf(inboxFixtures.inboxHelpThread).chats.list.items;
    expect(help).toHaveLength(8);
    expect(help.slice(1)).toEqual(ready.chats.list.items);
    expect(help[0]?.thread).toMatchObject({
      kind: 'dm',
      title: 'Rivera Fixture',
      preview: { own: true, text: "I'd like to help with your campaign" },
    });
    const long = dataOf(inboxFixtures.inboxLongNames).chats.list.items;
    expect(long[0]?.thread.title).toHaveLength(60);
    expect(Array.from(long[0]?.thread.preview?.text ?? '')).toHaveLength(140);
    expect(inboxFixtures.inboxStale.status === 'ready' && inboxFixtures.inboxStale.stale).toBe(
      true,
    );
  });
});
