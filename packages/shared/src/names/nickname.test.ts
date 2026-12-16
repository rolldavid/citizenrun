import { describe, expect, it } from 'vitest';
import { nicknameHit } from './nickname.ts';

const PAIRS: ReadonlySet<string> = new Set([
  'william|bill',
  'christopher|chris',
  'christopher|kit',
]);

describe('nicknameHit', () => {
  it('a known pair is a hit both ways', () => {
    expect(nicknameHit('Bill', 'William', null, null, PAIRS)).toBe(true);
    expect(nicknameHit('William', 'Bill', null, null, PAIRS)).toBe(true);
  });

  it('two nicknames of one canonical name are a hit', () => {
    expect(nicknameHit('Chris', 'Kit', null, null, PAIRS)).toBe(true);
    expect(nicknameHit('KIT', 'chris', null, null, PAIRS)).toBe(true);
  });

  it('a quoted nickname equal to the other first name is a hit', () => {
    expect(nicknameHit('Robert', 'Bob', 'Bob', null, PAIRS)).toBe(true);
    expect(nicknameHit('Bobby', 'Robert', null, 'Bobby', PAIRS)).toBe(true);
    expect(nicknameHit(null, 'Bob', 'Bob', null, PAIRS)).toBe(true);
  });

  it('equal names are not a hit, accents and case aside', () => {
    expect(nicknameHit('José', 'Jose', null, null, PAIRS)).toBe(false);
    expect(nicknameHit('Bill', 'bill', 'Bill', null, PAIRS)).toBe(false);
  });

  it('names that are no pair are not a hit', () => {
    expect(nicknameHit('Bill', 'Christopher', null, null, PAIRS)).toBe(false);
    expect(nicknameHit('Robert', 'Bob', null, null, PAIRS)).toBe(false);
  });

  it('a null first name gives false', () => {
    expect(nicknameHit(null, 'William', null, null, PAIRS)).toBe(false);
    expect(nicknameHit('Bill', null, null, null, PAIRS)).toBe(false);
    expect(nicknameHit(null, null, null, null, PAIRS)).toBe(false);
  });
});
