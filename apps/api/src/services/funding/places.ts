import type { Db, Tx } from '@citizenrun/db';
import { moneyPlaces, stateNamesOf } from '@citizenrun/db/records';
import type { MoneyPlaceRead } from '@citizenrun/db/records';
import { SOURCE_CREDITS } from '@citizenrun/shared';
import type { MoneyPlace } from '@citizenrun/shared';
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

function loadedPlace(
  row: MoneyPlaceRead,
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
    people: row.people,
    siteUrl: row.scope === FEDERAL ? FEC_DATA_URL : row.siteUrl,
  };
}

/** The word a place is sorted by among those of its level: its name, else its code. */
const sortWord = (place: MoneyPlace): string => place.name ?? place.scope;

/**
 * Every place, each once: the federal level, the 50 states and DC by name, then the local scopes.
 * A scope whose Funding does not show stands as a state without one.
 */
export async function methodPlaces(
  tx: Db | Tx,
  ctx: RecordContext,
  credits: readonly SourceCredit[] = SOURCE_CREDITS,
): Promise<MoneyPlace[]> {
  const states = Object.entries(STATE_MONEY_SITES);
  const [rows, names] = await Promise.all([
    moneyPlaces(tx),
    stateNamesOf(
      tx,
      states.map(([state]) => state),
    ),
  ]);
  const loaded = rows
    .filter((row) => fundingShown(ctx, row.scope))
    .map((row) => loadedPlace(row, names, credits));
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
