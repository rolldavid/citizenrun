import { describe, expect, it } from 'vitest';

import { charactersOver, hasMeaning, insertAt, sendsOnKey } from './message-text';

describe('hasMeaning', () => {
  it('a letter, a sign, a figure and an emoji are something to send', () => {
    for (const text of [
      'a',
      ' a ',
      '?',
      '0',
      '\u00E9',
      '\u4F60',
      '\u{1F600}',
      '\u2764\uFE0F',
      '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}',
      '\u{1F1FA}\u{1F1F8}',
      '1\uFE0F\u20E3',
      '\u{1F44D}\u{1F3FD}',
      '\n\u{1F600}\n',
    ]) {
      expect(hasMeaning(text), JSON.stringify(text)).toBe(true);
    }
  });

  it('nothing, white space and characters nobody sees are not', () => {
    for (const text of [
      '',
      ' ',
      '\n\n',
      '\t \u00A0\u3000',
      '\u200B',
      '\u200D',
      '\u2060\uFEFF',
      '\uFE0F',
      '\u200E\u200F\u202A\u2069',
      '\u0000\u0007\u001B',
      '\u00AD',
      '\u3164\u115F\uFFA0\u2800',
      '\u{E0020}\u{E007F}',
    ]) {
      expect(hasMeaning(text), JSON.stringify(text)).toBe(false);
    }
  });
});

describe('charactersOver', () => {
  it('counts an emoji as one, and no space round the text', () => {
    expect(charactersOver('\u{1F600}'.repeat(5), 5)).toBe(0);
    expect(charactersOver(`  ${'\u{1F600}'.repeat(5)}  `, 5)).toBe(0);
    expect(charactersOver('\u{1F600}'.repeat(7), 5)).toBe(2);
    expect(charactersOver('', 5)).toBe(0);
  });
});

describe('insertAt', () => {
  it('goes in at the caret, and in place of what is selected', () => {
    expect(insertAt('Hello', { start: 5, end: 5 }, '\u{1F600}')).toEqual({
      text: 'Hello\u{1F600}',
      caret: 7,
    });
    expect(insertAt('Hello', { start: 2, end: 2 }, '!')).toEqual({ text: 'He!llo', caret: 3 });
    expect(insertAt('Hello', { start: 1, end: 4 }, '!')).toEqual({ text: 'H!o', caret: 2 });
    // A selection made from its end to its start is the same one.
    expect(insertAt('Hello', { start: 4, end: 1 }, '!')).toEqual({ text: 'H!o', caret: 2 });
  });

  it('a place the text no longer has is its end', () => {
    expect(insertAt('Hi', { start: 9, end: 12 }, '!')).toEqual({ text: 'Hi!', caret: 3 });
    expect(insertAt('', { start: 0, end: 0 }, '!')).toEqual({ text: '!', caret: 1 });
  });
});

describe('sendsOnKey', () => {
  const enter = { key: 'Enter', shiftKey: false, isComposing: false, keyCode: 13 };

  it('Enter sends on a real keyboard, and Shift with it makes a line', () => {
    expect(sendsOnKey(enter, true)).toBe(true);
    expect(sendsOnKey({ ...enter, shiftKey: true }, true)).toBe(false);
    expect(sendsOnKey({ ...enter, key: 'a' }, true)).toBe(false);
  });

  it('an Enter that takes a word from an input method sends nothing', () => {
    expect(sendsOnKey({ ...enter, isComposing: true }, true)).toBe(false);
    // One browser ends the word first and gives the key this code alone.
    expect(sendsOnKey({ ...enter, keyCode: 229 }, true)).toBe(false);
  });

  it("a phone's return key makes a line, in the app and in its browser", () => {
    expect(sendsOnKey({ key: 'Enter' }, true)).toBe(false);
    expect(sendsOnKey(enter, false)).toBe(false);
  });
});
