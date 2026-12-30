import { describe, expect, it } from 'vitest';

import {
  cardKind,
  comparedOf,
  devicesOf,
  halvesOf,
  incomingOf,
  newDeviceNote,
  outgoingOf,
  recoveryOf,
  removesFrom,
  shutOf,
} from './from-core';

const DAY = 86_400;
const AT = 1_795_000_000;
const ME = 'device-me';
const device = (id: string, deviceClass: 'ios' | 'android' | 'web' | 'recovery', since = AT) => ({
  device: id,
  deviceClass,
  since,
  isNew: false,
});

describe('outgoingOf', () => {
  it('says one thing of everything that has not left and goes by itself', () => {
    expect(outgoingOf('waiting')).toEqual({ local: 'sending', standing: 'waiting' });
    expect(outgoingOf('not_sent')).toEqual({ local: 'sending', standing: 'waiting' });
  });

  it('claims nothing more of a sent one', () => {
    expect(outgoingOf('sent')).toEqual({ local: null, standing: null });
    expect(outgoingOf('sending')).toEqual({ local: 'sending', standing: null });
  });

  it('gives back to the person what does not go by itself', () => {
    expect(outgoingOf('ask_again')).toEqual({ local: 'failed', standing: null });
    expect(outgoingOf('refused')).toEqual({ local: 'failed', standing: null });
  });
});

describe('incomingOf', () => {
  it('adds a word only where nothing today says it', () => {
    expect(incomingOf('unreadable')).toBe('unreadable');
    for (const state of ['read', 'blocked', 'removed', 'missing'] as const) {
      expect(incomingOf(state)).toBeNull();
    }
  });
});

describe('shutOf', () => {
  const of = (
    device: Parameters<typeof shutOf>[0]['device'],
    chat: Parameters<typeof shutOf>[0]['chat'] = null,
  ) => shutOf({ device, chat, isTooOld: false });

  it('leads a device that is on no list to linking', () => {
    for (const state of ['new', 'linking', 'removed', 'replaced'] as const) {
      expect(of(state)).toBe('notLinked');
    }
  });

  it('sends a device that is on the list, and not in the chat, to the other one', () => {
    expect(of('active', { state: 'out', waitsFor: [] })).toBe('notInChat');
    expect(of('removed', { state: 'out', waitsFor: [] })).toBe('notLinked');
  });

  it('lets a person write while something settles by itself', () => {
    for (const state of ['starting', 'change_needed', 'broken', 'active'] as const) {
      expect(of('active', { state, waitsFor: [] })).toBeNull();
    }
    for (const state of ['waiting', 'state_old'] as const) expect(of(state)).toBeNull();
    for (const reason of ['lists_missing', 'log_old', 'device_waiting']) {
      expect(of('active', { state: 'held', waitsFor: [{ reason }] })).toBeNull();
    }
  });

  it('stops the chat where two answers contradict each other', () => {
    expect(of('active', { state: 'held', waitsFor: [{ reason: 'fraud' }] })).toBe('stopped');
  });

  it('asks for a newer app before anything else', () => {
    expect(shutOf({ device: 'removed', chat: null, isTooOld: true })).toBe('outdated');
  });
});

describe('devicesOf', () => {
  it('puts this device first and the way back last, and guesses no name', () => {
    const list = [
      device('r', 'recovery'),
      device('w', 'web'),
      device('i', 'ios'),
      device(ME, 'android'),
    ];
    const seen = { w: '2026-11-16', r: '2026-11-16' };
    const names = { i: 'iPhone', w: null };
    const devices = devicesOf({ list, own: ME, names, seen, leaving: new Set(['w']) });
    expect(devices.map(({ id }) => id)).toEqual([ME, 'w', 'i', 'r']);
    expect(devices.map(({ name }) => name.kind)).toEqual(['android', 'web', 'named', 'recovery']);
    expect(devices[2]?.name).toEqual({ kind: 'named', name: 'iPhone' });
    expect(devices[1]).toMatchObject({ seenAt: '2026-11-16', leaving: true, isThis: false });
    expect(devices[0]).toMatchObject({ isThis: true, seenAt: null });
    // A passkey is not used on a day.
    expect(devices[3]?.seenAt).toBeNull();
  });

  it('says from when on a new device can remove others', () => {
    const list = [{ ...device(ME, 'ios'), isNew: true }, device('i', 'ios', AT - 90 * DAY)];
    expect(removesFrom(list, ME, 7 * DAY)).toBe(new Date((AT + 7 * DAY) * 1_000).toISOString());
    expect(removesFrom([device(ME, 'ios')], ME, 7 * DAY)).toBeNull();
    // Alone it has nobody to remove.
    expect(removesFrom(list.slice(0, 1), ME, 7 * DAY)).toBeNull();
  });
});

describe('comparing', () => {
  it('tells what was compared from what stands there now', () => {
    expect(comparedOf(null)).toEqual({ state: 'never' });
    expect(comparedOf({ at: AT, stillTrue: true })).toEqual({
      state: 'same',
      at: new Date(AT * 1_000).toISOString(),
    });
    expect(comparedOf({ at: AT, stillTrue: false })).toEqual({ state: 'changed' });
  });

  it('gives each person their own half on both sides', () => {
    const digits = Array.from({ length: 12 }, (_group, at) => String(at).padStart(5, '0'));
    expect(halvesOf(digits, 'a', 'b')).toEqual({ you: digits.slice(0, 6), other: digits.slice(6) });
    expect(halvesOf(digits, 'b', 'a')).toEqual({ you: digits.slice(6), other: digits.slice(0, 6) });
  });
});

describe('newDeviceNote', () => {
  const messages = [
    { id: 'one', sentAt: '2026-11-14T10:00:00.000Z' },
    { id: 'two', sentAt: '2026-11-16T10:00:00.000Z' },
  ];
  const at = (iso: string): number => Date.parse(iso) / 1_000;
  const note = (iso: string | null) =>
    newDeviceNote({
      account: 'ben',
      name: 'Ben',
      changedAt: iso === null ? null : at(iso),
      messages,
      onCompare: () => undefined,
    });

  it('stands where it happened', () => {
    expect(note('2026-11-15T10:00:00.000Z')?.after).toBe('one');
    expect(note('2026-11-17T10:00:00.000Z')?.after).toBe('two');
    expect(note('2026-11-01T10:00:00.000Z')?.after).toBeNull();
    expect(note(null)).toBeNull();
  });

  it('is another line for another change', () => {
    expect(note('2026-11-15T10:00:00.000Z')?.key).not.toBe(note('2026-11-17T10:00:00.000Z')?.key);
  });
});

describe('cardKind', () => {
  const none = { device: 'active', hasNew: false, asksRecovery: false, isKnown: true } as const;

  it('says one thing at a time, the gravest first', () => {
    const all = { ...none, hasNew: true, asksRecovery: true };
    expect(cardKind({ ...all, device: 'replaced' })).toBe('replaced');
    expect(cardKind(all)).toBe('added');
    expect(cardKind({ ...all, hasNew: false, device: 'new' })).toBe('sync');
    expect(cardKind({ ...all, hasNew: false })).toBe('recovery');
    expect(cardKind(none)).toBeNull();
  });

  it('asks nobody to sync whose account has no private chats yet', () => {
    expect(cardKind({ ...none, device: 'new', isKnown: false })).toBeNull();
  });
});

describe('recoveryOf', () => {
  it('maps every state', () => {
    expect(recoveryOf('off', false)).toBe('off');
    expect(recoveryOf('only_this_device', false)).toBe('off');
    expect(recoveryOf('only_this_device', true)).toBe('saving');
    expect(recoveryOf('ready', true)).toBe('ready');
    expect(recoveryOf('stale', false)).toBe('stale');
    expect(recoveryOf('unavailable_here', false)).toBe('unavailable');
  });
});
