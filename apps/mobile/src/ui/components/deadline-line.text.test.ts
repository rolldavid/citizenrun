import { createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import { closingPartText, closingRowText } from './deadline-line';
import type { ClosingInput } from './deadline-line';

// The two functions are pure and live in the component's file. The parts that draw the line load
// modules only a page or a phone can, and this project has neither; the texts need none of them.
vi.mock('./flag', () => ({ Flag: (): null => null }));
vi.mock('./text', () => ({ Text: (): null => null }));

// The typed t accepts catalog keys only; the two functions pass each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;

const OPEN: ClosingInput = { state: 'open', date: 'Fri, Nov 27', time: null };
const OPEN_AT: ClosingInput = { state: 'open', date: 'Fri, Nov 27', time: '5:00 pm Pacific' };
const NOT_OPEN: ClosingInput = { state: 'opens', date: 'Mon, Nov 23', time: null };
const CLOSES: ClosingInput = { ...OPEN_AT, state: 'closes' };
const CLOSED: ClosingInput = { state: 'closed', date: 'Fri, Nov 6', time: null };
const UNKNOWN: ClosingInput = { state: 'unknown', date: null, time: null };
const NONE: ClosingInput = { state: 'none', date: null, time: null };

describe('the closing texts', () => {
  it('a closing day has the same words where filing is not known to be open', () => {
    for (const text of [closingRowText, closingPartText]) {
      expect(text(CLOSES, t)).toBe(text(OPEN_AT, t));
    }
  });

  it('row texts', () => {
    const texts = [
      closingRowText(OPEN, t),
      closingRowText(OPEN_AT, t),
      closingRowText(NOT_OPEN, t),
      closingRowText(CLOSED, t),
      closingRowText(UNKNOWN, t),
      closingRowText(NONE, t),
    ];
    expect(texts).toEqual([
      'Closes Fri, Nov 27',
      'Closes Fri, Nov 27 at 5:00 pm Pacific',
      'Opens Mon, Nov 23',
      'Closed Fri, Nov 6',
      'Filing closes: date unavailable',
      'Next election not known yet',
    ]);
    // A row never counts the days: it says the date.
    for (const text of texts) {
      expect(text).not.toMatch(/\bdays?\b/i);
    }
    // A row with no stated time says none.
    expect(closingRowText(OPEN, t)).not.toContain(' at ');
    // A time is said only with the closing day to come: the other states never take one.
    expect(closingRowText({ ...NOT_OPEN, time: '5:00 pm Pacific' }, t)).toBe('Opens Mon, Nov 23');
    expect(closingRowText({ ...CLOSED, time: '5:00 pm Pacific' }, t)).toBe('Closed Fri, Nov 6');
  });

  it('the same words after others in one line begin with a small letter', () => {
    for (const input of [OPEN, OPEN_AT, NOT_OPEN, CLOSED, UNKNOWN, NONE]) {
      const alone = closingRowText(input, t);
      expect(alone).toMatch(/^[A-Z]/u);
      expect(closingPartText(input, t)).toBe(alone.charAt(0).toLowerCase() + alone.slice(1));
    }
  });

  it('a dated state needs its date', () => {
    for (const state of ['open', 'opens', 'closes'] as const) {
      for (const time of [null, '5:00 pm Pacific']) {
        const input: ClosingInput = { state, date: null, time };
        expect(() => closingRowText(input, t), state).toThrow(RangeError);
        expect(() => closingPartText(input, t), state).toThrow(RangeError);
      }
    }
    // The two states with no date to say take none, and filing can have closed on a day nobody knows.
    const closed: ClosingInput = { state: 'closed', date: null, time: null };
    expect(closingRowText(closed, t)).toBe('Filing closed');
    expect(closingPartText(closed, t)).toBe('filing closed');
    expect(() => closingRowText(UNKNOWN, t)).not.toThrow();
    expect(() => closingRowText(NONE, t)).not.toThrow();
  });
});
