import type { Db, Tx } from '@citizenrun/db';
import { outsideSpendingRows } from '@citizenrun/db/records';
import type { MoneyCoverage, RenderedLine } from '@citizenrun/shared';
import {
  ieNoneLine,
  noneLineHeld,
  outsideTotals,
  SPENDING_CHANNELS,
} from '@citizenrun/shared/funding';
import type { MoneyChanges, OutsideTotals } from '@citizenrun/shared/funding';
import { fundingNoneKey, line } from '@citizenrun/shared/record';
import type { NoneLine } from '@citizenrun/shared/record';
import { loadMoneyChanges } from './changes.ts';
import { periodKeyOf } from './disputed.ts';
import type { DisputedPeriods, PeriodKey } from './disputed.ts';

// Outside spending by person and period, in one read for every person, scope and period asked for,
// with the holds and overrides in force. The Funding section, its history and a race's totals all
// take their figures from here, so no two of them can differ.

const FEDERAL = 'federal';
const NONE_LINES: readonly NoneLine[] = ['ie_none', 'no_committee_money'];
const NONE: PeriodOutside = {
  totals: [],
  listedRows: 0,
  heldRows: 0,
  withheld: false,
  otherOffice: false,
};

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

/** A period's totals, with what they may leave out. */
export type PeriodOutside = OutsideTotals & {
  /** The link the spending was found through is in dispute: no total is shown and none is denied. */
  withheld: boolean;
  /** Spending about the person's candidacy for another office, left out as asked. */
  otherOffice: boolean;
};

export type OutsideSpending = {
  changes: MoneyChanges;
  /** The totals of a period; a period with no row has none, which alone says nothing about it. */
  of: (p: PeriodKey) => PeriodOutside;
};

/**
 * The totals a period may show. Others file their own spending, so a campaign with a known reason
 * for no report still shows what was spent about it; any other coverage claims nothing.
 */
export function shownOutside(
  spending: OutsideSpending,
  p: PeriodKey,
  coverage: MoneyCoverage,
): PeriodOutside {
  return coverage === 'covered' || coverage === 'no_report' ? spending.of(p) : NONE;
}

/** The rows that keep a period from saying there is none: those under review, or all of them. */
export function heldRowsOf(outside: PeriodOutside): number {
  return outside.withheld ? Math.max(outside.heldRows, 1) : outside.heldRows;
}

/**
 * Whether a side with no total was looked at: the period's spending file was read, and no row is
 * under review or withheld. Without it a side with no total is not known, never "none".
 */
export function outsideCheckedOf(
  coverage: MoneyCoverage,
  spendingThrough: string | null,
  outside: PeriodOutside,
): boolean {
  return (
    (coverage === 'covered' || coverage === 'no_report') &&
    spendingThrough !== null &&
    heldRowsOf(outside) === 0
  );
}

/** The outside totals of the people in the scopes: one statement for the rows, two for the changes. */
export async function loadOutsideSpending(
  tx: Db | Tx,
  q: {
    personIds: readonly string[];
    scopes: readonly string[];
    noneKeys?: readonly string[];
    disputed: DisputedPeriods;
    /** Only federal rows about a candidacy for this office: the first letter of its candidate ids. */
    candidateLetter?: string | null;
  },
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
    const key = periodKeyOf(row);
    byPeriod.set(key, [...(byPeriod.get(key) ?? []), row]);
  }
  const letter = q.candidateLetter ?? null;
  const asked = (row: (typeof rows)[number]) =>
    letter === null || row.candidateId === null || row.candidateId.startsWith(letter);
  const totals = new Map<string, PeriodOutside>();
  for (const [key, ofPeriod] of byPeriod) {
    const kept = ofPeriod.filter(asked);
    totals.set(key, {
      ...outsideTotals(
        kept.map((row) => ({ ...row, financeLinkKey: row.linkKey })),
        changes,
      ),
      withheld: false,
      otherOffice: kept.length < ofPeriod.length,
    });
  }
  return {
    changes,
    of: (p) => {
      const found = totals.get(periodKeyOf(p)) ?? NONE;
      return q.disputed.outside(p)
        ? { ...found, totals: [], listedRows: 0, withheld: true }
        : found;
    },
  };
}

/**
 * What a period with no outside total says: that none is reported, only when its coverage and its
 * spending file prove it (INV-81), else that it could not be checked yet. A state never says none:
 * a spender in its file that is not identified has no row. Null with a total, and for a period whose
 * own line already says why nothing is known.
 */
export function outsideNoneLine(
  p: {
    scope: string;
    coverage: MoneyCoverage;
    spendingThrough: string | null;
    outside: PeriodOutside;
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
        heldSpendingRows: heldRowsOf(p.outside),
        spendingThrough: p.spendingThrough,
        ieLineHeld: p.noneKey !== null && noneLineHeld(p.noneKey, changes),
      },
      personName,
    );
  }
  if (p.coverage !== 'covered' || p.outside.listedRows > 0) {
    return null;
  }
  return line('money.ie_unchecked', {});
}
