import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { READ_PAGE_ROWS, readInPages } from './read-in-pages.ts';
import { getTestDb } from '../testing/index.ts';

async function pages(rows: number): Promise<number[][]> {
  const seen: number[][] = [];
  await readInPages(
    getTestDb(),
    sql<{ n: number }>`select n from generate_series(${1}::int, ${rows}::int) n order by n desc`,
    (page) => {
      seen.push(page.map((row) => row.n));
      return Promise.resolve();
    },
  );
  return seen;
}

describe('readInPages', () => {
  it('hands over every row once, in order, a page at a time', async () => {
    for (const rows of [1, READ_PAGE_ROWS - 1, READ_PAGE_ROWS, 2 * READ_PAGE_ROWS + 1]) {
      const seen = await pages(rows);
      expect(seen.flat()).toEqual(Array.from({ length: rows }, (_, i) => rows - i));
      expect(seen).toHaveLength(Math.ceil(rows / READ_PAGE_ROWS));
    }
    expect(await pages(0)).toEqual([]);
  });

  it('ends the read with what a page throws, and frees the connection', async () => {
    const query = sql<{ n: number }>`select n from generate_series(1, 2000) n`;
    let calls = 0;
    const read = readInPages(getTestDb(), query, () => {
      calls += 1;
      return Promise.reject(new Error('stop'));
    });
    await expect(read).rejects.toThrow('stop');
    expect(calls).toBe(1);
    expect((await pages(3)).flat()).toEqual([3, 2, 1]);
  });

  it('reads only', async () => {
    const read = readInPages(getTestDb(), sql<{ n: number }>`select 1 as n`, async (_rows, tx) => {
      await tx.execute(sql`create table never_made (id int)`);
    });
    await expect(read).rejects.toThrow();
  });
});
