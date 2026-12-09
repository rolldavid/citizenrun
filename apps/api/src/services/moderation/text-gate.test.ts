import { describe, expect, it } from 'vitest';
import { FIXTURE_KEYWORD_LISTS } from './__fixtures__/keyword-lists.fixtures.ts';
import { SLURS } from './keyword-lists/slurs.ts';
import { THREATS } from './keyword-lists/threats.ts';
import { createKeywordMatcher, normalizeForKeywords } from './text-gate.ts';

const match = createKeywordMatcher(FIXTURE_KEYWORD_LISTS);

describe('keyword matching', () => {
  it('a term matches as a whole word', () => {
    expect(match('a zzslurword here')).toBe('slurs');
    expect(match('zzslurwordy')).toBeNull();
    expect(match('xzzslurword')).toBeNull();
  });

  it('a phrase matches across punctuation and case', () => {
    expect(match('ZZ, threat... PHRASE!')).toBe('threats');
    expect(match('zz slur-phrase')).toBe('slurs');
    expect(match('zz threat phrases')).toBeNull();
  });

  it('digit and symbol folds are applied', () => {
    expect(match('zz5lurw0rd')).toBe('slurs');
    expect(match('zz$lurword')).toBe('slurs');
  });

  it('zero-width and soft hyphens do not split a word', () => {
    expect(match('zzslur\u200Bword')).toBe('slurs');
    expect(match('zzslur\u00ADword')).toBe('slurs');
    expect(match('zzslur\u2060word and \uFEFFmore')).toBe('slurs');
  });

  it('full-width letters fold through NFKC', () => {
    expect(match('\uFF5A\uFF5A\uFF53\uFF4C\uFF55\uFF52\uFF57\uFF4F\uFF52\uFF44')).toBe('slurs');
  });

  it('slurs are tested before threats', () => {
    expect(createKeywordMatcher({ slurs: ['zzboth'], threats: ['zzboth'] })('zzboth')).toBe(
      'slurs',
    );
  });

  it('profanity aimed at an official is not caught', () => {
    expect(match('the mayor is a damn fool')).toBeNull();
  });

  it('normalising collapses every run of other characters to one space', () => {
    expect(normalizeForKeywords('  A--b\u00A0\u00A0c!  ')).toBe('a b c');
  });

  it('the shipped lists are well formed', () => {
    for (const list of [SLURS, THREATS]) {
      expect(list.length).toBeGreaterThan(0);
      expect(new Set(list).size).toBe(list.length);
      // The terms are never printed: a failing case names only its index.
      const malformed = list.flatMap((term, index) =>
        term !== '' && term === normalizeForKeywords(term) && !/\p{N}/u.test(term) ? [] : [index],
      );
      expect(malformed).toEqual([]);
    }
  });
});
