import { createI18n } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import { sealedState, withNotes } from './seal-rows';
import type { NoteRow } from './seal-rows';

const { t } = createI18n();
const CTX = { t: t as never, locale: 'en', now: new Date('2026-11-16T17:00:00Z'), zone: 'UTC' };

type Row = { kind: 'stamp' | 'bubble' | 'seen'; key: string };
const ROWS: Row[] = [
  { kind: 'stamp', key: 's' },
  { kind: 'bubble', key: 'a' },
  { kind: 'bubble', key: 'b' },
  { kind: 'seen', key: 'seen' },
];
const idOf = (row: Row): string | null => (row.kind === 'bubble' ? row.key : null);
const keys = (rows: readonly { key: string }[]): string[] => rows.map(({ key }) => key);

describe('withNotes', () => {
  it('leaves a chat without notes as it is', () => {
    expect(withNotes(ROWS, [], idOf, false, CTX)).toBe(ROWS);
  });

  it('leads from the line of a new device to comparing, and from no other', () => {
    const onCompare = vi.fn();
    const rows = withNotes(
      ROWS,
      [
        { key: '1', after: 'b', kind: 'newDevice', name: 'Ben', onCompare },
        { key: '2', after: 'b', kind: 'notOpened' },
      ],
      idOf,
      false,
      CTX,
    );
    const [first, second] = rows.slice(-2) as NoteRow[];
    expect(first?.compare?.label).toBe('Compare with Ben');
    first?.compare?.onPress();
    expect(onCompare).toHaveBeenCalledTimes(1);
    expect(second?.compare).toBeNull();
  });

  it('puts a note behind its message and the word that it was seen', () => {
    const notes = [
      { key: '1', after: 'a', kind: 'newDevice', name: 'Ben', onCompare: vi.fn() },
      { key: '2', after: 'b', kind: 'notOpened' },
    ] as const;
    const rows = withNotes(ROWS, notes, idOf, false, CTX);
    expect(keys(rows)).toEqual(['s', 'a', 'note:1', 'b', 'seen', 'note:2']);
    expect(rows[2]).toMatchObject({ text: "Ben's encryption has changed." });
  });

  it('keeps a note whose message is not held yet back, and the first one until all is read', () => {
    const notes = [
      { key: '0', after: null, kind: 'notOpened' },
      { key: '9', after: 'gone', kind: 'notOpened' },
    ] as const;
    expect(keys(withNotes(ROWS, notes, idOf, true, CTX))).toEqual(keys(ROWS));
    expect(keys(withNotes(ROWS, notes, idOf, false, CTX))[0]).toBe('note:0');
  });

  it('says each line about a person and about the chat in its own words', () => {
    const onCompare = vi.fn();
    const at = { after: 'b' } as const;
    const rows = withNotes(
      ROWS,
      [
        { key: '1', ...at, kind: 'renamed', from: '@old', to: '@new' },
        { key: '2', ...at, kind: 'alsoNamed', handle: 'ben', name: 'Ben', onCompare },
        { key: '3', ...at, kind: 'formerDevice' },
        { key: '4', ...at, kind: 'notOpened' },
        { key: '5', ...at, kind: 'unreachable' },
        { key: '6', ...at, kind: 'named', name: 'Library hours' },
        { key: '7', ...at, kind: 'away' },
      ],
      idOf,
      false,
      CTX,
    );
    const notes = rows.slice(-7) as NoteRow[];
    expect(notes.map(({ text }) => text)).toEqual([
      '@old is now @new.',
      'More than one account has gone by @ben here.',
      'This may be from somebody else.',
      'This chat could not be opened.',
      "This person can't be reached right now.",
      'This group is now called Library hours.',
      'Messages sent while you were away may be missing.',
    ]);
    expect(notes.map(({ compare }) => compare?.label ?? null)).toEqual([
      null,
      'Compare with Ben',
      ...Array.from({ length: 5 }, () => null),
    ]);
  });

  it('has the lock before the line that says it is encrypted, and before no other', () => {
    const notes = [
      { key: '1', after: null, kind: 'encrypted' },
      { key: '2', after: 'b', kind: 'notOpened' },
    ] as const;
    const said = withNotes(ROWS, notes, idOf, false, CTX).filter((row) => row.kind === 'note');
    expect(said.map(({ text, hasLock }) => [text, hasLock])).toEqual([
      ['End-to-end encrypted', true],
      ['This chat could not be opened.', false],
    ]);
  });

  it('names the days of a gap, or its one day', () => {
    const from = '2026-05-03T10:00:00Z';
    const said = (to: string) =>
      withNotes(ROWS, [{ key: '1', after: 'a', kind: 'missed', from, to }], idOf, false, CTX)[2];
    expect(said('2026-06-09T10:00:00Z')).toMatchObject({
      text: 'Messages between May 3 and Jun 9 are missing.',
    });
    expect(said('2026-05-03T11:00:00Z')).toMatchObject({
      text: 'Messages from May 3 are missing.',
    });
  });
});

describe('sealedState', () => {
  const said = (...args: [Parameters<typeof sealedState>[0], Parameters<typeof sealedState>[1]]) =>
    sealedState(...args, CTX.t);

  it('says nothing of a message with no standing', () => {
    expect(said('sent', undefined)).toBeNull();
  });

  it('draws one that did not leave as on its way, never as sent or failed', () => {
    for (const state of ['sent', 'pending'] as const) {
      expect(said(state, 'waiting')).toEqual({ state: 'pending', text: 'Waiting to send' });
    }
  });

  it('keeps what became of the message since', () => {
    expect(said('failed', 'waiting')).toBeNull();
    expect(said('removed', 'waiting')).toBeNull();
  });

  it('says that a message cannot be opened, in its place', () => {
    expect(said('sent', 'unreadable')).toEqual({
      state: 'removed',
      text: "This message can't be shown.",
    });
  });
});
