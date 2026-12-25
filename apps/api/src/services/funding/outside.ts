import type { Db, Tx } from '@citizenrun/db';
import { outsideSpendingRows } from '@citizenrun/db/records';
import type { MoneyCoverage, RenderedLine } from '@citizenrun/shared';
import {
  ieNoneLine,
  noneLineHeld,
  outsideTotals,
  ROW_FLOOR_CENTS,
  SPENDING_CHANNELS,
} from '@citizenrun/shared/funding';
import type { MoneyChanges, OutsideTotals } from '@citizenrun/shared/funding';
import { fundingNoneKey, line } from '@citizenrun/shared/record';
import type { NoneLine } from '@citizenrun/shared/record';
import { loadMoneyChanges } from './changes.ts';

// Outside spending by person and period, in one read for every person, scope and period asked for,
// with the holds and overrides in force. The Funding section, its history and a race's totals all
// take their figures from here, so no two of them can differ.

const FEDERAL = 'federal';
const NONE_LINES: readonly NoneLine[] = ['ie_none', 'no_committee_money'];
const NONE: OutsideTotals = { totals: [], listedRows: 0, heldRows: 0 };

/** The `funding_none` keys of the person's periods, both lines each; a key the person's key cannot hold is left out. */
export function noneKeysOf(personKey: string, cycles: readonly number[]): Map<string, string> {
  const keys = new Map<string, string>();
  for (const cycle of cycles) {
    for (const which of NONE_LINES) {
      try {
        keys.set(`${String(cycle)}|${which}`, fundingNoneKey(personKey, FEDERAL, cycle, which));
      } catch {
        // A person key no "none" key can hold: the line has no target and is never held.
      }
    }
  }
  return keys;
}

export type PeriodKey = { personId: string; scope: string; cycle: number };

function keyOf(p: PeriodKey): string {
  return `${p.personId}|${p.scope}|${String(p.cycle)}`;
}

export type OutsideSpending = {
  changes: MoneyChanges;
  /** The totals of a period; a period with no row has none, which alone says nothing about it. */
  of: (p: PeriodKey) => OutsideTotals;
};

/**
 * The totals a period may show. Others file their own spending, so a campaign with a known reason
 * for no report still shows what was spent about it; any other coverage claims nothing.
 */
export function shownOutside(
  spending: OutsideSpending,
  p: PeriodKey,
  coverage: MoneyCoverage,
): OutsideTotals {
  return coverage === 'covered' || coverage === 'no_report' ? spending.of(p) : NONE;
}

/** The outside totals of the people in the scopes: one statement for the rows, two for the changes. */
export async function loadOutsideSpending(
  tx: Db | Tx,
  q: { personIds: readonly string[]; scopes: readonly string[]; noneKeys?: readonly string[] },
): Promise<OutsideSpending> {
  const rows = await outsideSpendingRows(tx, {
    personIds: q.personIds,
    scopes: q.scopes,
    federalChannels: SPENDING_CHANNELS,
    stateChannels: ['state_ie'],
  });
  const changes = await loadMoneyChanges(tx, {
    rowKeys: rows.map((row) => row.key),
    financeLinkKeys: rows.map((row) => row.linkKey),
    entityKeys: rows.map((row) => row.entityKey),
    entityLinkKeys: [],
    noneKeys: q.noneKeys ?? [],
  });
  const byPeriod = new Map<string, typeof rows>();
  for (const row of rows) {
    const key = keyOf(row);
    byPeriod.set(key, [...(byPeriod.get(key) ?? []), row]);
  }
  const totals = new Map<string, OutsideTotals>();
  for (const [key, ofPeriod] of byPeriod) {
    totals.set(
      key,
      outsideTotals(
        ofPeriod.map((row) => ({ ...row, financeLinkKey: row.linkKey })),
        changes,
      ),
    );
  }
  return { changes, of: (p) => totals.get(keyOf(p)) ?? NONE };
}

/**
 * What a period with no outside total says: that none is reported, only when its coverage and its
 * spending file prove it (INV-81), else that it could not be checked yet. Null with a total, and for
 * a period whose own line already says why nothing is known.
 */
export function outsideNoneLine(
  p: {
    scope: string;
    coverage: MoneyCoverage;
    spendingThrough: string | null;
    outside: OutsideTotals;
    /** The key of the federal "none" line; null when it has none. */
    noneKey: string | null;
  },
  personName: string,
  changes: MoneyChanges,
): RenderedLine | null {
  if (p.scope === FEDERAL) {
    return ieNoneLine(
      {
        coverage: p.coverage,
        listedSpendingRows: p.outside.listedRows,
        heldSpendingRows: p.outside.heldRows,
        spendingThrough: p.spendingThrough,
        ieLineHeld: p.noneKey !== null && noneLineHeld(p.noneKey, changes),
      },
      personName,
    );
  }
  if (p.coverage !== 'covered' || p.outside.listedRows > 0) {
    return null;
  }
  return p.spendingThrough === null || p.outside.heldRows > 0
    ? line('money.ie_unchecked', {})
    : line('money.outside_state_none', {
        name: personName,
        floorCents: ROW_FLOOR_CENTS,
        through: p.spendingThrough,
      });
}
