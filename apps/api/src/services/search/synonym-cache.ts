import { sql } from 'drizzle-orm';
import type { Db } from '@citizenrun/db';

// T-search_synonyms: the synonym table is read whole and kept in memory for 60 seconds.

export const SYNONYM_CACHE_TTL_MS = 60_000; // T-search_synonyms

export type SynonymMap = ReadonlyMap<string, readonly string[]>;

type CacheEntry = { loadedAtMs: number; map: SynonymMap };

// One entry per owner (the API's Deps object), so each test app has a cache of its own. Creating
// the empty map at import starts nothing.
const caches = new WeakMap<object, CacheEntry>();

/** Every search_synonyms row as term -> expands_to. */
export async function loadSynonyms(db: Db): Promise<SynonymMap> {
  const rows = await db.execute<{ term: string; expands_to: string[] }>(
    sql`-- index: none: the table is read whole, 36 rows at launch
select term, expands_to from search_synonyms`,
    'objects',
  );
  return new Map(rows.map((row) => [row.term, row.expands_to]));
}

/** The map cached for `owner` (the API's Deps object) for 60 seconds of `now`. */
export async function synonymsFor(
  owner: object,
  db: Db,
  now: Date,
  load: (db: Db) => Promise<SynonymMap> = loadSynonyms,
): Promise<SynonymMap> {
  const nowMs = now.getTime();
  const cached = caches.get(owner);
  if (
    cached !== undefined &&
    nowMs >= cached.loadedAtMs &&
    nowMs - cached.loadedAtMs < SYNONYM_CACHE_TTL_MS
  ) {
    return cached.map;
  }
  const map = await load(db);
  caches.set(owner, { loadedAtMs: nowMs, map });
  return map;
}
