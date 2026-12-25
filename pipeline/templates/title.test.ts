import { describe, expect, it } from 'vitest';
import {
  LETTER_TOKEN_MAX,
  TitleError,
  deduplicatePlaceKind,
  fillLabel,
  fillTitle,
} from './title.ts';

describe('deduplicatePlaceKind', () => {
  it('collapses redundant lowercase place-kind suffixes while preserving official names', () => {
    expect(deduplicatePlaceKind('Oklahoma City city Council')).toBe('Oklahoma City Council');
    expect(deduplicatePlaceKind('Kansas City city Mayor')).toBe('Kansas City Mayor');
    expect(deduplicatePlaceKind('New Town town Board of Trustees')).toBe(
      'New Town Board of Trustees',
    );
    expect(deduplicatePlaceKind('Green Village village Council')).toBe('Green Village Council');
    expect(deduplicatePlaceKind('North Borough borough Council')).toBe('North Borough Council');
    expect(deduplicatePlaceKind('Adams County county Commission')).toBe('Adams County Commission');
    // Intentional official names without a trailing lowercase duplicate stay untouched.
    expect(deduplicatePlaceKind('Kansas City')).toBe('Kansas City');
    expect(deduplicatePlaceKind('Oklahoma City')).toBe('Oklahoma City');
    expect(deduplicatePlaceKind('Fixture City City Council, District 2')).toBe(
      'Fixture City City Council, District 2',
    );
    expect(deduplicatePlaceKind('Boulder city Council')).toBe('Boulder city Council');
  });
});

describe('fillTitle', () => {
  it('fills the jurisdiction and the label', () => {
    expect(
      fillTitle('{jurisdiction} City Council, {label}', {
        jurisdiction: 'Fixture City',
        label: 'District 2',
      }),
    ).toBe('Fixture City City Council, District 2');
  });

  it('deduplicates doubled place-kind suffixes from Census jurisdiction names', () => {
    expect(
      fillTitle('{jurisdiction} Council, {label}', {
        jurisdiction: 'Oklahoma City city',
        label: 'Ward 3',
      }),
    ).toBe('Oklahoma City Council, Ward 3');
    expect(
      fillTitle('{jurisdiction} Mayor', {
        jurisdiction: 'Kansas City city',
      }),
    ).toBe('Kansas City Mayor');
    expect(
      fillTitle('{jurisdiction} Board of Trustees', {
        jurisdiction: 'New Town town',
      }),
    ).toBe('New Town Board of Trustees');
  });

  it('fills the position and collapses whitespace', () => {
    expect(
      fillTitle('  State Representative,   District {label}, {position} ', {
        label: '7',
        position: 'Position 1',
      }),
    ).toBe('State Representative, District 7, Position 1');
  });

  it('throws on an unknown token', () => {
    expect(() => fillTitle('{jurisdiction} {seat}', { jurisdiction: 'Fixture City' })).toThrow(
      TitleError,
    );
  });

  it('throws when a token has no value', () => {
    expect(() =>
      fillTitle('{jurisdiction} City Council, {label}', { jurisdiction: 'Fixture City' }),
    ).toThrow(TitleError);
  });

  it('throws on a result longer than 200 characters', () => {
    expect(() => fillTitle('{jurisdiction} Council', { jurisdiction: 'F'.repeat(193) })).toThrow(
      TitleError,
    );
    expect(fillTitle('{jurisdiction} Council', { jurisdiction: 'F'.repeat(192) })).toHaveLength(
      200,
    );
  });

  it('throws on an empty result', () => {
    expect(() => fillTitle('{label}', { label: '   ' })).toThrow(TitleError);
  });
});

describe('fillLabel', () => {
  it('fills the number', () => {
    expect(fillLabel('District {n}', 3)).toBe('District 3');
    expect(fillLabel('Position {n}', 1)).toBe('Position 1');
  });

  it('throws on another token', () => {
    expect(() => fillLabel('District {seat}', 1)).toThrow(TitleError);
  });

  it('letter labels run A to C', () => {
    expect([1, 2, 3].map((n) => fillLabel('District {letter}', n))).toEqual([
      'District A',
      'District B',
      'District C',
    ]);
    expect(fillLabel('Position {letter}', LETTER_TOKEN_MAX)).toBe('Position Z');
    expect(fillLabel('1A0{n}', 9)).toBe('1A09');
  });

  it('a letter outside A to Z, or a pattern with both tokens, throws naming the pattern', () => {
    expect(() => fillLabel('Seat {letter}', 27)).toThrow(/Seat \{letter\}.*27/);
    expect(() => fillLabel('Seat {letter}', 0)).toThrow(TitleError);
    expect(() => fillLabel('Seat {n}{letter}', 1)).toThrow(TitleError);
    expect(() => fillLabel('Seat {n}{letter}', 1)).toThrow(/Seat \{n\}\{letter\}/);
  });
});
