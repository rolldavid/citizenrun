import { BRAND, createI18n } from '@citizenrun/shared';
import type { TFunction, UserSummary } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import { fixtureUser } from '@/lib/view-models/__fixtures__/social';
import type { GroupStand, GroupView } from '@/lib/private-groups';
import type { ChatView } from '@/lib/protected-chats';
import { privateChat } from '@/test/private-chats';
import { groupView } from '@/test/private-groups';

import { presentChatRow } from '../components/present-chat-row';
import type { ChatThread } from '../data/chat-types';

import type { ChatEntry } from './inbox.types';
import { asSilent, byOwnNames, withSealedRows } from './sealed-inbox.build';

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

describe('a group somebody is out of', () => {
  const GROUPS = { ...OPTIONS, hasGroups: true, takesGroups: true };
  const kept = (stand: GroupStand, more: Partial<GroupView> = {}) =>
    privateChat({
      chat: 'kept',
      kind: 'group',
      room: 'room',
      conversation: null,
      other: null,
      last: last('2026-11-16T11:30:00.000Z', 'See you there'),
      group: groupView({ stand, name: 'Neighbors for Cedar Bend', ...more }),
    });

  it.each([
    [{ is: 'out', how: 'left' }, 'Group · Left'],
    [{ is: 'out', how: 'removed' }, 'Group · Removed'],
    [{ is: 'leaving' }, 'Group · Left'],
  ] as const)('stays with its words and says how they went: %o', (stand, detail) => {
    const rows = withSealedRows([row({})], [kept(stand)], GROUPS);
    expect(rows.map(({ thread }) => thread.id)).toEqual(['room', 'a']);
    const drawn = presentChatRow(rows[0] as ChatEntry, t, CTX, false);
    expect(drawn).toMatchObject({ title: 'Neighbors for Cedar Bend', detail, unread: false });
    expect(drawn.preview).toContain('See you there');
  });

  it('is called a group where this device never heard its name', () => {
    const [only] = withSealedRows([], [kept({ is: 'out', how: 'left' }, { name: null })], GROUPS);
    expect(presentChatRow(only as ChatEntry, t, CTX, false).title).toBe('Group');
  });

  it('stands there once, only out of it, only with words, and only among groups', () => {
    const out = kept({ is: 'out', how: 'left' });
    const ofServer = row({ kind: 'group', id: 'room', personId: null });
    expect(withSealedRows([ofServer], [out], GROUPS)).toHaveLength(1);
    expect(withSealedRows([], [kept({ is: 'open', declined: [] })], GROUPS)).toEqual([]);
    expect(withSealedRows([], [{ ...out, last: null }], GROUPS)).toEqual([]);
    expect(withSealedRows([], [out], { ...GROUPS, takesGroups: false })).toEqual([]);
    expect(withSealedRows([], [out], OPTIONS)).toEqual([]);
  });
});

it('calls each group what is signed in it, and a group where this device knows of no such name', () => {
  const inList = (id: string, name: string | null) =>
    ({
      ...privateChat({ chat: id, kind: 'group', room: id, other: null }),
      onScreen: { kind: 'group', chat: id },
      group: groupView({ name }),
    }) as ChatView;
  const rows = [
    row({}),
    row({ kind: 'discussion', id: 'd', title: 'Ward 3' }),
    ...['signed', 'unsigned', 'unknown'].map((id) =>
      row({ kind: 'group', id, title: 'As the server says', personId: null }),
    ),
  ];
  const named = byOwnNames(rows, [inList('signed', 'Library hours'), inList('unsigned', null)]);
  expect(named.map((entry) => presentChatRow(entry, t, CTX, false).title)).toEqual([
    'Dana Okafor',
    'Ward 3',
    'Library hours',
    'Group',
    'Group',
  ]);
});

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

  it('says of a chat with nothing but texts of a newer version that the app is to be updated', () => {
    const chat = privateChat({ chat: 'c', conversation: 'a', other: 'dana', isTooOld: true });
    const said = (one: typeof chat) =>
      asSilent(withSealedRows([row({})], [one], OPTIONS)).map(
        (entry) => presentChatRow(entry, t, CTX, false).preview,
      );
    expect(said(chat)).toEqual([`Update ${BRAND.displayName} to read this.`]);
    // The words of before, where there are any, stay.
    const some = { ...chat, last: last('2026-11-16T12:00:00.000Z', 'See you there') };
    expect(said(some)).toEqual(['See you there']);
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
    const rows = [row({ unread: true })];
    const chat = privateChat({
      chat: 'c',
      conversation: 'a',
      other: 'dana',
      last: last('2026-11-16T12:00:00.000Z', 'Hello'),
    });
    const shown = (more: Partial<typeof chat>) =>
      withSealedRows(rows, [{ ...chat, ...more }], OPTIONS)[0]?.thread;
    expect(shown({})?.preview?.text).toBe('Hello');
    expect(shown({ other: 'mallory' })).toEqual(rows[0]?.thread);
    // It is new until it was looked at. The server does not know which.
    for (const unread of [1, 0]) expect(shown({ unread })?.unread).toBe(unread > 0);
  });

  it('says nothing of a private chat whose words this device has not read yet', () => {
    const rows = asSilent([row({}), row({ kind: 'group' })]);
    const words = rows.map((entry) => presentChatRow(entry, t, CTX, false).preview);
    expect(words).toEqual(['', 'Start the conversation']);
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
