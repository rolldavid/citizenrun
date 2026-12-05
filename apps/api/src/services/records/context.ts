import { FLAG_CACHE_MS } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import type { RecordContext } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { flagsOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';

// The record context of one request: the kill switch through the one server flag helper,
// and the money scopes read here and kept for the helper's 30 seconds, keyed by the database
// handle, so a load is seen within the same 30 seconds as a switch (PC12C-04).

type MoneyScopes = RecordContext['moneyScopes'];
type MoneyScopeDbRow = { scope: string; cycles: number[]; topic_lines_live: boolean };
type CachedScopes = { loadedAt: number; scopes: Promise<MoneyScopes> };

let scopeCache = new WeakMap<Db, CachedScopes>();

async function loadMoneyScopes(db: Db): Promise<MoneyScopes> {
  // A handful of rows, one per money scope: a full read is the plan.
  const rows = await db.execute<MoneyScopeDbRow>(
    sql`select scope, cycles, topic_lines_live from money_scopes`,
    'objects',
  );
  const scopes = new Map<string, { loadedCycles: readonly number[]; topicLinesLive: boolean }>();
  for (const row of rows) {
    scopes.set(row.scope, {
      loadedCycles: row.cycles.map(Number),
      topicLinesLive: row.topic_lines_live,
    });
  }
  return scopes;
}

function moneyScopesOf(db: Db, now: Date): Promise<MoneyScopes> {
  const cached = scopeCache.get(db);
  if (cached !== undefined && now.getTime() - cached.loadedAt < FLAG_CACHE_MS) {
    return cached.scopes;
  }
  const entry: CachedScopes = { loadedAt: now.getTime(), scopes: loadMoneyScopes(db) };
  scopeCache.set(db, entry);
  // A failed read is not kept: the next request reads again.
  entry.scopes.catch(() => {
    if (scopeCache.get(db) === entry) {
      scopeCache.delete(db);
    }
  });
  return entry.scopes;
}

/** The switches and money scopes of this request, read once per request. */
export async function resolveRecordContext(deps: Deps, now: Date): Promise<RecordContext> {
  const [fundingOn, moneyScopes] = await Promise.all([
    flagsOf(deps).isOn('funding_on'),
    moneyScopesOf(deps.db, now),
  ]);
  return { switches: { fundingOn }, moneyScopes };
}

/** Empties the money scopes cache (tests). */
export function resetRecordContextCache(): void {
  scopeCache = new WeakMap<Db, CachedScopes>();
}
