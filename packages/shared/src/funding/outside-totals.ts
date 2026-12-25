// The totals of outside spending (L-29): one per kind and side, each summed on its own by
// sumLikeRows. No kind is added to another, no side to the other, and none to money raised.
import { line } from '../record/templates.ts';
import type { RenderedLine } from '../record/templates.ts';
import type { OUTSIDE_CHANNELS } from './channels.ts';
import { sumLikeRows } from './channels.ts';
import { applyMoneyChanges } from './recompute.ts';
import type { MoneyChanges } from './recompute.ts';
import { isListed } from './row-order.ts';
import type { StateSpan } from './types.ts';

export type OutsideChannel = (typeof OUTSIDE_CHANNELS)[number];
export type OutsidePosition = 'support' | 'oppose';

/** A stored money row as the totals read it; a row of any other channel is left out. */
export type OutsideRowInput = {
  key: string;
  entityKey: string;
  financeLinkKey: string;
  channel: string;
  cycle: number;
  countKind: string;
  smallGroup: boolean;
  amountNetCents: number | null;
  count: number | null;
  /** A state row's side; a federal row's is in its channel. */
  position: string | null;
};

export type OutsideTotal = {
  channel: OutsideChannel;
  /** For or against the person; null for a communication that only names them. */
  position: OutsidePosition | null;
  cents: number;
};

export type OutsideTotals = {
  totals: OutsideTotal[];
  /** The rows the totals count. */
  listedRows: number;
  /** The rows under review, which no total counts. */
  heldRows: number;
};

/** Every kind and side, in the channel order. */
const KINDS: ReadonlyArray<Pick<OutsideTotal, 'channel' | 'position'>> = [
  { channel: 'ie_support', position: 'support' },
  { channel: 'ie_oppose', position: 'oppose' },
  { channel: 'comm_cost_support', position: 'support' },
  { channel: 'comm_cost_oppose', position: 'oppose' },
  { channel: 'ec', position: null },
  { channel: 'state_ie', position: 'support' },
  { channel: 'state_ie', position: 'oppose' },
];

/** The row's kind and side; null for another channel, and for a state row that states no side. */
function kindOf(row: OutsideRowInput): (typeof KINDS)[number] | null {
  return (
    KINDS.find(
      (kind) =>
        kind.channel === row.channel &&
        (kind.channel !== 'state_ie' || kind.position === row.position),
    ) ?? null
  );
}

/**
 * One total per kind and side with a listed row: the rows as the holds and overrides in force leave
 * them. A held or hidden row is left out and a corrected one counts at its corrected amount.
 */
export function outsideTotals(
  rows: readonly OutsideRowInput[],
  changes: MoneyChanges,
): OutsideTotals {
  const prepared = rows.flatMap((row) => {
    const kind = kindOf(row);
    return kind === null
      ? []
      : [
          {
            ...row,
            kind,
            channel: kind.channel,
            countKind:
              row.countKind === 'contributions' ? ('contributions' as const) : ('none' as const),
            electionsInCycle: null,
            voidsUnloadedCents: null,
          },
        ];
  });
  const kept = applyMoneyChanges(prepared, changes).filter((row) => !row.hidden && isListed(row));
  const shown = kept.flatMap((row) =>
    row.held || row.amountNetCents === null
      ? []
      : [{ kind: row.kind, channel: row.channel, amountNetCents: row.amountNetCents }],
  );
  return {
    totals: KINDS.flatMap((kind) => {
      const ofKind = shown.filter((row) => row.kind === kind);
      return ofKind.length === 0 ? [] : [{ ...kind, cents: sumLikeRows(ofKind) }];
    }),
    listedRows: shown.length,
    heldRows: kept.filter((row) => row.held).length,
  };
}

/** The period a total is of: a federal line names the cycle, a state's its days or election year. */
export type OutsidePeriod = { cycle: number; span: StateSpan | null };

/** A total's line. Not every spender in a state's file is identified, so its line says so. */
export function outsideTotalLine(
  total: OutsideTotal,
  personName: string,
  period: OutsidePeriod,
): RenderedLine {
  const { cycle } = period;
  const values = { name: personName, amountCents: total.cents };
  switch (total.channel) {
    case 'ie_support':
      return line('money.outside_ie_support', { ...values, cycle });
    case 'ie_oppose':
      return line('money.outside_ie_oppose', { ...values, cycle });
    case 'comm_cost_support':
      return line('money.outside_comm_cost_support', { ...values, cycle });
    case 'comm_cost_oppose':
      return line('money.outside_comm_cost_oppose', { ...values, cycle });
    case 'ec':
      return line('money.outside_ec', { ...values, cycle });
    case 'state_ie': {
      const support = total.position === 'support';
      // A state's period is named for its year, so a period with no stored window still has one.
      const span = period.span ?? { year: cycle };
      return 'year' in span
        ? line(support ? 'money.outside_state_support_year' : 'money.outside_state_oppose_year', {
            ...values,
            year: span.year,
          })
        : line(support ? 'money.outside_state_support' : 'money.outside_state_oppose', {
            ...values,
            from: span.from,
            to: span.to,
          });
    }
  }
}
