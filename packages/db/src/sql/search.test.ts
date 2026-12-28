import { FALLBACK_TIME_ZONE } from '@citizenrun/shared';
import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { editDistance, nearSearches } from './office-names.ts';
import type { TypedWord } from './office-names.ts';
import { escapeLike, searchPeopleSql, searchUsersSql } from './search.ts';

// The user and person branches of name search: the LIKE escape and the statements' bound
// values.

const NOW = new Date('2027-03-05T12:00:30.000Z');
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
    const query = new PgDialect().sqlToQuery(searchPeopleSql("o'brien smith", NOW));
    expect(query.sql).not.toContain('brien');
    expect(new Set(query.params)).toEqual(
      new Set(["o'brien smith", NOW.toISOString(), FALLBACK_TIME_ZONE]),
    );
    expect(query.sql).not.toContain('similarity_threshold');
    expect(query.sql).toContain('p.name %');
    expect(query.sql).toContain('limit 20');
  });

  it('looks for initials joined and apart, and for a whole name only in a text of more than two words', () => {
    const query = (text: string) => new PgDialect().sqlToQuery(searchPeopleSql(text, NOW));
    expect(query('j q veldane').params).toContain('jq veldane');
    expect(query('jq veldane').params).toContain('j q veldane');
    expect(query('marla quist').sql).not.toContain('word_similarity');
    expect(query('mayor marla quist').sql).toContain('word_similarity');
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
      common: false,
      same: [],
      near: near.map((text) => ({
        word: text.replace('*', ''),
        ofOffice: text.endsWith('*'),
        oneEdit: false,
      })),
    };
  }

  it("is the word of an office's type before any other, and only within its edits", () => {
    const sheriff = nearSearches([typed('sherrif', 'sherri', 'sherril', 'sheriff*', 'sherman')]);
    expect(sheriff.kept).toBeNull();
    expect(sheriff.corrected).toBe("('sheriff')");
    expect(sheriff.near).toBe("('sheriff'|'sherri'|'sherril'|'sherman')");
    expect(nearSearches([typed('harbr', 'harbin', 'harbor', 'harbour')]).corrected).toBe(
      "('harbor')",
    );
    expect(nearSearches([typed('juda', 'judas', 'judg*')]).corrected).toBe("('judg')");
    expect(nearSearches([typed('12b', '12c', '12')]).near).toBeNull();
  });

  it("is corrected to an office type's word alone when an office holds it as typed", () => {
    const mayer = nearSearches([typed('mayer', 'mayer', 'meyer', 'mayor*')]);
    expect(mayer.kept).toBe("('mayer')");
    expect(mayer.corrected).toBe("('mayer'|'mayor')");
    expect(nearSearches([typed('smith', 'smith', 'smyth')]).corrected).toBeNull();
    // It may still be a mistake for a word one edit away: "lane" for "lake".
    expect(nearSearches([typed('lane', 'lane', 'lake', 'lance', 'landis')]).near).toBe(
      "('lane'|'lake'|'lance')",
    );
  });

  it('is one edit from a word whose ending the mistake hides', () => {
    // "paific" keeps its ending and "pacific" is stored as "pacif": three edits apart.
    const near = { word: 'pacif', ofOffice: false, oneEdit: false };
    const paific = typed('paific');
    expect(nearSearches([{ ...paific, near: [near] }]).corrected).toBeNull();
    expect(nearSearches([{ ...paific, near: [{ ...near, oneEdit: true }] }]).corrected).toBe(
      "('pacif')",
    );
  });

  it('is left out first when no office holds it and none is near', () => {
    const words = [typed('wake', 'wake'), typed('sherrif', 'sheriff*'), typed('xq')];
    const searches = nearSearches(words);
    // One word of three is too little to go by, and one of two.
    expect(searches.kept).toBeNull();
    expect(searches.corrected).toBe("('wake')&('sheriff')");
    expect(nearSearches([typed('wake', 'wake'), typed('xq')]).kept).toBeNull();
    // A question names no office, so none of its words is left out.
    expect(nearSearches(words, true).corrected).toBeNull();
    expect(searches.single).toEqual(["('wake')", "('sheriff')"]);
  });

  it('leaves out one word and then two, however many there are', () => {
    const words = ['alder', 'falls', 'dock', 'ward'].map((word) => typed(word, word));
    const ward = words[3];
    if (ward !== undefined) {
      words[3] = { ...ward, common: true };
    }
    const searches = nearSearches(words);
    expect(searches.withoutCommon).toBe("(('alder')&('falls')&('dock'))");
    expect(searches.withoutRare).toBe(
      "(('falls')&('dock')&('ward'))|(('alder')&('dock')&('ward'))|(('alder')&('falls')&('ward'))",
    );
    expect(searches.withoutTwo?.split('|')).toHaveLength(6);
    const many = Array.from({ length: 30 }, (_, n) =>
      typed(`word${String(n)}`, `word${String(n)}`),
    );
    // Each pair left out is a part of one text search, so the words it is made from are few.
    expect(nearSearches(many).withoutTwo?.split('|')).toHaveLength(28);
  });

  it('is also looked for as a word it is the same as', () => {
    const elm = nearSearches([{ ...typed('elm'), same: ['ash/elm'] }]);
    expect(elm.kept).toBe("('ash/elm')");
    expect(elm.whole).toBe(true);
    const ordinal = { ...typed('18th', '18th'), same: ['18'] };
    expect(nearSearches([ordinal, typed('precinct', 'precinct')]).kept).toBe(
      "('18th'|'18')&('precinct')",
    );
  });

  it('is never corrected to a shorter word of three letters or fewer', () => {
    const law = nearSearches([typed('law', 'la', 'lab', 'lawn')]);
    expect(law.corrected).toBe("('lab'|'lawn')");
    expect(law.near).toBeNull();
    expect(nearSearches([typed('laws', 'law', 'laws')]).near).toBeNull();
    // "dennings" is stored as "den": the word one edit away is as long as the typed one.
    const den = { word: 'den', ofOffice: false, oneEdit: true };
    expect(nearSearches([{ ...typed('dennnig'), near: [den] }]).corrected).toBe("('den')");
  });

  it('tells which office is meant only with one that few offices hold', () => {
    const common = (word: string) => ({ ...typed(word, word), common: true });
    const unknown = typed('hogwart');
    expect(nearSearches([unknown, common('school'), common('board')]).kept).toBeNull();
    const kept = nearSearches([unknown, typed('kelton', 'kelton'), common('board')]);
    expect(kept.kept).toBe("('kelton')&('board')");
    expect(kept.whole).toBe(false);
    // Every word is there, so there is nothing to tell apart.
    expect(nearSearches([common('school'), common('board')]).kept).toBe("('school')&('board')");
  });

  it('is quoted, so its characters are never an operator', () => {
    expect(nearSearches([typed("o'br|en\\", 'xyl|m')]).near).toBe("('xyl|m')");
    expect(nearSearches([typed("o'br|en\\", "o'br|en\\")]).kept).toBe("('o''br|en\\\\')");
  });
});
