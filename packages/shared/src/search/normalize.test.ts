import { describe, expect, it } from 'vitest';
import {
  normalizeQuery,
  QUESTION_WORDS,
  SEARCH_MAX_QUERY_CHARS,
  startsWithQuestionWord,
} from './normalize.ts';

describe('normalizeQuery', () => {
  it('follows the four examples', () => {
    expect(normalizeQuery('Who sets my electric rates?')).toBe('who sets my electric rates');
    expect(normalizeQuery('  WAKE   County   Sheriff ')).toBe('wake county sheriff');
    expect(normalizeQuery("José's  rates!!")).toBe("josé's rates");
    expect(normalizeQuery('???')).toBeNull();
  });

  it('keeps hyphens and apostrophes', () => {
    expect(normalizeQuery("Co-op board's rates")).toBe("co-op board's rates");
  });

  it('straightens curly quotes', () => {
    expect(normalizeQuery('Who’s my DA?')).toBe("who's my da");
    expect(normalizeQuery('“rates”')).toBe('rates');
    expect(normalizeQuery('‘a’ ‚b‛ ′5')).toBe("'a' 'b' '5");
  });

  it('applies NFKC', () => {
    expect(normalizeQuery('ＷＨＯ')).toBe('who');
    expect(normalizeQuery('ﬁre chief')).toBe('fire chief');
  });

  it('cuts at 200 code points', () => {
    expect(SEARCH_MAX_QUERY_CHARS).toBe(200);
    expect(normalizeQuery('a'.repeat(250))).toBe('a'.repeat(200));

    const spaced = normalizeQuery(`${'a'.repeat(199)} ${'b'.repeat(20)}`);
    expect(spaced).toBe('a'.repeat(199));
    expect(Array.from(spaced ?? '').length).toBeLessThanOrEqual(200);
    expect(spaced?.endsWith(' ')).toBe(false);

    // U+10428 is a lower-case letter outside the basic plane: two UTF-16 code units, one code point.
    const astral = '\u{10428}';
    const cut = normalizeQuery(`${'a'.repeat(199)}${astral}${'c'.repeat(10)}`);
    expect(cut).toBe(`${'a'.repeat(199)}${astral}`);
    expect(Array.from(cut ?? '')).toHaveLength(200);
  });

  it('empty input is null', () => {
    expect(normalizeQuery('')).toBeNull();
    expect(normalizeQuery('   ')).toBeNull();
    expect(normalizeQuery('!!! ???')).toBeNull();
  });

  it('turns every other character into one space', () => {
    expect(normalizeQuery('rates,\ttaxes;\n\nbonds / levies')).toBe('rates taxes bonds levies');
  });
});

describe('startsWithQuestionWord', () => {
  const words = [
    'who',
    'whom',
    'whose',
    'what',
    'which',
    'where',
    'when',
    'why',
    'how',
    'can',
    'could',
    'does',
    'do',
    'is',
    'are',
    'will',
    'should',
  ];

  it('is true for each of the 17 question words at the start', () => {
    expect(QUESTION_WORDS.size).toBe(17);
    expect([...QUESTION_WORDS].sort()).toEqual([...words].sort());
    for (const word of words) {
      expect(startsWithQuestionWord(`${word} runs the jail`), word).toBe(true);
      expect(startsWithQuestionWord(word), word).toBe(true);
    }
  });

  it('matches the whole first word, not a prefix', () => {
    expect(startsWithQuestionWord('whoever runs')).toBe(false);
    expect(startsWithQuestionWord('the who')).toBe(false);
    expect(startsWithQuestionWord('wake county sheriff')).toBe(false);
  });
});
