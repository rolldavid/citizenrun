import { UserSummarySchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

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
  inboxFixtures.inboxPaused,
  inboxFixtures.inboxPicker,
  inboxFixtures.inboxPickerSharing,
  inboxFixtures.inboxPickerLoading,
  inboxFixtures.inboxPickerEmpty,
  inboxFixtures.inboxExpanded,
  inboxFixtures.inboxLongNames,
  inboxFixtures.inboxLongText,
  inboxFixtures.inboxStale,
  inboxFixtures.requestsReady,
  inboxFixtures.requestsEmpty,
  inboxFixtures.requestsLongText,
  inboxFixtures.requestsStale,
];

describe('the inbox fixtures', () => {
  it('exports exactly the named fixtures', () => {
    expect(Object.keys(inboxFixtures).sort()).toEqual(
      [
        'inboxLoading',
        'inboxReady',
        'inboxHelpThread',
        'inboxEmpty',
        'inboxPaused',
        'inboxPicker',
        'inboxPickerSharing',
        'inboxPickerLoading',
        'inboxPickerEmpty',
        'inboxExpanded',
        'inboxLongNames',
        'inboxLongText',
        'inboxError',
        'inboxOffline',
        'inboxStale',
        'requestsLoading',
        'requestsReady',
        'requestsEmpty',
        'requestsLongText',
        'requestsError',
        'requestsOffline',
        'requestsStale',
      ].sort(),
    );
  });

  it('holds users of the API shape and links each row to its thread', () => {
    for (const vm of READY) {
      const data = dataOf(vm);
      for (const entry of data.conversations.items) {
        expect(UserSummarySchema.parse(entry.conversation.other)).toEqual(entry.conversation.other);
        expect(entry.href).toBe(`/messages/${entry.conversation.id}`);
        expect(entry.conversation.other.avatar).toBeNull();
      }
      for (const entry of [...data.picker.recent, ...data.picker.results]) {
        expect(UserSummarySchema.parse(entry.user)).toEqual(entry.user);
        expect(entry.onToggleFollow).toBeNull();
      }
    }
  });

  it('dates no message after 2026-11-16', () => {
    for (const vm of READY) {
      for (const entry of dataOf(vm).conversations.items) {
        const sent = entry.conversation.lastMessage?.createdAt ?? entry.conversation.createdAt;
        expect(sent < '2026-11-17').toBe(true);
      }
    }
  });

  it('draws the states the screens name', () => {
    const ready = dataOf(inboxFixtures.inboxReady);
    expect(ready.conversations.items).toHaveLength(5);
    expect(ready.conversations.items.filter((e) => e.conversation.unread)).toHaveLength(1);
    expect(ready.conversations.items.filter((e) => e.conversation.muted)).toHaveLength(1);
    expect(ready.picker.open).toBe(false);
    expect(dataOf(inboxFixtures.inboxPaused).dmsOpen.enabled).toBe(false);
    expect(dataOf(inboxFixtures.inboxExpanded).selectedId).toBe(
      ready.conversations.items[0]?.conversation.id,
    );
    expect(dataOf(inboxFixtures.inboxPicker).picker.recent).toHaveLength(3);
    const sharing = dataOf(inboxFixtures.inboxPickerSharing).picker;
    expect(sharing.sharing?.type).toBe('office');
    expect(sharing.results).toHaveLength(2);
    const requests = dataOf(inboxFixtures.requestsReady).conversations.items;
    expect(requests.every((e) => e.conversation.state === 'request_incoming')).toBe(true);
    expect(requests.every((e) => !e.conversation.linksClickable)).toBe(true);
    expect(requests.some((e) => e.conversation.lastMessage?.hidden === true)).toBe(true);
    const help = dataOf(inboxFixtures.inboxHelpThread).conversations.items;
    expect(help).toHaveLength(6);
    expect(help.slice(1)).toEqual(ready.conversations.items);
    expect(help[0]?.conversation).toMatchObject({
      state: 'active',
      unverifiedCandidate: true,
      other: { handle: 'test_rivera', name: 'Rivera Fixture' },
      lastMessage: { isOwn: true, preview: "I'd like to help with your campaign" },
    });
    const long = dataOf(inboxFixtures.inboxLongNames).conversations.items;
    expect(long[0]?.conversation.other.name).toHaveLength(60);
    expect(long[0]?.conversation.other.handle).toHaveLength(30);
    expect(Array.from(long[0]?.conversation.lastMessage?.preview ?? '')).toHaveLength(140);
    expect(inboxFixtures.inboxStale.status === 'ready' && inboxFixtures.inboxStale.stale).toBe(
      true,
    );
  });
});
