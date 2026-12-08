import { describe, expect, it } from 'vitest';
import { isIdentityName } from './identity-test.ts';

const TERMS = ['ISRAELI', 'PALESTINIAN', 'JEWISH', 'ARAB', 'MUSLIM', 'IRANIAN', 'LEBANESE'];

describe('isIdentityName', () => {
  it.each(TERMS)('%s alone, beside AMERICAN and inside punctuation', (term) => {
    expect(isIdentityName(`${term} FIXTURE PAC`, TERMS)).toBe(true);
    expect(isIdentityName(`AMERICAN ${term} COMMITTEE PAC`, TERMS)).toBe(true);
    expect(isIdentityName(`${term} AMERICAN PAC`, TERMS)).toBe(true);
    expect(isIdentityName(`FIXTURE (${term}) PAC`, TERMS)).toBe(true);
    expect(isIdentityName(`${term}-AMERICAN PAC`, TERMS)).toBe(true);
  });

  it('a subject name is not an identity term', () => {
    expect(isIdentityName('ISRAEL FIXTURE PAC', TERMS)).toBe(false);
    expect(isIdentityName('GAZA FIXTURE PAC', TERMS)).toBe(false);
    expect(isIdentityName('FIXTURE PAC', TERMS)).toBe(false);
  });

  it('a term inside a longer word does not match', () => {
    expect(isIdentityName('ARABIA FIXTURE PAC', ['ARAB'])).toBe(false);
    expect(isIdentityName('FIXTURE ARABS PAC', ['ARAB'])).toBe(false);
  });

  it('lower-case input matches', () => {
    expect(isIdentityName('arab-american fixture pac', TERMS)).toBe(true);
    expect(isIdentityName('ARAB AMERICAN PAC', ['arab american'])).toBe(true);
  });

  it('a term of several words matches only as consecutive words', () => {
    expect(isIdentityName('ARAB AMERICAN PAC', ['ARAB AMERICAN'])).toBe(true);
    expect(isIdentityName('ARAB FIXTURE AMERICAN PAC', ['ARAB AMERICAN'])).toBe(false);
    expect(isIdentityName('FIXTURE PAC', [])).toBe(false);
    expect(isIdentityName('FIXTURE PAC', ['  '])).toBe(false);
  });
});
