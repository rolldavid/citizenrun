import type { Db, Tx } from '@citizenrun/db';
import { moneyPlaces, moneyScopesWithPeople, stateNamesOf } from '@citizenrun/db/records';
import type { MoneyPlaceRead } from '@citizenrun/db/records';
import { SOURCE_CREDITS } from '@citizenrun/shared';
import type { MoneyMethod, MoneyPlace } from '@citizenrun/shared';
import { stateAgencyName } from '@citizenrun/shared/funding';
import type { SourceCredit } from '@citizenrun/shared/funding';
import { STATE_MONEY_NOT_SHOWN, STATE_MONEY_SITES } from '@citizenrun/shared/kinds';
import { fundingShown } from '@citizenrun/shared/record';
import { errorClassOf } from '../../lib/process-errors.ts';
import type { FundingReadContext } from './rows.ts';
import { FEC_HOSTS, levelOf } from './scopes.ts';

// E-FND-04's `places`: where campaign money is loaded, and, for every state where it is not, the
// official page to look at instead. Nothing is said of a place that is not stored: its dates,
// periods and whether anyone is linked to it stay empty.

const FEDERAL = 'federal';
const FEC_DATA_URL = 'https://www.fec.gov/data/';
const LEVEL_ORDER: readonly MoneyPlace['level'][] = ['federal', 'state', 'local'];

/** The money load in force, as the method page names it; null before the first. */
type LoadInForce = MoneyMethod['loaded'];
/** The scopes at least one person is linked to. */
type Linked = ReadonlySet<string>;

type KeptLinked = { load: string; askedAt: number; linked: Promise<Linked> };

/** A merge of two people between two loads is seen after this long. */
const LINKED_KEPT_MS = 3_600_000;
let keptLinked = new WeakMap<Db | Tx, KeptLinked>();

/**
 * The scopes with people, asked for once for each money load: the question can read every
 * person-cycle, and only a load or a merge of two people changes the answer. Readers at the same
 * time share one question, and a failed one is not kept.
 */
function linkedScopes(db: Db | Tx, load: LoadInForce, now: Date | undefined): Promise<Linked> {
  if (load === null || now === undefined) {
    return moneyScopesWithPeople(db);
  }
  const key = `${load.version}|${load.loadedAt}`;
  const kept = keptLinked.get(db);
  if (kept?.load === key && now.getTime() - kept.askedAt < LINKED_KEPT_MS) {
    return kept.linked;
  }
  const entry: KeptLinked = {
    load: key,
    askedAt: now.getTime(),
    linked: moneyScopesWithPeople(db),
  };
  keptLinked.set(db, entry);
  entry.linked.catch(() => {
    if (keptLinked.get(db) === entry) {
      keptLinked.delete(db);
    }
  });
  return entry.linked;
}

/** The same, or null after a failure: one small sentence never costs the reader the money part. */
async function linkedOrUnknown(
  db: Db | Tx,
  ctx: FundingReadContext,
  load: LoadInForce,
): Promise<Linked | null> {
  try {
    return await linkedScopes(db, load, ctx.now);
  } catch (error) {
    ctx.log.warn('funding.places_linked_failed', { errorClass: errorClassOf(error) });
    return null;
  }
}

/** Forgets the kept answers (tests). */
export function resetLinkedPlaces(): void {
  keptLinked = new WeakMap<Db | Tx, KeptLinked>();
}

function loadedPlace(
  row: MoneyPlaceRead,
  linked: Linked | null,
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
    cycles: row.cycles.map(Number),
    through: row.through,
    checkedAt: row.checkedAt,
    linked: linked?.has(row.scope) ?? null,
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
  ctx: FundingReadContext,
  load: LoadInForce,
  credits: readonly SourceCredit[] = SOURCE_CREDITS,
): Promise<MoneyPlace[]> {
  const states = Object.entries(STATE_MONEY_SITES);
  const [rows, linked, names] = await Promise.all([
    moneyPlaces(tx),
    linkedOrUnknown(tx, ctx, load),
    stateNamesOf(
      tx,
      states.map(([state]) => state),
    ),
  ]);
  const loaded = rows
    .filter((row) => fundingShown(ctx, row.scope))
    .map((row) => loadedPlace(row, linked, names, credits));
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
      linked: null,
      siteUrl,
    }));
  return [...loaded, ...missing].sort((a, b) => {
    const level = LEVEL_ORDER.indexOf(a.level) - LEVEL_ORDER.indexOf(b.level);
    if (level !== 0) return level;
    return sortWord(a) < sortWord(b) ? -1 : 1;
  });
}
