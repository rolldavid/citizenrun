import { sql } from 'drizzle-orm';
import { ID_CHUNK, chunk } from '../bundle/chunk.ts';
import type { Db, Tx } from '../client.ts';

/** The words of the given offices that `search_words` does not hold yet. */
async function newWords(tx: Db | Tx, officeIds: readonly string[]): Promise<string[]> {
  const rows = await tx.execute<{ word: string }>(
    sql`-- index: offices_pkey, search_words_pkey
select distinct w.word
from offices o cross join unnest(tsvector_to_array(o.search)) as w(word)
where o.id = any(${sql.param(officeIds)}::uuid[])
  and not exists (select from search_words s where s.word = w.word)`,
    'objects',
  );
  return rows.map((row) => row.word);
}

/**
 * Adds words to `search_words`, from which a misspelled word is corrected. Two writers of the same
 * new word wait for each other until one commits, so a writer adds all of its words in one statement
 * and in word order: then no two wait in a circle.
 */
async function addSearchWords(tx: Db | Tx, words: readonly string[]): Promise<void> {
  if (words.length > 0) {
    await tx.execute(
      sql`insert into search_words (word)
          select word from unnest(${sql.param(words)}::text[]) as w(word) order by word
          on conflict do nothing`,
    );
  }
}

/**
 * Rewrites offices.search for the given offices from title (A), jurisdiction and district names
 * (B) and office type name (B); moves updated_at on, never back. Returns the rows updated. An empty
 * list sends no statement. On load, supply the load time. A row already written at that time or
 * later, with an unchanged vector, is left as it is. Only count physical updates in that case.
 * The words of every given office are in `search_words` after it, also of one left as it is. Give
 * all the offices of a transaction in one call: it writes them in parts, and their words once.
 * L-office-search (D-292, D-459): the text-search configuration is always 'english'.
 */
export async function refreshOfficeSearch(
  tx: Db | Tx,
  officeIds: readonly string[],
  loadTime?: Date,
): Promise<number> {
  const vector = sql`setweight(to_tsvector('english', coalesce(o.title, '')), 'A')
           || setweight(to_tsvector('english', coalesce(j.name, '') || ' ' || coalesce(d.name, '')), 'B')
           || setweight(to_tsvector('english', coalesce(t.name, '')), 'B')`;
  const when = loadTime === undefined ? sql`now()` : sql`${loadTime.toISOString()}::timestamptz`;
  // A fresh insert still needs a vector. A parent-only change still needs the load time.
  const changed =
    loadTime === undefined
      ? sql``
      : sql`and (o.updated_at < ${when}
        or o.search is null or o.search is distinct from (${vector}))`;
  let written = 0;
  const words = new Set<string>();
  for (const piece of chunk(officeIds, ID_CHUNK)) {
    const updated = await tx.execute<{ id: string }>(
      sql`update offices o
          set search = ${vector},
              updated_at = greatest(o.updated_at, ${when})
          from jurisdictions j, districts d, office_types t
          where j.id = o.jurisdiction_id
            and d.id = o.district_id
            and t.id = o.office_type_id
            and o.id = any(${sql.param(piece)}::uuid[])
            ${changed}
          returning o.id`,
      'objects',
    );
    written += updated.length;
    for (const word of await newWords(tx, piece)) {
      words.add(word);
    }
  }
  await addSearchWords(tx, [...words]);
  return written;
}
