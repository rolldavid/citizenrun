import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';

/**
 * Adds the words of the given offices to `search_words`, from which a misspelled word is corrected.
 * In word order, so that two writers never wait for each other.
 */
async function addSearchWords(tx: Db | Tx, officeIds: readonly string[]): Promise<void> {
  await tx.execute(
    sql`-- index: offices_pkey, search_words_pkey
insert into search_words (word)
select distinct w.word
from offices o cross join unnest(tsvector_to_array(o.search)) as w(word)
where o.id = any(${sql.param(officeIds)}::uuid[]) and w.word ~ '^[^0-9]{3,}$'
order by w.word
on conflict do nothing`,
  );
}

/**
 * Rewrites offices.search for the given offices from title (A), jurisdiction and district names
 * (B) and office type name (B); sets updated_at. Returns the rows updated. An empty list sends no
 * statement. On load, supply the load time. An upsert may already have written both the desired
 * timestamp and an unchanged vector. Only count physical updates in that case.
 * The words of every given office are in `search_words` after it.
 * L-office-search (D-292, D-459): the text-search configuration is always 'english'.
 */
export async function refreshOfficeSearch(
  tx: Db | Tx,
  officeIds: readonly string[],
  loadTime?: Date,
): Promise<number> {
  if (officeIds.length === 0) {
    return 0;
  }
  const vector = sql`setweight(to_tsvector('english', coalesce(o.title, '')), 'A')
           || setweight(to_tsvector('english', coalesce(j.name, '') || ' ' || coalesce(d.name, '')), 'B')
           || setweight(to_tsvector('english', coalesce(t.name, '')), 'B')`;
  const when = loadTime === undefined ? sql`now()` : sql`${loadTime.toISOString()}::timestamptz`;
  // A fresh insert still needs a vector. A parent-only change still needs the load time.
  const changed =
    loadTime === undefined
      ? sql``
      : sql`and (o.updated_at is distinct from ${when}
        or o.search is null or o.search is distinct from (${vector}))`;
  const updated = await tx.execute<{ id: string }>(
    sql`update offices o
        set search = ${vector},
            updated_at = ${when}
        from jurisdictions j, districts d, office_types t
        where j.id = o.jurisdiction_id
          and d.id = o.district_id
          and t.id = o.office_type_id
          and o.id = any(${sql.param(officeIds)}::uuid[])
          ${changed}
        returning o.id`,
    'objects',
  );
  await addSearchWords(tx, officeIds);
  return updated.length;
}
