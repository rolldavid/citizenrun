import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import {
  editDistance,
  escapeLike,
  nearSearches,
  searchPeopleSql,
  searchUsersSql,
} from './search.ts';
import type { TypedWord } from './search.ts';

// The user and person branches of name search: the LIKE escape and the statements' bound
// values.

const VIEWER = '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5fd1';

describe('user search', () => {
  it('escapeLike escapes backslash, percent and underscore', () => {
    expect(escapeLike('test_1')).toBe('test\\_1');
    expect(escapeLike('50%')).toBe('50\\%');
    expect(escapeLike('a\\b')).toBe('a\\\\b');
    expect(escapeLike('%_\\')).toBe('\\%\\_\\\\');
    expect(escapeLike('plain')).toBe('plain');
    expect(escapeLike('')).toBe('');
  });

  it('the viewer and the prefix are bound values, never text', () => {
    const query = new PgDialect().sqlToQuery(searchUsersSql(VIEWER, "o'neil_%"));
    expect(query.sql).not.toContain(VIEWER);
    expect(query.sql).not.toContain('neil');
    expect(query.params).toContain(VIEWER);
    expect(query.params).toContain("o'neil\\_\\%");
    expect(query.params).toContain("o'neil_%");
    expect(query.sql).toContain('"u"."status"');
    expect(query.sql).toContain('"users" "u"');
  });
});

describe('person search', () => {
  it('the query is a bound value and the threshold is never set', () => {
    const query = new PgDialect().sqlToQuery(searchPeopleSql("o'brien smith"));
    expect(query.sql).not.toContain('brien');
    expect(query.params).toEqual(["o'brien smith", "o'brien smith"]);
    expect(query.sql).not.toContain('similarity_threshold');
    expect(query.sql).toContain('p.name %');
    expect(query.sql).toContain('limit 20');
  });
});

describe('a misspelled word', () => {
  it.each([
    ['mayor', 'mayor', 0],
    ['mayer', 'mayor', 1],
    ['sherrif', 'sheriff', 2],
    ['cuonti', 'counti', 1],
    ['', 'mayor', 5],
    ['clerk', '', 5],
  ])('%s is as many edits from %s as letters added, dropped, changed or swapped', (a, b, edits) => {
    expect(editDistance(a, b)).toBe(edits);
    expect(editDistance(b, a)).toBe(edits);
  });

  /** A typed word with the words near it; an office type's word ends in `*`. */
  function typed(word: string, ...near: string[]): TypedWord {
    return {
      word,
      known: near.includes(word),
      near: near.map((text) => ({ word: text.replace('*', ''), ofOffice: text.endsWith('*') })),
    };
  }

  it("is the word of an office's type before any other, and only within its edits", () => {
    expect(nearSearches([typed('sherrif', 'sherri', 'sherril', 'sheriff*', 'sherman')])).toEqual({
      corrected: "('sherrif'|'sheriff')",
      near: "('sherrif'|'sherri'|'sherril'|'sheriff'|'sherman')",
      without: [],
    });
    expect(nearSearches([typed('harbr', 'harbin', 'harbor', 'harbour')]).corrected).toBe(
      "('harbr'|'harbor')",
    );
    expect(nearSearches([typed('juda', 'jud', 'judg*')]).corrected).toBeNull();
  });

  it("is corrected to an office type's word alone when an office holds it as typed", () => {
    expect(nearSearches([typed('mayer', 'mayer', 'meyer', 'mayor*')])).toEqual({
      corrected: "('mayer'|'mayor')",
      near: null,
      without: [],
    });
    expect(nearSearches([typed('smith', 'smith', 'smyth')]).corrected).toBeNull();
  });

  it('leaves out each word of a few in turn, and none of many', () => {
    const words = [typed('wake', 'wake'), typed('sherrif', 'sheriff*'), typed('nc')];
    expect(nearSearches(words)).toEqual({
      corrected: "('wake')&('sherrif'|'sheriff')&('nc')",
      near: "('wake')&('sherrif'|'sheriff')&('nc')",
      without: [
        "('sherrif'|'sheriff')&('nc')",
        "('wake')&('nc')",
        "('wake')&('sherrif'|'sheriff')",
      ],
    });
    expect(nearSearches(Array.from({ length: 7 }, () => typed('wake', 'wake'))).without).toEqual(
      [],
    );
  });

  it('is quoted, so its characters are never an operator', () => {
    expect(nearSearches([typed("o'br|en\\", 'x')]).near).toBe("('o''br|en\\\\'|'x')");
  });
});
