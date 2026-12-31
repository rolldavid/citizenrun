import { describe, expect, it } from 'vitest';

import {
  comparedOf,
  halvesOf,
  incomingOf,
  outgoingOf,
  othersOf,
  passkeysOf,
  placeNameOf,
  placesOf,
  shutOf,
} from './from-core';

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
    for (const state of ['new', 'linking', 'removed'] as const) {
      expect(of(state)).toBe('notLinked');
    }
    // Other devices are named for the account: that can end by itself.
    expect(of('replaced')).toBe('replaced');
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

describe('placesOf', () => {
  const list = [
    device('r', 'recovery', AT + 1),
    device('w', 'web', AT + 1),
    device('i', 'ios'),
    device(ME, 'android', AT + 2),
    device('q', 'recovery'),
  ];

  it('puts this place first and the others by the time they came, without the passkeys', () => {
    const used = { w: '2026-11-16' };
    const names = { i: 'iPhone', w: null };
    const places = placesOf({ list, own: ME, names, used, leaving: new Set(['w']) });
    expect(places.map(({ id }) => id)).toEqual([ME, 'i', 'w']);
    expect(places.map(({ isThis }) => isThis)).toEqual([true, false, false]);
    expect(places[1]).toMatchObject({ name: { kind: 'iphone' }, usedAt: null, isLeaving: false });
    expect(places[2]).toMatchObject({ usedAt: '2026-11-16', isLeaving: true });
  });

  it('lists the passkeys with the day each was made, the oldest first', () => {
    const madeOn = { r: { kind: 'iphone' } } as const;
    expect(passkeysOf({ list, madeOn, leaving: new Set(['q']) })).toEqual([
      { id: 'q', addedAt: new Date(AT * 1_000).toISOString(), place: null, isLeaving: true },
      {
        id: 'r',
        addedAt: new Date((AT + 1) * 1_000).toISOString(),
        place: { kind: 'iphone' },
        isLeaving: false,
      },
    ]);
  });

  describe('right after a passkey opened the chats here', () => {
    const none = { names: {}, used: {}, leaving: new Set<string>() };
    const places = placesOf({ list, own: ME, ...none });
    const passkeys = passkeysOf({ list });
    const ask = { places, passkeys, usedPasskey: 'q', isUnsure: false };

    it('asks about every other place and passkey', () => {
      const others = othersOf(ask);
      expect(others?.places.map(({ id }) => id)).toEqual(['i', 'w']);
      expect(others?.passkeys.map(({ id }) => id)).toEqual(['r']);
      const unknown = othersOf({ ...ask, usedPasskey: null });
      expect(unknown?.passkeys.map(({ id }) => id)).toEqual(['q', 'r']);
    });

    it('asks nothing where there is no other, or while the list cannot be relied on', () => {
      const here = places.filter(({ isThis }) => isThis);
      const used = passkeys.filter(({ id }) => id === 'q');
      expect(othersOf({ ...ask, places: here, passkeys: used })).toBeNull();
      expect(othersOf({ ...ask, places: here })?.passkeys).toHaveLength(1);
      expect(othersOf({ ...ask, isUnsure: true })).toBeNull();
    });
  });

  it('guesses no name', () => {
    expect(placeNameOf('web', 'Chrome on a Mac')).toEqual({
      kind: 'browser',
      name: 'Chrome on a Mac',
    });
    expect(placeNameOf('web', '  ')).toEqual({ kind: 'browser', name: null });
    expect(placeNameOf('ios', 'iPad')).toEqual({ kind: 'ipad' });
    expect(placeNameOf('ios')).toEqual({ kind: 'apple' });
    expect(placeNameOf('android', 'anything')).toEqual({ kind: 'android' });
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
