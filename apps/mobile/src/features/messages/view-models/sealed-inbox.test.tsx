import { createI18n } from '@citizenrun/shared';
import type { TFunction, UserSummary } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import { fixtureUser } from '@/lib/view-models/__fixtures__/social';
import { privateChat } from '@/test/private-chats';

import { presentChatRow, presentRequestRow } from '../components/present-chat-row';
import type { ChatThread } from '../data/chat-types';

import type { ChatEntry, ConversationEntry } from './inbox.types';
import { asElsewhere, asSilent, withSealedRequests, withSealedRows } from './sealed-inbox.build';

vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

const t = createI18n().getFixedT('en') as unknown as TFunction;
const CTX = { locale: 'en-US', now: new Date('2026-11-16T12:00:00.000Z'), zone: 'UTC' };
const DANA: UserSummary = fixtureUser({ id: 'dana', handle: 'dana.okafor', name: 'Dana Okafor' });
const at = (iso: string): number => Date.parse(iso) / 1_000;

function row(fields: Partial<ChatThread>): ChatEntry {
  const thread: ChatThread = {
    kind: 'dm',
    id: 'a',
    title: 'Dana Okafor',
    subtitle: null,
    photo: null,
    activityAt: '2026-11-16T10:00:00.000Z',
    preview: null,
    unread: false,
    muted: false,
    subject: null,
    personId: DANA.id,
    ...fields,
  };
  return { thread, href: '/chats/dm/a' };
}
const last = (iso: string, body: string, isOwn = false) => ({
  message: 'm',
  from: isOwn ? 'me' : 'dana',
  isOwn,
  time: at(iso),
  content: { t: 'text', body, files: [] } as const,
  state: null,
});
const OPTIONS = { takesDms: true, personOf: (id: string) => (id === 'dana' ? DANA : null) };

describe('the list with private chats', () => {
  it('has their words, their time and what is unread from the device', () => {
    const rows = [
      row({ kind: 'discussion', id: 'd', activityAt: '2026-11-16T11:00:00.000Z' }),
      row({}),
    ];
    const chat = privateChat({
      chat: 'c',
      conversation: 'a',
      other: 'dana',
      unread: 2,
      last: last('2026-11-16T12:00:00.000Z', 'See you there'),
    });
    const [first, second] = withSealedRows(rows, [chat], OPTIONS);
    expect(first?.thread).toMatchObject({
      id: 'a',
      unread: true,
      activityAt: '2026-11-16T12:00:00.000Z',
      preview: { text: 'See you there', own: false },
    });
    expect(second).toBe(rows[0]);
  });

  it('has somebody once whose conversation the device has not heard of, with the words', () => {
    const chat = privateChat({
      chat: 'c',
      other: 'dana',
      last: last('2026-11-16T12:00:00.000Z', 'Hello', true),
    });
    const [only, ...more] = withSealedRows([row({})], [chat], OPTIONS);
    expect(more).toEqual([]);
    expect(only).toMatchObject({ href: '/chats/dm/a', thread: { preview: { text: 'Hello' } } });
    // One that the server does name counts for more, whichever comes first.
    const heard = {
      ...chat,
      chat: 'd',
      conversation: 'a',
      last: last('2026-11-16T12:00:00.000Z', 'New'),
    };
    for (const both of [
      [chat, heard],
      [heard, chat],
    ]) {
      const rows = withSealedRows([row({})], both, OPTIONS);
      expect(rows.map(({ thread }) => thread.preview?.text)).toEqual(['New']);
    }
  });

  it('says of a chat that could not be opened that it was not, until there are words of it', () => {
    const chat = privateChat({ chat: 'c', conversation: 'a', other: 'dana', isNotOpened: true });
    const [none] = withSealedRows([row({})], [chat], OPTIONS);
    expect(none?.isNotOpened).toBe(true);
    const some = { ...chat, last: last('2026-11-16T12:00:00.000Z', 'See you there') };
    const [held] = withSealedRows([row({})], [some], OPTIONS);
    expect(held?.isNotOpened).toBeUndefined();
    expect(held?.thread.preview?.text).toBe('See you there');
  });

  it.each([
    ['photo', null, 'Photo'],
    ['video', null, 'Video'],
    ['file', null, 'File'],
    ['photo', 'The hall', 'The hall'],
  ] as const)('names a %s that came with the words %s: %s', (kind, body, words) => {
    const about = { name: 'a', contentType: 'b/c', bytes: 1, width: 1, height: 1 };
    const file = { kind, file: 0, thumb: null, durationMs: null, ...about };
    const chat = privateChat({
      chat: 'c',
      conversation: 'a',
      other: 'dana',
      last: {
        ...last('2026-11-16T12:00:00.000Z', ''),
        content: { t: 'text', body, files: [file] },
      },
    });
    const rows = withSealedRows([row({})], [chat], OPTIONS);
    expect(rows.map((entry) => presentChatRow(entry, t, CTX, false).preview)).toEqual([words]);
  });

  it.each([
    ['not_sent', 'Waiting to send'],
    ['waiting', 'Waiting to send'],
    ['sending', 'You · Hello'],
    ['sent', 'You · Hello'],
    ['ask_again', 'Not sent.'],
    ['refused', 'Not sent.'],
  ] as const)('says of an own text that is %s: %s', (state, words) => {
    const own = { ...last('2026-11-16T12:00:00.000Z', 'Hello', true), state };
    const known = privateChat({ chat: 'c', conversation: 'a', other: 'dana', last: own });
    // The same whether the server knows of the chat or not.
    for (const chat of [known, { ...known, conversation: null }]) {
      const rows = withSealedRows(chat.conversation === null ? [] : [row({})], [chat], OPTIONS);
      expect(rows.map((entry) => presentChatRow(entry, t, CTX, false).preview)).toEqual([words]);
    }
  });

  it('gives a row no words of a chat with somebody else, nor where nobody knows whom it is about', () => {
    const chat = privateChat({
      chat: 'c',
      conversation: 'a',
      other: 'mallory',
      unread: 2,
      last: last('2026-11-16T12:00:00.000Z', 'It is me'),
    });
    const rows = [row({})];
    expect(withSealedRows(rows, [chat], OPTIONS)).toEqual(rows);
    const nobody = [row({ personId: null })];
    expect(withSealedRows(nobody, [{ ...chat, other: 'dana' }], OPTIONS)).toEqual(nobody);
  });

  it('shows the first words of a request only from the person who asks', () => {
    const asks = { conversation: { id: 'a', other: DANA, lastMessage: null } };
    const rows = [asks] as unknown as readonly ConversationEntry[];
    const chat = privateChat({
      chat: 'c',
      conversation: 'a',
      other: 'dana',
      last: last('2026-11-16T12:00:00.000Z', 'Hello'),
    });
    expect(withSealedRequests(rows, [chat])[0]?.conversation.lastMessage?.preview).toBe('Hello');
    expect(withSealedRequests(rows, [{ ...chat, other: 'mallory' }])).toEqual(rows);
    // It is new until it was looked at. The server does not know which.
    for (const unread of [1, 0]) {
      const [only] = withSealedRequests(rows, [{ ...chat, unread }]);
      expect(only?.conversation.unread).toBe(unread > 0);
    }
  });

  it('says on a device without the chats that their texts are not here, and never that there are none', () => {
    const preview = {
      text: 'From before',
      own: false,
      author: null,
      attachment: null,
      shared: false,
    };
    const rows = [row({}), row({ preview }), row({ kind: 'group' })];
    const words = asElsewhere(rows).map((entry) => presentChatRow(entry, t, CTX, false).preview);
    expect(words).toEqual(['Not on this device.', 'From before', 'Start the conversation']);
    const asks = { conversation: { id: 'a', other: DANA, lastMessage: null } };
    const requests = asElsewhere([asks] as unknown as readonly ConversationEntry[]);
    expect(requests.map(({ isElsewhere }) => isElsewhere)).toEqual([true]);
  });

  it('says nothing of a private chat whose words this device has not read yet', () => {
    const rows = asSilent([row({}), row({ kind: 'group' })]);
    const words = rows.map((entry) => presentChatRow(entry, t, CTX, false).preview);
    expect(words).toEqual(['', 'Start the conversation']);
    const asks = {
      conversation: {
        id: 'a',
        other: DANA,
        lastMessage: null,
        createdAt: '2026-11-16T12:00:00.000Z',
      },
    };
    const [asked] = asSilent([asks] as unknown as readonly ConversationEntry[]);
    expect(asked === undefined ? null : presentRequestRow(asked, t, CTX, false).preview).toBe('');
  });

  it('holds a chat whose first text has not left yet, where direct messages stand', () => {
    const chat = privateChat({
      chat: 'c',
      other: 'dana',
      last: last('2026-11-16T12:00:00.000Z', 'Hello', true),
    });
    const [only] = withSealedRows([], [chat], OPTIONS);
    expect(only?.thread.title).toBe('Dana Okafor');
    expect(only?.href).toBe('/chats/dm/to-dana');
    expect(withSealedRows([], [chat], { ...OPTIONS, takesDms: false })).toEqual([]);
    expect(withSealedRows([], [{ ...chat, other: 'nobody' }], OPTIONS)).toEqual([]);
  });
});
