import { describe, expect, it, vi } from 'vitest';

import type { LineView } from '@/lib/protected-chats';
import type { FileOpening, FileView } from '@/lib/private-files';

import { sealedLines } from './sealed-thread.build';

vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

const [ME, DANA, MESSAGE] = [1, 2, 3].map(
  (n) => `01890000-0000-7000-8000-${String(n).padStart(12, '0')}`,
) as [string, string, string];

const PHOTO: FileView = {
  kind: 'photo',
  name: 'hall.jpg',
  contentType: 'image/jpeg',
  bytes: 420_000,
  width: 1200,
  height: 900,
  durationMs: null,
  hasSmall: false,
  way: null,
};
const FILE: FileView = { ...PHOTO, kind: 'file', name: 'agenda.pdf', width: null, height: null };

type Text = Extract<LineView, { type: 'text' }>;
const CONTENT = { t: 'text', body: null, files: [{ ...FILE, file: 0, thumb: null }] };
const line = (more: Partial<Text> = {}): Text => ({
  type: 'text',
  key: MESSAGE,
  order: 1,
  stands: {} as Text['stands'],
  message: MESSAGE,
  from: DANA,
  isOwn: false,
  time: 1_790_000_000,
  place: 4,
  content: CONTENT as unknown as Text['content'],
  replyTo: null,
  state: 'read',
  mayBeUnread: false,
  wentAgain: false,
  isSeen: false,
  waitsFor: null,
  refusal: null,
  removal: null,
  ...more,
});
const own = (more: Partial<Text> = {}): Text =>
  line({ from: ME, isOwn: true, place: null, state: 'sending', ...more });

const bind = { retry: vi.fn(), discard: vi.fn(), remove: vi.fn() };
const files = { open: vi.fn(), stop: vi.fn() };
function drawn(text: Text, file: FileView | null, opening: FileOpening = null) {
  const { messages, standing } = sealedLines({
    lines: [text],
    conversationId: 'c',
    openedWith: new Set(),
    sentHere: new Set(),
    bind,
    other: null,
    files: { of: () => (file === null ? null : { file, opening, local: null }), bind: files },
  });
  const [entry] = messages;
  if (entry === undefined) throw new Error('nothing was drawn');
  return { entry, standing: standing[MESSAGE] };
}

describe('the file of a private message', () => {
  it('is drawn with its words, by the name that can be shown', () => {
    const content = {
      t: 'text',
      body: 'Here.',
      files: [{ ...FILE, file: 0, thumb: null }],
    } as const;
    const { entry, standing } = drawn(line({ content }), { ...FILE, name: 'a/photo\u202Egpj.exe' });
    expect(entry.message.body).toBe('Here.');
    expect(entry.message.attachment).toMatchObject({ id: MESSAGE, name: 'photogpj.exe' });
    expect(entry.file).toBeUndefined();
    expect(standing).toBeUndefined();
  });

  it.each([
    [Number.NaN, 900],
    [-1, 900],
    [0, 0],
    [1200, null],
  ])('takes no shape from sizes that are none (%s, %s)', (width, height) => {
    const { attachment } = drawn(line(), { ...PHOTO, width, height }).entry.message;
    expect([attachment?.width, attachment?.height]).toEqual([null, null]);
  });

  it('cannot be shown where nothing here can draw it, and words alone say nothing of it', () => {
    expect(drawn(line(), null).standing).toBe('unreadable');
    const closed = sealedLines({
      lines: [line()],
      conversationId: 'c',
      openedWith: new Set(),
      sentHere: new Set(),
      bind,
      other: null,
    });
    expect(closed.standing[MESSAGE]).toBe('unreadable');
  });

  it('goes with its message when that is removed', () => {
    const { entry } = drawn(line({ state: 'removed', content: null }), FILE);
    expect(entry.message.removed).toBe(true);
    expect(entry.message.attachment).toBeNull();
    expect(entry.file).toBeUndefined();
  });

  it.each([
    [{ step: 'waiting' }, { state: 'waiting' }],
    [
      { step: 'sealing', share: 0.2 },
      { state: 'preparing', share: 0.2 },
    ],
    [
      { step: 'sending', share: 0.6 },
      { state: 'sending', share: 0.6 },
    ],
  ] as const)('can be cancelled on its way (%j)', (way, file) => {
    bind.discard.mockClear();
    const { entry } = drawn(own(), { ...FILE, way });
    expect(entry).toMatchObject({ local: 'pending', file, onRetry: null });
    entry.onDiscard?.();
    expect(bind.discard).toHaveBeenCalledExactlyOnceWith(MESSAGE);
  });

  it.each([
    ['daily_limit', true],
    ['paused', true],
    ['too_large', false],
    ['not_here', false],
    ['refused', false],
  ] as const)('that failed goes again only where that may help (%s)', (problem, goesAgain) => {
    bind.retry.mockClear();
    const { entry } = drawn(own(), { ...FILE, way: { step: 'failed', problem } });
    expect(entry).toMatchObject({ local: 'failed', file: { state: 'failed', problem } });
    expect(entry.onDiscard).not.toBeNull();
    entry.onRetry?.();
    expect(bind.retry).toHaveBeenCalledTimes(goesAgain ? 1 : 0);
  });

  it('says one thing for a file the server does not give, and offers no other try', () => {
    const { entry } = drawn(line(), FILE, { state: 'gone' });
    expect(entry).toMatchObject({ file: { state: 'gone' }, onRetry: null, onDiscard: null });
  });

  it('is asked for again after there was no connection, and stopped while it opens', () => {
    drawn(line(), FILE, { state: 'no_connection' }).entry.onRetry?.();
    expect(files.open).toHaveBeenCalledExactlyOnceWith(MESSAGE);
    drawn(line(), FILE, { state: 'opening', share: 0.4 }).entry.onDiscard?.();
    expect(files.stop).toHaveBeenCalledExactlyOnceWith(MESSAGE);
    // A photo opens by itself.
    expect(drawn(line(), PHOTO, { state: 'opening', share: 0.4 }).entry.onDiscard).toBeNull();
  });
});
