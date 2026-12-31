import { describe, expect, it } from 'vitest';

import { LONG_TEXT } from '@/lib/view-models/__fixtures__/long-text';

import { messageIdTime } from './thread.build';
import * as threadFixtures from './thread.fixtures';
import type { ThreadViewModel } from './thread.types';

const NAMES = [
  'threadLoading',
  'threadActive',
  'threadAllUnknown',
  'threadNew',
  'threadNewActive',
  'threadRequestIncoming',
  'threadRequestOutgoing',
  'threadAwaitingReply',
  'threadBlocked',
  'threadPaused',
  'threadSuspended',
  'threadPending',
  'threadFailed',
  'threadPhotoProcessing',
  'threadPhotoBlocked',
  'threadPhoto',
  'threadFiles',
  'threadRemoved',
  'threadCollapsed',
  'threadRevealed',
  'threadSharedKinds',
  'threadShares',
  'threadSharedUnavailable',
  'threadSharing',
  'threadAttachment',
  'threadAttachmentWords',
  'threadDraft',
  'threadLongDraft',
  'threadMany',
  'threadAttachmentUploading',
  'threadAttachmentFailed',
  'threadLinks',
  'threadMuted',
  'threadOlderLoading',
  'threadOlderFailed',
  'threadLongText',
  'threadNotFound',
  'threadError',
  'threadOffline',
  'threadStale',
  'threadHelpWaiting',
  'threadHelpReplied',
  'threadHelpCandidate',
  'threadSealed',
  'threadSealedFiles',
  'threadSealedFilesSending',
  'threadSealedFilesFailed',
  'threadSealedFilesNotPlain',
  'threadSealedFilesOpening',
  'threadSealedFilesAsk',
  'threadSealedLines',
  'threadSealedNotSent',
  'threadSealedOld',
  'threadSealedShares',
  'threadOnlyRead',
  'threadNewUnavailable',
  'threadSealedDetails',
  'threadSealedDetailsBrowser',
  'threadSealedDetailsChanged',
  'threadSealedCompare',
  'threadSealedCompareScan',
  'threadSealedComparing',
  'threadSealedDiffers',
  'threadSealedNotLinked',
  'threadSealedStopped',
  'threadSealedNotInChat',
  'threadSealedOutdated',
  'threadSealedReport',
  'threadSealedReportFailed',
  'threadSealedRequest',
];

// Every key of the API's shapes is present, null where nothing is known.
const CONVERSATION_KEYS = [
  'id',
  'other',
  'state',
  'muted',
  'unread',
  'lastReadId',
  'otherLastReadId',
  'canSend',
  'requestMessagesLeft',
  'linksClickable',
  'unverifiedCandidate',
  'lastMessage',
  'createdAt',
];
const MESSAGE_KEYS = [
  'id',
  'conversationId',
  'senderId',
  'isOwn',
  'status',
  'collapsed',
  'removed',
  'body',
  'attachment',
  'photo',
  'shared',
  'createdAt',
];

function all(): [string, ThreadViewModel][] {
  return Object.entries(threadFixtures);
}

function dataOf(vm: ThreadViewModel) {
  if (vm.status !== 'ready') throw new Error(`expected ready, got ${vm.status}`);
  return vm.data;
}

describe('the thread fixtures', () => {
  it('exports exactly the named fixtures', () => {
    expect(Object.keys(threadFixtures).sort()).toEqual([...NAMES].sort());
  });

  it('hold every key of the API shapes, each message id holding its time', () => {
    for (const [, vm] of all()) {
      if (vm.status !== 'ready') continue;
      const { conversation, messages, zone } = vm.data;
      expect(zone).toBe('America/New_York');
      if (conversation !== null) {
        expect(Object.keys(conversation).sort()).toEqual([...CONVERSATION_KEYS].sort());
      }
      for (const item of messages.items) {
        expect(Object.keys(item.message).sort()).toEqual([...MESSAGE_KEYS].sort());
        expect(messageIdTime(item.message.id)).toBe(item.message.createdAt);
        expect(item.message.createdAt.startsWith('2026-11-16T')).toBe(true);
      }
    }
  });

  it('the reference thread: two stamps and "Seen" under the last message', () => {
    const data = dataOf(threadFixtures.threadActive);
    const items = data.messages.items;
    expect(items).toHaveLength(6);
    const [first, second] = items;
    const gap =
      Date.parse(second?.message.createdAt ?? '') - Date.parse(first?.message.createdAt ?? '');
    expect(gap).toBeGreaterThan(30 * 60_000);
    expect(data.seenMessageId).toBe(items[5]?.message.id);
    expect(items[3]?.message.shared?.type).toBe('office');
    expect(items[3]?.sharedHref).toBe('/office/zz-city-of-alder-city-council-ward-3');
    expect(items.every((item) => item.enter === null)).toBe(true);
  });

  it('the screen states', () => {
    expect(dataOf(threadFixtures.threadNew)).toMatchObject({
      conversation: null,
      startMode: 'request',
      composer: { mode: 'open', canAttach: false, linksAllowed: false },
    });
    expect(dataOf(threadFixtures.threadRequestIncoming).composer.mode).toBe('request');
    expect(dataOf(threadFixtures.threadAwaitingReply).composer.closedReason).toBe('awaiting_reply');
    expect(dataOf(threadFixtures.threadBlocked).composer.closedReason).toBe('not_allowed');
    expect(dataOf(threadFixtures.threadPaused).composer).toMatchObject({
      closedReason: 'dms_paused',
      pausedMessage: null,
    });
    expect(dataOf(threadFixtures.threadPending).messages.items.at(-1)?.local).toBe('pending');
    expect(
      dataOf(threadFixtures.threadFailed)
        .messages.items.slice(-2)
        .map((item) => item.failureCode),
    ).toEqual(['awaiting_reply', null]);
    expect(dataOf(threadFixtures.threadCollapsed).messages.items[0]?.onReveal).not.toBeNull();
    expect(dataOf(threadFixtures.threadRevealed).messages.items[0]).toMatchObject({
      revealed: true,
      onReveal: null,
    });
    expect(dataOf(threadFixtures.threadAttachmentFailed).toast).toEqual({
      seq: 1,
      kind: 'attachment',
      notice: 'onlyOne',
    });
    const long = dataOf(threadFixtures.threadLongText);
    expect(Array.from(long.messages.items[0]?.message.body ?? '')).toHaveLength(2_000);
    expect(long.other.user.name).toBe(LONG_TEXT.personName);
    expect(long.other.user.handle).toBe(LONG_TEXT.handle);
    expect(threadFixtures.threadStale).toMatchObject({ status: 'ready', stale: true });
  });

  it('the help threads', () => {
    const waiting = dataOf(threadFixtures.threadHelpWaiting);
    expect(waiting.other.user.handle).toBe('test_rivera');
    expect(waiting.unverifiedCandidate).toBe(true);
    expect(waiting.conversation).toMatchObject({
      state: 'active',
      canSend: false,
      linksClickable: false,
      unverifiedCandidate: true,
    });
    expect(waiting.composer).toMatchObject({
      mode: 'closed',
      closedReason: 'awaiting_reply',
      linksAllowed: false,
    });
    expect(waiting.messages.items.map((item) => [item.message.isOwn, item.message.body])).toEqual([
      [true, "I'd like to help with your campaign"],
    ]);

    const replied = dataOf(threadFixtures.threadHelpReplied);
    expect(replied.unverifiedCandidate).toBe(true);
    expect(replied.conversation).toMatchObject({ canSend: true, linksClickable: false });
    expect(replied.composer).toMatchObject({
      mode: 'open',
      closedReason: null,
      linksAllowed: false,
    });
    const reply = replied.messages.items.at(-1)?.message;
    expect(reply?.isOwn).toBe(false);
    expect(reply?.body).toContain('https://example.test/volunteer');

    const candidate = dataOf(threadFixtures.threadHelpCandidate);
    expect(candidate.other.user.handle).toBe('test_ames');
    expect(candidate.unverifiedCandidate).toBe(false);
    expect(candidate.conversation).toMatchObject({ canSend: true, linksClickable: true });
    expect(candidate.composer).toMatchObject({ mode: 'open', linksAllowed: true });
    expect(candidate.messages.items.map((item) => [item.message.isOwn, item.message.body])).toEqual(
      [[false, "I'd like to help with your campaign"]],
    );
  });
});
