import { describe, expect, it } from 'vitest';

import { NEWS_PER_PERSON_MAX, resultNews, rowsFor } from './office-news-rows.ts';

const BUNDLE = '01900000-0000-7000-8000-000000000001';
const DAY = '2026-11-03';

function idOf(n: number): string {
  return `01900000-0000-7000-8000-1${String(n).padStart(11, '0')}`;
}

/** The results of `count` offices, the first of which is the office `from`. */
function news(count: number, from = 0) {
  const offices = Array.from({ length: count }, (_, n) => idOf(from + n));
  return resultNews(
    BUNDLE,
    offices.map((officeId) => ({ officeId, electionDate: DAY, people: [] })),
  ).items;
}

const officesOf = (rows: { target: unknown }[]) =>
  rows.map((row) => (row.target as { id: string }).id);

describe('the rows of one person', () => {
  it('are one for each office, up to the limit', () => {
    const { rows, counted, leftOut } = rowsFor(news(NEWS_PER_PERSON_MAX));
    expect(officesOf(rows)).toEqual(news(NEWS_PER_PERSON_MAX).map((item) => item.officeId));
    expect([counted, leftOut]).toEqual([0, 0]);
    expect(rowsFor([])).toEqual({ rows: [], counted: 0, leftOut: 0 });
  });

  it('are one row with the true number beyond it', () => {
    const { rows, counted, leftOut } = rowsFor(news(1200));
    expect(rows).toHaveLength(1);
    const { summary } = rows[0]?.target as { summary: { office_count: number; keys: string[] } };
    expect(summary.office_count).toBe(1200);
    // It keeps no more than this to tell nothing of them again.
    expect(summary.keys).toHaveLength(1000);
    expect([counted, leftOut]).toEqual([1200, 0]);
  });

  it('are none for what a load told already', () => {
    const marks = new Set([`${idOf(0)}:${DAY}`]);
    const told = { offices: new Set<string>(), summed: false, marks };
    expect(officesOf(rowsFor(news(2), told).rows)).toEqual([idOf(1)]);
  });

  it('are none after the one row of a load, and what came later is counted', () => {
    const told = { offices: new Set<string>(), summed: true, marks: new Set<string>() };
    expect(rowsFor(news(7), told)).toEqual({ rows: [], counted: 0, leftOut: 7 });
  });

  it('go on one by one up to the limit once a load has told offices one by one', () => {
    const told = {
      offices: new Set([idOf(0), idOf(1), idOf(2)]),
      summed: false,
      marks: new Set<string>(),
    };
    const { rows, counted, leftOut } = rowsFor(news(8, 10), told);
    expect(officesOf(rows)).toEqual([idOf(10), idOf(11)]);
    expect([counted, leftOut]).toEqual([0, 6]);
  });
});
