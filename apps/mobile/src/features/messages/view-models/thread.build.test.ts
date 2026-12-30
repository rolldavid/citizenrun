import type {
  ConversationView,
  MessageView,
  PersonSummary,
  SharedItem,
  UserSummary,
} from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { fixturePost, fixtureUser } from '@/lib/view-models/__fixtures__/social';

import type { MessagePage } from '../data/use-thread';

import {
  closedComposer,
  composerState,
  confirmedMessages,
  messageIdTime,
  parseThreadRoute,
  readCandidate,
  seenMessageIdFor,
  shareDecision,
  sharedHrefFor,
  threadMessages,
  unverifiedCandidateOf,
} from './thread.build';
import type { ThreadBinders } from './thread.build';

const UUID = '01890000-0000-7000-8000-0000000049ab';
const VIEWER = '01890000-0000-7000-8000-000000004901';
const OTHER = fixtureUser({ id: '01890000-0000-7000-8000-000000004902', handle: 'test_other' });
const CONVERSATION = '01890000-0000-7000-8000-000000004903';

/** A version 7 id for minute `n` after a fixed instant; ids order by `n`. */
function idAt(n: number): string {
  const hex = (Date.parse('2026-11-16T12:00:00.000Z') + n * 60_000).toString(16).padStart(12, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-7000-8000-000000004900`;
}

function message(n: number, fields: Partial<MessageView> = {}): MessageView {
  const id = idAt(n);
  return {
    id,
    conversationId: CONVERSATION,
    senderId: fields.isOwn === false ? OTHER.id : VIEWER,
    isOwn: true,
    status: 'sent',
    collapsed: false,
    removed: false,
    body: `fixture ${String(n)}`,
    photo: null,
    shared: null,
    createdAt: new Date(Date.parse('2026-11-16T12:00:00.000Z') + n * 60_000).toISOString(),
    ...fields,
  };
}

function theirs(n: number, fields: Partial<MessageView> = {}): MessageView {
  return message(n, { isOwn: false, senderId: OTHER.id, ...fields });
}

function conversation(fields: Partial<ConversationView> = {}): ConversationView {
  return {
    id: CONVERSATION,
    other: OTHER,
    state: 'active',
    muted: false,
    unread: false,
    lastReadId: null,
    otherLastReadId: null,
    canSend: true,
    requestMessagesLeft: null,
    linksClickable: true,
    unverifiedCandidate: false,
    lastMessage: null,
    createdAt: '2026-11-16T11:00:00.000Z',
    ...fields,
  };
}

function binders(): ThreadBinders & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    reveal: (id) => calls.push(`reveal ${id}`),
    remove: (id) => calls.push(`remove ${id}`),
    report: (id) => calls.push(`report ${id}`),
  };
}

function thread(
  confirmed: readonly MessageView[],
  options: {
    revealed?: ReadonlySet<string>;
    bind?: ThreadBinders;
  } = {},
) {
  return threadMessages({
    confirmed,
    revealed: options.revealed ?? new Set(),
    bind: options.bind ?? binders(),
  });
}

const FLAGS = { suspended: false, dmsOpen: { enabled: true, message: null }, uploadsOpen: true };

describe('thread rules', () => {
  it('route parsing', () => {
    expect(parseThreadRoute(UUID)).toEqual({ kind: 'conversation', id: UUID });
    expect(parseThreadRoute(UUID.toUpperCase())).toEqual({ kind: 'conversation', id: UUID });
    expect(parseThreadRoute(`to-${UUID}`)).toEqual({ kind: 'newPair', userId: UUID });
    expect(parseThreadRoute(`to-${UUID.toUpperCase()}`)).toEqual({ kind: 'newPair', userId: UUID });
    expect(parseThreadRoute('to-abc')).toEqual({ kind: 'invalid' });
    expect(parseThreadRoute('abc')).toEqual({ kind: 'invalid' });
    expect(parseThreadRoute('requests')).toEqual({ kind: 'invalid' });
  });

  it('id time', () => {
    // 0x019a89f62000 milliseconds after the epoch is 2025-11-16T00:00:00.000Z.
    expect(messageIdTime('019a89f6-2000-7a1b-9c2d-3e4f5a6b7c8d')).toBe('2025-11-16T00:00:00.000Z');
    expect(messageIdTime(idAt(5))).toBe('2026-11-16T12:05:00.000Z');
  });

  it('composer state', () => {
    const active = conversation();
    const rows: [Parameters<typeof composerState>[0], string, string | null][] = [
      // 1: a suspended viewer only reads
      [
        {
          ...FLAGS,
          suspended: true,
          conversation: conversation({ state: 'request_incoming' }),
          startMode: null,
          refusal: null,
        },
        'closed',
        'suspended',
      ],
      // 2: an incoming request is answered, even while messages are paused
      [
        {
          ...FLAGS,
          dmsOpen: { enabled: false, message: null },
          conversation: conversation({ state: 'request_incoming', canSend: false }),
          startMode: null,
          refusal: null,
        },
        'request',
        null,
      ],
      // 3
      [
        {
          ...FLAGS,
          dmsOpen: { enabled: false, message: 'Back soon.' },
          conversation: active,
          startMode: null,
          refusal: 'awaiting_reply',
        },
        'closed',
        'dms_paused',
      ],
      // 4
      [
        { ...FLAGS, conversation: active, startMode: null, refusal: 'not_allowed' },
        'closed',
        'not_allowed',
      ],
      // 5
      [
        { ...FLAGS, conversation: null, startMode: 'not_allowed', refusal: null },
        'closed',
        'not_allowed',
      ],
      // 6
      [{ ...FLAGS, conversation: null, startMode: 'request', refusal: null }, 'open', null],
      // 7
      [
        {
          ...FLAGS,
          conversation: conversation({ canSend: false }),
          startMode: null,
          refusal: null,
        },
        'closed',
        'awaiting_reply',
      ],
      // 8
      [{ ...FLAGS, conversation: active, startMode: null, refusal: null }, 'open', null],
    ];
    for (const [input, mode, closedReason] of rows) {
      const state = composerState(input);
      expect([state.mode, state.closedReason]).toEqual([mode, closedReason]);
    }
    expect(
      composerState({
        ...FLAGS,
        dmsOpen: { enabled: false, message: 'Back soon.' },
        conversation: active,
        startMode: null,
        refusal: null,
      }).pausedMessage,
    ).toBe('Back soon.');

    // Photos, videos and files: open and not a request, while uploads are open.
    expect(
      composerState({ ...FLAGS, conversation: active, startMode: null, refusal: null }).canAttach,
    ).toBe(true);
    expect(
      composerState({
        ...FLAGS,
        conversation: conversation({ state: 'request_outgoing', requestMessagesLeft: 2 }),
        startMode: null,
        refusal: null,
      }).canAttach,
    ).toBe(false);
    expect(
      composerState({ ...FLAGS, conversation: null, startMode: 'request', refusal: null })
        .canAttach,
    ).toBe(false);
    expect(
      composerState({ ...FLAGS, conversation: null, startMode: 'active', refusal: null }).canAttach,
    ).toBe(true);
    expect(
      composerState({
        ...FLAGS,
        uploadsOpen: false,
        conversation: active,
        startMode: null,
        refusal: null,
      }).canAttach,
    ).toBe(false);
    expect(
      composerState({
        ...FLAGS,
        conversation: conversation({ canSend: false }),
        startMode: null,
        refusal: null,
      }).canAttach,
    ).toBe(false);

    // Links: from the conversation, else from the start mode.
    expect(
      composerState({
        ...FLAGS,
        conversation: conversation({ linksClickable: false }),
        startMode: null,
        refusal: null,
      }).linksAllowed,
    ).toBe(false);
    expect(
      composerState({ ...FLAGS, conversation: active, startMode: null, refusal: null })
        .linksAllowed,
    ).toBe(true);
    expect(
      composerState({ ...FLAGS, conversation: null, startMode: 'active', refusal: null })
        .linksAllowed,
    ).toBe(true);
    expect(
      composerState({ ...FLAGS, conversation: null, startMode: 'request', refusal: null })
        .linksAllowed,
    ).toBe(false);
  });

  it('is closed with one reason wherever private chats are not open', () => {
    const states = ['active', 'request_incoming', 'request_outgoing'] as const;
    const pairs = [
      ...states.flatMap((state) =>
        [true, false].map((canSend) => [conversation({ state, canSend }), null] as const),
      ),
      [null, 'active'] as const,
      [null, 'request'] as const,
    ];
    const open = { suspended: false, dmsOpen: { enabled: true, message: null } };
    for (const [pair, startMode] of pairs) {
      expect(closedComposer({ ...open, conversation: pair, startMode })).toMatchObject({
        mode: 'closed',
        closedReason: 'unavailable',
        canAttach: false,
      });
    }
    // What will not change by itself says so.
    const none = { conversation: null, startMode: 'not_allowed' } as const;
    expect(closedComposer({ ...open, ...none }).closedReason).toBe('not_allowed');
    expect(closedComposer({ ...open, ...none, suspended: true }).closedReason).toBe('suspended');
    const paused = { enabled: false, message: null };
    expect(closedComposer({ ...open, ...none, dmsOpen: paused }).closedReason).toBe('dms_paused');
  });

  it('confirmed messages: one each, oldest first', () => {
    const pages: MessagePage[] = [
      { items: [message(4), message(3)], nextCursor: 'c1' },
      { items: [message(3), message(2), message(1)], nextCursor: null },
    ];
    expect(confirmedMessages(pages).map((each) => each.id)).toEqual([1, 2, 3, 4].map(idAt));
    expect(confirmedMessages(undefined)).toEqual([]);
  });

  it('seen', () => {
    const read = (n: number) => conversation({ otherLastReadId: idAt(n) });
    // (a) the own last message read
    expect(seenMessageIdFor(read(3), [theirs(1), message(2), message(3)])).toBe(idAt(3));
    // (b) the other member wrote after it
    expect(seenMessageIdFor(read(4), [message(2), message(3), theirs(4)])).toBeNull();
    // (c) a request shows no "Seen"
    expect(
      seenMessageIdFor(conversation({ state: 'request_outgoing', otherLastReadId: idAt(3) }), [
        message(3),
      ]),
    ).toBeNull();
    // (d) the marker between two own messages
    expect(seenMessageIdFor(read(3), [message(2), message(4)])).toBe(idAt(2));
    // (e) a newer own photo still processing is no candidate
    expect(
      seenMessageIdFor(read(5), [message(2), message(5, { status: 'processing', body: null })]),
    ).toBe(idAt(2));
    // (f) local sends never count: only confirmed messages are given
    expect(seenMessageIdFor(read(3), [message(2)])).toBe(idAt(2));
    // (g) no marker
    expect(seenMessageIdFor(conversation(), [message(2)])).toBeNull();
    expect(seenMessageIdFor(null, [message(2)])).toBeNull();
  });

  it('thread order and dedupe', () => {
    const pages: MessagePage[] = [
      { items: [message(5), theirs(4)], nextCursor: 'c' },
      { items: [message(2), theirs(1)], nextCursor: null },
    ];
    const items = thread(confirmedMessages(pages));
    expect(items.map(({ message: { id }, local, enter }) => [id, local, enter])).toEqual(
      [1, 2, 4, 5].map((n) => [idAt(n), null, null]),
    );
  });

  it('callbacks by state', () => {
    const bind = binders();
    const items = thread(
      [
        theirs(1, { collapsed: true }),
        theirs(2, { collapsed: true }),
        theirs(3, { removed: true, body: null }),
        message(4),
        message(5, { removed: true, body: null }),
        message(6, { status: 'processing', body: null }),
      ],
      { revealed: new Set([idAt(2)]), bind },
    );
    const offered = items.map((each) => ({
      retry: each.onRetry !== null,
      discard: each.onDiscard !== null,
      reveal: each.onReveal !== null,
      remove: each.onRemove !== null,
      report: each.onReport !== null,
      copy: each.onCopy,
      revealed: each.revealed,
    }));
    const none = {
      retry: false,
      discard: false,
      reveal: false,
      remove: false,
      report: false,
      copy: null,
      revealed: false,
    };
    expect(offered).toEqual([
      { ...none, reveal: true, report: true },
      { ...none, report: true, revealed: true },
      { ...none, report: true },
      { ...none, remove: true },
      none,
      { ...none, remove: true },
    ]);
    items[0]?.onReveal?.();
    items[0]?.onReport?.();
    items[3]?.onRemove?.();
    expect(bind.calls).toEqual([`reveal ${idAt(1)}`, `report ${idAt(1)}`, `remove ${idAt(4)}`]);
  });

  it('shared hrefs', () => {
    const post = fixturePost();
    const office = fixtureOfficeSummary();
    const person = { id: UUID, slug: 'cruz-fixture', rosterOnly: false } as PersonSummary;
    const claimed: UserSummary = fixtureUser({
      handle: 'test_claimed',
      claimedPerson: { id: UUID, slug: 'claimed-fixture' },
    });
    expect(sharedHrefFor({ type: 'post', post })).toBe(`/p/${post.id}`);
    expect(sharedHrefFor({ type: 'office', office })).toBe(`/office/${office.slug}`);
    expect(sharedHrefFor({ type: 'person', person })).toBe('/c/cruz-fixture');
    expect(sharedHrefFor({ type: 'person', person: { ...person, rosterOnly: true } })).toBeNull();
    expect(sharedHrefFor({ type: 'user', user: OTHER })).toBe('/u/test_other');
    expect(sharedHrefFor({ type: 'user', user: claimed })).toBe('/c/claimed-fixture');
    expect(sharedHrefFor({ type: 'post', post: null })).toBeNull();
    expect(sharedHrefFor({ type: 'office', office: null })).toBeNull();
    expect(sharedHrefFor({ type: 'person', person: null })).toBeNull();
    expect(sharedHrefFor({ type: 'user', user: null })).toBeNull();
    expect(sharedHrefFor(null)).toBeNull();
  });

  it('read candidate', () => {
    const confirmed = [message(1), theirs(2), theirs(3)];
    const visible = new Set([idAt(2), idAt(3)]);
    expect(readCandidate(conversation(), confirmed, new Set([idAt(2)]))).toBeNull();
    expect(
      readCandidate(conversation(), [...confirmed, message(4)], new Set([idAt(4)])),
    ).toBeNull();
    expect(readCandidate(conversation({ lastReadId: idAt(3) }), confirmed, visible)).toBeNull();
    expect(readCandidate(conversation({ lastReadId: idAt(5) }), confirmed, visible)).toBeNull();
    expect(readCandidate(conversation({ lastReadId: idAt(2) }), confirmed, visible)).toBe(idAt(3));
    expect(readCandidate(conversation(), confirmed, visible)).toBe(idAt(3));
    expect(readCandidate(null, confirmed, visible)).toBeNull();
    expect(readCandidate(conversation(), [], visible)).toBeNull();
  });

  it('share decision', () => {
    const item: SharedItem = { type: 'office', office: fixtureOfficeSummary() };
    expect(
      shareDecision(item, { conversation: conversation(), startMode: null, mode: 'closed' }),
    ).toEqual({ keep: null, toastCode: null });
    expect(
      shareDecision(item, {
        conversation: conversation({ state: 'request_incoming' }),
        startMode: null,
        mode: 'request',
      }),
    ).toEqual({ keep: null, toastCode: null });
    expect(
      shareDecision(item, {
        conversation: conversation({ state: 'request_outgoing' }),
        startMode: null,
        mode: 'open',
      }),
    ).toEqual({ keep: null, toastCode: 'request_text_only' });
    expect(shareDecision(item, { conversation: null, startMode: 'request', mode: 'open' })).toEqual(
      {
        keep: null,
        toastCode: 'request_text_only',
      },
    );
    expect(
      shareDecision(item, { conversation: conversation(), startMode: null, mode: 'open' }),
    ).toEqual({ keep: item, toastCode: null });
    expect(shareDecision(item, { conversation: null, startMode: 'active', mode: 'open' })).toEqual({
      keep: item,
      toastCode: null,
    });
    expect(
      shareDecision(null, { conversation: conversation(), startMode: null, mode: 'open' }),
    ).toEqual({ keep: null, toastCode: null });
  });
});

describe('help threads', () => {
  // The offerer's side of an "I'll help" thread: active, the candidate not verified.
  const help = (fields: Partial<ConversationView> = {}) =>
    conversation({ canSend: false, linksClickable: false, unverifiedCandidate: true, ...fields });
  const compose = (thread: ConversationView | null) =>
    composerState({ ...FLAGS, conversation: thread, startMode: null, refusal: null });

  it('closes the composer while the help gate holds', () => {
    expect(compose(help())).toMatchObject({ mode: 'closed', closedReason: 'awaiting_reply' });
    // The earlier closed reasons still come first.
    expect(
      composerState({
        ...FLAGS,
        suspended: true,
        conversation: help(),
        startMode: null,
        refusal: null,
      }),
    ).toMatchObject({ mode: 'closed', closedReason: 'suspended' });
    expect(
      composerState({
        ...FLAGS,
        dmsOpen: { enabled: false, message: null },
        conversation: help(),
        startMode: null,
        refusal: null,
      }),
    ).toMatchObject({ mode: 'closed', closedReason: 'dms_paused' });
    expect(
      composerState({ ...FLAGS, conversation: help(), startMode: null, refusal: 'not_allowed' }),
    ).toMatchObject({ mode: 'closed', closedReason: 'not_allowed' });
  });

  it('opens it once the candidate replied', () => {
    expect(compose(help({ canSend: true }))).toMatchObject({ mode: 'open', closedReason: null });
  });

  it('marks an unverified candidate', () => {
    expect(unverifiedCandidateOf(help())).toBe(true);
    expect(unverifiedCandidateOf(help({ unverifiedCandidate: false }))).toBe(false);
    expect(unverifiedCandidateOf(null)).toBe(false);
  });

  it('keeps links as text in a help thread', () => {
    const thread = help({ canSend: true });
    expect(compose(thread).linksAllowed).toBe(false);
    expect(compose({ ...thread, linksClickable: true }).linksAllowed).toBe(true);
    // A bubble draws its links from composer.linksAllowed: the thread's messages carry no flag of
    // their own, so the candidate's link is drawn as text like every other bubble.
    const items = threadMessages({
      confirmed: [
        message(1, { body: "I'd like to help with your campaign" }),
        theirs(2, { body: 'The sign-up sheet is at https://example.test/volunteer' }),
      ],
      revealed: new Set(),
      bind: binders(),
    });
    expect(items).toHaveLength(2);
    for (const item of items) expect('linksClickable' in item).toBe(false);
  });
});
