import { describe, expect, it } from 'vitest';
import {
  looksLikeAddress,
  SEARCH_LOG_OFFICE_IDS,
  SEARCH_LOG_QUERY_CHARS,
  SEARCH_LOG_TOP_POWERS,
  searchLogRow,
} from './log.ts';
import { normalizeQuery } from './normalize.ts';

function officeIds(count: number): string[] {
  return Array.from({ length: count }, (_, i) => `office-${String(i).padStart(3, '0')}`);
}

function logged(raw: string, count: number): ReturnType<typeof searchLogRow> {
  return searchLogRow(raw, normalizeQuery(raw), [], officeIds(count));
}

describe('searchLogRow', () => {
  it("follows the contract's table", () => {
    expect(logged('Who sets my electric rates?', 3)?.query).toBe('who sets my electric rates');
    expect(logged('123 Main St', 1)).toBeNull();
    expect(logged('rates near 27601', 2)).toBeNull();
    expect(logged('jane@example.test', 1)).toBeNull();
    expect(logged('sheriff', 0)).toBeNull();
    expect(logged('wake county board 4', 2)?.query).toBe('wake county board 4');
  });

  it('is not logged when the query normalizes to nothing', () => {
    expect(searchLogRow('???', null, [], officeIds(2))).toBeNull();
  });

  it('is not logged with an @ anywhere', () => {
    expect(logged('rates @home', 2)).toBeNull();
  });

  it('builds the row', () => {
    expect(SEARCH_LOG_QUERY_CHARS).toBe(80);
    expect(SEARCH_LOG_TOP_POWERS).toBe(5);
    expect(SEARCH_LOG_OFFICE_IDS).toBe(50);

    const long = `${'abcd '.repeat(23)}xyzzy`;
    expect(long).toHaveLength(120);
    const kept = [
      { powerId: 'p1', score: 0.987654 },
      { powerId: 'p2', score: 0.123456 },
      { powerId: 'p3', score: 0.5 },
      { powerId: 'p4', score: 0.33335 },
      { powerId: 'p5', score: 0.4 },
      { powerId: 'p6', score: 0.39 },
      { powerId: 'p7', score: 0.38 },
    ];
    const row = searchLogRow(long, long, kept, officeIds(60));
    // Character 80 is a space, so the cut is end-trimmed to 79.
    expect(row?.query).toBe('abcd '.repeat(16).trimEnd());
    expect(row?.query.endsWith(' ')).toBe(false);
    expect(row?.power_scores).toEqual([
      { power_id: 'p1', score: 0.9877 },
      { power_id: 'p2', score: 0.1235 },
      { power_id: 'p3', score: 0.5 },
      { power_id: 'p4', score: 0.3334 },
      { power_id: 'p5', score: 0.4 },
    ]);
    expect(row?.result_count).toBe(60);
    expect(row?.result_office_ids).toEqual(officeIds(50));

    const solid = 'a'.repeat(120);
    expect(searchLogRow(solid, solid, [], officeIds(1))?.query).toBe('a'.repeat(80));
  });
});

describe('looksLikeAddress', () => {
  it('finds ZIP codes, house numbers and street suffixes', () => {
    for (const raw of [
      '27601-1234',
      '1600 pennsylvania ave',
      '12b main',
      'rates near 27601',
      '123 Main St',
      'near 42 north elm street',
    ]) {
      expect(looksLikeAddress(raw), raw).toBe(true);
    }
  });

  it('leaves district numbers and route names alone', () => {
    for (const raw of [
      'district 4 board',
      'wake county board 4',
      'route 66 museum board',
      'who sets my electric rates',
    ]) {
      expect(looksLikeAddress(raw), raw).toBe(false);
    }
  });
});
