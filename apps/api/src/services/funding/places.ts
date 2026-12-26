import type { Db, Tx } from '@citizenrun/db';
import { moneyPlaces, moneyScopePeople, stateNamesOf } from '@citizenrun/db/records';
import type { MoneyPlaceRead } from '@citizenrun/db/records';
import { SOURCE_CREDITS } from '@citizenrun/shared';
import type { MoneyMethod, MoneyPlace } from '@citizenrun/shared';
import { stateAgencyName } from '@citizenrun/shared/funding';
import type { SourceCredit } from '@citizenrun/shared/funding';
import { STATE_MONEY_NOT_SHOWN, STATE_MONEY_SITES } from '@citizenrun/shared/kinds';
import { fundingShown } from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';
import { FEC_HOSTS, levelOf } from './scopes.ts';

// E-FND-04's `places`: where campaign money is loaded, and, for every state where it is not, the
// official page to look at instead. Nothing is said of a place that is not stored: its dates,
// periods and count of people stay empty.

const FEDERAL = 'federal';
const FEC_DATA_URL = 'https://www.fec.gov/data/';
const LEVEL_ORDER: readonly MoneyPlace['level'][] = ['federal', 'state', 'local'];

/** The money load in force, as the method page names it; null before the first. */
type LoadInForce = MoneyMethod['loaded'];
type PeopleCounts = ReadonlyMap<string, number>;

type KeptCounts = { load: string; countedAt: number; counts: Promise<PeopleCounts> };

/** A merge of two people between two loads is seen after this long. */
const COUNTS_KEPT_MS = 3_600_000;
let keptCounts = new WeakMap<Db | Tx, KeptCounts>();

/**
 * How many people each scope has, counted once for each money load: the count reads every
 * person-cycle, and only a load or a merge of two people changes it. Readers at the same time share
 * one count, and a failed one is not kept.
 */
function peopleCounts(
  db: Db | Tx,
  load: LoadInForce,
  now: Date | undefined,
): Promise<PeopleCounts> {
  if (load === null || now === undefined) {
    return moneyScopePeople(db);
  }
  const key = `${load.version}|${load.loadedAt}`;
  const kept = keptCounts.get(db);
  if (kept?.load === key && now.getTime() - kept.countedAt < COUNTS_KEPT_MS) {
    return kept.counts;
  }
  const entry: KeptCounts = { load: key, countedAt: now.getTime(), counts: moneyScopePeople(db) };
  keptCounts.set(db, entry);
  entry.counts.catch(() => {
    if (keptCounts.get(db) === entry) {
      keptCounts.delete(db);
    }
  });
  return entry.counts;
}

/** Empties the kept counts of people (tests). */
export function resetPeopleCounts(): void {
  keptCounts = new WeakMap<Db | Tx, KeptCounts>();
}

function loadedPlace(
  row: MoneyPlaceRead,
  people: PeopleCounts,
  names: ReadonlyMap<string, string>,
  credits: readonly SourceCredit[],
): MoneyPlace {
  const level = levelOf(row.scope);
  const hosts = level === 'federal' ? FEC_HOSTS : (row.officialHosts ?? []);
  return {
    scope: row.scope,
    level,
    name: level === 'state' ? (names.get(row.scope) ?? null) : null,
    system: stateAgencyName(hosts, credits),
    status: 'loaded',
    cycles: row.cycles.map(Number).sort((a, b) => b - a),
    through: row.through,
    checkedAt: row.checkedAt,
    people: people.get(row.scope) ?? 0,
    siteUrl: row.scope === FEDERAL ? FEC_DATA_URL : row.siteUrl,
  };
}

/** The word a place is sorted by among those of its level: its name, else its code. */
const sortWord = (place: MoneyPlace): string => place.name ?? place.scope;

/**
 * Every place, each once: the federal level, the 50 states and DC by name, then the local scopes.
 * A scope whose Funding does not show stands as a state without one. `load` is the money load in
 * force, read before this is called.
 */
export async function methodPlaces(
  tx: Db | Tx,
  ctx: RecordContext,
  load: LoadInForce,
  credits: readonly SourceCredit[] = SOURCE_CREDITS,
): Promise<MoneyPlace[]> {
  const states = Object.entries(STATE_MONEY_SITES);
  const [rows, people, names] = await Promise.all([
    moneyPlaces(tx),
    peopleCounts(tx, load, ctx.now),
    stateNamesOf(
      tx,
      states.map(([state]) => state),
    ),
  ]);
  const loaded = rows
    .filter((row) => fundingShown(ctx, row.scope))
    .map((row) => loadedPlace(row, people, names, credits));
  const held = new Set(loaded.map((place) => place.scope));
  const missing = states
    .filter(([state]) => !held.has(state))
    .map(([state, siteUrl]): MoneyPlace => ({
      scope: state,
      level: 'state',
      name: names.get(state) ?? null,
      system: null,
      status: STATE_MONEY_NOT_SHOWN.includes(state) ? 'not_shown' : 'not_known',
      cycles: [],
      through: null,
      checkedAt: null,
      people: null,
      siteUrl,
    }));
  return [...loaded, ...missing].sort((a, b) => {
    const level = LEVEL_ORDER.indexOf(a.level) - LEVEL_ORDER.indexOf(b.level);
    if (level !== 0) return level;
    return sortWord(a) < sortWord(b) ? -1 : 1;
  });
}
