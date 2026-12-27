import { FLAG_CACHE_MS } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { topicLinesShown } from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { flagsOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';

// The record context of one request: the five kill switches through the one server flag helper,
// and the scope rules and money scopes read here and kept for the helper's 30 seconds, keyed by the
// database handle, so a rule changed or a load is seen within the same 30 seconds as a switch
// (PC12C-04).

type MoneyScopes = RecordContext['moneyScopes'];
type ScopeRules = RecordContext['scopeRules'];
type MoneyScopeDbRow = { scope: string; cycles: number[]; topic_lines_live: boolean };
type ScopeRuleDbRow = { scope: string; lists: 'on' | 'off'; directions: 'on' | 'off' };
type Scopes = { moneyScopes: MoneyScopes; scopeRules: ScopeRules };
/** `settled` is the answer of `scopes` once it is in, for a reader that may not wait. */
type CachedScopes = { loadedAt: number; scopes: Promise<Scopes>; settled: Scopes | null };

let scopeCache = new WeakMap<Db, CachedScopes>();

async function loadMoneyScopes(db: Db | Tx): Promise<MoneyScopes> {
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

async function loadScopeRules(db: Db | Tx): Promise<ScopeRules> {
  // The whole table, 57 rows: a full read is the plan, no index is needed.
  const rows = await db.execute<ScopeRuleDbRow>(
    sql`select scope, lists, directions from record_scope_rules`,
    'objects',
  );
  const rules = new Map<string, { lists: 'on' | 'off'; directions: 'on' | 'off' }>();
  for (const row of rows) {
    rules.set(row.scope, { lists: row.lists, directions: row.directions });
  }
  return rules;
}

async function loadScopes(db: Db | Tx): Promise<Scopes> {
  const [moneyScopes, scopeRules] = await Promise.all([loadMoneyScopes(db), loadScopeRules(db)]);
  return { moneyScopes, scopeRules };
}

function scopesOf(db: Db, now: Date): Promise<Scopes> {
  const cached = scopeCache.get(db);
  if (cached !== undefined && now.getTime() - cached.loadedAt < FLAG_CACHE_MS) {
    return cached.scopes;
  }
  const entry: CachedScopes = { loadedAt: now.getTime(), scopes: loadScopes(db), settled: null };
  scopeCache.set(db, entry);
  entry.scopes.then(
    (scopes) => {
      entry.settled = scopes;
    },
    () => {
      // A failed read is not kept: the next request reads again.
      if (scopeCache.get(db) === entry) {
        scopeCache.delete(db);
      }
    },
  );
  return entry.scopes;
}

async function readSwitches(deps: Deps): Promise<RecordContext['switches']> {
  const flags = flagsOf(deps);
  const [fundingOn, recordsOn, topicLinesOn, disclosuresOn, lobbyingOn] = await Promise.all([
    flags.isOn('funding_on'),
    flags.isOn('records_on'),
    flags.isOn('topic_lines_on'),
    flags.isOn('disclosures_on'),
    flags.isOn('lobbying_on'),
  ]);
  return { fundingOn, recordsOn, topicLinesOn, disclosuresOn, lobbyingOn };
}

/** The switches, scope rules and money scopes of this request, read once per request. */
export async function resolveRecordContext(deps: Deps, now: Date): Promise<RecordContext> {
  const [switches, scopes] = await Promise.all([readSwitches(deps), scopesOf(deps.db, now)]);
  return { now, switches, scopeRules: scopes.scopeRules, moneyScopes: scopes.moneyScopes };
}

/** The record context for a read that needs it only when a vote or a figure is in what it found. */
export type RecordContextReader = (tx: Db | Tx) => Promise<RecordContext>;

/**
 * The switches now, and the scopes when they are asked for, so a page with no vote and no figure
 * reads neither the record's nor the money's tables. Call it before a transaction opens. The reader
 * asks on the caller's own connection and never waits for another request's read: that one may be
 * waiting for the connection the caller holds.
 */
export async function recordContextReader(deps: Deps, now: Date): Promise<RecordContextReader> {
  const switches = await readSwitches(deps);
  return async (tx) => {
    const cached = scopeCache.get(deps.db);
    const fresh = cached !== undefined && now.getTime() - cached.loadedAt < FLAG_CACHE_MS;
    let scopes = fresh ? cached.settled : null;
    if (scopes === null) {
      // One after the other: a transaction has one connection.
      const moneyScopes = await loadMoneyScopes(tx);
      scopes = { moneyScopes, scopeRules: await loadScopeRules(tx) };
      scopeCache.set(deps.db, {
        loadedAt: now.getTime(),
        scopes: Promise.resolve(scopes),
        settled: scopes,
      });
    }
    return { now, switches, scopeRules: scopes.scopeRules, moneyScopes: scopes.moneyScopes };
  };
}

/**
 * Whether the topic lists are published: with the topic lines, every topic at once, which needs
 * funding on, topic lines on, the federal scope's lines live and the `US` lists rule on (L-31).
 */
export function topicListsPublished(ctx: RecordContext): boolean {
  return topicLinesShown(ctx, 'US', 'federal');
}

/** Empties the scope rules and money scopes cache (tests); a changed scope rule shows at once. */
export function resetRecordContextCache(): void {
  scopeCache = new WeakMap<Db, CachedScopes>();
}
