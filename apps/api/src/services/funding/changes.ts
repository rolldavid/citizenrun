import type { Db, Tx } from '@citizenrun/db';
import { activeHoldsFor, activeOverridesFor } from '@citizenrun/db/records';
import type { TargetRef } from '@citizenrun/db/records';
import { buildMoneyChanges, NO_CHANGES } from '@citizenrun/shared/funding';
import type { MoneyChanges } from '@citizenrun/shared/funding';

// The holds and overrides in force on what one request shows, read on every request and never
// cached (PC12C-01).

/** Every key one request may show, by target type. */
export type MoneyChangeKeys = {
  rowKeys: readonly string[];
  financeLinkKeys: readonly string[];
  entityKeys: readonly string[];
  entityLinkKeys: readonly string[];
  noneKeys: readonly string[];
};

function targets(type: string, keys: readonly string[]): TargetRef[] {
  return [...new Set(keys)].map((targetKey) => ({ targetType: type, targetKey }));
}

/** The holds and overrides in force on the given keys, sorted by what each changes (L-money-recompute). */
export async function loadMoneyChanges(tx: Db | Tx, keys: MoneyChangeKeys): Promise<MoneyChanges> {
  const all = [
    ...targets('money_row', keys.rowKeys),
    ...targets('finance_link', keys.financeLinkKeys),
    ...targets('entity_platform', keys.entityKeys),
    ...targets('entity_link', keys.entityLinkKeys),
    ...targets('funding_none', keys.noneKeys),
  ];
  if (all.length === 0) {
    return NO_CHANGES;
  }
  const [holds, overrides] = await Promise.all([
    activeHoldsFor(tx, all),
    activeOverridesFor(tx, all),
  ]);
  return buildMoneyChanges(holds, overrides);
}
