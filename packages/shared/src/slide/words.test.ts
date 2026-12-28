import { describe, expect, it } from 'vitest';
import { normalizeSlideText, postWords, slideWords } from './words.ts';

const box = (text: string, x: number, y: number) => ({ text, x, y });

describe('normalizeSlideText', () => {
  it('keeps line breaks and turns every line end into one', () => {
    expect(normalizeSlideText('a\r\nb\rc\u2028d\u2029e\u0085f\n\ng')).toBe('a\nb\nc\nd\ne\nf\n\ng');
  });

  it('drops what would hide or reorder words and what the database refuses', () => {
    expect(normalizeSlideText('  a\u202Eb\u2066c\u2069 ')).toBe('abc');
    expect(normalizeSlideText('a\u0000b\tc\u007Fd\u009Fe')).toBe('a b c d e');
    expect(normalizeSlideText('a\uD800b\uDC00c')).toBe('abc');
  });

  it('composes letters and leaves emoji and other scripts whole', () => {
    expect(normalizeSlideText('e\u0301')).toBe('\u00E9');
    const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467} \u6295\u7968 \u0627\u0646';
    expect(normalizeSlideText(family)).toBe(family);
  });
});

describe('slideWords', () => {
  it('reads top to bottom, then left to right, whatever the drawing order', () => {
    const boxes = [box('last', 0.1, 0.9), box('right', 0.8, 0.2), box('left', 0.1, 0.2)];
    expect(slideWords({ v: 1, boxes })).toBe('left\nright\nlast');
  });

  it('reads a design of an unknown version or with unknown ids', () => {
    expect(slideWords({ v: 9, boxes: [{ text: 'seen', font: 'gone' }] })).toBe('seen');
  });

  it('puts what the stickers say where they stand among the words', () => {
    const sticker = (text: string, x: number, y: number) => ({ sticker: 'vote', text, x, y });
    const boxes = [box('below', 0.5, 0.8), sticker('Vote', 0.5, 0.5), box('above', 0.5, 0.2)];
    expect(slideWords({ v: 1, boxes })).toBe('above\nVote\nbelow');
    expect(postWords(null, [{ boxes: [sticker('\u{1F389}', 0, 0)] }])).toBe('\u{1F389}');
  });

  it('is null when there are no words', () => {
    const empty: unknown[] = [null, undefined, 'text', [], {}, { boxes: 'x' }, { boxes: [] }];
    for (const design of [...empty, { boxes: [null, { text: 4 }, box('  ', 0, 0)] }]) {
      expect(slideWords(design)).toBeNull();
    }
  });
});

describe('postWords', () => {
  it('is the caption and then each slide in order', () => {
    const slides = [{ boxes: [box('one', 0, 0)] }, null, { boxes: [box('two', 0, 0)] }];
    expect(postWords('caption', slides)).toBe('caption\none\ntwo');
    expect(postWords(null, slides)).toBe('one\ntwo');
    expect(postWords('caption', [null])).toBe('caption');
  });

  it('is null when the post says nothing', () => {
    expect(postWords(null, [null, null])).toBeNull();
    expect(postWords('', [])).toBeNull();
  });
});
