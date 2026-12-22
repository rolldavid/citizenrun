import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { escapeLike, searchPeopleSql, searchUsersSql } from './search.ts';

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
